import type { AudioBusId, AudioBusVolumes, GamePhase, MapId } from './types';
import { EMPRESS_MARKET_BOUNDS, WAREHOUSE_BOUNDS } from './levelLayout';
import { EMPRESS_WORLD_TRANSFORM } from './karachiOsmData';

export const SPEED_OF_SOUND_MPS = 343;

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function isPointInWarehouseBounds(x: number, z: number): boolean {
  return (
    x >= WAREHOUSE_BOUNDS.minX &&
    x <= WAREHOUSE_BOUNDS.maxX &&
    z >= WAREHOUSE_BOUNDS.minZ &&
    z <= WAREHOUSE_BOUNDS.maxZ
  );
}

export function computeWallOcclusionFactor(occludingWalls: number, sameZone: boolean): number {
  const walls = Math.max(0, Math.min(4, Math.floor(occludingWalls)));
  let factor = 1.0;
  if (walls === 1) factor = 0.56;
  else if (walls === 2) factor = 0.34;
  else if (walls >= 3) factor = 0.22;
  if (!sameZone && walls > 0) {
    factor *= 0.86;
  }
  return Math.max(0.18, Math.min(1.0, Number(factor.toFixed(3))));
}

export function computeSpeedOfSoundDelaySec(distMeters: number): number {
  if (!Number.isFinite(distMeters) || distMeters <= 3.5) return 0;
  return Math.min(0.45, (distMeters - 3.5) / SPEED_OF_SOUND_MPS);
}

export function computeDistanceLowpassHz(distMeters: number, maxDist = 80): number {
  if (!Number.isFinite(distMeters) || distMeters <= 4) return 18000;
  const t = Math.min(1, Math.max(0, (distMeters - 4) / Math.max(10, maxDist - 4)));
  return Math.round(18000 * Math.pow(950 / 18000, t));
}

export const DEFAULT_AUDIO_BUS_VOLUMES: AudioBusVolumes = {
  weapons: 1.0,
  playerFoley: 1.0,
  environment: 1.0,
  combatFx: 1.0,
  ui: 1.0,
  tinnitus: 0.65,
};

export const AUDIO_BUS_ORDER: readonly { id: AudioBusId; label: string }[] = [
  { id: 'master', label: 'Master' },
  { id: 'weapons', label: 'Weapons' },
  { id: 'playerFoley', label: 'Player Foley' },
  { id: 'environment', label: 'Environment' },
  { id: 'combatFx', label: 'Combat Effects' },
  { id: 'ui', label: 'UI' },
  { id: 'music', label: 'Music' },
  { id: 'tinnitus', label: 'Optional Tinnitus' },
];

export function computeSuppressionMuffleState(
  suppression: number,
  tinnitusEnabled = false,
): {
  lowpassHz: number;
  earRingGain: number;
} {
  const s = clamp01(suppression);
  const lowpassHz = Math.round(18000 * Math.pow(650 / 18000, s));
  const earRingGain =
    tinnitusEnabled && s > 0.45 ? Number((((s - 0.45) / 0.55) * 0.045).toFixed(5)) : 0;
  return { lowpassHz, earRingGain };
}

export function computeDynamicMusicMix(
  phase: GamePhase,
  combatIntensity: number,
  health: number,
): {
  exploreGain: number;
  combatGain: number;
} {
  if (phase === 'title') {
    return { exploreGain: 0.42, combatGain: 0 };
  }
  if (phase !== 'playing') {
    return { exploreGain: 0.14, combatGain: 0 };
  }
  const intensity = clamp01(combatIntensity + (health < 35 ? 0.25 : 0));
  const exploreGain = 0.28 * (1 - intensity * 0.65);
  const combatGain = intensity * 0.48;
  return { exploreGain, combatGain };
}

export function clampAudioBusVolumes(settings: {
  volume: number;
  sfxVolume?: number;
  musicVolume?: number;
  audioBusVolumes?: Partial<AudioBusVolumes>;
}): {
  master: number;
  sfx: number;
  music: number;
  subBuses: AudioBusVolumes;
} {
  const b = settings.audioBusVolumes;
  return {
    master: clamp01(settings.volume),
    sfx: clamp01(settings.sfxVolume ?? 0.9),
    music: clamp01(settings.musicVolume ?? 0.55),
    subBuses: {
      weapons: clamp01(b?.weapons ?? DEFAULT_AUDIO_BUS_VOLUMES.weapons),
      playerFoley: clamp01(b?.playerFoley ?? DEFAULT_AUDIO_BUS_VOLUMES.playerFoley),
      environment: clamp01(b?.environment ?? DEFAULT_AUDIO_BUS_VOLUMES.environment),
      combatFx: clamp01(b?.combatFx ?? DEFAULT_AUDIO_BUS_VOLUMES.combatFx),
      ui: clamp01(b?.ui ?? DEFAULT_AUDIO_BUS_VOLUMES.ui),
      tinnitus: clamp01(b?.tinnitus ?? DEFAULT_AUDIO_BUS_VOLUMES.tinnitus),
    },
  };
}

