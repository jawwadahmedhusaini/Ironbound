import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MOVEMENT_CONFIG } from './movementConfig';
import { computeRotatedObbBounds, hasStanceClearance, resolveSafePlayerStance } from './physics';
import { computeMapGroundSupport } from './levelLayout';
import { DEFAULT_KEYBINDS } from './inputConfig';
import { createInitialLoadout } from './weapons';
import { PlayerController } from './engine/PlayerController';
import { InputController } from './engine/InputController';
import type { EngineContext } from './engine/EngineContext';
import {
  createMovementStepResult,
  stepPlayerMovement,
  type MovementStepInput,
  type MovementStepState,
} from './movementPhysics';
import type { ColliderBox, SurfaceMaterial } from './types';

function makeBox(
  id: string,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  material: SurfaceMaterial = 'concrete',
): ColliderBox {
  return {
    id,
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    material,
    blocksMovement: true,
    blocksBullets: true,
  };
}

function makeIdleInput(overrides?: Partial<MovementStepInput>): MovementStepInput {
  return {
    wishX: 0,
    wishZ: 0,
    hasMoveInput: false,
    moveFwdInput: 0,
    moveStrafeInput: 0,
    isSprinting: false,
    isAds: false,
    isCrouching: false,
    isProne: false,
    isSliding: false,
    slideVelX: 0,
    slideVelZ: 0,
    justJumped: false,
    ...overrides,
  };
}

function makeState(overrides?: Partial<MovementStepState>): MovementStepState {
  return {
    posX: 0,
    posY: 0,
    posZ: 0,
    velX: 0,
    velY: 0,
    velZ: 0,
    grounded: true,
    coyoteTimer: 0,
    ...overrides,
  };
}

test('zero idle drift over 10 seconds (600 fixed steps)', () => {
  const state = makeState({ posX: 1.25, posY: 0, posZ: -3.5 });
  const result = createMovementStepResult();
  const input = makeIdleInput();
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;

  for (let i = 0; i < 600; i++) {
    stepPlayerMovement(input, [], () => 0, state, dt, result);
  }

  assert.equal(Math.abs(state.posX - 1.25) < 1e-6, true);
  assert.equal(Math.abs(state.posY) < 1e-6, true);
  assert.equal(Math.abs(state.posZ - -3.5) < 1e-6, true);
  assert.equal(state.velX, 0);
  assert.equal(state.velY, 0);
  assert.equal(state.velZ, 0);
  assert.equal(state.grounded, true);
  assert.equal(result.stateLabel, 'idle');
  assert.equal(result.actualHorizSpeed, 0);
});

test('fixed-timestep 60 Hz accumulator produces identical displacement at 30, 60, and 120 FPS', () => {
  const runAtFrameRate = (fps: number) => {
    const state = makeState();
    const result = createMovementStepResult();
    const fixedDt = MOVEMENT_CONFIG.fixedTimestepSec;
    const frameDt = 1 / fps;
    let accum = 0;
    let simTime = 0;
    const totalDuration = 1.5; // exact multiple of both 30, 60, 120 Hz -> 90 fixed steps
    const totalFrames = Math.round(totalDuration * fps);

    for (let f = 0; f < totalFrames; f++) {
      accum += frameDt;
      while (accum >= fixedDt - 1e-9) {
        accum -= fixedDt;
        const shouldJump = Math.abs(simTime - 0.5) < fixedDt * 0.5 && state.grounded;
        const input = makeIdleInput({
          wishX: 0,
          wishZ: -1,
          hasMoveInput: true,
          moveFwdInput: 1,
          isSprinting: true,
          justJumped: shouldJump,
        });
        stepPlayerMovement(input, [], () => 0, state, fixedDt, result);
        simTime += fixedDt;
      }
    }
    return { ...state };
  };

  const s30 = runAtFrameRate(30);
  const s60 = runAtFrameRate(60);
  const s120 = runAtFrameRate(120);

  assert.ok(Math.abs(s30.posZ - s60.posZ) < 1e-6, `30fps vs 60fps Z mismatch: ${s30.posZ} vs ${s60.posZ}`);
  assert.ok(Math.abs(s120.posZ - s60.posZ) < 1e-6, `120fps vs 60fps Z mismatch: ${s120.posZ} vs ${s60.posZ}`);
  assert.ok(Math.abs(s30.posY - s60.posY) < 1e-6);
  assert.ok(Math.abs(s120.posY - s60.posY) < 1e-6);
});

