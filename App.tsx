import React, { useState, useEffect, useCallback, useRef } from 'react';
import { GameState, GamePhase, Player, GameMode, CellState, ShipType, Ship } from './types';
import Lobby from './components/Lobby';
import SetupPhase from './components/SetupPhase';
import GamePhaseComponent from './components/GamePhase';
import GameOver from './components/GameOver';
import { realtimeService } from './services/realtimeService';
import { createInitialPlayer, placeShipsForAI, processShot, createEmptyGrid, placeShipsOnBattlefield, BATTLEFIELD_KEY, canPlaceShip, placeShip, advanceTurn } from './services/gameLogic';
import Spinner from './components/Spinner';
import { getGameConfig } from './constants';
import Toast from './components/Toast';

const App: React.FC = () => {
  const [game, setGame] = useState<GameState | null>(null);
  const [playerId, setPlayerId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'error' | 'info' | 'success' } | null>(null);
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const gameRef = useRef<GameState | null>(null);
  
  useEffect(() => {
    gameRef.current = game;
  }, [game]);

  const showToast = useCallback((message: string, type: 'error' | 'info' | 'success' = 'info') => {
    setToast({ message, type });
  }, []);

  const updateGameState = useCallback(async (newState: GameState) => {
    setGame(newState);
    if (!newState.isOffline) {
      await realtimeService.updateGame(newState.gameId, newState);
    }
  }, []);

  const handleSetActiveAction = async(action: any) => {
    if (!game) return;
    await updateGameState({ ...game, activeAction: action });
  };
  
  const handleUseSkill = useCallback(async(skillType: ShipType, options: any, isAI: boolean = false) => {
    if (!game) return;
    const currentGameState = isAI ? game : JSON.parse(JSON.stringify(game));
    const attacker = currentGameState.players.find((p: Player) => p.id === currentGameState.currentPlayerId)!;

    const logEntry = { turn: currentGameState.turn, playerId: attacker.id, playerName: attacker.name, result: 'SKILL_USED' as const, message: `${skillType} used`};

    let postSkillAction = async (finalGameState: GameState) => {
        await updateGameState(finalGameState);
    };

    switch(skillType) {
        case 'Radarship': {
            const opponent = currentGameState.players.find((p: Player) => p.id !== attacker.id)!;
            const allScannedCells = [];
            // The clicked coordinate is the top-left of the 2x2 scan
            for (let i = 0; i <= 1; i++) {
                for (let j = 0; j <= 1; j++) {
                    const checkX = options.x + j;
                    const checkY = options.y + i;
                    if (checkX >= 0 && checkX < game.gridDimensions.cols && checkY >= 0 && checkY < game.gridDimensions.rows) {
                        allScannedCells.push({ x: checkX, y: checkY });
                    }
                }
            }
    
            if (!attacker.shots[opponent.id]) {
                attacker.shots[opponent.id] = createEmptyGrid(game.gridDimensions.rows, game.gridDimensions.cols);
            }
    
            allScannedCells.forEach(({x, y}) => {
                const opponentCell = opponent.grid[y][x];
                // Only update if it's unknown. Don't overwrite existing hits/misses from normal shots.
                if (attacker.shots[opponent.id][y][x] === CellState.EMPTY) {
                    if (opponentCell === CellState.SHIP || opponentCell === CellState.DECOY) {
                        attacker.shots[opponent.id][y][x] = CellState.HIT;
                    } else {
                        attacker.shots[opponent.id][y][x] = CellState.MISS;
                    }
                }
            });
            
            const cooldown = 3;
            attacker.skillCooldowns.Radarship = cooldown;
            logEntry.message = `Radar Scan used. Cooldown set to 3 turns.`;

            currentGameState.radarScanResult = { playerId: attacker.id, cells: allScannedCells };
            
            postSkillAction = async (finalGameState: GameState) => {
                await updateGameState(finalGameState);
                setTimeout(async () => {
                    // Ref is needed for offline mode to get the latest state post-update
                    const latestGame = finalGameState.isOffline 
                        ? gameRef.current
                        // @ts-ignore
                        : await realtimeService.getGame(finalGameState.gameId);
                    
                    if (latestGame && latestGame.radarScanResult) {
                        const gameWithoutHint = { ...latestGame, radarScanResult: null };
                        await updateGameState(gameWithoutHint);
                    }
                }, 3000);
            };
            break;
        }
        case 'Repairship': {
            const repairedShip = attacker.ships.find((s: Ship) => s.positions.some(p => p.x === options.x && p.y === options.y));
            if (repairedShip?.isSunk) {
                if (!isAI) showToast("Cannot repair a ship that is already sunk.", "error");
                return; // Abort
            }

            if (attacker.grid[options.y][options.x] === CellState.HIT) {
                const hitTurn = currentGameState.hitLog?.[attacker.id]?.[`${options.x},${options.y}`];
                if (hitTurn && hitTurn < currentGameState.turn) {
                    attacker.grid[options.y][options.x] = CellState.SHIP;
                    attacker.skillUses.Repairship!--;

                    if (repairedShip) {
                        const isStillDamaged = repairedShip.positions.some((p: { y: number; x: number; }) => attacker.grid[p.y][p.x] === CellState.HIT);
                        if (!isStillDamaged) {
                            repairedShip.isDamaged = false;
                        }
                    }

                } else {
                    if(!isAI) showToast("Cannot repair a ship on the same turn it was damaged.", "error");
                    return; // Abort
                }
            }
            break;
        }
        case 'Decoyship': {
            const { x, y, isHorizontal } = options;
            const decoyShipConfig = { name: 'Decoy', length: 3 };

            if (canPlaceShip(attacker.grid, decoyShipConfig, x, y, isHorizontal, game.gridDimensions)) {
                const decoyToPlace: Ship = { ...decoyShipConfig, type: 'Decoyship', positions: [], isSunk: false, isDamaged: false };
                // Use a temporary grid to place the decoy, then mark cells as DECOY type
                const { newGrid: gridWithShip, newShip } = placeShip(attacker.grid, decoyToPlace, x, y, isHorizontal);
                
                newShip.positions.forEach(pos => {
                    gridWithShip[pos.y][pos.x] = CellState.DECOY;
                });

                attacker.grid = gridWithShip;
                attacker.decoyShip = newShip;
                attacker.skillUses.Decoyship!--;
            } else {
                if (!isAI) showToast("Cannot place decoy there. The area is blocked or out of bounds.", "error");
                return; // Abort skill use
            }
            break;
        }
        case 'Commandship': {
            const { shipToMove, x, y, isHorizontal } = options;
            if (!shipToMove) {
                if(!isAI) showToast("No ship selected to move.", "error");
                return;
            }

            const oldPositions = [...shipToMove.positions];
            const opponent = currentGameState.players.find((p: Player) => p.id !== attacker.id)!;
            const opponentShotsGrid = opponent.shots[attacker.id];

            const gridWithoutShip = attacker.grid.map((row: CellState[]) => [...row]);
            oldPositions.forEach(pos => {
                if (gridWithoutShip[pos.y]?.[pos.x]) {
                    gridWithoutShip[pos.y][pos.x] = CellState.EMPTY;
                }
            });
            
            if (canPlaceShip(gridWithoutShip, shipToMove, x, y, isHorizontal, game.gridDimensions)) {
                // Invalidate opponent's radar data for the moved ship.
                // This must be done BEFORE updating the attacker's grid.
                if (opponentShotsGrid) {
                    let informationInvalidated = false;
                    oldPositions.forEach(pos => {
                        // A cell is a "radar hit" if the opponent sees a HIT, but the attacker's own grid just shows a SHIP (i.e., it wasn't a real shot).
                        if (opponentShotsGrid[pos.y][pos.x] === CellState.HIT && attacker.grid[pos.y][pos.x] === CellState.SHIP) {
                            opponentShotsGrid[pos.y][pos.x] = CellState.EMPTY; // Revert to unknown
                            informationInvalidated = true;
                        }
                    });
                    if (informationInvalidated) {
                        logEntry.message = `${attacker.name} relocates a ship, invalidating enemy radar intel.`
                    }
                }

                // Now, apply the changes to the attacker's state
                const { newGrid, newShip } = placeShip(gridWithoutShip, shipToMove, x, y, isHorizontal);
                attacker.ships = attacker.ships.map((s: Ship) => s.name === newShip.name ? newShip : s);
                attacker.grid = newGrid;
                attacker.skillCooldowns.Commandship = 5;
            } else {
                if(!isAI) showToast("Invalid placement for relocated ship.", "error");
                return; 
            }
            break;
        }
    }

    currentGameState.log.unshift(logEntry);
    const finalGameState = advanceTurn(currentGameState);
    await postSkillAction(finalGameState);
  }, [game, showToast, updateGameState]);

  useEffect(() => {
    // Attempt to rejoin an online game from session storage
    const savedGameId = sessionStorage.getItem('battleshipGameId');
    const savedPlayerId = sessionStorage.getItem('battleshipPlayerId');
    if (savedGameId && savedPlayerId) {
      setIsLoading(true);
      realtimeService.getGame(savedGameId).then(existingGame => {
        if (existingGame) {
          setGame(existingGame);
          setPlayerId(savedPlayerId);
        } else {
          sessionStorage.clear(); // Clear stale data
        }
      }).finally(() => setIsLoading(false));
    }
  }, []);
  
  useEffect(() => {
    if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
    }
    if (!game?.gameId || game.isOffline) return;

    const unsubscribe = realtimeService.subscribe(game.gameId, (newGameState) => {
      setGame(newGameState);
    });
    unsubscribeRef.current = unsubscribe;

    return () => {
        unsubscribe();
        unsubscribeRef.current = null;
    };
  }, [game?.gameId, game?.isOffline]);

  // Host heartbeat effect
  useEffect(() => {
    let pingInterval: number | undefined;

    if (game?.phase === GamePhase.SETUP && game.players[0]?.id === playerId && !game.isOffline) {
      pingInterval = window.setInterval(() => {
        if (gameRef.current) {
          realtimeService.pingGame(gameRef.current.gameId);
        }
      }, 3000); // Ping every 3 seconds
    }

    return () => {
      if (pingInterval) {
        clearInterval(pingInterval);
      }
    };
  }, [game, playerId]);
  
  const handleCreateGame = async (playerName: string, maxPlayers: number, gameMode: GameMode) => {
    setIsLoading(true);
    const gameId = Math.random().toString(36).substring(2, 8).toUpperCase();
    const newPlayerId = crypto.randomUUID();
    
    const { gridDimensions, shipsConfig } = getGameConfig(maxPlayers, gameMode);
    
    let players: Player[] = [];
    const hostPlayer = createInitialPlayer(newPlayerId, playerName, shipsConfig, gridDimensions, gameMode);
    players.push(hostPlayer);
    
    const newGame: GameState = {
        gameId,
        phase: GamePhase.SETUP,
        winner: null,
        maxPlayers,
        turn: 1,
        gridDimensions,
        shipsConfig,
        gameMode,
        isOffline: false,
        log: [],
        hitLog: {},
        players: players,
        currentPlayerId: null,
    };
    
    await realtimeService.createGame(newGame);
    setGame(newGame);
    setPlayerId(newPlayerId);
    sessionStorage.setItem('battleshipGameId', gameId);
    sessionStorage.setItem('battleshipPlayerId', newPlayerId);
    setIsLoading(false);
  };

  const handleJoinGame = async (gameId: string, playerName: string) => {
    setIsLoading(true);
    setError(null);
    const normalizedGameId = gameId.trim().toUpperCase();

    // Fetch the absolute latest state to perform validation and update
    const latestGame = await realtimeService.getGame(normalizedGameId);
    
    if (!latestGame) {
      setError(`Game with ID "${normalizedGameId}" not found.`);
      showToast(`Game with ID "${normalizedGameId}" not found.`, 'error');
      setIsLoading(false);
      return;
    }
    if (latestGame.players.length >= latestGame.maxPlayers) {
      setError("This game is full.");
      showToast("This game is full.", 'error');
      setIsLoading(false);
      return;
    }
    if (latestGame.phase !== GamePhase.SETUP) {
        setError("Cannot join this game; it has already started.");
        showToast("Cannot join this game; it has already started.", 'error');
        setIsLoading(false);
        return;
    }
    if (latestGame.players.some(p => p.name.trim().toLowerCase() === playerName.trim().toLowerCase())) {
        setError("A player with that name is already in the game lobby.");
        showToast("A player with that name is already in the game lobby.", 'error');
        setIsLoading(false);
        return;
    }
    
    const newPlayerId = crypto.randomUUID();
    const { gridDimensions, shipsConfig, gameMode } = latestGame;
    const newPlayer = createInitialPlayer(newPlayerId, playerName.trim(), shipsConfig, gridDimensions, gameMode);
    
    const updatedGame = { ...latestGame, players: [...latestGame.players, newPlayer] };
    await updateGameState(updatedGame);
    
    setGame(updatedGame);
    setPlayerId(newPlayerId);
    sessionStorage.setItem('battleshipGameId', normalizedGameId);
    sessionStorage.setItem('battleshipPlayerId', newPlayerId);
    setIsLoading(false);
  };
  
  const handleReady = useCallback(async (playerWithShips: Player) => {
    const gameId = gameRef.current?.gameId;
    if (!gameId) {
      console.error("Game ID not found, cannot ready up.");
      return;
    }

    // Fetch the absolute latest game state to prevent race conditions
    const latestGame = await realtimeService.getGame(gameId);
    if (!latestGame) {
      console.error("Could not fetch latest game state to ready up.");
      return;
    }

    // Apply the current player's ready state to the fresh data
    const newPlayers = latestGame.players.map(p =>
      p.id === playerWithShips.id ? { ...playerWithShips, isReady: true } : p
    );

    const allReady = newPlayers.length === latestGame.maxPlayers && newPlayers.every(p => p.isReady);

    if (!allReady) {
      // Not everyone is ready yet, just update the player status
      const updatedGame = { ...latestGame, players: newPlayers };
      await updateGameState(updatedGame);
      return;
    }

    // Everyone is ready, start the game!
    const newPhase = GamePhase.PLAYING;
    const newCurrentPlayerId = latestGame.players[0].id;
    let gameToStart: GameState;

    if (latestGame.gameMode === 'SCORE_ATTACK') {
      const { battlefieldGrid, battlefieldShips } = placeShipsOnBattlefield(latestGame.shipsConfig, latestGame.gridDimensions);
      
      const finalPlayers = newPlayers.map(p => ({
          ...p,
          ships: [], 
          grid: createEmptyGrid(latestGame.gridDimensions.rows, latestGame.gridDimensions.cols),
          shots: { [BATTLEFIELD_KEY]: createEmptyGrid(latestGame.gridDimensions.rows, latestGame.gridDimensions.cols) }
      }));
      
      gameToStart = { 
          ...latestGame, 
          players: finalPlayers, 
          phase: newPhase, 
          currentPlayerId: newCurrentPlayerId, 
          battlefieldGrid, 
          battlefieldShips 
      };
    } else { // Classic or Tactical
      const { rows, cols } = latestGame.gridDimensions;
      const finalPlayers = newPlayers.map(player => {
        const opponents = newPlayers.filter(p => p.id !== player.id);
        const newShots = { ...player.shots };
        opponents.forEach(opponent => {
          if (!newShots[opponent.id]) {
            newShots[opponent.id] = createEmptyGrid(rows, cols);
          }
        });
        return { ...player, shots: newShots };
      });

      gameToStart = { ...latestGame, players: finalPlayers, phase: newPhase, currentPlayerId: newCurrentPlayerId };
    }
    await updateGameState(gameToStart);
  }, [updateGameState]);

  const handleFireShot = async (targetPlayerId: string | null, x: number, y: number) => {
      if (!game || game.currentPlayerId !== playerId) return;
      const updatedGameState = processShot(game, targetPlayerId, x, y);
      await updateGameState(updatedGameState);
  }

  const handleExitGame = async () => {
    const gameToExit = gameRef.current; 
    const playerToExitId = playerId;
    
    if (unsubscribeRef.current) {
        unsubscribeRef.current();
        unsubscribeRef.current = null;
    }
    sessionStorage.clear();
    setGame(null);
    setPlayerId(null);
    setError(null);

    if (gameToExit?.isOffline || !gameToExit || !playerToExitId) {
        return;
    }

    try {
        const latestGame = await realtimeService.getGame(gameToExit.gameId);
        if (!latestGame) return; 

        const isHost = latestGame.players[0]?.id === playerToExitId;
        if (latestGame.phase === GamePhase.SETUP && isHost) {
            await realtimeService.removeGame(latestGame.gameId);
            return;
        }

        let updatedGame = JSON.parse(JSON.stringify(latestGame));
        const playersAfterExit = updatedGame.players.filter((p: Player) => p.id !== playerToExitId);
        
        if (latestGame.phase === GamePhase.SETUP) {
            updatedGame.players = playersAfterExit;
        } else { // PLAYING or GAME_OVER
            const exitingPlayer = updatedGame.players.find((p: Player) => p.id === playerToExitId);
            if (exitingPlayer) exitingPlayer.isEliminated = true;

            const activePlayers = updatedGame.players.filter((p: Player) => !p.isEliminated);
            if (activePlayers.length <= 1) {
                updatedGame.phase = GamePhase.GAME_OVER;
                updatedGame.winner = activePlayers.length === 1 ? activePlayers[0].id : null;
            } else if (updatedGame.currentPlayerId === playerToExitId) {
                 updatedGame = advanceTurn(updatedGame);
            }
        }
        
        await realtimeService.updateGame(updatedGame.gameId, updatedGame);
    } catch (e) {
        console.error("Error updating game state after player exit:", e);
    }
};

  const currentPlayer = game && playerId ? game.players.find(p => p.id === playerId) : null;
  
  let pageContent;
  if (isLoading) {
    pageContent = <div className="min-h-screen flex flex-col items-center justify-center bg-slate-900"><Spinner /> <p className="mt-4 text-slate-300">Loading Game...</p></div>;
  } else if (!game || !currentPlayer) {
    pageContent = <Lobby onCreateGame={handleCreateGame} onJoinGame={handleJoinGame} />;
  } else if (game.phase === GamePhase.SETUP) {
    pageContent = <SetupPhase game={game} currentPlayer={currentPlayer} onReady={handleReady} onExitGame={handleExitGame} showToast={showToast} />;
  } else if (game.phase === GamePhase.PLAYING) {
    pageContent = <GamePhaseComponent game={game} currentPlayer={currentPlayer} onFireShot={handleFireShot} onExitGame={handleExitGame} onSetActiveAction={handleSetActiveAction} onUseSkill={handleUseSkill} />;
  } else if (game.phase === GamePhase.GAME_OVER) {
    pageContent = <GameOver game={game} onExitGame={handleExitGame}/>;
  } else {
    pageContent = <div className="min-h-screen flex items-center justify-center bg-slate-900">Something went wrong.</div>;
  }
  
  return (
    <>
      {pageContent}
      {toast && <Toast message={toast.message} type={toast.type} onClose={() => setToast(null)} />}
    </>
  );
};

export default App;
