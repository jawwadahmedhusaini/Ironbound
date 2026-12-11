import type { WeaponId } from './types';

export interface AdsSpringState {
  pos: number;
  vel: number;
}

export interface WallPullbackState {
  pullBackZ: number;
  cantPitch: number;
  cantYaw: number;
}

export interface ViewmodelSwayBobState {
  posX: number;
  posY: number;
  rollZ: number;
}

export type ReloadHandMode = 'foregrip' | 'magwell' | 'charging' | 'pump' | 'shellFeed';

export interface ReloadPoseState {
  bodyOffsetX: number;
  bodyOffsetY: number;
  bodyOffsetZ: number;
  bodyRotX: number;
  bodyRotY: number;
  bodyRotZ: number;
  magVisible: boolean;
  magOffsetX: number;
  magOffsetY: number;
  magOffsetZ: number;
  magRotX: number;
  magRotZ: number;
  pumpOffsetZ: number;
  boltOffsetZ: number;
  boltOffsetX: number;
  boltRotX: number;
  chargingOffsetZ: number;
  leftHandMode: ReloadHandMode;
  leftHandProgress: number;
  leftHandExtraX: number;
  leftHandExtraY: number;
  leftHandExtraZ: number;
  leftHandBlend: number;
}

export interface InspectPoseState {
  offsetX: number;
  offsetY: number;
  offsetZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}

export const WEAPON_CANONICAL_LENGTH_M: Record<WeaponId, number> = {
  ar: 0.78,
  smg: 0.62,
  shotgun: 0.86,
  sniper: 1.06,
  pistol: 0.28,
};

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/**
 * 2nd-order damped harmonic spring for ADS optic alignment with ~4% overshoot settle.
 * Substeps dt <= 0.016s so software-GL frames remain unconditionally stable.
 */
export function stepAdsSpring(
  pos: number,
  vel: number,
  target: number,
  dt: number,
  out: AdsSpringState = { pos: 0, vel: 0 },
): AdsSpringState {
  const clampedDt = Math.max(0, Math.min(0.1, dt));
  if (clampedDt === 0) {
    out.pos = pos;
    out.vel = vel;
    return out;
  }

  const omega = 24.0;
  const zeta = 0.62;
  const steps = Math.max(1, Math.ceil(clampedDt / 0.016));
  const subDt = clampedDt / steps;

  let p = pos;
  let v = vel;
  for (let i = 0; i < steps; i++) {
    const accel = omega * omega * (target - p) - 2 * zeta * omega * v;
    v += accel * subDt;
    p += v * subDt;
  }

  // Snap microscopic residual noise cleanly to target
  if (Math.abs(target - p) < 0.0005 && Math.abs(v) < 0.005) {
    p = target;
    v = 0;
  }

  out.pos = p;
  out.vel = v;
  return out;
}

/**
 * Computes weapon barrel tuck & cant when standing flush against walls/doors.
 */
export function computeWallPullback(
  hitDistance: number | null,
  weaponLengthM: number,
  out: WallPullbackState = { pullBackZ: 0, cantPitch: 0, cantYaw: 0 },
): WallPullbackState {
  if (hitDistance === null || weaponLengthM <= 0.05 || hitDistance >= weaponLengthM) {
    out.pullBackZ = 0;
    out.cantPitch = 0;
    out.cantYaw = 0;
    return out;
  }

  const compression = smoothstep01((weaponLengthM - hitDistance) / weaponLengthM);
  out.pullBackZ = compression * 0.21;
  out.cantPitch = compression * 0.46;
  out.cantYaw = compression * 0.34;
  return out;
}

/**
 * Combines mouse look inertia sway with speed-driven figure-8 Lissajous walk bob.
 */
