import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { TacticalShooterEngine } from './game/engine';
import type {
  AssetLoadProgress,
  AudioBusId,
  AudioDiagnosticSnapshot,
  BarrelModId,
  BestMissionRecord,
  DifficultyMode,
  FastHudTelemetry,
  GameMode,
  GamePhase,
  GameSettings,
  HoldoutLeaderboardEntry,
  HudSnapshot,
  MagazineModId,
  MapId,
  MovementDebugSnapshot,
  OpticModId,
  PerfStatsSnapshot,
  PerspectiveMode,
  RunSummary,
  WeaponId,
} from './game/types';
import { RADAR_HALF_EXTENT } from './game/levelLayout';
import {
  SETTINGS_STORAGE_KEY,
  createDefaultSettings,
  resolveSettingsFromStorage,
} from './game/inputConfig';
import {
  HOLDOUT_MAX_WAVES,
  getDailySeedString,
  loadHoldoutLeaderboardFromStorage,
  recordHoldoutLeaderboardEntry,
} from './game/holdoutDirector';
import { computeOperatorRank, updateBestMissionRecord } from './game/physics';
import { createDefaultWeaponMods, createInitialLoadout } from './game/weapons';
import { LoadingOverlay } from './components/LoadingOverlay';
import { GameHUD } from './components/GameHUD';
import type { WeaponModSlot } from './components/WeaponWorkbench';

const TitleOverlay = lazy(() =>
  import('./components/TitleOverlay').then((m) => ({ default: m.TitleOverlay })),
);
const MobileControls = lazy(() =>
  import('./components/MobileControls').then((m) => ({ default: m.MobileControls })),
);
const PauseModal = lazy(() =>
  import('./components/PauseModal').then((m) => ({ default: m.PauseModal })),
);
const QuartermasterModal = lazy(() =>
  import('./components/QuartermasterModal').then((m) => ({ default: m.QuartermasterModal })),
);
const EndScreenModal = lazy(() =>
  import('./components/EndScreenModal').then((m) => ({ default: m.EndScreenModal })),
);
const PerfOverlay = lazy(() =>
  import('./components/PerfOverlay').then((m) => ({ default: m.PerfOverlay })),
);
const GeoValidationOverlay = lazy(() =>
  import('./components/GeoValidationOverlay').then((m) => ({ default: m.GeoValidationOverlay })),
);
const AudioDebugOverlay = lazy(() =>
  import('./components/AudioDebugOverlay').then((m) => ({ default: m.AudioDebugOverlay })),
);
const MovementDebugOverlay = lazy(() =>
  import('./components/MovementDebugOverlay').then((m) => ({ default: m.MovementDebugOverlay })),
);

const BEST_RECORD_STORAGE_KEY = 'ironbound_best_record_v1';

