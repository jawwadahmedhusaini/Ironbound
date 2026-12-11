import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  CharacterAnimator,
  animateHumanoidRigCore,
  filterRedundantScaleTracks,
  isTposeClipName,
  resetCharacterLocomotionFsm,
  solveTwoBoneIK,
  type CharacterAnimatableRig,
  type CharacterSkeletonRig,
  type OptionalAnimationClipKey,
} from './characterAnimator';
import { createInitialLocomotionFsmState, SOLDIER_CLIP_METRICS, computeFootPlacementPose } from './locomotionAnimFsm';
import { setFpsBodyRenderMode } from './models';

(globalThis as any).self = globalThis;
(globalThis as any).ProgressEvent = class ProgressEvent {
  constructor(
    public type: string,
    public init?: any,
  ) {}
};

interface LoadedAssets {
  soldierData: { scene: THREE.Group; animations: THREE.AnimationClip[] };
  clips: Map<OptionalAnimationClipKey, THREE.AnimationClip>;
}

const REQUIRED_CC0_CLIPS: OptionalAnimationClipKey[] = [
  'jog',
  'sprint',
  'crouch_idle',
  'crouch_walk',
  'jump_start',
  'jump_loop',
  'jump_land',
  'reload',
  'flinch_front',
  'flinch_back',
  'death_front',
];

let cachedAssetsPromise: Promise<LoadedAssets> | null = null;

async function loadTestAssets(): Promise<LoadedAssets> {
  if (cachedAssetsPromise) return cachedAssetsPromise;
  cachedAssetsPromise = (async () => {
    const loader = new GLTFLoader();
    const sBuf = fs.readFileSync(path.join(process.cwd(), 'public/models/Soldier.glb'));
    const sGltf = await loader.parseAsync(
      sBuf.buffer.slice(sBuf.byteOffset, sBuf.byteOffset + sBuf.byteLength),
      '',
    );

    const clips = new Map<OptionalAnimationClipKey, THREE.AnimationClip>();
    for (const key of REQUIRED_CC0_CLIPS) {
      const cBuf = fs.readFileSync(path.join(process.cwd(), `public/animations/${key}.glb`));
      const cGltf = await loader.parseAsync(
        cBuf.buffer.slice(cBuf.byteOffset, cBuf.byteOffset + cBuf.byteLength),
        '',
      );
      assert.ok(cGltf.animations.length > 0, `Expected clip in public/animations/${key}.glb`);
      const clip = cGltf.animations[0].clone();
      clip.name = key;
      clips.set(key, clip);
    }

    return {
      soldierData: { scene: sGltf.scene, animations: sGltf.animations },
      clips,
    };
  })();
  return cachedAssetsPromise;
}

function createRealSoldierRig(assets: LoadedAssets): {
  rig: CharacterAnimatableRig;
  animator: CharacterAnimator;
  soldier: CharacterSkeletonRig;
} {
  const animator = new CharacterAnimator();
  animator.setFallbackSoldier(assets.soldierData);
  const clipBank = (animator as unknown as { sharedClipBank: Map<OptionalAnimationClipKey, THREE.AnimationClip> }).sharedClipBank;
  for (const [k, c] of assets.clips) {
    clipBank.set(k, filterRedundantScaleTracks(c));
  }

  const soldier = animator.instantiateCharacter('player')!;
  assert.ok(soldier, 'Soldier skeleton should instantiate cleanly');

  const root = new THREE.Group();
  root.add(soldier.modelRoot);

  const socketHolder = new THREE.Group();
  if (soldier.spine2Bone) {
    socketHolder.scale.setScalar(100);
    socketHolder.position.set(-16.5, -6.5, 31.0);
    socketHolder.quaternion.set(-0.0293, -0.9618, 0.2148, 0.1673);
    soldier.spine2Bone.add(socketHolder);
  }
  const weaponPivot = new THREE.Group();
  socketHolder.add(weaponPivot);
  const muzzle = new THREE.Group();
  weaponPivot.add(muzzle);

  const rig: CharacterAnimatableRig = {
    root,
    proceduralGroup: new THREE.Group(),
    pelvis: new THREE.Group(),
    torso: new THREE.Group(),
    head: new THREE.Group(),
    leftArm: new THREE.Group(),
    leftForearm: new THREE.Group(),
    rightArm: new THREE.Group(),
    rightForearm: new THREE.Group(),
    leftLeg: new THREE.Group(),
    leftShin: new THREE.Group(),
    rightLeg: new THREE.Group(),
    rightShin: new THREE.Group(),
    weaponMount: new THREE.Group(),
    muzzleFlash: new THREE.Group(),
    telegraphGlint: new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial()),
    telegraphBeam: new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.1, 0.1), new THREE.MeshBasicMaterial()),
    hitFlashMeshes: [],
    soldier,
    soldierWeaponMount: weaponPivot,
    soldierMuzzleFlash: muzzle,
    walkPhase: 0,
    recoilKick: 0,
    reloadAnim: 0,
    hurtFlinch: 0,
    flinchPitch: 0,
    flinchRoll: 0,
    flinchYaw: 0,
    deathProgress: 0,
    deathDir: 1,
    deathPitch: 0,
    deathRoll: 0,
    deathClipTriggered: false,
    crouchBlend: 0,
    proneBlend: 0,
    aimBlend: 0,
    landSquash: 0,
    idleWeight: 1,
    walkWeight: 0,
    runWeight: 0,
    strafeBlend: 0,
    fwdBlend: 0,
    locomotionFsm: createInitialLocomotionFsmState(),
    animatorId: 'test_soldier_player',
  };

  rig.root.updateMatrixWorld(true);
  return { rig, animator, soldier };
}

