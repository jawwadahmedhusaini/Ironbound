import type { KeybindMap } from './inputConfig';
import type { AudioSubtitleEntry } from './accessibility';

export type { AudioSubtitleEntry };

export type ColorBlindMode = 'off' | 'deuteranopia' | 'protanopia' | 'tritanopia';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type PerspectiveMode = 'fps' | 'tps';

export type WeaponId = 'ar' | 'smg' | 'shotgun' | 'sniper' | 'pistol';

export type FireMode = 'auto' | 'semi';

export type SurfaceMaterial =
  | 'concrete'
  | 'metal'
  | 'wood'
  | 'glass'
  | 'dirt'
  | 'flesh'
  | 'armor';

export type HitZone = 'head' | 'torso' | 'limb';

export type EnemyArchetype =
  | 'rifleman'
  | 'rusher'
  | 'heavy'
  | 'sniper'
  | 'shield'
  | 'breacher'
  | 'drone'
  | 'commander';

export type GameMode = 'mission' | 'holdout';

export type MapId = 'sector_09' | 'karachi_old_city' | 'movement_lab';

export type ArenaZoneId =
  | 'logistics_yard'
  | 'warehouse'
  | 'rooftops_gantries'
  | 'preedy_corridor'
  | 'empress_courtyard'
  | 'arcade_gallery'
  | 'bazaar_lane'
  | 'jahangir_edge'
  | 'movement_lab';

export type DirectorPhase = 'build_up' | 'peak' | 'relax';

export type PerkId = 'juggernaut' | 'sleight_of_hand' | 'scavenger' | 'blast_shield';

export type QuartermasterItemId =
  | 'ammo_refill'
  | 'armor_plate'
  | 'medkit'
  | 'flash_pack'
  | 'upgrade_damage'
  | 'upgrade_reload'
  | 'upgrade_mag'
  | 'perk_juggernaut'
  | 'perk_sleight_of_hand'
  | 'perk_scavenger'
  | 'perk_blast_shield';

export interface WeaponUpgradeState {
  damageTier: number;
  reloadTier: number;
  magTier: number;
}

export interface HoldoutLeaderboardEntry {
  id: string;
  dateSeed: string;
  isDailySeed: boolean;
  difficulty: DifficultyMode;
  waveReached: number;
  victory: boolean;
  score: number;
  kills: number;
  headshots: number;
  elapsedSec: number;
  rank: 'S' | 'A' | 'B' | 'C' | 'F';
  timestamp: number;
}

export type EnemyAIState =
  | 'patrol'
  | 'alert'
  | 'seek_cover'
  | 'engage'
  | 'flank'
  | 'reload'
  | 'search'
  | 'dead';

export interface WeaponSpec {
  id: WeaponId;
  slot: number;
  name: string;
  category: string;
  role: string;
  damage: number;
  headshotMultiplier: number;
  limbMultiplier: number;
  armorPenetration: number; // 0..1 fraction bypassing armor
  fireRateRpm: number;
  magSize: number;
  reserveMax: number;
  reloadTime: number; // seconds
  pelletCount: number;
  baseSpread: number; // radians
  moveSpreadPenalty: number;
  adsSpreadFactor: number;
  adsFov: number;
  adsSpeed: number; // blend speed
  recoilPitch: number; // radians per shot
  recoilYaw: number; // max horizontal kick radians
  recoilRecovery: number; // radians/sec
  bulletSpeed: number; // m/s
  maxRange: number; // meters
  falloffStart: number; // meters
  falloffMinFactor: number; // 0..1
  fireModes: FireMode[];
  defaultFireMode: FireMode;
  muzzleColor: number;
  penetrationPower: number; // > 0 can penetrate thin wood/glass
}

export interface WeaponSlotState {
  id: WeaponId;
  mag: number;
  reserve: number;
  fireMode: FireMode;
}

export interface ColliderObb {
  cx: number;
  cy: number;
  cz: number;
  hx: number;
  hy: number;
  hz: number;
  cosYaw: number;
  sinYaw: number;
}

