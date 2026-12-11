import type * as THREE from 'three';
import type {
  GameMode,
  GamePhase,
  PerkId,
  QuartermasterItemId,
  RunSummary,
} from '../types';
import { createInitialLoadout, resolveModifiedWeaponSpec } from '../weapons';
import { getDifficultyModifiers } from '../physics';
import { MOVEMENT_CONFIG } from '../movementConfig';
import {
  HOLDOUT_MAX_WAVES,
  QUARTERMASTER_CATALOG,
  computeHoldoutScore,
  createInitialDirectorState,
  createSeededRng,
  generateHoldoutWaveRoster,
  getDailySeedString,
  getEffectiveMagScale,
  getEnemyCreditReward,
  getQuartermasterItemCost,
  selectPerimeterSpawn,
  stepAIDirector,
} from '../holdoutDirector';
import { MAP_REGISTRY } from '../levelLayout';
import { empressLocalToWorld } from '../karachiOsmData';
import type { EnemyUnit } from '../ai';
import { resetCharacterLocomotionFsm } from '../models';
import type { EngineContext } from './EngineContext';
import type { HudBridge } from './HudBridge';
import type { RenderPipeline } from './RenderPipeline';

const TALPUR_ORIGIN_X = 45.11;
const TALPUR_ORIGIN_Z = 64.64;
const TALPUR_ALONG_X = 0.4351;
const TALPUR_ALONG_Z = 0.9004;
const TALPUR_EAST_X = 0.9004;
const TALPUR_EAST_Z = -0.4351;

function talpurToWorld(along: number, east: number): { x: number; z: number } {
  return {
    x: Number((TALPUR_ORIGIN_X + along * TALPUR_ALONG_X + east * TALPUR_EAST_X).toFixed(2)),
    z: Number((TALPUR_ORIGIN_Z + along * TALPUR_ALONG_Z + east * TALPUR_EAST_Z).toFixed(2)),
  };
}

