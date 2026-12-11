import * as THREE from 'three';
import { computeRecoilResetStep, resolveModifiedWeaponSpec } from '../weapons';
import { isActionKeyHeld } from '../inputConfig';
import { MOVEMENT_CONFIG } from '../movementConfig';
import { computeMapGroundSupport } from '../levelLayout';
import {
  createMovementStepResult,
  stepPlayerMovement,
  type MovementStepInput,
  type MovementStepState,
} from '../movementPhysics';
import {
  computeSlideSpeed,
  computeTargetIntelSummary,
  hasLineOfSight,
  raycastBoxes,
  raycastCapsule,
  raycastSphere,
  resolveDirectionalVaultTarget,
  resolveSafePlayerStance,
  stepStairSmoothingOffset,
  type EnemyHitCapsule,
  type PlayerStance,
} from '../physics';
import { computeStaminaBreathingState } from '../audioMath';
import { stepSubtitleQueue } from '../accessibility';
import type { EnemyUnit } from '../ai';
import { extractRigHitCapsules } from '../models';
import type { EngineContext } from './EngineContext';
import type { RenderPipeline } from './RenderPipeline';
import type { HudBridge } from './HudBridge';
import type { MissionController } from './MissionController';
import type { CombatSystem } from './CombatSystem';

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3Muzzle = new THREE.Vector3();
const _aimEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _aimQuat = new THREE.Quaternion();
const _scanCapsules: EnemyHitCapsule[] = [];
const _stepInput: MovementStepInput = {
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
};
const _stepState: MovementStepState = {
  posX: 0,
  posY: 0,
  posZ: 0,
  velX: 0,
  velY: 0,
  velZ: 0,
  grounded: true,
  coyoteTimer: 0,
};
const _stepResult = createMovementStepResult(16);

function mapGroundSupportFnSector09(x: number, z: number) {
  return computeMapGroundSupport('sector_09', x, z);
}
function mapGroundSupportFnKarachi(x: number, z: number) {
  return computeMapGroundSupport('karachi_old_city', x, z);
}
function mapGroundSupportFnLab(x: number, z: number) {
  return computeMapGroundSupport('movement_lab', x, z);
}