export interface ColliderSlope {
  axis: 'x' | 'z';
  dir: 1 | -1;
  lowY: number;
  highY: number;
}

export interface ColliderBox {
  id: string;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
  obb?: ColliderObb;
  slope?: ColliderSlope;
  material: SurfaceMaterial;
  blocksMovement: boolean;
  blocksBullets: boolean;
  isThinPenetrable?: boolean;
  destructibleId?: string;
  doorId?: string;
  isDynamic?: boolean;
}

export type MovementStateLabel =
  | 'idle'
  | 'walk'
  | 'sprint'
  | 'crouch'
  | 'prone'
  | 'slide'
  | 'airborne'
  | 'vault'
  | 'slope_slide';

export type MovementContactKind = 'ground' | 'wall' | 'step' | 'slope' | 'ceiling';

export interface MovementContactInfo {
  kind: MovementContactKind;
  colliderId: string;
  material: SurfaceMaterial;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  penetration: number;
}

export interface MovementDebugSnapshot {
  enabled: boolean;
  mapId: MapId;
  state: MovementStateLabel;
  stance: 'stand' | 'crouch' | 'prone';
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  horizSpeed: number;
  actualHorizSpeed: number;
  targetHorizSpeed: number;
  accelMps2: number;
  wishDirX: number;
  wishDirZ: number;
  grounded: boolean;
  groundMaterial: SurfaceMaterial;
  groundNormalX: number;
  groundNormalY: number;
  groundNormalZ: number;
  slopeAngleDeg: number;
  steppedUpThisTick: boolean;
  steppedDownThisTick: boolean;
  contactCount: number;
  contacts: MovementContactInfo[];
  physicsStepMs: number;
  frameMs: number;
  rawFrameGapMs: number;
  activeRenderMs: number;
  rollingFrameMs: number;
  accumulatorBacklogMs: number;
  pageVisible: boolean;
  substeps: number;
  interpolationAlpha: number;
  fixedHz: number;
}

export interface CoverNode {
  id: string;
  x: number;
  y: number;
  z: number;
  normalX: number; // direction facing INTO the cover wall (away from threat)
  normalZ: number;
  halfHeight: number;
}

export type DifficultyMode = 'standard' | 'veteran';

export type QualityMode = 'balanced' | 'ultra' | 'cinematic';

export interface BestMissionRecord {
  bestTimeSec: number;
  bestRank: 'S' | 'A' | 'B' | 'C' | 'F';
  accuracyPct: number;
}

export interface AssetLoadProgress {
  loaded: number;
  total: number;
  progress: number; // 0..1
  stageLabel: string;
  ready: boolean;
}

export interface PerfStatsSnapshot {
  fps: number;
  frameMs: number;
  dprScale: number;
  effectiveDpr: number;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  bvhAccelerated: boolean;
  bvhTriangles: number;
  staticMergedBatches: number;
  originalStaticMeshes: number;
  assetTier: 'critical' | 'streaming' | 'complete';
  adaptiveTier?: 0 | 1 | 2;
  cpuFrameMs?: number;
  activeChunks?: number;
  totalChunks?: number;
}

export type OpticModId = 'iron' | 'holo' | 'acog';
export type BarrelModId = 'standard' | 'compensator' | 'suppressor';
export type MagazineModId = 'standard' | 'extended' | 'fast_mag';

export interface WeaponModSelection {
  optic: OpticModId;
  barrel: BarrelModId;
  magazine: MagazineModId;
}

export type WeaponLoadoutMap = Record<WeaponId, WeaponModSelection>;

export type CrouchMode = 'hold' | 'toggle';

export interface RadarObstacleRect {
  x: number;
  z: number;
  w: number;
  d: number;
  rotDeg?: number;
  kind: 'building' | 'cover' | 'door' | 'helipad' | 'destructible';
}

