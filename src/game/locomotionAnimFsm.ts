export type LocomotionAnimState =
  | 'idle'
  | 'walk_fwd'
  | 'walk_back'
  | 'walk_left'
  | 'walk_right'
  | 'jog'
  | 'sprint'
  | 'crouch_idle'
  | 'crouch_move'
  | 'prone_idle'
  | 'prone_move'
  | 'jump_start'
  | 'jump_ascent'
  | 'jump_apex'
  | 'falling'
  | 'landing'
  | 'recovery'
  | 'slide'
  | 'vault';

export type JumpAnimPhase =
  | 'none'
  | 'jump_start'
  | 'jump_ascent'
  | 'jump_apex'
  | 'falling'
  | 'landing'
  | 'recovery';

/**
 * Empirically measured Soldier.glb clip kinematics (from Mixamo GLB keyframe FK audit):
 * - Walk clip: 1.0333s cycle, ~1.706m stride => 1.65 m/s natural speed
 * - Run clip:  0.7000s cycle, ~1.874m stride => 2.68 m/s natural speed
 * - Foot ankle (LeftFoot/RightFoot) sits at y = 0.132m when boot sole rests on ground y = 0
 * - Hips sit at y = 0.980m in standing Idle
 */
export const SOLDIER_CLIP_METRICS = {
  walkNaturalSpeedMps: 1.65,
  runNaturalSpeedMps: 2.68,
  idleDurationSec: 1.9667,
  walkDurationSec: 1.0333,
  runDurationSec: 0.7,
  footAnkleHeightM: 0.132,
  restHipHeightM: 0.98,
  crouchHipDropM: 0.30,
  idleStopThresholdMps: 0.12,
} as const;

export interface LocomotionFsmInput {
  actualHorizSpeed: number;
  velX: number;
  velY: number;
  velZ: number;
  yaw: number;
  grounded: boolean;
  isCrouching: boolean;
  isProne: boolean;
  isSprinting: boolean;
  isAds: boolean;
  isSliding: boolean;
  isVaulting: boolean;
  vaultProgress?: number;
  landingImpactSpeed?: number;
}

export interface LocomotionFsmState {
  state: LocomotionAnimState;
  jumpPhase: JumpAnimPhase;
  jumpPhaseTimer: number;
  airTime: number;
  peakFallSpeed: number;
  wasGrounded: boolean;
  landSquash: number;
  idleWeight: number;
  walkWeight: number;
  runWeight: number;
  walkTimeScale: number;
  runTimeScale: number;
  crouchBlend: number;
  proneBlend: number;
  slideBlend: number;
  vaultBlend: number;
  airborneBlend: number;
  sprintBlend: number;
  stridePhase: number;
  fwdNorm: number;
  strafeNorm: number;
  backpedalFactor: number;
  torsoPitchOffsetRad: number;
  hipsYawOffsetRad: number;
}

export interface FootPlacementInput {
  playerY: number;
  leftGroundY: number;
  rightGroundY: number;
  crouchBlend: number;
  proneBlend: number;
  slideBlend: number;
  vaultBlend: number;
  vaultProgress: number;
  jumpPhase: JumpAnimPhase;
  jumpPhaseTimer: number;
  landSquash: number;
  airTime: number;
  speed: number;
  stridePhase: number;
}