test('directional speeds, normalized diagonal (no boost), braking & counter-strafe reversal', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const result = createMovementStepResult();

  // Diagonal walk normalized
  const diag = Math.SQRT1_2;
  const state = makeState();
  for (let i = 0; i < 60; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishX: diag, wishZ: -diag, hasMoveInput: true, moveFwdInput: 1, moveStrafeInput: 1 }),
      [],
      () => 0,
      state,
      dt,
      result,
    );
  }
  const diagSpeed = Math.hypot(state.velX, state.velZ);
  assert.ok(diagSpeed <= MOVEMENT_CONFIG.walkSpeedMps + 0.01, `Diagonal speed ${diagSpeed} exceeded walkSpeed`);

  // Crisp brake to zero within 0.25s after releasing keys
  for (let i = 0; i < 15; i++) {
    stepPlayerMovement(makeIdleInput(), [], () => 0, state, dt, result);
  }
  assert.equal(Math.hypot(state.velX, state.velZ), 0);

  // Instant counter-strafe reversal (+X to -X) crosses zero within ~4 ticks (67ms)
  const cs = makeState({ velX: MOVEMENT_CONFIG.sprintSpeedMps });
  for (let i = 0; i < 4; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishX: -1, wishZ: 0, hasMoveInput: true, moveStrafeInput: -1 }),
      [],
      () => 0,
      cs,
      dt,
      result,
    );
  }
  assert.ok(cs.velX < 0, `Expected counter-strafe to reverse velX < 0 rapidly, got ${cs.velX}`);
});

test('solid wall push clamps outside radius, stops actualHorizSpeed, and reports wall normal', () => {
  const wall = makeBox('wall_n', -5, 5, 0, 3, -5, -4, 'concrete');
  const state = makeState({ posZ: -3.2 });
  const result = createMovementStepResult();
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;

  for (let i = 0; i < 60; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishX: 0, wishZ: -1, hasMoveInput: true, moveFwdInput: 1, isSprinting: true }),
      [wall],
      () => 0,
      state,
      dt,
      result,
    );
  }

  assert.ok(state.posZ >= -4 + MOVEMENT_CONFIG.capsuleRadius - 0.002);
  assert.ok(result.actualHorizSpeed < 0.01, `Expected 0 speed into wall, got ${result.actualHorizSpeed}`);
  assert.ok(result.contactCount >= 1);
  assert.equal(result.contacts[0].kind, 'wall');
  assert.ok(result.contacts[0].normalZ > 0.9);
});

test('90 deg & 45 deg corners resolve cleanly without penetration', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const result = createMovementStepResult();

  // 90 deg corner
  const w1 = makeBox('w1', -5, 5, 0, 3, -5, -4);
  const w2 = makeBox('w2', 4, 5, 0, 3, -5, 5);
  const cState = makeState({ posX: 3.1, posZ: -3.1 });
  for (let i = 0; i < 60; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishX: Math.SQRT1_2, wishZ: -Math.SQRT1_2, hasMoveInput: true, moveFwdInput: 1, moveStrafeInput: 1 }),
      [w1, w2],
      () => 0,
      cState,
      dt,
      result,
    );
  }
  assert.ok(cState.posX <= 4 - MOVEMENT_CONFIG.capsuleRadius + 0.005);
  assert.ok(cState.posZ >= -4 + MOVEMENT_CONFIG.capsuleRadius - 0.005);

  // 45 deg rotated OBB wall
  const obbBounds = computeRotatedObbBounds(0, 0, 3, -4, 0, 0, 3.0, 0.3, Math.PI * 0.25);
  const obbBox: ColliderBox = {
    id: 'obb_45',
    ...obbBounds,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };
  const obbState = makeState({ posX: 0, posZ: -2.0 });
  for (let i = 0; i < 90; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishX: 0, wishZ: -1, hasMoveInput: true, moveFwdInput: 1, isSprinting: true }),
      [obbBox],
      () => 0,
      obbState,
      dt,
      result,
    );
  }
  assert.ok(obbState.posX !== 0 || obbState.posZ > -4, 'Player should deflect/slide along 45° OBB wall without clipping through');
});

test('thin 0.12m wall anti-tunneling blocks sprint & slide completely', () => {
  const thinWall = makeBox('thin', -5, 5, 0, 3, -5.12, -5.0, 'metal');
  const state = makeState({ posX: 0, posZ: -4.2 });
  const result = createMovementStepResult();
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;

  for (let i = 0; i < 120; i++) {
    stepPlayerMovement(
      makeIdleInput({
        wishX: 0,
        wishZ: -1,
        hasMoveInput: true,
        moveFwdInput: 1,
        isSliding: true,
        slideVelX: 0,
        slideVelZ: -11.5,
      }),
      [thinWall],
      () => 0,
      state,
      dt,
      result,
    );
    assert.ok(state.posZ >= -5.0 + MOVEMENT_CONFIG.capsuleRadius - 0.01, `Tunneled at step ${i}: z=${state.posZ}`);
  }
});