export function computeEffectiveBusGains(params: {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  subBuses?: Partial<AudioBusVolumes>;
  globalMuted?: boolean;
  soloBus?: AudioBusId | null;
  mutedBuses?: ReadonlySet<AudioBusId> | readonly AudioBusId[];
  tinnitusAnyEnabled?: boolean;
}): Record<AudioBusId, number> {
  const clamped = clampAudioBusVolumes({
    volume: params.masterVolume,
    sfxVolume: params.sfxVolume,
    musicVolume: params.musicVolume,
    audioBusVolumes: params.subBuses,
  });
  const mutedSet =
    params.mutedBuses instanceof Set
      ? params.mutedBuses
      : new Set<AudioBusId>(params.mutedBuses ?? []);
  const solo = params.soloBus ?? null;

  const isGlobalSilenced = Boolean(params.globalMuted) || mutedSet.has('master') || clamped.master <= 0;
  const masterEff = isGlobalSilenced ? 0 : clamped.master;

  const resolveChild = (id: Exclude<AudioBusId, 'master'>, rawGain: number): number => {
    if (masterEff <= 0) return 0;
    if (mutedSet.has(id)) return 0;
    if (solo && solo !== 'master' && solo !== id) return 0;
    return clamp01(rawGain);
  };

  return {
    master: masterEff,
    weapons: resolveChild('weapons', clamped.sfx * clamped.subBuses.weapons),
    playerFoley: resolveChild('playerFoley', clamped.sfx * clamped.subBuses.playerFoley),
    environment: resolveChild('environment', clamped.sfx * clamped.subBuses.environment),
    combatFx: resolveChild('combatFx', clamped.sfx * clamped.subBuses.combatFx),
    ui: resolveChild('ui', clamped.sfx * clamped.subBuses.ui),
    music: resolveChild('music', clamped.music),
    tinnitus: params.tinnitusAnyEnabled
      ? resolveChild('tinnitus', clamped.sfx * clamped.subBuses.tinnitus)
      : 0,
  };
}

export function softClipAudioSample(sample: number, drive = 1.15): number {
  if (!Number.isFinite(sample) || !Number.isFinite(drive)) return 0;
  const d = Math.max(0.25, Math.min(4.0, Math.abs(drive)));
  const norm = Math.tanh(d) || 1;
  return Math.max(-1, Math.min(1, Math.tanh(sample * d) / norm));
}

export function sanitizeAudioGain(value: number, max = 1): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.max(0, Math.min(max, value));
}

function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function computeWarehouseInteriorBlend(x: number, z: number, openDoorRatio: number): number {
  const inside = isPointInWarehouseBounds(x, z);
  const dx = Math.max(WAREHOUSE_BOUNDS.minX - x, 0, x - WAREHOUSE_BOUNDS.maxX);
  const dz = Math.max(WAREHOUSE_BOUNDS.minZ - z, 0, z - WAREHOUSE_BOUNDS.maxZ);
  const outsideDist = Math.hypot(dx, dz);

  // Shortest signed distance to the outer warehouse shell (negative = outside, positive = deep inside)
  const distToNearestWall = inside
    ? Math.min(
        x - WAREHOUSE_BOUNDS.minX,
        WAREHOUSE_BOUNDS.maxX - x,
        z - WAREHOUSE_BOUNDS.minZ,
        WAREHOUSE_BOUNDS.maxZ - z,
      )
    : -outsideDist;

  // Check proximity to the 3 main acoustic portals:
  // 1) South loading bay (x = 30.2..37.8, z = 21.8)
  const southPortalDx = Math.max(30.2 - x, 0, x - 37.8);
  const southPortalDist = Math.hypot(southPortalDx, z - WAREHOUSE_BOUNDS.maxZ);
  // 2) North service bay (x = 30.8..37.2, z = -21.8)
  const northPortalDx = Math.max(30.8 - x, 0, x - 37.2);
  const northPortalDist = Math.hypot(northPortalDx, z - WAREHOUSE_BOUNDS.minZ);
  // 3) West steel blast door (x = 22.2, z = -2.2..-0.2), gated by how wide it is swung open
  const westDoorDz = Math.max(-2.2 - z, 0, z - -0.2);
  const westDoorDist = Math.hypot(x - WAREHOUSE_BOUNDS.minX, westDoorDz);

  const openPortalMinDist = Math.min(southPortalDist, northPortalDist);
  const portalInfluence = Math.max(
    smoothstep01(1 - openPortalMinDist / 6.5),
    smoothstep01(1 - westDoorDist / 4.5) * clamp01(openDoorRatio),
  );

  // Wide ±6m ramp across open portals, crisp ±0.85m transition across solid concrete walls
  const transitionRadius = 0.85 + portalInfluence * 5.15;
  return smoothstep01((distToNearestWall + transitionRadius) / (2 * transitionRadius));
}

