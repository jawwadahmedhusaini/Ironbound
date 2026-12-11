import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { EnemyArchetype, WeaponId } from './types';
import { resolveOptionalPublicAsset } from './duskAtmosphere';
import {
  LOCOMOTION_SECTORS,
  computeDirectionalFlinch,
  createEmptyLocomotionState,
  decomposeLocomotion8Way,
  selectMixerUpdateSteps,
  type LocomotionSector,
  type MixerScheduleEntry,
} from './animationMath';
import { computeEnemyHitCapsules, type EnemyHitCapsule } from './physics';
import {
  SOLDIER_CLIP_METRICS,
  computeFootPlacementPose,
  createInitialLocomotionFsmState,
  stepLocomotionFsm,
  type LocomotionFsmState,
} from './locomotionAnimFsm';
import {
  RagdollNodeId,
  buildDefaultRagdollPose,
  type RagdollBody,
  type RagdollPosePoints,
} from './ragdoll';

export interface CharacterGripPreset {
  leftHandTarget: THREE.Vector3;
  rightHandTarget: THREE.Vector3;
}

export interface CharacterSkeletonRig {
  modelRoot: THREE.Group;
  mixer: THREE.AnimationMixer;
  idleAction: THREE.AnimationAction;
  walkAction: THREE.AnimationAction;
  runAction: THREE.AnimationAction;
  jogAction?: THREE.AnimationAction | null;
  sprintAction?: THREE.AnimationAction | null;
  directionalActions?: Partial<Record<LocomotionSector, THREE.AnimationAction>>;
  directionalRunActions?: Partial<Record<LocomotionSector, THREE.AnimationAction>>;
  crouchIdleAction?: THREE.AnimationAction | null;
  crouchWalkAction?: THREE.AnimationAction | null;
  jumpStartAction?: THREE.AnimationAction | null;
  jumpLoopAction?: THREE.AnimationAction | null;
  jumpLandAction?: THREE.AnimationAction | null;
  reloadAction?: THREE.AnimationAction | null;
  flinchActions?: Partial<Record<'front' | 'back' | 'left' | 'right', THREE.AnimationAction>>;
  deathActions?: Partial<Record<'front' | 'back', THREE.AnimationAction>>;
  hipsBone: THREE.Object3D | null;
  spineBone: THREE.Object3D | null;
  spine2Bone: THREE.Object3D | null;
  neckBone: THREE.Object3D | null;
  headBone: THREE.Object3D | null;
  headTopBone: THREE.Object3D | null;
  rightShoulderBone: THREE.Object3D | null;
  rightHandBone: THREE.Object3D | null;
  rightArmBone: THREE.Object3D | null;
  rightForeArmBone: THREE.Object3D | null;
  leftShoulderBone: THREE.Object3D | null;
  leftHandBone: THREE.Object3D | null;
  leftArmBone: THREE.Object3D | null;
  leftForeArmBone: THREE.Object3D | null;
  leftUpLegBone: THREE.Object3D | null;
  leftLegBone: THREE.Object3D | null;
  leftFootBone: THREE.Object3D | null;
  rightUpLegBone: THREE.Object3D | null;
  rightLegBone: THREE.Object3D | null;
  rightFootBone: THREE.Object3D | null;
  flashMaterials: THREE.MeshStandardMaterial[];
}

export interface CharacterAnimatableRig {
  root: THREE.Group;
  proceduralGroup: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftArm: THREE.Group;
  leftForearm: THREE.Group;
  rightArm: THREE.Group;
  rightForearm: THREE.Group;
  leftLeg: THREE.Group;
  leftShin: THREE.Group;
  rightLeg: THREE.Group;
  rightShin: THREE.Group;
  weaponMount: THREE.Group;
  muzzleFlash: THREE.Group;
  telegraphGlint: THREE.Mesh;
  telegraphBeam: THREE.Mesh;
  hitFlashMeshes: THREE.Mesh[];
  soldier: CharacterSkeletonRig | null;
  soldierWeaponMount: THREE.Group | null;
  soldierMuzzleFlash: THREE.Group | null;
  walkPhase: number;
  recoilKick: number;
  reloadAnim: number;
  hurtFlinch: number;
  flinchPitch: number;
  flinchRoll: number;
  flinchYaw: number;
  deathProgress: number;
  deathDir: number;
  deathPitch: number;
  deathRoll: number;
  deathClipTriggered: boolean;
  crouchBlend: number;
  proneBlend: number;
  aimBlend: number;
  landSquash: number;
  idleWeight: number;
  walkWeight: number;
  runWeight: number;
  strafeBlend: number;
  fwdBlend: number;
  locomotionFsm: LocomotionFsmState;
  animatorId: string;
  droneRotors?: THREE.Object3D[];
  shieldMesh?: THREE.Object3D | null;
  headShadowProxy?: THREE.Object3D | null;
  fpsRenderLayerCache?: { fpsMode: boolean; hideNear: boolean };
  lastJumpPhase?: LocomotionFsmState['jumpPhase'];
}

export interface CharacterAnimInput {
  speed: number;
  isSprinting: boolean;
  isCrouching: boolean;
  isProne?: boolean;
  isGrounded: boolean;
  isAiming: boolean;
  isAds?: boolean;
  isReloading: boolean;
  isDead: boolean;
  aimPitch: number;
  hitFlashTimer: number;
  telegraphActive: boolean;
  weaponId?: WeaponId;
  reloadProgress?: number;
  leanAngle?: number;
  moveVelX?: number;
  moveVelZ?: number;
  facingYaw?: number;
  velY?: number;
  isSliding?: boolean;
  isVaulting?: boolean;
  vaultProgress?: number;
  landingImpactSpeed?: number;
  leftGroundY?: number;
  rightGroundY?: number;
  elapsedSec?: number;
  allowMixerUpdate?: boolean;
  mixerDt?: number;
  enemyOutlineColorHex?: number | null;
  ragdollActive?: boolean;
}

export type OptionalAnimationClipKey =
  | 'idle'
  | 'walk_fwd'
  | 'walk_back'
  | 'walk_left'
  | 'walk_right'
  | 'walk_fwd_left'
  | 'walk_fwd_right'
  | 'walk_back_left'
  | 'walk_back_right'
  | 'run_fwd'
  | 'run_back'
  | 'run_left'
  | 'run_right'
  | 'jog'
  | 'sprint'
  | 'crouch_idle'
  | 'crouch_walk'
  | 'jump_start'
  | 'jump_loop'
  | 'jump_land'
  | 'reload'
  | 'flinch_front'
  | 'flinch_back'
  | 'flinch_left'
  | 'flinch_right'
  | 'death_front'
  | 'death_back';

const OPTIONAL_CHARACTER_VARIANTS: readonly ('player' | EnemyArchetype)[] = [
  'player',
  'rifleman',
  'rusher',
  'heavy',
  'sniper',
  'shield',
  'breacher',
  'commander',
];

export const OPTIONAL_ANIMATION_KEYS: readonly OptionalAnimationClipKey[] = [
  'idle',
  'walk_fwd',
  'walk_back',
  'walk_left',
  'walk_right',
  'walk_fwd_left',
  'walk_fwd_right',
  'walk_back_left',
  'walk_back_right',
  'run_fwd',
  'run_back',
  'run_left',
  'run_right',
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
  'flinch_left',
  'flinch_right',
  'death_front',
  'death_back',
];

const SECTOR_TO_WALK_CLIP: Record<LocomotionSector, OptionalAnimationClipKey> = {
  fwd: 'walk_fwd',
  fwdRight: 'walk_fwd_right',
  right: 'walk_right',
  backRight: 'walk_back_right',
  back: 'walk_back',
  backLeft: 'walk_back_left',
  left: 'walk_left',
  fwdLeft: 'walk_fwd_left',
};

const SECTOR_TO_RUN_CLIP: Partial<Record<LocomotionSector, OptionalAnimationClipKey>> = {
  fwd: 'run_fwd',
  right: 'run_right',
  back: 'run_back',
  left: 'run_left',
};

// Pre-allocated scratch math objects for 2-Bone World-Space IK & 8-way blend (zero GC in hot loops)
const _ikA = new THREE.Vector3();
const _ikB = new THREE.Vector3();
const _ikC = new THREE.Vector3();
const _ikPole = new THREE.Vector3();
const _ikDir = new THREE.Vector3();
const _ikOrtho = new THREE.Vector3();
const _ikElbow = new THREE.Vector3();
const _ikCurDir = new THREE.Vector3();
const _ikDesDir = new THREE.Vector3();
const _ikDeltaQ = new THREE.Quaternion();
const _ikParentQ = new THREE.Quaternion();
const _ikSelfQ = new THREE.Quaternion();
const _ikRootRight = new THREE.Vector3();
const _ikRootUp = new THREE.Vector3();
const _ikRootBack = new THREE.Vector3();
const _ikTargetR = new THREE.Vector3();
const _ikTargetL = new THREE.Vector3();
const _ikReloadMagScratch = new THREE.Vector3(-0.03, -0.16, -0.06);
const _ikSaveUpperQ = new THREE.Quaternion();
const _ikSaveLowerQ = new THREE.Quaternion();
const _ikFootPosL = new THREE.Vector3();
const _ikFootPosR = new THREE.Vector3();
const _ikFootWorldQuatL = new THREE.Quaternion();
const _ikFootWorldQuatR = new THREE.Quaternion();
const _ikFootTargetL = new THREE.Vector3();
const _ikFootTargetR = new THREE.Vector3();
const _ikRootFwd = new THREE.Vector3();
const _ikKneePoleL = new THREE.Vector3();
const _ikKneePoleR = new THREE.Vector3();
const _ikClampedTarget = new THREE.Vector3();
const _ikFlipAxis = new THREE.Vector3();
const _wepEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _wepDesQ = new THREE.Quaternion();
const _wepWorldPos = new THREE.Vector3();
const _hipShiftLocal = new THREE.Vector3();
const _proneFootTargetL = new THREE.Vector3();
const _proneFootTargetR = new THREE.Vector3();
const _proneKneePoleL = new THREE.Vector3();
const _proneKneePoleR = new THREE.Vector3();
const _proneHipL = new THREE.Vector3();
const _proneHipR = new THREE.Vector3();
const _locoScratch = createEmptyLocomotionState();

let frameAnimMixerMs = 0;
let frameAnimIkMs = 0;
let frameAnimTotalMs = 0;

export function resetFrameAnimCpuTimings(): void {
  frameAnimMixerMs = 0;
  frameAnimIkMs = 0;
  frameAnimTotalMs = 0;
}

export function getFrameAnimCpuTimings(): {
  mixerMs: number;
  ikMs: number;
  totalMs: number;
} {
  return {
    mixerMs: frameAnimMixerMs,
    ikMs: frameAnimIkMs,
    totalMs: frameAnimTotalMs,
  };
}

export function isTposeClipName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return lower === 'tpose' || lower === 't-pose' || lower === 't_pose' || lower === 'a_tpose';
}

/**
 * Strips redundant `.scale` tracks whose keyframes are all unit `[1, 1, 1]` and whose
 * target bone rest scale is also `[1, 1, 1]`, preventing AnimationMixer from fighting
 * FPS hidden-bone scales or wasting CPU while preserving root `0.01` or non-unit tracks.
 */
export function filterRedundantScaleTracks(
  clip: THREE.AnimationClip,
  targetRoot?: THREE.Object3D | null,
): THREE.AnimationClip {
  const keptTracks: THREE.KeyframeTrack[] = [];
  for (let i = 0; i < clip.tracks.length; i++) {
    const track = clip.tracks[i];
    if (track.name.endsWith('.scale')) {
      const vals = track.values;
      let allUnit = vals.length >= 3;
      for (let j = 0; j < vals.length; j++) {
        if (Math.abs(vals[j] - 1) > 1e-4) {
          allUnit = false;
          break;
        }
      }
      if (allUnit) {
        let restIsUnit = true;
        if (targetRoot) {
          const boneName = track.name.slice(0, -'.scale'.length);
          const obj =
            targetRoot.getObjectByName(boneName) ??
            targetRoot.getObjectByName(boneName.replace(/mixamorig:/g, 'mixamorig')) ??
            targetRoot.getObjectByName(boneName.replace(/mixamorig(?!:)/g, 'mixamorig:'));
          if (obj) {
            const s = obj.scale;
            if (
              Math.abs(s.x - 1) > 1e-4 ||
              Math.abs(s.y - 1) > 1e-4 ||
              Math.abs(s.z - 1) > 1e-4
            ) {
              restIsUnit = false;
            }
          }
        }
        if (restIsUnit) {
          continue;
        }
      }
    }
    keptTracks.push(track);
  }
  const filtered = clip.clone();
  filtered.tracks = keptTracks;
  filtered.resetDuration();
  return filtered;
}

function setActionWeightFast(
  action: THREE.AnimationAction | null | undefined,
  weight: number,
): void {
  if (!action) return;
  if (weight <= 0.0005) {
    if (action.enabled) {
      action.setEffectiveWeight(0);
      action.enabled = false;
    }
  } else {
    if (!action.enabled) {
      action.enabled = true;
    }
    action.setEffectiveWeight(weight);
  }
}

export function resetCharacterLocomotionFsm(
  rig: CharacterAnimatableRig,
  grounded = true,
): void {
  const next = createInitialLocomotionFsmState();
  next.wasGrounded = grounded;
  rig.locomotionFsm = next;
  rig.lastJumpPhase = 'none';
  rig.crouchBlend = 0;
  rig.proneBlend = 0;
  rig.landSquash = 0;
  rig.idleWeight = 1;
  rig.walkWeight = 0;
  rig.runWeight = 0;
  rig.strafeBlend = 0;
  rig.fwdBlend = 0;
  rig.deathProgress = 0;
  rig.deathClipTriggered = false;

  const s = rig.soldier;
  if (s) {
    s.modelRoot.position.set(0, 0, 0);
    s.modelRoot.rotation.set(0, 0, 0);
    s.idleAction.enabled = true;
    s.idleAction.setEffectiveWeight(1).play();
    setActionWeightFast(s.walkAction, 0);
    setActionWeightFast(s.runAction, 0);
    setActionWeightFast(s.jogAction, 0);
    setActionWeightFast(s.sprintAction, 0);
    setActionWeightFast(s.crouchIdleAction, 0);
    setActionWeightFast(s.crouchWalkAction, 0);
    setActionWeightFast(s.jumpLoopAction, 0);
    if (s.jumpStartAction) {
      s.jumpStartAction.stop();
      setActionWeightFast(s.jumpStartAction, 0);
    }
    if (s.jumpLandAction) {
      s.jumpLandAction.stop();
      setActionWeightFast(s.jumpLandAction, 0);
    }
    setActionWeightFast(s.reloadAction, 0);
    if (s.directionalActions) {
      for (const sector of LOCOMOTION_SECTORS) {
        setActionWeightFast(s.directionalActions[sector], 0);
      }
    }
    if (s.directionalRunActions) {
      for (const sector of LOCOMOTION_SECTORS) {
        setActionWeightFast(s.directionalRunActions[sector], 0);
      }
    }
    s.mixer.update(0);
    rig.root.updateMatrixWorld(false);
    s.modelRoot.updateMatrixWorld(true);
  }
}