function loadBestRecord(): BestMissionRecord | null {
  try {
    const raw = window.localStorage.getItem(BEST_RECORD_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BestMissionRecord;
    if (typeof parsed.bestTimeSec === 'number' && typeof parsed.bestRank === 'string') {
      return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function loadStoredSettings(): GameSettings {
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    return resolveSettingsFromStorage(raw, 'ultra');
  } catch {
    return createDefaultSettings('ultra');
  }
}

function saveStoredSettings(next: GameSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

function detectMobileOrTouch(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const isLandscapePhone = window.innerHeight < 520 && window.innerWidth <= 960;
  return coarse || navigator.maxTouchPoints > 0 || window.innerWidth < 768 || isLandscapePhone;
}

function resolveMapOverrideFromUrl(): MapId | undefined {
  if (typeof window === 'undefined') return undefined;
  const search = new URLSearchParams(window.location.search);
  if (search.get('lab') === '1') return 'movement_lab';
  const param = search.get('map')?.toLowerCase();
  if (param === 'movement_lab' || param === 'lab') return 'movement_lab';
  if (param === 'karachi' || param === 'karachi_old_city') return 'karachi_old_city';
  if (param === 'sector_09' || param === 'sector09') return 'sector_09';
  return undefined;
}

const INITIAL_LOAD_PROGRESS: AssetLoadProgress = {
  loaded: 0,
  total: 16,
  progress: 0.05,
  stageLabel: 'Initializing WebGL Pipeline & Scene Shaders',
  ready: false,
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  mode: 'mission',
  mapId: 'sector_09',
  mapBoundsExtent: RADAR_HALF_EXTENT,
  perspective: 'tps',
  health: 100,
  maxHealth: 100,
  armor: 75,
  maxArmor: 100,
  stamina: 100,
  isCrouching: false,
  isProne: false,
  isSprinting: false,
  isAds: false,
  isHoldingBreath: false,
  isReloading: false,
  reloadProgress: 0,
  leanAmount: 0,
  canVault: false,
  fragCount: 3,
  smokeCount: 2,
  flashCount: 2,
  activeGrenadeType: 'frag',
  activeWeaponId: 'ar',
  activeSlot: 1,
  weapons: createInitialLoadout(),
  objectiveTitle: '01. Clear Outer Courtyard',
  objectiveDetail: 'Neutralize hostile patrol and Watchtower sniper guarding the logistics yard',
  objectiveProgress: '0/4 Hostiles',
  stageIndex: 1,
  kills: 0,
  headshots: 0,
  enemiesRemaining: 16,
  interactionPrompt: null,
  pointerLocked: false,
  crosshairSpreadPx: 8,
  hitMarkerType: 'none',
  damageFlash: 0,
  suppressionFlash: 0,
  flashBlindAlpha: 0,
  incomingFragDist: null,
  headingDeg: 0,
  playerX: 0,
  playerZ: 56,
  currentZone: {
    id: 'logistics_yard',
    label: 'Logistics Yard',
  },
  objectiveBeacon: {
    x: -12,
    z: 28,
    distM: 30,
    relDeg: -22,
    label: 'HOSTILE',
  },
  aimedTarget: null,
  bossHud: null,
  compassThreats: [],
  radarContacts: [],
  radarObstacles: [],
  barrelBlocked: false,
  grenadeCookPct: 0,
  crouchMode: 'hold',
  weaponMods: createDefaultWeaponMods(),
  extractionFinale: null,
  commanderPhase: 1,
  pickupNotice: null,
  stageBanner: null,
  combatCallout: null,
  damageDirectionAngle: 0,
  killFeed: [],
  elapsedSec: 0,
  shotsFired: 0,
  shotsHit: 0,
  gamepadConnected: false,
  wave: 1,
  maxWaves: HOLDOUT_MAX_WAVES,
  waveState: 'combat',
  waveCountdownSec: 0,
  credits: 0,
  score: 0,
  directorPhase: 'build_up',
  directorIntensity: 0.22,
  dailySeed: null,
  shopOpen: false,
  nearQuartermaster: false,
  upgrades: { damageTier: 0, reloadTier: 0, magTier: 0 },
  perks: [],
  subtitles: [],
  colorBlindMode: 'off',
  bloodIntensity: 1,
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TacticalShooterEngine | null>(null);
  const fastHudListenerRef = useRef<((fast: FastHudTelemetry) => void) | null>(null);

  const registerFastHudListener = useCallback(
    (cb: ((fast: FastHudTelemetry) => void) | null) => {
      fastHudListenerRef.current = cb;
    },
    [],
  );

  const [phase, setPhase] = useState<GamePhase>('title');
  const [initialBootSettings] = useState<GameSettings>(() => {
    const base = loadStoredSettings();
    const urlMap = resolveMapOverrideFromUrl();
    return urlMap ? { ...base, selectedMapId: urlMap } : base;
  });
  const [settings, setSettings] = useState<GameSettings>(initialBootSettings);
  const [perspective, setPerspective] = useState<PerspectiveMode>(initialBootSettings.perspective);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [loadProgress, setLoadProgress] = useState<AssetLoadProgress>(INITIAL_LOAD_PROGRESS);
  const [isAutostart] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('autostart') === '1'
      : false,
  );
  const [titleSettingsOpen, setTitleSettingsOpen] = useState(false);
  const [isMuted, setIsMuted] = useState<boolean>(() => Boolean(initialBootSettings.muted));
  const [isTouchLayout, setIsTouchLayout] = useState<boolean>(() => detectMobileOrTouch());
  const [touchOverride, setTouchOverride] = useState<boolean | null>(null);
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [bestRecord, setBestRecord] = useState<BestMissionRecord | null>(() => loadBestRecord());
  const [holdoutLeaderboard, setHoldoutLeaderboard] = useState<HoldoutLeaderboardEntry[]>(() =>
    loadHoldoutLeaderboardFromStorage(),
  );
  const [isNewBest, setIsNewBest] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [showPerfOverlay, setShowPerfOverlay] = useState(false);
  const [showGeoOverlay, setShowGeoOverlay] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('qaGeo') === '1'
      : false,
  );
  const [showAudioDebug, setShowAudioDebug] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('qaAudio') === '1'
      : false,
  );
  const [showMovementDebug, setShowMovementDebug] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('qaMove') === '1'
      : false,
  );
  const [movementDebugSnapshot, setMovementDebugSnapshot] =
    useState<MovementDebugSnapshot | null>(null);
  const [audioDebugSnapshot, setAudioDebugSnapshot] = useState<AudioDiagnosticSnapshot | null>(
    null,
  );
  const [perfStats, setPerfStats] = useState<PerfStatsSnapshot | null>(null);

  const effectiveTouchLayout = touchOverride !== null ? touchOverride : isTouchLayout;

  useEffect(() => {
    const onResize = () => {
      setIsTouchLayout(detectMobileOrTouch());
    };
    const onFirstTouch = () => {
      setIsTouchLayout(true);
      engineRef.current?.setTouchActive(true);
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('touchstart', onFirstTouch, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('touchstart', onFirstTouch);
    };
  }, []);

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    document.body.dataset.state = 'title';

    let fallbackReadyTimer = 0;

    try {
      const urlMap = resolveMapOverrideFromUrl();
      const bootMapId = urlMap ?? initialBootSettings.selectedMapId ?? 'sector_09';
      const engine = new TacticalShooterEngine(mount, {
        onHudUpdate: (snap) => {
          setHud(snap);
          setPerspective(snap.perspective);
          setSettings((prev) => {
            if (prev.perspective === snap.perspective) return prev;
            const next = { ...prev, perspective: snap.perspective };
            saveStoredSettings(next);
            return next;
          });
        },
        onFastHudUpdate: (fast) => {
          fastHudListenerRef.current?.(fast);
        },
        onGameOver: (runSummary) => {
          setSummary(runSummary);
          if (runSummary.mode === 'holdout') {
            const entry: HoldoutLeaderboardEntry = {
              id: `ho_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
              dateSeed: runSummary.dailySeed ?? getDailySeedString(),
              isDailySeed: Boolean(runSummary.dailySeed),
              difficulty: runSummary.difficulty ?? 'standard',
              waveReached: runSummary.waveReached ?? runSummary.stageReached,
              victory: runSummary.victory,
              score: runSummary.score ?? 0,
              kills: runSummary.kills,
              headshots: runSummary.headshots,
              elapsedSec: runSummary.elapsedSec,
              rank: computeOperatorRank(runSummary),
              timestamp: Date.now(),
            };
            const prevTop = loadHoldoutLeaderboardFromStorage()[0]?.score ?? -1;
            const updatedBoard = recordHoldoutLeaderboardEntry(entry);
            setHoldoutLeaderboard(updatedBoard);
            setIsNewBest((runSummary.score ?? 0) > prevTop);
            return;
          }
          setBestRecord((prev) => {
            const { record, isNewBest: nextBest } = updateBestMissionRecord(prev, runSummary);
            setIsNewBest(nextBest);
            if (nextBest && record) {
              try {
                window.localStorage.setItem(BEST_RECORD_STORAGE_KEY, JSON.stringify(record));
              } catch {
                // ignore storage errors
              }
            }
            return record;
          });
        },
        onPhaseChange: (nextPhase) => {
          setPhase(nextPhase);
          if (nextPhase !== 'title') {
            setTitleSettingsOpen(false);
          }
        },
        onLoadProgress: (progress) => {
          setLoadProgress(progress);
        },
        onPerfUpdate: (stats) => {
          setPerfStats(stats);
        },
        onTogglePerfOverlay: () => {
          setShowPerfOverlay((prev) => !prev);
        },
        onToggleGeoOverlay: () => {
          setShowGeoOverlay((prev) => !prev);
        },
        onToggleAudioDebug: () => {
          setShowAudioDebug((prev) => !prev);
        },
        onToggleMovementDebug: () => {
          setShowMovementDebug((prev) => !prev);
        },
        onMovementDebugUpdate: (snap) => {
          setMovementDebugSnapshot(snap);
        },
      }, bootMapId);
      if (detectMobileOrTouch()) {
        engine.setTouchActive(true);
      }
      engineRef.current = engine;
      if (
        urlMap === 'movement_lab' ||
        new URLSearchParams(window.location.search).get('qaMove') === '1'
      ) {
        (window as unknown as Record<string, unknown>).__IRONBOUND_QA_ENGINE__ = engine;
        setMovementDebugSnapshot(engine.getMovementDebugSnapshot());
      }

      const engineDefaults = engine.getSettings();
      let storedRaw: string | null = null;
      try {
        storedRaw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      } catch {
        storedRaw = null;
      }
      const hydratedBase = resolveSettingsFromStorage(storedRaw, engineDefaults.quality);
      const hydrated: GameSettings = urlMap ? { ...hydratedBase, selectedMapId: urlMap } : hydratedBase;
      engine.updateSettings(hydrated);
      setSettings(hydrated);
      setPerspective(hydrated.perspective);
      setIsMuted(Boolean(hydrated.muted));

      // Guarantee loading gate never stalls permanently if a slow/offline external request hangs
      fallbackReadyTimer = window.setTimeout(() => {
        setLoadProgress((prev) =>
          prev.ready ? prev : { ...prev, progress: 1, stageLabel: 'Theater Systems Ready', ready: true },
        );
      }, 4500);

      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        engine.startNewMission(hydrated.perspective, false, {
          mode: hydrated.gameMode ?? 'mission',
          dailySeedEnabled: Boolean(hydrated.dailySeedEnabled),
          mapId: hydrated.selectedMapId ?? 'sector_09',
        });
      }

      return () => {
        window.clearTimeout(fallbackReadyTimer);
        delete (window as unknown as Record<string, unknown>).__IRONBOUND_QA_ENGINE__;
        engine.dispose();
        engineRef.current = null;
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Unable to initialize 3D WebGL context.');
      return;
    }
  }, []);

  useEffect(() => {
    if (!showAudioDebug) {
      setAudioDebugSnapshot(null);
      return;
    }
    if (document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      try {
        document.exitPointerLock();
      } catch {
        // ignore pointer lock release errors
      }
    }
    const syncDiag = () => {
      if (engineRef.current) {
        setAudioDebugSnapshot(engineRef.current.getAudioDiagnostics());
      }
    };
    syncDiag();
    const id = window.setInterval(syncDiag, 200);
    return () => window.clearInterval(id);
  }, [showAudioDebug]);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => {
      const mergedAudioBuses =
        partial.audioBusVolumes !== undefined
          ? { ...prev.audioBusVolumes, ...partial.audioBusVolumes }
          : prev.audioBusVolumes;
      const next = { ...prev, ...partial, audioBusVolumes: mergedAudioBuses };
      saveStoredSettings(next);
      engineRef.current?.updateSettings(partial);
      if (partial.perspective) setPerspective(partial.perspective);
      if (partial.muted !== undefined) setIsMuted(Boolean(partial.muted));
      return next;
    });
  }, []);

  const handleUpdateWeaponMod = useCallback(
    (
      weaponId: WeaponId,
      slot: WeaponModSlot,
      modId: OpticModId | BarrelModId | MagazineModId,
    ) => {
      setSettings((prev) => {
        const currentMods = prev.weaponMods ?? createDefaultWeaponMods();
        const nextMods = {
          ...currentMods,
          [weaponId]: {
            ...currentMods[weaponId],
            [slot]: modId,
          },
        };
        const next = { ...prev, weaponMods: nextMods };
        saveStoredSettings(next);
        engineRef.current?.updateSettings({ weaponMods: nextMods });
        return next;
      });
    },
    [],
  );

  const handleSelectPerspective = (mode: PerspectiveMode) => {
    handleUpdateSettings({ perspective: mode });
  };

  const handleSelectDifficulty = (mode: DifficultyMode) => {
    handleUpdateSettings({ difficulty: mode });
  };

  const handleSelectGameMode = (mode: GameMode) => {
    handleUpdateSettings({ gameMode: mode });
  };

  const handleToggleDailySeed = (enabled: boolean) => {
    handleUpdateSettings({ dailySeedEnabled: enabled });
  };

  const handleDeploy = () => {
    setSummary(null);
    setIsNewBest(false);
    setTitleSettingsOpen(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    engineRef.current?.setTouchActive(effectiveTouchLayout);
    engineRef.current?.startNewMission(perspective, true, {
      mode: settings.gameMode ?? 'mission',
      dailySeedEnabled: Boolean(settings.dailySeedEnabled),
      mapId: settings.selectedMapId ?? 'sector_09',
    });
  };

  const handleToggleTouchLayout = (enabled: boolean) => {
    setTouchOverride(enabled);
    setIsTouchLayout(enabled);
    engineRef.current?.setTouchActive(enabled);
  };

  const handleRebindingChange = useCallback((active: boolean) => {
    engineRef.current?.setKeyRebinding(active);
  }, []);

  const handleResume = () => {
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    engineRef.current?.setPhase('playing');
    engineRef.current?.requestPointerLockSafe();
  };

  const handleRestart = () => {
    setSummary(null);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    engineRef.current?.startNewMission(perspective, true, {
      mode: settings.gameMode ?? 'mission',
      dailySeedEnabled: Boolean(settings.dailySeedEnabled),
      mapId: settings.selectedMapId ?? 'sector_09',
    });
  };

  const handleReturnTitle = () => {
    setSummary(null);
    setTitleSettingsOpen(false);
    engineRef.current?.setPhase('title');
  };

  const handleToggleMute = () => {
    if (!engineRef.current) return;
    const nextMuted = engineRef.current.toggleMute();
    setIsMuted(nextMuted);
    setSettings((prev) => {
      const next = { ...prev, muted: nextMuted };
      saveStoredSettings(next);
      return next;
    });
  };

  const handleTogglePerspective = () => {
    const next: PerspectiveMode = perspective === 'fps' ? 'tps' : 'fps';
    handleSelectPerspective(next);
  };

  const handleSelectWeapon = (slotIdx: number) => {
    const keyCode = settings.keybinds?.[`slot${slotIdx + 1}` as keyof typeof settings.keybinds] ?? `Digit${slotIdx + 1}`;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: keyCode }));
  };

  const showLoadingGate = !webglError && !isAutostart && !loadProgress.ready && phase === 'title';

  return (
    <main className="relative w-full h-full overflow-hidden bg-[#0c1016] touch-none">
      {/* Isolated WebGL Viewport Container */}
      <div
        ref={canvasMountRef}
        data-testid="game-canvas-mount"
        className="w-full h-full touch-none"
      />

      {webglError && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0c1016] p-6">
          <div className="max-w-md chamfer-panel border border-red-500/40 bg-[#131922] p-6">
            <h1 className="font-display text-xl font-bold text-[#eef2f6] mb-2">
              3D Graphics Context Unavailable
            </h1>
            <p className="text-sm text-slate-300">{webglError}</p>
          </div>
        </div>
      )}

      {showLoadingGate && <LoadingOverlay loadProgress={loadProgress} />}

      <Suspense fallback={null}>
        {!webglError && !showLoadingGate && phase === 'title' && (
          <TitleOverlay
            selectedMapId={settings.selectedMapId ?? 'sector_09'}
            perspective={perspective}
            difficulty={settings.difficulty}
            gameMode={settings.gameMode ?? 'mission'}
            dailySeedEnabled={Boolean(settings.dailySeedEnabled)}
            bestRecord={bestRecord}
            holdoutLeaderboard={holdoutLeaderboard}
            isTouchLayout={effectiveTouchLayout}
            gamepadConnected={Boolean(hud.gamepadConnected)}
            keybinds={settings.keybinds}
            weaponMods={settings.weaponMods ?? createDefaultWeaponMods()}
            onSelectMap={(mapId) => handleUpdateSettings({ selectedMapId: mapId })}
            onUpdateWeaponMod={handleUpdateWeaponMod}
            onSelectPerspective={handleSelectPerspective}
            onSelectDifficulty={handleSelectDifficulty}
            onSelectGameMode={handleSelectGameMode}
            onToggleDailySeed={handleToggleDailySeed}
            onOpenSettings={() => setTitleSettingsOpen(true)}
            onDeploy={handleDeploy}
          />
        )}

        {!webglError && phase === 'title' && titleSettingsOpen && (
          <PauseModal
            mode="title"
            settings={settings}
            isTouchLayout={effectiveTouchLayout}
            gamepadConnected={Boolean(hud.gamepadConnected)}
            onToggleTouchLayout={handleToggleTouchLayout}
            onUpdateSettings={handleUpdateSettings}
            onRebindingChange={handleRebindingChange}
            onResume={() => setTitleSettingsOpen(false)}
            onRestart={handleDeploy}
            onTitle={() => setTitleSettingsOpen(false)}
          />
        )}

        {!webglError && phase === 'playing' && (
          <>
            <GameHUD
              hud={hud}
              registerFastHudListener={registerFastHudListener}
              isMuted={isMuted}
              isTouchLayout={effectiveTouchLayout}
              keybinds={settings.keybinds}
              onToggleMute={handleToggleMute}
              onTogglePerspective={handleTogglePerspective}
              onPause={() => engineRef.current?.setPhase('paused')}
              onRestart={handleRestart}
              onSelectWeapon={handleSelectWeapon}
              onCycleFireMode={() => engineRef.current?.cycleActiveFireMode()}
              onThrowGrenade={() => engineRef.current?.triggerThrowGrenade()}
              onCycleGrenade={() => engineRef.current?.cycleGrenadeType()}
              onSkipIntermission={() => engineRef.current?.skipHoldoutIntermission()}
            />
            {effectiveTouchLayout && !hud.shopOpen && (
              <MobileControls
                isAds={hud.isAds}
                isHoldingBreath={hud.isHoldingBreath}
                activeWeaponId={hud.activeWeaponId}
                isCrouching={hud.isCrouching}
                isProne={hud.isProne}
                isSprinting={hud.isSprinting}
                isReloading={hud.isReloading}
                leanAmount={hud.leanAmount}
                canVault={hud.canVault}
                fragCount={hud.fragCount}
                smokeCount={hud.smokeCount}
                flashCount={hud.flashCount}
                activeGrenadeType={hud.activeGrenadeType}
                interactionPrompt={hud.interactionPrompt}
                onMove={(nx, ny, sprint) => engineRef.current?.setVirtualMove(nx, ny, sprint)}
                onLookDelta={(dx, dy) => engineRef.current?.addLookDelta(dx, dy)}
                onFireChange={(held) => engineRef.current?.setTouchFire(held)}
                onToggleAds={() => engineRef.current?.toggleTouchAds()}
                onToggleHoldBreath={() => engineRef.current?.toggleTouchHoldBreath()}
                onToggleCrouch={() => engineRef.current?.toggleTouchCrouch()}
                onToggleProne={() => engineRef.current?.toggleTouchProne()}
                onJump={() => engineRef.current?.triggerTouchJump()}
                onReload={() => engineRef.current?.triggerReload()}
                onInteract={() => engineRef.current?.triggerInteract()}
                onSetLean={(dir) => engineRef.current?.setTouchLean(dir)}
                onThrowGrenade={() => engineRef.current?.triggerThrowGrenade()}
                onCycleGrenade={() => engineRef.current?.cycleGrenadeType()}
                onMeleeStrike={() => engineRef.current?.triggerMeleeStrike()}
              />
            )}
            {hud.shopOpen && (
              <QuartermasterModal
                mapId={hud.mapId ?? settings.selectedMapId ?? 'sector_09'}
                credits={hud.credits}
                wave={hud.wave}
                maxWaves={hud.maxWaves}
                waveState={hud.waveState}
                waveCountdownSec={hud.waveCountdownSec}
                health={hud.health}
                maxHealth={hud.maxHealth}
                armor={hud.armor}
                maxArmor={hud.maxArmor}
                upgrades={hud.upgrades}
                perks={hud.perks}
                weaponMods={settings.weaponMods ?? createDefaultWeaponMods()}
                onUpdateWeaponMod={handleUpdateWeaponMod}
                onPurchase={(itemId) => engineRef.current?.purchaseQuartermasterItem(itemId)}
                onClose={() => engineRef.current?.closeQuartermaster()}
                onSkipIntermission={() => engineRef.current?.skipHoldoutIntermission()}
              />
            )}
          </>
        )}

        {!webglError && phase === 'paused' && (
          <PauseModal
            mode="paused"
            settings={settings}
            isTouchLayout={effectiveTouchLayout}
            gamepadConnected={Boolean(hud.gamepadConnected)}
            onToggleTouchLayout={handleToggleTouchLayout}
            onUpdateSettings={handleUpdateSettings}
            onRebindingChange={handleRebindingChange}
            onResume={handleResume}
            onRestart={handleRestart}
            onTitle={handleReturnTitle}
          />
        )}

        {!webglError && phase === 'gameover' && summary && (
          <EndScreenModal
            summary={summary}
            isNewBest={isNewBest}
            holdoutLeaderboard={holdoutLeaderboard}
            onReplay={handleDeploy}
            onTitle={handleReturnTitle}
          />
        )}

        {!webglError && showPerfOverlay && perfStats && <PerfOverlay perf={perfStats} />}
        {!webglError && showGeoOverlay && engineRef.current && (() => {
          const snap = engineRef.current.getGeoOverlaySnapshot();
          return (
            <GeoValidationOverlay
              colliders={snap.colliders}
              playerPos={snap.playerPos}
              playerYaw={snap.playerYaw}
              trafficWaypoints={snap.trafficWaypoints}
              onClose={() => setShowGeoOverlay(false)}
            />
          );
        })()}
        {!webglError && showAudioDebug && audioDebugSnapshot && (
          <AudioDebugOverlay
            snapshot={audioDebugSnapshot}
            onSoloBus={(busId: AudioBusId | null) => {
              engineRef.current?.setAudioBusSolo(busId);
              if (engineRef.current) setAudioDebugSnapshot(engineRef.current.getAudioDiagnostics());
            }}
            onToggleBusMute={(busId: AudioBusId, nextMuted: boolean) => {
              engineRef.current?.setAudioBusMuted(busId, nextMuted);
              if (engineRef.current) setAudioDebugSnapshot(engineRef.current.getAudioDiagnostics());
            }}
            onClearIsolation={() => {
              engineRef.current?.clearAudioBusIsolation();
              if (engineRef.current) setAudioDebugSnapshot(engineRef.current.getAudioDiagnostics());
            }}
            onClose={() => setShowAudioDebug(false)}
          />
        )}
        {!webglError && showMovementDebug && movementDebugSnapshot && (
          <MovementDebugOverlay
            snapshot={movementDebugSnapshot}
            onSwitchMap={(nextMapId) => {
              handleUpdateSettings({ selectedMapId: nextMapId });
              if (phase === 'playing') {
                engineRef.current?.startNewMission(perspective, false, {
                  mode: settings.gameMode ?? 'mission',
                  dailySeedEnabled: Boolean(settings.dailySeedEnabled),
                  mapId: nextMapId,
                });
              }
            }}
            onTeleportStation={(x, y, z, yaw) => {
              engineRef.current?.teleportDev(x, y, z, yaw);
            }}
            onClose={() => {
              if (engineRef.current?.getMovementDebugSnapshot().enabled) {
                engineRef.current.toggleMovementDebug();
              } else {
                setShowMovementDebug(false);
              }
            }}
          />
        )}
      </Suspense>
    </main>
  );
}
