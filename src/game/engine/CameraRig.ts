import * as THREE from 'three';
import { WEAPON_SPECS, resolveModifiedWeaponSpec } from '../weapons';
import { getEffectiveReloadScale } from '../holdoutDirector';
import { raycastBoxes, sampleFootGroundY } from '../physics';
import { computeMapGroundSupport } from '../levelLayout';
import { animateHumanoidRig, setFpsBodyRenderMode, updateFirstPersonArmsPose } from '../models';
import {
  WEAPON_CANONICAL_LENGTH_M,
  computeViewmodelStanceAirOffset,
  computeViewmodelSwayAndBob,
  computeWallPullback,
  evaluateInspectTimeline,
  evaluateReloadTimeline,
  stepAdsSpring,
  stepTpsCameraDistance,
  type AdsSpringState,
  type InspectPoseState,
  type ReloadPoseState,
  type ViewmodelStanceAirState,
  type ViewmodelSwayBobState,
  type WallPullbackState,
} from '../viewmodelMath';
import {
  evaluateTraumaShake,
  stepSpring1D,
  type Spring1DState,
  type TraumaShakeSample,
} from '../gameFeelMath';
import { clampAccessibilityScalar } from '../accessibility';
import { MOVEMENT_CONFIG } from '../movementConfig';
import type { EngineContext } from './EngineContext';
import type { RenderPipeline } from './RenderPipeline';

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _v3D = new THREE.Vector3();
const _camFwd = new THREE.Vector3();
const _leftTarget = new THREE.Vector3();
const _rightTarget = new THREE.Vector3();
const _magLocal = new THREE.Vector3();
const _chPos = new THREE.Vector3();
const _shellHandTarget = new THREE.Vector3();
const _magHandTarget = new THREE.Vector3();

const _adsSpringOut: AdsSpringState = { pos: 0, vel: 0 };
const _wallPullOut: WallPullbackState = { pullBackZ: 0, cantPitch: 0, cantYaw: 0 };
const _swayBobOut: ViewmodelSwayBobState = { posX: 0, posY: 0, rollZ: 0 };
const _stanceAirOut: ViewmodelStanceAirState = {
  posX: 0,
  posY: 0,
  posZ: 0,
  rotX: 0,
  rotY: 0,
  rotZ: 0,
};

function samplePlayerFootGround(
  ctx: EngineContext,
  fx: number,
  fz: number,
  refY: number,
): number {
  const baseSupport = computeMapGroundSupport(ctx.mapId, fx, fz).heightY;
  return sampleFootGroundY(fx, refY, fz, ctx.level.colliders, baseSupport);
}
const _reloadPoseOut: ReloadPoseState = {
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
};
const _inspectPoseOut: InspectPoseState = {
  offsetX: 0,
  offsetY: 0,
  offsetZ: 0,
  rotX: 0,
  rotY: 0,
  rotZ: 0,
};
const _springOut: Spring1DState = { pos: 0, vel: 0 };
const _shakeOut: TraumaShakeSample = { pitchRad: 0, yawRad: 0, rollRad: 0 };

const QA_VIEWS: Record<string, { pos: [number, number, number]; lookAt: [number, number, number] }> = {
  yard: { pos: [-16.5, 4.4, 52.0], lookAt: [4.0, 2.4, 14.0] },
  warehouse_ext: { pos: [8.5, 4.0, 32.5], lookAt: [33.5, 3.6, 8.0] },
  warehouse_int: { pos: [24.2, 2.5, 8.8], lookAt: [45.0, 2.7, -2.5] },
  mezzanine: { pos: [41.5, 4.9, -18.5], lookAt: [56.0, 4.1, -14.0] },
  helipad: { pos: [-14.0, 5.2, -39.0], lookAt: [0.0, 1.5, -56.0] },
  karachi_talpur: { pos: [-2.0, 5.0, 74.0], lookAt: [0.0, 11.5, 25.4] },
  karachi_courtyard: { pos: [-14.0, 4.2, 8.0], lookAt: [4.0, 3.0, -8.0] },
  karachi_preedy: { pos: [14.0, 4.8, -46.0], lookAt: [-16.0, 4.0, -44.0] },
};

function resolveQaViewPreset(): { pos: [number, number, number]; lookAt: [number, number, number] } | null {
  if (typeof window === 'undefined' || !window.location?.search) return null;
  const key = new URLSearchParams(window.location.search).get('qaView');
  return key ? QA_VIEWS[key] ?? null : null;
}

export class CameraRig {
  private readonly qaPreset = resolveQaViewPreset();