function assertFiniteVec3(v: THREE.Vector3, label: string): void {
  assert.ok(
    Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z),
    `${label} should be finite, got (${v.x}, ${v.y}, ${v.z})`,
  );
}

function measureLegLengths(s: CharacterSkeletonRig): { l1: number; l2: number; r1: number; r2: number } {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  s.leftUpLegBone!.getWorldPosition(a);
  s.leftLegBone!.getWorldPosition(b);
  s.leftFootBone!.getWorldPosition(c);
  const l1 = a.distanceTo(b);
  const l2 = b.distanceTo(c);

  s.rightUpLegBone!.getWorldPosition(a);
  s.rightLegBone!.getWorldPosition(b);
  s.rightFootBone!.getWorldPosition(c);
  const r1 = a.distanceTo(b);
  const r2 = b.distanceTo(c);
  return { l1, l2, r1, r2 };
}

test('Phase 2B.1 Scale Track Filtering: strips redundant [1,1,1] scale tracks while preserving non-unit scales', () => {
  const posTrack = new THREE.VectorKeyframeTrack('mixamorigHips.position', [0, 1], [0, 0, 98, 0, 0, 98]);
  const unitScaleTrack = new THREE.VectorKeyframeTrack('mixamorigHead.scale', [0, 1], [1, 1, 1, 1, 1, 1]);
  const nonUnitScaleTrack = new THREE.VectorKeyframeTrack('Character.scale', [0, 1], [0.01, 0.01, 0.01, 0.01, 0.01, 0.01]);
  const animatedScaleTrack = new THREE.VectorKeyframeTrack('mixamorigLeftArm.scale', [0, 1], [1, 1, 1, 1.2, 1.2, 1.2]);

  const root = new THREE.Group();
  const ch = new THREE.Group();
  ch.name = 'Character';
  ch.scale.setScalar(0.01);
  const head = new THREE.Bone();
  head.name = 'mixamorigHead';
  const arm = new THREE.Bone();
  arm.name = 'mixamorigLeftArm';
  ch.add(head, arm);
  root.add(ch);

  const rawClip = new THREE.AnimationClip('testClip', 1, [
    posTrack,
    unitScaleTrack,
    nonUnitScaleTrack,
    animatedScaleTrack,
  ]);
  const filtered = filterRedundantScaleTracks(rawClip, root);
  const names = filtered.tracks.map((t) => t.name);
  assert.ok(names.includes('mixamorigHips.position'));
  assert.ok(!names.includes('mixamorigHead.scale'), 'unit [1,1,1] scale track must be removed');
  assert.ok(names.includes('Character.scale'), '0.01 root scale track must be preserved');
  assert.ok(names.includes('mixamorigLeftArm.scale'), 'non-uniform animated scale track must be preserved');
});

