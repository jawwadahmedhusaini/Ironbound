import type { WeaponId } from './types';

export interface TraumaShakeSample {
  pitchRad: number;
  yawRad: number;
  rollRad: number;
}

export interface Spring1DState {
  pos: number;
  vel: number;
}

export interface WeaponVisualKickSpec {
  visualPitchKick: number;
  visualYawKick: number;
  fovKickImpulse: number;
  traumaAdd: number;
}

export interface SlowMoState {
  timer: number;
  scale: number;
  currentTimeScale: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Trauma-squared directional shake using layered harmonics (avoids jittery white noise).
 */
export function evaluateTraumaShake(
  trauma: number,
  timeSec: number,
  out: TraumaShakeSample = { pitchRad: 0, yawRad: 0, rollRad: 0 },
): TraumaShakeSample {
  const t = clamp01(trauma);
  const sq = t * t;
  if (sq <= 0.0001) {
    out.pitchRad = 0;
    out.yawRad = 0;
    out.rollRad = 0;
    return out;
  }

  const pWave = Math.sin(timeSec * 31.7) * 0.65 + Math.sin(timeSec * 53.3 + 1.1) * 0.35;
  const yWave = Math.sin(timeSec * 27.9 + 2.3) * 0.65 + Math.cos(timeSec * 47.1) * 0.35;
  const rWave = Math.sin(timeSec * 23.4 + 0.7) * 0.7 + Math.sin(timeSec * 41.9 + 2.6) * 0.3;

  out.pitchRad = sq * 0.036 * pWave;
  out.yawRad = sq * 0.028 * yWave;
  out.rollRad = sq * 0.048 * rWave;
  return out;
}

/**
 * Unconditionally stable 2nd-order damped spring for visual recoil & FOV kicks.
 */
export function stepSpring1D(
  pos: number,
  vel: number,
  target: number,
  omega: number,
  zeta: number,
  dt: number,
  out: Spring1DState = { pos: 0, vel: 0 },
): Spring1DState {
  const clampedDt = Math.max(0, Math.min(0.1, dt));
  if (clampedDt === 0) {
    out.pos = pos;
    out.vel = vel;
    return out;
  }

  const steps = Math.max(1, Math.ceil(clampedDt / 0.004));
  const subDt = clampedDt / steps;
  let p = pos;
  let v = vel;

  for (let i = 0; i < steps; i++) {
    const accel = omega * omega * (target - p) - 2 * zeta * omega * v;
    v += accel * subDt;
    p += v * subDt;
  }

  if (Math.abs(target - p) < 0.0001 && Math.abs(v) < 0.001) {
    p = target;
    v = 0;
  }

  out.pos = p;
  out.vel = v;
  return out;
}

/**
 * Visual-only recoil punch & FOV kick impulses decoupled from actual bullet trajectory.
 */
export function computeWeaponVisualKick(
  weaponId: WeaponId,
  isAds: boolean,
  yawJitter: number,
  out: WeaponVisualKickSpec = {
    visualPitchKick: 0,
    visualYawKick: 0,
    fovKickImpulse: 0,
    traumaAdd: 0,
  },
): WeaponVisualKickSpec {
  const adsAtten = isAds ? 0.58 : 1.0;
  if (weaponId === 'sniper') {
    out.visualPitchKick = 0.052 * adsAtten;
    out.visualYawKick = yawJitter * 0.014 * adsAtten;
    out.fovKickImpulse = 2.6 * adsAtten;
    out.traumaAdd = 0.34;
  } else if (weaponId === 'shotgun') {
    out.visualPitchKick = 0.048 * adsAtten;
    out.visualYawKick = yawJitter * 0.018 * adsAtten;
    out.fovKickImpulse = 2.9 * adsAtten;
    out.traumaAdd = 0.3;
  } else if (weaponId === 'ar') {
    out.visualPitchKick = 0.018 * adsAtten;
    out.visualYawKick = yawJitter * 0.008 * adsAtten;
    out.fovKickImpulse = 1.05 * adsAtten;
    out.traumaAdd = 0.13;
  } else if (weaponId === 'smg') {
    out.visualPitchKick = 0.012 * adsAtten;
    out.visualYawKick = yawJitter * 0.009 * adsAtten;
    out.fovKickImpulse = 0.72 * adsAtten;
    out.traumaAdd = 0.09;
  } else {
    out.visualPitchKick = 0.022 * adsAtten;
    out.visualYawKick = yawJitter * 0.007 * adsAtten;
    out.fovKickImpulse = 1.1 * adsAtten;
    out.traumaAdd = 0.14;
  }
  return out;
}

/**
 * Advances wall-clock slow-motion timer and smoothly interpolates simulation timeScale.
 */
export function stepSlowMotion(
  timer: number,
  targetScale: number,
  currentScale: number,
  rawDt: number,
  out: SlowMoState = { timer: 0, scale: 1, currentTimeScale: 1 },
): SlowMoState {
  const dt = Math.max(0, Math.min(0.2, rawDt));
  const nextTimer = Math.max(0, timer - dt);
  const goal = nextTimer > 0 ? Math.max(0.15, Math.min(1, targetScale)) : 1.0;
  const rate = nextTimer > 0 ? 18 : 8.5;
  const nextScale = currentScale + (goal - currentScale) * (1 - Math.exp(-rate * dt));

  out.timer = nextTimer;
  out.scale = nextTimer > 0 ? targetScale : 1.0;
  out.currentTimeScale = Math.abs(1.0 - nextScale) < 0.004 && nextTimer === 0 ? 1.0 : nextScale;
  return out;
}

/**
 * Returns [0..1] scale/opacity fade multiplier for pooled impact decals.
 */
export function computeDecalFadeFactor(age: number, maxLife: number): number {
  if (maxLife <= 0) return 0;
  const ratio = age / maxLife;
  if (ratio >= 1) return 0;
  if (ratio <= 0.75) return 1;
  return Math.max(0, (1 - ratio) / 0.25);
}

/**
 * Velocity-scaled longitudinal elongation multiplier for directional spark streaks.
 */
export function computeImpactSparkStretch(
  vx: number,
  vy: number,
  vz: number,
  isStreak: boolean,
): number {
  if (!isStreak) return 1;
  const speed = Math.hypot(vx, vy, vz);
  if (!Number.isFinite(speed) || speed <= 0.05) return 1;
  return Math.max(1.2, Math.min(5.2, 1.15 + speed * 0.44));
}

/**
 * Computes blast scorch decal scale calibrated to base 0.14m decal quad.
 */
export function computeBlastScorchScale(blastRadius: number, isFuelDrum: boolean): number {
  const clamped = Math.max(2, Math.min(18, Number.isFinite(blastRadius) ? blastRadius : 8));
  return clamped * (isFuelDrum ? 1.55 : 1.35);
}

/**
 * Fixed-cadence accumulator for subtle atmospheric steam/dust emitter vents.
 */
export function stepLocalizedVentEmission(
  timerSec: number,
  dtSec: number,
  intervalSec: number,
): { nextTimer: number; shouldEmit: boolean } {
  const safeInterval = Math.max(0.08, intervalSec);
  const clampedDt = Math.max(0, Math.min(0.25, dtSec));
  const next = (Number.isFinite(timerSec) ? Math.max(0, timerSec) : 0) + clampedDt;
  if (next >= safeInterval) {
    return { nextTimer: next % safeInterval, shouldEmit: true };
  }
  return { nextTimer: next, shouldEmit: false };
}

/**
 * Smooth fade-in and fade-out alpha envelope for soft smoke/dust billboards (avoids pop-in/out).
 */
export function computeSmokeBillboardAlpha(life: number, maxLife: number): number {
  if (!Number.isFinite(life) || !Number.isFinite(maxLife) || maxLife <= 0) return 0;
  const t = Math.max(0, Math.min(1, life / maxLife));
  if (t >= 1) return 0;
  const fadeIn = Math.min(1, t / 0.14);
  const fadeOut = Math.pow(1 - t, 1.35);
  return fadeIn * fadeOut;
}

