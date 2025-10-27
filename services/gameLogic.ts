import { CellState, Grid, Player, Ship, GameState, GameLogEntry, ShipType } from '../types';

export const HIT_SCORE = 1;
export const BATTLEFIELD_KEY = 'BATTLEFIELD';

const getColumnLetter = (col: number) => String.fromCharCode(65 + col);

export const createEmptyGrid = (rows: number, cols: number): Grid => {
  return Array(rows).fill(null).map(() => Array(cols).fill(CellState.EMPTY));
};

export const createInitialPlayer = (id: string, name: string, shipsConfig: Omit<Ship, 'positions' | 'isSunk' | 'isDamaged'>[], gridDimensions: { rows: number; cols: number }, gameMode: 'TACTICAL' | 'CLASSIC' | 'SCORE_ATTACK'): Player => {
  const initialShips = shipsConfig.map(shipConfig => ({
    ...shipConfig,
    positions: [],
    isSunk: false,
    isDamaged: false,
  }));

  const player: Player = {
    id,
    name,
    grid: createEmptyGrid(gridDimensions.rows, gridDimensions.cols),
    ships: initialShips,
    shots: {},
    isReady: false,
    isEliminated: false,
    score: 0,
    skillCooldowns: {},
    skillUses: {},
  };

  if (gameMode === 'TACTICAL') {
      player.skillCooldowns = { 'Radarship': 0, 'Commandship': 0 };
      player.skillUses = { 'Repairship': 3, 'Decoyship': 2 };
  }

  return player;
};

export const canPlaceShip = (grid: Grid, ship: { length: number }, x: number, y: number, isHorizontal: boolean, gridDimensions: { rows: number, cols: number }): boolean => {
  const shipPositions = [];
  for (let i = 0; i < ship.length; i++) {
    const currentX = x + (isHorizontal ? i : 0);
    const currentY = y + (isHorizontal ? 0 : i);
    shipPositions.push({ x: currentX, y: currentY });
  }

  // Check if all ship positions are within bounds and on empty cells (no overlapping).
  for (const pos of shipPositions) {
    if (pos.x < 0 || pos.x >= gridDimensions.cols || pos.y < 0 || pos.y >= gridDimensions.rows || grid[pos.y][pos.x] !== CellState.EMPTY) {
      return false;
    }
  }

  return true;
};


export const placeShip = (grid: Grid, ship: Ship, x: number, y: number, isHorizontal: boolean): { newGrid: Grid; newShip: Ship } => {
  const newGrid = grid.map(row => [...row]);
  const newPositions = [];
  for (let i = 0; i < ship.length; i++) {
    const currentX = x + (isHorizontal ? i : 0);
    const currentY = y + (isHorizontal ? 0 : i);
    newGrid[currentY][currentX] = CellState.SHIP;
    newPositions.push({ x: currentX, y: currentY });
  }
  return { newGrid, newShip: { ...ship, positions: newPositions } };
};

const placeAllShipsRandomly = (shipsConfig: Omit<Ship, 'positions' | 'isSunk' | 'isDamaged'>[], gridDimensions: { rows: number, cols: number }): { grid: Grid, ships: Ship[] } => {
    let newGrid = createEmptyGrid(gridDimensions.rows, gridDimensions.cols);
    const newShips: Ship[] = [];

    for (const shipConfig of shipsConfig) {
        let placed = false;
        let attempts = 0;
        while (!placed) {
            attempts++;
            if (attempts > 500) { 
                console.error(`Failed to place ship: ${shipConfig.name}. Resetting.`);
                return placeAllShipsRandomly(shipsConfig, gridDimensions); 
            }

            const isHorizontal = Math.random() < 0.5;
            const x = Math.floor(Math.random() * gridDimensions.cols);
            const y = Math.floor(Math.random() * gridDimensions.rows);

            if (canPlaceShip(newGrid, shipConfig, x, y, isHorizontal, gridDimensions)) {
                const shipToPlace: Ship = { ...shipConfig, positions: [], isSunk: false, isDamaged: false };
                const result = placeShip(newGrid, shipToPlace, x, y, isHorizontal);
                newGrid = result.newGrid;
                newShips.push(result.newShip);
                placed = true;
            }
        }
    }
    const shipOrder = shipsConfig.map(s => s.name);
    newShips.sort((a, b) => shipOrder.indexOf(a.name) - shipOrder.indexOf(b.name));
    return { grid: newGrid, ships: newShips };
};

export const placeShipsForAI = (player: Player, shipsConfig: Omit<Ship, 'positions' | 'isSunk' | 'isDamaged'>[], gridDimensions: { rows: number, cols: number }): Player => {
    const { grid, ships } = placeAllShipsRandomly(shipsConfig, gridDimensions);
    return { ...player, grid, ships, isReady: true };
};

export const placeShipsOnBattlefield = (shipsConfig: Omit<Ship, 'positions' | 'isSunk' | 'isDamaged'>[], gridDimensions: { rows: number, cols: number }): { battlefieldGrid: Grid, battlefieldShips: Ship[] } => {
    const { grid, ships } = placeAllShipsRandomly(shipsConfig, gridDimensions);
    return { battlefieldGrid: grid, battlefieldShips: ships };
}