export function computeViewmodelSwayAndBob(
  swayX: number,
  swayY: number,
  bobPhase: number,
  moveRatio: number,
  adsBlend: number,
  sprintFactor: number,
  crouchFactor: number,
  out: ViewmodelSwayBobState = { posX: 0, posY: 0, rollZ: 0 },
  breathPhase = 0,
  holdBreathFactor = 0,
): ViewmodelSwayBobState {
  const clampedMove = clamp01(moveRatio);
  const adsAtten = Math.max(0.14, 1 - adsBlend * 0.84);
  const stanceScale = (1 - crouchFactor * 0.22) * (1 + sprintFactor * 0.35);
  const amp = clampedMove * adsAtten * stanceScale;

  const fig8X = Math.cos(bobPhase) * 0.0115 * amp;
  const fig8Y = -Math.abs(Math.sin(bobPhase)) * 0.0135 * amp;
  const rollBob = Math.sin(bobPhase) * 0.024 * amp;

  // Subtle biological breathing sway when standing still (strongly damped in ADS / crouch / hold-breath)
  const breathAtten =
    breathPhase !== 0
      ? (1 - Math.min(0.85, clampedMove * 0.7)) *
        Math.max(0.2, 1 - adsBlend * 0.72) *
        (1 - clamp01(holdBreathFactor) * 0.86) *
        (1 - crouchFactor * 0.18)
      : 0;
  const breathX = Math.sin(breathPhase * 0.9) * 0.0022 * breathAtten;
  const breathY = Math.cos(breathPhase * 1.8) * 0.0028 * breathAtten;
  const breathRoll = Math.sin(breathPhase * 0.9 + 0.5) * 0.0055 * breathAtten;

  const swayScale = Math.max(0.24, 1 - adsBlend * 0.72);
  out.posX = swayX * swayScale + fig8X + breathX;
  out.posY = swayY * swayScale + fig8Y + breathY;
  out.rollZ = -swayX * 1.45 * swayScale + rollBob + breathRoll;
  return out;
}

/**
 * Keyframed multi-phase reload timeline with ballistic mag drop physics & crisp seat bump.
 */