  public updateCameraAndRigs(ctx: EngineContext, pipeline: RenderPipeline, dt: number): void {
    if (ctx.phase === 'title') {
      const now = performance.now();
      if (ctx.mapId === 'karachi_old_city') {
        // Saddar axial vista along Mir Karam Ali Talpur Road framing shopfronts, signage, rickshaws, wires & 42.6m Empress Clock Tower
        ctx.camera.position.set(
          -2.2 + Math.sin(now * 0.00014) * 5.2,
          6.2 + Math.sin(now * 0.00019) * 0.8,
          74.0 + Math.cos(now * 0.00011) * 4.0,
        );
        ctx.camera.lookAt(0.0, 12.5, 22.0);
      } else if (ctx.mapId === 'movement_lab') {
        ctx.camera.position.set(Math.sin(now * 0.00014) * 26, 12.5, 32.0);
        ctx.camera.lookAt(0, 1.5, -14.0);
      } else {
        // Bounded South-West Logistics Yard sweep (-0.90..-0.34 rad): frames Yard, MRAP, Watchtower & East Warehouse hero facade cleanly
        const angle = -0.62 + Math.sin(now * 0.00012) * 0.26;
        const radius = 52.0;
        ctx.camera.position.set(
          Math.sin(angle) * radius,
          8.8 + Math.sin(now * 0.00018) * 0.85,
          Math.cos(angle) * radius,
        );
        ctx.camera.lookAt(13.0, 3.2, 4.0);
      }
      ctx.fpRoot.visible = false;
      pipeline.viewmodelScene.visible = false;
      ctx.tpsRig.root.visible = false;
      return;
    }

    if (this.qaPreset) {
      ctx.camera.position.set(this.qaPreset.pos[0], this.qaPreset.pos[1], this.qaPreset.pos[2]);
      ctx.camera.lookAt(this.qaPreset.lookAt[0], this.qaPreset.lookAt[1], this.qaPreset.lookAt[2]);
      ctx.fpRoot.visible = false;
      pipeline.viewmodelScene.visible = false;
      ctx.tpsRig.root.visible = false;
      return;
    }

    const activeSlot = ctx.weapons[ctx.activeSlotIndex];
    const baseSpec = WEAPON_SPECS[activeSlot.id];
    const activeSpec = resolveModifiedWeaponSpec(activeSlot.id, ctx.settings.weaponMods);

    // 2nd-order ADS spring scaled by weapon optic/mag ADS handling modifiers
    const adsSpeedScale = activeSpec.adsSpeed / Math.max(1, baseSpec.adsSpeed);
    stepAdsSpring(ctx.adsSpringPos, ctx.adsSpringVel, ctx.isAds ? 1 : 0, dt * adsSpeedScale, _adsSpringOut);
    ctx.adsSpringPos = _adsSpringOut.pos;
    ctx.adsSpringVel = _adsSpringOut.vel;
    ctx.adsBlend = THREE.MathUtils.clamp(ctx.adsSpringPos, 0, 1);

    // 2nd-order visual-only recoil & FOV kick springs (decoupled from actual bullet trajectory)
    stepSpring1D(ctx.visualRecoilPitch, ctx.visualRecoilVelPitch, 0, 28, 0.68, dt, _springOut);
    ctx.visualRecoilPitch = _springOut.pos;
    ctx.visualRecoilVelPitch = _springOut.vel;

    stepSpring1D(ctx.visualRecoilYaw, ctx.visualRecoilVelYaw, 0, 28, 0.68, dt, _springOut);
    ctx.visualRecoilYaw = _springOut.pos;
    ctx.visualRecoilVelYaw = _springOut.vel;

    stepSpring1D(ctx.fovKick, ctx.fovKickVel, 0, 24, 0.72, dt, _springOut);
    ctx.fovKick = _springOut.pos;
    ctx.fovKickVel = _springOut.vel;

    // Smooth World FOV Transition (ADS zoom vs sprint widen + FOV kick) + dedicated Viewmodel FOV (60° -> 52°)
    const sprintFovBonus = ctx.tpsRig.locomotionFsm.sprintBlend * 5.5;
    const baseTargetFov = THREE.MathUtils.lerp(
      ctx.settings.fov + sprintFovBonus,
      activeSpec.adsFov,
      ctx.adsBlend,
    );
    const shakeScale = clampAccessibilityScalar(ctx.settings.screenShakeScale, 1.0);
    const targetFov = THREE.MathUtils.clamp(baseTargetFov + ctx.fovKick * shakeScale, 18, 118);
    if (Math.abs(ctx.camera.fov - targetFov) > 0.03) {
      ctx.camera.fov = THREE.MathUtils.damp(ctx.camera.fov, targetFov, 20, dt);
      ctx.camera.updateProjectionMatrix();
    }
    pipeline.setViewmodelFov(THREE.MathUtils.lerp(60, 52, ctx.adsBlend));

    // Clean aim angles (mechanical recoil + sniper breath sway) vs visual camera shake + visual recoil
    const scopeSwayScale =
      activeSpec.id === 'sniper' && ctx.adsBlend > 0.45
        ? (ctx.isHoldingBreath ? 0.08 : 1.0) * ctx.adsBlend
        : 0;
    const breathPhase = ctx.elapsedSec * 1.6;
    const scopeSwayPitch = Math.sin(breathPhase * 1.4) * 0.0042 * scopeSwayScale;
    const scopeSwayYaw = Math.cos(breathPhase * 0.85) * 0.0032 * scopeSwayScale;
    const effPitch = THREE.MathUtils.clamp(
      ctx.playerPitch + ctx.recoilPitch + scopeSwayPitch,
      -1.42,
      1.42,
    );
    const effYaw = ctx.playerYaw + ctx.recoilYaw + scopeSwayYaw;
    ctx.aimPitch = effPitch;
    ctx.aimYaw = effYaw;

    evaluateTraumaShake(ctx.cameraTrauma, ctx.elapsedSec, _shakeOut);
    const visualPitch = THREE.MathUtils.clamp(
      effPitch + (ctx.visualRecoilPitch + _shakeOut.pitchRad) * shakeScale,
      -1.45,
      1.45,
    );
    const visualYaw = effYaw + (ctx.visualRecoilYaw + _shakeOut.yawRad) * shakeScale;
    const visualRoll = _shakeOut.rollRad * shakeScale;

    // Smooth eye height for crouch/prone + exponential stair smoothing + subtle strafe roll
    const targetEyeY = ctx.isProne
      ? MOVEMENT_CONFIG.eyeHeightProneM
      : ctx.isCrouching
        ? MOVEMENT_CONFIG.eyeHeightCrouchM
        : MOVEMENT_CONFIG.eyeHeightStandingM;
    ctx.crouchCamY = THREE.MathUtils.damp(ctx.crouchCamY, targetEyeY, MOVEMENT_CONFIG.eyeLerpRate, dt);
    ctx.stepCamOffset = THREE.MathUtils.damp(ctx.stepCamOffset, 0, MOVEMENT_CONFIG.stairCamSmoothRate, dt);
    const horizSpeed = ctx.lastActualHorizSpeed;
    const rawVelSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
    const velScale = rawVelSpeed > 1e-4 ? Math.min(1, horizSpeed / rawVelSpeed) : 0;
    const actualVelX = ctx.playerVel.x * velScale;
    const actualVelZ = ctx.playerVel.z * velScale;
    const bobAmp = ctx.isGrounded
      ? Math.min(1, horizSpeed / 6) * (1 - ctx.adsBlend * 0.72) * (ctx.isProne ? 0.45 : 1)
      : 0;
    const bobY = Math.sin(ctx.headBobPhase * 2) * 0.026 * bobAmp;

    const effectiveReloadTime = Math.max(
      0.25,
      activeSpec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks),
    );
    const reloadProgress = ctx.isReloading
      ? THREE.MathUtils.clamp(1 - ctx.reloadTimer / effectiveReloadTime, 0, 1)
      : 0;

