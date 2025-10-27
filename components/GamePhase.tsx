import React, { useState, useEffect, useMemo } from 'react';
import { GameState, Player, GameLogEntry, Ship, ShipType, CellState } from '../types';
import Grid from './Grid';
import Spinner from './Spinner';
import ShipStatus from './ShipStatus';
import ExitIcon from './icons/ExitIcon';
import Scoreboard from './Scoreboard';
import { BATTLEFIELD_KEY, createEmptyGrid, canPlaceShip } from '../services/gameLogic';
import GameLog from './GameLog';
import CancelIcon from './icons/CancelIcon';
import HelpTab from './HelpTab';
import InfoIcon from './icons/InfoIcon';

interface GamePhaseProps {
  game: GameState;
  currentPlayer: Player;
  onFireShot: (targetPlayerId: string | null, x: number, y: number) => void;
  onExitGame: () => void;
  onSetActiveAction: (action: any) => void;
  onUseSkill: (skillType: ShipType, options: any) => void;
}

const ActionPanel: React.FC<{ activeAction: any, onSetActiveAction: (action: any) => void }> = ({ activeAction, onSetActiveAction }) => {
    let title = '';
    let description = '';

    switch (activeAction.shipType) {
        case 'Mothership':
            title = 'Attack Mode';
            description = "Select a target coordinate on the opponent's grid to fire.";
            break;
        case 'Radarship':
            title = 'Radar Scan';
            description = "Select the TOP-LEFT coordinate for a 2x2 radar scan.";
            break;
        case 'Repairship':
            title = 'Repair Mode';
            description = "Select a damaged part of one of your ships to repair.";
            break;
        case 'Commandship':
            title = 'Relocate Command';
            if (activeAction.stage === 'SELECT_SHIP') {
                description = "Select one of your undamaged ships to relocate.";
            } else if (activeAction.stage === 'PLACE_SHIP') {
                description = `Click a new top-left cell to place your ${activeAction.shipToMove?.name}.`;
            }
            break;
        case 'Decoyship':
            title = 'Deploy Decoy';
            description = "Select a top-left cell to place your 3-square decoy. Press 'R' to rotate.";
            break;
    }

    return (
        <div className="w-full max-w-screen-md mx-auto mb-4 p-4 bg-slate-800 border-2 border-cyan-500 rounded-xl shadow-lg action-panel-throb fade-in-down">
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                    <InfoIcon className="w-8 h-8 text-cyan-400 flex-shrink-0" />
                    <div>
                        <h3 className="text-2xl font-bold text-white">{title}</h3>
                        <p className="text-slate-300">{description}</p>
                    </div>
                </div>
                <button onClick={() => onSetActiveAction(null)} className="flex items-center gap-2 bg-red-600/80 hover:bg-red-500/80 text-white font-semibold py-2 px-4 rounded-lg transition-colors w-full sm:w-auto justify-center">
                    <CancelIcon className="w-5 h-5" />
                    Cancel Action
                </button>
            </div>
        </div>
    );
};

