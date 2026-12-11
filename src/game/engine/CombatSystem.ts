import * as THREE from 'three';
import type { WeaponSlotState } from '../types';
import {
  WEAPON_SPECS,
  computeEffectiveSpread,
  computeRecoilStep,
  cycleFireMode,
  resolveModifiedWeaponSpec,
} from '../weapons';
import {
  countOccludingWalls,
  evaluateMeleeCone,
  getDifficultyModifiers,
  hasLineOfSight,
  raycastBoxes,
  resolveBloodSplatterProjection,
} from '../physics';
import { buildDoorAndDestructibleSets } from '../navGrid';
import { computeWallOcclusionFactor, isPointInWarehouseBounds } from '../audioMath';
import { createGrenadeMesh } from '../models';
import { computeWeaponVisualKick, type WeaponVisualKickSpec } from '../gameFeelMath';
import {
  getEffectiveMagScale,
  getEffectiveReloadScale,
  getEnemyArchetypeDisplayName,
} from '../holdoutDirector';
import { resolveEnemyOutlineColorHex } from '../accessibility';
import type { EnemyUnit } from '../ai';
import type { EngineContext, ShotHitBatch } from './EngineContext';
import type { RenderPipeline } from './RenderPipeline';
import type { HudBridge } from './HudBridge';
import type { MissionController } from './MissionController';
import { OrdnanceSystem } from './OrdnanceSystem';
import { ProjectileSystem } from './ProjectileSystem';

const _v3A = new THREE.Vector3();
const _v3B = new THREE.Vector3();
const _v3C = new THREE.Vector3();
const _muzzleWorld = new THREE.Vector3();
const _shotDir = new THREE.Vector3();
const _aimEuler = new THREE.Euler(0, 0, 0, 'YXZ');
const _aimQuat = new THREE.Quaternion();
const _visualKickOut: WeaponVisualKickSpec = {
  visualPitchKick: 0,
  visualYawKick: 0,
  fovKickImpulse: 0,
  traumaAdd: 0,
};

export class CombatSystem {
  private ordnance = new OrdnanceSystem();
  private projectiles = new ProjectileSystem();

  public getActiveWeaponSlot(ctx: EngineContext): WeaponSlotState {
    return ctx.weapons[ctx.activeSlotIndex];
  }

  public syncActiveWeaponModels(ctx: EngineContext): void {
    const activeId = this.getActiveWeaponSlot(ctx).id;
    for (const [id, wm] of ctx.fpWeaponModels) {
      wm.group.visible = id === activeId;
    }
    for (const [id, mesh] of ctx.tpsWeaponModels) {
      mesh.visible = id === activeId;
    }
    for (const [id, mesh] of ctx.tpsSoldierWeaponModels) {
      mesh.visible = id === activeId;
    }
  }

  public switchWeapon(ctx: EngineContext, hudBridge: HudBridge, slotIndex: number): void {
    if (slotIndex < 0 || slotIndex >= ctx.weapons.length) return;
    if (slotIndex === ctx.activeSlotIndex) return;

    if (ctx.isReloading) {
      const prevSlot = this.getActiveWeaponSlot(ctx);
      const prevSpec = resolveModifiedWeaponSpec(prevSlot.id, ctx.settings.weaponMods);
      const totalReload = prevSpec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks);
      const elapsedFrac = totalReload > 0 ? 1 - ctx.reloadTimer / totalReload : 0;
      if (elapsedFrac >= 0.62) {
        ctx.reloadCheckpointSaved[prevSlot.id] = true;
      }
    }