export function evaluateReloadTimeline(
  weaponId: WeaponId,
  progress: number,
  out: ReloadPoseState = {
    bodyOffsetX: 0,
    bodyOffsetY: 0,
    bodyOffsetZ: 0,
    bodyRotX: 0,
    bodyRotY: 0,
    bodyRotZ: 0,
    magVisible: true,
    magOffsetX: 0,
    magOffsetY: 0,
    magOffsetZ: 0,
    magRotX: 0,
    magRotZ: 0,
    pumpOffsetZ: 0,
    boltOffsetZ: 0,
    boltOffsetX: 0,
    boltRotX: 0,
    chargingOffsetZ: 0,
    leftHandMode: 'foregrip',
    leftHandProgress: 0,
    leftHandExtraX: 0,
    leftHandExtraY: 0,
    leftHandExtraZ: 0,
    leftHandBlend: 0,
  },
): ReloadPoseState {
  const p = clamp01(progress);

  out.bodyOffsetX = 0;
  out.bodyOffsetY = 0;
  out.bodyOffsetZ = 0;
  out.bodyRotX = 0;
  out.bodyRotY = 0;
  out.bodyRotZ = 0;
  out.magVisible = true;
  out.magOffsetX = 0;
  out.magOffsetY = 0;
  out.magOffsetZ = 0;
  out.magRotX = 0;
  out.magRotZ = 0;
  out.pumpOffsetZ = 0;
  out.boltOffsetZ = 0;
  out.boltOffsetX = 0;
  out.boltRotX = 0;
  out.chargingOffsetZ = 0;
  out.leftHandMode = 'foregrip';
  out.leftHandProgress = 0;
  out.leftHandExtraX = 0;
  out.leftHandExtraY = 0;
  out.leftHandExtraZ = 0;
  out.leftHandBlend = 0;

  if (p <= 0 || p >= 1) {
    return out;
  }

  const cantEnv =
    Math.sin(Math.min(1, p / 0.14) * Math.PI * 0.5) *
    Math.sin(Math.min(1, (1 - p) / 0.12) * Math.PI * 0.5);

  if (weaponId === 'shotgun') {
    out.bodyOffsetX = -0.042 * cantEnv;
    out.bodyOffsetY = -0.056 * cantEnv;
    out.bodyRotX = 0.22 * cantEnv;
    out.bodyRotY = 0.27 * cantEnv;
    out.bodyRotZ = -0.39 * cantEnv;

    if (p < 0.78) {
      const shellCycle = (p / 0.78) * 2.0;
      const sub = shellCycle - Math.floor(shellCycle);
      const insertEnv = Math.sin(sub * Math.PI);
      out.magOffsetY = -(1 - insertEnv) * 0.088;
      out.bodyOffsetY += insertEnv * 0.008;
      out.leftHandMode = 'shellFeed';
      out.leftHandProgress = sub;
      out.leftHandExtraY = insertEnv * 0.11;
      out.leftHandBlend = cantEnv;
    } else {
      const rack = Math.sin(((p - 0.78) / 0.22) * Math.PI);
      out.pumpOffsetZ = rack * 0.092;
      out.boltOffsetZ = rack * 0.068;
      out.leftHandMode = 'pump';
      out.leftHandProgress = (p - 0.78) / 0.22;
      out.leftHandExtraZ = rack * 0.092;
      out.leftHandBlend = 1;
    }
    return out;
  }

  out.bodyOffsetX = -0.046 * cantEnv;
  out.bodyOffsetY = -0.066 * cantEnv;
  out.bodyRotX = 0.19 * cantEnv;
  out.bodyRotY = 0.25 * cantEnv;
  out.bodyRotZ = 0.35 * cantEnv;

  if (p < 0.22) {
    const t = smoothstep01(p / 0.22);
    out.leftHandMode = 'magwell';
    out.leftHandProgress = t;
    out.leftHandBlend = t;
  } else if (p < 0.48) {
    // Ballistic mag release: downward gravity acceleration + forward/lateral tumble
    const t = (p - 0.22) / 0.26;
    const gravityDrop = (0.14 * t + 0.5 * 0.62 * t * t);
    if (weaponId === 'pistol') {
      out.magOffsetY = -gravityDrop * 0.72;
      out.magOffsetX = -t * 0.045;
      out.magRotZ = t * 0.28;
    } else {
      out.magOffsetY = -gravityDrop;
      out.magOffsetZ = t * 0.032;
      out.magRotX = t * 0.46;
      out.magRotZ = -t * 0.18;
    }
    out.magVisible = t <= 0.8;
    out.leftHandMode = 'magwell';
    out.leftHandProgress = t;
    out.leftHandExtraX = -0.022 * t;
    out.leftHandExtraY = -gravityDrop * 0.65;
    out.leftHandExtraZ = 0.04 * t;
    out.leftHandBlend = 1;
  } else if (p < 0.74) {
    // Fresh magazine seats crisply upward into magwell with tactile seat bump
    const t = (p - 0.48) / 0.26;
    const lift = (1 - smoothstep01(t / 0.9)) * 0.24;
    if (weaponId === 'pistol') {
      out.magOffsetY = -lift * 0.65;
    } else {
      out.magOffsetY = -lift;
    }
    const seatBump = t > 0.84 ? Math.sin(((t - 0.84) / 0.16) * Math.PI) * 0.021 : 0;
    out.bodyOffsetY += seatBump;
    out.bodyRotX -= seatBump * 2.2;
    out.leftHandMode = 'magwell';
    out.leftHandProgress = t;
    out.leftHandExtraY = -lift * 0.76;
    out.leftHandBlend = 1;
  } else if (p < 0.94) {
    // Charging handle / slide / bolt-handle cycle
    const t = (p - 0.74) / 0.2;
    const rack = Math.sin(t * Math.PI);
    out.chargingOffsetZ = rack * 0.072;
    if (weaponId === 'pistol') {
      out.boltOffsetX = -rack * 0.044;
    } else if (weaponId === 'sniper') {
      out.boltRotX = -rack * 0.58;
      out.boltOffsetX = -rack * 0.058;
    } else {
      out.boltOffsetZ = rack * 0.058;
    }
    out.bodyOffsetZ += rack * 0.012;
    out.leftHandMode = 'charging';
    out.leftHandProgress = t;
    out.leftHandExtraZ = rack * 0.068;
    out.leftHandBlend = Math.sin(Math.min(1, t * 1.15) * Math.PI);
  } else {
    const t = (p - 0.94) / 0.06;
    out.leftHandMode = 'foregrip';
    out.leftHandProgress = t;
    out.leftHandBlend = 1 - smoothstep01(t);
  }

  return out;
}

/**
 * Smooth KeyH weapon inspection curve showing receiver, optic & magazine sides before returning to rest.
 */