function updateBoneWorldChain3(
  upperBone: THREE.Object3D,
  lowerBone: THREE.Object3D,
  endBone: THREE.Object3D,
): void {
  if (lowerBone.parent === upperBone && endBone.parent === lowerBone && upperBone.parent) {
    upperBone.updateMatrix();
    upperBone.matrixWorld.multiplyMatrices(upperBone.parent.matrixWorld, upperBone.matrix);
    lowerBone.updateMatrix();
    lowerBone.matrixWorld.multiplyMatrices(upperBone.matrixWorld, lowerBone.matrix);
    endBone.updateMatrix();
    endBone.matrixWorld.multiplyMatrices(lowerBone.matrixWorld, endBone.matrix);
  } else {
    upperBone.updateWorldMatrix(false, true);
  }
}

function setQuaternionDeltaStable(
  curDir: THREE.Vector3,
  desDir: THREE.Vector3,
  fallbackAxis: THREE.Vector3,
  out: THREE.Quaternion,
): void {
  const dot = THREE.MathUtils.clamp(curDir.dot(desDir), -1, 1);
  if (dot < -0.9995) {
    _ikFlipAxis.copy(fallbackAxis);
    if (_ikFlipAxis.lengthSq() < 1e-6) {
      _ikFlipAxis.set(1, 0, 0);
    }
    _ikFlipAxis.normalize();
    out.setFromAxisAngle(_ikFlipAxis, Math.PI);
  } else {
    out.setFromUnitVectors(curDir, desDir);
  }
}

function rotateBoneAroundWorldAxis(
  bone: THREE.Object3D | null,
  worldAxis: THREE.Vector3,
  angleRad: number,
): void {
  if (!bone || !bone.parent || Math.abs(angleRad) < 1e-5) return;
  bone.parent.updateMatrixWorld(false);
  bone.updateMatrix();
  bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
  _ikDeltaQ.setFromAxisAngle(worldAxis, angleRad);
  bone.parent.getWorldQuaternion(_ikParentQ);
  bone.getWorldQuaternion(_ikSelfQ);
  _ikSelfQ.premultiply(_ikDeltaQ);
  bone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ).normalize();
  bone.updateMatrixWorld(true);
}

function translateBoneWorldOffset(
  bone: THREE.Object3D | null,
  dx: number,
  dy: number,
  dz: number,
): void {
  if (!bone || !bone.parent) return;
  if (Math.abs(dx) < 1e-5 && Math.abs(dy) < 1e-5 && Math.abs(dz) < 1e-5) return;
  bone.parent.updateMatrixWorld(false);
  bone.updateMatrix();
  bone.matrixWorld.multiplyMatrices(bone.parent.matrixWorld, bone.matrix);
  bone.getWorldPosition(_ikA);
  _hipShiftLocal.set(_ikA.x + dx, _ikA.y + dy, _ikA.z + dz);
  bone.parent.worldToLocal(_hipShiftLocal);
  bone.position.copy(_hipShiftLocal);
  bone.updateMatrixWorld(true);
}

export function solveTwoBoneIK(
  upperBone: THREE.Object3D | null,
  lowerBone: THREE.Object3D | null,
  endBone: THREE.Object3D | null,
  targetWorld: THREE.Vector3,
  poleWorldDir: THREE.Vector3,
  weight: number,
): void {
  if (!upperBone || !lowerBone || !endBone || weight <= 0.001) return;
  if (!upperBone.parent) return;

  _ikSaveUpperQ.copy(upperBone.quaternion);
  _ikSaveLowerQ.copy(lowerBone.quaternion);

  // Parent chain is already world-updated by caller; update only the 3 IK bones cleanly
  upperBone.parent.updateMatrixWorld(false);
  updateBoneWorldChain3(upperBone, lowerBone, endBone);
  upperBone.getWorldPosition(_ikA);
  lowerBone.getWorldPosition(_ikB);
  endBone.getWorldPosition(_ikC);

  const len1 = _ikA.distanceTo(_ikB);
  const len2 = _ikB.distanceTo(_ikC);
  if (len1 < 0.01 || len2 < 0.01) return;

  _ikDir.subVectors(targetWorld, _ikA);
  const rawDist = _ikDir.length();
  const minDist = Math.abs(len1 - len2) + 0.025;
  const maxDist = len1 + len2 - 0.012;
  const d = THREE.MathUtils.clamp(rawDist, minDist, Math.max(minDist, maxDist));

  if (rawDist < 1e-4) {
    // Degenerate zero-length target: collapse limb cleanly along rest limb or downward axis
    _ikDir.subVectors(_ikC, _ikA);
    if (_ikDir.lengthSq() < 1e-6) {
      _ikDir.set(0, -1, 0);
    } else {
      _ikDir.normalize();
    }
  } else {
    _ikDir.multiplyScalar(1 / rawDist);
  }

  _ikClampedTarget.copy(_ikA).addScaledVector(_ikDir, d);

  // Law of cosines for mid-joint projection & perpendicular bend height
  const cosAngle = THREE.MathUtils.clamp(
    (len1 * len1 + d * d - len2 * len2) / (2 * len1 * d),
    -0.999,
    0.999,
  );
  const proj = len1 * cosAngle;
  const height = Math.sqrt(Math.max(0, len1 * len1 - proj * proj));

  // Orthonormalize pole direction relative to shoulder->target axis with collinear fallbacks
  _ikOrtho.copy(poleWorldDir).addScaledVector(_ikDir, -poleWorldDir.dot(_ikDir));
  if (_ikOrtho.lengthSq() < 1e-5) {
    _ikOrtho.set(0, 0, -1).addScaledVector(_ikDir, _ikDir.z);
  }
  if (_ikOrtho.lengthSq() < 1e-5) {
    _ikOrtho.set(1, 0, 0).addScaledVector(_ikDir, -_ikDir.x);
  }
  if (_ikOrtho.lengthSq() < 1e-5) {
    _ikOrtho.set(0, -1, 0).addScaledVector(_ikDir, _ikDir.y);
  }
  _ikOrtho.normalize();

  _ikElbow.copy(_ikA).addScaledVector(_ikDir, proj).addScaledVector(_ikOrtho, height);

  // 1. Align upper bone toward computed mid-joint position
  _ikCurDir.subVectors(_ikB, _ikA);
  if (_ikCurDir.lengthSq() < 1e-8) return;
  _ikCurDir.normalize();
  _ikDesDir.subVectors(_ikElbow, _ikA);
  if (_ikDesDir.lengthSq() < 1e-8) return;
  _ikDesDir.normalize();
  setQuaternionDeltaStable(_ikCurDir, _ikDesDir, _ikOrtho, _ikDeltaQ);
  upperBone.parent.getWorldQuaternion(_ikParentQ);
  upperBone.getWorldQuaternion(_ikSelfQ);
  _ikSelfQ.premultiply(_ikDeltaQ);
  upperBone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ).normalize();
  updateBoneWorldChain3(upperBone, lowerBone, endBone);

  // 2. Align lower bone toward clamped target position
  lowerBone.getWorldPosition(_ikB);
  endBone.getWorldPosition(_ikC);
  _ikCurDir.subVectors(_ikC, _ikB);
  _ikDesDir.subVectors(_ikClampedTarget, _ikB);
  if (_ikCurDir.lengthSq() > 1e-6 && _ikDesDir.lengthSq() > 1e-6) {
    _ikCurDir.normalize();
    _ikDesDir.normalize();
    setQuaternionDeltaStable(_ikCurDir, _ikDesDir, _ikOrtho, _ikDeltaQ);
    upperBone.getWorldQuaternion(_ikParentQ);
    lowerBone.getWorldQuaternion(_ikSelfQ);
    _ikSelfQ.premultiply(_ikDeltaQ);
    lowerBone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ).normalize();
  }

  if (weight < 0.999) {
    _ikDeltaQ.copy(upperBone.quaternion);
    upperBone.quaternion.slerpQuaternions(_ikSaveUpperQ, _ikDeltaQ, weight);
    _ikDeltaQ.copy(lowerBone.quaternion);
    lowerBone.quaternion.slerpQuaternions(_ikSaveLowerQ, _ikDeltaQ, weight);
  }
  updateBoneWorldChain3(upperBone, lowerBone, endBone);
}

function findBone(root: THREE.Object3D, candidates: readonly string[]): THREE.Object3D | null {
  for (let i = 0; i < candidates.length; i++) {
    const found = root.getObjectByName(candidates[i]);
    if (found) return found;
  }
  return null;
}

function normalizeClipTracksForSkeleton(
  clip: THREE.AnimationClip,
  targetSkeletonHasColon: boolean,
  targetRoot?: THREE.Object3D | null,
): THREE.AnimationClip {
  const filtered = filterRedundantScaleTracks(clip, targetRoot);
  for (let i = 0; i < filtered.tracks.length; i++) {
    const track = filtered.tracks[i];
    if (!targetSkeletonHasColon && track.name.includes('mixamorig:')) {
      track.name = track.name.replace(/mixamorig:/g, 'mixamorig');
    } else if (targetSkeletonHasColon && track.name.includes('mixamorig') && !track.name.includes('mixamorig:')) {
      track.name = track.name.replace(/mixamorig(?!:)/g, 'mixamorig:');
    }
  }
  return filtered;
}

export interface MixerSlotPlan {
  shouldUpdate: boolean;
  stepDt: number;
}

/**
 * Coordinates distance-throttled skeletal AnimationMixer updates (max 8 full-rate per frame)
 * with zero per-frame object allocations in the hot update loop.
 */
export class MixerScheduler {
  private entries: MixerScheduleEntry[] = [];
  private accumById = new Map<string, number>();
  private planById = new Map<string, MixerSlotPlan>();
  private seenIds = new Set<string>();
  private frameIndex = 0;

  public schedule(
    refX: number,
    refY: number,
    refZ: number,
    rigs: readonly { id: string; x: number; y: number; z: number }[],
    frameDt: number,
    maxFullRate = 8,
  ): ReadonlyMap<string, MixerSlotPlan> {
    this.seenIds.clear();

    // Grow entry pool only if needed
    while (this.entries.length < rigs.length) {
      this.entries.push({ id: '', distSq: 0, accumulatedDt: 0 });
    }
    this.entries.length = rigs.length;

    for (let i = 0; i < rigs.length; i++) {
      const r = rigs[i];
      const dx = r.x - refX;
      const dy = r.y - refY;
      const dz = r.z - refZ;
      const entry = this.entries[i];
      entry.id = r.id;
      entry.distSq = dx * dx + dy * dy + dz * dz;
      entry.accumulatedDt = this.accumById.get(r.id) ?? 0;
      this.seenIds.add(r.id);
    }

    // Prune despawned IDs
    for (const key of this.accumById.keys()) {
      if (!this.seenIds.has(key)) {
        this.accumById.delete(key);
        this.planById.delete(key);
      }
    }

    const decisions = selectMixerUpdateSteps(
      this.entries,
      frameDt,
      maxFullRate,
      this.frameIndex++,
    );

    for (let i = 0; i < decisions.length; i++) {
      const d = decisions[i];
      this.accumById.set(d.id, d.nextAccumulatedDt);
      let slot = this.planById.get(d.id);
      if (!slot) {
        slot = { shouldUpdate: d.shouldUpdate, stepDt: d.stepDt };
        this.planById.set(d.id, slot);
      } else {
        slot.shouldUpdate = d.shouldUpdate;
        slot.stepDt = d.stepDt;
      }
    }

    return this.planById;
  }

  public clear(): void {
    this.entries.length = 0;
    this.accumById.clear();
    this.planById.clear();
    this.seenIds.clear();
    this.frameIndex = 0;
  }
}

export interface CharacterModelData {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export class CharacterAnimator {
  private gltfLoader = new GLTFLoader();
  private fbxLoader: FBXLoader | null = null;
  private loadingManager: THREE.LoadingManager | undefined;
  private ktx2Loader: KTX2Loader | null = null;
  private meshoptDecoder: unknown = null;
  private characterModels = new Map<'player' | EnemyArchetype, CharacterModelData>();
  private fallbackSoldier: CharacterModelData | null = null;
  private sharedClipBank = new Map<OptionalAnimationClipKey, THREE.AnimationClip>();
  private normalizedClipCache = new Map<string, THREE.AnimationClip>();
  private sharedKitGeos: THREE.BufferGeometry[] = [];
  private unitBoxGeo: THREE.BoxGeometry | null = null;
  private unitCylGeo: THREE.CylinderGeometry | null = null;
  private disposed = false;

  private getUnitBoxGeo(): THREE.BoxGeometry {
    if (!this.unitBoxGeo) {
      this.unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
      this.sharedKitGeos.push(this.unitBoxGeo);
    }
    return this.unitBoxGeo;
  }

  private getUnitCylGeo(): THREE.CylinderGeometry {
    if (!this.unitCylGeo) {
      this.unitCylGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10);
      this.sharedKitGeos.push(this.unitCylGeo);
    }
    return this.unitCylGeo;
  }

  public setLoadingManager(manager: THREE.LoadingManager): void {
    this.loadingManager = manager;
    this.gltfLoader = new GLTFLoader(manager);
    this.applyDecodersToLoader();
    if (this.fbxLoader) {
      this.fbxLoader = new FBXLoader(manager);
    }
  }

  public setDecoders(ktx2Loader: KTX2Loader | null, meshoptDecoder: unknown): void {
    this.ktx2Loader = ktx2Loader;
    this.meshoptDecoder = meshoptDecoder;
    this.applyDecodersToLoader();
  }

  private applyDecodersToLoader(): void {
    if (this.ktx2Loader) {
      this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    }
    if (this.meshoptDecoder) {
      this.gltfLoader.setMeshoptDecoder(this.meshoptDecoder as never);
    }
  }

  private getFbxLoader(): FBXLoader {
    if (!this.fbxLoader) {
      this.fbxLoader = new FBXLoader(this.loadingManager);
    }
    return this.fbxLoader;
  }

  public setFallbackSoldier(soldier: CharacterModelData | null): void {
    this.fallbackSoldier = soldier;
  }

  public hasAnyCharacterRig(): boolean {
    return this.fallbackSoldier !== null || this.characterModels.size > 0;
  }