const GamePhase: React.FC<GamePhaseProps> = ({ game, currentPlayer, onFireShot, onExitGame, onSetActiveAction, onUseSkill }) => {
  const turnPlayer = game.players.find(p => p.id === game.currentPlayerId);
  const isMyTurn = currentPlayer.id === game.currentPlayerId;
  const turnIndicatorColor = isMyTurn ? 'text-green-400' : 'text-orange-400';
  const [animatedShot, setAnimatedShot] = useState<GameLogEntry | null>(null);
  const [hoveredCell, setHoveredCell] = useState<{ x: number; y: number } | null>(null);

  const activeAction = game.activeAction;

  useEffect(() => {
    if (game.log.length > 0) {
        const latestLog = game.log[0];
        if (animatedShot?.turn !== latestLog.turn || (animatedShot.coords?.x !== latestLog.coords?.x || animatedShot.coords?.y !== latestLog.coords?.y)) {
            setAnimatedShot(latestLog);
        }
    }
  }, [game.log]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key.toLowerCase() === 'r' && activeAction?.shipType === 'Decoyship' && activeAction.stage === 'PLACE_DECOY') {
            onSetActiveAction({ ...activeAction, isHorizontal: !activeAction.isHorizontal });
        }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
        window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeAction, onSetActiveAction]);


  let statusMessage = '';
  if (isMyTurn) {
      statusMessage = "It's your turn to act.";
  } else {
      statusMessage = `Waiting for ${turnPlayer?.name || 'player'}...`;
  }
  
  const handleExit = () => {
    if (window.confirm("Are you sure you want to exit? This will forfeit the game.")) {
      onExitGame();
    }
  };
  
  const handleShipClick = (ship: Ship) => {
    if (!isMyTurn) return;

    if (activeAction) {
        // If an action is active AND the clicked ship is the one that initiated it, cancel the action.
        if (activeAction.shipType === ship.type) {
            onSetActiveAction(null);
            return;
        }
        // Handle selecting a ship to move for Commandship
        if (activeAction.shipType === 'Commandship' && activeAction.stage === 'SELECT_SHIP') {
            if (ship.isDamaged || ship.type === 'Commandship') { return; } // Maybe show toast later
            onSetActiveAction({ ...activeAction, stage: 'PLACE_SHIP', shipToMove: ship });
            return;
        }
        return; // Another action is already active, do nothing.
    }

    if (ship.isSunk) return;

    if (ship.type === 'Mothership') {
      onSetActiveAction({ playerId: currentPlayer.id, type: 'ATTACK', shipType: 'Mothership' });
    } else {
      const cooldown = currentPlayer.skillCooldowns[ship.type] ?? 0;
      const uses = currentPlayer.skillUses[ship.type] ?? 1;
      if (cooldown > 0 || uses === 0) {
          return;
      }
      const action = { playerId: currentPlayer.id, type: 'SKILL' as const, shipType: ship.type };
      if (ship.type === 'Commandship') {
          onSetActiveAction({ ...action, stage: 'SELECT_SHIP' });
      } else if (ship.type === 'Decoyship') {
          onSetActiveAction({ ...action, stage: 'PLACE_DECOY', isHorizontal: true });
      } else {
          onSetActiveAction(action);
      }
    }
  };

  const handleOpponentGridClick = (targetPlayerId: string | null, x: number, y: number) => {
    if (!isMyTurn || !activeAction) return;

    if (activeAction.type === 'ATTACK') {
      onFireShot(targetPlayerId, x, y);
    } else if (activeAction.type === 'SKILL' && activeAction.shipType === 'Radarship') {
      onUseSkill(activeAction.shipType, { x, y });
    }
  }
  
  const handleOwnGridClick = (x: number, y: number) => {
    if (!isMyTurn || !activeAction) return;

    if (activeAction.type === 'SKILL' && activeAction.shipType === 'Repairship') {
        onUseSkill('Repairship', { x, y });
    } else if (activeAction.type === 'SKILL' && activeAction.shipType === 'Commandship' && activeAction.stage === 'PLACE_SHIP') {
        const shipToMove = activeAction.shipToMove!;
        // Keep original orientation for simplicity
        const isHorizontal = shipToMove.positions.length > 1 ? shipToMove.positions[0].y === shipToMove.positions[1].y : true;
        onUseSkill('Commandship', { shipToMove, x, y, isHorizontal });
    } else if (activeAction.type === 'SKILL' && activeAction.shipType === 'Decoyship' && activeAction.stage === 'PLACE_DECOY') {
        onUseSkill('Decoyship', { x, y, isHorizontal: activeAction.isHorizontal });
    }
  };

  const gridForPlacementCheck = useMemo(() => {
    if (activeAction?.shipToMove) {
        const newGrid = currentPlayer.grid.map(row => [...row]);
        activeAction.shipToMove.positions.forEach(pos => {
            newGrid[pos.y][pos.x] = CellState.EMPTY;
        });
        return newGrid;
    }
    return currentPlayer.grid;
  }, [currentPlayer.grid, activeAction?.shipToMove]);
  
  const hoverPreview = useMemo(() => {
    if (!hoveredCell || !activeAction || !isMyTurn) return null;

    let shipLength: number | undefined;
    let isHorizontal: boolean | undefined = activeAction.isHorizontal;
    
    const isRelocating = activeAction.type === 'SKILL' && activeAction.shipType === 'Commandship' && activeAction.stage === 'PLACE_SHIP';
    const isPlacingDecoy = activeAction.type === 'SKILL' && activeAction.shipType === 'Decoyship' && activeAction.stage === 'PLACE_DECOY';

    if (isRelocating && activeAction.shipToMove) {
        shipLength = activeAction.shipToMove.length;
        isHorizontal = activeAction.shipToMove.positions.length > 1 ? activeAction.shipToMove.positions[0].y === activeAction.shipToMove.positions[1].y : true;
    } else if (isPlacingDecoy) {
        shipLength = 3; // Decoy is always 3 squares
    }

    if (shipLength === undefined || isHorizontal === undefined) return null;
    
    return {
        x: hoveredCell.x,
        y: hoveredCell.y,
        length: shipLength,
        isHorizontal: isHorizontal,
        isValid: canPlaceShip(gridForPlacementCheck, { length: shipLength }, hoveredCell.x, hoveredCell.y, isHorizontal, game.gridDimensions)
    };
  }, [hoveredCell, activeAction, gridForPlacementCheck, game.gridDimensions, isMyTurn]);


  const renderClassicMode = () => {
    const otherPlayers = game.players.filter(p => p.id !== currentPlayer.id);
    const isTwoPlayerGame = game.players.length === 2;

    return (
        <div className="flex flex-col lg:flex-row gap-8 mt-6">
          <div className={`bg-slate-800 p-2 sm:p-4 rounded-xl shadow-lg ${isTwoPlayerGame ? 'lg:w-1/2' : 'lg:w-1/3'}`}>
            <Grid 
                grid={currentPlayer.grid} 
                ships={currentPlayer.ships}
                title={`${currentPlayer.name} (Your Fleet)`}
                gridDimensions={game.gridDimensions}
            />
            <ShipStatus ships={currentPlayer.ships} grid={currentPlayer.grid} />
          </div>
          {otherPlayers.length > 0 && (
            <div className={isTwoPlayerGame ? 'lg:w-1/2' : 'lg:w-2/3'}>
              <h2 className="text-2xl md:text-3xl font-bold text-slate-300 mb-4 border-b-2 border-slate-700 pb-2">
                {isTwoPlayerGame ? 'Opponent Fleet' : 'Opponent Fleets'}
              </h2>
              <div className={`grid grid-cols-1 ${!isTwoPlayerGame ? 'xl:grid-cols-2' : ''} gap-4 md:gap-6`}>
                {otherPlayers.map(player => {
                  const isActiveTarget = isMyTurn && !player.isEliminated;
                  return (
                  <div key={player.id} className={`p-2 sm:p-4 rounded-xl shadow-lg transition-all duration-300 ${player.isEliminated ? 'bg-red-900/20 opacity-70' : 'bg-slate-800'} ${isActiveTarget ? 'grid-active-turn' : 'border border-transparent'}`}>
                    <Grid
                      grid={currentPlayer.shots[player.id] || createEmptyGrid(game.gridDimensions.rows, game.gridDimensions.cols)}
                      onCellClick={(x, y) => onFireShot(player.id, x, y)}
                      isOpponentGrid={true}
                      isPlayerTurn={isActiveTarget}
                      title={`${player.name} ${player.isEliminated ? '- ELIMINATED' : ''}`}
                      gridDimensions={game.gridDimensions}
                      animatedShot={animatedShot?.targetId === player.id ? animatedShot : null}
                    />
                    <ShipStatus ships={player.ships} isOpponent={true} />
                  </div>
                )})}
              </div>
            </div>
          )}
        </div>
    )
  }

  const renderTacticalMode = () => {
    const opponent = game.players.find(p => p.id !== currentPlayer.id)!;
    const isActiveTarget = isMyTurn && !opponent.isEliminated;
    const playerShipsForGrid = currentPlayer.decoyShip ? [...currentPlayer.ships, currentPlayer.decoyShip] : currentPlayer.ships;

    return (
        <div className="flex flex-col lg:flex-row gap-8 mt-2">
          <div className="bg-slate-800 p-2 sm:p-4 rounded-xl shadow-lg lg:w-1/2">
            <Grid 
                grid={currentPlayer.grid} 
                ships={playerShipsForGrid}
                title={`${currentPlayer.name} (Your Fleet)`}
                gridDimensions={game.gridDimensions}
                onShipPartClick={handleShipClick}
                activeAction={activeAction}
                isPlayerTurn={isMyTurn}
                onCellClick={handleOwnGridClick}
                hoverPreview={hoverPreview}
                onCellMouseEnter={(x, y) => setHoveredCell({x, y})}
                onCellMouseLeave={() => setHoveredCell(null)}
            />
            <ShipStatus ships={playerShipsForGrid} player={currentPlayer} grid={currentPlayer.grid} gameMode={game.gameMode} />
          </div>
          <div className={`p-2 sm:p-4 rounded-xl shadow-lg lg:w-1/2 transition-all duration-300 ${opponent.isEliminated ? 'bg-red-900/20 opacity-70' : 'bg-slate-800'} ${isActiveTarget && activeAction ? 'grid-active-turn' : 'border border-transparent'}`}>
            <Grid
              grid={currentPlayer.shots[opponent.id] || createEmptyGrid(game.gridDimensions.rows, game.gridDimensions.cols)}
              onCellClick={(x, y) => handleOpponentGridClick(opponent.id, x, y)}
              isOpponentGrid={true}
              isPlayerTurn={isActiveTarget}
              title={`${opponent.name} ${opponent.isEliminated ? '- ELIMINATED' : ''}`}
              gridDimensions={game.gridDimensions}
              animatedShot={animatedShot?.targetId === opponent.id ? animatedShot : null}
              radarScanCells={game.radarScanResult?.playerId === currentPlayer.id ? game.radarScanResult.cells : []}
              activeAction={activeAction}
            />
            <ShipStatus ships={opponent.ships} isOpponent={true} gameMode={game.gameMode} player={opponent} />
          </div>
        </div>
    )
  }

  const renderScoreAttackMode = () => {
    const isActiveTarget = isMyTurn;
    return (
        <div className="flex flex-col items-center gap-8 mt-6">
            <div className={`w-full max-w-4xl bg-slate-800 p-2 sm:p-4 rounded-xl shadow-lg transition-all duration-300 ${isActiveTarget ? 'grid-active-turn' : 'border border-transparent'}`}>
                <Grid 
                    grid={currentPlayer.shots[BATTLEFIELD_KEY] || createEmptyGrid(game.gridDimensions.rows, game.gridDimensions.cols)} 
                    ships={game.battlefieldShips}
                    title="Shared Battlefield"
                    onCellClick={(x, y) => onFireShot(null, x, y)}
                    isOpponentGrid={true}
                    isPlayerTurn={isMyTurn}
                    gridDimensions={game.gridDimensions}
                    animatedShot={animatedShot?.targetId === null ? animatedShot : null}
                />
            </div>
            <div className="w-full max-w-sm">
                <ShipStatus ships={game.battlefieldShips!} isOpponent={true} gameMode={game.gameMode}/>
            </div>
        </div>
    )
  }

  return (
    <div className="min-h-screen w-full bg-slate-900 text-white p-2 sm:p-4 md:p-6 fade-in">
      {game.gameMode === 'TACTICAL' && <HelpTab />}
      <div className="max-w-screen-2xl mx-auto">
        <header className="flex flex-col md:flex-row justify-between items-center mb-4 p-4 bg-slate-800 rounded-xl shadow-lg border border-slate-700">
            <div className="flex-1 text-center md:text-left">
                <h1 className="text-3xl md:text-4xl font-bold text-cyan-400 tracking-wider">
                    {game.gameMode === 'SCORE_ATTACK' && 'SCORE ATTACK'}
                    {game.gameMode === 'CLASSIC' && 'CLASSIC BATTLE'}
                    {game.gameMode === 'TACTICAL' && 'TACTICAL COMMAND'}
                </h1>
                 <p className="text-slate-400 mt-1 min-h-[24px]">{statusMessage}</p>
            </div>
            <div className="flex items-center gap-4 mt-4 md:mt-0">
                <div className="text-center p-3 rounded-lg bg-slate-900/50 min-w-[200px]">
                    <p className="text-sm font-bold text-slate-400 uppercase tracking-wider">Turn {game.turn}</p>
                    <div className="flex items-center justify-center gap-2 mt-1">
                        <h2 className={`text-3xl font-bold truncate ${turnIndicatorColor}`}>
                            {turnPlayer?.name || 'Unknown'}
                        </h2>
                    </div>
                </div>
                <GameLog log={game.log} players={game.players} currentUserId={currentPlayer.id} gameMode={game.gameMode} />
                <button 
                    onClick={handleExit} 
                    className="p-3 bg-red-800/50 hover:bg-red-700/50 rounded-full text-slate-200 transition-colors"
                    aria-label="Exit Game"
                >
                    <ExitIcon className="w-6 h-6" />
                </button>
            </div>
        </header>
        
        {isMyTurn && activeAction && game.gameMode === 'TACTICAL' && (
            <ActionPanel activeAction={activeAction} onSetActiveAction={onSetActiveAction} />
        )}

        {game.gameMode === 'SCORE_ATTACK' && <Scoreboard players={game.players} />}
        
        {game.gameMode === 'CLASSIC' && renderClassicMode()}
        {game.gameMode === 'TACTICAL' && renderTacticalMode()}
        {game.gameMode === 'SCORE_ATTACK' && renderScoreAttackMode()}

      </div>
    </div>
  );
};

export default GamePhase;