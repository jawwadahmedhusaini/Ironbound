export type LocomotionSector =
  | 'fwd'
  | 'fwdRight'
  | 'right'
  | 'backRight'
  | 'back'
  | 'backLeft'
  | 'left'
  | 'fwdLeft';

export const LOCOMOTION_SECTORS: readonly LocomotionSector[] = [
  'fwd',
  'fwdRight',
  'right',
  'backRight',
  'back',
  'backLeft',
  'left',
  'fwdLeft',
] as const;

export interface Locomotion8WayState {
  speed: number;
  localFwd: number;
  localRight: number;
  normFwd: number;
  normRight: number;
  idleWeight: number;
  walkWeight: number;
  runWeight: number;
  moveAngleRad: number;
  backpedalFactor: number;
  strafeSign: number;
  /** Weights aligned with LOCOMOTION_SECTORS [fwd, fwdRight, right, backRight, back, backLeft, left, fwdLeft] */
  sectorWeights: [number, number, number, number, number, number, number, number];
}

export interface DirectionalFlinch {
  spinePitchRad: number;
  spineRollRad: number;
  spineYawRad: number;
  deathPitchRad: number;
  deathRollRad: number;
}

export interface MixerScheduleEntry {
  id: string;
  distSq: number;
  accumulatedDt: number;
}