  public async preloadOptionalAssets(): Promise<void> {
    const tasks: Promise<void>[] = [];

    for (const variant of OPTIONAL_CHARACTER_VARIANTS) {
      const glbUrl = resolveOptionalPublicAsset(`/models/characters/${variant}.glb`, '');
      const fbxUrl = glbUrl ? '' : resolveOptionalPublicAsset(`/models/characters/${variant}.fbx`, '');
      const url = glbUrl || fbxUrl;
      if (!url) continue;

      tasks.push(
        this.loadCharacterAssetSafe(url).then((data) => {
          if (data && !this.disposed) {
            this.characterModels.set(variant, data);
          }
        }),
      );
    }

    for (const clipKey of OPTIONAL_ANIMATION_KEYS) {
      const glbUrl = resolveOptionalPublicAsset(`/animations/${clipKey}.glb`, '');
      const fbxUrl = glbUrl ? '' : resolveOptionalPublicAsset(`/animations/${clipKey}.fbx`, '');
      const url = glbUrl || fbxUrl;
      if (!url) continue;

      tasks.push(
        this.loadClipAssetSafe(url, clipKey).then((clip) => {
          if (clip && !this.disposed) {
            this.sharedClipBank.set(clipKey, clip);
          }
        }),
      );
    }

    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  private async loadCharacterAssetSafe(url: string): Promise<CharacterModelData | null> {
    try {
      if (url.toLowerCase().endsWith('.fbx')) {
        const group = await this.getFbxLoader().loadAsync(url);
        if (this.disposed) return null;
        // Standard Mixamo FBX imports in centimeters; normalize to meters if oversized
        const box = new THREE.Box3().setFromObject(group);
        const h = box.max.y - box.min.y;
        if (h > 10) {
          group.scale.setScalar(0.01);
        }
        group.traverse((obj) => {
          const m = obj as THREE.Mesh;
          if (m.isMesh) {
            m.castShadow = true;
            m.receiveShadow = true;
            m.frustumCulled = false;
          }
        });
        return { scene: group, animations: group.animations ?? [] };
      }

      const gltf: GLTF = await this.gltfLoader.loadAsync(url);
      if (this.disposed) return null;
      gltf.scene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true;
          m.receiveShadow = true;
          m.frustumCulled = false;
        }
      });
      return { scene: gltf.scene, animations: gltf.animations ?? [] };
    } catch {
      return null;
    }
  }

  private async loadClipAssetSafe(
    url: string,
    clipKey: OptionalAnimationClipKey,
  ): Promise<THREE.AnimationClip | null> {
    try {
      if (url.toLowerCase().endsWith('.fbx')) {
        const group = await this.getFbxLoader().loadAsync(url);
        const clip = group.animations?.[0];
        if (!clip) return null;
        const normalized = clip.clone();
        normalized.name = clipKey;
        return normalized;
      }
      const gltf = await this.gltfLoader.loadAsync(url);
      const clip = gltf.animations?.find((c) => !isTposeClipName(c.name)) ?? gltf.animations?.[0];
      if (!clip) return null;
      const normalized = filterRedundantScaleTracks(clip);
      normalized.name = clipKey;
      return normalized;
    } catch {
      return null;
    }
  }

  public instantiateCharacter(variant: 'player' | EnemyArchetype): CharacterSkeletonRig | null {
    const source = this.characterModels.get(variant) ?? this.fallbackSoldier;
    if (!source) return null;

    const modelRoot = SkeletonUtils.clone(source.scene) as THREE.Group;
    const flashMaterials: THREE.MeshStandardMaterial[] = [];

    const bodyTint =
      variant === 'player'
        ? new THREE.Color(0x9cb29e)
        : variant === 'rusher'
          ? new THREE.Color(0xb87670)
          : variant === 'heavy'
            ? new THREE.Color(0x6e7580)
            : variant === 'sniper'
              ? new THREE.Color(0x5b6b52)
              : variant === 'shield'
                ? new THREE.Color(0x4c5a70)
                : variant === 'breacher'
                  ? new THREE.Color(0xa65f44)
                  : variant === 'commander'
                    ? new THREE.Color(0x4a3030)
                    : new THREE.Color(0xc2b294);

    const visorEmissive =
      variant === 'player'
        ? 0x0e4466
        : variant === 'rusher'
          ? 0x8a140e
          : variant === 'heavy'
            ? 0x8a4808
            : variant === 'sniper'
              ? 0x16a34a
              : variant === 'shield'
                ? 0x0284c7
                : variant === 'breacher'
                  ? 0xea580c
                  : variant === 'commander'
                    ? 0xdc2626
                    : 0x5c3c0e;

    modelRoot.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;

      if (m.material) {
        const cloned = (m.material as THREE.MeshStandardMaterial).clone();
        const matName = (cloned.name || '').toLowerCase();
        if (matName.includes('visor') || obj.name.toLowerCase().includes('visor')) {
          cloned.emissive.setHex(visorEmissive);
          cloned.emissiveIntensity = variant === 'player' ? 0.5 : 1.15;
          cloned.roughness = 0.14;
          cloned.metalness = 0.85;
          cloned.envMapIntensity = 1.35;
        } else if (this.characterModels.has(variant)) {
          // Preserve custom character albedo textures while allowing hit flash
          cloned.envMapIntensity = 0.88;
          flashMaterials.push(cloned);
        } else {
          cloned.color.multiply(bodyTint);
          cloned.roughness = Math.min(0.86, cloned.roughness + 0.1);
          cloned.envMapIntensity = 0.85;
          flashMaterials.push(cloned);
        }
        m.material = cloned;
      }
    });

    if (variant === 'heavy') {
      modelRoot.scale.multiplyScalar(1.12);
    } else if (variant === 'commander') {
      modelRoot.scale.multiplyScalar(1.16);
    }

    const hipsBone = findBone(modelRoot, ['mixamorigHips', 'mixamorig:Hips', 'Hips']);
    const spineBone = findBone(modelRoot, ['mixamorigSpine1', 'mixamorig:Spine1', 'Spine1', 'Spine']);
    const spine2Bone = findBone(modelRoot, ['mixamorigSpine2', 'mixamorig:Spine2', 'Spine2', 'Chest']);
    const neckBone = findBone(modelRoot, ['mixamorigNeck', 'mixamorig:Neck', 'Neck']);
    const headBone = findBone(modelRoot, ['mixamorigHead', 'mixamorig:Head', 'Head']);
    const headTopBone = findBone(modelRoot, [
      'mixamorigHeadTop_End',
      'mixamorig:HeadTop_End',
      'HeadTop_End',
    ]);
    const rightShoulderBone = findBone(modelRoot, [
      'mixamorigRightShoulder',
      'mixamorig:RightShoulder',
      'RightShoulder',
      'RightClavicle',
    ]);
    const rightHandBone = findBone(modelRoot, ['mixamorigRightHand', 'mixamorig:RightHand', 'RightHand']);
    const rightArmBone = findBone(modelRoot, ['mixamorigRightArm', 'mixamorig:RightArm', 'RightArm', 'RightUpperArm']);
    const rightForeArmBone = findBone(modelRoot, [
      'mixamorigRightForeArm',
      'mixamorig:RightForeArm',
      'RightForeArm',
      'RightLowerArm',
    ]);
    const leftShoulderBone = findBone(modelRoot, [
      'mixamorigLeftShoulder',
      'mixamorig:LeftShoulder',
      'LeftShoulder',
      'LeftClavicle',
    ]);
    const leftHandBone = findBone(modelRoot, ['mixamorigLeftHand', 'mixamorig:LeftHand', 'LeftHand']);
    const leftArmBone = findBone(modelRoot, ['mixamorigLeftArm', 'mixamorig:LeftArm', 'LeftArm', 'LeftUpperArm']);
    const leftForeArmBone = findBone(modelRoot, [
      'mixamorigLeftForeArm',
      'mixamorig:LeftForeArm',
      'LeftForeArm',
      'LeftLowerArm',
    ]);
    const leftUpLegBone = findBone(modelRoot, ['mixamorigLeftUpLeg', 'mixamorig:LeftUpLeg', 'LeftUpLeg', 'LeftThigh']);
    const leftLegBone = findBone(modelRoot, ['mixamorigLeftLeg', 'mixamorig:LeftLeg', 'LeftLeg', 'LeftShin']);
    const leftFootBone = findBone(modelRoot, ['mixamorigLeftFoot', 'mixamorig:LeftFoot', 'LeftFoot']);
    const rightUpLegBone = findBone(modelRoot, ['mixamorigRightUpLeg', 'mixamorig:RightUpLeg', 'RightUpLeg', 'RightThigh']);
    const rightLegBone = findBone(modelRoot, ['mixamorigRightLeg', 'mixamorig:RightLeg', 'RightLeg', 'RightShin']);
    const rightFootBone = findBone(modelRoot, ['mixamorigRightFoot', 'mixamorig:RightFoot', 'RightFoot']);

    this.attachArchetypeTacticalKit(variant, modelRoot, headBone, spine2Bone, flashMaterials);

    const skeletonUsesColon = (hipsBone?.name ?? '').includes(':');
    const mixer = new THREE.AnimationMixer(modelRoot);
    const clips = source.animations.filter((c) => !isTposeClipName(c.name));

    const getNormalizedClipCached = (clip: THREE.AnimationClip): THREE.AnimationClip => {
      const cacheKey = `${clip.uuid}:${skeletonUsesColon ? 1 : 0}`;
      let cached = this.normalizedClipCache.get(cacheKey);
      if (!cached) {
        cached = normalizeClipTracksForSkeleton(clip, skeletonUsesColon, modelRoot);
        this.normalizedClipCache.set(cacheKey, cached);
      }
      return cached;
    };

    const getClip = (key: OptionalAnimationClipKey, fallbackNames: string[]): THREE.AnimationClip | null => {
      const bankClip = this.sharedClipBank.get(key);
      if (bankClip) {
        return getNormalizedClipCached(bankClip);
      }
      for (const n of fallbackNames) {
        const found = clips.find((c) => c.name.toLowerCase() === n.toLowerCase());
        if (found) return getNormalizedClipCached(found);
      }
      return null;
    };

    const idleClip = getClip('idle', ['Idle', 'idle']) ?? (clips[0] ? getNormalizedClipCached(clips[0]) : source.animations[0]);
    const walkClip = getClip('walk_fwd', ['Walk', 'walk', 'walk_fwd']) ?? idleClip;
    const runClip = getClip('run_fwd', ['Run', 'run', 'run_fwd']) ?? walkClip;

    const idleAction = mixer.clipAction(idleClip);
    const walkAction = mixer.clipAction(walkClip);
    const runAction = mixer.clipAction(runClip);

    idleAction.enabled = true;
    walkAction.enabled = true;
    runAction.enabled = true;
    idleAction.setEffectiveWeight(1);
    walkAction.setEffectiveWeight(0);
    runAction.setEffectiveWeight(0);
    idleAction.play();
    walkAction.play();
    runAction.play();
    mixer.update(0.016);
    modelRoot.updateMatrixWorld(true);

    // Optional 8-way directional locomotion clips if dropped into /public/animations/
    const directionalActions: Partial<Record<LocomotionSector, THREE.AnimationAction>> = {};
    const directionalRunActions: Partial<Record<LocomotionSector, THREE.AnimationAction>> = {};
    for (const sector of LOCOMOTION_SECTORS) {
      const walkBankClip = this.sharedClipBank.get(SECTOR_TO_WALK_CLIP[sector]);
      if (walkBankClip) {
        const action = mixer.clipAction(getNormalizedClipCached(walkBankClip));
        action.enabled = true;
        action.setEffectiveWeight(0);
        action.play();
        directionalActions[sector] = action;
      }
      const runKey = SECTOR_TO_RUN_CLIP[sector];
      if (runKey) {
        const runBankClip = this.sharedClipBank.get(runKey);
        if (runBankClip) {
          const action = mixer.clipAction(getNormalizedClipCached(runBankClip));
          action.enabled = true;
          action.setEffectiveWeight(0);
          action.play();
          directionalRunActions[sector] = action;
        }
      }
    }

    const bindOptionalClip = (key: OptionalAnimationClipKey, loopOnce = false): THREE.AnimationAction | null => {
      const bankClip = this.sharedClipBank.get(key);
      if (!bankClip) return null;
      const action = mixer.clipAction(getNormalizedClipCached(bankClip));
      if (loopOnce) {
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        action.enabled = true;
        action.setEffectiveWeight(0);
      } else {
        action.enabled = true;
        action.setEffectiveWeight(0);
        action.play();
      }
      return action;
    };

    const flinchActions: Partial<Record<'front' | 'back' | 'left' | 'right', THREE.AnimationAction>> = {};
    const fFront = bindOptionalClip('flinch_front', true);
    const fBack = bindOptionalClip('flinch_back', true);
    const fLeft = bindOptionalClip('flinch_left', true);
    const fRight = bindOptionalClip('flinch_right', true);
    if (fFront) flinchActions.front = fFront;
    if (fBack) flinchActions.back = fBack;
    if (fLeft) flinchActions.left = fLeft;
    if (fRight) flinchActions.right = fRight;

    const deathActions: Partial<Record<'front' | 'back', THREE.AnimationAction>> = {};
    const dFront = bindOptionalClip('death_front', true);
    const dBack = bindOptionalClip('death_back', true);
    if (dFront) deathActions.front = dFront;
    if (dBack) deathActions.back = dBack;

    return {
      modelRoot,
      mixer,
      idleAction,
      walkAction,
      runAction,
      jogAction: bindOptionalClip('jog'),
      sprintAction: bindOptionalClip('sprint'),
      directionalActions: Object.keys(directionalActions).length > 0 ? directionalActions : undefined,
      directionalRunActions: Object.keys(directionalRunActions).length > 0 ? directionalRunActions : undefined,
      crouchIdleAction: bindOptionalClip('crouch_idle'),
      crouchWalkAction: bindOptionalClip('crouch_walk'),
      jumpStartAction: bindOptionalClip('jump_start', true),
      jumpLoopAction: bindOptionalClip('jump_loop'),
      jumpLandAction: bindOptionalClip('jump_land', true),
      reloadAction: bindOptionalClip('reload'),
      flinchActions: Object.keys(flinchActions).length > 0 ? flinchActions : undefined,
      deathActions: Object.keys(deathActions).length > 0 ? deathActions : undefined,
      hipsBone,
      spineBone,
      spine2Bone,
      neckBone,
      headBone,
      headTopBone,
      rightShoulderBone,
      rightHandBone,
      rightArmBone,
      rightForeArmBone,
      leftShoulderBone,
      leftHandBone,
      leftArmBone,
      leftForeArmBone,
      leftUpLegBone,
      leftLegBone,
      leftFootBone,
      rightUpLegBone,
      rightLegBone,
      rightFootBone,
      flashMaterials,
    };
  }

  private attachArchetypeTacticalKit(
    variant: 'player' | EnemyArchetype,
    modelRoot: THREE.Group,
    headBone: THREE.Object3D | null,
    spine2Bone: THREE.Object3D | null,
    flashMaterials: THREE.MeshStandardMaterial[],
  ): void {
    if (!headBone && !spine2Bone) return;

    modelRoot.updateMatrixWorld(true);
    const unitBox = this.getUnitBoxGeo();
    const unitCyl = this.getUnitCylGeo();

    const gearColor =
      variant === 'player'
        ? 0x26313a
        : variant === 'commander'
          ? 0x2d1b1d
          : variant === 'heavy'
            ? 0x23272e
            : variant === 'sniper'
              ? 0x35402e
              : variant === 'shield'
                ? 0x1e2c3d
                : variant === 'breacher'
                  ? 0x3a241b
                  : variant === 'rusher'
                    ? 0x352222
                    : 0x32342c;

    const gearMat = new THREE.MeshStandardMaterial({
      color: gearColor,
      roughness: 0.72,
      metalness: variant === 'commander' || variant === 'heavy' || variant === 'shield' ? 0.34 : 0.16,
      envMapIntensity: 0.9,
    });
    flashMaterials.push(gearMat);

    const addPart = (
      parent: THREE.Group,
      kind: 'box' | 'cyl',
      sx: number,
      sy: number,
      sz: number,
      px: number,
      py: number,
      pz: number,
      mat: THREE.Material = gearMat,
      rx = 0,
      ry = 0,
      rz = 0,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(kind === 'cyl' ? unitCyl : unitBox, mat);
      m.scale.set(sx, sy, sz);
      m.position.set(px, py, pz);
      m.rotation.set(rx, ry, rz);
      m.castShadow = true;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };

    const probeBone = spine2Bone ?? headBone!;
    const worldScale = new THREE.Vector3();
    probeBone.getWorldScale(worldScale);
    const rootScale = modelRoot.scale.x || 1;
    // Compensate Mixamo 0.01 cm hierarchy back into local meters
    const boneUnitsPerMeter = Math.abs(worldScale.x / rootScale) < 0.05 ? 100 : 1;

    if (spine2Bone) {
      const spineKit = new THREE.Group();
      spineKit.name = `tactical_spine_kit_${variant}`;
      spineKit.scale.setScalar(boneUnitsPerMeter);
      spine2Bone.add(spineKit);

      // Comms whip antenna & chest mag/comms rig differentiating units cleanly in TPS & mid-range combat
      if (variant === 'player' || variant === 'commander' || variant === 'rifleman') {
        addPart(spineKit, 'box', 0.055, 0.1, 0.04, 0.105, 0.04, -0.13);
        addPart(spineKit, 'cyl', 0.008, 0.24, 0.008, 0.115, 0.21, -0.135);
      }

      if (variant === 'heavy' || variant === 'commander') {
        // Ballistic neck collar & armored pauldrons
        addPart(spineKit, 'cyl', 0.32, 0.09, 0.29, 0, 0.16, 0.01);
        addPart(spineKit, 'box', 0.1, 0.13, 0.16, -0.21, 0.1, 0.01, gearMat, 0, 0, 0.18);
        addPart(spineKit, 'box', 0.1, 0.13, 0.16, 0.21, 0.1, 0.01, gearMat, 0, 0, -0.18);
        addPart(spineKit, 'box', 0.24, 0.28, 0.09, 0, 0.02, -0.16);
      }

      if (variant === 'commander') {
        const brassMat = new THREE.MeshStandardMaterial({
          color: 0xd4a448,
          roughness: 0.28,
          metalness: 0.88,
          envMapIntensity: 1.25,
        });
        flashMaterials.push(brassMat);
        addPart(spineKit, 'box', 0.32, 0.032, 0.28, 0, 0.125, 0.015, brassMat);
      } else if (variant === 'breacher') {
        const canisterMat = new THREE.MeshStandardMaterial({
          color: 0xf97316,
          emissive: 0x9a3412,
          emissiveIntensity: 0.65,
          roughness: 0.35,
          metalness: 0.4,
        });
        addPart(spineKit, 'cyl', 0.045, 0.12, 0.045, -0.08, 0.04, 0.15, canisterMat);
        addPart(spineKit, 'cyl', 0.045, 0.12, 0.045, 0.08, 0.04, 0.15, canisterMat);
        addPart(spineKit, 'cyl', 0.08, 0.34, 0.08, 0, 0.04, -0.15, gearMat, 0, 0, 0.38);
      } else if (variant === 'sniper') {
        // Recon scrim shoulder pads & rear spotting pack
        addPart(spineKit, 'box', 0.15, 0.06, 0.2, -0.17, 0.13, -0.01, gearMat, 0, 0, 0.15);
        addPart(spineKit, 'box', 0.15, 0.06, 0.2, 0.17, 0.13, -0.01, gearMat, 0, 0, -0.15);
        addPart(spineKit, 'cyl', 0.22, 0.08, 0.08, 0, 0.14, -0.16, gearMat, 0, 0, Math.PI / 2);
      } else if (variant === 'rusher') {
        addPart(spineKit, 'box', 0.24, 0.12, 0.05, 0, -0.01, 0.145);
      }
    }

    if (headBone) {
      const headKit = new THREE.Group();
      headKit.name = `tactical_head_kit_${variant}`;
      headKit.scale.setScalar(boneUnitsPerMeter);
      headBone.add(headKit);

      if (variant === 'player') {
        // Compact helmet NVG mount & raised monocular lens
        addPart(headKit, 'box', 0.052, 0.045, 0.032, 0, 0.17, 0.12);
        addPart(headKit, 'cyl', 0.034, 0.075, 0.034, 0.025, 0.205, 0.135, gearMat, -0.95, 0, 0);
      } else if (variant === 'commander') {
        // Dual-tube panoramic NVG mount + commander gold helmet crest
        const brassMat = new THREE.MeshStandardMaterial({
          color: 0xd4a448,
          roughness: 0.26,
          metalness: 0.9,
        });
        flashMaterials.push(brassMat);
        addPart(headKit, 'box', 0.06, 0.045, 0.22, 0, 0.23, 0.0, brassMat);
        addPart(headKit, 'box', 0.08, 0.04, 0.04, 0, 0.17, 0.125);
        addPart(headKit, 'cyl', 0.032, 0.072, 0.032, -0.036, 0.195, 0.14, gearMat, -1.05, 0, 0);
        addPart(headKit, 'cyl', 0.032, 0.072, 0.032, 0.036, 0.195, 0.14, gearMat, -1.05, 0, 0);
      } else if (variant === 'sniper') {
        // Low-profile recon cowl draping top/rear of helmet
        addPart(headKit, 'box', 0.25, 0.09, 0.27, 0, 0.185, -0.015);
      } else if (variant === 'shield') {
        // Reinforced ballistic brow armor strip
        addPart(headKit, 'box', 0.23, 0.055, 0.07, 0, 0.165, 0.105);
      }
    }
  }

  public dispose(): void {
    this.disposed = true;
    const disposeTree = (grp: THREE.Object3D) => {
      grp.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          std.aoMap?.dispose();
          mat.dispose();
        }
      });
    };
    this.characterModels.forEach((data) => disposeTree(data.scene));
    this.characterModels.clear();
    this.sharedClipBank.clear();
    this.normalizedClipCache.clear();
    for (const geo of this.sharedKitGeos) {
      geo.dispose();
    }
    this.sharedKitGeos.length = 0;
    this.unitBoxGeo = null;
    this.unitCylGeo = null;
    this.fallbackSoldier = null;
  }
}