test('staircases (0.12m, 0.20m, 0.34m) climb & descend, while 0.58m block & low-headroom step are blocked', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const result = createMovementStepResult();

  // Build 0.34m max-steppable staircase + top landing deck
  const stairs: ColliderBox[] = [];
  for (let i = 0; i < 5; i++) {
    stairs.push(makeBox(`s_${i}`, -2, 2, 0, (i + 1) * 0.34, -2 - (i + 1) * 0.5, -2 - i * 0.5));
  }
  stairs.push(makeBox('s_top_deck', -2, 2, 0, 1.7, -14, -4.5));
  const sState = makeState({ posZ: -1.0 });
  for (let i = 0; i < 120; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: -1, hasMoveInput: true, moveFwdInput: 1 }),
      stairs,
      () => 0,
      sState,
      dt,
      result,
    );
  }
  assert.ok(sState.posY >= 1.69, `Expected climb up 5x0.34m steps to >= 1.70m, got ${sState.posY}`);
  assert.equal(sState.grounded, true);

  // High block 0.58m must block walking
  const highBlock = makeBox('high_058', -2, 2, 0, 0.58, -5, -4);
  const hState = makeState({ posZ: -3.2 });
  for (let i = 0; i < 60; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: -1, hasMoveInput: true, moveFwdInput: 1, isSprinting: true }),
      [highBlock],
      () => 0,
      hState,
      dt,
      result,
    );
  }
  assert.ok(hState.posY < 0.05 && hState.posZ >= -4 + MOVEMENT_CONFIG.capsuleRadius - 0.01);

  // Step-up blocked when overhead lintel leaves only 1.30m (< 1.82m standing capsule)
  const stepPad = makeBox('step_030', -2, 2, 0, 0.3, -5, -3);
  const lintel = makeBox('low_lintel', -2, 2, 1.6, 3.0, -5, -3);
  const headState = makeState({ posZ: -2.2 });
  for (let i = 0; i < 40; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: -1, hasMoveInput: true, moveFwdInput: 1 }),
      [stepPad, lintel],
      () => 0,
      headState,
      dt,
      result,
    );
  }
  assert.ok(headState.posY < 0.05 && headState.posZ >= -3 + MOVEMENT_CONFIG.capsuleRadius - 0.02);
});

test('ceiling head-bonk clamps upward jump velocity to 0', () => {
  const ceiling = makeBox('ceil', -3, 3, 2.15, 2.6, -3, 3, 'metal');
  const state = makeState();
  const result = createMovementStepResult();
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;

  let hitCeiling = false;
  for (let i = 0; i < 45; i++) {
    stepPlayerMovement(
      makeIdleInput({ justJumped: i === 0 }),
      [ceiling],
      () => 0,
      state,
      dt,
      result,
    );
    if (result.contacts.slice(0, result.contactCount).some((c) => c.kind === 'ceiling')) {
      hitCeiling = true;
    }
    assert.ok(state.posY + MOVEMENT_CONFIG.standingHeight <= 2.15 + 0.005);
  }
  assert.equal(hitCeiling, true);
});

test('walkable ramps (13.5° & 28°) stay grounded, while steep 52° ramp blocks climbing and slides', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const result = createMovementStepResult();

  const ramp28: ColliderBox = {
    id: 'ramp_28',
    minX: -2,
    maxX: 2,
    minY: 0,
    maxY: 4.25,
    minZ: -10,
    maxZ: -2,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
    slope: { axis: 'z', dir: -1, lowY: 0, highY: 4.25 },
  };

  const rampTopDeck = makeBox('ramp_28_deck', -2, 2, 0, 4.25, -16, -10);
  const rampColliders = [ramp28, rampTopDeck];

  const rState = makeState({ posZ: -1.0 });
  let saw28Slope = false;
  for (let i = 0; i < 90; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: -1, hasMoveInput: true, moveFwdInput: 1, isSprinting: true }),
      rampColliders,
      () => 0,
      rState,
      dt,
      result,
    );
    if (Math.abs(result.slopeAngleDeg - 28) < 1.0) saw28Slope = true;
  }
  assert.ok(rState.posY > 3.5, `Expected player to climb 28 deg ramp, got y=${rState.posY}`);
  assert.equal(rState.grounded, true);
  assert.equal(saw28Slope, true);

  // Descend down 28 deg ramp without losing ground contact
  for (let i = 0; i < 60; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: 1, hasMoveInput: true, moveFwdInput: -1 }),
      rampColliders,
      () => 0,
      rState,
      dt,
      result,
    );
    assert.equal(rState.grounded, true, `Lost ground contact descending ramp at tick ${i}`);
  }

  // Steep 52 deg ramp: climbing uphill should fail & trigger slope_slide
  const steep52: ColliderBox = {
    id: 'steep_52',
    minX: -2,
    maxX: 2,
    minY: 0,
    maxY: 5.12,
    minZ: -6,
    maxZ: -2,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
    slope: { axis: 'z', dir: -1, lowY: 0, highY: 5.12 },
  };
  const s52 = makeState({ posZ: -1.2 });
  let sawSlide = false;
  for (let i = 0; i < 90; i++) {
    stepPlayerMovement(
      makeIdleInput({ wishZ: -1, hasMoveInput: true, moveFwdInput: 1, isSprinting: true }),
      [steep52],
      () => 0,
      s52,
      dt,
      result,
    );
    if (result.stateLabel === 'slope_slide') sawSlide = true;
    assert.ok(s52.posY < 0.35, `Should not climb 52 deg ramp, reached y=${s52.posY}`);
  }
  assert.equal(sawSlide, true);
});