export class PlayerController {
  public updatePlayer(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hudBridge: HudBridge,
    missionController: MissionController,
    combat: CombatSystem,
    dt: number,
  ): void {
    // Cooldowns & timers
    ctx.fireCooldown = Math.max(0, ctx.fireCooldown - dt);
    ctx.weaponSwitchTimer = Math.max(0, ctx.weaponSwitchTimer - dt);
    ctx.damageFlash = Math.max(0, ctx.damageFlash - dt * 2.2);
    ctx.suppressionFlash = Math.max(0, ctx.suppressionFlash - dt * 2.4);
    ctx.flashBlindAlpha = Math.max(
      0,
      ctx.flashBlindAlpha - dt * (ctx.perks.includes('blast_shield') ? 0.85 : 0.48),
    );
    ctx.nearMissAudioCooldown = Math.max(0, ctx.nearMissAudioCooldown - dt);
    ctx.cameraTrauma = Math.max(0, ctx.cameraTrauma - dt * 1.9);
    ctx.landDip = THREE.MathUtils.damp(ctx.landDip, 0, 14, dt);

    pipeline.updateLowHealthGrade(ctx.health, dt, ctx.suppressionFlash);

    for (let i = ctx.recentEnemyShots.length - 1; i >= 0; i--) {
      ctx.recentEnemyShots[i].age += dt;
      if (ctx.recentEnemyShots[i].age > 2.4) {
        ctx.recentEnemyShots.splice(i, 1);
      }
    }

    if (ctx.hitMarkerTimer > 0) {
      ctx.hitMarkerTimer -= dt;
      if (ctx.hitMarkerTimer <= 0) ctx.hitMarkerType = 'none';
    }
    if (ctx.pickupNoticeTimer > 0) {
      ctx.pickupNoticeTimer -= dt;
      if (ctx.pickupNoticeTimer <= 0) ctx.pickupNotice = null;
    }
    if (ctx.stageBannerTimer > 0) {
      ctx.stageBannerTimer -= dt;
      if (ctx.stageBannerTimer <= 0) ctx.stageBanner = null;
    }
    if (ctx.combatCalloutTimer > 0) {
      ctx.combatCalloutTimer -= dt;
      if (ctx.combatCalloutTimer <= 0) ctx.combatCallout = null;
    }
    if (ctx.multiKillWindow > 0) {
      ctx.multiKillWindow = Math.max(0, ctx.multiKillWindow - dt);
      if (ctx.multiKillWindow <= 0) ctx.multiKillCount = 0;
    }
    if (ctx.subtitleCues.length > 0) {
      stepSubtitleQueue(ctx.subtitleCues, dt);
    }

    if (ctx.isReloading) {
      ctx.reloadTimer -= dt;
      if (ctx.reloadTimer <= 0) {
        combat.finishReload(ctx, hudBridge);
      }
    }

    // Recoil exponential recovery with brief post-shot delay & manual compensation clamping
    const wSpec = resolveModifiedWeaponSpec(
      combat.getActiveWeaponSlot(ctx).id,
      ctx.settings.weaponMods,
    );
    const recRes = computeRecoilResetStep({
      recoilPitch: ctx.recoilPitch,
      recoilYaw: ctx.recoilYaw,
      recoveryRate: wSpec.recoilRecovery * 18,
      recoveryDelayRemaining: ctx.recoilRecoveryDelayTimer,
      manualCompensationPitch: ctx.manualRecoilCompPitch,
      dt,
    });
    ctx.recoilPitch = recRes.recoilPitch;
    ctx.recoilYaw = recRes.recoilYaw;
    ctx.recoilRecoveryDelayTimer = recRes.recoveryDelayRemaining;
    ctx.manualRecoilCompPitch = recRes.manualCompensationPitch;
    ctx.recoilBloom = Math.max(0, ctx.recoilBloom - dt * 0.055);
    const binds = ctx.settings.keybinds;
    const kbFireHeld = isActionKeyHeld(ctx.keys, binds, 'fire');
    if (!ctx.mouseFireHeld && !kbFireHeld && !ctx.gamepadFireHeld) {
      ctx.shotIndexInBurst = 0;
    }

    const kbFwd =
      (isActionKeyHeld(ctx.keys, binds, 'moveForward') ? 1 : 0) -
      (isActionKeyHeld(ctx.keys, binds, 'moveBack') ? 1 : 0);
    const kbStrafe =
      (isActionKeyHeld(ctx.keys, binds, 'moveRight') ? 1 : 0) -
      (isActionKeyHeld(ctx.keys, binds, 'moveLeft') ? 1 : 0);

    const wantsMoveFwd = THREE.MathUtils.clamp(
      kbFwd + ctx.virtualMoveY + ctx.gamepadMoveY,
      -1,
      1,
    );
    const wantsMoveStrafe = THREE.MathUtils.clamp(
      kbStrafe + ctx.virtualMoveX + ctx.gamepadMoveX,
      -1,
      1,
    );

    const hasMoveInput = Math.abs(wantsMoveFwd) > 0.05 || Math.abs(wantsMoveStrafe) > 0.05;
    const explicitSprintHeld = isActionKeyHeld(ctx.keys, binds, 'sprint');
    const sprintRequested = explicitSprintHeld || ctx.virtualSprint || ctx.gamepadSprint;

    // Stances: Prone, Crouch (Hold or Toggle), Tactical Sprint-Slide, ADS, Lean, Sprint
    const crouchHeldOrToggled =
      (ctx.settings.crouchMode ?? 'hold') === 'toggle'
        ? ctx.crouchToggleActive
        : isActionKeyHeld(ctx.keys, binds, 'crouch');
    const crouchRequested = crouchHeldOrToggled || ctx.touchCrouchActive || ctx.gamepadCrouchHeld;
    const crouchJustTriggered = crouchRequested && !ctx.prevCrouchRequested;
    ctx.prevCrouchRequested = crouchRequested;

    let proneRequested =
      ctx.proneToggleActive || ctx.touchProneActive || ctx.gamepadProneActive;

    // Sync authoritative position to currPlayerPos during fixed physics tick
    ctx.playerPos.copy(ctx.currPlayerPos);

    // Pressing explicit Sprint+Forward or Jump while prone smoothly stands the soldier back up (if overhead allows)
    if (
      proneRequested &&
      ((explicitSprintHeld && wantsMoveFwd > 0.45 && ctx.slideTimer <= 0) ||
        (ctx.isGrounded && ctx.jumpBufferedTimer > 0))
    ) {
      if (ctx.jumpBufferedTimer > 0) {
        ctx.jumpBufferedTimer = 0;
      }
      ctx.proneToggleActive = false;
      ctx.touchProneActive = false;
      ctx.gamepadProneActive = false;
      proneRequested = false;
    }

    if (ctx.slideCooldownTimer > 0) {
      ctx.slideCooldownTimer = Math.max(0, ctx.slideCooldownTimer - dt);
    }

    if (
      crouchJustTriggered &&
      !proneRequested &&
      !ctx.isProne &&
      ctx.isSprinting &&
      ctx.isGrounded &&
      !ctx.vaultState &&
      ctx.slideTimer <= 0 &&
      ctx.slideCooldownTimer <= 0 &&
      ctx.stamina >= MOVEMENT_CONFIG.slideStaminaCost
    ) {
      ctx.slideTimer = 0.001;
      ctx.slideDuration = MOVEMENT_CONFIG.slideDurationSec;
      ctx.crouchToggleActive = false;
      const spd = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
      if (spd > 0.2) {
        ctx.slideDirX = ctx.playerVel.x / spd;
        ctx.slideDirZ = ctx.playerVel.z / spd;
      } else {
        ctx.slideDirX = -Math.sin(ctx.playerYaw);
        ctx.slideDirZ = -Math.cos(ctx.playerYaw);
      }
      ctx.slideDustAccum = 0;
      ctx.stamina = Math.max(0, ctx.stamina - MOVEMENT_CONFIG.slideStaminaCost);
      ctx.audio.playGearRustle('slide');
      ctx.vfx.spawnImpact(
        ctx.playerPos.x,
        ctx.playerPos.y + 0.05,
        ctx.playerPos.z,
        0,
        1,
        0,
        'dirt',
        false,
      );
    }

    if (
      (ctx.touchCrouchActive || ctx.crouchToggleActive) &&
      explicitSprintHeld &&
      wantsMoveFwd > 0.45 &&
      ctx.slideTimer <= 0 &&
      !proneRequested
    ) {
      if (resolveSafePlayerStance(ctx.currPlayerPos, 'stand', ctx.level.colliders) === 'stand') {
        ctx.touchCrouchActive = false;
        ctx.crouchToggleActive = false;
      }
    }

    if (ctx.slideTimer > 0) {
      ctx.slideTimer += dt;
      if (ctx.slideTimer >= ctx.slideDuration || ctx.vaultState !== null || proneRequested) {
        ctx.slideTimer = 0;
        ctx.slideCooldownTimer = MOVEMENT_CONFIG.slideCooldownSec;
      }
    }

    const crouchAfterCancel =
      ((ctx.settings.crouchMode ?? 'hold') === 'toggle'
        ? ctx.crouchToggleActive
        : isActionKeyHeld(ctx.keys, binds, 'crouch')) ||
      ctx.touchCrouchActive ||
      ctx.gamepadCrouchHeld;

    const desiredStance: PlayerStance = proneRequested
      ? 'prone'
      : crouchAfterCancel || ctx.slideTimer > 0
        ? 'crouch'
        : 'stand';
    const resolvedStance = resolveSafePlayerStance(ctx.currPlayerPos, desiredStance, ctx.level.colliders);
    if (ctx.slideTimer > 0 && resolvedStance === 'prone') {
      ctx.slideTimer = 0;
    }

    ctx.isProne = resolvedStance === 'prone';
    ctx.isCrouching = resolvedStance === 'crouch';
    if (ctx.isProne !== ctx.wasProne) {
      ctx.audio.playGearRustle('prone');
    } else if (ctx.isCrouching !== ctx.wasCrouching && ctx.slideTimer <= 0 && !ctx.isProne) {
      ctx.audio.playGearRustle('crouch');
    }
    ctx.wasProne = ctx.isProne;
    ctx.wasCrouching = ctx.isCrouching;

    ctx.isAds =
      (ctx.mouseAdsHeld || ctx.touchAdsActive || ctx.gamepadAdsHeld) &&
      !ctx.isReloading &&
      !ctx.vaultState &&
      !ctx.grenadeCookActive;
    if (ctx.isAds && !ctx.wasAds) {
      ctx.audio.playGearRustle('ads');
    }
    ctx.wasAds = ctx.isAds;
    if (!ctx.isAds || wSpec.id !== 'sniper') {
      ctx.touchHoldBreathActive = false;
    }
    if (ctx.grenadeThrowAnimTimer > 0) {
      ctx.grenadeThrowAnimTimer = Math.max(0, ctx.grenadeThrowAnimTimer - dt);
    }
    if (ctx.meleeCooldown > 0) {
      ctx.meleeCooldown = Math.max(0, ctx.meleeCooldown - dt);
    }
    if (ctx.meleeAnimTimer > 0) {
      ctx.meleeAnimTimer = Math.max(0, ctx.meleeAnimTimer - dt);
    }

    const canInteractNow = hudBridge.getInteractionPrompt(ctx) !== null;
    const sameInteractLeanKey = (binds?.leanRight ?? 'KeyE') === (binds?.interact ?? 'KeyE');
    const kbLean =
      (isActionKeyHeld(ctx.keys, binds, 'leanRight') && (!sameInteractLeanKey || !canInteractNow)
        ? 1
        : 0) - (isActionKeyHeld(ctx.keys, binds, 'leanLeft') ? 1 : 0);
    const desiredLean = THREE.MathUtils.clamp(kbLean + ctx.touchLeanTarget, -1, 1);
    ctx.leanBlend = THREE.MathUtils.damp(
      ctx.leanBlend,
      ctx.isSprinting || ctx.vaultState ? 0 : desiredLean * (ctx.isProne ? 0.65 : 1),
      13,
      dt,
    );

    const wantsSprint =
      sprintRequested &&
      wantsMoveFwd > 0.35 &&
      !ctx.isCrouching &&
      !ctx.isProne &&
      !ctx.isAds &&
      !ctx.vaultState &&
      ctx.slideTimer <= 0 &&
      ctx.stamina > 6;

    const wantsBreathHold =
      (isActionKeyHeld(ctx.keys, binds, 'sprint') || ctx.touchHoldBreathActive) &&
      ctx.isAds &&
      wSpec.id === 'sniper' &&
      ctx.stamina > (ctx.isHoldingBreath ? 0.5 : 6);
    if (!wantsBreathHold && ctx.stamina <= 0.5) {
      ctx.touchHoldBreathActive = false;
    }
    ctx.isHoldingBreath = wantsBreathHold;
    if (ctx.wasHoldingBreath && !ctx.isHoldingBreath && ctx.stamina < 88) {
      ctx.audio.playBreathCycle(0.68, ctx.stamina < 20);
      ctx.breathFoleyTimer = 0.72;
    }
    ctx.wasHoldingBreath = ctx.isHoldingBreath;

    ctx.isSprinting = wantsSprint && hasMoveInput;
    if (ctx.isSprinting && ctx.touchLeanTarget !== 0) {
      ctx.touchLeanTarget = 0;
    }
    if (ctx.isSprinting) {
      ctx.stamina = Math.max(0, ctx.stamina - 22 * dt);
    } else if (ctx.isHoldingBreath) {
      ctx.stamina = Math.max(0, ctx.stamina - 18 * dt);
    } else if (ctx.slideTimer <= 0) {
      ctx.stamina = Math.min(100, ctx.stamina + 16 * dt);
    }

    ctx.breathFoleyTimer = Math.max(0, ctx.breathFoleyTimer - dt);
    const breathState = computeStaminaBreathingState(
      ctx.stamina,
      ctx.isSprinting,
      ctx.isHoldingBreath,
    );
    if (breathState.shouldBreathe && ctx.breathFoleyTimer <= 0) {
      ctx.audio.playBreathCycle(breathState.intensity, breathState.isGasp);
      ctx.breathFoleyTimer = breathState.intervalSec;
    }

    combat.updateGrenadeCook(ctx, hudBridge, dt);

    // Firing (auto, semi, or buffered tap)
    if (
      (ctx.mouseFireHeld ||
        kbFireHeld ||
        ctx.touchFireHeld ||
        ctx.gamepadFireHeld ||
        ctx.fireBuffered) &&
      !ctx.vaultState &&
      !ctx.grenadeCookActive
    ) {
      ctx.fireBuffered = false;
      combat.firePlayerWeapon(ctx, hudBridge);
    } else {
      ctx.fireBuffered = false;
    }

    // Compute world-space movement wish direction relative to playerYaw
    const sinY = Math.sin(ctx.playerYaw);
    const cosY = Math.cos(ctx.playerYaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;

    // Obstacle Vault / Mantle execution & availability check
    if (ctx.vaultState) {
      ctx.canVaultNow = false;
      ctx.vaultState.timer += dt;
      const rawT = Math.min(1, ctx.vaultState.timer / ctx.vaultState.duration);
      const easeXZ = rawT * rawT * (3 - 2 * rawT);
      const { startX, startY, startZ, target } = ctx.vaultState;

      const prevVx = ctx.currPlayerPos.x;
      const prevVz = ctx.currPlayerPos.z;
      ctx.currPlayerPos.x = THREE.MathUtils.lerp(startX, target.landX, easeXZ);
      ctx.currPlayerPos.z = THREE.MathUtils.lerp(startZ, target.landZ, easeXZ);

      // Quadratic Bezier passing exactly through apexY at t = 0.5
      const ctrlY = 2 * target.apexY - 0.5 * (startY + target.landY);
      const omt = 1 - rawT;
      ctx.currPlayerPos.y = omt * omt * startY + 2 * omt * rawT * ctrlY + rawT * rawT * target.landY;
      ctx.playerPos.copy(ctx.currPlayerPos);
      ctx.playerVel.set(0, 0, 0);
      ctx.lastActualHorizSpeed = Math.hypot(ctx.currPlayerPos.x - prevVx, ctx.currPlayerPos.z - prevVz) / Math.max(1e-4, dt);

      const dbg = ctx.movementDebug;
      dbg.state = 'vault';
      dbg.stance = ctx.isProne ? 'prone' : ctx.isCrouching ? 'crouch' : 'stand';
      dbg.posX = ctx.currPlayerPos.x;
      dbg.posY = ctx.currPlayerPos.y;
      dbg.posZ = ctx.currPlayerPos.z;
      dbg.velX = 0;
      dbg.velY = 0;
      dbg.velZ = 0;
      dbg.horizSpeed = 0;
      dbg.actualHorizSpeed = ctx.lastActualHorizSpeed;
      dbg.targetHorizSpeed = ctx.lastActualHorizSpeed;
      dbg.accelMps2 = 0;
      dbg.grounded = false;
      dbg.contactCount = 0;

      if (rawT >= 1) {
        const vxDir = target.landX - startX;
        const vzDir = target.landZ - startZ;
        const vLen = Math.hypot(vxDir, vzDir) || 1;
        const exitSpeed = Math.max(3.6, Math.min(7.2, ctx.vaultState.preVaultSpeed));
        ctx.currPlayerPos.set(target.landX, target.landY, target.landZ);
        ctx.playerPos.copy(ctx.currPlayerPos);
        ctx.playerVel.set((vxDir / vLen) * exitSpeed, 0, (vzDir / vLen) * exitSpeed);
        ctx.isGrounded = true;
        ctx.coyoteTimer = MOVEMENT_CONFIG.coyoteTimeSec;
        ctx.tpsRig.landSquash = 0.7;
        ctx.landDip = 0.08;
        ctx.lastLandingImpactSpeed = Math.max(ctx.lastLandingImpactSpeed ?? 0, 3.2);
        ctx.vaultState = null;
        ctx.audio.playFootstep('concrete', true);
        ctx.vfx.spawnImpact(
          ctx.currPlayerPos.x,
          ctx.currPlayerPos.y + 0.04,
          ctx.currPlayerPos.z,
          0,
          1,
          0,
          'dirt',
          false,
        );
      }
    } else {
      // Forward is (-sinY, -cosY), Right is (cosY, -sinY)
      let wishX = fwdX * wantsMoveFwd + cosY * wantsMoveStrafe;
      let wishZ = fwdZ * wantsMoveFwd - sinY * wantsMoveStrafe;
      const wishLen = Math.hypot(wishX, wishZ);
      if (wishLen > 1) {
        wishX /= wishLen;
        wishZ /= wishLen;
      }

      let slideVelX = 0;
      let slideVelZ = 0;
      if (ctx.slideTimer > 0) {
        const slideSpeed = computeSlideSpeed(
          ctx.slideTimer,
          ctx.slideDuration,
          MOVEMENT_CONFIG.slideInitSpeedMps,
          MOVEMENT_CONFIG.slideMinSpeedMps,
        );
        const steerX = cosY * wantsMoveStrafe * 0.28;
        const steerZ = -sinY * wantsMoveStrafe * 0.28;
        const sDirX = ctx.slideDirX + steerX;
        const sDirZ = ctx.slideDirZ + steerZ;
        const sDirLen = Math.hypot(sDirX, sDirZ) || 1;
        slideVelX = (sDirX / sDirLen) * slideSpeed;
        slideVelZ = (sDirZ / sDirLen) * slideSpeed;
        ctx.slideDustAccum += dt;
        if (ctx.slideDustAccum >= 0.09) {
          ctx.slideDustAccum = 0;
          ctx.vfx.spawnImpact(
            ctx.currPlayerPos.x,
            ctx.currPlayerPos.y + 0.04,
            ctx.currPlayerPos.z,
            0,
            1,
            0,
            'dirt',
            false,
          );
        }
      }

      const canOfferVaultOrMantle =
        !ctx.isCrouching &&
        !ctx.isProne &&
        (wishLen > 0.15 || wantsMoveFwd > 0.15) &&
        wantsMoveFwd >= -0.25 &&
        (ctx.isGrounded || ctx.coyoteTimer > 0 || Math.abs(ctx.playerVel.y) < 3.6);
      const vaultCandidate = canOfferVaultOrMantle
        ? resolveDirectionalVaultTarget(
            ctx.currPlayerPos,
            wishX,
            wishZ,
            fwdX,
            fwdZ,
            ctx.level.colliders,
          )
        : null;
      ctx.canVaultNow = vaultCandidate !== null;

      // Discrete buffered Jump / Vault / Mid-Air Ledge Mantle (never fires from key auto-repeat)
      if (ctx.jumpBufferedTimer > 0) {
        ctx.jumpBufferedTimer = Math.max(0, ctx.jumpBufferedTimer - dt);
      }
      let justJumped = false;
      const canJumpNow = !ctx.isProne && (ctx.isGrounded || ctx.coyoteTimer > 0);
      const canMantleInAir =
        !ctx.isProne &&
        !canJumpNow &&
        vaultCandidate !== null &&
        (wishLen > 0.25 || wantsMoveFwd > 0.35) &&
        wantsMoveFwd >= -0.25 &&
        ctx.playerVel.y > -3.5;

      if (ctx.jumpBufferedTimer > 0 && (canJumpNow || canMantleInAir)) {
        ctx.jumpBufferedTimer = 0;
        ctx.coyoteTimer = 0;
        if (vaultCandidate) {
          const preVaultSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
          ctx.slideTimer = 0;
          ctx.crouchToggleActive = false;
          ctx.proneToggleActive = false;
          ctx.touchProneActive = false;
          ctx.gamepadProneActive = false;
          ctx.isProne = false;
          ctx.vaultState = {
            startX: ctx.currPlayerPos.x,
            startY: ctx.currPlayerPos.y,
            startZ: ctx.currPlayerPos.z,
            target: vaultCandidate,
            timer: 0,
            duration: vaultCandidate.isMantle ? 0.34 : 0.38,
            preVaultSpeed,
          };
          ctx.isGrounded = false;
          ctx.wasGrounded = false;
          ctx.canVaultNow = false;
          ctx.audio.playVault();
          ctx.audio.playGearRustle('vault');
        } else {
          if (ctx.slideTimer > 0) {
            const curHoriz = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
            const boostHoriz = Math.max(curHoriz, MOVEMENT_CONFIG.slideJumpBoostMps);
            ctx.playerVel.x = ctx.slideDirX * boostHoriz;
            ctx.playerVel.z = ctx.slideDirZ * boostHoriz;
            ctx.slideTimer = 0;
            ctx.slideCooldownTimer = MOVEMENT_CONFIG.slideCooldownSec;
            ctx.crouchToggleActive = false;
            ctx.isCrouching =
              ((ctx.settings.crouchMode ?? 'hold') === 'hold' &&
                isActionKeyHeld(ctx.keys, binds, 'crouch')) ||
              ctx.gamepadCrouchHeld;
          }
          justJumped = true;
        }
      }

      if (!ctx.vaultState) {
        const preStepY = ctx.currPlayerPos.y;
        const wasGroundedBeforeStep = ctx.isGrounded;

        _stepInput.wishX = wishX;
        _stepInput.wishZ = wishZ;
        _stepInput.hasMoveInput = hasMoveInput;
        _stepInput.moveFwdInput = wantsMoveFwd;
        _stepInput.moveStrafeInput = wantsMoveStrafe;
        _stepInput.isSprinting = ctx.isSprinting;
        _stepInput.isAds = ctx.isAds;
        _stepInput.isCrouching = ctx.isCrouching;
        _stepInput.isProne = ctx.isProne;
        _stepInput.isSliding = ctx.slideTimer > 0;
        _stepInput.slideVelX = slideVelX;
        _stepInput.slideVelZ = slideVelZ;
        _stepInput.justJumped = justJumped;
        _stepInput.jumpVelocityMps = MOVEMENT_CONFIG.jumpVelocityMps;

        _stepState.posX = ctx.currPlayerPos.x;
        _stepState.posY = ctx.currPlayerPos.y;
        _stepState.posZ = ctx.currPlayerPos.z;
        _stepState.velX = ctx.playerVel.x;
        _stepState.velY = ctx.playerVel.y;
        _stepState.velZ = ctx.playerVel.z;
        _stepState.grounded = ctx.isGrounded;
        _stepState.coyoteTimer = ctx.coyoteTimer;

        const sampler =
          ctx.mapId === 'karachi_old_city'
            ? mapGroundSupportFnKarachi
            : ctx.mapId === 'movement_lab'
              ? mapGroundSupportFnLab
              : mapGroundSupportFnSector09;

        stepPlayerMovement(_stepInput, ctx.level.colliders, sampler, _stepState, dt, _stepResult);

        ctx.currPlayerPos.set(_stepState.posX, _stepState.posY, _stepState.posZ);
        ctx.playerPos.copy(ctx.currPlayerPos);
        ctx.playerVel.set(_stepState.velX, _stepState.velY, _stepState.velZ);
        ctx.isGrounded = _stepState.grounded;
        ctx.coyoteTimer = _stepState.coyoteTimer;
        ctx.lastActualHorizSpeed = _stepResult.actualHorizSpeed;

        if (_stepResult.landingImpactSpeed > 1.8) {
          ctx.lastLandingImpactSpeed = Math.max(
            ctx.lastLandingImpactSpeed ?? 0,
            _stepResult.landingImpactSpeed,
          );
        }
        if (_stepResult.landingImpactSpeed > 3.0) {
          ctx.landDip = Math.min(0.18, _stepResult.landingImpactSpeed * 0.017);
          ctx.tpsRig.landSquash = Math.min(1.0, _stepResult.landingImpactSpeed / 9.0);
          ctx.audio.playLanding(_stepResult.groundMaterial, _stepResult.landingImpactSpeed);
          if (_stepResult.landingImpactSpeed > 4.2) {
            ctx.vfx.spawnImpact(
              ctx.currPlayerPos.x,
              ctx.currPlayerPos.y + 0.04,
              ctx.currPlayerPos.z,
              0,
              1,
              0,
              _stepResult.groundMaterial === 'dirt' ? 'dirt' : 'concrete',
              false,
            );
          }
        }

        ctx.stepCamOffset = stepStairSmoothingOffset(
          ctx.stepCamOffset,
          ctx.currPlayerPos.y - preStepY,
          wasGroundedBeforeStep && ctx.isGrounded && !justJumped && !_stepResult.onSteepSlope,
        );
        ctx.wasGrounded = ctx.isGrounded;

        // Post-collision ground distance footsteps & head bob (stops cleanly when blocked by wall)
        const actualSpeed = _stepResult.actualHorizSpeed;
        if (ctx.isGrounded && actualSpeed > 0.35 && ctx.slideTimer <= 0) {
          ctx.stepDistAccum += actualSpeed * dt;
          ctx.headBobPhase +=
            actualSpeed *
            dt *
            (ctx.isProne ? 3.1 : ctx.isCrouching ? 2.45 : ctx.isSprinting ? 2.05 : 2.15);
          const strideLen = ctx.isProne ? 1.15 : ctx.isSprinting ? 2.15 : 1.75;
          if (ctx.stepDistAccum >= strideLen) {
            ctx.stepDistAccum = 0;
            ctx.audio.playFootstep(_stepResult.groundMaterial, ctx.isSprinting && !ctx.isProne);
          }
        } else if (actualSpeed <= 0.1) {
          ctx.stepDistAccum = 0;
        }

        // Update zero-allocation MovementDebugSnapshot
        const dbg = ctx.movementDebug;
        dbg.mapId = ctx.mapId;
        dbg.state = _stepResult.stateLabel;
        dbg.stance = ctx.isProne ? 'prone' : ctx.isCrouching ? 'crouch' : 'stand';
        dbg.posX = ctx.currPlayerPos.x;
        dbg.posY = ctx.currPlayerPos.y;
        dbg.posZ = ctx.currPlayerPos.z;
        dbg.velX = ctx.playerVel.x;
        dbg.velY = ctx.playerVel.y;
        dbg.velZ = ctx.playerVel.z;
        dbg.horizSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
        dbg.actualHorizSpeed = _stepResult.actualHorizSpeed;
        dbg.targetHorizSpeed = _stepResult.targetHorizSpeed;
        dbg.accelMps2 = _stepResult.accelMps2;
        dbg.wishDirX = wishX;
        dbg.wishDirZ = wishZ;
        dbg.grounded = ctx.isGrounded;
        dbg.groundMaterial = _stepResult.groundMaterial;
        dbg.groundNormalX = _stepResult.groundNormalX;
        dbg.groundNormalY = _stepResult.groundNormalY;
        dbg.groundNormalZ = _stepResult.groundNormalZ;
        dbg.slopeAngleDeg = _stepResult.slopeAngleDeg;
        dbg.steppedUpThisTick = _stepResult.steppedUpThisTick;
        dbg.steppedDownThisTick = _stepResult.steppedDownThisTick;
        dbg.contactCount = _stepResult.contactCount;
        for (let ci = 0; ci < _stepResult.contactCount && ci < dbg.contacts.length; ci++) {
          const src = _stepResult.contacts[ci];
          const dst = dbg.contacts[ci];
          dst.kind = src.kind;
          dst.colliderId = src.colliderId;
          dst.material = src.material;
          dst.pointX = src.pointX;
          dst.pointY = src.pointY;
          dst.pointZ = src.pointZ;
          dst.normalX = src.normalX;
          dst.normalY = src.normalY;
          dst.normalZ = src.normalZ;
          dst.penetration = src.penetration;
        }
      }
    }

    missionController.checkPickupsAndExtraction(ctx, pipeline, hudBridge);
    missionController.updateHoldout(ctx, pipeline, hudBridge, dt);
    missionController.updateExtractionFinale(ctx, pipeline, hudBridge, dt);
    this.updateAimedTargetIntel(ctx, dt);
  }

  public updateAimedTargetIntel(ctx: EngineContext, dt: number): void {
    _v3A.copy(ctx.camera.position);
    _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
    _aimQuat.setFromEuler(_aimEuler);
    _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();

    if (ctx.settings.perspective === 'tps') {
      const camHit = raycastBoxes(
        _v3A.x,
        _v3A.y,
        _v3A.z,
        _v3B.x,
        _v3B.y,
        _v3B.z,
        60,
        ctx.level.colliders,
      );
      const camDist = camHit ? camHit.distance : 60;
      const aimTargetX = _v3A.x + _v3B.x * camDist;
      const aimTargetY = _v3A.y + _v3B.y * camDist;
      const aimTargetZ = _v3A.z + _v3B.z * camDist;
      let muzzleX: number;
      let muzzleY: number;
      let muzzleZ: number;
      if (ctx.tpsRig.soldierMuzzleFlash) {
        ctx.tpsRig.soldierMuzzleFlash.getWorldPosition(_v3Muzzle);
        muzzleX = _v3Muzzle.x;
        muzzleY = _v3Muzzle.y;
        muzzleZ = _v3Muzzle.z;
      } else {
        const rightX = Math.cos(ctx.playerYaw);
        const rightZ = -Math.sin(ctx.playerYaw);
        muzzleX = ctx.playerPos.x - Math.sin(ctx.playerYaw) * 0.8 + rightX * 0.2;
        muzzleY = ctx.playerPos.y + (ctx.isProne ? 0.44 : ctx.isCrouching ? 1.05 : 1.42);
        muzzleZ = ctx.playerPos.z - Math.cos(ctx.playerYaw) * 0.8 + rightZ * 0.2;
      }
      const toAimX = aimTargetX - muzzleX;
      const toAimY = aimTargetY - muzzleY;
      const toAimZ = aimTargetZ - muzzleZ;
      const toAimLen = Math.max(0.01, Math.hypot(toAimX, toAimY, toAimZ));
      const mHit = raycastBoxes(
        muzzleX,
        muzzleY,
        muzzleZ,
        toAimX / toAimLen,
        toAimY / toAimLen,
        toAimZ / toAimLen,
        1.5,
        ctx.level.colliders,
      );
      ctx.barrelBlocked = Boolean(mHit && camDist > mHit.distance + 0.8);
    } else {
      ctx.barrelBlocked = false;
    }

    let bestEnemy: EnemyUnit | null = null;
    let bestDist = 82;

    for (const enemy of ctx.ai.enemies) {
      if (enemy.state === 'dead') continue;
      const targetCenterY = enemy.archetype === 'drone' ? enemy.y + 0.36 : enemy.y + 0.96;
      const targetRadius = enemy.archetype === 'drone' ? 0.68 : 1.48;
      if (
        raycastSphere(
          _v3A.x,
          _v3A.y,
          _v3A.z,
          _v3B.x,
          _v3B.y,
          _v3B.z,
          enemy.x,
          targetCenterY,
          enemy.z,
          targetRadius,
          bestDist,
        ) === null
      ) {
        continue;
      }

      const capsules = extractRigHitCapsules(
        enemy.rig,
        {
          x: enemy.x,
          y: enemy.y,
          z: enemy.z,
          yaw: enemy.yaw,
          archetype: enemy.archetype,
          isCrouching: enemy.isCrouching,
        },
        _scanCapsules,
      );
      let capHitT: number | null = null;
      for (let ci = 0; ci < capsules.length; ci++) {
        const cap = capsules[ci];
        const t = raycastCapsule(
          _v3A.x,
          _v3A.y,
          _v3A.z,
          _v3B.x,
          _v3B.y,
          _v3B.z,
          cap.ax,
          cap.ay,
          cap.az,
          cap.bx,
          cap.by,
          cap.bz,
          cap.radius,
          bestDist,
        );
        if (t !== null && (capHitT === null || t < capHitT)) {
          capHitT = t;
        }
      }
      if (capHitT === null) continue;
      if (
        !hasLineOfSight(
          _v3A.x,
          _v3A.y,
          _v3A.z,
          enemy.x,
          enemy.archetype === 'drone' ? enemy.y + 0.38 : enemy.y + 1.28,
          enemy.z,
          ctx.level.colliders,
          ctx.smokeVolumes,
        )
      ) {
        continue;
      }
      bestDist = capHitT;
      bestEnemy = enemy;
    }

    if (bestEnemy) {
      const worldDist = Math.hypot(
        bestEnemy.x - ctx.playerPos.x,
        bestEnemy.y - ctx.playerPos.y,
        bestEnemy.z - ctx.playerPos.z,
      );
      ctx.aimedTarget = computeTargetIntelSummary({
        archetype: bestEnemy.archetype,
        hp: bestEnemy.hp,
        maxHp: bestEnemy.maxHp,
        armor: bestEnemy.armor,
        maxArmor: bestEnemy.maxArmor,
        distM: worldDist,
        isTelegraphing: bestEnemy.telegraphTimer > 0,
      });
      ctx.aimedTargetGraceTimer = 0.36;
    } else if (ctx.aimedTargetGraceTimer > 0) {
      ctx.aimedTargetGraceTimer = Math.max(0, ctx.aimedTargetGraceTimer - dt);
      if (ctx.aimedTargetGraceTimer === 0) {
        ctx.aimedTarget = null;
      }
    } else {
      ctx.aimedTarget = null;
    }
  }
}
