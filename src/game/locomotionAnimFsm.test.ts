import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SOLDIER_CLIP_METRICS,
  computeFootPlacementPose,
  createInitialLocomotionFsmState,
  stepLocomotionFsm,
} from './locomotionAnimFsm';
import {
  computeViewmodelStanceAirOffset,
  stepTpsCameraDistance,
} from './viewmodelMath';
import { sampleFootGroundY } from './physics';
import type { ColliderBox } from './types';

function stepMany(
  fsm: ReturnType<typeof createInitialLocomotionFsmState>,
  input: Parameters<typeof stepLocomotionFsm>[1],
  ticks = 20,
  dt = 1 / 60,
) {
  for (let i = 0; i < ticks; i++) {
    stepLocomotionFsm(fsm, input, dt);
  }
  return fsm;
}

test('Phase 2B Locomotion FSM: idle -> walk -> jog (4.95 m/s) -> sprint (7.45 m/s) -> crisp stop', () => {
  const fsm = createInitialLocomotionFsmState();

  // Idle
  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  });
  assert.equal(fsm.state, 'idle');
  assert.ok(fsm.idleWeight > 0.95);
  assert.ok(fsm.walkWeight < 0.05);
  assert.ok(fsm.runWeight < 0.05);
  const phaseAtIdle = fsm.stridePhase;

  // Slow ADS walk (2.0 m/s) -> walk_fwd
  stepMany(fsm, {
    actualHorizSpeed: 2.0,
    velX: 0,
    velY: 0,
    velZ: -2.0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: true,
    isSliding: false,
    isVaulting: false,
  }, 30);
  assert.equal(fsm.state, 'walk_fwd');
  assert.ok(fsm.walkWeight > 0.8);
  assert.ok(fsm.walkTimeScale > 0.9 && fsm.walkTimeScale < 1.45);
  assert.ok(fsm.stridePhase > phaseAtIdle);

  // Standard 4.95 m/s movement -> combat jog (uses Run clip smoothly without moonwalking Walk)
  stepMany(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: 0,
    velZ: -4.95,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 30);
  assert.equal(fsm.state, 'jog');
  assert.ok(fsm.runWeight > 0.75, `expected runWeight > 0.75 at 4.95 m/s jog, got ${fsm.runWeight}`);
  assert.ok(fsm.runTimeScale > 1.3 && fsm.runTimeScale <= 1.75);

  // Sprint 7.45 m/s -> sprint state with higher cadence & forward torso lean
  stepMany(fsm, {
    actualHorizSpeed: 7.45,
    velX: 0,
    velY: 0,
    velZ: -7.45,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: true,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 30);
  assert.equal(fsm.state, 'sprint');
  assert.ok(fsm.runWeight > 0.92);
  assert.ok(fsm.runTimeScale > 1.85);
  assert.ok(fsm.torsoPitchOffsetRad > 0.13);

  // Stop -> returns cleanly to idle and stops stridePhase advancement
  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 40);
  assert.equal(fsm.state, 'idle');
  assert.ok(fsm.idleWeight > 0.95);
  assert.ok(fsm.runWeight < 0.05);
  const stoppedPhase = fsm.stridePhase;
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 0.04,
    velX: 0,
    velY: 0,
    velZ: -0.04,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 1 / 60);
  assert.equal(fsm.stridePhase, stoppedPhase);
});