test('Phase 2B.1 Two-Bone IK: validates all 13 scenarios on actual Soldier.glb skeleton FK', async () => {
  const assets = await loadTestAssets();
  const { rig, soldier } = createRealSoldierRig(assets);
  const baseLens = measureLegLengths(soldier);

  const checkLengthsAndFinite = (label: string) => {
    rig.root.updateMatrixWorld(true);
    const cur = measureLegLengths(soldier);
    assert.ok(Math.abs(cur.l1 - baseLens.l1) < 0.002, `${label}: L thigh stretch ${cur.l1} vs ${baseLens.l1}`);
    assert.ok(Math.abs(cur.l2 - baseLens.l2) < 0.002, `${label}: L shin stretch ${cur.l2} vs ${baseLens.l2}`);
    assert.ok(Math.abs(cur.r1 - baseLens.r1) < 0.002, `${label}: R thigh stretch ${cur.r1} vs ${baseLens.r1}`);
    assert.ok(Math.abs(cur.r2 - baseLens.r2) < 0.002, `${label}: R shin stretch ${cur.r2} vs ${baseLens.r2}`);
    const p = new THREE.Vector3();
    soldier.leftFootBone!.getWorldPosition(p);
    assertFiniteVec3(p, `${label} leftFoot`);
    soldier.rightFootBone!.getWorldPosition(p);
    assertFiniteVec3(p, `${label} rightFoot`);
  };

  const hipPos = new THREE.Vector3();
  const kneePos = new THREE.Vector3();
  const footPos = new THREE.Vector3();
  soldier.leftUpLegBone!.getWorldPosition(hipPos);

  // 1. Normal reachable target
  const reachTarget = hipPos.clone().add(new THREE.Vector3(0, -0.72, -0.15));
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, reachTarget, new THREE.Vector3(0, 0.1, -1), 1);
  rig.root.updateMatrixWorld(true);
  soldier.leftFootBone!.getWorldPosition(footPos);
  assert.ok(footPos.distanceTo(reachTarget) < 0.015, `reachable target error=${footPos.distanceTo(reachTarget)}`);
  checkLengthsAndFinite('1_normal_reachable');

  // 2. Near max extension
  const nearMax = hipPos.clone().add(new THREE.Vector3(0, -(baseLens.l1 + baseLens.l2 - 0.025), 0));
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, nearMax, new THREE.Vector3(0, 0, -1), 1);
  rig.root.updateMatrixWorld(true);
  soldier.leftFootBone!.getWorldPosition(footPos);
  assert.ok(footPos.distanceTo(nearMax) < 0.02, 'near max extension should reach cleanly');
  checkLengthsAndFinite('2_near_max');

  // 3. Beyond max extension (should clamp safely without NaN or overstretch)
  const beyondMax = hipPos.clone().add(new THREE.Vector3(0, -2.5, -0.4));
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, beyondMax, new THREE.Vector3(0, 0, -1), 1);
  rig.root.updateMatrixWorld(true);
  soldier.leftFootBone!.getWorldPosition(footPos);
  assert.ok(hipPos.distanceTo(footPos) <= baseLens.l1 + baseLens.l2 + 0.005);
  checkLengthsAndFinite('3_beyond_max');

  // 4. Very near hip / min distance clamping
  const nearHip = hipPos.clone().add(new THREE.Vector3(0, -0.02, 0));
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, nearHip, new THREE.Vector3(0, 0, -1), 1);
  checkLengthsAndFinite('4_near_hip');

  // 5. Degenerate zero-length target & collinear vertical pole vector
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, hipPos.clone(), new THREE.Vector3(0, 1, 0), 1);
  checkLengthsAndFinite('5_degenerate_zero_collinear');

  // 6. Different knee pole vectors (front vs outward-left)
  const crouchTargetL = hipPos.clone().add(new THREE.Vector3(0, -0.58, 0));
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, crouchTargetL, new THREE.Vector3(0, 0.2, -1).normalize(), 1);
  rig.root.updateMatrixWorld(true);
  soldier.leftLegBone!.getWorldPosition(kneePos);
  const kneeFwdZ = kneePos.z;
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, crouchTargetL, new THREE.Vector3(-1, 0.2, -0.4).normalize(), 1);
  rig.root.updateMatrixWorld(true);
  soldier.leftLegBone!.getWorldPosition(kneePos);
  assert.ok(kneePos.x < hipPos.x - 0.1, 'outward pole should steer knee outward (-X)');
  assert.ok(kneeFwdZ < hipPos.z - 0.1, 'forward pole should steer knee forward (-Z)');
  checkLengthsAndFinite('6_pole_vectors');

  // 7. L/R leg symmetry
  resetCharacterLocomotionFsm(rig, true);
  rig.root.updateMatrixWorld(true);
  const lHip = soldier.leftUpLegBone!.getWorldPosition(new THREE.Vector3());
  const rHip = soldier.rightUpLegBone!.getWorldPosition(new THREE.Vector3());
  solveTwoBoneIK(soldier.leftUpLegBone, soldier.leftLegBone, soldier.leftFootBone, lHip.clone().add(new THREE.Vector3(0, -0.62, 0)), new THREE.Vector3(-0.18, 0.18, -0.95).normalize(), 1);
  solveTwoBoneIK(soldier.rightUpLegBone, soldier.rightLegBone, soldier.rightFootBone, rHip.clone().add(new THREE.Vector3(0, -0.62, 0)), new THREE.Vector3(0.18, 0.18, -0.95).normalize(), 1);
  rig.root.updateMatrixWorld(true);
  const lKnee = soldier.leftLegBone!.getWorldPosition(new THREE.Vector3());
  const rKnee = soldier.rightLegBone!.getWorldPosition(new THREE.Vector3());
  const lBendFwd = lHip.z - lKnee.z;
  const rBendFwd = rHip.z - rKnee.z;
  const lDropY = lHip.y - lKnee.y;
  const rDropY = rHip.y - rKnee.y;
  assert.ok(Math.abs(lDropY - rDropY) < 0.015, `symmetric IK inputs should keep knees level (${lDropY} vs ${rDropY})`);
  assert.ok(Math.abs(lBendFwd - rBendFwd) < 0.015, `symmetric IK inputs should keep equal forward bend (${lBendFwd} vs ${rBendFwd})`);
  assert.ok(lBendFwd > 0.25 && rBendFwd > 0.25, 'both knees should bend forward toward -Z pole');
  checkLengthsAndFinite('7_lr_symmetry');

  // 8–13. Full animateHumanoidRigCore FK integration across Uneven Ground, Stairs Up, Stairs Down, Crouch, Prone, Slide, Jump Tuck
  const baseAnimInput = {
    speed: 0,
    isSprinting: false,
    isCrouching: false,
    isProne: false,
    isGrounded: true,
    isAiming: true,
    isAds: false,
    isReloading: false,
    isDead: false,
    aimPitch: 0,
    hitFlashTimer: 0,
    telegraphActive: false,
    weaponId: 'ar' as const,
    leftGroundY: 0,
    rightGroundY: 0,
    elapsedSec: 0,
  };
  const grip = {
    leftHandTarget: new THREE.Vector3(-0.02, -0.02, -0.35),
    rightHandTarget: new THREE.Vector3(0.01, -0.04, -0.1),
  };

  // 8. Uneven ground
  resetCharacterLocomotionFsm(rig, true);
  rig.root.position.set(0, 0, 0);
  for (let i = 0; i < 15; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, leftGroundY: 0.16, rightGroundY: -0.08, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  const lfY = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const rfY = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(lfY > rfY + 0.12, `uneven terrain should keep left foot visibly higher than right (${lfY} vs ${rfY})`);
  checkLengthsAndFinite('8_uneven_ground');

  // 9a. Stairs Up
  for (let i = 0; i < 15; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, speed: 3.0, leftGroundY: 0.22, rightGroundY: 0, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  assert.ok(soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y >= 0.22 + SOLDIER_CLIP_METRICS.footAnkleHeightM - 0.03);
  checkLengthsAndFinite('9a_stairs_up');

  // 9b. Stairs Down (trailing foot stays on step, lead foot steps down cleanly)
  rig.root.position.set(0, 0.22, 0);
  for (let i = 0; i < 15; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, speed: 2.5, leftGroundY: 0.22, rightGroundY: 0.0, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  const downPose = computeFootPlacementPose({
    playerY: 0.22, leftGroundY: 0.22, rightGroundY: 0,
    crouchBlend: 0, proneBlend: 0, slideBlend: 0, vaultBlend: 0, vaultProgress: 0,
    jumpPhase: 'none', jumpPhaseTimer: 0, landSquash: 0, airTime: 0, speed: 2.5, stridePhase: 0,
  });
  assert.ok(downPose.rightFootOffsetY < -0.18 && downPose.hipDropM > 0.08);
  checkLengthsAndFinite('9b_stairs_down');

  // 10. Crouch (no double hip drop, upright alert posture, head cleanly above chest, rifle aimed level)
  rig.root.position.set(0, 0, 0);
  resetCharacterLocomotionFsm(rig, true);
  for (let i = 0; i < 45; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, isCrouching: true, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  rig.root.updateMatrixWorld(true);
  const crouchFootL = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const crouchFootR = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const crouchSpine2Y = soldier.spine2Bone!.getWorldPosition(new THREE.Vector3()).y;
  const crouchHead = soldier.headBone!.getWorldPosition(new THREE.Vector3()).y;
  const crouchWepPos = rig.soldierWeaponMount!.getWorldPosition(new THREE.Vector3());
  const crouchMuzzleLocal = new THREE.Vector3(0, 0.02, -0.55);
  const crouchMuzzlePos = rig.soldierWeaponMount!.localToWorld(crouchMuzzleLocal);
  const crouchBarrelDir = crouchMuzzlePos.sub(crouchWepPos).normalize();
  assert.ok(crouchFootL >= 0.105 && crouchFootR >= 0.105, `crouch feet should not penetrate floor (L=${crouchFootL}, R=${crouchFootR})`);
  assert.ok(crouchFootL <= 0.19 && crouchFootR <= 0.19, `crouch feet should stay grounded (L=${crouchFootL}, R=${crouchFootR})`);
  assert.ok(crouchHead < 1.25 && crouchHead > 0.9, `crouch head height believable: ${crouchHead}`);
  assert.ok(crouchHead >= crouchSpine2Y + 0.12, `crouch head must sit cleanly above chest spine2 (${crouchHead} vs ${crouchSpine2Y})`);
  assert.ok(crouchWepPos.y >= 0.70, `crouch rifle must sit at chest/shoulder height, got ${crouchWepPos.y}`);
  assert.ok(Math.abs(crouchBarrelDir.y) < 0.22, `crouch rifle must aim down-range, not at dirt (dirY=${crouchBarrelDir.y})`);
  checkLengthsAndFinite('10_crouch');

  // 11. Prone + Transition Sweep (grounded belly, knees & boots on ground behind, zero floating leg kick)
  resetCharacterLocomotionFsm(rig, true);
  let maxProneTransitionFootY = 0;
  let minProneKneeY = 99;
  for (let i = 0; i < 45; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, isProne: true, speed: 1.2, elapsedSec: i / 60 }, 1 / 60, grip);
    rig.root.updateMatrixWorld(true);
    maxProneTransitionFootY = Math.max(
      maxProneTransitionFootY,
      soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y,
      soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).y,
    );
    minProneKneeY = Math.min(
      minProneKneeY,
      soldier.leftLegBone!.getWorldPosition(new THREE.Vector3()).y,
      soldier.rightLegBone!.getWorldPosition(new THREE.Vector3()).y,
    );
  }
  const proneHips = soldier.hipsBone!.getWorldPosition(new THREE.Vector3());
  const proneHeadY = soldier.headBone!.getWorldPosition(new THREE.Vector3()).y;
  const proneFootL = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3());
  const proneFootR = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3());
  const proneKneeLY = soldier.leftLegBone!.getWorldPosition(new THREE.Vector3()).y;
  const proneKneeRY = soldier.rightLegBone!.getWorldPosition(new THREE.Vector3()).y;
  const proneWepPos = rig.soldierWeaponMount!.getWorldPosition(new THREE.Vector3());
  const proneBarrelDir = rig.soldierWeaponMount!.localToWorld(new THREE.Vector3(0, 0.02, -0.55)).sub(proneWepPos).normalize();
  assert.ok(maxProneTransitionFootY <= 0.30, `prone transition feet must not spike into air (max=${maxProneTransitionFootY})`);
  assert.ok(minProneKneeY >= 0.10, `prone knees must not sink below ground (min=${minProneKneeY})`);
  assert.ok(proneFootL.y >= 0.10 && proneFootL.y <= 0.21, `prone left foot must stay grounded (${proneFootL.y})`);
  assert.ok(proneFootR.y >= 0.10 && proneFootR.y <= 0.21, `prone right foot must stay grounded (${proneFootR.y})`);
  assert.ok(proneFootL.z > 0.5 && proneFootR.z > 0.5, `prone feet must extend behind torso (Lz=${proneFootL.z}, Rz=${proneFootR.z})`);
  assert.ok(proneKneeLY <= 0.24 && proneKneeRY <= 0.24, `prone knees must stay low (${proneKneeLY}, ${proneKneeRY})`);
  assert.ok(proneHips.y <= 0.24, `prone hips must rest near floor (${proneHips.y})`);
  assert.ok(proneHeadY <= 0.52 && proneHeadY >= 0.28, `prone head height should stay braced above floor: ${proneHeadY}`);
  assert.ok(Math.abs(proneBarrelDir.y) < 0.22, `prone rifle must aim forward above ground (dirY=${proneBarrelDir.y})`);
  checkLengthsAndFinite('11_prone');

  // 11b. Left / Right Peek FK (correct lateral lean direction, grounded feet, balanced shoulder rifle)
  resetCharacterLocomotionFsm(rig, true);
  for (let i = 0; i < 45; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, leanAngle: -1, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  rig.root.updateMatrixWorld(true);
  const leanLeftHeadX = soldier.headBone!.getWorldPosition(new THREE.Vector3()).x;
  const leanLeftFootY = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const leanLeftWepY = rig.soldierWeaponMount!.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(leanLeftHeadX < -0.18, `leanAngle=-1 must lean head LEFT (-X), got ${leanLeftHeadX}`);
  assert.ok(leanLeftFootY >= 0.105 && leanLeftFootY <= 0.19, `left peek foot must stay grounded (${leanLeftFootY})`);
  assert.ok(leanLeftWepY >= 1.05, `left peek rifle must stay at shoulder height (${leanLeftWepY})`);

  resetCharacterLocomotionFsm(rig, true);
  for (let i = 0; i < 45; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, leanAngle: 1, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  rig.root.updateMatrixWorld(true);
  const leanRightHeadX = soldier.headBone!.getWorldPosition(new THREE.Vector3()).x;
  const leanRightFootY = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const leanRightWepY = rig.soldierWeaponMount!.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(leanRightHeadX > 0.18, `leanAngle=+1 must lean head RIGHT (+X), got ${leanRightHeadX}`);
  assert.ok(leanRightFootY >= 0.105 && leanRightFootY <= 0.19, `right peek foot must stay grounded (${leanRightFootY})`);
  assert.ok(leanRightWepY >= 1.05, `right peek rifle must stay at shoulder height (${leanRightWepY})`);
  checkLengthsAndFinite('11b_left_right_peek');

  // 11c. Sprint Low-Ready (rifle cradles across chest to the left, never poking outward right)
  resetCharacterLocomotionFsm(rig, true);
  for (let i = 0; i < 45; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, isSprinting: true, isAiming: false, speed: 7.4, moveVelZ: -7.4, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  rig.root.updateMatrixWorld(true);
  const sprintWepPos = rig.soldierWeaponMount!.getWorldPosition(new THREE.Vector3());
  const sprintBarrelDir = rig.soldierWeaponMount!.localToWorld(new THREE.Vector3(0, 0.02, -0.55)).sub(sprintWepPos).normalize();
  assert.ok(sprintBarrelDir.x < -0.25, `sprint low-ready must cradle muzzle left across chest, got dirX=${sprintBarrelDir.x}`);
  checkLengthsAndFinite('11c_sprint_low_ready');

  // 12. Slide
  resetCharacterLocomotionFsm(rig, true);
  for (let i = 0; i < 25; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, isSliding: true, isCrouching: true, speed: 7.5, elapsedSec: i / 60 }, 1 / 60, grip);
  }
  rig.root.updateMatrixWorld(true);
  const slideFootLZ = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).z;
  const slideFootRZ = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).z;
  assert.ok(slideFootLZ < slideFootRZ - 0.25, `slide should kick lead leg ahead of trail leg (${slideFootLZ} vs ${slideFootRZ})`);
  checkLengthsAndFinite('12_slide');

  // 13. Jump knee tuck + 10-frame multi-frame temporal sweep stability
  resetCharacterLocomotionFsm(rig, true);
  animateHumanoidRigCore(rig, { ...baseAnimInput, isGrounded: false, velY: 6.4, speed: 4.5, elapsedSec: 0 }, 1 / 60, grip);
  let prevFootY = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
  for (let i = 1; i <= 12; i++) {
    animateHumanoidRigCore(rig, { ...baseAnimInput, isGrounded: false, velY: 3.2 - i * 0.2, speed: 4.5, elapsedSec: i / 60 }, 1 / 60, grip);
    const curY = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
    assert.ok(Math.abs(curY - prevFootY) < 0.22, `jump IK multi-frame discontinuity detected: ${prevFootY} -> ${curY}`);
    prevFootY = curY;
  }
  const jumpFootL = soldier.leftFootBone!.getWorldPosition(new THREE.Vector3()).y;
  const jumpFootR = soldier.rightFootBone!.getWorldPosition(new THREE.Vector3()).y;
  assert.ok(jumpFootL > jumpFootR, `jump tuck should raise lead foot higher than trail foot (${jumpFootL} vs ${jumpFootR})`);
  checkLengthsAndFinite('13_jump_tuck');
});