export interface MixerScheduleDecision {
  id: string;
  rank: number;
  tier: 'full' | 'half' | 'third';
  shouldUpdate: boolean;
  stepDt: number;
  nextAccumulatedDt: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function createEmptyLocomotionState(): Locomotion8WayState {
  return {
    speed: 0,
    localFwd: 0,
    localRight: 0,
    normFwd: 0,
    normRight: 0,
    idleWeight: 1,
    walkWeight: 0,
    runWeight: 0,
    moveAngleRad: 0,
    backpedalFactor: 0,
    strafeSign: 0,
    sectorWeights: [0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/**
 * Projects world-space XZ velocity onto character facing basis (`yaw`) and produces:
 * - normalized 8-way sector weights (at most 2 adjacent sectors active at any movement angle)
 * - idle/walk/run blend weights
 * - backpedal & strafe modifiers for procedural/Mixamo clip augmentation
 */
export function decomposeLocomotion8Way(
  vx: number,
  vz: number,
  yaw: number,
  isSprinting: boolean,
  walkRefSpeed = 4.2,
  runRefSpeed = 6.8,
  out?: Locomotion8WayState,
): Locomotion8WayState {
  const res = out ?? createEmptyLocomotionState();

  // In Three.js engine coordinates: yaw = 0 faces -Z; right = +X.
  const sinY = Math.sin(yaw);
  const cosY = Math.cos(yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  const speed = Math.hypot(vx, vz);
  const localFwd = vx * fwdX + vz * fwdZ;
  const localRight = vx * rightX + vz * rightZ;

  const moveNorm = clamp(speed / Math.max(0.1, walkRefSpeed), 0, 1);
  const sprintSpan = Math.max(0.2, runRefSpeed - walkRefSpeed);
  const sprintNorm =
    isSprinting && speed > walkRefSpeed * 0.92
      ? clamp((speed - walkRefSpeed) / sprintSpan, 0, 1)
      : 0;

  const idleWeight = Math.max(0, 1 - moveNorm);
  const walkWeight = moveNorm * (1 - sprintNorm);
  const runWeight = moveNorm * sprintNorm;

  for (let i = 0; i < 8; i++) {
    res.sectorWeights[i] = 0;
  }

  let normFwd = 0;
  let normRight = 0;
  let moveAngleRad = 0;
  let backpedalFactor = 0;
  let strafeSign = 0;

  if (speed > 0.08) {
    normFwd = clamp(localFwd / speed, -1, 1);
    normRight = clamp(localRight / speed, -1, 1);
    // 0 = fwd, +PI/2 = right, +-PI = back, -PI/2 = left
    moveAngleRad = Math.atan2(localRight, localFwd);
    const wrappedAngle = moveAngleRad < 0 ? moveAngleRad + Math.PI * 2 : moveAngleRad;
    const sectorPos = (wrappedAngle / (Math.PI * 2)) * 8;
    const idxA = Math.floor(sectorPos) % 8;
    const idxB = (idxA + 1) % 8;
    const frac = sectorPos - Math.floor(sectorPos);

    res.sectorWeights[idxA] = (1 - frac) * moveNorm;
    res.sectorWeights[idxB] = frac * moveNorm;

    backpedalFactor = normFwd < -0.1 ? clamp((-normFwd - 0.1) / 0.9, 0, 1) : 0;
    strafeSign = clamp(localRight / Math.max(1.0, walkRefSpeed), -1, 1);
  }

  res.speed = speed;
  res.localFwd = localFwd;
  res.localRight = localRight;
  res.normFwd = normFwd;
  res.normRight = normRight;
  res.idleWeight = idleWeight;
  res.walkWeight = walkWeight;
  res.runWeight = runWeight;
  res.moveAngleRad = moveAngleRad;
  res.backpedalFactor = backpedalFactor;
  res.strafeSign = strafeSign;

  return res;
}

/**
 * Computes upper-body flinch and death-fall angles based on the incoming impact vector
 * (`hitDirX`, `hitDirZ` pointing in the bullet travel / force direction) relative to facing `yaw`.
 */
export function computeDirectionalFlinch(
  hitDirX: number,
  hitDirZ: number,
  facingYaw: number,
): DirectionalFlinch {
  const len = Math.hypot(hitDirX, hitDirZ);
  if (len < 1e-4) {
    return {
      spinePitchRad: 0.24,
      spineRollRad: 0,
      spineYawRad: 0,
      deathPitchRad: Math.PI * 0.46,
      deathRollRad: 0.18,
    };
  }
  const hx = hitDirX / len;
  const hz = hitDirZ / len;

  const sinY = Math.sin(facingYaw);
  const cosY = Math.cos(facingYaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  // pushFwd > 0: hit from behind pushing torso forward; < 0: frontal hit snapping torso back
  const pushFwd = clamp(hx * fwdX + hz * fwdZ, -1, 1);
  // pushRight > 0: hit from left pushing torso right; < 0: hit from right pushing torso left
  const pushRight = clamp(hx * rightX + hz * rightZ, -1, 1);

  // Three.js +X rotation tilts torso backward; -Z rotation tilts torso right.
  const spinePitchRad = -pushFwd * 0.34;
  const spineRollRad = -pushRight * 0.28;
  const spineYawRad = -pushRight * 0.22;

  const deathPitchRad = pushFwd >= 0 ? -Math.PI * 0.47 : Math.PI * 0.46;
  const deathRollRad = -pushRight * 0.36;

  return {
    spinePitchRad,
    spineRollRad,
    spineYawRad,
    deathPitchRad,
    deathRollRad,
  };
}

/**
 * Schedules skeletal AnimationMixer updates by distance from camera.
 * Keeps at most `maxFullRate` (default 8) nearest mixers updating every frame,
 * and throttles distant mixers to 1/2 or 1/3 cadence while conserving accumulated `dt`.
 */
export function selectMixerUpdateSteps(
  entries: readonly MixerScheduleEntry[],
  frameDt: number,
  maxFullRate = 8,
  frameIndex = 0,
): MixerScheduleDecision[] {
  const safeDt = Math.max(0, frameDt);
  const cap = Math.max(1, Math.floor(maxFullRate));

  const sorted = entries
    .map((entry, originalIndex) => ({ entry, originalIndex }))
    .sort((a, b) => a.entry.distSq - b.entry.distSq || a.originalIndex - b.originalIndex);

  const decisions = new Array<MixerScheduleDecision>(entries.length);

  for (let rank = 0; rank < sorted.length; rank++) {
    const { entry, originalIndex } = sorted[rank];
    const totalDt = entry.accumulatedDt + safeDt;

    let tier: 'full' | 'half' | 'third' = 'full';
    let shouldUpdate = true;

    if (rank >= cap && rank < cap * 2) {
      tier = 'half';
      shouldUpdate = (frameIndex + rank) % 2 === 0;
    } else if (rank >= cap * 2) {
      tier = 'third';
      shouldUpdate = (frameIndex + rank) % 3 === 0;
    }

    decisions[originalIndex] = {
      id: entry.id,
      rank,
      tier,
      shouldUpdate,
      stepDt: shouldUpdate ? totalDt : 0,
      nextAccumulatedDt: shouldUpdate ? 0 : totalDt,
    };
  }

  return decisions;
}
