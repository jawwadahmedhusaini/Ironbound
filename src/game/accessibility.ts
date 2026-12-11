import type { ColorBlindMode } from './types';

export type HitMarkerKind = 'none' | 'body' | 'head' | 'kill' | 'armor' | 'armor_break';

export type HitMarkerShape =
  | 'cross'
  | 'diamond_cross'
  | 'kill_x_ring'
  | 'shield'
  | 'shattered_shield';

export interface HitmarkerVisualStyle {
  color: string;
  shape: HitMarkerShape;
  label: string;
}

export interface AudioSubtitleEntry {
  id: number;
  key: string;
  label: string;
  direction: string | null;
  distanceM: number | null;
  tone: 'neutral' | 'warning' | 'danger' | 'info';
  ttl: number;
  maxTtl: number;
}

const PALETTES: Record<
  ColorBlindMode,
  Record<Exclude<HitMarkerKind, 'none'>, string>
> = {
  off: {
    body: '#eef2f6',
    head: '#e08a2e',
    kill: '#ef4444',
    armor: '#7dd3fc',
    armor_break: '#38bdf8',
  },
  deuteranopia: {
    // Blue / Gold / Bright Cyan palette avoids red-green confusion
    body: '#f8fafc',
    head: '#facc15',
    kill: '#fb923c',
    armor: '#60a5fa',
    armor_break: '#22d3ee',
  },
  protanopia: {
    // High-luminance Yellow / Sky Blue / Violet-White palette
    body: '#f8fafc',
    head: '#fde047',
    kill: '#38bdf8',
    armor: '#a78bfa',
    armor_break: '#2dd4bf',
  },
  tritanopia: {
    // Crimson / Rose / Teal palette avoids blue-yellow confusion
    body: '#f8fafc',
    head: '#fb7185',
    kill: '#ef4444',
    armor: '#2dd4bf',
    armor_break: '#5eead4',
  },
};

export function resolveHitmarkerStyle(
  kind: HitMarkerKind,
  colorBlindMode: ColorBlindMode = 'off',
): HitmarkerVisualStyle {
  if (kind === 'none') {
    return { color: 'transparent', shape: 'cross', label: '' };
  }
  const palette = PALETTES[colorBlindMode] ?? PALETTES.off;
  const color = palette[kind];
  switch (kind) {
    case 'head':
      return { color, shape: 'diamond_cross', label: 'Headshot' };
    case 'kill':
      return { color, shape: 'kill_x_ring', label: 'Elimination' };
    case 'armor':
      return { color, shape: 'shield', label: 'Armor Hit' };
    case 'armor_break':
      return { color, shape: 'shattered_shield', label: 'Armor Shattered' };
    default:
      return { color, shape: 'cross', label: 'Hit' };
  }
}

export function resolveEnemyOutlineColorHex(colorBlindMode: ColorBlindMode = 'off'): number {
  switch (colorBlindMode) {
    case 'deuteranopia':
    case 'protanopia':
      return 0x38bdf8;
    case 'tritanopia':
      return 0xfb7185;
    default:
      return 0xff7a1a;
  }
}

export function resolveDamageFlashTint(
  colorBlindMode: ColorBlindMode = 'off',
  bloodIntensity = 1,
): string {
  if (bloodIntensity <= 0.05) {
    // Non-blood neutral amber tactical warning flash
    return colorBlindMode === 'tritanopia' ? 'rgba(45,212,191,0.42)' : 'rgba(245,158,11,0.45)';
  }
  if (colorBlindMode === 'deuteranopia' || colorBlindMode === 'protanopia') {
    return 'rgba(249,115,22,0.56)';
  }
  return 'rgba(190,25,25,0.58)';
}

export function formatRelativeDirectionTag(
  srcX: number,
  srcZ: number,
  listenerX: number,
  listenerZ: number,
  listenerYaw: number,
): { direction: string; distanceM: number } {
  const dx = srcX - listenerX;
  const dz = srcZ - listenerZ;
  const distanceM = Math.round(Math.hypot(dx, dz));
  if (distanceM < 1) {
    return { direction: 'CLOSE', distanceM: 0 };
  }
  // Forward vector in Three.js yaw convention: (-sin(yaw), -cos(yaw))
  const fwdX = -Math.sin(listenerYaw);
  const fwdZ = -Math.cos(listenerYaw);
  const rightX = Math.cos(listenerYaw);
  const rightZ = -Math.sin(listenerYaw);

  const invD = 1 / Math.max(0.001, Math.hypot(dx, dz));
  const nx = dx * invD;
  const nz = dz * invD;

  const fwdDot = nx * fwdX + nz * fwdZ;
  const rightDot = nx * rightX + nz * rightZ;
  const angleDeg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI; // -180..180, 0=front, +90=right

  let direction = 'FRONT';
  if (angleDeg >= -22.5 && angleDeg < 22.5) direction = 'FRONT';
  else if (angleDeg >= 22.5 && angleDeg < 67.5) direction = 'FRONT-R';
  else if (angleDeg >= 67.5 && angleDeg < 112.5) direction = 'RIGHT';
  else if (angleDeg >= 112.5 && angleDeg < 157.5) direction = 'REAR-R';
  else if (angleDeg >= -67.5 && angleDeg < -22.5) direction = 'FRONT-L';
  else if (angleDeg >= -112.5 && angleDeg < -67.5) direction = 'LEFT';
  else if (angleDeg >= -157.5 && angleDeg < -112.5) direction = 'REAR-L';
  else direction = 'REAR';

  return { direction, distanceM };
}

export function pushSubtitleCue(
  queue: AudioSubtitleEntry[],
  nextSeq: number,
  params: {
    key: string;
    label: string;
    direction?: string | null;
    distanceM?: number | null;
    tone?: 'neutral' | 'warning' | 'danger' | 'info';
    durationSec?: number;
  },
): number {
  const durationSec = Math.max(0.8, params.durationSec ?? 2.2);
  const dir = params.direction ?? null;
  const tone = params.tone ?? 'neutral';

  // Deduplicate rapid matching cue within active window
  for (let i = 0; i < queue.length; i++) {
    const existing = queue[i];
    if (existing.key === params.key && existing.direction === dir) {
      existing.ttl = durationSec;
      existing.maxTtl = durationSec;
      existing.distanceM = params.distanceM ?? existing.distanceM;
      existing.label = params.label;
      return nextSeq;
    }
  }

  const assignedId = nextSeq + 1;
  queue.unshift({
    id: assignedId,
    key: params.key,
    label: params.label,
    direction: dir,
    distanceM: params.distanceM ?? null,
    tone,
    ttl: durationSec,
    maxTtl: durationSec,
  });

  if (queue.length > 3) {
    queue.length = 3;
  }
  return assignedId;
}

export function stepSubtitleQueue(queue: AudioSubtitleEntry[], dt: number): void {
  for (let i = queue.length - 1; i >= 0; i--) {
    queue[i].ttl -= dt;
    if (queue[i].ttl <= 0) {
      queue.splice(i, 1);
    }
  }
}

export function computeAccessibleBloodParticleCount(
  baseCount: number,
  bloodIntensity = 1,
): number {
  const clamped = Math.max(0, Math.min(1, bloodIntensity));
  if (clamped <= 0.02) return 0;
  return Math.max(1, Math.round(baseCount * clamped));
}

export function clampAccessibilityScalar(value: unknown, fallback = 1): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}