test('Phase 2B.1 Mixer Stability: 10-minute continuous run, FPS/TPS scale recovery, resets, pause, and zero TPose', async () => {
  const assets = await loadTestAssets();
  const { rig, soldier } = createRealSoldierRig(assets);
  const baseLens = measureLegLengths(soldier);

  const grip = {
    leftHandTarget: new THREE.Vector3(-0.02, -0.02, -0.35),
    rightHandTarget: new THREE.Vector3(0.01, -0.04, -0.1),
  };

  // Verify embedded Soldier clips have zero unit [1,1,1] scale tracks after normalization
  for (const act of [soldier.idleAction, soldier.walkAction, soldier.runAction]) {
    const c = act.getClip();
    assert.ok(!isTposeClipName(c.name), `Never play TPose in gameplay (${c.name})`);
    const unitScales = c.tracks.filter((t) => t.name.endsWith('.scale') && Math.abs(t.values[0] - 1) < 1e-4);
    assert.equal(unitScales.length, 0, `${c.name} should have zero redundant unit scale tracks`);
  }

  // FPS <-> TPS toggle preserves hidden bone scales even across mixer ticks
  setFpsBodyRenderMode(rig as never, true, 0, 1.66);
  for (let i = 0; i < 12; i++) {
    animateHumanoidRigCore(rig, {
      speed: 4.95, isSprinting: false, isCrouching: false, isProne: false, isGrounded: true,
      isAiming: true, isReloading: false, isDead: false, aimPitch: 0, hitFlashTimer: 0, telegraphActive: false, elapsedSec: i / 60,
    }, 1 / 60, grip);
    assert.ok(soldier.headBone!.scale.x < 0.001, 'FPS headBone must remain hidden across mixer updates');
    assert.ok(soldier.leftArmBone!.scale.x < 0.001, 'FPS leftArmBone must remain hidden across mixer updates');
  }
  setFpsBodyRenderMode(rig as never, false, 0);
  assert.equal(soldier.headBone!.scale.x, 1, 'TPS transition must restore headBone scale=1');
  assert.equal(soldier.leftArmBone!.scale.x, 1, 'TPS transition must restore leftArmBone scale=1');

  // Simulated 10-minute (36,000 ticks @ 60Hz) stress test with rapid transitions & pauses
  const totalTicks = 36_000;
  for (let t = 0; t < totalTicks; t++) {
    const phase = Math.floor(t / 180) % 8;
    const isPausedTick = t >= 1000 && t < 1030;
    const dt = isPausedTick ? 0 : 1 / 60;
    const input = {
      speed: phase === 0 ? 0 : phase === 1 ? 2.0 : phase === 2 ? 4.95 : phase === 3 ? 7.45 : phase === 4 ? 2.8 : phase === 5 ? 0 : phase === 6 ? 7.8 : 1.2,
      isSprinting: phase === 3,
      isCrouching: phase === 4 || phase === 6,
      isProne: phase === 7,
      isSliding: phase === 6 && t % 180 < 25,
      isGrounded: phase !== 5 || t % 180 > 35,
      velY: phase === 5 && t % 180 < 20 ? 5.0 : phase === 5 && t % 180 <= 35 ? -4.5 : 0,
      isAiming: phase !== 3,
      isReloading: phase === 1 && t % 180 > 60 && t % 180 < 120,
      isDead: false,
      aimPitch: Math.sin(t * 0.02) * 0.15,
      hitFlashTimer: 0,
      telegraphActive: false,
      elapsedSec: t / 60,
    };
    animateHumanoidRigCore(rig, input, dt, grip);

    // Sample structural integrity every 1200 frames (every 20 simulated seconds)
    if (t % 1200 === 1199) {
      rig.root.updateMatrixWorld(true);
      const lens = measureLegLengths(soldier);
      assert.ok(Math.abs(lens.l1 - baseLens.l1) < 0.003, `tick ${t}: leg thigh length drifted`);
      assert.ok(Math.abs(lens.l2 - baseLens.l2) < 0.003, `tick ${t}: leg shin length drifted`);
      const hp = soldier.hipsBone!.getWorldPosition(new THREE.Vector3());
      const hd = soldier.headBone!.getWorldPosition(new THREE.Vector3());
      assertFiniteVec3(hp, `tick ${t} hips`);
      assertFiniteVec3(hd, `tick ${t} head`);
      assert.ok(hp.y > 0.05 && hp.y < 1.35, `tick ${t}: hips Y out of bounds (${hp.y})`);
    }
  }

  // Map-switch / mission restart FSM & skeleton reset recovery
  resetCharacterLocomotionFsm(rig, true);
  rig.root.updateMatrixWorld(true);
  assert.equal(soldier.modelRoot.position.y, 0);
  assert.equal(soldier.modelRoot.rotation.x, 0);
  assert.equal(rig.idleWeight, 1);
  assert.equal(rig.proneBlend, 0);
  const resetHead = soldier.headBone!.getWorldPosition(new THREE.Vector3());
  assert.ok(resetHead.y > 1.35, `reset must restore standing posture cleanly, got headY=${resetHead.y}`);
});