export function triggerRigDirectionalFlinch(
  rig: CharacterAnimatableRig,
  hitDirX: number,
  hitDirZ: number,
  facingYaw: number,
): void {
  const flinch = computeDirectionalFlinch(hitDirX, hitDirZ, facingYaw);
  rig.hurtFlinch = 1;
  rig.flinchPitch = flinch.spinePitchRad;
  rig.flinchRoll = flinch.spineRollRad;
  rig.flinchYaw = flinch.spineYawRad;
  rig.deathPitch = flinch.deathPitchRad;
  rig.deathRoll = flinch.deathRollRad;

  const flinchActions = rig.soldier?.flinchActions;
  if (flinchActions) {
    let dirKey: 'front' | 'back' | 'left' | 'right' = 'front';
    if (Math.abs(flinch.spineRollRad) > Math.abs(flinch.spinePitchRad)) {
      dirKey = flinch.spineRollRad < 0 ? 'left' : 'right';
    } else {
      dirKey = flinch.spinePitchRad >= 0 ? 'front' : 'back';
    }
    const action = flinchActions[dirKey] ?? flinchActions.front;
    if (action) {
      action.reset().setEffectiveWeight(0.85).play();
    }
  }
}

export function animateHumanoidRigCore(
  rig: CharacterAnimatableRig,
  input: CharacterAnimInput,
  dt: number,
  gripPreset: CharacterGripPreset,
): void {
  rig.crouchBlend = THREE.MathUtils.damp(rig.crouchBlend, input.isCrouching ? 1 : 0, 12, dt);
  rig.proneBlend = THREE.MathUtils.damp(rig.proneBlend, input.isProne ? 1 : 0, 10, dt);
  rig.aimBlend = THREE.MathUtils.damp(rig.aimBlend, input.isAiming ? 1 : 0, 14, dt);
  rig.recoilKick = THREE.MathUtils.damp(rig.recoilKick, 0, 18, dt);
  rig.hurtFlinch = THREE.MathUtils.damp(rig.hurtFlinch, 0, 14, dt);
  rig.landSquash = THREE.MathUtils.damp(rig.landSquash, 0, 12, dt);

  const yaw = input.facingYaw ?? rig.root.rotation.y;
  const hasVelVec = input.moveVelX !== undefined && input.moveVelZ !== undefined;
  const vx = hasVelVec ? input.moveVelX! : -Math.sin(yaw) * input.speed;
  const vz = hasVelVec ? input.moveVelZ! : -Math.cos(yaw) * input.speed;

  const loco = decomposeLocomotion8Way(vx, vz, yaw, input.isSprinting, 4.2, 6.8, _locoScratch);
  rig.strafeBlend = THREE.MathUtils.damp(rig.strafeBlend, loco.strafeSign, 11, dt);
  rig.fwdBlend = THREE.MathUtils.damp(rig.fwdBlend, loco.normFwd, 11, dt);

  const allowMixer = input.allowMixerUpdate !== false;
  const mixerStepDt = input.mixerDt ?? dt;
  const elapsedClock = input.elapsedSec ?? 0;

  // Aerial tactical drone branch (procedural quad-rotor chassis)
  if (rig.droneRotors && rig.droneRotors.length > 0) {
    if (input.isDead) {
      rig.deathProgress = Math.min(1, rig.deathProgress + dt * 2.6);
      const ease = 1 - Math.pow(1 - rig.deathProgress, 2);
      rig.torso.rotation.x = THREE.MathUtils.lerp(0, 0.85, ease);
      rig.torso.rotation.z = THREE.MathUtils.lerp(0, 1.25 * rig.deathDir, ease);
      rig.telegraphGlint.visible = false;
      rig.telegraphBeam.visible = false;
      rig.muzzleFlash.visible = false;
      for (let i = 0; i < rig.hitFlashMeshes.length; i++) {
        const mat = rig.hitFlashMeshes[i].material as THREE.MeshStandardMaterial;
        if (mat.emissive && rig.hitFlashMeshes[i].userData.hitZone !== 'head') {
          mat.emissiveIntensity = 0;
        }
      }
      return;
    }

    const rotorSpin = dt * (input.isAiming ? 34 : 26);
    for (let r = 0; r < rig.droneRotors.length; r++) {
      rig.droneRotors[r].rotation.y += r % 2 === 0 ? rotorSpin : -rotorSpin;
    }
    rig.walkPhase += dt * 6;
    const hoverBob = Math.sin(rig.walkPhase) * 0.08;
    const movePitch = -Math.min(0.28, loco.normFwd * 0.18);
    const moveRoll = -rig.strafeBlend * 0.22 * Math.min(1, loco.speed / 5);
    rig.torso.position.y = 0.36 + hoverBob;
    rig.torso.rotation.set(
      movePitch + rig.recoilKick * 0.16 + rig.flinchPitch * rig.hurtFlinch * 0.6,
      0,
      moveRoll + rig.flinchRoll * rig.hurtFlinch * 0.6,
    );
    rig.weaponMount.rotation.x = input.aimPitch * 0.75 + rig.recoilKick * 0.2;
    rig.telegraphGlint.visible = input.telegraphActive;
    rig.telegraphBeam.visible = input.telegraphActive;

    const flashing = input.hitFlashTimer > 0;
    const outlineHex = !flashing && !input.isDead ? (input.enemyOutlineColorHex ?? null) : null;
    for (let i = 0; i < rig.hitFlashMeshes.length; i++) {
      const mat = rig.hitFlashMeshes[i].material as THREE.MeshStandardMaterial;
      if (mat.emissive && rig.hitFlashMeshes[i].userData.hitZone !== 'head') {
        if (flashing) {
          mat.emissive.setHex(0xffffff);
          mat.emissiveIntensity = 0.75;
        } else if (outlineHex !== null) {
          mat.emissive.setHex(outlineHex);
          mat.emissiveIntensity = 0.45;
        } else {
          mat.emissiveIntensity = 0;
        }
      }
    }
    return;
  }

  if (rig.soldier) {
    const animTotalStart = performance.now();
    const s = rig.soldier;
    if (input.isDead) {
      rig.telegraphGlint.visible = false;
      rig.telegraphBeam.visible = false;
      rig.muzzleFlash.visible = false;
      if (rig.soldierMuzzleFlash) rig.soldierMuzzleFlash.visible = false;
      for (let i = 0; i < s.flashMaterials.length; i++) {
        s.flashMaterials[i].emissiveIntensity = 0;
      }

      if (input.ragdollActive) {
        return;
      }

      rig.deathProgress = Math.min(1, rig.deathProgress + dt * 2.4);
      const ease = 1 - Math.pow(1 - rig.deathProgress, 3);

      const deathClip =
        rig.deathPitch >= 0
          ? (s.deathActions?.front ?? s.deathActions?.back)
          : (s.deathActions?.back ?? s.deathActions?.front);

      if (deathClip && !rig.deathClipTriggered) {
        rig.deathClipTriggered = true;
        s.idleAction.setEffectiveWeight(0);
        s.walkAction.setEffectiveWeight(0);
        s.runAction.setEffectiveWeight(0);
        s.jogAction?.setEffectiveWeight(0);
        s.sprintAction?.setEffectiveWeight(0);
        s.crouchIdleAction?.setEffectiveWeight(0);
        s.crouchWalkAction?.setEffectiveWeight(0);
        s.jumpLoopAction?.setEffectiveWeight(0);
        s.jumpStartAction?.setEffectiveWeight(0);
        s.jumpLandAction?.setEffectiveWeight(0);
        deathClip.reset().setEffectiveWeight(1).play();
      } else if (!deathClip) {
        s.idleAction.setEffectiveWeight(Math.max(0, 1 - ease * 1.4));
        s.walkAction.setEffectiveWeight(0);
        s.runAction.setEffectiveWeight(0);
        s.jogAction?.setEffectiveWeight(0);
        s.sprintAction?.setEffectiveWeight(0);
        s.crouchIdleAction?.setEffectiveWeight(0);
        s.crouchWalkAction?.setEffectiveWeight(0);
        if (s.directionalActions) {
          for (const sector of LOCOMOTION_SECTORS) {
            s.directionalActions[sector]?.setEffectiveWeight(0);
          }
        }
      }

      if (allowMixer) {
        const mixT = performance.now();
        s.mixer.update(deathClip ? mixerStepDt : mixerStepDt * 0.25);
        frameAnimMixerMs += performance.now() - mixT;
      }

      if (!deathClip) {
        s.modelRoot.position.y = THREE.MathUtils.lerp(0, 0.16, ease);
        s.modelRoot.rotation.x = THREE.MathUtils.lerp(0, -rig.deathPitch, ease);
        s.modelRoot.rotation.z = THREE.MathUtils.lerp(0, rig.deathRoll + 0.18 * rig.deathDir, ease);
      }
      frameAnimTotalMs += performance.now() - animTotalStart;
      return;
    }

    if (!rig.locomotionFsm) {
      rig.locomotionFsm = createInitialLocomotionFsmState();
    }
    const prevJumpPhase = rig.lastJumpPhase ?? rig.locomotionFsm.jumpPhase;
    const fsm = stepLocomotionFsm(
      rig.locomotionFsm,
      {
        actualHorizSpeed: input.speed,
        velX: vx,
        velZ: vz,
        velY: input.velY ?? 0,
        yaw,
        grounded: input.isGrounded,
        isCrouching: input.isCrouching,
        isProne: Boolean(input.isProne),
        isSprinting: input.isSprinting,
        isAds: input.isAds ?? (input.isAiming && !input.isSprinting),
        isSliding: Boolean(input.isSliding),
        isVaulting: Boolean(input.isVaulting),
        vaultProgress: input.vaultProgress,
        landingImpactSpeed: input.landingImpactSpeed,
      },
      dt,
    );
    rig.lastJumpPhase = fsm.jumpPhase;

    rig.crouchBlend = fsm.crouchBlend;
    rig.proneBlend = fsm.proneBlend;
    rig.landSquash = fsm.landSquash;
    rig.idleWeight = fsm.idleWeight;
    rig.walkWeight = fsm.walkWeight;
    rig.runWeight = fsm.runWeight;
    rig.walkPhase = fsm.stridePhase;

    const hasDirWalkClips = Boolean(s.directionalActions);
    const hasDirRunClips = Boolean(s.directionalRunActions);
    const hasCrouchClips = Boolean(s.crouchIdleAction || s.crouchWalkAction);
    const hasJumpClips = Boolean(s.jumpStartAction || s.jumpLoopAction || s.jumpLandAction);

    // One-shot jump launch & landing clip edge triggers
    if (fsm.jumpPhase === 'jump_start' && prevJumpPhase !== 'jump_start' && s.jumpStartAction) {
      s.jumpStartAction.reset().setEffectiveTimeScale(1.15).play();
    }
    if (fsm.jumpPhase === 'landing' && prevJumpPhase !== 'landing' && s.jumpLandAction) {
      s.jumpLandAction.reset().setEffectiveTimeScale(1.25).play();
    }

    const crouchMask = hasCrouchClips ? 1 - fsm.crouchBlend * (1 - fsm.proneBlend) * (1 - fsm.slideBlend) : 1;
    let jumpStartW = 0;
    let jumpLoopW = 0;
    let jumpLandW = 0;
    if (hasJumpClips) {
      if (fsm.jumpPhase === 'jump_start' || fsm.jumpPhase === 'jump_ascent') {
        const tuckCross =
          fsm.jumpPhase === 'jump_start' ? 0 : THREE.MathUtils.clamp((fsm.airTime - 0.04) / 0.14, 0, 1);
        const startRatio = s.jumpStartAction ? 1 - tuckCross : 0;
        jumpStartW = fsm.airborneBlend * startRatio;
        jumpLoopW = s.jumpLoopAction ? fsm.airborneBlend * (1 - startRatio) : 0;
      } else if ((fsm.jumpPhase === 'jump_apex' || fsm.jumpPhase === 'falling') && s.jumpLoopAction) {
        jumpLoopW = fsm.airborneBlend;
      } else if ((fsm.jumpPhase === 'landing' || fsm.jumpPhase === 'recovery') && s.jumpLandAction) {
        jumpLandW = fsm.jumpPhase === 'landing' ? 0.72 : 0.32 * Math.max(0, 1 - input.speed / 3.2);
      }
    }
    const airMask = THREE.MathUtils.clamp(1 - (jumpStartW + jumpLoopW + jumpLandW), 0, 1);
    const standMask = crouchMask * airMask;

    setActionWeightFast(s.idleAction, fsm.idleWeight * standMask);
    if (hasDirWalkClips && s.directionalActions) {
      let assignedWalk = 0;
      const walkScaleMag = Math.abs(fsm.walkTimeScale);
      for (let i = 0; i < LOCOMOTION_SECTORS.length; i++) {
        const sector = LOCOMOTION_SECTORS[i];
        const w = loco.sectorWeights[i] * fsm.walkWeight * standMask;
        const dirAction = s.directionalActions[sector];
        if (dirAction) {
          setActionWeightFast(dirAction, w);
          if (w > 0.0005) dirAction.setEffectiveTimeScale(walkScaleMag);
          assignedWalk += w;
        }
      }
      const walkFallbackW = Math.max(0, fsm.walkWeight * standMask - assignedWalk);
      setActionWeightFast(s.walkAction, walkFallbackW);
      if (walkFallbackW > 0.0005) s.walkAction.setEffectiveTimeScale(fsm.walkTimeScale);
    } else {
      const walkW = fsm.walkWeight * standMask;
      setActionWeightFast(s.walkAction, walkW);
      if (walkW > 0.0005) s.walkAction.setEffectiveTimeScale(fsm.walkTimeScale);
    }

    // Split standing fast locomotion cleanly between dedicated jog.glb, sprint.glb, and fallback runAction
    const totalRunTargetW = fsm.runWeight * standMask;
    const sprintPortion = totalRunTargetW * fsm.sprintBlend;
    const jogPortion = totalRunTargetW * (1 - fsm.sprintBlend);

    if (hasDirRunClips && s.directionalRunActions) {
      let assignedRun = 0;
      const runScaleMag = Math.abs(fsm.runTimeScale);
      for (let i = 0; i < LOCOMOTION_SECTORS.length; i++) {
        const sector = LOCOMOTION_SECTORS[i];
        const runAction = s.directionalRunActions[sector];
        if (runAction) {
          const w = loco.sectorWeights[i] * totalRunTargetW;
          setActionWeightFast(runAction, w);
          if (w > 0.0005) runAction.setEffectiveTimeScale(runScaleMag);
          assignedRun += w;
        }
      }
      const leftover = Math.max(0, totalRunTargetW - assignedRun);
      setActionWeightFast(s.runAction, leftover);
      if (leftover > 0.0005) s.runAction.setEffectiveTimeScale(fsm.runTimeScale);
      setActionWeightFast(s.jogAction, 0);
      setActionWeightFast(s.sprintAction, 0);
    } else {
      let baseRunFallbackW = 0;
      if (s.jogAction) {
        setActionWeightFast(s.jogAction, jogPortion);
        if (jogPortion > 0.0005) {
          s.jogAction.setEffectiveTimeScale(THREE.MathUtils.clamp(input.speed / 3.4, 0.75, 1.48));
        }
      } else {
        baseRunFallbackW += jogPortion;
      }
      if (s.sprintAction) {
        setActionWeightFast(s.sprintAction, sprintPortion);
        if (sprintPortion > 0.0005) {
          s.sprintAction.setEffectiveTimeScale(THREE.MathUtils.clamp(input.speed / 4.2, 0.9, 1.55));
        }
      } else {
        baseRunFallbackW += sprintPortion;
      }
      setActionWeightFast(s.runAction, baseRunFallbackW);
      if (baseRunFallbackW > 0.0005) s.runAction.setEffectiveTimeScale(fsm.runTimeScale);
    }

    let crouchClipActiveWeight = 0;
    const crouchGroundWeight = fsm.crouchBlend * (1 - fsm.proneBlend) * (1 - fsm.slideBlend) * airMask;
    if (s.crouchIdleAction && s.crouchWalkAction) {
      const moveRatio = THREE.MathUtils.clamp(input.speed / 2.2, 0, 1);
      const ciW = crouchGroundWeight * (1 - moveRatio);
      const cwW = crouchGroundWeight * moveRatio;
      setActionWeightFast(s.crouchIdleAction, ciW);
      setActionWeightFast(s.crouchWalkAction, cwW);
      if (cwW > 0.0005) {
        const crouchSign = fsm.backpedalFactor > 0.35 ? -0.9 : 1;
        s.crouchWalkAction.setEffectiveTimeScale(
          moveRatio > 0.05 ? THREE.MathUtils.clamp(input.speed / 1.85, 0.6, 1.55) * crouchSign : 0,
        );
      }
      crouchClipActiveWeight = ciW + cwW;
    } else if (s.crouchIdleAction) {
      const ciW = crouchGroundWeight * fsm.idleWeight;
      setActionWeightFast(s.crouchIdleAction, ciW);
      crouchClipActiveWeight = ciW;
    } else if (s.crouchWalkAction) {
      const cwW = crouchGroundWeight * (1 - fsm.idleWeight);
      setActionWeightFast(s.crouchWalkAction, cwW);
      crouchClipActiveWeight = cwW;
    }

    setActionWeightFast(s.jumpStartAction, jumpStartW);
    setActionWeightFast(s.jumpLoopAction, jumpLoopW);
    setActionWeightFast(s.jumpLandAction, jumpLandW);
    setActionWeightFast(s.reloadAction, input.isReloading ? 0.65 : 0);

    // Always evaluate mixer (dt = 0 on throttled distant enemies) so post-mixer bone overlays never accumulate
    const mixStart = performance.now();
    s.mixer.update(allowMixer ? mixerStepDt : 0);
    frameAnimMixerMs += performance.now() - mixStart;

    // World-space character basis derived directly from rig.root facing yaw
    rig.root.updateMatrixWorld(false);
    _ikRootRight.set(1, 0, 0).applyQuaternion(rig.root.quaternion).normalize();
    _ikRootUp.set(0, 1, 0).applyQuaternion(rig.root.quaternion).normalize();
    _ikRootFwd.set(0, 0, -1).applyQuaternion(rig.root.quaternion).normalize();
    _ikRootBack.copy(_ikRootFwd).negate();

    // Prone chassis laydown: pivot pelvis near ground level without ankle-origin floating
    const proneB = fsm.proneBlend;
    if (proneB > 0.001) {
      s.modelRoot.position.y = THREE.MathUtils.lerp(0, 0.085, proneB);
      s.modelRoot.position.z = proneB * 0.94;
      s.modelRoot.rotation.set(-1.48 * proneB, 0, 0);
    } else {
      s.modelRoot.position.set(0, 0, 0);
      s.modelRoot.rotation.set(0, 0, 0);
    }
    s.modelRoot.updateMatrixWorld(true);

    const footPose = computeFootPlacementPose({
      playerY: rig.root.position.y,
      leftGroundY: input.leftGroundY ?? rig.root.position.y,
      rightGroundY: input.rightGroundY ?? rig.root.position.y,
      crouchBlend: fsm.crouchBlend,
      proneBlend: fsm.proneBlend,
      slideBlend: fsm.slideBlend,
      vaultBlend: fsm.vaultBlend,
      vaultProgress: input.vaultProgress ?? 0.5,
      jumpPhase: fsm.jumpPhase,
      jumpPhaseTimer: fsm.jumpPhaseTimer,
      landSquash: fsm.landSquash,
      airTime: fsm.airTime,
      speed: input.speed,
      stridePhase: fsm.stridePhase,
    });

    const moveNorm = Math.min(1, input.speed / 4.2);
    const crawlMag = proneB * Math.min(1, input.speed / 1.4);
    const crawlSin = Math.sin(fsm.stridePhase);
    const crawlCycle = crawlMag * crawlSin;
    const leanRaw = THREE.MathUtils.clamp(input.leanAngle ?? 0, -1, 1);
    const leanEff = leanRaw * (1 - proneB * 0.45);

    // Prevent double crouch drop when crouch_idle / crouch_walk clips already lower hips in keyframes
    const effectiveHipDropM = Math.max(
      0,
      footPose.hipDropM - crouchClipActiveWeight * SOLDIER_CLIP_METRICS.crouchHipDropM,
    );

    const standCrouchLatShift = leanEff * 0.11 * (1 - proneB * 0.45);
    const standCrouchDrop = effectiveHipDropM * (1 - proneB);
    const hipsYawWorld = fsm.hipsYawOffsetRad * (1 - proneB * 0.85);
    // +angle around _ikRootFwd rolls +Y toward +X RIGHT; -angle rolls toward -X LEFT
    const hipsRollWorld =
      leanEff * 0.14 +
      crawlCycle * 0.07 -
      fsm.strafeNorm * 0.045 * moveNorm * (1 - proneB * 0.8) * (1 - fsm.slideBlend);

    if (s.hipsBone) {
      translateBoneWorldOffset(
        s.hipsBone,
        _ikRootRight.x * standCrouchLatShift,
        -standCrouchDrop,
        _ikRootRight.z * standCrouchLatShift,
      );
      rotateBoneAroundWorldAxis(s.hipsBone, _ikRootUp, hipsYawWorld);
      rotateBoneAroundWorldAxis(s.hipsBone, _ikRootFwd, hipsRollWorld);
    }

    // Crouch clips hunch the torso ~42 deg forward; un-hunch cleanly into an upright alert tactical crouch
    const crouchUnhunch = crouchClipActiveWeight * (1 - proneB) * (1 - fsm.slideBlend);

    if (s.spineBone) {
      // +angle around _ikRootRight pitches torso UP; -angle pitches forward/down
      const spine1PitchUp =
        -fsm.torsoPitchOffsetRad * 0.42 * (1 - fsm.crouchBlend) +
        crouchUnhunch * 0.34 +
        proneB * 0.38;
      rotateBoneAroundWorldAxis(s.spineBone, _ikRootRight, spine1PitchUp);
      rotateBoneAroundWorldAxis(s.spineBone, _ikRootUp, -hipsYawWorld * 0.55);
      rotateBoneAroundWorldAxis(s.spineBone, _ikRootFwd, leanEff * 0.22);
    }

    if (s.spine2Bone) {
      const spine2PitchUp =
        input.aimPitch * 0.36 -
        fsm.torsoPitchOffsetRad * 0.58 * (1 - fsm.crouchBlend) +
        crouchUnhunch * 0.38 +
        proneB * 0.48 -
        rig.flinchPitch * rig.hurtFlinch;
      rotateBoneAroundWorldAxis(s.spine2Bone, _ikRootRight, spine2PitchUp);
      rotateBoneAroundWorldAxis(
        s.spine2Bone,
        _ikRootUp,
        -hipsYawWorld * 0.45 + rig.flinchYaw * rig.hurtFlinch,
      );
      rotateBoneAroundWorldAxis(
        s.spine2Bone,
        _ikRootFwd,
        leanEff * 0.28 + rig.flinchRoll * rig.hurtFlinch,
      );
    }

    if (s.headBone) {
      // Keep helmet/eyes squarely level down-range across crouch, sprint, prone, and cover peeks
      const headPitchUp =
        input.aimPitch * 0.44 +
        fsm.torsoPitchOffsetRad * 0.55 * (1 - fsm.crouchBlend) -
        crouchUnhunch * 0.16 +
        proneB * 0.48 -
        rig.flinchPitch * rig.hurtFlinch * 0.4;
      rotateBoneAroundWorldAxis(s.headBone, _ikRootRight, headPitchUp);
      rotateBoneAroundWorldAxis(s.headBone, _ikRootFwd, -leanEff * 0.09);
    }

    const wId = input.weaponId ?? 'ar';
    const sprintCantBlend = fsm.sprintBlend * (1 - rig.aimBlend) * (input.isReloading ? 0 : 1) * (1 - proneB);

    if (rig.soldierWeaponMount && rig.soldierWeaponMount.parent) {
      const rp = input.reloadProgress ?? 0;
      const reloadBell = input.isReloading ? Math.sin(rp * Math.PI) : 0;
      const reloadDip = reloadBell * -0.28;
      // Positive yaw (+0.58) angles barrel ACROSS chest to the LEFT for tactical low-ready sprint
      const sprintCantYaw = sprintCantBlend * 0.58;
      const sprintCantPitch = sprintCantBlend * -0.24;
      const sprintCantRoll = sprintCantBlend * 0.24;

      rig.soldierWeaponMount.position.set(
        THREE.MathUtils.lerp(0.0, -0.015, rig.aimBlend) - sprintCantBlend * 0.07,
        THREE.MathUtils.lerp(-0.005, 0.025, rig.aimBlend) + reloadDip * 0.14 - proneB * 0.02,
        THREE.MathUtils.lerp(-0.04, -0.07, rig.aimBlend) + rig.recoilKick * 0.055 - proneB * 0.05,
      );

      const standLeanWeight = Math.abs(leanEff) * (1 - crouchUnhunch) * (1 - proneB);
      if (standLeanWeight > 0.02) {
        rig.soldierWeaponMount.parent.updateMatrixWorld(false);
        rig.soldierWeaponMount.getWorldPosition(_ikB);
        _ikB.addScaledVector(_ikRootUp, leanEff * 0.1);
        _ikB.addScaledVector(_ikRootRight, leanEff * 0.035);
        rig.soldierWeaponMount.parent.worldToLocal(_ikB);
        rig.soldierWeaponMount.position.copy(_ikB);
      }

      if (crouchUnhunch > 0.02 && s.spine2Bone) {
        s.spine2Bone.updateMatrixWorld(false);
        s.spine2Bone.getWorldPosition(_ikA);
        _wepWorldPos
          .copy(_ikA)
          .addScaledVector(_ikRootFwd, 0.27)
          .addScaledVector(_ikRootRight, 0.15 + leanEff * 0.04)
          .addScaledVector(_ikRootUp, -0.1);
        rig.soldierWeaponMount.parent.updateMatrixWorld(false);
        rig.soldierWeaponMount.getWorldPosition(_ikB);
        _ikB.lerp(_wepWorldPos, crouchUnhunch);
        rig.soldierWeaponMount.parent.worldToLocal(_ikB);
        rig.soldierWeaponMount.position.copy(_ikB);
      }

      if (proneB > 0.02 && s.spine2Bone) {
        s.spine2Bone.updateMatrixWorld(false);
        s.spine2Bone.getWorldPosition(_ikA);
        _wepWorldPos
          .copy(_ikA)
          .addScaledVector(_ikRootFwd, 0.28)
          .addScaledVector(_ikRootRight, 0.09 + leanEff * 0.06)
          .addScaledVector(_ikRootUp, 0.02);
        const minWepY = rig.root.position.y + 0.25;
        if (_wepWorldPos.y < minWepY) {
          _wepWorldPos.y = minWepY;
        }
        rig.soldierWeaponMount.parent.updateMatrixWorld(false);
        rig.soldierWeaponMount.getWorldPosition(_ikB);
        _ikB.lerp(_wepWorldPos, proneB);
        rig.soldierWeaponMount.parent.worldToLocal(_ikB);
        rig.soldierWeaponMount.position.copy(_ikB);
      }

      // World-aligned barrel orientation so weapon NEVER dips into knees/ground in crouch, jog, or prone
      const wepPitch =
        input.aimPitch * 0.88 -
        fsm.slideBlend * 0.24 +
        rig.recoilKick * 0.24 +
        reloadDip +
        sprintCantPitch;
      const wepYaw =
        THREE.MathUtils.lerp(-0.04, 0.0, rig.aimBlend) + sprintCantYaw;
      const wepRoll =
        -leanEff * 0.22 + reloadBell * 0.3 + sprintCantRoll;

      _wepEuler.set(wepPitch, wepYaw, wepRoll, 'YXZ');
      _wepDesQ.setFromEuler(_wepEuler);
      _ikSelfQ.copy(rig.root.quaternion).multiply(_wepDesQ);
      rig.soldierWeaponMount.parent.updateMatrixWorld(false);
      rig.soldierWeaponMount.parent.getWorldQuaternion(_ikParentQ);
      rig.soldierWeaponMount.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ).normalize();
    }

    // Refresh character skeleton world matrices cleanly before 2-Bone IK
    rig.root.updateMatrixWorld(false);
    s.modelRoot.updateMatrixWorld(true);

    const ikStart = performance.now();
    if (rig.soldierWeaponMount) {
      const rp = input.reloadProgress ?? 0;
      _ikTargetR.copy(gripPreset.rightHandTarget);
      _ikTargetL.copy(gripPreset.leftHandTarget);

      if (wId === 'pistol') {
        _ikTargetR.z -= 0.14;
        _ikTargetL.z -= 0.14;
      }
      if (input.isReloading) {
        const reachMag = Math.sin(Math.min(1, rp * 1.4) * Math.PI);
        _ikTargetL.lerp(_ikReloadMagScratch, reachMag);
      }

      rig.soldierWeaponMount.localToWorld(_ikTargetR);
      rig.soldierWeaponMount.localToWorld(_ikTargetL);

      // Blend elbow poles outward & closer to floor when braced prone; subtle alternating arm crawl shift
      if (crawlMag > 0.02) {
        const armCrawlAmp = input.isAds ? 0.025 : 0.06;
        _ikTargetL.addScaledVector(_ikRootFwd, crawlCycle * armCrawlAmp);
        _ikTargetR.addScaledVector(_ikRootFwd, -crawlCycle * armCrawlAmp);
      }

      _ikPole
        .copy(_ikRootRight)
        .multiplyScalar(THREE.MathUtils.lerp(0.68, 0.86, proneB))
        .addScaledVector(_ikRootUp, THREE.MathUtils.lerp(-0.78, -0.5, proneB))
        .addScaledVector(_ikRootBack, THREE.MathUtils.lerp(0.34, 0.14, proneB))
        .normalize();
      solveTwoBoneIK(
        s.rightArmBone,
        s.rightForeArmBone,
        s.rightHandBone,
        _ikTargetR,
        _ikPole,
        0.96,
      );

      _ikPole
        .copy(_ikRootRight)
        .multiplyScalar(THREE.MathUtils.lerp(-0.56, -0.82, proneB))
        .addScaledVector(_ikRootUp, THREE.MathUtils.lerp(-0.82, -0.54, proneB))
        .addScaledVector(_ikRootBack, THREE.MathUtils.lerp(0.26, 0.14, proneB))
        .normalize();
      solveTwoBoneIK(
        s.leftArmBone,
        s.leftForeArmBone,
        s.leftHandBone,
        _ikTargetL,
        _ikPole,
        0.96,
      );
    }

    // World-Space 2-Bone Leg IK & Foot Grounding (standing/crouch/stairs/jump/slide AND grounded prone legs)
    const hasLegBones =
      s.leftUpLegBone !== null &&
      s.leftLegBone !== null &&
      s.leftFootBone !== null &&
      s.rightUpLegBone !== null &&
      s.rightLegBone !== null &&
      s.rightFootBone !== null;
    const effectiveLegIkWeight = Math.max(footPose.legIkWeight, proneB);

    if (hasLegBones && effectiveLegIkWeight > 0.02) {
      s.leftFootBone!.getWorldPosition(_ikFootPosL);
      s.rightFootBone!.getWorldPosition(_ikFootPosR);
      s.leftFootBone!.getWorldQuaternion(_ikFootWorldQuatL);
      s.rightFootBone!.getWorldQuaternion(_ikFootWorldQuatR);

      const baseAnkleY = rig.root.position.y + SOLDIER_CLIP_METRICS.footAnkleHeightM;
      const hipYPreOffset = effectiveHipDropM * (1 - proneB);
      const leftLiftAboveFloor = Math.max(0, _ikFootPosL.y + hipYPreOffset - baseAnkleY);
      const rightLiftAboveFloor = Math.max(0, _ikFootPosR.y + hipYPreOffset - baseAnkleY);

      const targetLY =
        baseAnkleY +
        footPose.leftFootOffsetY +
        (footPose.preserveSwingLift ? leftLiftAboveFloor * 0.9 : 0);
      const targetRY =
        baseAnkleY +
        footPose.rightFootOffsetY +
        (footPose.preserveSwingLift ? rightLiftAboveFloor * 0.9 : 0);

      // Avoid double knee-stagger when crouch_idle / crouch_walk clips already provide combat stance
      const procCrouchWeight = fsm.crouchBlend * (1 - crouchClipActiveWeight);
      const idleWeightCrouch = procCrouchWeight * (1 - Math.min(1, input.speed / 1.5) * 0.6);
      const crouchStaggerL = idleWeightCrouch * 0.12;
      const crouchStaggerR = -idleWeightCrouch * 0.1;

      _ikFootTargetL
        .set(_ikFootPosL.x, targetLY, _ikFootPosL.z)
        .addScaledVector(_ikRootFwd, footPose.leftFootForwardM + crouchStaggerL);
      _ikFootTargetR
        .set(_ikFootPosR.x, targetRY, _ikFootPosR.z)
        .addScaledVector(_ikRootFwd, footPose.rightFootForwardM + crouchStaggerR);

      _ikKneePoleL
        .copy(_ikRootFwd)
        .multiplyScalar(0.95 + footPose.leftKneeForwardM)
        .addScaledVector(_ikRootUp, 0.18)
        .addScaledVector(_ikRootRight, -0.18)
        .normalize();
      _ikKneePoleR
        .copy(_ikRootFwd)
        .multiplyScalar(0.95 + footPose.rightKneeForwardM)
        .addScaledVector(_ikRootUp, 0.18)
        .addScaledVector(_ikRootRight, 0.18)
        .normalize();

      if (proneB > 0.01) {
        s.leftUpLegBone!.getWorldPosition(_proneHipL);
        s.rightUpLegBone!.getWorldPosition(_proneHipR);
        const leftPull = crawlMag * Math.max(0, crawlSin) * 0.22;
        const rightPull = crawlMag * Math.max(0, -crawlSin) * 0.22;
        const leftFlare = crawlMag * Math.max(0, crawlSin) * 0.14;
        const rightFlare = crawlMag * Math.max(0, -crawlSin) * 0.14;
        const proneGroundL = (input.leftGroundY ?? rig.root.position.y) + SOLDIER_CLIP_METRICS.footAnkleHeightM + 0.012;
        const proneGroundR = (input.rightGroundY ?? rig.root.position.y) + SOLDIER_CLIP_METRICS.footAnkleHeightM + 0.012;

        _proneFootTargetL
          .copy(_proneHipL)
          .addScaledVector(_ikRootBack, 0.8 - leftPull)
          .addScaledVector(_ikRootRight, -0.06 - leftFlare);
        _proneFootTargetL.y = proneGroundL + Math.max(0, crawlSin) * crawlMag * 0.03;

        _proneFootTargetR
          .copy(_proneHipR)
          .addScaledVector(_ikRootBack, 0.8 - rightPull)
          .addScaledVector(_ikRootRight, 0.06 + rightFlare);
        _proneFootTargetR.y = proneGroundR + Math.max(0, -crawlSin) * crawlMag * 0.03;

        // Outward-and-slightly-up knee poles keep knees splayed cleanly above asphalt during idle/crawl
        _proneKneePoleL
          .copy(_ikRootRight)
          .multiplyScalar(-0.88)
          .addScaledVector(_ikRootUp, 0.05)
          .addScaledVector(_ikRootFwd, 0.46)
          .normalize();
        _proneKneePoleR
          .copy(_ikRootRight)
          .multiplyScalar(0.88)
          .addScaledVector(_ikRootUp, 0.05)
          .addScaledVector(_ikRootFwd, 0.46)
          .normalize();

        _ikFootTargetL.lerp(_proneFootTargetL, proneB);
        _ikFootTargetR.lerp(_proneFootTargetR, proneB);
        _ikKneePoleL.lerp(_proneKneePoleL, proneB).normalize();
        _ikKneePoleR.lerp(_proneKneePoleR, proneB).normalize();
      }

      solveTwoBoneIK(
        s.leftUpLegBone,
        s.leftLegBone,
        s.leftFootBone,
        _ikFootTargetL,
        _ikKneePoleL,
        effectiveLegIkWeight,
      );
      solveTwoBoneIK(
        s.rightUpLegBone,
        s.rightLegBone,
        s.rightFootBone,
        _ikFootTargetR,
        _ikKneePoleR,
        effectiveLegIkWeight,
      );

      // Keep boot soles flat on ground/steps during grounded crouch/stairs/landing
      const flatWeight =
        footPose.legIkWeight *
        (1 - fsm.slideBlend) *
        (1 - fsm.airborneBlend) *
        (1 - fsm.vaultBlend) *
        (1 - proneB);
      if (flatWeight > 0.02 && s.leftFootBone?.parent && s.rightFootBone?.parent) {
        s.leftFootBone.parent.getWorldQuaternion(_ikParentQ);
        _ikDeltaQ.copy(_ikParentQ).invert().multiply(_ikFootWorldQuatL);
        s.leftFootBone.quaternion.slerp(_ikDeltaQ, flatWeight);

        s.rightFootBone.parent.getWorldQuaternion(_ikParentQ);
        _ikDeltaQ.copy(_ikParentQ).invert().multiply(_ikFootWorldQuatR);
        s.rightFootBone.quaternion.slerp(_ikDeltaQ, flatWeight);
        s.leftFootBone.updateMatrixWorld(false);
        s.rightFootBone.updateMatrixWorld(false);
      }

      // In prone, rest boots naturally along ground (toes pointing downward/back rather than sticking up)
      if (proneB > 0.05) {
        rotateBoneAroundWorldAxis(s.leftFootBone, _ikRootRight, -0.42 * proneB);
        rotateBoneAroundWorldAxis(s.rightFootBone, _ikRootRight, -0.42 * proneB);
      }
    }
    frameAnimIkMs += performance.now() - ikStart;
    frameAnimTotalMs += performance.now() - animTotalStart;

    rig.telegraphGlint.visible = input.telegraphActive;
    rig.telegraphBeam.visible = input.telegraphActive;
    if (input.telegraphActive) {
      rig.telegraphGlint.rotation.y += dt * 8;
      (rig.telegraphBeam.material as THREE.MeshBasicMaterial).opacity =
        0.34 + 0.14 * Math.sin(elapsedClock * 25 + rig.walkPhase);
    }

    const flashing = input.hitFlashTimer > 0;
    const outlineHex = !flashing && !input.isDead ? (input.enemyOutlineColorHex ?? null) : null;
    for (let i = 0; i < s.flashMaterials.length; i++) {
      const mat = s.flashMaterials[i];
      if (flashing) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = 0.62;
      } else if (outlineHex !== null) {
        mat.emissive.setHex(outlineHex);
        mat.emissiveIntensity = 0.45;
      } else {
        mat.emissiveIntensity = 0;
      }
    }
    return;
  }

  // Procedural humanoid rig fallback (8-way stride/strafe + directional flinch/death)
  if (input.isDead) {
    rig.telegraphGlint.visible = false;
    rig.telegraphBeam.visible = false;
    rig.muzzleFlash.visible = false;
    for (let i = 0; i < rig.hitFlashMeshes.length; i++) {
      const mat = rig.hitFlashMeshes[i].material as THREE.MeshStandardMaterial;
      if (mat.emissive && rig.hitFlashMeshes[i].userData.hitZone !== 'head') {
        mat.emissiveIntensity = 0;
      }
    }
    if (input.ragdollActive) {
      return;
    }

    rig.deathProgress = Math.min(1, rig.deathProgress + dt * 2.5);
    const t = rig.deathProgress;
    const ease = 1 - Math.pow(1 - t, 3);
    rig.pelvis.position.y = THREE.MathUtils.lerp(0.92, 0.22, ease);
    rig.pelvis.rotation.x = THREE.MathUtils.lerp(0, -rig.deathPitch, ease);
    rig.pelvis.rotation.z = THREE.MathUtils.lerp(0, rig.deathRoll + 0.22 * rig.deathDir, ease);
    rig.leftArm.rotation.z = THREE.MathUtils.lerp(0, -0.9, ease);
    rig.rightArm.rotation.z = THREE.MathUtils.lerp(0, 0.85, ease);
    return;
  }

  if (loco.speed > 0.2 && input.isGrounded) {
    const phaseSign = loco.backpedalFactor > 0.25 ? -0.9 : 1;
    const rate = input.isProne ? 3.2 : input.isCrouching ? 2.4 : 2.1;
    rig.walkPhase += loco.speed * dt * rate * phaseSign;
  }

  const proneB = rig.proneBlend;
  const moveFactor = Math.min(1, loco.speed / 5.5);
  const crawlFactor = Math.min(1, loco.speed / 1.45);
  const strideAmp = (input.isSprinting ? 0.72 : 0.48) * moveFactor * (1 - rig.crouchBlend * 0.3) * (1 - proneB * 0.7);
  const sinP = Math.sin(rig.walkPhase);
  const cosP = Math.cos(rig.walkPhase);

  const standY = 0.92;
  const crouchY = 0.58;
  const baseHipY = THREE.MathUtils.lerp(standY, crouchY, rig.crouchBlend);
  const bob = input.isGrounded ? Math.abs(sinP) * 0.038 * moveFactor * (1 - proneB * 0.85) : 0;
  rig.pelvis.position.y =
    THREE.MathUtils.lerp(baseHipY, 0.21, proneB) + bob - rig.landSquash * 0.14 * (1 - proneB);
  rig.pelvis.position.z = proneB * 0.26;
  rig.pelvis.rotation.x = -1.42 * proneB;
  rig.pelvis.rotation.y = -rig.strafeBlend * 0.24 * moveFactor * (1 - proneB * 0.75);

  if (!input.isGrounded) {
    rig.leftLeg.rotation.x = 0.35;
    rig.leftLeg.rotation.z = 0;
    rig.leftShin.rotation.x = -0.65;
    rig.rightLeg.rotation.x = -0.25;
    rig.rightLeg.rotation.z = 0;
    rig.rightShin.rotation.x = -0.35;
  } else {
    const crouchKnee = rig.crouchBlend * 0.85 * (1 - proneB);
    const fwdSwingScale = 0.35 + 0.65 * Math.abs(loco.normFwd);
    const latSwing = sinP * loco.normRight * strideAmp * 0.52;
    const proneLegCrawl = sinP * crawlFactor * 0.24 * proneB;

    rig.leftLeg.rotation.x = sinP * strideAmp * fwdSwingScale + crouchKnee * 0.7 - proneB * 0.06 + proneLegCrawl;
    rig.leftLeg.rotation.z = latSwing - proneB * 0.16;
    rig.leftShin.rotation.x =
      (Math.min(0, -cosP * strideAmp * 0.75 - 0.12) - crouchKnee * 1.35) * (1 - proneB) -
      proneB * (0.28 + Math.max(0, -sinP) * crawlFactor * 0.25);

    rig.rightLeg.rotation.x = -sinP * strideAmp * fwdSwingScale + crouchKnee * 0.7 - proneB * 0.06 - proneLegCrawl;
    rig.rightLeg.rotation.z = -latSwing + proneB * 0.16;
    rig.rightShin.rotation.x =
      (Math.min(0, cosP * strideAmp * 0.75 - 0.12) - crouchKnee * 1.35) * (1 - proneB) -
      proneB * (0.28 + Math.max(0, sinP) * crawlFactor * 0.25);
  }

  const sprintLean = input.isSprinting && !input.isAiming ? -0.18 : 0;
  const crouchLean = rig.crouchBlend * -0.16 * (1 - proneB);
  const idleBreath = Math.sin(elapsedClock * 2.5 + rig.walkPhase * 0.25) * 0.015;
  rig.torso.rotation.x =
    sprintLean +
    crouchLean +
    proneB * 0.54 +
    input.aimPitch * 0.45 +
    rig.flinchPitch * rig.hurtFlinch +
    idleBreath;
  rig.torso.rotation.y = rig.strafeBlend * 0.24 * moveFactor * (1 - proneB * 0.8) + rig.flinchYaw * rig.hurtFlinch;
  rig.torso.rotation.z = -(input.leanAngle ?? 0) * 0.28 * (1 - proneB * 0.45) + rig.flinchRoll * rig.hurtFlinch;

  rig.head.rotation.x = input.aimPitch * 0.55 + proneB * 0.44 + rig.flinchPitch * rig.hurtFlinch * 0.4;

  const aimUp = rig.aimBlend;
  const reloadDip = input.isReloading ? Math.sin((input.reloadProgress ?? 0.5) * Math.PI) * -0.28 : 0;

  rig.weaponMount.position.set(
    THREE.MathUtils.lerp(0.19, 0.15, aimUp),
    THREE.MathUtils.lerp(0.32, 0.41, aimUp) + proneB * 0.08 + reloadDip * 0.2,
    THREE.MathUtils.lerp(-0.28, -0.34, aimUp) - proneB * 0.06 + rig.recoilKick * 0.08,
  );
  rig.weaponMount.rotation.x = input.aimPitch * 0.55 + proneB * 0.36 + rig.recoilKick * 0.35 + reloadDip;
  rig.weaponMount.rotation.y = THREE.MathUtils.lerp(0.16, 0.02, aimUp);

  rig.rightArm.rotation.set(
    0.92 + aimUp * 0.26 + proneB * 0.38 + input.aimPitch * 0.45 - rig.recoilKick * 0.28,
    0.22,
    -0.08,
  );
  rig.rightForearm.rotation.set(0.65, 0, 0);

  rig.leftArm.rotation.set(
    0.96 + aimUp * 0.28 + proneB * 0.38 + input.aimPitch * 0.45 + reloadDip * 1.2,
    -0.55,
    0.16,
  );
  rig.leftForearm.rotation.set(0.72 + reloadDip, 0, 0);

  rig.telegraphGlint.visible = input.telegraphActive;
  rig.telegraphBeam.visible = input.telegraphActive;
  if (input.telegraphActive) {
    rig.telegraphGlint.rotation.y += dt * 8;
    (rig.telegraphBeam.material as THREE.MeshBasicMaterial).opacity =
      0.34 + 0.14 * Math.sin(elapsedClock * 25 + rig.walkPhase);
  }

  const flashing = input.hitFlashTimer > 0;
  const outlineHex = !flashing && !input.isDead ? (input.enemyOutlineColorHex ?? null) : null;
  for (let i = 0; i < rig.hitFlashMeshes.length; i++) {
    const mat = rig.hitFlashMeshes[i].material as THREE.MeshStandardMaterial;
    if (!mat.emissive) continue;
    if (flashing) {
      mat.emissive.setHex(0xffffff);
      mat.emissiveIntensity = 0.65;
    } else if (rig.hitFlashMeshes[i].userData.hitZone !== 'head') {
      if (outlineHex !== null) {
        mat.emissive.setHex(outlineHex);
        mat.emissiveIntensity = 0.45;
      } else {
        mat.emissiveIntensity = 0;
      }
    }
  }
}

