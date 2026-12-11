import type {
  DifficultyMode,
  DirectorPhase,
  EnemyArchetype,
  HoldoutLeaderboardEntry,
  MapId,
  PerkId,
  QuartermasterItemId,
  WeaponUpgradeState,
} from './types';

export const HOLDOUT_MAX_WAVES = 15;
export const HOLDOUT_LEADERBOARD_KEY = 'ironbound_holdout_leaderboard_v1';

export interface DirectorState {
  phase: DirectorPhase;
  intensity: number; // 0..1
  phaseTimer: number;
  relaxCooldown: number;
}

export interface DirectorSignals {
  dt: number;
  playerHpPct: number; // 0..1
  recentDamageRatio: number; // 0..1 burst of damage
  killsPerSec: number; // smoothed
  activeHostiles: number;
  isBossAlive: boolean;
}

export interface DirectorTickResult {
  state: DirectorState;
  spawnIntervalScale: number;
  maxConcurrentHostiles: number;
  grenadeCadenceScale: number;
}

export interface HoldoutPerimeterSpawn {
  id: string;
  x: number;
  z: number;
  yaw: number;
}

export const HOLDOUT_PERIMETER_SPAWNS: readonly HoldoutPerimeterSpawn[] = [
  { id: 'nw_silo_gate', x: -46.0, z: -56.0, yaw: -2.4 },
  { id: 'ne_gantry_flank', x: 46.0, z: -54.0, yaw: 2.4 },
  { id: 'n_helipad', x: 0.0, z: -64.0, yaw: Math.PI },
  { id: 'e_warehouse_north', x: 56.0, z: -30.0, yaw: Math.PI * 0.5 },
  { id: 'se_dock_apron', x: 52.0, z: 36.0, yaw: 0.7 },
  { id: 'sw_container_yard', x: -54.0, z: 38.0, yaw: -0.7 },
  { id: 'w_motorpool', x: -60.0, z: -12.0, yaw: -Math.PI * 0.5 },
  { id: 's_yard_east', x: 30.0, z: 58.0, yaw: 0.35 },
  { id: 's_yard_west', x: -30.0, z: 56.0, yaw: -0.35 },
  { id: 'e_warehouse_east', x: 66.0, z: 4.0, yaw: Math.PI * 0.5 },
];

export const KARACHI_HOLDOUT_PERIMETER_SPAWNS: readonly HoldoutPerimeterSpawn[] = [
  { id: 'preedy_west', x: -64.0, z: -44.0, yaw: -1.6 },
  { id: 'preedy_north', x: 0.0, z: -48.0, yaw: Math.PI },
  { id: 'preedy_east', x: 58.0, z: -50.0, yaw: 2.3 },
  { id: 'mansfield_north', x: 60.0, z: -12.0, yaw: Math.PI * 0.5 },
  { id: 'mansfield_south', x: 61.0, z: 42.0, yaw: 0.9 },
  { id: 'talpur_south', x: -2.0, z: 74.0, yaw: 0.0 },
  { id: 'bazaar_alley_e', x: 24.0, z: 58.0, yaw: 0.45 },
  { id: 'bohri_lane_w', x: -34.0, z: 54.0, yaw: -0.45 },
  { id: 'prince_west', x: -58.0, z: 6.0, yaw: -Math.PI * 0.5 },
];