    // Wall-clip-safe Q/E tactical lateral lean offset
    const rightX = Math.cos(effYaw);
    const rightZ = -Math.sin(effYaw);
    const strafeVel = actualVelX * rightX + actualVelZ * rightZ;
    const targetMoveTilt =
      ctx.isGrounded && !ctx.vaultState
        ? THREE.MathUtils.clamp(strafeVel / 6.5, -1, 1) * -0.015 * (1 - ctx.adsBlend * 0.7)
        : 0;
    ctx.moveTiltRoll = THREE.MathUtils.damp(ctx.moveTiltRoll, targetMoveTilt, 11, dt);
    const maxLeanOffset = ctx.isProne ? 0.24 : 0.44;
    let leanOffset = ctx.leanBlend * maxLeanOffset;
    if (Math.abs(leanOffset) > 0.01) {
      const sign = Math.sign(leanOffset);
      const leanWallHit = raycastBoxes(
        ctx.playerPos.x,
        ctx.playerPos.y + ctx.crouchCamY + ctx.stepCamOffset,
        ctx.playerPos.z,
        rightX * sign,
        0,
        rightZ * sign,
        Math.abs(leanOffset) + 0.28,
        ctx.level.colliders,
      );
      if (leanWallHit) {
        leanOffset = Math.max(0, leanWallHit.distance - 0.28) * sign;
      }
    }
    ctx.leanActualOffset = leanOffset;
    const effectiveLeanNorm = leanOffset / 0.44;
    const leanDrop = Math.abs(leanOffset) * 0.14;
    const vaultEnv = ctx.vaultState
      ? Math.sin((ctx.vaultState.timer / ctx.vaultState.duration) * Math.PI)
      : 0;
    const vaultDip = vaultEnv * 0.12;
    const latVaultDot = ctx.vaultState
      ? (ctx.vaultState.target.dirX ?? 0) * rightX + (ctx.vaultState.target.dirZ ?? 0) * rightZ
      : 0;
    const vaultSideRoll = -latVaultDot * vaultEnv * 0.095;
    const throwDip =
      ctx.grenadeThrowAnimTimer > 0
        ? Math.sin((ctx.grenadeThrowAnimTimer / 0.28) * Math.PI) * 0.16
        : 0;