function computeEmpressArcadeBlend(x: number, z: number): number {
  const dx = x - EMPRESS_WORLD_TRANSFORM.cx;
  const dz = z - EMPRESS_WORLD_TRANSFORM.cz;
  const cos = Math.cos(EMPRESS_WORLD_TRANSFORM.yawRad);
  const sin = Math.sin(EMPRESS_WORLD_TRANSFORM.yawRad);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;

  const inOuter =
    lx >= EMPRESS_MARKET_BOUNDS.minX &&
    lx <= EMPRESS_MARKET_BOUNDS.maxX &&
    lz >= EMPRESS_MARKET_BOUNDS.minZ &&
    lz <= EMPRESS_MARKET_BOUNDS.maxZ;
  if (!inOuter) return 0;
  const inCourtyard =
    lx >= EMPRESS_MARKET_BOUNDS.courtyardMinX &&
    lx <= EMPRESS_MARKET_BOUNDS.courtyardMaxX &&
    lz >= EMPRESS_MARKET_BOUNDS.courtyardMinZ &&
    lz <= EMPRESS_MARKET_BOUNDS.courtyardMaxZ;
  // Open courtyard has light sandstone wall reflection (0.18), covered sandstone galleries have warm acoustic stone reverb (0.62)
  return inCourtyard ? 0.18 : 0.62;
}

export function computeDoorwayPortalState(
  listenerX: number,
  listenerZ: number,
  emitterX: number,
  emitterZ: number,
  openDoorRatio = 0,
  mapId: MapId = 'sector_09',
): {
  listenerBlend: number;
  sourceBlend: number;
  warehouseBlend: number;
  courtyardSend: number;
  warehouseSend: number;
} {
  const listenerBlend = Number(
    (mapId === 'karachi_old_city'
      ? computeEmpressArcadeBlend(listenerX, listenerZ)
      : computeWarehouseInteriorBlend(listenerX, listenerZ, openDoorRatio)
    ).toFixed(3),
  );
  const sourceBlend = Number(
    (mapId === 'karachi_old_city'
      ? computeEmpressArcadeBlend(emitterX, emitterZ)
      : computeWarehouseInteriorBlend(emitterX, emitterZ, openDoorRatio)
    ).toFixed(3),
  );
  const warehouseBlend = Number(clamp01(sourceBlend * 0.56 + listenerBlend * 0.44).toFixed(3));
  const courtyardSend = Number(clamp01(1 - warehouseBlend * 0.78).toFixed(3));
  const warehouseSend = Number(clamp01(warehouseBlend).toFixed(3));
  return {
    listenerBlend,
    sourceBlend,
    warehouseBlend,
    courtyardSend,
    warehouseSend,
  };
}

export function computeStaminaBreathingState(
  stamina: number,
  _isSprinting: boolean,
  isHoldingBreath: boolean,
): {
  shouldBreathe: boolean;
  intensity: number;
  intervalSec: number;
  isGasp: boolean;
} {
  const safeStamina = Number.isFinite(stamina) ? Math.max(0, Math.min(100, stamina)) : 100;
  if (isHoldingBreath || safeStamina >= 42) {
    return {
      shouldBreathe: false,
      intensity: 0,
      intervalSec: 1.25,
      isGasp: false,
    };
  }
  const intensity = Number(clamp01((42 - safeStamina) / 42).toFixed(3));
  const intervalSec = Number((1.15 - intensity * 0.58).toFixed(3));
  return {
    shouldBreathe: true,
    intensity,
    intervalSec,
    isGasp: safeStamina < 14,
  };
}

