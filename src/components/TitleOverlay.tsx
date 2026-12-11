import React, { useState } from 'react';
import { formatKeyCodeLabel, type KeybindMap } from '../game/inputConfig';
import {
  filterHoldoutLeaderboard,
  getDailySeedString,
} from '../game/holdoutDirector';
import { MAP_REGISTRY } from '../game/levelLayout';
import type {
  BarrelModId,
  BestMissionRecord,
  DifficultyMode,
  GameMode,
  HoldoutLeaderboardEntry,
  MagazineModId,
  MapId,
  OpticModId,
  PerspectiveMode,
  WeaponId,
  WeaponLoadoutMap,
} from '../game/types';
import { WeaponWorkbench, type WeaponModSlot } from './WeaponWorkbench';

interface TitleOverlayProps {
  selectedMapId: MapId;
  perspective: PerspectiveMode;
  difficulty: DifficultyMode;
  gameMode: GameMode;
  dailySeedEnabled: boolean;
  bestRecord: BestMissionRecord | null;
  holdoutLeaderboard: HoldoutLeaderboardEntry[];
  isTouchLayout: boolean;
  gamepadConnected: boolean;
  keybinds?: KeybindMap;
  weaponMods: WeaponLoadoutMap;
  onSelectMap: (mapId: MapId) => void;
  onUpdateWeaponMod: (
    weaponId: WeaponId,
    slot: WeaponModSlot,
    modId: OpticModId | BarrelModId | MagazineModId,
  ) => void;
  onSelectPerspective: (mode: PerspectiveMode) => void;
  onSelectDifficulty: (mode: DifficultyMode) => void;
  onSelectGameMode: (mode: GameMode) => void;
  onToggleDailySeed: (enabled: boolean) => void;
  onOpenSettings: () => void;
  onDeploy: () => void;
}