    const leftGroundY = samplePlayerFootGround(
      ctx,
      ctx.playerPos.x - rightX * 0.14,
      ctx.playerPos.z - rightZ * 0.14,
      ctx.playerPos.y,
    );
    const rightGroundY = samplePlayerFootGround(
      ctx,
      ctx.playerPos.x + rightX * 0.14,
      ctx.playerPos.z + rightZ * 0.14,
      ctx.playerPos.y,
    );
    const vaultProgress = ctx.vaultState
      ? THREE.MathUtils.clamp(ctx.vaultState.timer / ctx.vaultState.duration, 0, 1)
      : 0;
    const landingImpact = ctx.lastLandingImpactSpeed;
    ctx.lastLandingImpactSpeed = 0;

    if (ctx.settings.perspective === 'fps') {
      ctx.fpRoot.visible = true;
      pipeline.viewmodelScene.visible = true;
      ctx.tpsRig.root.visible = true;

      const fpsFwdX = -Math.sin(effYaw);
      const fpsFwdZ = -Math.cos(effYaw);
      const pitchDownPull = Math.max(0, -effPitch) * 0.08;
      const fpsBodyPull = 0.4 + pitchDownPull + ctx.tpsRig.crouchBlend * 0.12;
      ctx.tpsRig.root.position.set(
        ctx.playerPos.x - fpsFwdX * fpsBodyPull + rightX * (leanOffset * 0.42),
        ctx.playerPos.y,
        ctx.playerPos.z - fpsFwdZ * fpsBodyPull + rightZ * (leanOffset * 0.42),
      );
      ctx.tpsRig.root.rotation.y = effYaw;

      animateHumanoidRig(
        ctx.tpsRig,
        {
          speed: horizSpeed,
          isSprinting: ctx.isSprinting,
          isCrouching: ctx.isCrouching,
          isProne: ctx.isProne,
          isGrounded: ctx.isGrounded && !ctx.vaultState,
          isAiming: ctx.isAds || ctx.mouseFireHeld || ctx.touchFireHeld,
          isAds: ctx.isAds,
          isReloading: ctx.isReloading,
          isDead: ctx.health <= 0,
          aimPitch: THREE.MathUtils.clamp(effPitch * 0.18, -0.15, 0.2),
          hitFlashTimer: ctx.damageFlash > 0.7 ? 0.05 : 0,
          telegraphActive: false,
          weaponId: activeSpec.id,
          reloadProgress,
          leanAngle: effectiveLeanNorm,
          moveVelX: actualVelX,
          moveVelZ: actualVelZ,
          facingYaw: effYaw,
          velY: ctx.playerVel.y,
          isSliding: ctx.slideTimer > 0,
          isVaulting: ctx.vaultState !== null,
          vaultProgress,
          landingImpactSpeed: landingImpact,
          leftGroundY,
          rightGroundY,
          elapsedSec: ctx.elapsedSec,
          allowMixerUpdate: true,
          mixerDt: dt,
        },
        dt,
      );
      setFpsBodyRenderMode(ctx.tpsRig, true, ctx.tpsRig.proneBlend, ctx.crouchCamY);

      ctx.camera.position.set(
        ctx.playerPos.x + rightX * leanOffset,
        ctx.playerPos.y +
          ctx.crouchCamY +
          ctx.stepCamOffset +
          bobY -
          ctx.landDip -
          leanDrop -
          vaultDip * 0.4,
        ctx.playerPos.z + rightZ * leanOffset,
      );
      const slideRoll =
        ctx.slideTimer > 0
          ? Math.sin((ctx.slideTimer / ctx.slideDuration) * Math.PI) * 0.065
          : 0;
      ctx.camera.rotation.order = 'YXZ';
      ctx.camera.rotation.set(
        visualPitch - vaultDip * 0.45,
        visualYaw,
        -effectiveLeanNorm * 0.145 - slideRoll + ctx.moveTiltRoll + visualRoll + vaultSideRoll,
      );

      // Decay sway, recoil kick, blowback & inspect timer
      ctx.swayX = THREE.MathUtils.damp(ctx.swayX, 0, 10, dt);
      ctx.swayY = THREE.MathUtils.damp(ctx.swayY, 0, 10, dt);
      ctx.fpKickZ = THREE.MathUtils.damp(ctx.fpKickZ, 0, 18, dt);
      ctx.fpKickPitch = THREE.MathUtils.damp(ctx.fpKickPitch, 0, 18, dt);
      ctx.fpBlowback = THREE.MathUtils.damp(ctx.fpBlowback, 0, 26, dt);
      if (ctx.fpActionTimer > 0) {
        ctx.fpActionTimer = Math.max(0, ctx.fpActionTimer - dt);
      }
      if (ctx.isAds || ctx.isSprinting || ctx.isReloading || ctx.vaultState) {
        ctx.inspectTimer = 0;
      } else if (ctx.inspectTimer > 0) {
        ctx.inspectTimer = Math.max(0, ctx.inspectTimer - dt);
      }

      // Wall-pullback forward raycast so barrel tucks cleanly near walls/doors
      _camFwd.set(0, 0, -1).applyEuler(ctx.camera.rotation).normalize();
      const barrelCheckLen = WEAPON_CANONICAL_LENGTH_M[activeSpec.id] + 0.16;
      const wallHit = raycastBoxes(
        ctx.camera.position.x,
        ctx.camera.position.y,
        ctx.camera.position.z,
        _camFwd.x,
        _camFwd.y,
        _camFwd.z,
        barrelCheckLen,
        ctx.level.colliders,
      );
      computeWallPullback(wallHit ? wallHit.distance : null, barrelCheckLen, _wallPullOut);
      const targetPullNorm = _wallPullOut.pullBackZ / 0.21;
      ctx.wallPullbackBlend = THREE.MathUtils.damp(ctx.wallPullbackBlend, targetPullNorm, 18, dt);
      const wallPullZ = ctx.wallPullbackBlend * 0.21;
      const wallPullPitch = ctx.wallPullbackBlend * 0.46 * (1 - ctx.adsBlend * 0.55);
      const wallPullYaw = ctx.wallPullbackBlend * 0.34 * (1 - ctx.adsBlend * 0.55);

      const activeWm = ctx.fpWeaponModels.get(activeSpec.id)!;
      const hipX = activeSpec.id === 'pistol' ? 0.145 : 0.168;
      const hipY =
        activeSpec.id === 'pistol'
          ? -0.165
          : activeSpec.id === 'shotgun'
            ? -0.148
            : activeSpec.id === 'sniper'
              ? -0.155
              : -0.162;
      const hipZ =
        activeSpec.id === 'pistol' ? -0.35 : activeSpec.id === 'sniper' ? -0.48 : -0.43;
      const adsX = activeWm.adsOffset.x;
      const adsY = activeWm.adsOffset.y;
      const adsZ = activeWm.adsOffset.z;

      _leftTarget.copy(activeWm.leftHandTarget);
      _rightTarget.copy(activeWm.rightHandTarget);

      let reloadOffsetX = 0;
      let reloadOffsetY = 0;
      let reloadOffsetZ = 0;
      let reloadRotX = 0;
      let reloadRotY = 0;
      let reloadRotZ = 0;

      // Reset mechanical parts to rest before applying current-frame animation
      activeWm.magMesh.position.copy(activeWm.magRestPos);
      activeWm.magMesh.rotation.copy(activeWm.magRestRot);
      activeWm.magMesh.visible = true;
      if (activeWm.slideOrBoltMesh) {
        activeWm.slideOrBoltMesh.position.copy(activeWm.slideOrBoltRestPos);
        activeWm.slideOrBoltMesh.rotation.copy(activeWm.slideOrBoltRestRot);
      }
      if (activeWm.pumpMesh) {
        activeWm.pumpMesh.position.copy(activeWm.pumpRestPos);
      }
      if (activeWm.chargingHandleMesh) {
        activeWm.chargingHandleMesh.position.copy(activeWm.chargingHandleRestPos);
      }

      if (ctx.isReloading) {
        evaluateReloadTimeline(activeSpec.id, reloadProgress, _reloadPoseOut);
        reloadOffsetX = _reloadPoseOut.bodyOffsetX;
        reloadOffsetY = _reloadPoseOut.bodyOffsetY;
        reloadOffsetZ = _reloadPoseOut.bodyOffsetZ;
        reloadRotX = _reloadPoseOut.bodyRotX;
        reloadRotY = _reloadPoseOut.bodyRotY;
        reloadRotZ = _reloadPoseOut.bodyRotZ;

        activeWm.magMesh.visible = _reloadPoseOut.magVisible;
        activeWm.magMesh.position.set(
          activeWm.magRestPos.x + _reloadPoseOut.magOffsetX,
          activeWm.magRestPos.y + _reloadPoseOut.magOffsetY,
          activeWm.magRestPos.z + _reloadPoseOut.magOffsetZ,
        );
        activeWm.magMesh.rotation.set(
          activeWm.magRestRot.x + _reloadPoseOut.magRotX,
          activeWm.magRestRot.y,
          activeWm.magRestRot.z + _reloadPoseOut.magRotZ,
        );

        if (activeWm.pumpMesh) {
          activeWm.pumpMesh.position.z = activeWm.pumpRestPos.z + _reloadPoseOut.pumpOffsetZ;
        }
        if (activeWm.chargingHandleMesh) {
          activeWm.chargingHandleMesh.position.z =
            activeWm.chargingHandleRestPos.z + _reloadPoseOut.chargingOffsetZ;
        }
        if (activeWm.slideOrBoltMesh) {
          activeWm.slideOrBoltMesh.position.x =
            activeWm.slideOrBoltRestPos.x + _reloadPoseOut.boltOffsetX;
          activeWm.slideOrBoltMesh.position.z =
            activeWm.slideOrBoltRestPos.z + _reloadPoseOut.boltOffsetZ;
          activeWm.slideOrBoltMesh.rotation.x =
            activeWm.slideOrBoltRestRot.x + _reloadPoseOut.boltRotX;
        }

        if (_reloadPoseOut.leftHandMode === 'shellFeed') {
          _shellHandTarget.set(-0.02, -0.14 + _reloadPoseOut.leftHandExtraY, -0.03);
          _leftTarget.lerp(_shellHandTarget, _reloadPoseOut.leftHandBlend);
        } else if (_reloadPoseOut.leftHandMode === 'pump') {
          _leftTarget.z += _reloadPoseOut.leftHandExtraZ;
        } else if (_reloadPoseOut.leftHandMode === 'magwell') {
          _magLocal.set(
            activeSpec.id === 'pistol' ? 0.01 : 0,
            -0.08,
            activeSpec.id === 'pistol' ? 0.02 : -0.075,
          );
          _magHandTarget.set(
            _magLocal.x + _reloadPoseOut.leftHandExtraX,
            _magLocal.y + _reloadPoseOut.leftHandExtraY,
            _magLocal.z + _reloadPoseOut.leftHandExtraZ,
          );
          _leftTarget.lerp(_magHandTarget, _reloadPoseOut.leftHandBlend);
        } else if (_reloadPoseOut.leftHandMode === 'charging') {
          if (activeSpec.id === 'smg') {
            _chPos.set(-0.032, 0.055, -0.2 + _reloadPoseOut.leftHandExtraZ);
          } else if (activeSpec.id === 'pistol') {
            _chPos.set(-0.028, 0.05, -0.02 + _reloadPoseOut.leftHandExtraZ * 0.75);
          } else {
            _chPos.set(-0.025, 0.055, 0.09 + _reloadPoseOut.leftHandExtraZ);
          }
          _leftTarget.lerp(_chPos, _reloadPoseOut.leftHandBlend);
        }
      } else {
        // Live Firing Mechanical Action Cycles (Blowback, Empty Slide Lock, Bolt Action, Shotgun Pump)
        if (activeSpec.id === 'pistol' && activeWm.slideOrBoltMesh) {
          const slideLock = activeSlot.mag === 0 ? 1.0 : 0.0;
          const kick = Math.max(ctx.fpBlowback, slideLock);
          activeWm.slideOrBoltMesh.position.x = activeWm.slideOrBoltRestPos.x - kick * 0.042;
        } else if ((activeSpec.id === 'ar' || activeSpec.id === 'smg') && activeWm.slideOrBoltMesh) {
          activeWm.slideOrBoltMesh.position.z =
            activeWm.slideOrBoltRestPos.z + ctx.fpBlowback * 0.042;
        } else if (
          ctx.fpActionWeapon === 'shotgun' &&
          activeSpec.id === 'shotgun' &&
          ctx.fpActionTimer > 0 &&
          ctx.fpActionDuration > 0
        ) {
          const p = 1 - ctx.fpActionTimer / ctx.fpActionDuration;
          if (p > 0.22 && p < 0.88) {
            const rack = Math.sin(((p - 0.22) / 0.66) * Math.PI);
            if (activeWm.pumpMesh) {
              activeWm.pumpMesh.position.z = activeWm.pumpRestPos.z + rack * 0.085;
            }
            if (activeWm.slideOrBoltMesh) {
              activeWm.slideOrBoltMesh.position.z = activeWm.slideOrBoltRestPos.z + rack * 0.058;
            }
            _leftTarget.z += rack * 0.085;
            reloadRotZ += rack * 0.08;
          }
        } else if (
          ctx.fpActionWeapon === 'sniper' &&
          activeSpec.id === 'sniper' &&
          ctx.fpActionTimer > 0 &&
          ctx.fpActionDuration > 0
        ) {
          const p = 1 - ctx.fpActionTimer / ctx.fpActionDuration;
          if (p > 0.2 && p < 0.92) {
            const cyc = (p - 0.2) / 0.72;
            const cant = Math.sin(cyc * Math.PI);
            reloadRotZ += cant * 0.16;
            reloadOffsetY -= cant * 0.015;
            const pull = cyc > 0.2 && cyc < 0.8 ? Math.sin(((cyc - 0.2) / 0.6) * Math.PI) : 0;
            if (activeWm.slideOrBoltMesh) {
              const lift = Math.sin(cyc * Math.PI);
              activeWm.slideOrBoltMesh.rotation.x = activeWm.slideOrBoltRestRot.x - lift * 0.62;
              activeWm.slideOrBoltMesh.position.x = activeWm.slideOrBoltRestPos.x - pull * 0.065;
            }
            _rightTarget.y += cant * 0.04;
            _rightTarget.z -= pull * 0.04;
          }
        }
      }

      updateFirstPersonArmsPose(ctx.fpArms, _rightTarget, _leftTarget, activeSpec.id);

      const tpsFsm = ctx.tpsRig.locomotionFsm;
      const moveRatio = ctx.isGrounded ? Math.min(1, horizSpeed / 6.2) : 0;
      computeViewmodelSwayAndBob(
        ctx.swayX,
        ctx.swayY,
        ctx.headBobPhase,
        moveRatio,
        ctx.adsBlend,
        tpsFsm.sprintBlend,
        Math.max(tpsFsm.crouchBlend, tpsFsm.proneBlend),
        _swayBobOut,
        breathPhase,
        activeSpec.id === 'sniper' && ctx.isHoldingBreath ? 1 : 0,
      );

      computeViewmodelStanceAirOffset(
        {
          sprintBlend: ctx.isReloading ? 0 : tpsFsm.sprintBlend,
          crouchBlend: tpsFsm.crouchBlend,
          proneBlend: tpsFsm.proneBlend,
          adsBlend: ctx.adsBlend,
          isGrounded: ctx.isGrounded && !ctx.vaultState,
          velY: ctx.playerVel.y,
          landDip: ctx.landDip,
        },
        _stanceAirOut,
      );

      const inspectProgress =
        ctx.inspectTimer > 0 && ctx.inspectDuration > 0
          ? 1 - ctx.inspectTimer / ctx.inspectDuration
          : 0;
      evaluateInspectTimeline(inspectProgress, _inspectPoseOut);

      const switchDrop = ctx.weaponSwitchTimer > 0 ? -0.22 * (ctx.weaponSwitchTimer / 0.24) : 0;
      const meleeEnv = ctx.meleeAnimTimer > 0 ? Math.sin((ctx.meleeAnimTimer / 0.26) * Math.PI) : 0;

      // Subtle ADS overshoot spring applied directly to weapon positioning
      const adsSpring = ctx.adsSpringPos;

      ctx.fpRoot.position.set(
        THREE.MathUtils.lerp(hipX, adsX, adsSpring) +
          _swayBobOut.posX +
          _stanceAirOut.posX +
          reloadOffsetX +
          _inspectPoseOut.offsetX -
          meleeEnv * 0.08,
        THREE.MathUtils.lerp(hipY, adsY, adsSpring) +
          _swayBobOut.posY +
          _stanceAirOut.posY +
          reloadOffsetY +
          _inspectPoseOut.offsetY +
          switchDrop -
          vaultDip -
          throwDip +
          meleeEnv * 0.02,
        THREE.MathUtils.lerp(hipZ, adsZ, adsSpring) +
          _stanceAirOut.posZ +
          ctx.fpKickZ +
          wallPullZ +
          reloadOffsetZ +
          _inspectPoseOut.offsetZ -
          meleeEnv * 0.16,
      );
      ctx.fpRoot.rotation.set(
        ctx.fpKickPitch +
          _stanceAirOut.rotX +
          wallPullPitch +
          reloadRotX +
          _inspectPoseOut.rotX -
          vaultDip * 1.1 -
          throwDip * 1.4 -
          meleeEnv * 0.26,
        _stanceAirOut.rotY +
          wallPullYaw +
          reloadRotY +
          _inspectPoseOut.rotY +
          meleeEnv * 0.42,
        _stanceAirOut.rotZ +
          _swayBobOut.rollZ +
          reloadRotZ +
          _inspectPoseOut.rotZ -
          effectiveLeanNorm * 0.06 +
          vaultSideRoll * 0.8 +
          meleeEnv * 0.34,
      );

      if (ctx.fpMuzzleTimer > 0) {
        ctx.fpMuzzleTimer -= dt;
        ctx.fpMuzzleFlash.position.copy(activeWm.muzzleLocalPos);
        ctx.fpMuzzleFlash.visible = true;
        ctx.fpMuzzleFlash.rotation.z += dt * 40;
      } else {
        ctx.fpMuzzleFlash.visible = false;
      }
    } else {
      // Over-The-Shoulder TPP Camera with Multi-Whisker Collision & Asymmetric Pull-In Damping
      ctx.fpRoot.visible = false;
      pipeline.viewmodelScene.visible = false;
      ctx.tpsRig.root.visible = true;

      ctx.tpsRig.root.position.copy(ctx.playerPos);
      ctx.tpsRig.root.rotation.y = effYaw;
      animateHumanoidRig(
        ctx.tpsRig,
        {
          speed: horizSpeed,
          isSprinting: ctx.isSprinting,
          isCrouching: ctx.isCrouching,
          isProne: ctx.isProne,
          isGrounded: ctx.isGrounded && !ctx.vaultState,
          isAiming: ctx.isAds || ctx.mouseFireHeld || ctx.touchFireHeld,
          isAds: ctx.isAds,
          isReloading: ctx.isReloading,
          isDead: ctx.health <= 0,
          aimPitch: effPitch,
          hitFlashTimer: ctx.damageFlash > 0.7 ? 0.05 : 0,
          telegraphActive: false,
          weaponId: activeSpec.id,
          reloadProgress,
          leanAngle: effectiveLeanNorm,
          moveVelX: actualVelX,
          moveVelZ: actualVelZ,
          facingYaw: effYaw,
          velY: ctx.playerVel.y,
          isSliding: ctx.slideTimer > 0,
          isVaulting: ctx.vaultState !== null,
          vaultProgress,
          landingImpactSpeed: landingImpact,
          leftGroundY,
          rightGroundY,
          elapsedSec: ctx.elapsedSec,
          allowMixerUpdate: true,
          mixerDt: dt,
        },
        dt,
      );
      setFpsBodyRenderMode(ctx.tpsRig, false, ctx.tpsRig.proneBlend);

      const tpsCollStart = performance.now();
      const tpsFsm = ctx.tpsRig.locomotionFsm;
      const shoulderAnchor = _v3A.set(
        ctx.playerPos.x + rightX * (0.56 + leanOffset * 1.1),
        ctx.playerPos.y +
          ctx.crouchCamY +
          ctx.stepCamOffset +
          THREE.MathUtils.lerp(0.12, 0.24, tpsFsm.proneBlend) -
          tpsFsm.slideBlend * 0.14 -
          ctx.landDip -
          leanDrop,
        ctx.playerPos.z + rightZ * (0.56 + leanOffset * 1.1),
      );

      const stanceCamDist =
        2.42 +
        tpsFsm.sprintBlend * 0.16 -
        tpsFsm.crouchBlend * 0.18 -
        tpsFsm.proneBlend * 0.16 +
        tpsFsm.slideBlend * 0.14;
      const camDist = THREE.MathUtils.lerp(stanceCamDist, 1.38, ctx.adsBlend);
      const backDir = _v3B
        .set(
          Math.sin(effYaw) * Math.cos(effPitch),
          -Math.sin(effPitch),
          Math.cos(effYaw) * Math.cos(effPitch),
        )
        .normalize();

      let closestHitDist: number | null = null;
      const centerHit = raycastBoxes(
        shoulderAnchor.x,
        shoulderAnchor.y,
        shoulderAnchor.z,
        backDir.x,
        backDir.y,
        backDir.z,
        camDist,
        ctx.level.colliders,
      );
      if (centerHit) closestHitDist = centerHit.distance;

      for (let wi = 0; wi < 4; wi++) {
        const wSide = wi === 0 ? -0.16 : wi === 1 ? 0.16 : 0;
        const wUp = wi === 2 ? 0.13 : wi === 3 ? -0.1 : 0;
        const wh = raycastBoxes(
          shoulderAnchor.x + rightX * wSide,
          shoulderAnchor.y + wUp,
          shoulderAnchor.z + rightZ * wSide,
          backDir.x,
          backDir.y,
          backDir.z,
          camDist,
          ctx.level.colliders,
        );
        if (wh && (closestHitDist === null || wh.distance < closestHitDist)) {
          closestHitDist = wh.distance;
        }
      }

      ctx.tpsCamDist = stepTpsCameraDistance(
        ctx.tpsCamDist,
        camDist,
        closestHitDist,
        dt,
        ctx.snapCameraImmediate,
      );

      const desiredCamPos = _v3C.copy(shoulderAnchor).addScaledVector(backDir, ctx.tpsCamDist);
      if (ctx.snapCameraImmediate) {
        ctx.camera.position.copy(desiredCamPos);
        ctx.snapCameraImmediate = false;
      } else {
        const followAlpha = 1 - Math.exp(-42 * Math.min(0.1, dt));
        ctx.camera.position.lerp(desiredCamPos, followAlpha);
      }

      // Guard against corner wall clipping during rapid camera sweeps
      _v3D.subVectors(ctx.camera.position, shoulderAnchor);
      const camToAnchorLen = _v3D.length();
      if (camToAnchorLen > 0.01) {
        _v3D.divideScalar(camToAnchorLen);
        const guardHit = raycastBoxes(
          shoulderAnchor.x,
          shoulderAnchor.y,
          shoulderAnchor.z,
          _v3D.x,
          _v3D.y,
          _v3D.z,
          camToAnchorLen,
          ctx.level.colliders,
        );
        if (guardHit && guardHit.distance - 0.18 < camToAnchorLen) {
          ctx.camera.position
            .copy(shoulderAnchor)
            .addScaledVector(_v3D, Math.max(0.45, guardHit.distance - 0.18));
        }
      }
      ctx.lastTpsCamCollisionMs = performance.now() - tpsCollStart;

      ctx.camera.rotation.order = 'YXZ';
      ctx.camera.rotation.set(
        visualPitch,
        visualYaw,
        -effectiveLeanNorm * 0.085 + visualRoll * 0.75 + vaultSideRoll * 0.65,
      );
    }
  }
}