const _capA = new THREE.Vector3();
const _capB = new THREE.Vector3();
const _capC = new THREE.Vector3();
const _ragTarget = new THREE.Vector3();
const _ragTwistA = new THREE.Vector3();
const _ragTwistB = new THREE.Vector3();
const _ragSpineAxis = new THREE.Vector3();

function pushCapsuleOut(
  out: EnemyHitCapsule[],
  idx: number,
  zone: 'head' | 'torso' | 'limb',
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
): number {
  if (idx < out.length) {
    const c = out[idx];
    c.zone = zone;
    c.ax = a.x;
    c.ay = a.y;
    c.az = a.z;
    c.bx = b.x;
    c.by = b.y;
    c.bz = b.z;
    c.radius = radius;
  } else {
    out.push({ zone, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, radius });
  }
  return idx + 1;
}

/**
 * Extracts world-space bone-aligned hit capsules directly from the live animated skeleton or procedural rig
 * without per-call heap allocations.
 */
export function extractRigHitCapsules(
  rig: CharacterAnimatableRig,
  params: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    archetype: EnemyArchetype;
    isCrouching: boolean;
  },
  out: EnemyHitCapsule[],
): EnemyHitCapsule[] {
  const sScale = params.archetype === 'commander' ? 1.16 : params.archetype === 'heavy' ? 1.12 : 1.0;

  if (rig.droneRotors && rig.droneRotors.length > 0) {
    rig.root.updateMatrixWorld(true);
    rig.torso.getWorldPosition(_capC);
    const rx = Math.cos(params.yaw);
    const rz = -Math.sin(params.yaw);
    const fx = -Math.sin(params.yaw);
    const fz = -Math.cos(params.yaw);
    _capA.set(_capC.x - rx * 0.25, _capC.y, _capC.z - rz * 0.25);
    _capB.set(_capC.x + rx * 0.25, _capC.y, _capC.z + rz * 0.25);
    let idx = pushCapsuleOut(out, 0, 'torso', _capA, _capB, 0.24);
    _capA.set(_capC.x + fx * 0.14, _capC.y, _capC.z + fz * 0.14);
    _capB.set(_capC.x + fx * 0.24, _capC.y, _capC.z + fz * 0.24);
    idx = pushCapsuleOut(out, idx, 'head', _capA, _capB, 0.135);
    out.length = idx;
    return out;
  }

  const s = rig.soldier;
  if (s && s.hipsBone && s.spine2Bone && s.headBone) {
    rig.root.updateMatrixWorld(true);
    let idx = 0;

    // Head capsule
    s.headBone.getWorldPosition(_capA);
    if (s.headTopBone) {
      s.headTopBone.getWorldPosition(_capB);
    } else {
      _capB.copy(_capA).addScaledVector(_capC.set(0, 1, 0), 0.22 * sScale);
    }
    _capA.lerp(_capB, 0.18);
    idx = pushCapsuleOut(out, idx, 'head', _capA, _capB, 0.145 * sScale);

    // Torso / spine capsule
    s.hipsBone.getWorldPosition(_capA);
    s.spine2Bone.getWorldPosition(_capB);
    idx = pushCapsuleOut(out, idx, 'torso', _capA, _capB, 0.22 * sScale);

    // Left arm & forearm
    if (s.leftArmBone && s.leftForeArmBone) {
      s.leftArmBone.getWorldPosition(_capA);
      s.leftForeArmBone.getWorldPosition(_capB);
      idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.088 * sScale);
      if (s.leftHandBone) {
        s.leftHandBone.getWorldPosition(_capA);
        idx = pushCapsuleOut(out, idx, 'limb', _capB, _capA, 0.075 * sScale);
      }
    }

    // Right arm & forearm
    if (s.rightArmBone && s.rightForeArmBone) {
      s.rightArmBone.getWorldPosition(_capA);
      s.rightForeArmBone.getWorldPosition(_capB);
      idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.088 * sScale);
      if (s.rightHandBone) {
        s.rightHandBone.getWorldPosition(_capA);
        idx = pushCapsuleOut(out, idx, 'limb', _capB, _capA, 0.075 * sScale);
      }
    }

    // Left thigh & shin
    if (s.leftUpLegBone && s.leftLegBone) {
      s.leftUpLegBone.getWorldPosition(_capA);
      s.leftLegBone.getWorldPosition(_capB);
      idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.112 * sScale);
      if (s.leftFootBone) {
        s.leftFootBone.getWorldPosition(_capA);
        idx = pushCapsuleOut(out, idx, 'limb', _capB, _capA, 0.092 * sScale);
      }
    }

    // Right thigh & shin
    if (s.rightUpLegBone && s.rightLegBone) {
      s.rightUpLegBone.getWorldPosition(_capA);
      s.rightLegBone.getWorldPosition(_capB);
      idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.112 * sScale);
      if (s.rightFootBone) {
        s.rightFootBone.getWorldPosition(_capA);
        idx = pushCapsuleOut(out, idx, 'limb', _capB, _capA, 0.092 * sScale);
      }
    }

    out.length = idx;
    return out;
  }

  // Procedural articulated rig fallback
  if (!s) {
    rig.root.updateMatrixWorld(true);
    let idx = 0;

    _capA.set(0, 0.02, 0);
    rig.head.localToWorld(_capA);
    _capB.set(0, 0.28, 0);
    rig.head.localToWorld(_capB);
    idx = pushCapsuleOut(out, idx, 'head', _capA, _capB, 0.15 * sScale);

    rig.pelvis.getWorldPosition(_capA);
    _capB.set(0, 0.42, 0);
    rig.torso.localToWorld(_capB);
    idx = pushCapsuleOut(out, idx, 'torso', _capA, _capB, 0.225 * sScale);

    rig.leftArm.getWorldPosition(_capA);
    rig.leftForearm.getWorldPosition(_capB);
    idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.088 * sScale);
    _capC.set(0, -0.26, 0);
    rig.leftForearm.localToWorld(_capC);
    idx = pushCapsuleOut(out, idx, 'limb', _capB, _capC, 0.075 * sScale);

    rig.rightArm.getWorldPosition(_capA);
    rig.rightForearm.getWorldPosition(_capB);
    idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.088 * sScale);
    _capC.set(0, -0.26, 0);
    rig.rightForearm.localToWorld(_capC);
    idx = pushCapsuleOut(out, idx, 'limb', _capB, _capC, 0.075 * sScale);

    rig.leftLeg.getWorldPosition(_capA);
    rig.leftShin.getWorldPosition(_capB);
    idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.112 * sScale);
    _capC.set(0, -0.36, 0);
    rig.leftShin.localToWorld(_capC);
    idx = pushCapsuleOut(out, idx, 'limb', _capB, _capC, 0.092 * sScale);

    rig.rightLeg.getWorldPosition(_capA);
    rig.rightShin.getWorldPosition(_capB);
    idx = pushCapsuleOut(out, idx, 'limb', _capA, _capB, 0.112 * sScale);
    _capC.set(0, -0.36, 0);
    rig.rightShin.localToWorld(_capC);
    idx = pushCapsuleOut(out, idx, 'limb', _capB, _capC, 0.092 * sScale);

    out.length = idx;
    return out;
  }

  return computeEnemyHitCapsules({ ...params, out });
}