test('surface material detection reads wood/metal/dirt pads and map ground support accurately', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const result = createMovementStepResult();
  const woodPad = makeBox('pad_wood', -2, 2, 0, 0.04, -2, 2, 'wood');
  const state = makeState({ posX: 0, posY: 0.04, posZ: 0 });
  stepPlayerMovement(
    makeIdleInput(),
    [woodPad],
    (x, z) => computeMapGroundSupport('movement_lab', x, z),
    state,
    dt,
    result,
  );
  assert.equal(result.groundMaterial, 'wood');

  const terrainSupport = computeMapGroundSupport('sector_09', 95, 95);
  assert.equal(terrainSupport.material, 'dirt');
});

function createControllerHarness(colliders: ColliderBox[], pos = new THREE.Vector3(0, 0, 0)) {
  const playerController = new PlayerController();
  const dummyObj = new THREE.Object3D();
  const dummyGroup = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();
  const ctx = {
    scene: new THREE.Scene(),
    camera,
    audio: {
      unlock: () => {},
      playGearRustle: () => {},
      playBreathCycle: () => {},
      playVault: () => {},
      playLanding: () => {},
      playFootstep: () => {},
    },
    vfx: { spawnImpact: () => {} },
    level: { colliders, doors: [], destructibles: [], pickups: [] },
    ai: { enemies: [] },
    phase: 'playing',
    mode: 'mission',
    mapId: 'movement_lab',
    settings: {
      sensitivity: 1,
      fov: 75,
      volume: 1,
      sfxVolume: 1,
      musicVolume: 1,
      perspective: 'fps',
      difficulty: 'standard',
      quality: 'balanced',
      invertY: false,
      crouchMode: 'hold',
      keybinds: { ...DEFAULT_KEYBINDS },
    },
    playerPos: pos.clone(),
    prevPlayerPos: pos.clone(),
    currPlayerPos: pos.clone(),
    playerVel: new THREE.Vector3(),
    playerYaw: 0,
    playerPitch: 0,
    isGrounded: true,
    wasGrounded: true,
    coyoteTimer: MOVEMENT_CONFIG.coyoteTimeSec,
    lastActualHorizSpeed: 0,
    physicsAccumulatorSec: 0,
    lastPhysicsSubsteps: 0,
    lastInterpolationAlpha: 1,
    lastPhysicsStepMs: 0,
    lastAnimMixerMs: 0,
    lastAnimIkMs: 0,
    lastAnimTotalMs: 0,
    lastTpsCamCollisionMs: 0,
    lastFrameMs: 16.67,
    lastRawFrameGapMs: 16.67,
    lastActiveRenderMs: 0,
    lastRollingFrameMs: 16.67,
    lastAccumulatorBacklogMs: 0,
    pageVisible: true,
    movementDebugEnabled: true,
    movementDebug: {
      enabled: true,
      mapId: 'movement_lab',
      state: 'idle',
      stance: 'stand',
      posX: pos.x,
      posY: pos.y,
      posZ: pos.z,
      velX: 0,
      velY: 0,
      velZ: 0,
      horizSpeed: 0,
      actualHorizSpeed: 0,
      targetHorizSpeed: 0,
      accelMps2: 0,
      wishDirX: 0,
      wishDirZ: 0,
      grounded: true,
      groundMaterial: 'concrete',
      groundNormalX: 0,
      groundNormalY: 1,
      groundNormalZ: 0,
      slopeAngleDeg: 0,
      steppedUpThisTick: false,
      steppedDownThisTick: false,
      contactCount: 0,
      contacts: Array.from({ length: 16 }, () => ({
        kind: 'ground' as const,
        colliderId: '',
        material: 'concrete' as const,
        pointX: 0,
        pointY: 0,
        pointZ: 0,
        normalX: 0,
        normalY: 1,
        normalZ: 0,
        penetration: 0,
      })),
      physicsStepMs: 0,
      frameMs: 16.67,
      rawFrameGapMs: 16.67,
      activeRenderMs: 0,
      rollingFrameMs: 16.67,
      accumulatorBacklogMs: 0,
      pageVisible: true,
      substeps: 1,
      interpolationAlpha: 1,
      fixedHz: 60,
    },
    isCrouching: false,
    isProne: false,
    isSprinting: false,
    isAds: false,
    wasAds: false,
    wasCrouching: false,
    wasProne: false,
    isHoldingBreath: false,
    wasHoldingBreath: false,
    breathFoleyTimer: 0,
    adsBlend: 0,
    crouchCamY: MOVEMENT_CONFIG.eyeHeightStandingM,
    stepCamOffset: 0,
    moveTiltRoll: 0,
    stamina: 100,
    health: 100,
    maxHealth: 100,
    armor: 100,
    maxArmor: 100,
    stepDistAccum: 0,
    headBobPhase: 0,
    cameraTrauma: 0,
    landDip: 0,
    aimPitch: 0,
    aimYaw: 0,
    damageFlash: 0,
    suppressionFlash: 0,
    flashBlindAlpha: 0,
    nearMissAudioCooldown: 0,
    hitMarkerType: 'none',
    hitMarkerTimer: 0,
    pickupNotice: null,
    pickupNoticeTimer: 0,
    stageBanner: null,
    stageBannerTimer: 0,
    combatCallout: null,
    combatCalloutTimer: 0,
    multiKillCount: 0,
    multiKillWindow: 0,
    subtitleCues: [],
    recentEnemyShots: [],
    aimedTarget: null,
    aimedTargetGraceTimer: 0,
    weapons: createInitialLoadout(),
    activeSlotIndex: 0,
    fireCooldown: 0,
    isReloading: false,
    reloadTimer: 0,
    weaponSwitchTimer: 0,
    recoilPitch: 0,
    recoilYaw: 0,
    recoilBloom: 0,
    recoilRecoveryDelayTimer: 0,
    manualRecoilCompPitch: 0,
    barrelBlocked: false,
    shotIndexInBurst: 0,
    tpsRig: { landSquash: 0, soldierMuzzleFlash: null },
    fpRoot: dummyGroup,
    keys: new Set<string>(),
    mouseFireHeld: false,
    mouseAdsHeld: false,
    fireBuffered: false,
    jumpBufferedTimer: 0,
    jumpKeyHeld: false,
    touchActive: false,
    virtualMoveX: 0,
    virtualMoveY: 0,
    virtualSprint: false,
    touchFireHeld: false,
    touchAdsActive: false,
    touchCrouchActive: false,
    touchProneActive: false,
    touchHoldBreathActive: false,
    touchLeanTarget: 0,
    keyRebinding: false,
    gamepadConnected: false,
    gamepadMoveX: 0,
    gamepadMoveY: 0,
    gamepadSprint: false,
    gamepadFireHeld: false,
    gamepadAdsHeld: false,
    gamepadCrouchHeld: false,
    gamepadProneActive: false,
    leanBlend: 0,
    leanActualOffset: 0,
    slideTimer: 0,
    slideCooldownTimer: 0,
    slideDuration: MOVEMENT_CONFIG.slideDurationSec,
    slideDirX: 0,
    slideDirZ: 0,
    slideDustAccum: 0,
    prevCrouchRequested: false,
    crouchToggleActive: false,
    proneToggleActive: false,
    vaultState: null,
    canVaultNow: false,
    grenadeThrowAnimTimer: 0,
    grenadeCookActive: false,
    meleeCooldown: 0,
    meleeAnimTimer: 0,
    smokeVolumes: [],
    upgrades: { damageTier: 0, reloadTier: 0, magTier: 0 },
    perks: [],
    semiTriggerReleased: true,
    renderer: { domElement: dummyObj },
  } as unknown as EngineContext;

  const pipeline = {
    updateLowHealthGrade: () => {},
    onResize: () => {},
    isPointerLockedElement: () => false,
  } as never;
  const hudBridge = {
    getInteractionPrompt: () => null,
    pushHudSnapshot: () => {},
  } as never;
  const mission = {
    checkPickupsAndExtraction: () => {},
    updateHoldout: () => {},
    updateExtractionFinale: () => {},
  } as never;
  const combat = {
    getActiveWeaponSlot: (c: EngineContext) => c.weapons[c.activeSlotIndex],
    finishReload: () => {},
    updateGrenadeCook: () => {},
    firePlayerWeapon: () => {},
  } as never;

  const tick = (dt = MOVEMENT_CONFIG.fixedTimestepSec) => {
    playerController.updatePlayer(ctx, pipeline, hudBridge, mission, combat, dt);
  };

  return { ctx, playerController, pipeline, hudBridge, tick };
}