    ctx.activeSlotIndex = slotIndex;
    ctx.isReloading = false;
    ctx.reloadTimer = 0;
    ctx.inspectTimer = 0;
    ctx.weaponSwitchTimer = ctx.perks.includes('sleight_of_hand') ? 0.16 : 0.24;
    ctx.shotIndexInBurst = 0;
    this.syncActiveWeaponModels(ctx);
    ctx.audio.playGearRustle('switch');
    hudBridge.pushHudSnapshot(ctx);
  }

  public startReload(ctx: EngineContext, hudBridge: HudBridge): void {
    const slot = this.getActiveWeaponSlot(ctx);
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
    const magCap = Math.round(spec.magSize * getEffectiveMagScale(ctx.upgrades));
    const maxWithChamber = slot.mag > 0 ? magCap + 1 : magCap;
    if (ctx.isReloading || slot.mag >= maxWithChamber || slot.reserve <= 0) return;
    ctx.inspectTimer = 0;
    ctx.isReloading = true;
    const baseReload = spec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks);
    ctx.reloadTimer = ctx.reloadCheckpointSaved[slot.id] ? baseReload * 0.34 : baseReload;
    ctx.audio.playReload('start');
    hudBridge.pushAudioSubtitle(ctx, {
      key: 'player_reload',
      label: ctx.reloadCheckpointSaved[slot.id] ? 'FINISHING RELOAD' : 'RELOADING WEAPON',
      tone: 'neutral',
      durationSec: 1.5,
    });
    hudBridge.pushHudSnapshot(ctx);
  }

  public finishReload(ctx: EngineContext, hudBridge: HudBridge): void {
    const slot = this.getActiveWeaponSlot(ctx);
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
    const magCap = Math.round(spec.magSize * getEffectiveMagScale(ctx.upgrades));
    const targetCap = slot.mag > 0 ? magCap + 1 : magCap;
    const needed = Math.max(0, targetCap - slot.mag);
    const loaded = Math.min(needed, slot.reserve);
    slot.mag += loaded;
    slot.reserve -= loaded;
    ctx.reloadCheckpointSaved[slot.id] = false;
    ctx.isReloading = false;
    ctx.reloadTimer = 0;
    ctx.audio.playReload('finish');
    hudBridge.pushHudSnapshot(ctx);
  }

  public cycleActiveFireMode(ctx: EngineContext, hudBridge: HudBridge): void {
    if (ctx.phase !== 'playing') return;
    const slot = this.getActiveWeaponSlot(ctx);
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
    const next = cycleFireMode(spec, slot.fireMode);
    if (next !== slot.fireMode) {
      slot.fireMode = next;
      ctx.audio.playUiConfirm();
      hudBridge.pushHudSnapshot(ctx);
    }
  }

  public cycleGrenadeType(ctx: EngineContext, hudBridge: HudBridge): void {
    if (ctx.phase !== 'playing') return;
    ctx.audio.unlock();
    this.ordnance.cancelGrenadeCook(ctx);
    ctx.activeGrenadeType =
      ctx.activeGrenadeType === 'frag'
        ? 'smoke'
        : ctx.activeGrenadeType === 'smoke'
          ? 'flash'
          : 'frag';
    ctx.audio.playUiConfirm();
    hudBridge.pushHudSnapshot(ctx);
  }

  public beginGrenadeCook(ctx: EngineContext, hudBridge: HudBridge): void {
    this.ordnance.beginGrenadeCook(ctx, hudBridge);
  }

  public updateGrenadeCook(ctx: EngineContext, hudBridge: HudBridge, dt: number): void {
    this.ordnance.updateGrenadeCook(ctx, hudBridge, dt);
  }

  public releaseGrenadeCook(ctx: EngineContext, hudBridge: HudBridge): void {
    this.ordnance.releaseGrenadeCook(ctx, hudBridge);
  }

  public cancelGrenadeCook(ctx: EngineContext): void {
    this.ordnance.cancelGrenadeCook(ctx);
  }

  public throwGrenade(ctx: EngineContext, hudBridge: HudBridge): void {
    this.ordnance.throwGrenade(ctx, hudBridge);
  }

  public triggerMeleeStrike(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hudBridge: HudBridge,
    missionController: MissionController,
  ): void {
    if (ctx.phase !== 'playing' || ctx.health <= 0 || ctx.vaultState) return;
    if (ctx.meleeCooldown > 0) return;

    ctx.audio.unlock();
    ctx.inspectTimer = 0;
    this.ordnance.cancelGrenadeCook(ctx);
    if (ctx.isReloading) {
      const slot = this.getActiveWeaponSlot(ctx);
      const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
      const totalReload = spec.reloadTime * getEffectiveReloadScale(ctx.upgrades, ctx.perks);
      const elapsedFrac = totalReload > 0 ? 1 - ctx.reloadTimer / totalReload : 0;
      if (elapsedFrac >= 0.62) {
        ctx.reloadCheckpointSaved[slot.id] = true;
      }
      ctx.isReloading = false;
      ctx.reloadTimer = 0;
    }
    ctx.meleeCooldown = 0.56;
    ctx.meleeAnimTimer = 0.26;
    ctx.fireCooldown = Math.max(ctx.fireCooldown, 0.28);

    _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
    _aimQuat.setFromEuler(_aimEuler);
    const camPos = _v3A.copy(ctx.camera.position);
    const camDir = _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();
    let connected = false;

    // 1. Check hostile units in 2.45m forward cone
    let bestEnemy: EnemyUnit | null = null;
    let bestDist = Infinity;
    let bestBackstab = false;
    for (const enemy of ctx.ai.enemies) {
      if (enemy.state === 'dead') continue;
      const res = evaluateMeleeCone(
        camPos.x,
        camPos.y,
        camPos.z,
        camDir.x,
        camDir.y,
        camDir.z,
        enemy.x,
        enemy.y + 1.15,
        enemy.z,
        enemy.yaw,
      );
      if (
        res.inRange &&
        res.dist < bestDist &&
        hasLineOfSight(
          camPos.x,
          camPos.y,
          camPos.z,
          enemy.x,
          enemy.y + 1.15,
          enemy.z,
          ctx.level.colliders,
        )
      ) {
        bestDist = res.dist;
        bestEnemy = enemy;
        bestBackstab = res.isBackstab;
      }
    }

    if (bestEnemy) {
      connected = true;
      const dmg = bestBackstab ? 160 : 78;
      const armorDmg = bestBackstab ? 85 : 38;
      const killed = ctx.ai.damageEnemy(
        bestEnemy,
        dmg,
        armorDmg,
        ctx.playerPos.x,
        ctx.playerPos.z,
        {
          dirX: camDir.x,
          dirY: Math.max(0.2, camDir.y + 0.25),
          dirZ: camDir.z,
          strength: bestBackstab ? 6.2 : 8.0,
          hitZone: 'torso',
        },
      );
      bestEnemy.fireCooldown = Math.max(bestEnemy.fireCooldown, 0.65);

      // Kinetic stagger pushback
      const kx = bestEnemy.x - ctx.playerPos.x;
      const kz = bestEnemy.z - ctx.playerPos.z;
      const kLen = Math.hypot(kx, kz);
      if (kLen > 0.05) {
        bestEnemy.vx += (kx / kLen) * 5.2;
        bestEnemy.vz += (kz / kLen) * 5.2;
      }

      ctx.vfx.spawnImpact(
        bestEnemy.x,
        bestEnemy.y + 1.15,
        bestEnemy.z,
        -camDir.x,
        0.2,
        -camDir.z,
        bestEnemy.archetype === 'drone' ? 'armor' : 'flesh',
        true,
        ctx.settings.bloodIntensity ?? 1,
      );
      if (bestEnemy.archetype !== 'drone') {
        const bloodScale = ctx.settings.bloodIntensity ?? 1;
        const splatter = resolveBloodSplatterProjection(
          bestEnemy.x,
          bestEnemy.y + 1.15,
          bestEnemy.z,
          camDir.x,
          camDir.y,
          camDir.z,
          ctx.level.colliders,
          bloodScale,
        );
        if (splatter) {
          ctx.vfx.spawnBloodSplatterDecal(
            splatter.x,
            splatter.y,
            splatter.z,
            splatter.nx,
            splatter.ny,
            splatter.nz,
            splatter.scale,
            bloodScale,
          );
        }
      }
      ctx.cameraTrauma = Math.min(1, ctx.cameraTrauma + 0.24);
      ctx.simHitstop = 0.032;

      if (killed) {
        ctx.kills++;
        hudBridge.recordPlayerKillCallout(ctx, false);
        ctx.combatCallout = {
          label: bestBackstab ? 'STEALTH TAKEDOWN' : 'MELEE TAKEDOWN',
          tone: 'gold',
        };
        ctx.combatCalloutTimer = 1.35;
        const label = getEnemyArchetypeDisplayName(bestEnemy.archetype);
        hudBridge.pushKillFeedEntry(ctx, `Melee Strike → ${label}`, false);
        missionController.onEnemyKilled(ctx, hudBridge, bestEnemy, false);
        hudBridge.registerPlayerHit(ctx, 'kill');
      } else {
        hudBridge.registerPlayerHit(ctx, 'body');
      }
    } else {
      // 2. Check destructible crates / glass / drums in forward reach
      const worldHit = raycastBoxes(
        camPos.x,
        camPos.y,
        camPos.z,
        camDir.x,
        camDir.y,
        camDir.z,
        2.35,
        ctx.level.colliders,
      );
      if (worldHit) {
        connected = true;
        ctx.vfx.spawnImpact(
          worldHit.pointX,
          worldHit.pointY,
          worldHit.pointZ,
          worldHit.normalX,
          worldHit.normalY,
          worldHit.normalZ,
          worldHit.collider.material,
          true,
        );
        if (worldHit.collider.destructibleId) {
          this.ordnance.damageDestructible(
            ctx,
            hudBridge,
            missionController,
            (raw, sx, sz) => this.applyPlayerDamage(ctx, pipeline, hudBridge, missionController, raw, sx, sz),
            worldHit.collider.destructibleId,
            75,
            { x: camDir.x, y: camDir.y, z: camDir.z },
          );
          hudBridge.registerPlayerHit(ctx, 'body');
        }
        if (worldHit.collider.doorId) {
          const door = ctx.level.doors.find((d) => d.id === worldHit.collider.doorId);
          if (door) {
            door.isOpen = !door.isOpen;
            ctx.radarObstaclesDirty = true;
            ctx.audio.playDoorToggle(door.isOpen);
          }
        }
      }
    }

    ctx.audio.playMeleeStrike(connected);
    ctx.tpsRig.recoilKick = 0.85;
    hudBridge.pushHudSnapshot(ctx);
  }

  public firePlayerWeapon(ctx: EngineContext, hudBridge: HudBridge): void {
    const slot = this.getActiveWeaponSlot(ctx);
    const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);

    if (ctx.isReloading || ctx.weaponSwitchTimer > 0) return;
    if (ctx.fireCooldown > 0) return;

    if (slot.fireMode === 'semi' && !ctx.semiTriggerReleased) {
      return;
    }

    if (slot.mag <= 0) {
      ctx.audio.playDryFire();
      ctx.fireCooldown = 0.25;
      ctx.semiTriggerReleased = false;
      if (slot.reserve > 0) this.startReload(ctx, hudBridge);
      return;
    }

    ctx.inspectTimer = 0;
    slot.mag--;
    ctx.fireCooldown = 60 / spec.fireRateRpm;
    ctx.recoilRecoveryDelayTimer = 0.085;
    if (slot.fireMode === 'semi') {
      ctx.semiTriggerReleased = false;
    }

    ctx.shotsFired++;
    ctx.audio.playGunshot(spec.id, undefined, { suppressed: spec.suppressed });
    if (slot.mag > 0 && slot.mag <= Math.max(1, Math.floor(spec.magSize * 0.25))) {
      ctx.audio.playLowAmmoClick();
    }
    ctx.ai.alertNearbyOnGunshot(ctx.playerPos.x, ctx.playerPos.z, spec.aiAlertRadius, ctx.stageIndex);

    // Visual Kick, Mechanical Blowback/Cycle & Muzzle Flash
    ctx.fpKickZ = spec.id === 'shotgun' || spec.id === 'sniper' ? 0.085 : 0.042;
    ctx.fpKickPitch = spec.id === 'shotgun' || spec.id === 'sniper' ? 0.14 : 0.065;
    ctx.fpMuzzleTimer = spec.muzzleFlashScale < 0.35 ? 0.022 : 0.048;
    ctx.fpBlowback = 1.0;
    ctx.fpActionWeapon = spec.id;
    if (spec.id === 'shotgun') {
      ctx.fpActionDuration = 0.62;
      ctx.fpActionTimer = 0.62;
    } else if (spec.id === 'sniper') {
      ctx.fpActionDuration = 0.92;
      ctx.fpActionTimer = 0.92;
    } else {
      ctx.fpActionDuration = 0;
      ctx.fpActionTimer = 0;
    }
    ctx.tpsRig.recoilKick = 1.0;

    // Clean aim ray origin & direction (decoupled from visual camera shake / visual recoil springs)
    _aimEuler.set(ctx.aimPitch, ctx.aimYaw, 0, 'YXZ');
    _aimQuat.setFromEuler(_aimEuler);
    const camPos = _v3A.copy(ctx.camera.position);
    const camDir = _v3B.set(0, 0, -1).applyQuaternion(_aimQuat).normalize();
    const camRight = _v3C.set(1, 0, 0).applyQuaternion(_aimQuat).normalize();

    // Muzzle world pos for tracer + flash light + shell casing
    const fpWm = ctx.fpWeaponModels.get(spec.id)!;
    if (ctx.settings.perspective === 'fps') {
      fpWm.group.updateWorldMatrix(true, false);
      _muzzleWorld.copy(fpWm.muzzleLocalPos);
      fpWm.group.localToWorld(_muzzleWorld);
      ctx.camera.updateMatrixWorld();
      _muzzleWorld.applyMatrix4(ctx.camera.matrixWorld);
    } else if (ctx.tpsRig.soldierMuzzleFlash) {
      ctx.tpsRig.soldierMuzzleFlash.getWorldPosition(_muzzleWorld);
    } else {
      _muzzleWorld.set(
        ctx.playerPos.x - Math.sin(ctx.playerYaw) * 0.8 + camRight.x * 0.2,
        ctx.playerPos.y + (ctx.isProne ? 0.44 : ctx.isCrouching ? 1.05 : 1.42),
        ctx.playerPos.z - Math.cos(ctx.playerYaw) * 0.8 + camRight.z * 0.2,
      );
    }

    if (spec.muzzleFlashScale >= 0.35) {
      ctx.vfx.triggerMuzzleFlash(
        _muzzleWorld.x,
        _muzzleWorld.y,
        _muzzleWorld.z,
        spec.muzzleColor,
        6.8 * spec.muzzleFlashScale,
        0.04,
        ctx.settings.perspective === 'tps',
      );
    }
    ctx.vfx.spawnMuzzleSmoke(
      _muzzleWorld.x,
      _muzzleWorld.y,
      _muzzleWorld.z,
      camDir.x,
      camDir.y,
      camDir.z,
      spec.id === 'shotgun' || spec.id === 'sniper' ? 3 : 2,
    );
    ctx.vfx.spawnShellCasing(
      _muzzleWorld.x - camDir.x * 0.35,
      _muzzleWorld.y,
      _muzzleWorld.z - camDir.z * 0.35,
      camRight.x,
      camRight.z,
      1,
      spec.id,
    );
    ctx.audio.playShellClink();

    const horizSpeed = Math.hypot(ctx.playerVel.x, ctx.playerVel.z);
    let spreadRad = computeEffectiveSpread(spec, {
      isAds: ctx.isAds,
      isCrouching: ctx.isCrouching,
      isProne: ctx.isProne,
      moveSpeedRatio: horizSpeed / 6.2,
      recoilBloom: ctx.recoilBloom,
    });
    if (ctx.isHoldingBreath) {
      spreadRad *= 0.45;
    }

    // In TPS, converge projectile from muzzle toward reticle aim target unless barrel is blocked
    let spawnOriginX = camPos.x;
    let spawnOriginY = camPos.y;
    let spawnOriginZ = camPos.z;
    let baseDirX = camDir.x;
    let baseDirY = camDir.y;
    let baseDirZ = camDir.z;
    if (ctx.settings.perspective === 'tps' && !ctx.barrelBlocked) {
      const aimHit = raycastBoxes(
        camPos.x,
        camPos.y,
        camPos.z,
        camDir.x,
        camDir.y,
        camDir.z,
        spec.maxRange,
        ctx.level.colliders,
      );
      const convDist = Math.max(4, aimHit ? aimHit.distance : spec.maxRange);
      const tx = camPos.x + camDir.x * convDist;
      const ty = camPos.y + camDir.y * convDist;
      const tz = camPos.z + camDir.z * convDist;
      const dx = tx - _muzzleWorld.x;
      const dy = ty - _muzzleWorld.y;
      const dz = tz - _muzzleWorld.z;
      const dLen = Math.hypot(dx, dy, dz);
      if (dLen > 0.5) {
        spawnOriginX = _muzzleWorld.x;
        spawnOriginY = _muzzleWorld.y;
        spawnOriginZ = _muzzleWorld.z;
        baseDirX = dx / dLen;
        baseDirY = dy / dLen;
        baseDirZ = dz / dLen;
      }
    }

    const shotBatch: ShotHitBatch = { hitRegistered: false };

    for (let p = 0; p < spec.pelletCount; p++) {
      const rx = (Math.random() - 0.5) * 2 * spreadRad;
      const ry = (Math.random() - 0.5) * 2 * spreadRad;
      _shotDir
        .set(baseDirX + camRight.x * rx, baseDirY + ry, baseDirZ + camRight.z * rx)
        .normalize();

      ctx.projectiles.push({
        owner: 'player',
        weaponId: spec.id,
        x: spawnOriginX,
        y: spawnOriginY,
        z: spawnOriginZ,
        vx: _shotDir.x * spec.bulletSpeed,
        vy: _shotDir.y * spec.bulletSpeed,
        vz: _shotDir.z * spec.bulletSpeed,
        traveled: 0,
        maxRange: spec.maxRange,
        penetrationScale: 1.0,
        visualOriginX: _muzzleWorld.x,
        visualOriginY: _muzzleWorld.y,
        visualOriginZ: _muzzleWorld.z,
        firstStep: true,
        shotBatch,
        damageOverride: spec.damage,
        armorPenOverride: spec.armorPenetration,
        falloffStartOverride: spec.falloffStart,
        falloffMinOverride: spec.falloffMinFactor,
        penetrationPowerOverride: spec.penetrationPower,
      });
    }

    // Apply Mechanical Recoil + Separate Spring Visual Recoil / FOV Kick / Trauma
    const yawNoise = Math.random() * 2 - 1;
    const kick = computeRecoilStep(
      spec,
      ctx.shotIndexInBurst,
      ctx.isAds,
      ctx.isCrouching,
      yawNoise,
      ctx.isProne,
    );
    ctx.recoilPitch += kick.pitchKick;
    ctx.recoilYaw += kick.yawKick;
    ctx.recoilBloom = Math.min(0.06, ctx.recoilBloom + kick.bloomAdd);

    computeWeaponVisualKick(spec.id, ctx.isAds, yawNoise, _visualKickOut);
    ctx.visualRecoilVelPitch += _visualKickOut.visualPitchKick * 34;
    ctx.visualRecoilVelYaw += _visualKickOut.visualYawKick * 34;
    ctx.fovKickVel += _visualKickOut.fovKickImpulse * 18;
    ctx.cameraTrauma = Math.min(0.75, ctx.cameraTrauma + _visualKickOut.traumaAdd);
    ctx.shotIndexInBurst++;

    if (slot.mag === 0 && slot.reserve > 0) {
      this.startReload(ctx, hudBridge);
    }
    hudBridge.pushHudSnapshot(ctx);
  }

  public applyPlayerDamage(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hudBridge: HudBridge,
    missionController: MissionController,
    rawAmount: number,
    srcX: number,
    srcZ: number,
  ): void {
    if (ctx.phase !== 'playing' || ctx.health <= 0) return;

    const scaledAmount = Math.round(
      rawAmount * getDifficultyModifiers(ctx.settings.difficulty).enemyDamageScale,
    );
    let hpDmg = scaledAmount;
    if (ctx.armor > 0) {
      const absorbed = Math.min(ctx.armor, Math.round(scaledAmount * 0.62));
      ctx.armor -= absorbed;
      hpDmg = Math.max(1, scaledAmount - absorbed);
    }
    ctx.health = Math.max(0, ctx.health - hpDmg);
    ctx.damageTaken += hpDmg;
    ctx.recentDamageBurst = Math.min(
      1,
      ctx.recentDamageBurst + (hpDmg / Math.max(1, ctx.maxHealth)) * 2.4,
    );
    ctx.damageFlash = 1.0;
    ctx.cameraTrauma = Math.min(1.0, ctx.cameraTrauma + 0.38);

    // Compute relative hit direction angle for HUD directional indicator
    const worldAngle = Math.atan2(srcX - ctx.playerPos.x, srcZ - ctx.playerPos.z);
    ctx.damageDirectionAngle = worldAngle - ctx.playerYaw;

    if (ctx.health <= 0) {
      missionController.finishRun(ctx, pipeline, hudBridge, false);
    }
  }

  public updateProjectiles(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hudBridge: HudBridge,
    missionController: MissionController,
    dt: number,
  ): void {
    this.projectiles.updateProjectiles(
      ctx,
      hudBridge,
      missionController,
      this.ordnance,
      (raw, sx, sz) => this.applyPlayerDamage(ctx, pipeline, hudBridge, missionController, raw, sx, sz),
      dt,
    );
  }

  public updateGrenadesAndSmoke(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hudBridge: HudBridge,
    missionController: MissionController,
    dt: number,
  ): void {
    this.ordnance.updateGrenadesAndSmoke(
      ctx,
      hudBridge,
      missionController,
      (raw, sx, sz) => this.applyPlayerDamage(ctx, pipeline, hudBridge, missionController, raw, sx, sz),
      dt,
    );
  }

  public handleEnemyShots(
    ctx: EngineContext,
    hudBridge: HudBridge,
    dt: number,
    animateRigs = true,
    animDt = dt,
  ): void {
    const diffMods = getDifficultyModifiers(ctx.settings.difficulty);
    const grenadeCadenceScale =
      ctx.mode === 'holdout'
        ? ctx.director.phase === 'peak'
          ? 0.68
          : ctx.director.phase === 'relax'
            ? 1.45
            : 1.0
        : 1.0;
    const outlineHex = ctx.settings.enemyOutlines
      ? resolveEnemyOutlineColorHex(ctx.settings.colorBlindMode ?? 'off')
      : null;
    const navDynamic = buildDoorAndDestructibleSets(ctx.level.doors, ctx.level.destructibles);
    const playerStance = ctx.isProne ? 'prone' : ctx.isCrouching ? 'crouch' : 'stand';
    const { shots, grenades, reloads, footsteps, commanderPhaseEvents, barks } = ctx.ai.update(
      dt,
      ctx.playerPos,
      ctx.health > 0,
      ctx.level.colliders,
      ctx.level.coverNodes,
      ctx.smokeVolumes,
      { spreadScale: diffMods.enemySpreadScale, reactionScale: diffMods.enemyReactionScale },
      ctx.settings.perspective === 'tps' ? 7 : 8,
      grenadeCadenceScale,
      outlineHex,
      navDynamic,
      playerStance,
      animateRigs,
      animDt,
    );

    const rx = Math.cos(ctx.playerYaw);
    const rz = -Math.sin(ctx.playerYaw);
    const listenerInWarehouse = isPointInWarehouseBounds(ctx.playerPos.x, ctx.playerPos.z);
    const leadDoor = ctx.level.doors[0];
    const openDoorRatio = leadDoor
      ? Math.min(
          1,
          Math.abs(leadDoor.currentAngle) / Math.max(0.1, Math.abs(leadDoor.openAngle)),
        )
      : 0;

    for (let i = 0; i < commanderPhaseEvents.length; i++) {
      const ev = commanderPhaseEvents[i];
      if (ev.phase === 2) {
        const commander = ctx.ai.getAliveBoss();
        if (commander && !commander.commanderReinforced) {
          commander.commanderReinforced = true;
          ctx.smokeVolumes.push({
            id: ++ctx.smokeSeq,
            x: ev.x,
            y: ev.y + 1.1,
            z: ev.z,
            radius: 4.5,
            remainingTime: 9.0,
          });
          ctx.vfx.spawnSmokeCloudPuff(ev.x, ev.y, ev.z, 3.2);
          const offsets: [number, number, 'rusher' | 'breacher'][] = [
            [-5.5, 3.5, 'rusher'],
            [5.5, 3.5, 'breacher'],
          ];
          for (const [ox, oz, arch] of offsets) {
            ctx.ai.spawnEnemy({
              archetype: arch,
              stageGroup: commander.stageGroup,
              x: THREE.MathUtils.clamp(ev.x + ox, -64, 64),
              y: ev.y,
              z: THREE.MathUtils.clamp(ev.z + oz, -64, 64),
              startAlerted: true,
              lastKnownPlayer: {
                x: ctx.playerPos.x,
                y: ctx.playerPos.y + 1.4,
                z: ctx.playerPos.z,
              },
            });
          }
          ctx.combatCallout = { label: 'COMMANDER ESCORT REINFORCEMENT', tone: 'red' };
          ctx.combatCalloutTimer = 2.0;
          ctx.audio.playWaveAlert(true);
          hudBridge.pushAudioSubtitle(ctx, {
            key: 'commander_p2',
            label: 'COMMANDER DEPLOYED SMOKE & ESCORTS',
            srcX: ev.x,
            srcZ: ev.z,
            tone: 'danger',
            durationSec: 2.8,
          });
        }
      } else if (ev.phase === 3) {
        ctx.combatCallout = { label: 'COMMANDER OVERDRIVE', tone: 'red' };
        ctx.combatCalloutTimer = 2.0;
        ctx.audio.playWaveAlert(true);
        hudBridge.pushAudioSubtitle(ctx, {
          key: 'commander_p3',
          label: 'COMMANDER OVERDRIVE ENGAGED',
          srcX: ev.x,
          srcZ: ev.z,
          tone: 'danger',
          durationSec: 2.8,
        });
      }
    }

    for (let i = 0; i < footsteps.length; i++) {
      const fs = footsteps[i];
      const dSq =
        (fs.x - ctx.playerPos.x) * (fs.x - ctx.playerPos.x) +
        (fs.z - ctx.playerPos.z) * (fs.z - ctx.playerPos.z);
      if (dSq > 32 * 32) continue;
      const sInWh = isPointInWarehouseBounds(fs.x, fs.z);
      const walls = countOccludingWalls(
        fs.x,
        fs.y + 1.0,
        fs.z,
        ctx.playerPos.x,
        ctx.playerPos.y + 1.4,
        ctx.playerPos.z,
        ctx.level.colliders,
      );
      const occ = computeWallOcclusionFactor(walls, sInWh === listenerInWarehouse);
      ctx.audio.playEnemyFootstep(
        {
          x: fs.x,
          y: fs.y,
          z: fs.z,
          lx: ctx.playerPos.x,
          ly: ctx.playerPos.y + 1.4,
          lz: ctx.playerPos.z,
          rx,
          rz,
          occlusionFactor: occ,
          sourceInWarehouse: sInWh,
          listenerInWarehouse,
          openDoorRatio,
        },
        fs.sprinting,
        fs.heavy,
      );
    }

    for (let i = 0; i < barks.length; i++) {
      const bk = barks[i];
      const bInWh = isPointInWarehouseBounds(bk.x, bk.z);
      const walls = countOccludingWalls(
        bk.x,
        bk.y,
        bk.z,
        ctx.playerPos.x,
        ctx.playerPos.y + 1.4,
        ctx.playerPos.z,
        ctx.level.colliders,
      );
      const occ = computeWallOcclusionFactor(walls, bInWh === listenerInWarehouse);
      const pitchScale =
        bk.archetype === 'heavy' || bk.archetype === 'commander'
          ? 0.86
          : bk.archetype === 'rusher' || bk.archetype === 'breacher'
            ? 1.08
            : bk.archetype === 'sniper'
              ? 0.94
              : 1.0;
      ctx.audio.playEnemyRadioBark(
        bk.kind,
        {
          x: bk.x,
          y: bk.y,
          z: bk.z,
          lx: ctx.playerPos.x,
          ly: ctx.playerPos.y + 1.4,
          lz: ctx.playerPos.z,
          rx,
          rz,
          occlusionFactor: occ,
          sourceInWarehouse: bInWh,
          listenerInWarehouse,
          openDoorRatio,
        },
        pitchScale,
      );
      const barkLabel =
        bk.kind === 'contact'
          ? 'RADIO · CONTACT SPOTTED'
          : bk.kind === 'flank'
            ? 'RADIO · MOVING TO FLANK'
            : bk.kind === 'reload'
              ? 'RADIO · CHANGING MAG'
              : 'RADIO · ORDNANCE OUT';
      hudBridge.pushAudioSubtitle(ctx, {
        key: `radio_${bk.kind}`,
        label: barkLabel,
        srcX: bk.x,
        srcZ: bk.z,
        tone: bk.kind === 'grenade' ? 'danger' : bk.kind === 'reload' ? 'info' : 'warning',
        durationSec: 2.0,
      });
    }

    for (let i = 0; i < reloads.length; i++) {
      const r = reloads[i];
      const rInWh = isPointInWarehouseBounds(r.x, r.z);
      const walls = countOccludingWalls(
        r.x,
        1.2,
        r.z,
        ctx.playerPos.x,
        ctx.playerPos.y + 1.4,
        ctx.playerPos.z,
        ctx.level.colliders,
      );
      const occ = computeWallOcclusionFactor(walls, rInWh === listenerInWarehouse);
      ctx.audio.playSpatialReload({
        x: r.x,
        z: r.z,
        lx: ctx.playerPos.x,
        lz: ctx.playerPos.z,
        rx,
        rz,
        occlusionFactor: occ,
        sourceInWarehouse: rInWh,
        listenerInWarehouse,
        openDoorRatio,
      });
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'enemy_reload',
        label: 'HOSTILE RELOADING',
        srcX: r.x,
        srcZ: r.z,
        tone: 'info',
        durationSec: 1.8,
      });
    }

    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      const spec = WEAPON_SPECS[s.weaponId];
      ctx.recentEnemyShots.unshift({
        id: ++ctx.enemyShotSeq,
        x: s.ox,
        z: s.oz,
        age: 0,
      });
      if (ctx.recentEnemyShots.length > 6) ctx.recentEnemyShots.pop();
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'enemy_fire',
        label: 'HOSTILE GUNFIRE',
        srcX: s.ox,
        srcZ: s.oz,
        tone: 'warning',
        durationSec: 1.8,
      });
      const sInWh = isPointInWarehouseBounds(s.ox, s.oz);
      const walls = countOccludingWalls(
        s.ox,
        s.oy,
        s.oz,
        ctx.playerPos.x,
        ctx.playerPos.y + 1.5,
        ctx.playerPos.z,
        ctx.level.colliders,
      );
      const occ = computeWallOcclusionFactor(walls, sInWh === listenerInWarehouse);
      ctx.audio.playGunshot(s.weaponId, {
        x: s.ox,
        y: s.oy,
        z: s.oz,
        lx: ctx.playerPos.x,
        ly: ctx.playerPos.y + 1.5,
        lz: ctx.playerPos.z,
        rx,
        rz,
        occlusionFactor: occ,
        sourceInWarehouse: sInWh,
        listenerInWarehouse,
        openDoorRatio,
      });
      ctx.vfx.triggerMuzzleFlash(s.ox, s.oy, s.oz, spec.muzzleColor, 4.5, 0.04, true);

      const speed = spec.bulletSpeed * 0.65;
      ctx.projectiles.push({
        owner: 'enemy',
        weaponId: s.weaponId,
        x: s.ox,
        y: s.oy,
        z: s.oz,
        vx: s.dx * speed,
        vy: s.dy * speed,
        vz: s.dz * speed,
        traveled: 0,
        maxRange: spec.maxRange,
        penetrationScale: 1,
        visualOriginX: s.ox,
        visualOriginY: s.oy,
        visualOriginZ: s.oz,
        firstStep: true,
      });
    }

    for (let i = 0; i < grenades.length; i++) {
      const gr = grenades[i];
      const flightT = 1.35;
      const gAccel = 17.5;
      const vx = (gr.tx - gr.ox) / flightT;
      const vz = (gr.tz - gr.oz) / flightT;
      const vy = (gr.ty - gr.oy + 0.5 * gAccel * flightT * flightT) / flightT;

      const mesh = createGrenadeMesh(gr.kind, ctx.mats);
      mesh.position.set(gr.ox, gr.oy, gr.oz);
      ctx.scene.add(mesh);

      ctx.activeGrenades.push({
        owner: 'enemy',
        kind: gr.kind,
        mesh,
        x: gr.ox,
        y: gr.oy,
        z: gr.oz,
        vx,
        vy,
        vz,
        fuseTimer: gr.kind === 'flash' ? 1.55 : 2.35,
        bounces: 0,
      });
      ctx.audio.playGrenadeThrow();
      hudBridge.pushAudioSubtitle(ctx, {
        key: 'enemy_grenade',
        label: gr.kind === 'flash' ? 'INCOMING FLASHBANG' : 'INCOMING FRAG',
        srcX: gr.ox,
        srcZ: gr.oz,
        tone: 'danger',
        durationSec: 2.2,
      });
    }
  }
}