export const TitleOverlay: React.FC<TitleOverlayProps> = ({
  selectedMapId,
  perspective,
  difficulty,
  gameMode,
  dailySeedEnabled,
  bestRecord,
  holdoutLeaderboard,
  isTouchLayout,
  gamepadConnected,
  keybinds,
  weaponMods,
  onSelectMap,
  onUpdateWeaponMod,
  onSelectPerspective,
  onSelectDifficulty,
  onSelectGameMode,
  onToggleDailySeed,
  onOpenSettings,
  onDeploy,
}) => {
  const [boardTab, setBoardTab] = useState<'all' | 'daily'>('all');
  const [workbenchOpen, setWorkbenchOpen] = useState(false);
  const mapConfig = MAP_REGISTRY[selectedMapId];
  const todaySeed = getDailySeedString();
  const visibleBoard = filterHoldoutLeaderboard(
    holdoutLeaderboard,
    boardTab === 'daily',
    todaySeed,
  ).slice(0, 5);

  const bestTimeStr = bestRecord
    ? `${String(Math.floor(bestRecord.bestTimeSec / 60)).padStart(2, '0')}:${String(
        bestRecord.bestTimeSec % 60,
      ).padStart(2, '0')}`
    : null;

  const kFwd = formatKeyCodeLabel(keybinds?.moveForward ?? 'KeyW');
  const kLeft = formatKeyCodeLabel(keybinds?.moveLeft ?? 'KeyA');
  const kBack = formatKeyCodeLabel(keybinds?.moveBack ?? 'KeyS');
  const kRight = formatKeyCodeLabel(keybinds?.moveRight ?? 'KeyD');
  const kSprint = formatKeyCodeLabel(keybinds?.sprint ?? 'ShiftLeft');
  const kCrouch = formatKeyCodeLabel(keybinds?.crouch ?? 'KeyC');
  const kProne = formatKeyCodeLabel(keybinds?.prone ?? 'KeyZ');
  const kJump = formatKeyCodeLabel(keybinds?.jump ?? 'Space');
  const kMelee = formatKeyCodeLabel(keybinds?.melee ?? 'KeyT');
  const kLeanL = formatKeyCodeLabel(keybinds?.leanLeft ?? 'KeyQ');
  const kLeanR = formatKeyCodeLabel(keybinds?.leanRight ?? 'KeyE');
  const kMode = formatKeyCodeLabel(keybinds?.fireMode ?? 'KeyB');
  const kFrag = formatKeyCodeLabel(keybinds?.throwGrenade ?? 'KeyG');
  const kSwapG = formatKeyCodeLabel(keybinds?.cycleGrenade ?? 'KeyX');
  const kReload = formatKeyCodeLabel(keybinds?.reload ?? 'KeyR');
  const kView = formatKeyCodeLabel(keybinds?.switchPerspective ?? 'KeyV');

  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between p-4 sm:p-8 md:p-10 [@media(max-height:460px)]:p-4 pointer-events-none overflow-y-auto tactical-fade-in"
      style={{
        background:
          'linear-gradient(90deg, rgba(12,16,22,0.84) 0%, rgba(12,16,22,0.48) 38%, rgba(12,16,22,0.08) 70%, rgba(12,16,22,0.18) 100%)',
      }}
    >
      {/* Top Tactical Sector Identification & Telemetry Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0 pointer-events-auto">
        <div className="flex flex-wrap items-center gap-3 text-[11px] sm:text-xs tracking-widest text-slate-300/85 font-mono-num uppercase">
          <span className="text-[#e08a2e] font-bold">{mapConfig.shortCode}</span>
          <span aria-hidden="true">//</span>
          <span>{mapConfig.locationLabel}</span>
          {bestRecord && bestTimeStr && (
            <span className="chamfer-sm px-2.5 py-1 border border-[#e08a2e]/50 bg-[#e08a2e]/15 text-[#e08a2e] text-[10px] font-bold">
              BEST {bestRecord.bestRank} · {bestTimeStr} · {bestRecord.accuracyPct}% ACC
            </span>
          )}
          {gamepadConnected && (
            <span className="chamfer-sm px-2.5 py-1 border border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#38bdf8] text-[10px] font-bold">
              GAMEPAD LINKED
            </span>
          )}
        </div>

        <button
          type="button"
          data-testid="title-settings-btn"
          onClick={onOpenSettings}
          className="chamfer-sm px-3.5 py-1.5 border border-white/18 bg-[#131922]/90 hover:border-[#e08a2e]/70 text-[#eef2f6] text-[11px] font-mono-num font-semibold tracking-wider uppercase cursor-pointer transition-colors"
        >
          Controls &amp; System
        </button>
      </div>

      {/* Main Content Area: Left Command Hub + Optional Right Holdout Leaderboard */}
      <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-5 my-auto py-2 sm:py-3 [@media(max-height:460px)]:py-1">
        <div className="max-w-2xl pointer-events-auto">
          <div className="mb-2.5 sm:mb-3 [@media(max-height:460px)]:mb-1.5">
            <svg
              viewBox="0 0 380 86"
              className="w-full max-w-[250px] sm:max-w-[340px] [@media(max-height:460px)]:max-w-[220px] h-auto hud-svg-shadow"
              aria-label={`IRONBOUND: ${mapConfig.name}`}
            >
              {/* Tactical Shield + Reticle Emblem */}
              <g transform="translate(4, 8)">
                <polygon
                  points="32,2 60,14 54,50 32,68 10,50 4,14"
                  fill="rgba(19, 25, 34, 0.92)"
                  stroke="#e08a2e"
                  strokeWidth="2.2"
                />
                <circle cx="32" cy="34" r="13" fill="none" stroke="#eef2f6" strokeWidth="1.6" />
                <line x1="32" y1="15" x2="32" y2="25" stroke="#e08a2e" strokeWidth="2" />
                <line x1="32" y1="43" x2="32" y2="53" stroke="#e08a2e" strokeWidth="2" />
                <line x1="13" y1="34" x2="23" y2="34" stroke="#e08a2e" strokeWidth="2" />
                <line x1="41" y1="34" x2="51" y2="34" stroke="#e08a2e" strokeWidth="2" />
                <circle cx="32" cy="34" r="2.5" fill="#e08a2e" />
              </g>

              {/* Title Typography */}
              <text
                x="82"
                y="47"
                fill="#eef2f6"
                fontFamily="Chakra Petch, sans-serif"
                fontWeight="700"
                fontSize="40"
                letterSpacing="3"
              >
                IRONBOUND
              </text>
              <line x1="84" y1="57" x2="368" y2="57" stroke="rgba(238,242,246,0.22)" strokeWidth="1" />
              <text
                x="84"
                y="76"
                fill="#e08a2e"
                fontFamily="JetBrains Mono, monospace"
                fontWeight="700"
                fontSize="13"
                letterSpacing="4"
              >
                {mapConfig.operationName}
              </text>
            </svg>
          </div>

          <p className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-3 [@media(max-height:460px)]:mb-2 max-w-lg">
            {gameMode === 'holdout' ? mapConfig.holdoutDescription : mapConfig.description}
          </p>

          {/* Deployment Theater Selector: Sector 09 vs Karachi — The Old City */}
          <div className="mb-3 [@media(max-height:460px)]:mb-2">
            <div className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400 mb-1 [@media(max-height:460px)]:hidden">
              Deployment Theater
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-w-2xl">
              {(['sector_09', 'karachi_old_city'] as const).map((mId) => {
                const cfg = MAP_REGISTRY[mId];
                const active = selectedMapId === mId;
                return (
                  <button
                    key={mId}
                    type="button"
                    data-testid={`map-card-${mId}`}
                    aria-pressed={active}
                    onClick={() => onSelectMap(mId)}
                    className={`chamfer-sm px-3 py-2 border text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[#e08a2e] bg-[#161b24]/92 text-[#eef2f6]'
                        : 'border-white/15 bg-[#131922]/92 hover:border-white/35 text-slate-300 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="font-display text-xs font-bold tracking-wide uppercase leading-tight">
                        {cfg.name}
                      </span>
                      <span
                        className={`text-[9px] font-mono-num font-bold uppercase px-1.5 py-0.5 border shrink-0 ${
                          active
                            ? 'border-[#e08a2e] bg-[#e08a2e] text-[#0c1016]'
                            : 'border-white/15 bg-[#0c1016] text-slate-400'
                        }`}
                      >
                        {active ? 'ACTIVE' : 'SELECT'}
                      </span>
                    </div>
                    <div className="text-[10px] font-mono-num text-slate-400 truncate">
                      {cfg.subtitle}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Operation Mode + Daily Seed */}
          <div className="flex flex-wrap items-end gap-3 mb-3 [@media(max-height:460px)]:mb-2">
            <div>
              <div className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400 mb-1 [@media(max-height:460px)]:hidden">
                Operation Mode
              </div>
              <div className="inline-flex p-1 chamfer-sm bg-[#131922] border border-white/15">
                <button
                  type="button"
                  data-testid="mode-mission-btn"
                  onClick={() => onSelectGameMode('mission')}
                  className={`px-3 sm:px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    gameMode === 'mission'
                      ? 'bg-[#e08a2e] text-[#0c1016]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Campaign Mission
                </button>
                <button
                  type="button"
                  data-testid="mode-holdout-btn"
                  onClick={() => onSelectGameMode('holdout')}
                  className={`px-3 sm:px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    gameMode === 'holdout'
                      ? 'bg-[#e08a2e] text-[#0c1016]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  15-Wave Holdout
                </button>
              </div>
            </div>

            {gameMode === 'holdout' && (
              <div>
                <div className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400 mb-1 [@media(max-height:460px)]:hidden">
                  Wave Seed
                </div>
                <button
                  type="button"
                  data-testid="daily-seed-toggle"
                  onClick={() => onToggleDailySeed(!dailySeedEnabled)}
                  className={`chamfer-sm px-3 py-2 border text-xs font-mono-num font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                    dailySeedEnabled
                      ? 'border-[#38bdf8] bg-[#38bdf8]/18 text-[#38bdf8]'
                      : 'border-white/15 bg-[#131922] text-slate-300 hover:text-white'
                  }`}
                >
                  {dailySeedEnabled ? `Daily Seed · ${todaySeed}` : 'Standard Random Seed'}
                </button>
              </div>
            )}
          </div>

          {/* Perspective & Difficulty Selectors */}
          <div className="flex flex-wrap items-center gap-3 mb-4 sm:mb-5 [@media(max-height:460px)]:mb-2">
            <div>
              <div className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400 mb-1 [@media(max-height:460px)]:hidden">
                Camera Perspective
              </div>
              <div className="inline-flex p-1 chamfer-sm bg-[#131922] border border-white/15">
                <button
                  type="button"
                  onClick={() => onSelectPerspective('fps')}
                  className={`px-3 sm:px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    perspective === 'fps'
                      ? 'bg-[#e08a2e] text-[#0c1016]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  First-Person (FPS)
                </button>
                <button
                  type="button"
                  onClick={() => onSelectPerspective('tps')}
                  className={`px-3 sm:px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    perspective === 'tps'
                      ? 'bg-[#e08a2e] text-[#0c1016]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Third-Person (TPS)
                </button>
              </div>
            </div>

            <div>
              <div className="text-[10px] font-mono-num uppercase tracking-wider text-slate-400 mb-1 [@media(max-height:460px)]:hidden">
                Difficulty Tier
              </div>
              <div className="inline-flex p-1 chamfer-sm bg-[#131922] border border-white/15">
                <button
                  type="button"
                  onClick={() => onSelectDifficulty('standard')}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    difficulty === 'standard'
                      ? 'bg-[#38bdf8] text-[#0c1016]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => onSelectDifficulty('veteran')}
                  className={`px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    difficulty === 'veteran'
                      ? 'bg-red-500 text-[#eef2f6]'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  Veteran
                </button>
              </div>
            </div>
          </div>

          {/* Primary Deploy CTA & Quick System Action */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              data-start="true"
              onClick={onDeploy}
              className="chamfer-cta font-display px-6 sm:px-7 py-3 text-sm sm:text-base font-bold tracking-wider uppercase bg-[#e08a2e] hover:bg-[#ef983b] text-[#0c1016] transition-colors shadow-lg cursor-pointer whitespace-nowrap shrink-0"
            >
              {gameMode === 'holdout' ? 'Deploy Holdout' : 'Deploy to Sector'}
            </button>

            <button
              type="button"
              data-testid="open-workbench-btn"
              onClick={() => setWorkbenchOpen(true)}
              className="chamfer-sm px-3.5 py-3 text-xs font-mono-num font-semibold tracking-wider uppercase border border-[#e08a2e]/45 bg-[#131922]/90 hover:border-[#e08a2e] text-[#e08a2e] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Loadout Workbench
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className="chamfer-sm px-3.5 py-3 text-xs font-mono-num font-semibold tracking-wider uppercase border border-white/18 bg-[#131922]/85 hover:border-[#38bdf8]/65 text-slate-200 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Configure Binds
            </button>
          </div>
        </div>

        {/* Holdout Top-5 Leaderboard Panel */}
        {gameMode === 'holdout' && (
          <div
            data-testid="holdout-leaderboard-card"
            className="w-full max-w-xs chamfer-panel border border-white/15 p-3.5 pointer-events-auto shrink-0 tactical-panel-enter"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
          >
            <div className="flex items-center justify-between gap-2 mb-2.5 pb-1.5 border-b border-white/10">
              <span className="font-display text-xs font-bold uppercase tracking-wider text-[#e08a2e]">
                Holdout Leaderboard
              </span>
              <div className="inline-flex border border-white/15 bg-[#131922] text-[10px] font-mono-num">
                <button
                  type="button"
                  onClick={() => setBoardTab('all')}
                  className={`px-2 py-0.5 cursor-pointer ${
                    boardTab === 'all' ? 'bg-[#e08a2e] text-[#0c1016] font-bold' : 'text-slate-300'
                  }`}
                >
                  All Runs
                </button>
                <button
                  type="button"
                  onClick={() => setBoardTab('daily')}
                  className={`px-2 py-0.5 cursor-pointer ${
                    boardTab === 'daily' ? 'bg-[#38bdf8] text-[#0c1016] font-bold' : 'text-slate-300'
                  }`}
                >
                  Daily
                </button>
              </div>
            </div>

            {visibleBoard.length === 0 ? (
              <div className="text-[11px] font-mono-num text-slate-400 py-3 text-center">
                {boardTab === 'daily'
                  ? `No runs logged for ${todaySeed} yet.`
                  : 'Deploy Holdout to record your first run.'}
              </div>
            ) : (
              <div className="flex flex-col gap-1.5">
                {visibleBoard.map((entry, idx) => (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-2 px-2 py-1 bg-[#131922]/90 border border-white/8 text-[11px] font-mono-num"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-[#e08a2e] font-bold">#{idx + 1}</span>
                      <span className="text-[#eef2f6] font-semibold">W{entry.waveReached}</span>
                      <span className="text-[10px] text-slate-400 truncate">
                        {entry.isDailySeed ? 'DAILY' : entry.difficulty.toUpperCase()}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[#38bdf8] font-bold">{entry.score}</span>
                      <span className="text-[10px] text-slate-300">{entry.rank}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Dynamic Control Hint Line */}
      <div className="text-[10px] sm:text-xs text-slate-300/85 font-mono-num tracking-wide hud-text-shadow shrink-0">
        {isTouchLayout
          ? 'Left Stick Move/Sprint · Drag Right Aim · Hold Fire · MLE Bash · L/R Lean · FRG/SMK/FLS · ADS / Reload / Crouch / Prone / Vault'
          : `${kFwd}${kLeft}${kBack}${kRight} Move · ${kSprint} Sprint/Breath · ${kCrouch} Slide/Crouch · ${kProne} Prone · ${kJump} Jump/Vault · ${kMelee} Melee · ${kLeanL}/${kLeanR} Lean · ${kMode} Mode · Hold ${kFrag}/${kSwapG} Grenade · ${kReload} Reload · ${kView} View`}
      </div>

      {/* Compact Loadout Workbench Drawer/Modal */}
      {workbenchOpen && (
        <div
          data-testid="title-workbench-modal"
          className="fixed inset-0 z-30 flex items-center justify-center p-4 pointer-events-auto tactical-fade-in"
          style={{ backgroundColor: 'rgba(8, 11, 16, 0.84)' }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="workbench-heading"
            className="w-full max-w-2xl max-h-[90dvh] overflow-y-auto chamfer-panel border border-white/18 p-4 sm:p-5 shadow-2xl tactical-panel-enter"
            style={{ backgroundColor: '#131922' }}
          >
            <div className="h-1 w-full hazard-stripe border border-[#e08a2e]/25 mb-3" />
            <div className="flex items-center justify-between gap-3 mb-3 pb-2 border-b border-white/10">
              <div>
                <div className="text-[10px] font-mono-num font-bold tracking-widest text-[#e08a2e] uppercase">
                  Armory Pre-Deployment
                </div>
                <h2
                  id="workbench-heading"
                  className="font-display text-xl font-bold text-[#eef2f6] uppercase"
                >
                  Weapon Loadout Workbench
                </h2>
              </div>
              <button
                type="button"
                data-testid="close-workbench-btn"
                onClick={() => setWorkbenchOpen(false)}
                className="chamfer-sm px-3 py-1.5 border border-white/18 bg-[#0c1016] hover:border-[#e08a2e] text-xs font-mono-num font-bold text-slate-200 uppercase cursor-pointer"
              >
                Save &amp; Close
              </button>
            </div>
            <WeaponWorkbench weaponMods={weaponMods} onChangeMod={onUpdateWeaponMod} />
          </div>
        </div>
      )}
    </div>
  );
};