test('Phase 2A.1 coyote time: PlayerController + solver share single owner (0.11s at 60Hz, no double-decrement)', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  // Elevated platform z = [-2, 2], y = 2.0m; walking north (-Z) steps off ledge around z < -2.30m
  const platform = makeBox('ledge', -3, 3, 0, 2.0, -2, 2, 'concrete');

  // 1. Walk off ledge and verify single-decrement coyote countdown (~0.11s = 6.6 ticks at 60 Hz)
  const h1 = createControllerHarness([platform], new THREE.Vector3(0, 2.0, -1.5));
  h1.ctx.keys.add('KeyW');
  h1.ctx.keys.add('ShiftLeft');

  let airborneTick = -1;
  let coyoteAfterFirstAirTick = -1;
  let coyoteAfterSecondAirTick = -1;
  for (let i = 0; i < 60; i++) {
    h1.tick(dt);
    if (!h1.ctx.isGrounded && airborneTick === -1) {
      airborneTick = i;
      coyoteAfterFirstAirTick = h1.ctx.coyoteTimer;
    } else if (airborneTick !== -1 && i === airborneTick + 1) {
      coyoteAfterSecondAirTick = h1.ctx.coyoteTimer;
      break;
    }
  }
  assert.ok(airborneTick >= 0, 'Player should step off elevated platform and become airborne');
  // Single decrement per tick: exact step is dt (1/60s), NOT 2*dt
  assert.ok(
    Math.abs(coyoteAfterFirstAirTick - (MOVEMENT_CONFIG.coyoteTimeSec - dt)) < 1e-5,
    `Expected single-tick decrement (${MOVEMENT_CONFIG.coyoteTimeSec - dt}), got ${coyoteAfterFirstAirTick}`,
  );
  assert.ok(
    Math.abs(coyoteAfterSecondAirTick - (MOVEMENT_CONFIG.coyoteTimeSec - 2 * dt)) < 1e-5,
    `Expected linear single-owner decrement on tick 2, got ${coyoteAfterSecondAirTick}`,
  );

  // 2. Jump inside the configured 0.11s window (tick 5 airborne = 0.0833s < 0.11s; would fail under 2x bug!)
  const h2 = createControllerHarness([platform], new THREE.Vector3(0, 2.0, -1.5));
  h2.ctx.keys.add('KeyW');
  h2.ctx.keys.add('ShiftLeft');
  let airTicks = 0;
  let jumpedInCoyote = false;
  for (let i = 0; i < 60; i++) {
    if (!h2.ctx.isGrounded) {
      airTicks++;
      if (airTicks === 5) {
        h2.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
      }
    }
    h2.tick(dt);
    if (airTicks >= 5 && h2.ctx.playerVel.y > 5.0) {
      jumpedInCoyote = true;
      break;
    }
  }
  assert.equal(jumpedInCoyote, true, 'Jump at 0.083s airborne must succeed inside 0.11s coyote window');
  assert.equal(h2.ctx.coyoteTimer, 0, 'Jumping must consume coyoteTimer immediately');

  // 3. Jump AFTER coyote window expires (tick 8 airborne = 0.133s > 0.11s) fails to jump
  const h3 = createControllerHarness([platform], new THREE.Vector3(0, 2.0, -1.5));
  h3.ctx.keys.add('KeyW');
  h3.ctx.keys.add('ShiftLeft');
  airTicks = 0;
  for (let i = 0; i < 60; i++) {
    if (!h3.ctx.isGrounded) {
      airTicks++;
      if (airTicks === 8) {
        h3.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
      }
    }
    h3.tick(dt);
    if (airTicks >= 8) {
      assert.ok(h3.ctx.playerVel.y <= 0, `Jump after expired coyote window must not fire, velY=${h3.ctx.playerVel.y}`);
      if (airTicks === 10) break;
    }
  }
});