test('Phase 2B.1 Asset Manifest: all CC0 GLB clips load cleanly with zero root drift, zero scale tracks, and CREDITS.md present', async () => {
  const assets = await loadTestAssets();
  assert.ok(fs.existsSync(path.join(process.cwd(), 'public/animations/CREDITS.md')), 'public/animations/CREDITS.md must exist');
  const credits = fs.readFileSync(path.join(process.cwd(), 'public/animations/CREDITS.md'), 'utf8');
  assert.ok(credits.includes('CC0 1.0'), 'CREDITS.md must document CC0 1.0 license');

  const tmpScene = assets.soldierData.scene.clone();
  const v = new THREE.Vector3();

  for (const key of REQUIRED_CC0_CLIPS) {
    const clip = assets.clips.get(key)!;
    assert.ok(clip.duration > 0.1, `${key} duration must be > 0.1s`);
    const scaleTracks = clip.tracks.filter((t) => t.name.endsWith('.scale'));
    assert.equal(scaleTracks.length, 0, `${key}.glb must contain 0 redundant scale tracks`);

    for (const t of clip.tracks) {
      for (let i = 0; i < t.values.length; i++) {
        assert.ok(Number.isFinite(t.values[i]), `${key}.${t.name} has non-finite keyframe value`);
      }
    }

    // Ground contact & zero horizontal X/Z root-motion drift check on in-place locomotion clips
    if (key === 'jog' || key === 'sprint' || key === 'crouch_idle' || key === 'crouch_walk') {
      const mixer = new THREE.AnimationMixer(tmpScene);
      const act = mixer.clipAction(clip);
      act.play();
      let minFootY = Infinity;
      let maxHipXZ = 0;
      const footL = tmpScene.getObjectByName('mixamorigLeftFoot')!;
      const footR = tmpScene.getObjectByName('mixamorigRightFoot')!;
      const hips = tmpScene.getObjectByName('mixamorigHips')!;
      for (let s = 0; s <= 12; s++) {
        mixer.setTime((s / 12) * clip.duration);
        tmpScene.updateMatrixWorld(true);
        minFootY = Math.min(minFootY, footL.getWorldPosition(v).y, footR.getWorldPosition(v).y);
        hips.getWorldPosition(v);
        maxHipXZ = Math.max(maxHipXZ, Math.hypot(v.x, v.z));
      }
      assert.ok(minFootY >= 0.118, `${key} minFootY sank below ground: ${minFootY}`);
      assert.ok(maxHipXZ < 0.08, `${key} has excessive root-motion drift XZ=${maxHipXZ}`);
      mixer.stopAllAction();
    }
  }
});