export interface ExtractionFinaleHud {
  active: boolean;
  countdownRemaining: number;
  totalDuration: number;
  beaconReady: boolean;
  inZone: boolean;
  chopperAltitudeM: number;
}

export interface FastHudTelemetry {
  crosshairSpreadPx: number;
  reloadProgress: number;
  isReloading: boolean;
  grenadeCookPct: number;
  barrelBlocked: boolean;
  hitMarkerType: 'none' | 'body' | 'head' | 'kill' | 'armor' | 'armor_break';
  hitMarkerAlpha: number;
}

export type AudioBusId =
  | 'master'
  | 'weapons'
  | 'playerFoley'
  | 'environment'
  | 'combatFx'
  | 'ui'
  | 'music'
  | 'tinnitus';

export interface AudioBusVolumes {
  weapons: number;
  playerFoley: number;
  environment: number;
  combatFx: number;
  ui: number;
  tinnitus: number;
}

export interface AudioBusTelemetry {
  id: AudioBusId;
  label: string;
  userGain: number;
  effectiveGain: number;
  solo: boolean;
  muted: boolean;
  activeCount: number;
}

export interface AudioActiveSourceInfo {
  id: number;
  soundKey: string;
  bus: AudioBusId;
  sourceSystem: string;
  playbackMode: 'recorded' | 'procedural';
  spatialDistM: number | null;
  startedAtMs: number;
  durationMs: number;
}

export interface AudioAssetAuditEntry {
  key: string;
  path: string;
  bus: AudioBusId;
  category: string;
  required: boolean;
  status: 'pending' | 'loaded' | 'missing' | 'decode_error';
  fallbackUsed: boolean;
  license: string;
  source: string;
  durationSec: number | null;
  error?: string;
}

export interface AudioManifestReport {
  total: number;
  loaded: number;
  missing: number;
  decodeError: number;
  proceduralFallbacks: number;
  entries: AudioAssetAuditEntry[];
}

export interface AudioDiagnosticSnapshot {
  ctxState: AudioContextState | 'uninitialized';
  sampleRate: number;
  activeMapId: MapId;
  muted: boolean;
  suppressionTinnitusEnabled: boolean;
  flashbangRingEnabled: boolean;
  suppressionMuffleHz: number;
  earRingGain: number;
  earRingOscActive: boolean;
  soloBus: AudioBusId | null;
  buses: AudioBusTelemetry[];
  activeSources: AudioActiveSourceInfo[];
  recentSources: AudioActiveSourceInfo[];
  manifestReport: AudioManifestReport;
}

export interface GameSettings {
  sensitivity: number; // 0.3 .. 2.5
  fov: number; // 65 .. 105
  volume: number; // 0 .. 1
  sfxVolume: number; // 0 .. 1
  musicVolume: number; // 0 .. 1
  muted?: boolean;
  audioBusVolumes?: Partial<AudioBusVolumes>;
  suppressionTinnitusEnabled?: boolean; // default false
  flashbangRingEnabled?: boolean; // default false
  perspective: PerspectiveMode;
  difficulty: DifficultyMode;
  quality: QualityMode;
  invertY: boolean;
  crouchMode?: CrouchMode;
  gameMode?: GameMode;
  selectedMapId?: MapId;
  dailySeedEnabled?: boolean;
  colorBlindMode?: ColorBlindMode;
  enemyOutlines?: boolean;
  subtitlesEnabled?: boolean;
  bloodIntensity?: number;
  screenShakeScale?: number;
  keybinds?: KeybindMap;
  weaponMods?: WeaponLoadoutMap;
}

export interface KillFeedEntry {
  id: number;
  text: string;
  isHeadshot: boolean;
  timestamp: number;
}

export type GrenadeType = 'frag' | 'smoke' | 'flash';