function toVec3Tuple(obj: THREE.Object3D | null, fallback: [number, number, number]): [number, number, number] {
  if (!obj) return fallback;
  obj.getWorldPosition(_capA);
  return [_capA.x, _capA.y, _capA.z];
}

/**
 * Samples live world joint coordinates from a humanoid rig to seed an articulated ragdoll.
 */
export function extractRigRagdollPose(
  rig: CharacterAnimatableRig,
  params: { x: number; y: number; z: number; yaw: number; archetype: EnemyArchetype },
): RagdollPosePoints {
  const sScale = params.archetype === 'commander' ? 1.16 : params.archetype === 'heavy' ? 1.12 : 1.0;
  const basePose = buildDefaultRagdollPose(params.x, params.y, params.z, params.yaw, sScale);
  rig.root.updateMatrixWorld(true);

  const s = rig.soldier;
  if (s && s.hipsBone && s.spine2Bone && s.headBone) {
    return {
      pelvis: toVec3Tuple(s.hipsBone, basePose.pelvis),
      chest: toVec3Tuple(s.spine2Bone, basePose.chest),
      head: toVec3Tuple(s.headTopBone ?? s.headBone, basePose.head),
      leftElbow: toVec3Tuple(s.leftForeArmBone, basePose.leftElbow),
      leftHand: toVec3Tuple(s.leftHandBone, basePose.leftHand),
      rightElbow: toVec3Tuple(s.rightForeArmBone, basePose.rightElbow),
      rightHand: toVec3Tuple(s.rightHandBone, basePose.rightHand),
      leftKnee: toVec3Tuple(s.leftLegBone, basePose.leftKnee),
      leftFoot: toVec3Tuple(s.leftFootBone, basePose.leftFoot),
      rightKnee: toVec3Tuple(s.rightLegBone, basePose.rightKnee),
      rightFoot: toVec3Tuple(s.rightFootBone, basePose.rightFoot),
    };
  }

  const localWorld = (grp: THREE.Object3D, lx: number, ly: number, lz: number): [number, number, number] => {
    _capA.set(lx, ly, lz);
    grp.localToWorld(_capA);
    return [_capA.x, _capA.y, _capA.z];
  };

  return {
    pelvis: toVec3Tuple(rig.pelvis, basePose.pelvis),
    chest: localWorld(rig.torso, 0, 0.42, 0),
    head: localWorld(rig.head, 0, 0.24, 0),
    leftElbow: toVec3Tuple(rig.leftForearm, basePose.leftElbow),
    leftHand: localWorld(rig.leftForearm, 0, -0.26, 0),
    rightElbow: toVec3Tuple(rig.rightForearm, basePose.rightElbow),
    rightHand: localWorld(rig.rightForearm, 0, -0.26, 0),
    leftKnee: toVec3Tuple(rig.leftShin, basePose.leftKnee),
    leftFoot: localWorld(rig.leftShin, 0, -0.36, 0),
    rightKnee: toVec3Tuple(rig.rightShin, basePose.rightKnee),
    rightFoot: localWorld(rig.rightShin, 0, -0.36, 0),
  };
}