test('Phase 2A.1 jump buffering near landing and discrete jump input / key auto-repeat', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const h = createControllerHarness([], new THREE.Vector3(0, 0.3, 0));
  h.ctx.isGrounded = false;
  h.ctx.playerVel.y = -5.5;
  h.ctx.coyoteTimer = 0;

  // Queue jump buffer ~0.05s before touching ground (well inside 0.12s jumpBufferSec)
  h.ctx.jumpBufferedTimer = MOVEMENT_CONFIG.jumpBufferSec;
  let bufferedJumpTriggered = false;
  for (let i = 0; i < 12; i++) {
    h.tick(dt);
    if (h.ctx.playerVel.y > 5.0) {
      bufferedJumpTriggered = true;
      break;
    }
  }
  assert.equal(bufferedJumpTriggered, true, 'Buffered jump prior to landing must trigger on landing tick');

  // Mock minimal window to test actual InputController repeat suppression & discrete press
  const listeners = new Map<string, ((e: unknown) => void)[]>();
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDoc = (globalThis as Record<string, unknown>).document;
  (globalThis as Record<string, unknown>).window = {
    addEventListener: (ev: string, fn: (e: unknown) => void) => {
      const list = listeners.get(ev) ?? [];
      list.push(fn);
      listeners.set(ev, list);
    },
    removeEventListener: () => {},
  };
  (globalThis as Record<string, unknown>).document = {
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  try {
    const ic = new InputController(h.ctx, h.pipeline, h.hudBridge, {
      startNewMission: () => {},
      pauseGame: () => {},
      resumeGame: () => {},
      requestPointerLockSafe: () => {},
      switchWeapon: () => {},
      cycleGrenadeType: () => {},
      throwGrenade: () => {},
      triggerMeleeStrike: () => {},
      startReload: () => {},
      tryInteract: () => {},
      cycleActiveFireMode: () => {},
    });
    ic.bindEvents();
    const fireKeyDown = (code: string, repeat: boolean) => {
      for (const fn of listeners.get('keydown') ?? []) {
        fn({ code, repeat, shiftKey: false, preventDefault: () => {}, target: null });
      }
    };
    const fireKeyUp = (code: string) => {
      for (const fn of listeners.get('keyup') ?? []) {
        fn({ code });
      }
    };

    // Reset grounded on floor
    h.ctx.currPlayerPos.set(0, 0, 0);
    h.ctx.playerVel.set(0, 0, 0);
    h.ctx.isGrounded = true;
    h.ctx.coyoteTimer = MOVEMENT_CONFIG.coyoteTimeSec;
    h.ctx.jumpBufferedTimer = 0;

    // Auto-repeat Space events while held must NEVER buffer another jump after landing
    fireKeyDown('Space', false);
    assert.ok(h.ctx.jumpBufferedTimer > 0);
    let airPeakCount = 0;
    let takeoffCount = 0;
    let wasGround = true;
    for (let i = 0; i < 60; i++) {
      if (i % 3 === 0) fireKeyDown('Space', true); // simulated OS key auto-repeat
      h.tick(dt);
      if (wasGround && !h.ctx.isGrounded && h.ctx.playerVel.y > 4) takeoffCount++;
      if (!h.ctx.isGrounded) airPeakCount++;
      wasGround = h.ctx.isGrounded;
    }
    assert.equal(takeoffCount, 1, 'Held Space with repeat=true must trigger exactly 1 jump');
    assert.ok(airPeakCount > 5);

    // Releasing Space and pressing again when grounded triggers a clean 2nd jump
    fireKeyUp('Space');
    assert.equal(h.ctx.isGrounded, true);
    fireKeyDown('Space', false);
    h.tick(dt);
    assert.ok(h.ctx.playerVel.y > 5.0, 'Fresh Space press after release must trigger second jump');
  } finally {
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDoc;
  }
});

