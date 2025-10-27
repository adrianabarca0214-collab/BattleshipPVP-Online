import { GameState, GameSummary } from '../types';

const getGameKey = (gameId: string) => `battleship_${gameId}`;
const LIVE_GAMES_KEY = 'battleship_active_games';
const STALE_THRESHOLD_MS = 5000; // Games older than 5 seconds are considered stale

// Internal atomic updater for the live games list to prevent race conditions.
const _updateLiveGames = (updater: (currentGames: GameSummary[]) => GameSummary[]) => {
  const gamesData = localStorage.getItem(LIVE_GAMES_KEY);
  const allGames: GameSummary[] = gamesData ? JSON.parse(gamesData) : [];
  const now = Date.now();

  // Perform cleanup of stale games during every update to ensure consistency.
  const activeGames = allGames.filter(g => g.lastPing && (now - g.lastPing) < STALE_THRESHOLD_MS);
  
  // Apply the specific modification from the calling function.
  const updatedGames = updater(activeGames);
  
  localStorage.setItem(LIVE_GAMES_KEY, JSON.stringify(updatedGames));
};

export const realtimeService = {
  // Purely reads the list of active games without modifying it.
  getLiveGames: async (): Promise<GameSummary[]> => {
    const gamesData = localStorage.getItem(LIVE_GAMES_KEY);
    const allGames: GameSummary[] = gamesData ? JSON.parse(gamesData) : [];
    const now = Date.now();
    return allGames.filter(g => g.lastPing && (now - g.lastPing) < STALE_THRESHOLD_MS);
  },

  createGame: async (initialState: GameState): Promise<void> => {
    localStorage.setItem(getGameKey(initialState.gameId), JSON.stringify(initialState));
    
    const newSummary: GameSummary = {
      gameId: initialState.gameId,
      hostName: initialState.players[0].name,
      playerCount: initialState.players.length,
      maxPlayers: initialState.maxPlayers,
      gameMode: initialState.gameMode,
      lastPing: Date.now(),
    };

    _updateLiveGames(currentGames => {
      // Prevent adding a duplicate if it somehow exists
      const gameExists = currentGames.some(g => g.gameId === initialState.gameId);
      if (gameExists) {
        return currentGames;
      }
      return [...currentGames, newSummary];
    });
  },

  pingGame: async (gameId: string): Promise<void> => {
    _updateLiveGames(currentGames => 
      currentGames.map(g => 
        g.gameId === gameId ? { ...g, lastPing: Date.now() } : g
      )
    );
  },

  getGame: async (gameId: string): Promise<GameState | null> => {
    const gameData = localStorage.getItem(getGameKey(gameId));
    return gameData ? JSON.parse(gameData) : null;
  },

  updateGame: async (gameId: string, newState: GameState): Promise<void> => {
    localStorage.setItem(getGameKey(gameId), JSON.stringify(newState));

    _updateLiveGames(currentGames => {
      if (newState.phase !== 'SETUP' || newState.players.length === 0) {
        // Game has started or is empty, remove it from the list.
        return currentGames.filter(g => g.gameId !== gameId);
      } 
      
      // Game is still in setup, update its summary.
      const newSummary: GameSummary = {
        gameId: newState.gameId,
        hostName: newState.players[0].name,
        playerCount: newState.players.length,
        maxPlayers: newState.maxPlayers,
        gameMode: newState.gameMode,
        lastPing: Date.now(),
      };
      
      const gameExistsInList = currentGames.some(g => g.gameId === gameId);
      if (gameExistsInList) {
        return currentGames.map(g => (g.gameId === gameId ? newSummary : g));
      } else {
        // This case handles a player joining a game that wasn't previously in their stale list.
        return [...currentGames, newSummary];
      }
    });
  },
  
  removeGame: async (gameId: string): Promise<void> => {
    localStorage.removeItem(getGameKey(gameId));
    _updateLiveGames(currentGames => currentGames.filter(g => g.gameId !== gameId));
  },

  subscribe: (gameId: string, onUpdate: (newState: GameState) => void): (() => void) => {
    const gameKey = getGameKey(gameId);
    let lastValue = localStorage.getItem(gameKey);

    const intervalId = setInterval(() => {
        const currentValue = localStorage.getItem(gameKey);
        if (currentValue !== lastValue) {
            lastValue = currentValue;
            if (currentValue) {
                try {
                    const newState = JSON.parse(currentValue);
                    onUpdate(newState);
                } catch (error) {
                    console.error("Failed to parse game state from localStorage", error);
                }
            }
        }
    }, 500); // Poll every 0.5 seconds for game updates

    return () => {
      clearInterval(intervalId);
    };
  },
  
  subscribeToLiveGames: (onUpdate: (games: GameSummary[]) => void): (() => void) => {
    const intervalId = setInterval(async () => {
        try {
            const activeGames = await realtimeService.getLiveGames();
            onUpdate(activeGames);
        } catch (e) {
            console.error("Failed to parse live games list", e);
            onUpdate([]);
        }
    }, 1500); // Poll every 1.5 seconds for lobby updates

    return () => {
        clearInterval(intervalId);
    };
  }
};