function alignBoneSegmentToWorld(
  bone: THREE.Object3D | null,
  childRef: THREE.Object3D | null,
  targetWorld: THREE.Vector3,
): void {
  if (!bone || !childRef || !bone.parent) return;
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_ikA);
  childRef.getWorldPosition(_ikB);
  _ikCurDir.subVectors(_ikB, _ikA);
  _ikDesDir.subVectors(targetWorld, _ikA);
  if (_ikCurDir.lengthSq() < 1e-5 || _ikDesDir.lengthSq() < 1e-5) return;
  _ikCurDir.normalize();
  _ikDesDir.normalize();
  _ikDeltaQ.setFromUnitVectors(_ikCurDir, _ikDesDir);
  bone.parent.getWorldQuaternion(_ikParentQ);
  bone.getWorldQuaternion(_ikSelfQ);
  _ikSelfQ.premultiply(_ikDeltaQ);
  bone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ);
  bone.updateMatrixWorld(true);
}

function alignBoneLocalTipToWorld(
  bone: THREE.Object3D | null,
  tipX: number,
  tipY: number,
  tipZ: number,
  targetWorld: THREE.Vector3,
): void {
  if (!bone || !bone.parent) return;
  bone.updateWorldMatrix(true, true);
  bone.getWorldPosition(_ikA);
  _ikB.set(tipX, tipY, tipZ);
  bone.localToWorld(_ikB);
  _ikCurDir.subVectors(_ikB, _ikA);
  _ikDesDir.subVectors(targetWorld, _ikA);
  if (_ikCurDir.lengthSq() < 1e-5 || _ikDesDir.lengthSq() < 1e-5) return;
  _ikCurDir.normalize();
  _ikDesDir.normalize();
  _ikDeltaQ.setFromUnitVectors(_ikCurDir, _ikDesDir);
  bone.parent.getWorldQuaternion(_ikParentQ);
  bone.getWorldQuaternion(_ikSelfQ);
  _ikSelfQ.premultiply(_ikDeltaQ);
  bone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ);
  bone.updateMatrixWorld(true);
}