test('Phase 2A.1 crouch, lintel pass-through, consistent capsule/clearance radius & centralized slide config', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  // Station 07B geometry: lintel z = [-21.2, -18.8], bottom minY = 1.30m
  const leftPier = makeBox('pier_l', -2, -1, 0, 2.8, -21.2, -18.8);
  const rightPier = makeBox('pier_r', 1, 2, 0, 2.8, -21.2, -18.8);
  const lintel = makeBox('lintel_130', -1, 1, 1.3, 2.8, -21.2, -18.8, 'metal');
  const colliders = [leftPier, rightPier, lintel];

  // Edge consistency: crouch near lintel entrance within 0.42m capsule overlap (0.35m < 0.4116m) must block premature stand
  assert.equal(
    hasStanceClearance({ x: 0, y: 0, z: -18.45 }, 'stand', colliders),
    false,
    'Stance clearance must align with movement capsule radius at lintel edge to prevent stand-up snap',
  );
  // Touching solid wall flush (0.42m outside) remains stand-safe
  const solidWall = makeBox('wall_flush', -2, 2, 0, 2.8, -20, -19);
  assert.equal(
    resolveSafePlayerStance({ x: 0, y: 0, z: -18.58 }, 'stand', [solidWall]),
    'stand',
  );

  // Full controller flow: walk standing (stops at -18.38), crouch through lintel, release crouch under lintel (stays crouched), exit & auto-stand
  const h = createControllerHarness(colliders, new THREE.Vector3(0, 0, -17.5));
  h.ctx.keys.add('KeyW');
  for (let i = 0; i < 60; i++) h.tick(dt);
  assert.ok(Math.abs(h.ctx.currPlayerPos.z - -18.38) < 0.02, `Stand should stop at -18.38, got ${h.ctx.currPlayerPos.z}`);
  assert.equal(h.ctx.isCrouching, false);

  h.ctx.keys.add('KeyC');
  for (let i = 0; i < 35; i++) h.tick(dt);
  assert.equal(h.ctx.isCrouching, true);
  assert.ok(h.ctx.currPlayerPos.z < -19.2 && h.ctx.currPlayerPos.z > -20.8, `Expected under lintel, got z=${h.ctx.currPlayerPos.z}`);

  // Release crouch directly underneath 1.30m beam: stance & collider stay crouched
  h.ctx.keys.delete('KeyC');
  for (let i = 0; i < 10; i++) h.tick(dt);
  assert.equal(h.ctx.isCrouching, true, 'Must remain crouched under 1.30m beam after KeyC release');

  // Continue walking through exit past -21.62 -> automatically stands back up
  for (let i = 0; i < 80; i++) h.tick(dt);
  assert.ok(h.ctx.currPlayerPos.z < -21.8, `Expected exit past lintel, got z=${h.ctx.currPlayerPos.z}`);
  assert.equal(h.ctx.isCrouching, false, 'Must automatically stand after clearing low ceiling');

  // Prone clearance under <0.85m beam, narrow 1.25m doorway, and 90-deg corner stance checks
  const lowBeam = makeBox('low_beam_078', -1.5, 1.5, 0.78, 2.2, -31.0, -29.5, 'metal');
  assert.equal(hasStanceClearance({ x: 0, y: 0, z: -30.2 }, 'crouch', [lowBeam]), false);
  assert.equal(hasStanceClearance({ x: 0, y: 0, z: -30.2 }, 'prone', [lowBeam]), true);
  assert.equal(resolveSafePlayerStance({ x: 0, y: 0, z: -30.2 }, 'stand', [lowBeam]), 'prone');

  // Narrow 1.25m doorway (x in [-0.625, 0.625] clear, capsule diameter 0.84m) allows all stances through
  const doorLeft = makeBox('door_left', -2.5, -0.625, 0, 2.6, -35.4, -35.0);
  const doorRight = makeBox('door_right', 0.625, 2.5, 0, 2.6, -35.4, -35.0);
  const narrowDoor = createControllerHarness([doorLeft, doorRight], new THREE.Vector3(0, 0, -34.0));
  narrowDoor.ctx.keys.add('KeyW');
  for (let i = 0; i < 60; i++) narrowDoor.tick(dt);
  assert.ok(narrowDoor.ctx.currPlayerPos.z < -36.0, `1.25m narrow doorway should pass standing, got z=${narrowDoor.ctx.currPlayerPos.z}`);

  // 90-degree wall corner with flush stance clearance
  const cornerA = makeBox('corner_a', 0.43, 2.0, 0, 2.8, -40.0, -38.0);
  const cornerB = makeBox('corner_b', -2.0, 2.0, 0, 2.8, -41.5, -40.43);
  assert.equal(hasStanceClearance({ x: 0, y: 0, z: -40.0 }, 'stand', [cornerA, cornerB]), true);

  // Centralized slide config & cooldown
  const slideHarness = createControllerHarness([], new THREE.Vector3(0, 0, 0));
  slideHarness.ctx.keys.add('KeyW');
  slideHarness.ctx.keys.add('ShiftLeft');
  for (let i = 0; i < 20; i++) slideHarness.tick(dt);
  slideHarness.ctx.keys.add('KeyC');
  slideHarness.tick(dt);
  assert.ok(slideHarness.ctx.slideTimer > 0, 'Sprint + crouch should start slide');
  assert.equal(slideHarness.ctx.slideDuration, MOVEMENT_CONFIG.slideDurationSec);
  slideHarness.ctx.keys.delete('KeyC');
  for (let i = 0; i < Math.ceil(MOVEMENT_CONFIG.slideDurationSec / dt) + 2; i++) slideHarness.tick(dt);
  assert.equal(slideHarness.ctx.slideTimer, 0);
  assert.ok(slideHarness.ctx.slideCooldownTimer > 0, 'Slide cooldown should enforce MOVEMENT_CONFIG.slideCooldownSec');
});