export class MissionController {
  private spawnKarachiMissionEnemies(ctx: EngineContext): void {
    // Stage 1: Mir Karam Ali Talpur Road, Quetta Chai Hotel & Empress South Forecourt (5 enemies)
    const s1A = talpurToWorld(27.0, 1.5);
    const s1APatrol = talpurToWorld(18.0, 1.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: s1A.x,
      z: s1A.z,
      yaw: 0.45,
      patrolPoints: [s1A, s1APatrol],
    });
    const s1Chai = talpurToWorld(36.8, -10.8);
    const s1ChaiPatrol = talpurToWorld(33.0, -7.8);
    ctx.ai.spawnEnemy({
      archetype: 'rusher',
      stageGroup: 1,
      x: s1Chai.x,
      y: 0.08,
      z: s1Chai.z,
      yaw: 2.02,
      patrolPoints: [s1Chai, s1ChaiPatrol],
    });
    const s1Chowk = talpurToWorld(8.0, -1.5);
    const s1ChowkPatrol = talpurToWorld(14.0, 2.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: s1Chowk.x,
      z: s1Chowk.z,
      yaw: 0.55,
      patrolPoints: [s1Chowk, s1ChowkPatrol],
    });
    const s1FootE = empressLocalToWorld(12.0, 35.5);
    const s1FootEPatrol = empressLocalToWorld(4.0, 35.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: s1FootE.x,
      z: s1FootE.z,
      yaw: 0.3,
      patrolPoints: [s1FootE, s1FootEPatrol],
    });
    const s1FootW = empressLocalToWorld(-14.0, 36.0);
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 1,
      x: s1FootW.x,
      y: 0,
      z: s1FootW.z,
      yaw: 2.6,
      patrolPoints: [s1FootW],
    });

    // Stage 2: Empress Market Courtyard, Enterable Service Gallery & Upper North Gallery (5 enemies)
    const s2Center = empressLocalToWorld(0, 6.5);
    const s2CenterPatrol = empressLocalToWorld(4.5, 4.0);
    ctx.ai.spawnEnemy({
      archetype: 'shield',
      stageGroup: 2,
      x: s2Center.x,
      y: 0.08,
      z: s2Center.z,
      yaw: 2.65,
      patrolPoints: [s2Center, s2CenterPatrol],
    });
    const s2Gallery = empressLocalToWorld(17.5, 21.5);
    const s2GalleryPatrol = empressLocalToWorld(15.5, 16.5);
    ctx.ai.spawnEnemy({
      archetype: 'breacher',
      stageGroup: 2,
      x: s2Gallery.x,
      y: 0.16,
      z: s2Gallery.z,
      yaw: 2.65,
      patrolPoints: [s2Gallery, s2GalleryPatrol],
    });
    const s2East = empressLocalToWorld(14.5, -3.5);
    const s2EastPatrol = empressLocalToWorld(14.5, -9.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 2,
      x: s2East.x,
      y: 0.08,
      z: s2East.z,
      yaw: -1.1,
      patrolPoints: [s2East, s2EastPatrol],
    });
    const s2North = empressLocalToWorld(-10.5, -10.5);
    const s2NorthPatrol = empressLocalToWorld(4.0, -11.5);
    ctx.ai.spawnEnemy({
      archetype: 'rusher',
      stageGroup: 2,
      x: s2North.x,
      y: 0.08,
      z: s2North.z,
      yaw: 2.65,
      patrolPoints: [s2North, s2NorthPatrol],
    });
    const s2Upper = empressLocalToWorld(10.5, -21.5);
    const s2UpperPatrol = empressLocalToWorld(4.5, -21.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 2,
      x: s2Upper.x,
      y: 4.6,
      z: s2Upper.z,
      yaw: 2.1,
      patrolPoints: [s2Upper, s2UpperPatrol],
    });

    // Stage 3: Empress North Forecourt & Preedy St Corridor Evac Squad (6 enemies)
    const s3Cmd = empressLocalToWorld(3.5, -49.5);
    const s3CmdA = empressLocalToWorld(-3.0, -49.5);
    const s3CmdB = empressLocalToWorld(8.0, -49.5);
    ctx.ai.spawnEnemy({
      archetype: 'commander',
      stageGroup: 3,
      x: s3Cmd.x,
      y: 0,
      z: s3Cmd.z,
      yaw: 2.65,
      patrolPoints: [s3CmdA, s3CmdB],
    });
    const s3Heavy = empressLocalToWorld(-14.5, -48.5);
    const s3HeavyPatrol = empressLocalToWorld(-8.0, -49.0);
    ctx.ai.spawnEnemy({
      archetype: 'heavy',
      stageGroup: 3,
      x: s3Heavy.x,
      y: 0,
      z: s3Heavy.z,
      yaw: 2.65,
      patrolPoints: [s3Heavy, s3HeavyPatrol],
    });
    const s3SnipE = empressLocalToWorld(22.0, -47.0);
    const s3SnipEPatrol = empressLocalToWorld(16.0, -44.0);
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 3,
      x: s3SnipE.x,
      y: 0,
      z: s3SnipE.z,
      yaw: 2.65,
      patrolPoints: [s3SnipE, s3SnipEPatrol],
    });
    const s3SnipW = empressLocalToWorld(-29.0, -42.0);
    const s3SnipWPatrol = empressLocalToWorld(-24.0, -39.0);
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 3,
      x: s3SnipW.x,
      y: 0,
      z: s3SnipW.z,
      yaw: 1.95,
      patrolPoints: [s3SnipW, s3SnipWPatrol],
    });
    const s3DroneA = empressLocalToWorld(10.0, -42.0);
    const s3DroneB = empressLocalToWorld(-10.0, -42.0);
    ctx.ai.spawnEnemy({
      archetype: 'drone',
      stageGroup: 3,
      x: s3DroneA.x,
      y: 2.8,
      z: s3DroneA.z,
      yaw: 2.65,
      patrolPoints: [s3DroneA, s3DroneB],
    });
    const s3Guard = empressLocalToWorld(4.5, -36.5);
    const s3GuardPatrol = empressLocalToWorld(-4.5, -36.5);
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 3,
      x: s3Guard.x,
      y: 0,
      z: s3Guard.z,
      yaw: 2.65,
      patrolPoints: [s3Guard, s3GuardPatrol],
    });
  }

  public spawnMissionEnemies(ctx: EngineContext): void {
    ctx.ai.disposeAll();
    if (ctx.mapId === 'movement_lab') {
      return;
    }
    if (ctx.mapId === 'karachi_old_city') {
      this.spawnKarachiMissionEnemies(ctx);
      return;
    }

    // Stage 1: Zone 1 Logistics Yard & Central Watchtower (5 enemies)
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: -12.0,
      z: 28.0,
      yaw: 0.1,
      patrolPoints: [
        { x: -12.0, z: 28.0 },
        { x: -4.5, z: 32.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: 12.0,
      z: 24.0,
      yaw: -0.2,
      patrolPoints: [
        { x: 12.0, z: 24.0 },
        { x: 16.0, z: 15.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rusher',
      stageGroup: 1,
      x: -24.0,
      z: 14.0,
      yaw: 0,
      patrolPoints: [
        { x: -24.0, z: 14.0 },
        { x: -20.0, z: 25.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 1,
      x: -28.0,
      z: 36.0,
      yaw: -0.25,
      patrolPoints: [
        { x: -28.0, z: 36.0 },
        { x: -18.0, z: 38.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 1,
      x: -8.0,
      y: 3.92, // Elevated Central Watchtower Marksman
      z: -6.0,
      yaw: Math.PI,
      patrolPoints: [{ x: -8.0, z: -6.0 }],
    });

    // Stage 2: Zone 2 East Industrial Warehouse Interior & Mezzanine (5 enemies)
    ctx.ai.spawnEnemy({
      archetype: 'shield',
      stageGroup: 2,
      x: 26.0,
      y: 0.14,
      z: 2.0,
      yaw: Math.PI * 0.5,
      patrolPoints: [
        { x: 26.0, z: 2.0 },
        { x: 25.0, z: -3.5 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'breacher',
      stageGroup: 2,
      x: 34.0,
      y: 0.14,
      z: 15.0,
      yaw: 0,
      patrolPoints: [
        { x: 34.0, z: 15.0 },
        { x: 34.0, z: 6.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 2,
      x: 44.0,
      y: 0.14,
      z: -10.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: 44.0, z: -10.0 },
        { x: 36.0, z: -10.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rusher',
      stageGroup: 2,
      x: 38.0,
      y: 0.14,
      z: 3.0,
      yaw: Math.PI * 0.6,
      patrolPoints: [
        { x: 38.0, z: 3.0 },
        { x: 47.0, z: 7.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 2,
      x: 56.0,
      y: 3.6, // Warehouse Interior Mezzanine Overlook
      z: -14.0,
      yaw: Math.PI * 0.5,
      patrolPoints: [
        { x: 56.0, z: -14.0 },
        { x: 56.0, z: -18.0 },
      ],
    });

    // Stage 3: Zone 3 Rooftops, Overhead Gantries & North Helipad Evac Squad (6 enemies)
    ctx.ai.spawnEnemy({
      archetype: 'commander',
      stageGroup: 3,
      x: 0,
      y: 0.25,
      z: -48.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: -4.0, z: -48.0 },
        { x: 4.0, z: -48.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'heavy',
      stageGroup: 3,
      x: -11.0,
      z: -45.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: -11.0, z: -45.0 },
        { x: -16.0, z: -41.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 3,
      x: 28.0,
      y: 7.6, // Warehouse Flat Rooftop Overwatch
      z: -14.0,
      yaw: Math.PI * 0.6,
      patrolPoints: [
        { x: 28.0, z: -14.0 },
        { x: 28.0, z: -2.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'sniper',
      stageGroup: 3,
      x: -22.0,
      y: 3.8, // Overhead North Gantry Bridge Marksman
      z: -34.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: -22.0, z: -34.0 },
        { x: -12.0, z: -34.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'drone',
      stageGroup: 3,
      x: 12.0,
      y: 2.75,
      z: -42.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: 12.0, z: -42.0 },
        { x: -10.0, z: -40.0 },
      ],
    });
    ctx.ai.spawnEnemy({
      archetype: 'rifleman',
      stageGroup: 3,
      x: 14.0,
      z: -48.0,
      yaw: Math.PI,
      patrolPoints: [
        { x: 14.0, z: -48.0 },
        { x: 18.0, z: -42.0 },
      ],
    });
  }

  public startNewMission(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    syncActiveWeaponModels: () => void,
    perspective?: 'fps' | 'tps',
    fromUserGesture = true,
    options?: { mode?: GameMode; dailySeedEnabled?: boolean },
  ): void {
    if (perspective) {
      ctx.settings.perspective = perspective;
    }
    const mode: GameMode = options?.mode ?? ctx.settings.gameMode ?? 'mission';
    const dailySeedEnabled = options?.dailySeedEnabled ?? Boolean(ctx.settings.dailySeedEnabled);
    ctx.settings.gameMode = mode;
    ctx.settings.dailySeedEnabled = dailySeedEnabled;
    ctx.mode = mode;

    if (fromUserGesture) {
      ctx.audio.unlock();
      ctx.audio.resume();
      ctx.audio.playUiConfirm();
    }

    // Reset Player & Weapons at active map deployment zone
    const mapCfg = MAP_REGISTRY[ctx.mapId];
    const spawn = mode === 'holdout' ? mapCfg.holdoutSpawnPos : mapCfg.spawnPos;
    ctx.currPlayerPos.set(spawn.x, spawn.y, spawn.z);
    ctx.prevPlayerPos.copy(ctx.currPlayerPos);
    ctx.playerPos.copy(ctx.currPlayerPos);
    ctx.playerVel.set(0, 0, 0);
    ctx.playerYaw = spawn.yaw;
    ctx.playerPitch = -0.02;
    ctx.isGrounded = true;
    ctx.wasGrounded = true;
    ctx.coyoteTimer = MOVEMENT_CONFIG.coyoteTimeSec;
    ctx.lastActualHorizSpeed = 0;
    ctx.physicsAccumulatorSec = 0;
    ctx.lastPhysicsSubsteps = 0;
    ctx.lastInterpolationAlpha = 1;
    ctx.lastAccumulatorBacklogMs = 0;
    ctx.jumpBufferedTimer = 0;
    ctx.jumpKeyHeld = false;
    ctx.landDip = 0;
    ctx.lastLandingImpactSpeed = 0;
    ctx.tpsCamDist = 2.42;
    resetCharacterLocomotionFsm(ctx.tpsRig, true);
    ctx.isCrouching = false;
    ctx.isProne = false;
    ctx.isSprinting = false;
    ctx.isAds = false;
    ctx.touchFireHeld = false;
    ctx.touchAdsActive = false;
    ctx.touchCrouchActive = false;
    ctx.touchProneActive = false;
    ctx.touchHoldBreathActive = false;
    ctx.virtualMoveX = 0;
    ctx.virtualMoveY = 0;
    ctx.virtualSprint = false;
    ctx.touchLeanTarget = 0;
    ctx.leanBlend = 0;
    ctx.leanActualOffset = 0;
    ctx.slideTimer = 0;
    ctx.slideCooldownTimer = 0;
    ctx.slideDuration = MOVEMENT_CONFIG.slideDurationSec;
    ctx.slideDustAccum = 0;
    ctx.prevCrouchRequested = false;
    ctx.crouchToggleActive = false;
    ctx.proneToggleActive = false;
    ctx.gamepadProneActive = false;
    ctx.vaultState = null;
    ctx.canVaultNow = false;
    ctx.adsBlend = 0;
    ctx.adsSpringPos = 0;
    ctx.adsSpringVel = 0;
    ctx.wallPullbackBlend = 0;
    ctx.inspectTimer = 0;
    ctx.isHoldingBreath = false;
    ctx.wasAds = false;
    ctx.wasCrouching = false;
    ctx.wasProne = false;
    ctx.wasHoldingBreath = false;
    ctx.breathFoleyTimer = 0;
    ctx.crouchCamY = MOVEMENT_CONFIG.eyeHeightStandingM;
    ctx.stepCamOffset = 0;
    ctx.moveTiltRoll = 0;
    ctx.snapCameraImmediate = true;
    ctx.stamina = 100;
    ctx.maxHealth = 100;
    ctx.health = 100;
    ctx.maxArmor = 100;
    ctx.armor = getDifficultyModifiers(ctx.settings.difficulty).playerArmorStart;
    ctx.meleeCooldown = 0;
    ctx.meleeAnimTimer = 0;
    ctx.cameraTrauma = 0;
    ctx.simHitstop = 0;
    ctx.timeScale = 1;
    ctx.slowMoTimer = 0;
    ctx.slowMoScale = 1;
    ctx.aimPitch = -0.02;
    ctx.aimYaw = 0;
    ctx.visualRecoilPitch = 0;
    ctx.visualRecoilYaw = 0;
    ctx.visualRecoilVelPitch = 0;
    ctx.visualRecoilVelYaw = 0;
    ctx.fovKick = 0;
    ctx.fovKickVel = 0;
    ctx.damageFlash = 0;
    ctx.suppressionFlash = 0;
    ctx.flashBlindAlpha = 0;
    ctx.nearMissAudioCooldown = 0;
    ctx.hitMarkerType = 'none';
    ctx.hitMarkerTimer = 0;
    ctx.recentEnemyShots = [];

    ctx.projectiles = [];
    for (const g of ctx.activeGrenades) {
      g.mesh.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      ctx.scene.remove(g.mesh);
    }
    ctx.activeGrenades = [];
    ctx.subtitleCues = [];
    ctx.smokeVolumes = [];
    ctx.smokeEmitAccum = 0;
    ctx.fragCount = 3;
    ctx.smokeCount = 2;
    ctx.flashCount = 2;
    ctx.activeGrenadeType = 'frag';
    ctx.grenadeThrowAnimTimer = 0;
    ctx.grenadeCookActive = false;
    ctx.grenadeCookTimer = 0;
    if (ctx.grenadeArcLine) {
      ctx.grenadeArcLine.visible = false;
    }

    ctx.weapons = createInitialLoadout(ctx.settings.weaponMods);
    ctx.activeSlotIndex = 0;
    syncActiveWeaponModels();
    ctx.fireCooldown = 0;
    ctx.isReloading = false;
    ctx.reloadTimer = 0;
    ctx.reloadCheckpointSaved = {};
    ctx.recoilPitch = 0;
    ctx.recoilYaw = 0;
    ctx.recoilBloom = 0;
    ctx.recoilRecoveryDelayTimer = 0;
    ctx.manualRecoilCompPitch = 0;
    ctx.barrelBlocked = false;
    ctx.extractionFinale = {
      active: false,
      beaconReady: false,
      countdownRemaining: 45,
      totalDuration: 45,
      waveNumber: 0,
      nextWaveTimer: 0,
      inZone: false,
      chopperAltitudeM: 48,
    };
    ctx.radarObstaclesDirty = true;

    ctx.stageIndex = 1;
    ctx.commsUploaded = false;
    ctx.hackProgress = 0;
    ctx.elapsedSec = 0;
    ctx.kills = 0;
    ctx.headshots = 0;
    ctx.shotsFired = 0;
    ctx.shotsHit = 0;
    ctx.damageTaken = 0;
    ctx.killFeed = [];
    ctx.pickupNotice = null;
    ctx.pickupNoticeTimer = 0;
    ctx.combatCallout = null;
    ctx.combatCalloutTimer = 0;
    ctx.multiKillCount = 0;
    ctx.multiKillWindow = 0;
    ctx.aimedTarget = null;
    ctx.aimedTargetGraceTimer = 0;

    // Holdout & Quartermaster reset
    ctx.wave = 1;
    ctx.waveState = 'combat';
    ctx.waveCountdownSec = 0;
    ctx.waveRosterQueue = [];
    ctx.waveSpawnTimer = 0;
    ctx.waveTotalCount = 0;
    ctx.credits = mode === 'holdout' ? 200 : 0;
    ctx.creditsEarned = 0;
    ctx.score = 0;
    ctx.director = createInitialDirectorState();
    ctx.dailySeed = mode === 'holdout' && dailySeedEnabled ? getDailySeedString() : null;
    ctx.holdoutRng = createSeededRng(ctx.dailySeed);
    ctx.shopOpen = false;
    ctx.upgrades = { damageTier: 0, reloadTier: 0, magTier: 0 };
    ctx.perks = [];
    ctx.recentDamageBurst = 0;
    ctx.recentKillCountWindow = 0;

    // Restore destructible props & doors & pickups
    for (const d of ctx.level.destructibles) {
      d.destroyed = false;
      d.hp = d.kind === 'crate' ? 65 : d.kind === 'drum' ? 45 : 35;
      d.mesh.visible = true;
      const col = ctx.level.colliders.find((c) => c.id === d.colliderId);
      if (col) {
        col.blocksBullets = true;
        col.blocksMovement = true;
      }
    }
    for (const door of ctx.level.doors) {
      door.isOpen = false;
      door.currentAngle = door.closedAngle;
      door.pivot.rotation.y = door.closedAngle;
    }
    for (const pk of ctx.level.pickups) {
      pk.collected = false;
      pk.mesh.visible = true;
    }
    ctx.level.commsScreenMat.color.setHex(0xffaa33);
    ctx.level.commsScreenMat.emissive.setHex(0xff8800);
    ctx.level.commsBeaconMesh.visible = false;
    ctx.level.evacRingMat.color.setHex(0x38bdf8);
    ctx.level.evacBeaconMat.color.setHex(0x38bdf8);
    ctx.level.evacBeaconMat.opacity = 0;
    ctx.level.setExtractionChopperState(false, 1, 0);
    ctx.audio.updateChopperAudio(false, 999);
    ctx.level.quartermasterMesh.visible = mode === 'holdout';

    if (mode === 'holdout') {
      ctx.ai.disposeAll();
      this.startHoldoutWave(ctx, hud, 1);
    } else {
      ctx.stageBanner =
        ctx.mapId === 'movement_lab'
          ? {
              title: 'IRONBOUND · MOVEMENT LAB',
              subtitle: '12 Calibrated Locomotion Stations · Press [F6] for Movement Diagnostics',
            }
          : ctx.mapId === 'karachi_old_city'
            ? {
                title: 'STAGE 01 · PUSH TALPUR ROAD BAZAAR',
                subtitle:
                  'Clear Saddar bazaar ambushers & Empress Forecourt marksman to breach the courtyard',
              }
              : {
                  title: 'STAGE 01 · SECURE LOGISTICS YARD',
                  subtitle: 'Clear South Convoy & Watchtower marksman to breach East Warehouse',
                };
      ctx.stageBannerTimer = 2.8;
      this.spawnMissionEnemies(ctx);
    }

    this.setPhase(ctx, pipeline, hud, 'playing', fromUserGesture);
    if (fromUserGesture && !ctx.touchActive) {
      pipeline.requestPointerLockSafe(ctx.touchActive);
    }
    hud.pushHudSnapshot(ctx);
  }

  private startHoldoutWave(ctx: EngineContext, hud: HudBridge, waveNum: number): void {
    ctx.wave = waveNum;
    ctx.stageIndex = waveNum;
    ctx.waveState = 'combat';
    ctx.waveCountdownSec = 0;
    const roster = generateHoldoutWaveRoster(waveNum, ctx.holdoutRng);
    ctx.waveRosterQueue = [...roster];
    ctx.waveTotalCount = roster.length;
    ctx.waveSpawnTimer = 0.25;

    const hasBoss = roster.includes('commander');
    ctx.audio.playWaveAlert(hasBoss);

    // Immediately spawn first tactical squad batch from outer perimeter
    const initialCount = Math.min(4, ctx.waveRosterQueue.length);
    for (let i = 0; i < initialCount; i++) {
      this.spawnNextHoldoutHostile(ctx);
    }

    ctx.stageBanner = {
      title: hasBoss
        ? `WAVE ${String(waveNum).padStart(2, '0')} · SECTOR COMMANDER INBOUND`
        : `WAVE ${String(waveNum).padStart(2, '0')} · HOLD THE COMPOUND`,
      subtitle: hasBoss
        ? 'High-value Sector Commander deployed — breach armor and eliminate all threats'
        : `${roster.length} hostiles approaching from outer perimeter`,
    };
    ctx.stageBannerTimer = 3.2;
    hud.pushAudioSubtitle(ctx, {
      key: 'wave_alert',
      label: hasBoss
        ? 'SIREN · SECTOR COMMANDER DEPLOYED'
        : `WAVE ${String(waveNum).padStart(2, '0')} INBOUND`,
      tone: hasBoss ? 'danger' : 'warning',
      durationSec: 2.8,
    });
    hud.pushHudSnapshot(ctx);
  }

  private spawnNextHoldoutHostile(ctx: EngineContext): void {
    const archetype = ctx.waveRosterQueue.shift();
    if (!archetype) return;
    const sp = selectPerimeterSpawn(ctx.playerPos.x, ctx.playerPos.z, ctx.holdoutRng, 16, ctx.mapId);
    const jitterX = (ctx.holdoutRng() - 0.5) * 2.2;
    const jitterZ = (ctx.holdoutRng() - 0.5) * 2.2;
    ctx.ai.spawnEnemy({
      archetype,
      stageGroup: 1,
      x: sp.x + jitterX,
      y: archetype === 'drone' ? 2.75 : 0,
      z: sp.z + jitterZ,
      yaw: sp.yaw,
      startAlerted: true,
      lastKnownPlayer: {
        x: ctx.playerPos.x,
        y: ctx.playerPos.y + 1.4,
        z: ctx.playerPos.z,
      },
    });
  }

  public updateHoldout(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    dt: number,
  ): void {
    if (ctx.mode !== 'holdout' || ctx.phase !== 'playing') return;

    ctx.recentDamageBurst = Math.max(0, ctx.recentDamageBurst - dt * 0.45);
    ctx.recentKillCountWindow = Math.max(0, ctx.recentKillCountWindow - dt * 0.65);

    if (ctx.waveState === 'intermission') {
      ctx.waveCountdownSec = Math.max(0, ctx.waveCountdownSec - dt);
      if (ctx.waveCountdownSec <= 0) {
        this.closeQuartermaster(ctx, pipeline, hud, false);
        this.startHoldoutWave(ctx, hud, ctx.wave + 1);
      }
      return;
    }

    const activeHostiles = ctx.ai.getAliveCount();
    const isBossAlive = ctx.ai.getAliveBoss() !== null;
    const directorTick = stepAIDirector(ctx.director, {
      dt,
      playerHpPct: ctx.health / Math.max(1, ctx.maxHealth),
      recentDamageRatio: Math.min(1, ctx.recentDamageBurst),
      killsPerSec: Math.min(2, ctx.recentKillCountWindow),
      activeHostiles,
      isBossAlive,
    });
    ctx.director = directorTick.state;

    // Drip-spawn remaining queued wave enemies guided by AI Director capacity
    if (ctx.waveRosterQueue.length > 0 && activeHostiles < directorTick.maxConcurrentHostiles) {
      ctx.waveSpawnTimer -= dt;
      if (ctx.waveSpawnTimer <= 0) {
        this.spawnNextHoldoutHostile(ctx);
        const baseDelay = Math.max(0.85, 2.5 - ctx.wave * 0.09);
        ctx.waveSpawnTimer = baseDelay * directorTick.spawnIntervalScale;
      }
    } else if (ctx.waveRosterQueue.length === 0 && activeHostiles === 0) {
      // Wave cleared!
      const waveBonus = 120 + ctx.wave * 25;
      ctx.credits += waveBonus;
      ctx.creditsEarned += waveBonus;
      ctx.score = computeHoldoutScore({
        waveReached: ctx.wave,
        victory: ctx.wave >= HOLDOUT_MAX_WAVES,
        kills: ctx.kills,
        headshots: ctx.headshots,
        creditsEarned: ctx.creditsEarned,
        difficulty: ctx.settings.difficulty,
      });

      if (ctx.wave >= HOLDOUT_MAX_WAVES) {
        this.finishRun(ctx, pipeline, hud, true);
        return;
      }

      ctx.waveState = 'intermission';
      ctx.waveCountdownSec = 12.0;
      ctx.audio.playUiConfirm();
      ctx.stageBanner = {
        title: `WAVE ${String(ctx.wave).padStart(2, '0')} CLEARED · +${waveBonus} CR`,
        subtitle: 'Resupply & Upgrade at the Quartermaster Crate [E] before next wave',
      };
      ctx.stageBannerTimer = 3.6;
      hud.pushHudSnapshot(ctx);
    }
  }

  public skipHoldoutIntermission(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
  ): void {
    if (ctx.mode !== 'holdout' || ctx.waveState !== 'intermission') return;
    this.closeQuartermaster(ctx, pipeline, hud, true);
    this.startHoldoutWave(ctx, hud, ctx.wave + 1);
  }

  public onEnemyKilled(
    ctx: EngineContext,
    hud: HudBridge,
    enemy: EnemyUnit,
    isHeadshot: boolean,
  ): void {
    if (ctx.mode === 'mission') {
      this.advanceStageIfReady(ctx, hud);
      return;
    }

    ctx.recentKillCountWindow += 1;
    const hasScavenger = ctx.perks.includes('scavenger');
    const reward = getEnemyCreditReward(enemy.archetype, isHeadshot, hasScavenger);
    ctx.credits += reward;
    ctx.creditsEarned += reward;
    ctx.score = computeHoldoutScore({
      waveReached: ctx.wave,
      victory: false,
      kills: ctx.kills,
      headshots: ctx.headshots,
      creditsEarned: ctx.creditsEarned,
      difficulty: ctx.settings.difficulty,
    });

    if (hasScavenger) {
      const slot = ctx.weapons[ctx.activeSlotIndex];
      const spec = resolveModifiedWeaponSpec(slot.id, ctx.settings.weaponMods);
      const magScale = getEffectiveMagScale(ctx.upgrades);
      const maxReserve = Math.round(spec.reserveMax * magScale);
      const bonusRounds = Math.max(1, Math.round(spec.magSize * magScale * 0.15));
      slot.reserve = Math.min(maxReserve, slot.reserve + bonusRounds);
    }
    hud.pushHudSnapshot(ctx);
  }

  public openQuartermaster(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
  ): void {
    if (ctx.mode !== 'holdout' || ctx.phase !== 'playing') return;
    ctx.shopOpen = true;
    ctx.grenadeCookActive = false;
    ctx.grenadeCookTimer = 0;
    if (ctx.grenadeArcLine) ctx.grenadeArcLine.visible = false;
    ctx.keys.clear();
    ctx.mouseFireHeld = false;
    ctx.mouseAdsHeld = false;
    ctx.touchFireHeld = false;
    ctx.draggingLook = false;
    pipeline.exitPointerLockIfOwned();
    ctx.audio.playUiConfirm();
    hud.pushHudSnapshot(ctx);
  }

  public closeQuartermaster(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    lockPointer = true,
  ): void {
    if (!ctx.shopOpen) return;
    ctx.shopOpen = false;
    if (lockPointer && ctx.phase === 'playing' && !ctx.touchActive) {
      pipeline.requestPointerLockSafe(ctx.touchActive);
    }
    hud.pushHudSnapshot(ctx);
  }

  public purchaseQuartermasterItem(
    ctx: EngineContext,
    hud: HudBridge,
    itemId: QuartermasterItemId,
  ): boolean {
    if (ctx.mode !== 'holdout' || ctx.phase !== 'playing') return false;
    const entry = QUARTERMASTER_CATALOG.find((c) => c.id === itemId);
    if (!entry) return false;
    const cost = getQuartermasterItemCost(itemId, ctx.upgrades);
    if (ctx.credits < cost) return false;

    const magScale = getEffectiveMagScale(ctx.upgrades);

    if (itemId === 'ammo_refill') {
      for (const w of ctx.weapons) {
        const ws = resolveModifiedWeaponSpec(w.id, ctx.settings.weaponMods);
        w.mag = Math.round(ws.magSize * magScale);
        w.reserve = Math.round(ws.reserveMax * magScale);
      }
      ctx.fragCount = Math.min(4, ctx.fragCount + 1);
    } else if (itemId === 'armor_plate') {
      if (ctx.armor >= ctx.maxArmor) return false;
      ctx.armor = Math.min(ctx.maxArmor, ctx.armor + 65);
    } else if (itemId === 'medkit') {
      if (ctx.health >= ctx.maxHealth) return false;
      ctx.health = Math.min(ctx.maxHealth, ctx.health + 65);
    } else if (itemId === 'flash_pack') {
      ctx.flashCount = Math.min(5, ctx.flashCount + 2);
      ctx.smokeCount = Math.min(4, ctx.smokeCount + 1);
    } else if (itemId === 'upgrade_damage') {
      if (ctx.upgrades.damageTier >= 3) return false;
      ctx.upgrades = { ...ctx.upgrades, damageTier: ctx.upgrades.damageTier + 1 };
    } else if (itemId === 'upgrade_reload') {
      if (ctx.upgrades.reloadTier >= 3) return false;
      ctx.upgrades = { ...ctx.upgrades, reloadTier: ctx.upgrades.reloadTier + 1 };
    } else if (itemId === 'upgrade_mag') {
      if (ctx.upgrades.magTier >= 3) return false;
      ctx.upgrades = { ...ctx.upgrades, magTier: ctx.upgrades.magTier + 1 };
      const nextMagScale = getEffectiveMagScale(ctx.upgrades);
      for (const w of ctx.weapons) {
        const ws = resolveModifiedWeaponSpec(w.id, ctx.settings.weaponMods);
        w.mag = Math.round(ws.magSize * nextMagScale);
        w.reserve = Math.round(ws.reserveMax * nextMagScale);
      }
    } else if (entry.perkId) {
      const pid: PerkId = entry.perkId;
      if (ctx.perks.includes(pid)) return false;
      ctx.perks = [...ctx.perks, pid];
      if (pid === 'juggernaut') {
        ctx.maxHealth += 35;
        ctx.maxArmor += 35;
        ctx.health = Math.min(ctx.maxHealth, ctx.health + 35);
        ctx.armor = Math.min(ctx.maxArmor, ctx.armor + 35);
      }
    }

    ctx.credits -= cost;
    ctx.audio.playShopPurchase();
    ctx.pickupNotice = { kind: 'ammo', text: `ACQUIRED · ${entry.name.toUpperCase()}` };
    ctx.pickupNoticeTimer = 2.0;
    hud.pushHudSnapshot(ctx);
    return true;
  }

  public setPhase(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    next: GamePhase,
    fromUserGesture = true,
  ): void {
    ctx.phase = next;
    if (next !== 'playing') {
      ctx.shopOpen = false;
    }
    document.body.dataset.state = next;
    ctx.callbacks.onPhaseChange(next);

    if (next !== 'playing') {
      ctx.keys.clear();
      ctx.mouseFireHeld = false;
      ctx.mouseAdsHeld = false;
      ctx.touchFireHeld = false;
      ctx.virtualMoveX = 0;
      ctx.virtualMoveY = 0;
      ctx.virtualSprint = false;
      ctx.draggingLook = false;
      pipeline.exitPointerLockIfOwned();
    }
    if (next === 'paused') {
      ctx.audio.suspend();
    } else if (next === 'playing') {
      ctx.physicsAccumulatorSec = 0;
      ctx.prevPlayerPos.copy(ctx.currPlayerPos);
      ctx.playerPos.copy(ctx.currPlayerPos);
      if (fromUserGesture) {
        ctx.audio.unlock();
        ctx.audio.resume();
      }
    }
    hud.pushHudSnapshot(ctx);
  }

  public tryInteract(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
  ): void {
    // 0. Holdout Quartermaster Armory Crate
    if (ctx.mode === 'holdout') {
      const distQm = Math.hypot(
        ctx.playerPos.x - ctx.level.quartermasterPos.x,
        ctx.playerPos.z - ctx.level.quartermasterPos.z,
      );
      if (distQm <= 3.6) {
        this.openQuartermaster(ctx, pipeline, hud);
        return;
      }
    }

    // 1. Check Comms Terminal in Campaign Stage 2
    if (ctx.mode === 'mission' && ctx.stageIndex === 2 && !ctx.commsUploaded) {
      const distTerm = Math.hypot(
        ctx.playerPos.x - ctx.level.commsTerminalPos.x,
        ctx.playerPos.z - ctx.level.commsTerminalPos.z,
      );
      if (distTerm <= 3.35 && Math.abs(ctx.playerPos.y - ctx.level.commsTerminalPos.y) < 2.2) {
        ctx.commsUploaded = true;
        ctx.hackProgress = 1;
        ctx.level.commsScreenMat.color.setHex(0x38bdf8);
        ctx.level.commsScreenMat.emissive.setHex(0x0ea5e9);
        ctx.level.commsBeaconMesh.visible = false;
        ctx.audio.playUiConfirm();
        hud.pushAudioSubtitle(ctx, {
          key: 'comms_override',
          label: 'COMMS RELAY OVERRIDE COMPLETE',
          tone: 'info',
          durationSec: 2.4,
        });
        this.advanceStageIfReady(ctx, hud);
        hud.pushHudSnapshot(ctx);
        return;
      }
    }

    // 1B. Check North Helipad Extraction Beacon Activation in Stage 3
    if (
      ctx.mode === 'mission' &&
      ctx.stageIndex === 3 &&
      ctx.extractionFinale.beaconReady &&
      !ctx.extractionFinale.active
    ) {
      const distPad = Math.hypot(
        ctx.playerPos.x - ctx.level.evacPadPos.x,
        ctx.playerPos.z - ctx.level.evacPadPos.z,
      );
      if (distPad <= 5.4 && ctx.playerPos.y < 3.0) {
        ctx.extractionFinale = {
          active: true,
          beaconReady: false,
          countdownRemaining: 45,
          totalDuration: 45,
          waveNumber: 0,
          nextWaveTimer: 2.5,
          inZone: true,
          chopperAltitudeM: 48,
        };
        ctx.level.evacRingMat.color.setHex(0xf59e0b);
        ctx.level.evacBeaconMat.color.setHex(0xf59e0b);
        ctx.level.evacBeaconMat.opacity = 0.32;
        ctx.vfx.spawnSmokeCloudPuff(ctx.level.evacPadPos.x, 0.35, ctx.level.evacPadPos.z, 2.2);
        ctx.audio.playWaveAlert(true);
        ctx.stageBanner =
          ctx.mapId === 'karachi_old_city'
            ? {
                title: 'EXTRACTION INBOUND · HOLD JAHANGIR FORECOURT (45s)',
                subtitle: 'UH-60 Extraction descending on Preedy St — repel counter-assault squads',
              }
            : {
                title: 'EXTRACTION INBOUND · HOLD NORTH HELIPAD (45s)',
                subtitle: 'UH-60 Extraction descending — repel counter-assault squads until touchdown',
              };
        ctx.stageBannerTimer = 3.6;
        hud.pushAudioSubtitle(ctx, {
          key: 'evac_inbound',
          label: 'DISPATCH · CHOPPER INBOUND 45 SECONDS',
          tone: 'warning',
          durationSec: 3.0,
        });
        hud.pushHudSnapshot(ctx);
        return;
      }
    }

    // 2. Check hinged bunker doors / rotated iron market gates
    for (const door of ctx.level.doors) {
      const hingeYaw = door.hingeYaw ?? door.closedAngle ?? 0;
      const doorCx = door.hingeX + Math.sin(hingeYaw) * door.width * 0.5;
      const doorCz = door.hingeZ + Math.cos(hingeYaw) * door.width * 0.5;
      const dx = ctx.playerPos.x - doorCx;
      const dz = ctx.playerPos.z - doorCz;
      if (Math.hypot(dx, dz) <= 3.1 && Math.abs(ctx.playerPos.y - 0.14) < 2.2) {
        door.isOpen = !door.isOpen;
        ctx.radarObstaclesDirty = true;
        ctx.audio.playDoorToggle(door.isOpen);
        return;
      }
    }
  }

  public advanceStageIfReady(ctx: EngineContext, hud?: HudBridge): void {
    if (ctx.mode !== 'mission') return;
    const isKarachi = ctx.mapId === 'karachi_old_city';
    if (ctx.stageIndex === 1 && ctx.ai.getAliveCount(1) === 0) {
      ctx.stageIndex = 2;
      ctx.level.commsBeaconMesh.visible = true;
      ctx.slowMoTimer = 0.75;
      ctx.slowMoScale = 0.42;
      ctx.stageBanner = isKarachi
        ? {
            title: 'STAGE 02 · BREACH EMPRESS MARKET',
            subtitle:
              'Enter through the Clock Tower arcade, fight across the Courtyard, and override the Upper North Relay [E]',
          }
        : {
            title: 'STAGE 02 · BREACH EAST WAREHOUSE',
            subtitle: 'Breach via Blast Door [E], South Loading Dock, or North Bay to override Comms Relay',
          };
      ctx.stageBannerTimer = 3.2;
      ctx.audio.playUiConfirm();
      hud?.pushAudioSubtitle(ctx, {
        key: 'stage_advance',
        label: isKarachi ? 'OBJECTIVE · BREACH EMPRESS MARKET' : 'OBJECTIVE · BREACH EAST WAREHOUSE',
        tone: 'info',
        durationSec: 2.6,
      });
    } else if (ctx.stageIndex === 2 && ctx.commsUploaded && ctx.ai.getAliveCount(2) === 0) {
      ctx.stageIndex = 3;
      ctx.level.commsBeaconMesh.visible = false;
      ctx.slowMoTimer = 0.75;
      ctx.slowMoScale = 0.42;
      ctx.level.evacRingMat.color.setHex(0x22c55e);
      ctx.level.evacBeaconMat.color.setHex(0x22c55e);
      ctx.level.evacBeaconMat.opacity = 0.22;
      ctx.stageBanner = isKarachi
        ? {
            title: 'STAGE 03 · SECURE PREEDY ST & EVAC',
            subtitle:
              'Push onto Preedy St, eliminate the Sector Commander & escort, and extract at Jahangir Forecourt',
          }
        : {
            title: 'STAGE 03 · SECTOR COMMANDER INBOUND',
            subtitle: 'Clear Gantry snipers & Sector Commander, then extract at North Helipad',
          };
      ctx.stageBannerTimer = 3.4;
      ctx.audio.playWaveAlert(true);
      hud?.pushAudioSubtitle(ctx, {
        key: 'stage_advance',
        label: 'SIREN · SECTOR COMMANDER INBOUND',
        tone: 'danger',
        durationSec: 2.8,
      });
    }
  }

  public checkPickupsAndExtraction(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
  ): void {
    const magScale = getEffectiveMagScale(ctx.upgrades);
    // Check Supply Pickups
    for (const pk of ctx.level.pickups) {
      if (pk.collected) continue;
      if (
        Math.hypot(ctx.playerPos.x - pk.x, ctx.playerPos.z - pk.z) < 1.35 &&
        Math.abs(ctx.playerPos.y - (pk.y - 0.26)) < 1.6
      ) {
        let used = false;
        if (pk.kind === 'armor' && ctx.armor < ctx.maxArmor) {
          ctx.armor = Math.min(ctx.maxArmor, ctx.armor + 50);
          used = true;
        } else if (pk.kind === 'medkit' && ctx.health < ctx.maxHealth) {
          ctx.health = Math.min(ctx.maxHealth, ctx.health + 45);
          used = true;
        } else if (pk.kind === 'ammo') {
          for (const w of ctx.weapons) {
            const ws = resolveModifiedWeaponSpec(w.id, ctx.settings.weaponMods);
            const cap = Math.round(ws.reserveMax * magScale);
            if (w.reserve < cap) {
              w.reserve = Math.min(cap, w.reserve + ws.magSize * 2);
              used = true;
            }
          }
          if (ctx.fragCount < 3) {
            ctx.fragCount = Math.min(3, ctx.fragCount + 1);
            used = true;
          }
          if (ctx.smokeCount < 2) {
            ctx.smokeCount = Math.min(2, ctx.smokeCount + 1);
            used = true;
          }
          if (ctx.flashCount < 2) {
            ctx.flashCount = Math.min(2, ctx.flashCount + 1);
            used = true;
          }
        }
        if (used) {
          pk.collected = true;
          pk.respawnTimer = 24;
          pk.mesh.visible = false;
          ctx.audio.playPickup(pk.kind);
          ctx.pickupNotice = {
            kind: pk.kind,
            text:
              pk.kind === 'armor'
                ? '+50 KEVLAR PLATE EQUIPPED'
                : pk.kind === 'medkit'
                  ? '+45 TRAUMA MEDKIT APPLIED'
                  : '+AMMO & ORDNANCE RESUPPLIED',
          };
          ctx.pickupNoticeTimer = 2.2;
        }
      }
    }

    // Check Campaign Stage 3 Extraction Beacon Readiness
    if (
      ctx.mode === 'mission' &&
      ctx.stageIndex === 3 &&
      ctx.ai.getAliveCount(3) === 0 &&
      !ctx.extractionFinale.active &&
      !ctx.extractionFinale.beaconReady
    ) {
      ctx.extractionFinale.beaconReady = true;
      ctx.level.evacRingMat.color.setHex(0x22c55e);
      ctx.level.evacBeaconMat.color.setHex(0x22c55e);
      ctx.level.evacBeaconMat.opacity = 0.28;
      ctx.audio.playUiConfirm();
      ctx.stageBanner =
        ctx.mapId === 'karachi_old_city'
          ? {
              title: 'PREEDY ST SECURED · DEPLOY EXTRACTION BEACON [E]',
              subtitle: 'Move onto Jahangir Forecourt pad and trigger [E] to call Extraction Chopper',
            }
          : {
              title: 'HELIPAD SECURED · DEPLOY EXTRACTION BEACON [E]',
              subtitle: 'Move onto North Helipad and trigger [E] to call Extraction Chopper',
            };
      ctx.stageBannerTimer = 3.5;
      hud.pushHudSnapshot(ctx);
    }
  }

  public updateExtractionFinale(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    dt: number,
  ): void {
    if (ctx.mode !== 'mission' || ctx.phase !== 'playing' || !ctx.extractionFinale.active) return;

    const ex = ctx.extractionFinale;
    ex.countdownRemaining = Math.max(0, ex.countdownRemaining - dt);
    const ratio = ex.countdownRemaining / Math.max(1, ex.totalDuration);
    ex.chopperAltitudeM = Number((5.5 + ratio * ratio * 42.5).toFixed(1));
    ctx.level.setExtractionChopperState(true, ratio, dt);

    const distToPad = Math.hypot(
      ctx.playerPos.x - ctx.level.evacPadPos.x,
      ctx.playerPos.z - ctx.level.evacPadPos.z,
    );
    ex.inZone = distToPad <= 9.2 && ctx.playerPos.y < 3.0;
    ctx.audio.updateChopperAudio(
      true,
      Math.hypot(distToPad, ex.chopperAltitudeM),
      ex.chopperAltitudeM,
    );

    // Escalating counter-assault waves defending extraction pad
    const isKarachi = ctx.mapId === 'karachi_old_city';
    const spawnBatch = (
      specs: { archetype: 'rusher' | 'rifleman' | 'breacher' | 'heavy' | 'drone'; x: number; y?: number; z: number }[],
    ) => {
      for (const sp of specs) {
        ctx.ai.spawnEnemy({
          archetype: sp.archetype,
          stageGroup: 3,
          x: sp.x,
          y: sp.y ?? (sp.archetype === 'drone' ? 2.75 : 0),
          z: sp.z,
          yaw: Math.PI,
          startAlerted: true,
          lastKnownPlayer: {
            x: ctx.playerPos.x,
            y: ctx.playerPos.y + 1.4,
            z: ctx.playerPos.z,
          },
        });
      }
    };

    if (ex.waveNumber === 0 && ex.countdownRemaining <= 42) {
      ex.waveNumber = 1;
      const w1A = empressLocalToWorld(-18.0, -46.0);
      const w1B = empressLocalToWorld(18.0, -44.0);
      spawnBatch(
        isKarachi
          ? [
              { archetype: 'rusher', x: w1A.x, z: w1A.z },
              { archetype: 'rifleman', x: w1B.x, z: w1B.z },
            ]
          : [
              { archetype: 'rusher', x: -16, z: -26 },
              { archetype: 'rifleman', x: 16, z: -26 },
            ],
      );
      hud.pushAudioSubtitle(ctx, {
        key: 'evac_wave1',
        label: isKarachi
          ? 'HOSTILE ASSAULT SQUAD APPROACHING PREEDY STREET'
          : 'HOSTILE ASSAULT SQUAD APPROACHING HELIPAD',
        tone: 'warning',
        durationSec: 2.5,
      });
    } else if (ex.waveNumber === 1 && ex.countdownRemaining <= 27) {
      ex.waveNumber = 2;
      const w2A = empressLocalToWorld(-26.0, -40.0);
      const w2B = empressLocalToWorld(24.0, -48.0);
      const w2D = empressLocalToWorld(2.0, -37.0);
      spawnBatch(
        isKarachi
          ? [
              { archetype: 'breacher', x: w2A.x, z: w2A.z },
              { archetype: 'rifleman', x: w2B.x, z: w2B.z },
              { archetype: 'drone', x: w2D.x, y: 3.1, z: w2D.z },
            ]
          : [
              { archetype: 'breacher', x: -20, z: -38 },
              { archetype: 'rifleman', x: 18, z: -38 },
              { archetype: 'drone', x: 0, y: 3.1, z: -26 },
            ],
      );
    } else if (ex.waveNumber === 2 && ex.countdownRemaining <= 13) {
      ex.waveNumber = 3;
      const w3A = empressLocalToWorld(16.0, -46.0);
      const w3B = empressLocalToWorld(-20.0, -42.0);
      const w3C = empressLocalToWorld(0, -35.0);
      spawnBatch(
        isKarachi
          ? [
              { archetype: 'heavy', x: w3A.x, z: w3A.z },
              { archetype: 'rusher', x: w3B.x, z: w3B.z },
              { archetype: 'rusher', x: w3C.x, z: w3C.z },
            ]
          : [
              { archetype: 'heavy', x: 14, z: -30 },
              { archetype: 'rusher', x: -14, z: -30 },
              { archetype: 'rusher', x: 0, z: -24 },
            ],
      );
      ctx.level.evacRingMat.color.setHex(0x22c55e);
      ctx.level.evacBeaconMat.color.setHex(0x22c55e);
      ctx.stageBanner = isKarachi
        ? {
            title: 'CHOPPER ON FINAL APPROACH · BOARD FORECOURT PAD',
            subtitle: 'Hold inside the Jahangir Forecourt extraction ring to dust off',
          }
        : {
            title: 'CHOPPER ON FINAL APPROACH · BOARD HELIPAD',
            subtitle: 'Hold inside the North Helipad extraction ring to dust off',
          };
      ctx.stageBannerTimer = 3.0;
    }

    if (ex.countdownRemaining <= 0 && ex.inZone) {
      this.finishRun(ctx, pipeline, hud, true);
    }
  }

  public finishRun(
    ctx: EngineContext,
    pipeline: RenderPipeline,
    hud: HudBridge,
    victory: boolean,
  ): void {
    ctx.audio.updateChopperAudio(false, 999);
    ctx.level.setExtractionChopperState(false, 1, 0);
    this.setPhase(ctx, pipeline, hud, 'gameover');
    const holdoutScore =
      ctx.mode === 'holdout'
        ? computeHoldoutScore({
            waveReached: ctx.wave,
            victory,
            kills: ctx.kills,
            headshots: ctx.headshots,
            creditsEarned: ctx.creditsEarned,
            difficulty: ctx.settings.difficulty,
          })
        : undefined;
    const totalAliveBeforeWin = victory ? 3 : ctx.stageIndex - 1;
    const summary: RunSummary = {
      victory,
      mode: ctx.mode,
      mapId: ctx.mapId,
      difficulty: ctx.settings.difficulty,
      elapsedSec: Math.round(ctx.elapsedSec),
      kills: ctx.kills,
      headshots: ctx.headshots,
      accuracyPct: ctx.shotsFired > 0 ? Math.round((ctx.shotsHit / ctx.shotsFired) * 100) : 0,
      damageTaken: Math.round(ctx.damageTaken),
      objectivesCompleted:
        ctx.mode === 'holdout'
          ? victory
            ? HOLDOUT_MAX_WAVES
            : Math.max(0, ctx.wave - 1)
          : Math.min(3, totalAliveBeforeWin),
      totalObjectives: ctx.mode === 'holdout' ? HOLDOUT_MAX_WAVES : 3,
      stageReached: ctx.mode === 'holdout' ? ctx.wave : ctx.stageIndex,
      waveReached: ctx.mode === 'holdout' ? ctx.wave : undefined,
      maxWaves: ctx.mode === 'holdout' ? HOLDOUT_MAX_WAVES : undefined,
      score: holdoutScore,
      creditsEarned: ctx.mode === 'holdout' ? ctx.creditsEarned : undefined,
      dailySeed: ctx.mode === 'holdout' ? ctx.dailySeed : null,
    };
    ctx.callbacks.onGameOver(summary);
  }
}