export function getDailySeedString(date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function hashSeedString(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 1;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSeededRng(seedStr: string | null): () => number {
  if (seedStr) {
    return mulberry32(hashSeedString(`IRONBOUND:${seedStr}`));
  }
  const randomSeed =
    ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1337;
  return mulberry32(randomSeed);
}

export function createInitialDirectorState(): DirectorState {
  return {
    phase: 'build_up',
    intensity: 0.22,
    phaseTimer: 4.5,
    relaxCooldown: 0,
  };
}

export function stepAIDirector(
  prev: DirectorState,
  signals: DirectorSignals,
): DirectorTickResult {
  const dt = Math.max(0, Math.min(0.25, signals.dt));
  let intensity = prev.intensity;

  // Natural decay during calm moments vs pressure escalation during firefights
  const calmDecay = signals.activeHostiles === 0 ? 0.16 : 0.045;
  const combatDrive =
    Math.min(0.32, signals.activeHostiles * 0.04) +
    Math.min(0.35, signals.recentDamageRatio * 0.65) +
    Math.min(0.24, signals.killsPerSec * 0.35) +
    (signals.playerHpPct < 0.45 ? (0.45 - signals.playerHpPct) * 0.55 : 0) +
    (signals.isBossAlive ? 0.14 : 0);

  intensity = Math.max(
    0.05,
    Math.min(1, intensity + (combatDrive - calmDecay) * dt * 1.45),
  );

  let phase = prev.phase;
  let phaseTimer = Math.max(0, prev.phaseTimer - dt);
  let relaxCooldown = Math.max(0, prev.relaxCooldown - dt);

  if (phase === 'build_up') {
    if ((intensity >= 0.66 && phaseTimer <= 0) || intensity >= 0.86) {
      phase = 'peak';
      phaseTimer = 8.5;
    }
  } else if (phase === 'peak') {
    if (phaseTimer <= 0 || (intensity >= 0.94 && relaxCooldown <= 0)) {
      phase = 'relax';
      phaseTimer = 6.2;
      relaxCooldown = 12.0;
    }
  } else if (phase === 'relax') {
    intensity = Math.max(0.12, intensity - dt * 0.09);
    if (phaseTimer <= 0) {
      phase = 'build_up';
      phaseTimer = 5.0;
    }
  }

  const spawnIntervalScale =
    phase === 'peak' ? 0.72 : phase === 'relax' ? 1.58 : 1.0;
  const maxConcurrentHostiles =
    phase === 'peak' ? 7 : phase === 'relax' ? 4 : 5;
  const grenadeCadenceScale =
    phase === 'peak' ? 0.68 : phase === 'relax' ? 1.45 : 1.0;

  return {
    state: { phase, intensity, phaseTimer, relaxCooldown },
    spawnIntervalScale,
    maxConcurrentHostiles,
    grenadeCadenceScale,
  };
}

export function selectPerimeterSpawn(
  playerX: number,
  playerZ: number,
  rng: () => number,
  minSafeDist = 17,
  mapId: MapId = 'sector_09',
): HoldoutPerimeterSpawn {
  const sourcePool =
    mapId === 'karachi_old_city' ? KARACHI_HOLDOUT_PERIMETER_SPAWNS : HOLDOUT_PERIMETER_SPAWNS;
  const safe = sourcePool.filter(
    (sp) => Math.hypot(sp.x - playerX, sp.z - playerZ) >= minSafeDist,
  );
  const pool = safe.length > 0 ? safe : sourcePool;
  const idx = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
  return pool[idx];
}

export function generateHoldoutWaveRoster(
  wave: number,
  rng: () => number,
): EnemyArchetype[] {
  const clampedWave = Math.max(1, Math.min(HOLDOUT_MAX_WAVES, Math.floor(wave)));
  const roster: EnemyArchetype[] = [];

  if (clampedWave === 1) {
    roster.push('rifleman', 'rifleman', 'rifleman', 'rusher', 'rusher');
  } else if (clampedWave === 2) {
    roster.push('rifleman', 'rifleman', 'rusher', 'rusher', 'breacher', 'rifleman');
  } else if (clampedWave === 3) {
    roster.push('rifleman', 'rifleman', 'rusher', 'breacher', 'shield', 'rifleman', 'rusher');
  } else if (clampedWave === 4) {
    roster.push('rifleman', 'rifleman', 'rusher', 'breacher', 'shield', 'sniper', 'drone', 'rusher');
  } else if (clampedWave === 5) {
    roster.push('commander', 'drone', 'drone', 'shield', 'breacher', 'rifleman', 'rusher');
  } else if (clampedWave === 10) {
    roster.push(
      'commander',
      'shield',
      'shield',
      'sniper',
      'drone',
      'drone',
      'breacher',
      'heavy',
      'rifleman',
    );
  } else if (clampedWave === 15) {
    roster.push(
      'commander',
      'heavy',
      'heavy',
      'shield',
      'shield',
      'sniper',
      'sniper',
      'drone',
      'drone',
      'breacher',
      'breacher',
      'rifleman',
      'rusher',
    );
  } else {
    const total = Math.min(16, 5 + clampedWave);
    const bag: EnemyArchetype[] = ['rifleman', 'rusher', 'breacher', 'shield'];
    if (clampedWave >= 4) bag.push('sniper', 'drone');
    if (clampedWave >= 6) bag.push('heavy');

    // Guarantee tactical variety on mid/late waves
    roster.push('shield', 'breacher', 'sniper', 'drone');
    if (clampedWave >= 7) roster.push('heavy');
    while (roster.length < total) {
      const pick = bag[Math.floor(rng() * bag.length)];
      roster.push(pick);
    }
  }

  // Deterministic Fisher-Yates shuffle on non-boss entries so boss arrives late in wave
  const nonBoss: EnemyArchetype[] = roster.filter((a) => a !== 'commander');
  const bossCount = roster.length - nonBoss.length;
  for (let i = nonBoss.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = nonBoss[i];
    nonBoss[i] = nonBoss[j];
    nonBoss[j] = tmp;
  }
  for (let b = 0; b < bossCount; b++) {
    const insertAt = Math.min(nonBoss.length, Math.max(1, Math.floor(nonBoss.length * 0.65)));
    nonBoss.splice(insertAt, 0, 'commander');
  }
  return nonBoss;
}

export function getEnemyArchetypeDisplayName(archetype: EnemyArchetype): string {
  switch (archetype) {
    case 'heavy':
      return 'Heavy Juggernaut';
    case 'rusher':
      return 'Flank Rusher';
    case 'sniper':
      return 'Marksman Sniper';
    case 'shield':
      return 'Riot Shield';
    case 'breacher':
      return 'Flash Breacher';
    case 'drone':
      return 'Hunter Drone';
    case 'commander':
      return 'Sector Commander';
    default:
      return 'Rifleman';
  }
}

export function getEnemyCreditReward(
  archetype: EnemyArchetype,
  isHeadshot: boolean,
  hasScavenger: boolean,
): number {
  const base =
    archetype === 'commander'
      ? 220
      : archetype === 'heavy'
        ? 95
        : archetype === 'shield'
          ? 70
          : archetype === 'sniper'
            ? 65
            : archetype === 'breacher'
              ? 60
              : archetype === 'drone'
                ? 55
                : archetype === 'rusher'
                  ? 45
                  : 40;
  const hsBonus = isHeadshot ? 15 : 0;
  const total = base + hsBonus;
  return hasScavenger ? Math.round(total * 1.35) : total;
}

export function computeFlashbangIntensity(params: {
  distanceM: number;
  hasLineOfSight: boolean;
  lookDot: number; // dot(playerForward, dirToFlash): 1 = staring directly at flash, -1 = looking away
  maxRadiusM?: number;
  blastShieldActive?: boolean;
}): number {
  const maxR = params.maxRadiusM ?? 14.5;
  if (params.distanceM > maxR) return 0;

  const distFactor = Math.max(0, 1 - params.distanceM / maxR);
  const losFactor = params.hasLineOfSight ? 1.0 : 0.14;
  // Looking away significantly reduces optical flash while still giving mild concussive glare
  const facingFactor =
    params.lookDot > 0.35
      ? 1.0
      : params.lookDot > -0.15
        ? 0.62
        : 0.32;
  const perkScale = params.blastShieldActive ? 0.38 : 1.0;

  return Math.max(
    0,
    Math.min(1, Number((distFactor * losFactor * facingFactor * perkScale).toFixed(3))),
  );
}

export function evaluateShieldFrontalBlock(params: {
  projectileDirX: number;
  projectileDirZ: number;
  shieldYaw: number;
  hitY: number;
  enemyY: number;
  armorPenetration: number;
}): { blocked: boolean; pierceFactor: number } {
  const relY = params.hitY - params.enemyY;
  // Shield protects upper legs/torso up to chin (head > 1.54 and lower legs < 0.48 stay exposed)
  if (relY < 0.48 || relY > 1.54) {
    return { blocked: false, pierceFactor: 1.0 };
  }

  // Enemy forward normal (0 yaw = -Z)
  const fwdX = -Math.sin(params.shieldYaw);
  const fwdZ = -Math.cos(params.shieldYaw);
  const horizLen = Math.hypot(params.projectileDirX, params.projectileDirZ);
  if (horizLen < 1e-5) {
    return { blocked: false, pierceFactor: 1.0 };
  }

  // Incoming projectile travels opposite to shield normal -> dot < -0.25 means hitting front of shield
  const dot = (params.projectileDirX / horizLen) * fwdX + (params.projectileDirZ / horizLen) * fwdZ;
  if (dot >= -0.22) {
    return { blocked: false, pierceFactor: 1.0 };
  }

  // High-caliber sniper rounds partially punch through the ballistic glass viewport
  if (params.armorPenetration >= 0.72) {
    return { blocked: false, pierceFactor: 0.45 };
  }

  return { blocked: true, pierceFactor: 0 };
}

export interface QuartermasterCatalogEntry {
  id: QuartermasterItemId;
  category: 'supply' | 'upgrade' | 'perk';
  name: string;
  description: string;
  baseCost: number;
  maxTier?: number;
  perkId?: PerkId;
}

export const QUARTERMASTER_CATALOG: readonly QuartermasterCatalogEntry[] = [
  {
    id: 'ammo_refill',
    category: 'supply',
    name: 'Full Munitions Resupply',
    description: 'Top off reserves for all 5 weapons and +1 M67 Frag.',
    baseCost: 120,
  },
  {
    id: 'armor_plate',
    category: 'supply',
    name: 'Kevlar Plate Insert',
    description: 'Restore +65 Ballistic Armor up to your current cap.',
    baseCost: 150,
  },
  {
    id: 'medkit',
    category: 'supply',
    name: 'Trauma Field Kit',
    description: 'Restore +65 Operator Health immediately.',
    baseCost: 130,
  },
  {
    id: 'flash_pack',
    category: 'supply',
    name: 'Tactical Ordnance Pack',
    description: 'Add +2 M84 Flashbangs and +1 M18 Smoke canister.',
    baseCost: 110,
  },
  {
    id: 'upgrade_damage',
    category: 'upgrade',
    name: 'Match-Grade AP Receivers',
    description: '+12% ballistic damage per tier across all firearms.',
    baseCost: 260,
    maxTier: 3,
  },
  {
    id: 'upgrade_reload',
    category: 'upgrade',
    name: 'Tactical Magwell Kit',
    description: '+15% faster reload cycles per tier across all firearms.',
    baseCost: 230,
    maxTier: 3,
  },
  {
    id: 'upgrade_mag',
    category: 'upgrade',
    name: 'Extended Magazine Springs',
    description: '+20% magazine & reserve capacity per tier.',
    baseCost: 240,
    maxTier: 3,
  },
  {
    id: 'perk_juggernaut',
    category: 'perk',
    name: 'Juggernaut Rig',
    description: '+35 Max HP & +35 Max Armor (heals +35/+35 on equip).',
    baseCost: 440,
    perkId: 'juggernaut',
  },
  {
    id: 'perk_sleight_of_hand',
    category: 'perk',
    name: 'Sleight of Hand',
    description: '+28% faster reload speed & crisper weapon swaps.',
    baseCost: 360,
    perkId: 'sleight_of_hand',
  },
  {
    id: 'perk_scavenger',
    category: 'perk',
    name: 'Field Scavenger',
    description: '+35% kill credits & +15% mag ammo recovered on kill.',
    baseCost: 340,
    perkId: 'scavenger',
  },
  {
    id: 'perk_blast_shield',
    category: 'perk',
    name: 'Blast & Optic Shield',
    description: '-45% blast damage taken & -62% flashbang stun effect.',
    baseCost: 320,
    perkId: 'blast_shield',
  },
];

export function getQuartermasterItemCost(
  itemId: QuartermasterItemId,
  upgrades: WeaponUpgradeState,
): number {
  const entry = QUARTERMASTER_CATALOG.find((c) => c.id === itemId);
  if (!entry) return 9999;
  if (itemId === 'upgrade_damage') {
    return entry.baseCost + upgrades.damageTier * 170;
  }
  if (itemId === 'upgrade_reload') {
    return entry.baseCost + upgrades.reloadTier * 150;
  }
  if (itemId === 'upgrade_mag') {
    return entry.baseCost + upgrades.magTier * 160;
  }
  return entry.baseCost;
}

export function getEffectiveDamageMultiplier(upgrades: WeaponUpgradeState): number {
  return 1 + Math.max(0, Math.min(3, upgrades.damageTier)) * 0.12;
}

export function getEffectiveReloadScale(
  upgrades: WeaponUpgradeState,
  perks: readonly PerkId[],
): number {
  const tierFactor = 1 / (1 + Math.max(0, Math.min(3, upgrades.reloadTier)) * 0.15);
  const perkFactor = perks.includes('sleight_of_hand') ? 0.72 : 1.0;
  return tierFactor * perkFactor;
}

export function getEffectiveMagScale(upgrades: WeaponUpgradeState): number {
  return 1 + Math.max(0, Math.min(3, upgrades.magTier)) * 0.2;
}

export function computeHoldoutScore(params: {
  waveReached: number;
  victory: boolean;
  kills: number;
  headshots: number;
  creditsEarned: number;
  difficulty: DifficultyMode;
}): number {
  const wavePts = params.waveReached * 450 + (params.victory ? 1500 : 0);
  const combatPts = params.kills * 65 + params.headshots * 35 + Math.round(params.creditsEarned * 0.5);
  const diffMult = params.difficulty === 'veteran' ? 1.25 : 1.0;
  return Math.round((wavePts + combatPts) * diffMult);
}

export function sortHoldoutLeaderboard(
  entries: readonly HoldoutLeaderboardEntry[],
  maxEntries = 20,
): HoldoutLeaderboardEntry[] {
  return [...entries]
    .sort((a, b) => {
      if (b.waveReached !== a.waveReached) return b.waveReached - a.waveReached;
      if (b.score !== a.score) return b.score - a.score;
      return a.elapsedSec - b.elapsedSec;
    })
    .slice(0, maxEntries);
}

export function filterHoldoutLeaderboard(
  entries: readonly HoldoutLeaderboardEntry[],
  dailyOnly: boolean,
  dailyDateSeed: string,
): HoldoutLeaderboardEntry[] {
  if (!dailyOnly) return [...entries];
  return entries.filter((e) => e.isDailySeed && e.dateSeed === dailyDateSeed);
}

export function parseHoldoutLeaderboard(raw: string | null): HoldoutLeaderboardEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: HoldoutLeaderboardEntry[] = [];
    for (const row of parsed) {
      if (
        row &&
        typeof row === 'object' &&
        typeof row.id === 'string' &&
        typeof row.waveReached === 'number' &&
        typeof row.score === 'number'
      ) {
        valid.push(row as HoldoutLeaderboardEntry);
      }
    }
    return sortHoldoutLeaderboard(valid);
  } catch {
    return [];
  }
}

export function loadHoldoutLeaderboardFromStorage(): HoldoutLeaderboardEntry[] {
  try {
    return parseHoldoutLeaderboard(window.localStorage.getItem(HOLDOUT_LEADERBOARD_KEY));
  } catch {
    return [];
  }
}

export function recordHoldoutLeaderboardEntry(
  entry: HoldoutLeaderboardEntry,
): HoldoutLeaderboardEntry[] {
  const current = loadHoldoutLeaderboardFromStorage();
  const next = sortHoldoutLeaderboard([...current, entry], 20);
  try {
    window.localStorage.setItem(HOLDOUT_LEADERBOARD_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
  return next;
}