export interface SmokeVolume {
  id: number;
  x: number;
  y: number;
  z: number;
  radius: number;
  remainingTime: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  mapId?: MapId;
  mapBoundsExtent?: number;
  perspective: PerspectiveMode;
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  stamina: number;
  isCrouching: boolean;
  isProne: boolean;
  isSprinting: boolean;
  isAds: boolean;
  isHoldingBreath: boolean;
  isReloading: boolean;
  reloadProgress: number; // 0..1
  leanAmount: number; // -1..1
  canVault: boolean;
  fragCount: number;
  smokeCount: number;
  flashCount: number;
  activeGrenadeType: GrenadeType;
  activeWeaponId: WeaponId;
  activeSlot: number;
  weapons: WeaponSlotState[];
  objectiveTitle: string;
  objectiveDetail: string;
  objectiveProgress: string;
  stageIndex: number; // 1..3 in campaign, wave in holdout
  kills: number;
  headshots: number;
  enemiesRemaining: number;
  interactionPrompt: string | null;
  pointerLocked: boolean;
  crosshairSpreadPx: number;
  hitMarkerType: 'none' | 'body' | 'head' | 'kill' | 'armor' | 'armor_break';
  damageFlash: number; // 0..1
  suppressionFlash: number; // 0..1
  flashBlindAlpha: number; // 0..1
  damageDirectionAngle: number; // radians relative to player forward
  incomingFragDist: number | null; // meters if live frag within 8.5m
  headingDeg: number; // 0..359 compass heading (0 = North -Z)
  playerX: number;
  playerZ: number;
  currentZone: {
    id: ArenaZoneId;
    label: string;
  };
  objectiveBeacon: {
    x: number;
    z: number;
    distM: number;
    relDeg: number;
    label: string;
  };
  aimedTarget: {
    name: string;
    archetype: EnemyArchetype;
    hpPct: number;
    armorPct: number;
    distM: number;
    isTelegraphing: boolean;
  } | null;
  bossHud: {
    name: string;
    hpPct: number;
    armorPct: number;
  } | null;
  compassThreats: { id: number; relDeg: number; age: number }[];
  radarContacts: {
    x: number;
    z: number;
    y?: number;
    elev?: 'up' | 'down' | 'level';
    kind: 'hostile' | 'pickup' | 'quartermaster';
    age: number;
  }[];
  radarObstacles?: RadarObstacleRect[];
  barrelBlocked?: boolean;
  grenadeCookPct?: number;
  crouchMode?: CrouchMode;
  weaponMods?: WeaponLoadoutMap;
  extractionFinale?: ExtractionFinaleHud | null;
  commanderPhase?: 1 | 2 | 3;
  pickupNotice: { text: string; kind: 'armor' | 'medkit' | 'ammo' } | null;
  stageBanner: { title: string; subtitle: string } | null;
  combatCallout: { label: string; tone: 'gold' | 'red' | 'cyan' } | null;
  killFeed: KillFeedEntry[];
  elapsedSec: number;
  shotsFired: number;
  shotsHit: number;
  gamepadConnected?: boolean;
  // Holdout & Quartermaster Telemetry
  wave: number;
  maxWaves: number;
  waveState: 'combat' | 'intermission';
  waveCountdownSec: number;
  credits: number;
  score: number;
  directorPhase: DirectorPhase;
  directorIntensity: number;
  dailySeed: string | null;
  shopOpen: boolean;
  nearQuartermaster: boolean;
  upgrades: WeaponUpgradeState;
  perks: PerkId[];
  subtitles: AudioSubtitleEntry[];
  colorBlindMode: ColorBlindMode;
  bloodIntensity: number;
}

export interface RunSummary {
  victory: boolean;
  mode?: GameMode;
  mapId?: MapId;
  difficulty?: DifficultyMode;
  elapsedSec: number;
  kills: number;
  headshots: number;
  accuracyPct: number;
  damageTaken: number;
  objectivesCompleted: number;
  totalObjectives: number;
  stageReached: number;
  waveReached?: number;
  maxWaves?: number;
  score?: number;
  creditsEarned?: number;
  dailySeed?: string | null;
}