export interface FootPlacementPose {
  hipDropM: number;
  leftFootOffsetY: number;
  rightFootOffsetY: number;
  leftKneeForwardM: number;
  rightKneeForwardM: number;
  leftFootForwardM: number;
  rightFootForwardM: number;
  legIkWeight: number;
  preserveSwingLift: boolean;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function damp(current: number, target: number, lambda: number, dt: number): number {
  if (dt <= 0) return current;
  return target + (current - target) * Math.exp(-lambda * dt);
}

export function createInitialLocomotionFsmState(): LocomotionFsmState {
  return {
    state: 'idle',
    jumpPhase: 'none',
    jumpPhaseTimer: 0,
    airTime: 0,
    peakFallSpeed: 0,
    wasGrounded: true,
    landSquash: 0,
    idleWeight: 1,
    walkWeight: 0,
    runWeight: 0,
    walkTimeScale: 1,
    runTimeScale: 1,
    crouchBlend: 0,
    proneBlend: 0,
    slideBlend: 0,
    vaultBlend: 0,
    airborneBlend: 0,
    sprintBlend: 0,
    stridePhase: 0,
    fwdNorm: 0,
    strafeNorm: 0,
    backpedalFactor: 0,
    torsoPitchOffsetRad: 0,
    hipsYawOffsetRad: 0,
  };
}

/**
 * Advances the centralized Phase 2B locomotion animation state machine using
 * authoritative Phase 2A physics state only (never modifies physics).
 */
export function stepLocomotionFsm(
  fsm: LocomotionFsmState,
  input: LocomotionFsmInput,
  dt: number,
): LocomotionFsmState {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const speed = Math.max(0, Number.isFinite(input.actualHorizSpeed) ? input.actualHorizSpeed : 0);

  // Project horizontal velocity into facing frame (-sinY, -cosY forward; cosY, -sinY right)
  const sinY = Math.sin(input.yaw);
  const cosY = Math.cos(input.yaw);
  const fwdX = -sinY;
  const fwdZ = -cosY;
  const rightX = cosY;
  const rightZ = -sinY;

  const rawVelLen = Math.hypot(input.velX, input.velZ);
  const velRatio = rawVelLen > 1e-4 ? Math.min(1, speed / rawVelLen) : 0;
  const vx = input.velX * velRatio;
  const vz = input.velZ * velRatio;

  const isMoving = speed > SOLDIER_CLIP_METRICS.idleStopThresholdMps;
  const fwdVel = isMoving ? vx * fwdX + vz * fwdZ : 0;
  const strafeVel = isMoving ? vx * rightX + vz * rightZ : 0;

  const targetFwdNorm = isMoving ? clamp(fwdVel / Math.max(0.5, speed), -1, 1) : 0;
  const targetStrafeNorm = isMoving ? clamp(strafeVel / Math.max(0.5, speed), -1, 1) : 0;
  const targetBackpedal = targetFwdNorm < -0.22 ? clamp(-targetFwdNorm, 0, 1) : 0;

  fsm.fwdNorm = damp(fsm.fwdNorm, targetFwdNorm, 12, safeDt);
  fsm.strafeNorm = damp(fsm.strafeNorm, targetStrafeNorm, 12, safeDt);
  fsm.backpedalFactor = damp(fsm.backpedalFactor, targetBackpedal, 12, safeDt);

  // 6-phase Jump & Landing lifecycle (purely visual; never locks movement input)
  if (input.isVaulting) {
    fsm.jumpPhase = 'none';
    fsm.jumpPhaseTimer = 0;
    fsm.airTime = 0;
    fsm.peakFallSpeed = 0;
  } else if (!input.grounded) {
    if (fsm.wasGrounded) {
      fsm.airTime = 0;
      fsm.peakFallSpeed = 0;
      if (input.velY > 1.4) {
        fsm.jumpPhase = 'jump_start';
        fsm.jumpPhaseTimer = 0.085;
      } else {
        fsm.jumpPhase = 'falling';
        fsm.jumpPhaseTimer = 0;
      }
    }
    fsm.airTime += safeDt;
    if (input.velY < 0) {
      fsm.peakFallSpeed = Math.max(fsm.peakFallSpeed, -input.velY);
    }

    if (fsm.jumpPhase === 'jump_start') {
      fsm.jumpPhaseTimer = Math.max(0, fsm.jumpPhaseTimer - safeDt);
      if (fsm.jumpPhaseTimer <= 0 || input.velY <= 3.6) {
        fsm.jumpPhase = input.velY > 1.2 ? 'jump_ascent' : 'jump_apex';
      }
    } else if (input.velY > 1.25) {
      fsm.jumpPhase = 'jump_ascent';
    } else if (Math.abs(input.velY) <= 1.25) {
      fsm.jumpPhase = 'jump_apex';
    } else {
      fsm.jumpPhase = 'falling';
    }
  } else {
    if (!fsm.wasGrounded && !input.isSliding) {
      const impact = Math.max(input.landingImpactSpeed ?? 0, fsm.peakFallSpeed);
      if (impact > 1.8 || fsm.airTime > 0.14) {
        fsm.jumpPhase = 'landing';
        fsm.jumpPhaseTimer = clamp(0.095 + impact * 0.008, 0.1, 0.19);
        fsm.landSquash = Math.max(fsm.landSquash, clamp(impact / 9.0, 0.2, 1.0));
      } else {
        fsm.jumpPhase = 'none';
        fsm.jumpPhaseTimer = 0;
      }
    } else if (fsm.jumpPhase === 'landing') {
      fsm.jumpPhaseTimer = Math.max(0, fsm.jumpPhaseTimer - safeDt);
      if (fsm.jumpPhaseTimer <= 0) {
        fsm.jumpPhase = 'recovery';
        fsm.jumpPhaseTimer = 0.14;
      }
    } else if (fsm.jumpPhase === 'recovery') {
      fsm.jumpPhaseTimer = Math.max(0, fsm.jumpPhaseTimer - safeDt);
      if (fsm.jumpPhaseTimer <= 0) {
        fsm.jumpPhase = 'none';
      }
    }
    if (fsm.jumpPhase === 'none') {
      fsm.airTime = 0;
      fsm.peakFallSpeed = 0;
    }
  }
  fsm.wasGrounded = input.grounded;
  fsm.landSquash = damp(fsm.landSquash, 0, 12, safeDt);

  // Stance & special mode blends
  fsm.crouchBlend = damp(
    fsm.crouchBlend,
    input.isCrouching && !input.isProne && !input.isSliding ? 1 : 0,
    13,
    safeDt,
  );
  fsm.proneBlend = damp(fsm.proneBlend, input.isProne ? 1 : 0, 10, safeDt);
  fsm.slideBlend = damp(fsm.slideBlend, input.isSliding ? 1 : 0, 18, safeDt);
  fsm.vaultBlend = damp(fsm.vaultBlend, input.isVaulting ? 1 : 0, 18, safeDt);
  fsm.airborneBlend = damp(fsm.airborneBlend, !input.grounded && !input.isVaulting ? 1 : 0, 15, safeDt);
  const effectiveSprint = input.isSprinting && isMoving && input.grounded && !input.isCrouching && !input.isProne && !input.isAds && !input.isSliding;
  fsm.sprintBlend = damp(fsm.sprintBlend, effectiveSprint ? 1 : 0, 11, safeDt);

  // Resolve primary semantic locomotion state
  if (input.isVaulting) {
    fsm.state = 'vault';
  } else if (input.isSliding) {
    fsm.state = 'slide';
  } else if (!input.grounded) {
    fsm.state =
      fsm.jumpPhase === 'jump_start' ||
      fsm.jumpPhase === 'jump_ascent' ||
      fsm.jumpPhase === 'jump_apex' ||
      fsm.jumpPhase === 'falling'
        ? fsm.jumpPhase
        : 'falling';
  } else if (input.isProne) {
    fsm.state = isMoving ? 'prone_move' : 'prone_idle';
  } else if (input.isCrouching) {
    fsm.state = isMoving ? 'crouch_move' : 'crouch_idle';
  } else if (fsm.jumpPhase === 'landing') {
    fsm.state = 'landing';
  } else if (fsm.jumpPhase === 'recovery' && !isMoving) {
    fsm.state = 'recovery';
  } else if (!isMoving) {
    fsm.state = 'idle';
  } else if (effectiveSprint && speed > 5.3) {
    fsm.state = 'sprint';
  } else if (targetBackpedal > 0.48) {
    fsm.state = 'walk_back';
  } else if (Math.abs(targetStrafeNorm) > 0.62 && Math.abs(targetFwdNorm) < 0.5) {
    fsm.state = targetStrafeNorm < 0 ? 'walk_left' : 'walk_right';
  } else if (!input.isAds && speed >= 3.6 && targetFwdNorm > 0.35) {
    // 4.95 m/s default non-ADS run-walk maps cleanly to tactical jog
    fsm.state = 'jog';
  } else {
    fsm.state = 'walk_fwd';
  }

  // Target clip blend weights (Idle / Walk / Run) + cadence-matched timeScales
  let targetIdleW = 1;
  let targetWalkW = 0;
  let targetRunW = 0;
  let targetWalkScale = 1;
  let targetRunScale = 1;

  if (input.isVaulting || input.isSliding || !input.grounded) {
    targetIdleW = 0.85;
    targetWalkW = 0.15;
    targetRunW = 0;
    targetWalkScale = 0.25;
    targetRunScale = 0.5;
  } else if (input.isProne) {
    targetIdleW = 1;
    targetWalkW = 0;
    targetRunW = 0;
  } else if (!isMoving) {
    targetIdleW = 1;
    targetWalkW = 0;
    targetRunW = 0;
    targetWalkScale = 0;
    targetRunScale = 0;
  } else if (input.isCrouching) {
    targetIdleW = 0.08;
    targetWalkW = 0.92;
    targetRunW = 0;
    const sign = targetBackpedal > 0.35 ? -0.9 : 1;
    targetWalkScale = clamp(speed / 1.95, 0.55, 1.55) * sign;
  } else if (effectiveSprint) {
    const sprintRamp = clamp((speed - 4.4) / 2.2, 0.35, 1);
    targetIdleW = 0;
    targetWalkW = 1 - sprintRamp;
    targetRunW = sprintRamp;
    targetWalkScale = clamp(speed / 2.4, 1.0, 1.8);
    // Tuned Run timeScale: avoids cartoonish fast feet while maintaining strong visual delta over jog
    targetRunScale = clamp(speed / 3.45, 1.5, 2.2);
  } else if (targetBackpedal > 0.45) {
    targetIdleW = 0.05;
    targetWalkW = 0.78;
    targetRunW = 0.17;
    targetWalkScale = -clamp(speed / 2.25, 0.65, 1.65);
    targetRunScale = -clamp(speed / 3.3, 0.7, 1.35);
  } else if (Math.abs(targetStrafeNorm) > 0.62 && Math.abs(targetFwdNorm) < 0.45) {
    targetIdleW = 0.04;
    targetWalkW = 0.62;
    targetRunW = 0.34;
    targetWalkScale = clamp(speed / 2.45, 0.75, 1.75);
    targetRunScale = clamp(speed / 3.25, 0.95, 1.45);
  } else {
    // Standing forward/diagonal movement: smooth Walk -> Combat Jog crossfade
    const jogRamp = input.isAds
      ? clamp((speed - 2.6) / 2.4, 0, 0.35)
      : clamp((speed - 2.15) / 2.35, 0, 0.92);
    const moveBlend = clamp((speed - 0.12) / 0.85, 0.25, 1);
    targetIdleW = 1 - moveBlend;
    targetWalkW = moveBlend * (1 - jogRamp);
    targetRunW = moveBlend * jogRamp;
    targetWalkScale = clamp(speed / SOLDIER_CLIP_METRICS.walkNaturalSpeedMps, 0.45, 1.65);
    targetRunScale = clamp(speed / 3.05, 0.9, 1.68);
  }

  const weightRate = !isMoving || input.isSliding || input.isVaulting ? 16 : 11;
  fsm.idleWeight = damp(fsm.idleWeight, targetIdleW, weightRate, safeDt);
  fsm.walkWeight = damp(fsm.walkWeight, targetWalkW, weightRate, safeDt);
  fsm.runWeight = damp(fsm.runWeight, targetRunW, weightRate, safeDt);
  fsm.walkTimeScale = damp(fsm.walkTimeScale, targetWalkScale, !isMoving ? 22 : 14, safeDt);
  fsm.runTimeScale = damp(fsm.runTimeScale, targetRunScale, !isMoving ? 22 : 14, safeDt);

  // Advance synchronized stride phase strictly from actual displacement (freezes cleanly on idle/air)
  if (input.grounded && isMoving && !input.isSliding && !input.isVaulting) {
    const sign = targetBackpedal > 0.35 ? -0.9 : 1;
    const rate = input.isProne ? 3.1 : input.isCrouching ? 2.45 : effectiveSprint ? 2.05 : 2.15;
    fsm.stridePhase += speed * safeDt * rate * sign;
  }

  // Cohesive torso pitch & hip twist offsets
  let targetTorsoPitch = 0;
  if (input.isVaulting) {
    const vp = clamp(input.vaultProgress ?? 0.5, 0, 1);
    targetTorsoPitch = Math.sin(vp * Math.PI) * 0.36;
  } else if (input.isSliding) {
    targetTorsoPitch = -0.52;
  } else if (!input.grounded) {
    targetTorsoPitch = fsm.jumpPhase === 'falling' ? 0.14 : -0.06;
  } else if (input.isProne) {
    targetTorsoPitch = 0;
  } else {
    const sprintLean = fsm.sprintBlend * 0.16;
    const jogLean = (1 - fsm.sprintBlend) * fsm.runWeight * 0.05;
    const crouchLean = -fsm.crouchBlend * 0.06;
    const backLean = -fsm.backpedalFactor * 0.06 * clamp(speed / 4.2, 0, 1);
    targetTorsoPitch = sprintLean + jogLean + crouchLean + backLean;
  }
  fsm.torsoPitchOffsetRad = damp(fsm.torsoPitchOffsetRad, targetTorsoPitch, 12, safeDt);

  const moveNorm = clamp(speed / 4.2, 0, 1);
  const targetHipsYaw =
    -fsm.strafeNorm * 0.3 * moveNorm * (1 - fsm.proneBlend * 0.85) * (1 - fsm.slideBlend);
  fsm.hipsYawOffsetRad = damp(fsm.hipsYawOffsetRad, targetHipsYaw, 12, safeDt);

  return fsm;
}

/**
 * Computes pelvis height adjustments & foot world-Y IK targets for crouch, jump/land,
 * slide, vault, and stairs/ramps/uneven ground without ever sinking feet below floor level.
 */
export function computeFootPlacementPose(input: FootPlacementInput): FootPlacementPose {
  const maxTerrainLift = 0.34;
  const rawLeftDelta = clamp(input.leftGroundY - input.playerY, -maxTerrainLift, maxTerrainLift);
  const rawRightDelta = clamp(input.rightGroundY - input.playerY, -maxTerrainLift, maxTerrainLift);

  // If one foot is stepping down while grounded, drop hips halfway so trailing foot doesn't float
  const minFootDelta = Math.min(rawLeftDelta, rawRightDelta);
  const unevenPelvisDrop =
    input.jumpPhase === 'none' && minFootDelta < -0.015 ? -minFootDelta * 0.45 : 0;

  const jumpTuckRamp = clamp(input.airTime / 0.14, 0, 1);
  let jumpHipDrop = 0;
  let jumpLeftLift = 0;
  let jumpRightLift = 0;
  let jumpLeftKneeFwd = 0;
  let jumpRightKneeFwd = 0;
  let jumpLeftFootFwd = 0;
  let jumpRightFootFwd = 0;

  if (input.jumpPhase === 'jump_start') {
    jumpHipDrop = 0.03 * (1 - jumpTuckRamp);
  } else if (input.jumpPhase === 'jump_ascent') {
    jumpLeftLift = 0.32 * jumpTuckRamp;
    jumpRightLift = 0.14 * jumpTuckRamp;
    jumpLeftKneeFwd = 0.24 * jumpTuckRamp;
    jumpRightKneeFwd = 0.06 * jumpTuckRamp;
    jumpLeftFootFwd = 0.12 * jumpTuckRamp;
    jumpRightFootFwd = -0.1 * jumpTuckRamp;
  } else if (input.jumpPhase === 'jump_apex') {
    jumpLeftLift = 0.26 * jumpTuckRamp;
    jumpRightLift = 0.18 * jumpTuckRamp;
    jumpLeftKneeFwd = 0.22 * jumpTuckRamp;
    jumpRightKneeFwd = 0.14 * jumpTuckRamp;
    jumpLeftFootFwd = 0.1 * jumpTuckRamp;
    jumpRightFootFwd = -0.04 * jumpTuckRamp;
  } else if (input.jumpPhase === 'falling') {
    const fallFactor = clamp(input.airTime / 0.65, 0, 1);
    jumpLeftLift = (0.14 - fallFactor * 0.06) * jumpTuckRamp;
    jumpRightLift = (0.08 - fallFactor * 0.04) * jumpTuckRamp;
    jumpLeftKneeFwd = 0.16 * jumpTuckRamp;
    jumpRightKneeFwd = 0.12 * jumpTuckRamp;
    jumpLeftFootFwd = 0.06 * jumpTuckRamp;
    jumpRightFootFwd = -0.04 * jumpTuckRamp;
  }

  const crouchDrop = input.crouchBlend * SOLDIER_CLIP_METRICS.crouchHipDropM;
  const landDrop = input.landSquash * 0.13;

  // Slide lowers hips down toward ground with lead leg kicked forward & trail leg tucked under
  const slideDrop = input.slideBlend * 0.44;
  const slideLeftLift = input.slideBlend * 0.18;
  const slideRightLift = input.slideBlend * 0.04;
  const slideLeftFootFwd = input.slideBlend * 0.56;
  const slideRightFootFwd = -input.slideBlend * 0.36;

  // Vault hurdle lift peaking mid-vault
  const vaultBell = input.vaultBlend * Math.sin(clamp(input.vaultProgress, 0, 1) * Math.PI);
  const vaultLeftLift = vaultBell * 0.42;
  const vaultRightLift = vaultBell * 0.26;

  const hipDropM = Math.max(
    crouchDrop + landDrop + jumpHipDrop + unevenPelvisDrop,
    slideDrop,
  );

  // Leg IK weight: full during crouch/slide/airborne/vault/landing, high on uneven ground/stairs
  const stanceNeedsIk = Math.max(
    input.crouchBlend,
    input.slideBlend,
    input.vaultBlend,
    input.landSquash,
    input.jumpPhase === 'jump_start' ||
      input.jumpPhase === 'jump_ascent' ||
      input.jumpPhase === 'jump_apex' ||
      input.jumpPhase === 'falling' ||
      input.jumpPhase === 'landing'
      ? 1
      : 0,
  );
  const footDeltaDiff = Math.abs(rawLeftDelta - rawRightDelta);
  const terrainNeedsIk =
    footDeltaDiff > 0.02
      ? 0.94
      : Math.abs(rawLeftDelta) > 0.015 || Math.abs(rawRightDelta) > 0.015
        ? 0.88
        : 0;
  const idleGroundLockIk = input.speed <= SOLDIER_CLIP_METRICS.idleStopThresholdMps ? 0.9 : 0.28;
  const legIkWeight = clamp(
    Math.max(stanceNeedsIk, terrainNeedsIk, idleGroundLockIk) * (1 - input.proneBlend),
    0,
    1,
  );

  const isAirOrVaultOrSlide =
    input.slideBlend > 0.25 ||
    input.vaultBlend > 0.25 ||
    input.jumpPhase === 'jump_start' ||
    input.jumpPhase === 'jump_ascent' ||
    input.jumpPhase === 'jump_apex' ||
    input.jumpPhase === 'falling';

  return {
    hipDropM,
    leftFootOffsetY: isAirOrVaultOrSlide
      ? Math.max(jumpLeftLift, slideLeftLift, vaultLeftLift)
      : rawLeftDelta,
    rightFootOffsetY: isAirOrVaultOrSlide
      ? Math.max(jumpRightLift, slideRightLift, vaultRightLift)
      : rawRightDelta,
    leftKneeForwardM: jumpLeftKneeFwd + input.crouchBlend * 0.28,
    rightKneeForwardM: jumpRightKneeFwd + input.crouchBlend * 0.28,
    leftFootForwardM: jumpLeftFootFwd + slideLeftFootFwd + vaultBell * 0.22,
    rightFootForwardM: jumpRightFootFwd + slideRightFootFwd - vaultBell * 0.14,
    legIkWeight,
    preserveSwingLift: !isAirOrVaultOrSlide && input.speed > SOLDIER_CLIP_METRICS.idleStopThresholdMps,
  };
}