test('Phase 2B Locomotion FSM: directional backpedal, left/right strafe, crouch, prone, slide, vault', () => {
  const fsm = createInitialLocomotionFsmState();

  // Backpedal
  stepMany(fsm, {
    actualHorizSpeed: 3.96,
    velX: 0,
    velY: 0,
    velZ: 3.96,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 24);
  assert.equal(fsm.state, 'walk_back');
  assert.ok(fsm.walkTimeScale < 0, 'backpedal should reverse walk clip playback');
  assert.ok(fsm.backpedalFactor > 0.8);

  // Left strafe
  stepMany(fsm, {
    actualHorizSpeed: 4.55,
    velX: -4.55,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 24);
  assert.equal(fsm.state, 'walk_left');
  assert.ok(fsm.hipsYawOffsetRad > 0.15);

  // Right strafe
  stepMany(fsm, {
    actualHorizSpeed: 4.55,
    velX: 4.55,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 24);
  assert.equal(fsm.state, 'walk_right');
  assert.ok(fsm.hipsYawOffsetRad < -0.15);

  // Crouch idle & crouch move
  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: true,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 30);
  assert.equal(fsm.state, 'crouch_idle');
  assert.ok(fsm.crouchBlend > 0.9);

  stepMany(fsm, {
    actualHorizSpeed: 2.97,
    velX: 0,
    velY: 0,
    velZ: -2.97,
    yaw: 0,
    grounded: true,
    isCrouching: true,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 15);
  assert.equal(fsm.state, 'crouch_move');

  // Prone idle & prone move
  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: true,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 30);
  assert.equal(fsm.state, 'prone_idle');
  assert.ok(fsm.proneBlend > 0.9);

  stepMany(fsm, {
    actualHorizSpeed: 1.78,
    velX: 0,
    velY: 0,
    velZ: -1.78,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: true,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 10);
  assert.equal(fsm.state, 'prone_move');

  // Slide & Vault
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 8.4,
    velX: 0,
    velY: 0,
    velZ: -8.4,
    yaw: 0,
    grounded: true,
    isCrouching: true,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: true,
    isVaulting: false,
  }, 1 / 60);
  assert.equal(fsm.state, 'slide');

  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 4.5,
    velX: 0,
    velY: 0,
    velZ: -4.5,
    yaw: 0,
    grounded: false,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: true,
    vaultProgress: 0.5,
  }, 1 / 60);
  assert.equal(fsm.state, 'vault');
});

test('Phase 2B Locomotion FSM: 6-phase jump & landing transitions cleanly without locking movement', () => {
  const fsm = createInitialLocomotionFsmState();

  // Takeoff
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: 6.45,
    velZ: -4.95,
    yaw: 0,
    grounded: false,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 1 / 60);
  assert.equal(fsm.jumpPhase, 'jump_start');
  assert.equal(fsm.state, 'jump_start');

  // Upward ascent after start window
  stepMany(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: 3.1,
    velZ: -4.95,
    yaw: 0,
    grounded: false,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 8);
  assert.equal(fsm.jumpPhase, 'jump_ascent');

  // Apex
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: 0.3,
    velZ: -4.95,
    yaw: 0,
    grounded: false,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 1 / 60);
  assert.equal(fsm.jumpPhase, 'jump_apex');

  // Falling
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: -5.4,
    velZ: -4.95,
    yaw: 0,
    grounded: false,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 1 / 60);
  assert.equal(fsm.jumpPhase, 'falling');

  // Ground contact -> landing with non-zero landSquash, then recovery -> none
  stepLocomotionFsm(fsm, {
    actualHorizSpeed: 4.95,
    velX: 0,
    velY: 0,
    velZ: -4.95,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
    landingImpactSpeed: 6.4,
  }, 1 / 60);
  assert.equal(fsm.jumpPhase, 'landing');
  assert.equal(fsm.state, 'landing');
  assert.ok(fsm.landSquash > 0.5);

  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 12);
  assert.equal(fsm.jumpPhase, 'recovery');
  assert.equal(fsm.state, 'recovery');

  stepMany(fsm, {
    actualHorizSpeed: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    yaw: 0,
    grounded: true,
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    isSliding: false,
    isVaulting: false,
  }, 12);
  assert.equal(fsm.jumpPhase, 'none');
  assert.equal(fsm.state, 'idle');
});

test('Phase 2B Foot Placement: crouch drops hips without sinking feet, stairs elevate leading foot cleanly', () => {
  // Crouch on flat ground: hips drop by ~0.33m, feet stay at ground level (offsetY = 0), high IK weight
  const crouchPose = computeFootPlacementPose({
    playerY: 0,
    leftGroundY: 0,
    rightGroundY: 0,
    crouchBlend: 1,
    proneBlend: 0,
    slideBlend: 0,
    vaultBlend: 0,
    vaultProgress: 0,
    jumpPhase: 'none',
    jumpPhaseTimer: 0,
    landSquash: 0,
    airTime: 0,
    speed: 0,
    stridePhase: 0,
  });
  assert.ok(Math.abs(crouchPose.hipDropM - SOLDIER_CLIP_METRICS.crouchHipDropM) < 0.01);
  assert.equal(crouchPose.leftFootOffsetY, 0);
  assert.equal(crouchPose.rightFootOffsetY, 0);
  assert.ok(crouchPose.legIkWeight >= 0.95);

  // Standing on stairs: left foot on +0.22m step, right foot on 0m step
  const stairPose = computeFootPlacementPose({
    playerY: 0,
    leftGroundY: 0.22,
    rightGroundY: 0,
    crouchBlend: 0,
    proneBlend: 0,
    slideBlend: 0,
    vaultBlend: 0,
    vaultProgress: 0,
    jumpPhase: 'none',
    jumpPhaseTimer: 0,
    landSquash: 0,
    airTime: 0,
    speed: 3.5,
    stridePhase: 1.2,
  });
  assert.ok(Math.abs(stairPose.leftFootOffsetY - 0.22) < 0.001);
  assert.equal(stairPose.rightFootOffsetY, 0);
  assert.ok(stairPose.legIkWeight >= 0.85);
});

