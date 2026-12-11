/**
 * Centralized Phase 2A Movement & Physics Foundation configuration.
 * All speeds are m/s, accelerations are 1/s exponential response or m/s^2,
 * angles are degrees, distances are meters, and physics steps run at fixed 60 Hz.
 */
export const MOVEMENT_CONFIG = {
  // Fixed-timestep simulation parameters
  fixedTimestepSec: 1 / 60,
  maxFrameDtSec: 0.1,
  maxSubstepsPerFrame: 6,

  // Ground locomotion speeds (m/s)
  walkSpeedMps: 4.95,
  sprintSpeedMps: 7.45,
  adsWalkSpeedFactor: 0.68,
  crouchSpeedFactor: 0.6,
  proneSpeedFactor: 0.36,

  // Directional speed modifiers
  forwardSpeedFactor: 1.0,
  strafeSpeedFactor: 0.92,
  backwardSpeedFactor: 0.8,

  // Acceleration, braking & counter-strafe responsiveness (exponential response 1/s)
  groundAccelRate: 18.5,
  groundBrakeRate: 22.0,
  groundReversalRate: 28.0,
  airAccelRate: 4.6,
  airDragRate: 1.15,
  airControlFactor: 0.38,
  idleVelocitySnapMps: 0.055,

  // Sprint velocity transitions are governed directly by groundAccelRate / groundBrakeRate above.
  // Tactical sprint-slide tuning (single source of truth shared by TacticalShooterEngine & PlayerController)
  slideInitSpeedMps: 9.5,
  slideDurationSec: 0.56,
  slideCooldownSec: 0.48,
  slideMinSpeedMps: 3.0,
  slideJumpBoostMps: 7.65,
  slideStaminaCost: 14,

  // Jumping & gravity (landing VFX/SFX thresholds live in PlayerController without fall-HP damage)
  jumpVelocityMps: 6.45,
  gravityMps2: 19.6,
  maxFallSpeedMps: 32.0,
  coyoteTimeSec: 0.11,
  jumpBufferSec: 0.12,

  // Player capsule dimensions (meters)
  capsuleRadius: 0.42,
  standingHeight: 1.82,
  crouchHeight: 1.12,
  proneHeight: 0.62,

  // Swept collision & step / slope limits
  sweptMaxStepDistM: 0.075,
  maxSweptSubsteps: 10,
  depentrationPasses: 3,
  stepUpMaxHeightM: 0.44,
  stepDownSnapDistM: 0.44,
  stepFootProbeFraction: 0.72,
  maxWalkableSlopeDeg: 45.0,
  steepSlopeSlideAccelMps2: 13.5,
  headroomCheckMarginM: 0.04,
  ceilingClearenceEpsilonM: 0.02,

  // Eye height & camera smoothing
  eyeHeightStandingM: 1.66,
  eyeHeightCrouchM: 1.04,
  eyeHeightProneM: 0.42,
  eyeLerpRate: 12.5,
  stairCamSmoothRate: 14.0,
  stairCamMaxOffsetM: 0.45,
} as const;

export type MovementConfig = typeof MOVEMENT_CONFIG;