export const advanceTurn = (gameState: GameState): GameState => {
    // Cooldown reduction at the start of the next player's turn
    const currentTurnPlayer = gameState.players.find(p => p.id === gameState.currentPlayerId);
    if (currentTurnPlayer && gameState.gameMode === 'TACTICAL') {
        for (const shipType in currentTurnPlayer.skillCooldowns) {
            if (currentTurnPlayer.skillCooldowns[shipType as ShipType]! > 0) {
                currentTurnPlayer.skillCooldowns[shipType as ShipType]!--;
            }
        }
    }

    let currentPlayerIndex = gameState.players.findIndex(p => p.id === gameState.currentPlayerId);
    let nextPlayerIndex = (currentPlayerIndex + 1) % gameState.players.length;
    
    if (gameState.gameMode === 'CLASSIC' || gameState.gameMode === 'TACTICAL') {
        while(gameState.players[nextPlayerIndex].isEliminated) {
            nextPlayerIndex = (nextPlayerIndex + 1) % gameState.players.length;
        }
    }
    gameState.currentPlayerId = gameState.players[nextPlayerIndex].id;
    gameState.activeAction = null;
    gameState.radarScanResult = null;
    return gameState;
};

export const processShot = (gameState: GameState, targetPlayerId: string | null, x: number, y: number): GameState => {
  const newGameState = JSON.parse(JSON.stringify(gameState));
  const attacker = newGameState.players.find(p => p.id === newGameState.currentPlayerId)!;
  let turnShouldAdvance = true;
  
  const baseLogEntry = {
    turn: newGameState.turn,
    playerId: attacker.id,
    playerName: attacker.name,
    coords: { x, y },
  };

  // --- TACTICAL MODE LOGIC ---
  if (newGameState.gameMode === 'TACTICAL') {
      const target = newGameState.players.find(p => p.id === targetPlayerId)!;
      newGameState.log.unshift({ ...baseLogEntry, result: 'SHOT_FIRED' });
      
      if (!attacker.shots[targetPlayerId]) {
          attacker.shots[targetPlayerId] = createEmptyGrid(newGameState.gridDimensions.rows, newGameState.gridDimensions.cols);
      }
      if (attacker.shots[targetPlayerId][y][x] !== CellState.EMPTY) {
          return gameState; // Already shot here
      }

      // Check for decoy hit
      if (target.decoyShip && target.decoyShip.positions.some(p => p.x === x && p.y === y)) {
          // Deception: Mark the entire decoy area as SUNK on the attacker's grid.
          target.decoyShip.positions.forEach(pos => {
              attacker.shots[targetPlayerId][pos.y][pos.x] = CellState.SUNK;
          });
          
          // Clear the decoy from the target's grid
          target.decoyShip.positions.forEach(pos => {
              if (target.grid[pos.y][pos.x] === CellState.DECOY) {
                  target.grid[pos.y][pos.x] = CellState.EMPTY;
              }
          });
          target.decoyShip = undefined; // Decoy is destroyed

          // Deception: Add a log entry that a ship was sunk.
          newGameState.log.unshift({
              ...baseLogEntry,
              result: 'SUNK_SHIP',
              sunkShipName: 'Scout Ship', // Generic name for the decoy
              targetId: targetPlayerId,
              targetName: target.name,
          });
      } else {
          const targetCell = target.grid[y][x];
          if (targetCell === CellState.SHIP) {
              attacker.shots[targetPlayerId][y][x] = CellState.HIT;
              target.grid[y][x] = CellState.HIT;
              const hitShip = target.ships.find(ship => ship.positions.some(pos => pos.x === x && pos.y === y))!;
              hitShip.isDamaged = true;
              if (!newGameState.hitLog) newGameState.hitLog = {};
              if (!newGameState.hitLog[target.id]) newGameState.hitLog[target.id] = {};
              newGameState.hitLog[target.id][`${x},${y}`] = newGameState.turn;

              const isSunk = hitShip.positions.every(pos => newGameState.players.find(p=>p.id === target.id)!.grid[pos.y][pos.x] === CellState.HIT);
              if (isSunk) {
                  hitShip.isSunk = true;
                  hitShip.positions.forEach(pos => {
                      target.grid[pos.y][pos.x] = CellState.SUNK;
                      attacker.shots[targetPlayerId][pos.y][pos.x] = CellState.SUNK;
                  });
                  if (hitShip.type === 'Mothership') {
                      target.isEliminated = true;
                      newGameState.phase = 'GAME_OVER';
                      newGameState.winner = attacker.id;
                      turnShouldAdvance = false;
                  }
              }
          } else {
              attacker.shots[targetPlayerId][y][x] = CellState.MISS;
              target.grid[y][x] = CellState.MISS;
          }
      }
      
      if (turnShouldAdvance) {
        advanceTurn(newGameState);
      }
      newGameState.turn++;

  // --- SCORE ATTACK MODE LOGIC ---
  } else if (newGameState.gameMode === 'SCORE_ATTACK') {
    const logEntry: GameLogEntry = {
        ...baseLogEntry,
        targetName: "Battlefield",
        result: 'MISS',
    };

    if (!attacker.shots[BATTLEFIELD_KEY]) {
        attacker.shots[BATTLEFIELD_KEY] = createEmptyGrid(newGameState.gridDimensions.rows, newGameState.gridDimensions.cols);
    }
    if (attacker.shots[BATTLEFIELD_KEY][y][x] !== CellState.EMPTY) {
        return gameState; // Already shot here
    }

    const targetCell = newGameState.battlefieldGrid[y][x];
    if (targetCell === CellState.SHIP) {
        newGameState.players.forEach(p => {
            if (p.shots[BATTLEFIELD_KEY]) {
                p.shots[BATTLEFIELD_KEY][y][x] = CellState.HIT;
            }
        });
        newGameState.battlefieldGrid[y][x] = CellState.HIT;
        attacker.score += HIT_SCORE;
        logEntry.result = 'HIT';

        const hitShip = newGameState.battlefieldShips.find(ship => ship.positions.some(pos => pos.x === x && pos.y === y));
        if (hitShip) {
            logEntry.hitShipName = hitShip.name;
            const isSunk = hitShip.positions.every(pos => newGameState.battlefieldGrid[pos.y][pos.x] === CellState.HIT);
            if (isSunk) {
                hitShip.isSunk = true;
                logEntry.result = 'SUNK_SHIP';
                logEntry.sunkShipName = hitShip.name;
                
                hitShip.positions.forEach(pos => {
                    newGameState.battlefieldGrid[pos.y][pos.x] = CellState.SUNK;
                    newGameState.players.forEach(p => {
                        if (p.shots[BATTLEFIELD_KEY]) {
                            p.shots[BATTLEFIELD_KEY][pos.y][pos.x] = CellState.SUNK;
                        }
                    });
                });
            }
        }
    } else {
        newGameState.players.forEach(p => {
            if (p.shots[BATTLEFIELD_KEY]) {
                p.shots[BATTLEFIELD_KEY][y][x] = CellState.MISS;
            }
        });
        advanceTurn(newGameState);
    }
    
    const allShipsSunk = newGameState.battlefieldShips.every(s => s.isSunk);
    if (allShipsSunk) {
        newGameState.phase = 'GAME_OVER';
        const winner = newGameState.players.reduce((prev, current) => (prev.score > current.score) ? prev : current);
        newGameState.winner = winner.id;
    }
    newGameState.log.unshift(logEntry);
  
  // --- CLASSIC MODE LOGIC ---
  } else {
    const target = newGameState.players.find(p => p.id === targetPlayerId)!;
    const logEntry: GameLogEntry = {
        ...baseLogEntry,
        targetId: targetPlayerId,
        targetName: target.name,
        result: 'MISS',
    };
    const { rows, cols } = gameState.gridDimensions;

    if (!attacker.shots[targetPlayerId]) {
        attacker.shots[targetPlayerId] = createEmptyGrid(rows, cols);
    }
    if (attacker.shots[targetPlayerId][y][x] !== CellState.EMPTY) {
        return gameState; // Already shot here
    }

    const targetCell = target.grid[y][x];

    if (targetCell === CellState.SHIP || targetCell === CellState.HIT || targetCell === CellState.SUNK) {
      attacker.shots[targetPlayerId][y][x] = CellState.HIT;
      target.grid[y][x] = CellState.HIT;
      logEntry.result = 'HIT';

      const hitShip = target.ships.find(ship => ship.positions.some(pos => pos.x === x && pos.y === y));
      if (hitShip) {
        logEntry.hitShipName = hitShip.name;
        const isSunk = hitShip.positions.every(pos => target.grid[pos.y][pos.x] === CellState.HIT);
        if (isSunk) {
          hitShip.isSunk = true;
          logEntry.result = 'SUNK_SHIP';
          logEntry.sunkShipName = hitShip.name;
          hitShip.positions.forEach(pos => {
            target.grid[pos.y][pos.x] = CellState.SUNK;
            attacker.shots[targetPlayerId][pos.y][pos.x] = CellState.SUNK;
          });
        }
      }
    } else {
      attacker.shots[targetPlayerId][y][x] = CellState.MISS;
      target.grid[y][x] = CellState.MISS;
    }
    
    if (target.ships.every(ship => ship.isSunk)) {
      target.isEliminated = true;
    }
    
    const activePlayers = newGameState.players.filter(p => !p.isEliminated);
    if (activePlayers.length <= 1) {
      newGameState.phase = 'GAME_OVER';
      newGameState.winner = activePlayers.length === 1 ? activePlayers[0].id : null;
      newGameState.log.unshift(logEntry);
      return newGameState;
    }
    
    if (targetCell === CellState.EMPTY || target.isEliminated) {
      advanceTurn(newGameState);
    }
    newGameState.log.unshift(logEntry);
  }
  
  if (newGameState.gameMode !== 'TACTICAL') {
    newGameState.turn++;
  }
  return newGameState;
};