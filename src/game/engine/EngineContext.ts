import type * as THREE from 'three';
import type {
  AssetLoadProgress,
  AudioSubtitleEntry,
  EnemyArchetype,
  FastHudTelemetry,
  GameMode,
  GamePhase,
  GameSettings,
  GrenadeType,
  HudSnapshot,
  KillFeedEntry,
  MapId,
  MovementDebugSnapshot,
  PerfStatsSnapshot,
  PerkId,
  RadarObstacleRect,
  RunSummary,
  SmokeVolume,
  WeaponId,
  WeaponSlotState,
  WeaponUpgradeState,
} from '../types';
import type { DirectorState } from '../holdoutDirector';
import type { VaultTarget } from '../physics';
import type { MaterialLibrary } from '../textures';
import type { PbrAssetLibrary } from '../assetLoader';
import type { TacticalAudioEngine } from '../audio';
import type { TacticalVfxManager } from '../vfx';
import type { FirstPersonArmsRig, HumanoidRig, WeaponModelRig } from '../models';
import type { LevelData } from '../level';
import type { TacticalAIManager } from '../ai';

export interface ShotHitBatch {
  hitRegistered: boolean;
}

export interface ActiveProjectile {
  owner: 'player' | 'enemy';
  weaponId: WeaponId;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  traveled: number;
  maxRange: number;
  penetrationScale: number;
  ignoredColliderId?: string;
  visualOriginX: number;
  visualOriginY: number;
  visualOriginZ: number;
  firstStep: boolean;
  ricochetCount?: number;
  shotBatch?: ShotHitBatch;
  damageOverride?: number;
  armorPenOverride?: number;
  falloffStartOverride?: number;
  falloffMinOverride?: number;
  penetrationPowerOverride?: number;
}

export interface ActiveGrenade {
  owner: 'player' | 'enemy';
  kind: GrenadeType;
  mesh: THREE.Group;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  fuseTimer: number;
  bounces: number;
}

export interface VaultState {
  startX: number;
  startY: number;
  startZ: number;
  target: VaultTarget;
  timer: number;
  duration: number;
  preVaultSpeed: number;
}

export interface EngineCallbacks {
  onHudUpdate: (snapshot: HudSnapshot) => void;
  onFastHudUpdate?: (fast: FastHudTelemetry) => void;
  onGameOver: (summary: RunSummary) => void;
  onPhaseChange: (phase: GamePhase) => void;
  onLoadProgress?: (progress: AssetLoadProgress) => void;
  onPerfUpdate?: (stats: PerfStatsSnapshot) => void;
  onTogglePerfOverlay?: () => void;
  onToggleGeoOverlay?: () => void;
  onToggleAudioDebug?: () => void;
  onToggleMovementDebug?: () => void;
  onMovementDebugUpdate?: (snapshot: MovementDebugSnapshot) => void;
}

export interface EngineContext {
  container: HTMLElement;
  callbacks: EngineCallbacks;
  disposed: boolean;

  // Core Three.js & Subsystems
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  mats: MaterialLibrary;
  assets: PbrAssetLibrary;
  audio: TacticalAudioEngine;
  vfx: TacticalVfxManager;
  level: LevelData;
  ai: TacticalAIManager;

  // Game & Mission State
  phase: GamePhase;
  mode: GameMode;
  mapId: MapId;
  settings: GameSettings;
  stageIndex: number;
  commsUploaded: boolean;
  hackProgress: number;
  elapsedSec: number;
  kills: number;
  headshots: number;
  shotsFired: number;
  shotsHit: number;
  damageTaken: number;
  killFeed: KillFeedEntry[];
  killFeedSeq: number;
  subtitleCues: AudioSubtitleEntry[];
  subtitleSeq: number;

  // Holdout, Director & Quartermaster State
  wave: number;
  waveState: 'combat' | 'intermission';
  waveCountdownSec: number;
  waveRosterQueue: EnemyArchetype[];
  waveSpawnTimer: number;
  waveTotalCount: number;
  credits: number;
  creditsEarned: number;
  score: number;
  director: DirectorState;
  holdoutRng: () => number;
  dailySeed: string | null;
  shopOpen: boolean;
  upgrades: WeaponUpgradeState;
  perks: PerkId[];
  recentDamageBurst: number;
  recentKillCountWindow: number;