export function evaluateInspectTimeline(
  progress: number,
  out: InspectPoseState = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    rotX: 0,
    rotY: 0,
    rotZ: 0,
  },
): InspectPoseState {
  const p = clamp01(progress);
  if (p <= 0 || p >= 1) {
    out.offsetX = 0;
    out.offsetY = 0;
    out.offsetZ = 0;
    out.rotX = 0;
    out.rotY = 0;
    out.rotZ = 0;
    return out;
  }

  const envelope =
    smoothstep01(p / 0.16) * smoothstep01((1 - p) / 0.18);
  const sweep = Math.sin((p - 0.15) * Math.PI * 1.45);
  const tiltPulse = Math.sin(p * Math.PI * 2.0);

  out.offsetX = -0.068 * envelope;
  out.offsetY = (0.036 + 0.014 * Math.sin(p * Math.PI * 2)) * envelope;
  out.offsetZ = -0.045 * envelope;
  out.rotX = (0.14 + 0.08 * tiltPulse) * envelope;
  out.rotY = (0.62 + 0.22 * sweep) * envelope;
  out.rotZ = (-0.42 + 0.24 * Math.sin(p * Math.PI * 1.8)) * envelope;
  return out;
}

export interface ViewmodelStanceAirState {
  posX: number;
  posY: number;
  posZ: number;
  rotX: number;
  rotY: number;
  rotZ: number;
}

/**
 * Computes cohesive FPS weapon posture shifts for sprint low-ready, crouch brace, prone brace,
 * vertical airborne inertia, and landing dip while keeping ADS sight alignment clean.
 */
export function computeViewmodelStanceAirOffset(
  params: {
    sprintBlend: number;
    crouchBlend: number;
    proneBlend: number;
    adsBlend: number;
    isGrounded: boolean;
    velY: number;
    landDip: number;
  },
  out: ViewmodelStanceAirState = { posX: 0, posY: 0, posZ: 0, rotX: 0, rotY: 0, rotZ: 0 },
): ViewmodelStanceAirState {
  const adsAtten = 1 - clamp01(params.adsBlend) * 0.86;
  const sprint = clamp01(params.sprintBlend) * adsAtten;
  const crouch = clamp01(params.crouchBlend) * (1 - clamp01(params.proneBlend)) * adsAtten;
  const prone = clamp01(params.proneBlend) * adsAtten;

  const airVel = !params.isGrounded
    ? Math.max(-7, Math.min(7, Number.isFinite(params.velY) ? params.velY : 0))
    : 0;
  const airWeight = !params.isGrounded ? adsAtten : 0;
  const airLagY = (-airVel / 7) * 0.022 * airWeight;
  const airPitch = (-airVel / 7) * 0.048 * airWeight;

  const land = Math.max(0, params.landDip) * (1 - clamp01(params.adsBlend) * 0.65);

  out.posX = -0.024 * sprint + 0.01 * crouch + 0.014 * prone;
  out.posY = -0.036 * sprint - 0.015 * crouch - 0.022 * prone + airLagY - land * 0.48;
  out.posZ = 0.028 * sprint - 0.012 * crouch + 0.018 * prone;
  out.rotX = -0.14 * sprint + 0.02 * crouch - 0.03 * prone + airPitch - land * 0.52;
  out.rotY = 0.42 * sprint + 0.03 * crouch + 0.04 * prone;
  out.rotZ = -0.24 * sprint + 0.032 * crouch + 0.055 * prone;
  return out;
}

/**
 * Frame-rate-independent asymmetric TPS camera collision distance damping:
 * pulls in rapidly when approaching walls/doorways (while clamping strictly in front of hits)
 * and releases smoothly when clearing geometry.
 */
export function stepTpsCameraDistance(
  currentDist: number,
  desiredDist: number,
  closestHitDistance: number | null,
  dt: number,
  immediate = false,
): number {
  const minSafe = 0.45;
  const maxAllowed =
    closestHitDistance !== null ? Math.max(minSafe, closestHitDistance - 0.24) : desiredDist;
  const target = Math.min(desiredDist, maxAllowed);

  if (immediate || dt <= 0) {
    return target;
  }

  const safeDt = Math.min(0.1, dt);
  const lambda = target < currentDist ? 28.0 : 9.5;
  const next = target + (currentDist - target) * Math.exp(-lambda * safeDt);
  // Guarantee no wall penetration even during rapid camera turns
  if (closestHitDistance !== null) {
    return Math.min(next, Math.max(minSafe, closestHitDistance - 0.16));
  }
  return next;
}