test('Phase 2B Viewmodel Stance & Air Inertia: sprint low-ready, crouch brace, ADS attenuation, and jump lag', () => {
  const sprintPose = computeViewmodelStanceAirOffset({
    sprintBlend: 1,
    crouchBlend: 0,
    proneBlend: 0,
    adsBlend: 0,
    isGrounded: true,
    velY: 0,
    landDip: 0,
  });
  assert.ok(sprintPose.posY < -0.02);
  assert.ok(sprintPose.rotY > 0.3);
  assert.ok(sprintPose.rotZ < -0.15);

  // ADS strongly attenuates stance/air displacement to preserve clean reticle alignment
  const adsSprintPose = computeViewmodelStanceAirOffset({
    sprintBlend: 1,
    crouchBlend: 1,
    proneBlend: 0,
    adsBlend: 1,
    isGrounded: false,
    velY: 5,
    landDip: 0,
  });
  assert.ok(Math.abs(adsSprintPose.rotY) < 0.1);
  assert.ok(Math.abs(adsSprintPose.posY) < Math.abs(sprintPose.posY) * 0.35);

  // Jumping upward lags weapon slightly downward; landing dips cleanly
  const ascentPose = computeViewmodelStanceAirOffset({
    sprintBlend: 0,
    crouchBlend: 0,
    proneBlend: 0,
    adsBlend: 0,
    isGrounded: false,
    velY: 6.4,
    landDip: 0,
  });
  const fallPose = computeViewmodelStanceAirOffset({
    sprintBlend: 0,
    crouchBlend: 0,
    proneBlend: 0,
    adsBlend: 0,
    isGrounded: false,
    velY: -6.4,
    landDip: 0,
  });
  assert.ok(ascentPose.posY < 0 && fallPose.posY > 0);
});

test('Phase 2B TPS Camera Collision: fast pull-in clamps in front of walls and smooths outward release', () => {
  // Approaching a wall 1.2m behind shoulder pulls camera rapidly inside obstacle margin
  const pulled = stepTpsCameraDistance(2.42, 2.42, 1.2, 1 / 30, false);
  assert.ok(pulled <= 1.2 - 0.16);
  assert.ok(pulled < 1.8);

  // Immediate snap on spawn/teleport lands directly at target clearance
  const snapped = stepTpsCameraDistance(2.42, 2.42, 1.1, 1 / 60, true);
  assert.ok(Math.abs(snapped - (1.1 - 0.24)) < 0.001);

  // Clearing obstruction recovers outward more gently than pull-in
  const released = stepTpsCameraDistance(0.95, 2.42, null, 1 / 60, false);
  assert.ok(released > 0.95 && released < 1.5);
});

test('Phase 2B Foot Ground Sampler: detects stair steps while ignoring overhead roofs', () => {
  const colliders: ColliderBox[] = [
    {
      id: 'step_1',
      minX: -1,
      minY: 0,
      minZ: -1,
      maxX: 1,
      maxY: 0.22,
      maxZ: 1,
      blocksMovement: true,
      blocksBullets: true,
      material: 'concrete',
    },
    {
      id: 'roof_overhang',
      minX: -2,
      minY: 2.4,
      minZ: -2,
      maxX: 2,
      maxY: 2.8,
      maxZ: 2,
      blocksMovement: true,
      blocksBullets: true,
      material: 'concrete',
    },
  ];

  // Foot over stair riser (+0.22m) snaps to 0.22 and ignores 2.8m overhang
  const stepY = sampleFootGroundY(0, 0.1, 0, colliders, 0);
  assert.ok(Math.abs(stepY - 0.22) < 0.001, `expected 0.22, got ${stepY}`);

  // Foot off the stair edge returns base ground 0
  const floorY = sampleFootGroundY(1.5, 0.1, 0, colliders, 0);
  assert.equal(floorY, 0);
});