/**
 * Applies constrained 11-node Verlet ragdoll positions onto either an animated Soldier.glb skeleton
 * or a procedural humanoid rig using world-space quaternion segment alignment.
 */
export function applyRagdollToRig(
  rig: CharacterAnimatableRig,
  body: RagdollBody,
  sinkOffsetY = 0,
): void {
  const nodes = body.nodes;
  const setTarget = (id: RagdollNodeId) => {
    const n = nodes[id];
    _ragTarget.set(n.x, n.y - sinkOffsetY, n.z);
  };

  const s = rig.soldier;
  if (s && s.hipsBone && s.spine2Bone && s.headBone) {
    s.modelRoot.position.set(0, 0, 0);
    s.modelRoot.rotation.set(0, 0, 0);
    rig.root.updateMatrixWorld(true);

    // 1. Anchor hips bone directly at Verlet pelvis node
    s.hipsBone.getWorldPosition(_ikA);
    setTarget(RagdollNodeId.Pelvis);
    rig.root.position.x += _ragTarget.x - _ikA.x;
    rig.root.position.y += _ragTarget.y - _ikA.y;
    rig.root.position.z += _ragTarget.z - _ikA.z;
    rig.root.updateMatrixWorld(true);

    // 2. Align hips along pelvis->chest axis and softly match hip roll to thigh spread
    setTarget(RagdollNodeId.Chest);
    alignBoneSegmentToWorld(s.hipsBone, s.spine2Bone, _ragTarget);

    if (s.hipsBone.parent && s.leftUpLegBone && s.rightUpLegBone) {
      s.hipsBone.getWorldPosition(_ikA);
      s.spine2Bone.getWorldPosition(_ikB);
      _ragSpineAxis.subVectors(_ikB, _ikA);
      if (_ragSpineAxis.lengthSq() > 1e-4) {
        _ragSpineAxis.normalize();
        s.leftUpLegBone.getWorldPosition(_ikA);
        s.rightUpLegBone.getWorldPosition(_ikB);
        _ragTwistA.subVectors(_ikB, _ikA).addScaledVector(_ragSpineAxis, -_ragTwistA.dot(_ragSpineAxis));
        const lk = nodes[RagdollNodeId.LeftKnee];
        const rk = nodes[RagdollNodeId.RightKnee];
        _ragTwistB.set(rk.x - lk.x, rk.y - lk.y, rk.z - lk.z);
        _ragTwistB.addScaledVector(_ragSpineAxis, -_ragTwistB.dot(_ragSpineAxis));
        if (_ragTwistA.lengthSq() > 1e-4 && _ragTwistB.lengthSq() > 1e-4) {
          _ragTwistA.normalize();
          _ragTwistB.normalize();
          _ikDeltaQ.setFromUnitVectors(_ragTwistA, _ragTwistB);
          s.hipsBone.parent.getWorldQuaternion(_ikParentQ);
          s.hipsBone.getWorldQuaternion(_ikSelfQ);
          _ikSelfQ.premultiply(_ikDeltaQ);
          s.hipsBone.quaternion.copy(_ikParentQ.invert()).multiply(_ikSelfQ);
          s.hipsBone.updateMatrixWorld(true);
        }
      }
    }

    // 3. Upper spine -> head
    setTarget(RagdollNodeId.Head);
    alignBoneSegmentToWorld(s.spine2Bone, s.headTopBone ?? s.headBone, _ragTarget);

    // 4. Arms & legs
    setTarget(RagdollNodeId.LeftElbow);
    alignBoneSegmentToWorld(s.leftArmBone, s.leftForeArmBone, _ragTarget);
    setTarget(RagdollNodeId.LeftHand);
    alignBoneSegmentToWorld(s.leftForeArmBone, s.leftHandBone, _ragTarget);

    setTarget(RagdollNodeId.RightElbow);
    alignBoneSegmentToWorld(s.rightArmBone, s.rightForeArmBone, _ragTarget);
    setTarget(RagdollNodeId.RightHand);
    alignBoneSegmentToWorld(s.rightForeArmBone, s.rightHandBone, _ragTarget);

    setTarget(RagdollNodeId.LeftKnee);
    alignBoneSegmentToWorld(s.leftUpLegBone, s.leftLegBone, _ragTarget);
    setTarget(RagdollNodeId.LeftFoot);
    alignBoneSegmentToWorld(s.leftLegBone, s.leftFootBone, _ragTarget);

    setTarget(RagdollNodeId.RightKnee);
    alignBoneSegmentToWorld(s.rightUpLegBone, s.rightLegBone, _ragTarget);
    setTarget(RagdollNodeId.RightFoot);
    alignBoneSegmentToWorld(s.rightLegBone, s.rightFootBone, _ragTarget);
    return;
  }

  // Procedural humanoid rig alignment
  rig.pelvis.position.set(0, 0.92, 0);
  rig.root.updateMatrixWorld(true);
  rig.pelvis.getWorldPosition(_ikA);
  setTarget(RagdollNodeId.Pelvis);
  rig.root.position.x += _ragTarget.x - _ikA.x;
  rig.root.position.y += _ragTarget.y - _ikA.y;
  rig.root.position.z += _ragTarget.z - _ikA.z;
  rig.root.updateMatrixWorld(true);

  setTarget(RagdollNodeId.Chest);
  alignBoneLocalTipToWorld(rig.pelvis, 0, 0.5, 0, _ragTarget);
  setTarget(RagdollNodeId.Head);
  alignBoneLocalTipToWorld(rig.torso, 0, 0.72, 0, _ragTarget);

  setTarget(RagdollNodeId.LeftElbow);
  alignBoneSegmentToWorld(rig.leftArm, rig.leftForearm, _ragTarget);
  setTarget(RagdollNodeId.LeftHand);
  alignBoneLocalTipToWorld(rig.leftForearm, 0, -0.26, 0, _ragTarget);

  setTarget(RagdollNodeId.RightElbow);
  alignBoneSegmentToWorld(rig.rightArm, rig.rightForearm, _ragTarget);
  setTarget(RagdollNodeId.RightHand);
  alignBoneLocalTipToWorld(rig.rightForearm, 0, -0.26, 0, _ragTarget);

  setTarget(RagdollNodeId.LeftKnee);
  alignBoneSegmentToWorld(rig.leftLeg, rig.leftShin, _ragTarget);
  setTarget(RagdollNodeId.LeftFoot);
  alignBoneLocalTipToWorld(rig.leftShin, 0, -0.36, 0, _ragTarget);

  setTarget(RagdollNodeId.RightKnee);
  alignBoneSegmentToWorld(rig.rightLeg, rig.rightShin, _ragTarget);
  setTarget(RagdollNodeId.RightFoot);
  alignBoneLocalTipToWorld(rig.rightShin, 0, -0.36, 0, _ragTarget);
}