  // Player Physics & Vitals
  playerPos: THREE.Vector3;
  prevPlayerPos: THREE.Vector3;
  currPlayerPos: THREE.Vector3;
  playerVel: THREE.Vector3;
  playerYaw: number;
  playerPitch: number;
  isGrounded: boolean;
  wasGrounded: boolean;
  coyoteTimer: number;
  lastActualHorizSpeed: number;
  physicsAccumulatorSec: number;
  lastPhysicsSubsteps: number;
  lastInterpolationAlpha: number;
  lastPhysicsStepMs: number;
  lastAnimMixerMs: number;
  lastAnimIkMs: number;
  lastAnimTotalMs: number;
  lastTpsCamCollisionMs: number;
  lastFrameMs: number;
  lastRawFrameGapMs: number;
  lastActiveRenderMs: number;
  lastRollingFrameMs: number;
  lastAccumulatorBacklogMs: number;
  pageVisible: boolean;
  movementDebugEnabled: boolean;
  movementDebug: MovementDebugSnapshot;
  isCrouching: boolean;
  isProne: boolean;
  isSprinting: boolean;
  isAds: boolean;
  wasAds: boolean;
  wasCrouching: boolean;
  wasProne: boolean;
  isHoldingBreath: boolean;
  wasHoldingBreath: boolean;
  breathFoleyTimer: number;
  adsBlend: number;
  crouchCamY: number;
  stepCamOffset: number;
  moveTiltRoll: number;
  stamina: number;
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  stepDistAccum: number;
  headBobPhase: number;
  cameraTrauma: number;
  landDip: number;
  lastLandingImpactSpeed: number;
  tpsCamDist: number;
  simHitstop: number;
  timeScale: number;
  slowMoTimer: number;
  slowMoScale: number;
  aimPitch: number;
  aimYaw: number;
  visualRecoilPitch: number;
  visualRecoilYaw: number;
  visualRecoilVelPitch: number;
  visualRecoilVelYaw: number;
  fovKick: number;
  fovKickVel: number;
  damageFlash: number;
  suppressionFlash: number;
  flashBlindAlpha: number;
  nearMissAudioCooldown: number;
  damageDirectionAngle: number;
  hitMarkerType: 'none' | 'body' | 'head' | 'kill' | 'armor' | 'armor_break';
  hitMarkerTimer: number;
  snapCameraImmediate: boolean;
  recentEnemyShots: { id: number; x: number; z: number; age: number }[];
  enemyShotSeq: number;
  pickupNotice: { text: string; kind: 'armor' | 'medkit' | 'ammo' } | null;
  pickupNoticeTimer: number;
  stageBanner: { title: string; subtitle: string } | null;
  stageBannerTimer: number;
  combatCallout: { label: string; tone: 'gold' | 'red' | 'cyan' } | null;
  combatCalloutTimer: number;
  multiKillCount: number;
  multiKillWindow: number;
  aimedTarget: HudSnapshot['aimedTarget'];
  aimedTargetGraceTimer: number;

  // Weapon & Recoil State
  weapons: WeaponSlotState[];
  activeSlotIndex: number;
  fireCooldown: number;
  semiTriggerReleased: boolean;
  isReloading: boolean;
  reloadTimer: number;
  weaponSwitchTimer: number;
  recoilPitch: number;
  recoilYaw: number;
  recoilBloom: number;
  recoilRecoveryDelayTimer: number;
  manualRecoilCompPitch: number;
  reloadCheckpointSaved: Partial<Record<WeaponId, boolean>>;
  barrelBlocked: boolean;
  shotIndexInBurst: number;
  swayX: number;
  swayY: number;
  fpKickZ: number;
  fpKickPitch: number;
  fpMuzzleTimer: number;
  fpBlowback: number;
  fpActionTimer: number;
  fpActionDuration: number;
  fpActionWeapon: WeaponId;
  adsSpringPos: number;
  adsSpringVel: number;
  wallPullbackBlend: number;
  inspectTimer: number;
  inspectDuration: number;

  // Rigs
  fpRoot: THREE.Group;
  fpArms: FirstPersonArmsRig;
  fpWeaponModels: Map<WeaponId, WeaponModelRig>;
  fpMuzzleFlash: THREE.Group;
  tpsRig: HumanoidRig;
  tpsWeaponModels: Map<WeaponId, THREE.Group>;
  tpsWeaponRigs: Map<WeaponId, WeaponModelRig>;
  tpsSoldierWeaponModels: Map<WeaponId, THREE.Group>;
  tpsSoldierWeaponRigs: Map<WeaponId, WeaponModelRig>;

  // Input State
  keys: Set<string>;
  mouseFireHeld: boolean;
  mouseAdsHeld: boolean;
  fireBuffered: boolean;
  jumpBufferedTimer: number;
  jumpKeyHeld: boolean;
  pointerLocked: boolean;
  ignoreNextPointerMove: boolean;
  draggingLook: boolean;
  lastPointerX: number;
  lastPointerY: number;
  touchActive: boolean;
  lastTouchMs: number;
  virtualMoveX: number;
  virtualMoveY: number;
  virtualSprint: boolean;
  touchFireHeld: boolean;
  touchAdsActive: boolean;
  touchCrouchActive: boolean;
  touchProneActive: boolean;
  touchHoldBreathActive: boolean;
  touchLeanTarget: number;
  keyRebinding: boolean;
  gamepadConnected: boolean;
  gamepadMoveX: number;
  gamepadMoveY: number;
  gamepadSprint: boolean;
  gamepadFireHeld: boolean;
  gamepadAdsHeld: boolean;
  gamepadCrouchHeld: boolean;
  gamepadProneActive: boolean;

  // Ballistics, Movement Mechanics & Ordnance
  projectiles: ActiveProjectile[];
  leanBlend: number;
  leanActualOffset: number;
  slideTimer: number;
  slideCooldownTimer: number;
  slideDuration: number;
  slideDirX: number;
  slideDirZ: number;
  slideDustAccum: number;
  prevCrouchRequested: boolean;
  crouchToggleActive: boolean;
  proneToggleActive: boolean;
  vaultState: VaultState | null;
  canVaultNow: boolean;
  fragCount: number;
  smokeCount: number;
  flashCount: number;
  activeGrenadeType: GrenadeType;
  grenadeThrowAnimTimer: number;
  grenadeCookActive: boolean;
  grenadeCookTimer: number;
  grenadeCookMaxFuse: number;
  grenadeArcLine: THREE.Line | null;
  meleeCooldown: number;
  meleeAnimTimer: number;
  activeGrenades: ActiveGrenade[];
  smokeVolumes: SmokeVolume[];
  smokeEmitAccum: number;
  smokeSeq: number;
  extractionFinale: {
    active: boolean;
    beaconReady: boolean;
    countdownRemaining: number;
    totalDuration: number;
    waveNumber: number;
    nextWaveTimer: number;
    inZone: boolean;
    chopperAltitudeM: number;
  };
  radarObstacleCache: RadarObstacleRect[];
  radarObstaclesDirty: boolean;
}