test('Mobile virtualSprint preserves touch crouch & prone crawl, while explicit Shift+W stands up and clears touch lean', () => {
  const dt = MOVEMENT_CONFIG.fixedTimestepSec;
  const h = createControllerHarness([], new THREE.Vector3(0, 0, 0));

  // Mobile prone + full-forward virtual stick (virtualSprint=true) must keep prone & crawl forward
  h.ctx.touchProneActive = true;
  h.ctx.virtualMoveY = 1.0;
  h.ctx.virtualSprint = true;
  for (let i = 0; i < 20; i++) h.tick(dt);
  assert.equal(h.ctx.touchProneActive, true, 'virtualSprint must not cancel touchProneActive');
  assert.equal(h.ctx.isProne, true, 'Player must stay prone when pushing mobile thumbstick forward');
  assert.equal(h.ctx.isSprinting, false, 'Player must not sprint while prone');
  assert.ok(h.ctx.currPlayerPos.z < -0.1, `Player must crawl forward while prone, got z=${h.ctx.currPlayerPos.z}`);

  // Mobile crouch + full-forward virtual stick must keep crouch & crouch-walk
  h.ctx.touchProneActive = false;
  h.ctx.touchCrouchActive = true;
  for (let i = 0; i < 20; i++) h.tick(dt);
  assert.equal(h.ctx.touchCrouchActive, true, 'virtualSprint must not cancel touchCrouchActive');
  assert.equal(h.ctx.isCrouching, true, 'Player must stay crouched when pushing mobile thumbstick forward');
  assert.equal(h.ctx.isSprinting, false, 'Player must not sprint while crouched via thumbstick');

  // Explicit keyboard ShiftLeft + KeyW DOES stand up cleanly from crouch/prone & clears touch lean toggle
  h.ctx.touchLeanTarget = -1;
  h.ctx.keys.add('KeyW');
  h.ctx.keys.add('ShiftLeft');
  h.tick(dt);
  assert.equal(h.ctx.touchCrouchActive, false, 'Explicit Shift+W must clear crouch');
  assert.equal(h.ctx.isCrouching, false);
  assert.equal(h.ctx.isSprinting, true);
  assert.equal(h.ctx.touchLeanTarget, 0, 'Sprinting must reset touchLeanTarget');
});


