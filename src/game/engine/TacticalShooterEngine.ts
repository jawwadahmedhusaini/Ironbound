import * as THREE from 'three';
import type {
  AudioBusId,
  AudioDiagnosticSnapshot,
  GameMode,
  GamePhase,
  GameSettings,
  MapId,
  QuartermasterItemId,
  WeaponId,
} from '../types';
import { createDefaultSettings } from '../inputConfig';
import { WEAPON_ORDER, createInitialLoadout, resolveModifiedWeaponSpec } from '../weapons';
import { createMaterialLibrary } from '../textures';
import { PbrAssetLibrary } from '../assetLoader';
import { TacticalAudioEngine } from '../audio';
import { TacticalVfxManager } from '../vfx';
import {
  applyWeaponModsToRig,
  attachSoldierToRig,
  createFirstPersonArms,
  createHumanoidRig,
  createMuzzleFlashRig,
  createWeaponModel,
  resetCharacterLocomotionFsm,
  type WeaponModelRig,
} from '../models';
import { getFrameAnimCpuTimings, resetFrameAnimCpuTimings } from '../characterAnimator';
import { buildSector09Level, type LevelData } from '../level';
import { buildKarachiLevel } from '../karachiLevel';
import { buildMovementLabLevel } from '../movementLab';
import { MAP_REGISTRY, computeMapTerrainHeight } from '../levelLayout';
import { MOVEMENT_CONFIG } from '../movementConfig';
import { MovementDebugVisuals } from '../movementDebugVisuals';
import { TacticalAIManager } from '../ai';
import { NavGrid } from '../navGrid';
import { hasStaticBvh } from '../physics';
import { stepSlowMotion, type SlowMoState } from '../gameFeelMath';
import {
  createInitialDirectorState,
  createSeededRng,
  getDailySeedString,
  getEffectiveMagScale,
} from '../holdoutDirector';
import type { MovementContactInfo, MovementDebugSnapshot } from '../types';
import type { EngineCallbacks, EngineContext } from './EngineContext';
import { RenderPipeline } from './RenderPipeline';
import { HudBridge } from './HudBridge';
import { MissionController } from './MissionController';
import { CombatSystem } from './CombatSystem';
import { PlayerController } from './PlayerController';
import { CameraRig } from './CameraRig';
import { InputController } from './InputController';

export type { EngineCallbacks };

const _slowMoOut: SlowMoState = { timer: 0, scale: 1, currentTimeScale: 1 };

function createInitialMovementDebugSnapshot(
  mapId: MapId,
  enabled: boolean,
): MovementDebugSnapshot {
  const contacts: MovementContactInfo[] = [];
  for (let i = 0; i < 16; i++) {
    contacts.push({
      kind: 'ground',
      colliderId: '',
      material: 'concrete',
      pointX: 0,
      pointY: 0,
      pointZ: 0,
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      penetration: 0,
    });
  }
  return {
    enabled,
    mapId,
    state: 'idle',
    stance: 'stand',
    posX: 0,
    posY: 0,
    posZ: 0,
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
    contacts,
    fixedHz: 60,
    physicsStepMs: 0,
    frameMs: 16.67,
    rawFrameGapMs: 16.67,
    activeRenderMs: 0,
    rollingFrameMs: 16.67,
    accumulatorBacklogMs: 0,
    pageVisible: true,
    substeps: 0,
    interpolationAlpha: 1,
  };
}

export class TacticalShooterEngine {
  private pipeline: RenderPipeline;
  private hudBridge = new HudBridge();
  private missionController = new MissionController();
  private combatSystem = new CombatSystem();
  private playerController = new PlayerController();
  private cameraRig = new CameraRig();
  private inputController: InputController;
  private movementDebugVisuals: MovementDebugVisuals;
  private ctx: EngineContext;

  private frameId = 0;
  private lastTime = 0;
  private hudSyncTimer = 0;
  private perfSyncTimer = 0.25;
  private movementDebugSyncTimer = 0;
  private smoothedFrameMs = 16.6;
  private smoothedCpuFrameMs = 4.0;
  private assetTier: 'critical' | 'streaming' | 'complete' = 'critical';
  private readonly actorPosScratch: { x: number; z: number }[] = [];
  private readonly audioCamPos = new THREE.Vector3();
  private readonly audioCamDir = new THREE.Vector3();
  private readonly audioCamUp = new THREE.Vector3(0, 1, 0);

  constructor(container: HTMLElement, callbacks: EngineCallbacks, initialMapId?: MapId) {
    const initialSettings: GameSettings = createDefaultSettings('ultra');
    const resolvedMapId: MapId = initialMapId ?? initialSettings.selectedMapId ?? 'sector_09';
    initialSettings.selectedMapId = resolvedMapId;

    this.pipeline = new RenderPipeline(container, initialSettings.fov);
    initialSettings.quality = this.pipeline.isSoftwareGl ? 'balanced' : 'ultra';

    const mats = createMaterialLibrary(this.pipeline.renderer, this.pipeline.isSoftwareGl);
    const assets = new PbrAssetLibrary();
    const audio = new TacticalAudioEngine();
    audio.setActiveMapId(resolvedMapId);
    const vfx = new TacticalVfxManager(
      this.pipeline.scene,
      mats.bulletHoleMat,
      mats.smokeSprite,
      mats.muzzleFlashMat,
      mats.particleSprite,
      mats.bloodDecalMat,
    );

    const mapCfg = MAP_REGISTRY[resolvedMapId];
    const terrainFn = (x: number, z: number) => computeMapTerrainHeight(resolvedMapId, x, z);
    const level =
      resolvedMapId === 'karachi_old_city'
        ? buildKarachiLevel(this.pipeline.scene, this.pipeline.renderer, mats, this.pipeline.isSoftwareGl, initialSettings.quality)
        : resolvedMapId === 'movement_lab'
          ? buildMovementLabLevel(this.pipeline.scene, mats)
          : buildSector09Level(this.pipeline.scene, mats);
    vfx.setWorldColliders(level.colliders);
    vfx.setTerrainHeightFn(terrainFn);
    const ai = new TacticalAIManager(this.pipeline.scene, mats);
    ai.setTerrainHeightFn(terrainFn);
    ai.setNavGrid(
      new NavGrid(level.colliders, mapCfg.playableHalfExtent, mapCfg.navCellSize),
      level.colliders,
    );
    this.pipeline.applyMapAtmosphere(resolvedMapId);

    // Build First-Person Arms & Weapon Viewmodel Rig (parented to camera)
    const fpRoot = new THREE.Group();
    const fpArms = createFirstPersonArms(mats);
    fpRoot.add(fpArms.root);

    const fpWeaponModels = new Map<WeaponId, WeaponModelRig>();
    for (const wId of WEAPON_ORDER) {
      const wm = createWeaponModel(wId, mats);
      applyWeaponModsToRig(wId, wm, initialSettings.weaponMods?.[wId]);
      wm.group.visible = wId === 'ar';
      wm.group.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) o.castShadow = false;
      });
      fpRoot.add(wm.group);
      fpWeaponModels.set(wId, wm);
    }

    const fpMuzzleFlash = createMuzzleFlashRig(mats, 0.19);
    fpRoot.add(fpMuzzleFlash);
    fpRoot.visible = false;
    this.pipeline.attachViewmodel(fpRoot);

    // Build Third-Person Player Humanoid Rig
    const playerPos = new THREE.Vector3(mapCfg.spawnPos.x, mapCfg.spawnPos.y, mapCfg.spawnPos.z);
    const tpsRig = createHumanoidRig('player', 'ar', mats);
    tpsRig.root.position.copy(playerPos);
    this.pipeline.scene.add(tpsRig.root);
    const tpsWeaponModels = new Map<WeaponId, THREE.Group>();
    const tpsWeaponRigs = new Map<WeaponId, WeaponModelRig>();
    for (const wId of WEAPON_ORDER) {
      const rig = createWeaponModel(wId, mats, true);
      applyWeaponModsToRig(wId, rig, initialSettings.weaponMods?.[wId]);
      rig.group.visible = wId === 'ar';
      tpsWeaponModels.set(wId, rig.group);
      tpsWeaponRigs.set(wId, rig);
      tpsRig.weaponMount.add(rig.group);
    }
    if (tpsRig.weaponMount.children[0]) {
      tpsRig.weaponMount.children[0].visible = false;
    }

    const initialMode: GameMode = initialSettings.gameMode ?? 'mission';
    const initialDailySeed =
      initialMode === 'holdout' && initialSettings.dailySeedEnabled ? getDailySeedString() : null;
    const qaMoveInit =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('qaMove') === '1';
    this.movementDebugVisuals = new MovementDebugVisuals(this.pipeline.scene);

    this.ctx = {
      container,
      callbacks,
      disposed: false,

      scene: this.pipeline.scene,
      camera: this.pipeline.camera,
      renderer: this.pipeline.renderer,
      mats,
      assets,
      audio,
      vfx,
      level,
      ai,

      phase: 'title',
      mode: initialMode,
      mapId: resolvedMapId,
      settings: initialSettings,
      stageIndex: 1,
      commsUploaded: false,
      hackProgress: 0,
      elapsedSec: 0,
      kills: 0,
      headshots: 0,
      shotsFired: 0,
      shotsHit: 0,
      damageTaken: 0,
      killFeed: [],
      killFeedSeq: 0,
      subtitleCues: [],
      subtitleSeq: 0,

      wave: 1,
      waveState: 'combat',
      waveCountdownSec: 0,
      waveRosterQueue: [],
      waveSpawnTimer: 0,
      waveTotalCount: 0,
      credits: initialMode === 'holdout' ? 200 : 0,
      creditsEarned: 0,
      score: 0,
      director: createInitialDirectorState(),
      holdoutRng: createSeededRng(initialDailySeed),
      dailySeed: initialDailySeed,
      shopOpen: false,
      upgrades: { damageTier: 0, reloadTier: 0, magTier: 0 },
      perks: [],
      recentDamageBurst: 0,
      recentKillCountWindow: 0,

      playerPos,
      prevPlayerPos: playerPos.clone(),
      currPlayerPos: playerPos.clone(),
      playerVel: new THREE.Vector3(0, 0, 0),
      playerYaw: mapCfg.spawnPos.yaw,
      playerPitch: -0.02,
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
      pageVisible: typeof document === 'undefined' || document.visibilityState === 'visible',
      movementDebugEnabled: qaMoveInit,
      movementDebug: createInitialMovementDebugSnapshot(resolvedMapId, qaMoveInit),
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
      armor: 75,
      maxArmor: 100,
      stepDistAccum: 0,
      headBobPhase: 0,
      cameraTrauma: 0,
      landDip: 0,
      lastLandingImpactSpeed: 0,
      tpsCamDist: 2.42,
      simHitstop: 0,
      timeScale: 1,
      slowMoTimer: 0,
      slowMoScale: 1,
      aimPitch: 0,
      aimYaw: 0,
      visualRecoilPitch: 0,
      visualRecoilYaw: 0,
      visualRecoilVelPitch: 0,
      visualRecoilVelYaw: 0,
      fovKick: 0,
      fovKickVel: 0,
      damageFlash: 0,
      suppressionFlash: 0,
      flashBlindAlpha: 0,
      nearMissAudioCooldown: 0,
      damageDirectionAngle: 0,
      hitMarkerType: 'none',
      hitMarkerTimer: 0,
      snapCameraImmediate: false,
      recentEnemyShots: [],
      enemyShotSeq: 0,
      pickupNotice: null,
      pickupNoticeTimer: 0,
      stageBanner: null,
      stageBannerTimer: 0,
      combatCallout: null,
      combatCalloutTimer: 0,
      multiKillCount: 0,
      multiKillWindow: 0,
      aimedTarget: null,
      aimedTargetGraceTimer: 0,

      weapons: createInitialLoadout(initialSettings.weaponMods),
      activeSlotIndex: 0,
      fireCooldown: 0,
      semiTriggerReleased: true,
      isReloading: false,
      reloadTimer: 0,
      weaponSwitchTimer: 0,
      recoilPitch: 0,
      recoilYaw: 0,
      recoilBloom: 0,
      recoilRecoveryDelayTimer: 0,
      manualRecoilCompPitch: 0,
      reloadCheckpointSaved: {},
      barrelBlocked: false,
      shotIndexInBurst: 0,
      swayX: 0,
      swayY: 0,
      fpKickZ: 0,
      fpKickPitch: 0,
      fpMuzzleTimer: 0,
      fpBlowback: 0,
      fpActionTimer: 0,
      fpActionDuration: 0,
      fpActionWeapon: 'ar',
      adsSpringPos: 0,
      adsSpringVel: 0,
      wallPullbackBlend: 0,
      inspectTimer: 0,
      inspectDuration: 2.35,

      fpRoot,
      fpArms,
      fpWeaponModels,
      fpMuzzleFlash,
      tpsRig,
      tpsWeaponModels,
      tpsWeaponRigs,
      tpsSoldierWeaponModels: new Map<WeaponId, THREE.Group>(),
      tpsSoldierWeaponRigs: new Map<WeaponId, WeaponModelRig>(),

      keys: new Set<string>(),
      mouseFireHeld: false,
      mouseAdsHeld: false,
      fireBuffered: false,
      jumpBufferedTimer: 0,
      jumpKeyHeld: false,
      pointerLocked: false,
      ignoreNextPointerMove: false,
      draggingLook: false,
      lastPointerX: 0,
      lastPointerY: 0,
      touchActive: false,
      lastTouchMs: 0,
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

      projectiles: [],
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
      fragCount: 3,
      smokeCount: 2,
      flashCount: 2,
      activeGrenadeType: 'frag',
      grenadeThrowAnimTimer: 0,
      grenadeCookActive: false,
      grenadeCookTimer: 0,
      grenadeCookMaxFuse: 2.15,
      grenadeArcLine: null,
      meleeCooldown: 0,
      meleeAnimTimer: 0,
      activeGrenades: [],
      smokeVolumes: [],
      smokeEmitAccum: 0,
      smokeSeq: 0,
      extractionFinale: {
        active: false,
        beaconReady: false,
        countdownRemaining: 45,
        totalDuration: 45,
        waveNumber: 0,
        nextWaveTimer: 0,
        inZone: false,
        chopperAltitudeM: 48,
      },
      radarObstacleCache: [],
      radarObstaclesDirty: true,
    };

    this.inputController = new InputController(this.ctx, this.pipeline, this.hudBridge, {
      startNewMission: () => this.startNewMission(),
      pauseGame: () => this.setPhase('paused'),
      resumeGame: () => {
        this.setPhase('playing');
        this.requestPointerLockSafe();
      },
      requestPointerLockSafe: () => this.requestPointerLockSafe(),
      switchWeapon: (slotIndex) =>
        this.combatSystem.switchWeapon(this.ctx, this.hudBridge, slotIndex),
      cycleGrenadeType: () => this.cycleGrenadeType(),
      throwGrenade: () => this.combatSystem.throwGrenade(this.ctx, this.hudBridge),
      beginGrenadeCook: () => this.combatSystem.beginGrenadeCook(this.ctx, this.hudBridge),
      releaseGrenadeCook: () => this.combatSystem.releaseGrenadeCook(this.ctx, this.hudBridge),
      triggerMeleeStrike: () => this.triggerMeleeStrike(),
      startReload: () => this.combatSystem.startReload(this.ctx, this.hudBridge),
      tryInteract: () => this.missionController.tryInteract(this.ctx, this.pipeline, this.hudBridge),
      cycleActiveFireMode: () => this.cycleActiveFireMode(),
      closeQuartermaster: () => this.closeQuartermaster(),
      skipHoldoutIntermission: () => this.skipHoldoutIntermission(),
      togglePerfOverlay: () => {
        this.emitPerfUpdate();
        this.ctx.callbacks.onTogglePerfOverlay?.();
      },
      toggleGeoOverlay: () => {
        this.ctx.callbacks.onToggleGeoOverlay?.();
      },
      toggleAudioDebug: () => {
        this.ctx.callbacks.onToggleAudioDebug?.();
      },
      toggleMovementDebug: () => {
        this.toggleMovementDebug();
      },
    });

    this.inputController.bindEvents();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    this.preloadPbrSceneAssets();
    this.pipeline.initPostProcessing(this.ctx.fpRoot, this.ctx.settings.quality);
    this.pipeline.syncShadowMaterials(this.pipeline.scene);

    this.lastTime = performance.now();
    this.loop();
  }

  private onVisibilityChange = (): void => {
    if (typeof document === 'undefined') return;
    const visible = document.visibilityState === 'visible';
    this.ctx.pageVisible = visible;
    this.ctx.movementDebug.pageVisible = visible;
    if (visible) {
      this.lastTime = performance.now();
      this.ctx.physicsAccumulatorSec = 0;
    }
  };

  private upgradePolyHavenWeaponViewmodels(): void {
    if (!this.ctx.assets.instantiateWeaponModel('sniper')) {
      const sniperVm = this.ctx.fpWeaponModels.get('sniper');
      const sniperGlb = this.ctx.assets.instantiateProp('bolt_action_rifle_7_62', 1.02);
      if (sniperVm && sniperGlb && !sniperGlb.userData.__mounted) {
        const alreadyMounted = sniperVm.group.children.some((c) => c.userData?.polyHavenWeapon === 'sniper');
        if (!alreadyMounted) {
          sniperVm.group.userData.hasCustomGlb = true;
          sniperVm.group.children.forEach((c) => (c.visible = false));
          sniperGlb.userData.polyHavenWeapon = 'sniper';
          sniperGlb.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.castShadow = false;
          });
          sniperGlb.position.set(0, 0.02, -0.18);
          sniperVm.group.add(sniperGlb);
          const boltNode = sniperGlb.getObjectByName('bolt_action_rifle_7_62_bolt_b');
          if (boltNode) {
            sniperVm.slideOrBoltMesh = boltNode;
            sniperVm.slideOrBoltRestPos.copy(boltNode.position);
            sniperVm.slideOrBoltRestRot.copy(boltNode.rotation);
          }
          const internalMagStub = new THREE.Group();
          sniperGlb.add(internalMagStub);
          sniperVm.magMesh = internalMagStub;
          sniperVm.magRestPos.set(0, 0, 0);
          sniperVm.magRestRot.set(0, 0, 0);
        }
      }
    }

    if (!this.ctx.assets.instantiateWeaponModel('pistol')) {
      const pistolVm = this.ctx.fpWeaponModels.get('pistol');
      const pistolGlb = this.ctx.assets.instantiateProp('service_pistol', 1.22);
      if (pistolVm && pistolGlb) {
        const alreadyMounted = pistolVm.group.children.some((c) => c.userData?.polyHavenWeapon === 'pistol');
        if (!alreadyMounted) {
          pistolVm.group.userData.hasCustomGlb = true;
          pistolVm.group.children.forEach((c) => (c.visible = false));
          pistolGlb.userData.polyHavenWeapon = 'pistol';
          pistolGlb.traverse((o) => {
            if ((o as THREE.Mesh).isMesh) o.castShadow = false;
          });
          pistolGlb.position.set(0, 0.035, -0.055);
          pistolVm.group.add(pistolGlb);
          const slideNode = pistolGlb.getObjectByName('service_pistol_slide_a');
          if (slideNode) {
            pistolVm.slideOrBoltMesh = slideNode;
            pistolVm.slideOrBoltRestPos.copy(slideNode.position);
            pistolVm.slideOrBoltRestRot.copy(slideNode.rotation);
          }
          const magNode = pistolGlb.getObjectByName('service_pistol_magazine_loaded');
          if (magNode) {
            pistolVm.magMesh = magNode;
            pistolVm.magRestPos.copy(magNode.position);
            pistolVm.magRestRot.copy(magNode.rotation);
          }
        }
      }
    }

    // Upgrade TPS soldier-mounted sniper/pistol weapons if player Soldier rig is mounted
    if (this.ctx.tpsRig.soldierWeaponMount) {
      const activeId = this.combatSystem.getActiveWeaponSlot(this.ctx).id;
      const upgradeTpsWeapon = (wId: 'sniper' | 'pistol', propId: 'bolt_action_rifle_7_62' | 'service_pistol', scale: number) => {
        if (this.ctx.assets.instantiateWeaponModel(wId)) return;
        const prop = this.ctx.assets.instantiateProp(propId, scale);
        if (!prop) return;
        const existing = this.ctx.tpsSoldierWeaponModels.get(wId);
        if (existing && !existing.userData?.polyHavenWeapon) {
          existing.removeFromParent();
          existing.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (m.geometry) m.geometry.dispose();
          });
          prop.userData.polyHavenWeapon = wId;
          if (wId === 'pistol') {
            prop.position.set(0, 0.04, -0.14);
          }
          prop.visible = wId === activeId;
          this.ctx.tpsSoldierWeaponModels.set(wId, prop);
          this.ctx.tpsSoldierWeaponRigs.delete(wId);
          this.ctx.tpsRig.soldierWeaponMount?.add(prop);
        }
      };
      upgradeTpsWeapon('sniper', 'bolt_action_rifle_7_62', 1.0);
      upgradeTpsWeapon('pistol', 'service_pistol', 1.1);
    }
  }

  private preloadPbrSceneAssets(): void {
    document.body.dataset.assets = 'loading';
    this.ctx.assets.configureDecoders(this.pipeline.renderer);
    this.ctx.callbacks.onLoadProgress?.({
      loaded: 0,
      total: 1,
      progress: 0.05,
      stageLabel:
        this.ctx.mapId === 'karachi_old_city'
          ? 'Initializing Saddar Architecture & Street Geometry'
          : 'Initializing Dusk Scene & Material Shaders',
      ready: false,
    });

    this.ctx.assets
      .preloadCritical((progress) => {
        if (!this.ctx.disposed && !progress.ready) {
          this.ctx.callbacks.onLoadProgress?.(progress);
        }
      })
      .then(async () => {
        if (this.ctx.disposed) return;

        // 1. Upgrade FPS weapon viewmodels from optional /models/weapons/*.glb if present
        for (const wId of WEAPON_ORDER) {
          const vm = this.ctx.fpWeaponModels.get(wId);
          const customGlb = this.ctx.assets.instantiateWeaponModel(wId);
          if (vm && customGlb) {
            vm.group.userData.hasCustomGlb = true;
            vm.group.children.forEach((c) => (c.visible = false));
            customGlb.group.traverse((o) => {
              if ((o as THREE.Mesh).isMesh) o.castShadow = false;
            });
            vm.group.add(customGlb.group);
            vm.muzzleLocalPos.copy(customGlb.muzzleLocalPos);
            if (customGlb.magMesh) {
              vm.magMesh = customGlb.magMesh;
              vm.magRestPos.copy(customGlb.magMesh.position);
              vm.magRestRot.copy(customGlb.magMesh.rotation);
            } else {
              const magStub = new THREE.Group();
              customGlb.group.add(magStub);
              vm.magMesh = magStub;
              vm.magRestPos.set(0, 0, 0);
              vm.magRestRot.set(0, 0, 0);
            }
            if (customGlb.slideOrBoltMesh) {
              vm.slideOrBoltMesh = customGlb.slideOrBoltMesh;
              vm.slideOrBoltRestPos.copy(customGlb.slideOrBoltMesh.position);
              vm.slideOrBoltRestRot.copy(customGlb.slideOrBoltMesh.rotation);
            }
            if (customGlb.pumpMesh) {
              vm.pumpMesh = customGlb.pumpMesh;
              vm.pumpRestPos.copy(customGlb.pumpMesh.position);
            }
            if (customGlb.chargingHandleMesh) {
              vm.chargingHandleMesh = customGlb.chargingHandleMesh;
              vm.chargingHandleRestPos.copy(customGlb.chargingHandleMesh.position);
            }
          }
        }

        // 2. Upgrade Player TPS Character to rigged Soldier.glb + mounted weapons
        const playerSoldier = this.ctx.assets.instantiateSoldier('player');
        if (playerSoldier) {
          const holder = new THREE.Group();
          const activeId = this.combatSystem.getActiveWeaponSlot(this.ctx).id;
          for (const wId of WEAPON_ORDER) {
            const customTps = this.ctx.assets.instantiateWeaponModel(wId);
            if (customTps) {
              customTps.group.visible = wId === activeId;
              this.ctx.tpsSoldierWeaponModels.set(wId, customTps.group);
              holder.add(customTps.group);
            } else {
              const rig = createWeaponModel(wId, this.ctx.mats, true);
              applyWeaponModsToRig(wId, rig, this.ctx.settings.weaponMods?.[wId]);
              rig.group.visible = wId === activeId;
              this.ctx.tpsSoldierWeaponModels.set(wId, rig.group);
              this.ctx.tpsSoldierWeaponRigs.set(wId, rig);
              holder.add(rig.group);
            }
          }
          attachSoldierToRig(
            this.ctx.tpsRig,
            playerSoldier,
            holder,
            new THREE.Vector3(0, 0.04, -0.62),
            this.ctx.mats,
          );
        }

        // 3. Spawn mission hostiles with Soldier.glb rigs ready, render crisp title frame, & signal ready
        if (this.ctx.ai.enemies.length === 0) {
          this.missionController.spawnMissionEnemies(this.ctx);
        }
        this.ctx.ai.attachAssetLibrary(this.ctx.assets);
        this.assetTier = 'critical';
        this.pipeline.syncShadowMaterials(this.pipeline.scene);
        this.cameraRig.updateCameraAndRigs(this.ctx, this.pipeline, 0.016);
        this.pipeline.updateAtmosphere(
          this.pipeline.camera.position.x,
          this.pipeline.camera.position.y,
          this.pipeline.camera.position.z,
          0,
          0.016,
        );
        if (this.ctx.mapId === 'karachi_old_city') {
          await Promise.race([
            Promise.all([
              this.ctx.level.whenReady ?? Promise.resolve(),
              this.pipeline.waitForKarachiEnvReady(),
            ]),
            new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
          ]);
          if (this.ctx.disposed) return;
        }
        if (this.ctx.phase === 'title') {
          this.pipeline.renderFrame();
        }
        document.body.dataset.assets = 'ready';
        this.ctx.callbacks.onLoadProgress?.({
          loaded: 1,
          total: 1,
          progress: 1,
          stageLabel:
            this.ctx.mapId === 'karachi_old_city'
              ? 'All Saddar Sector Systems Online'
              : 'All Sector 09 Systems Online',
          ready: true,
        });

        // 4. Stream deferred Tier A & Tier B GLTF props asynchronously without blocking Deploy
        void this.ctx.assets.preloadDeferredProps((_loadedIds, tier) => {
          if (this.ctx.disposed) return;
          this.assetTier = tier;
          this.ctx.level.upgradePropsWithPbrAssets(this.ctx.assets);
          if (tier === 'streaming') {
            this.upgradePolyHavenWeaponViewmodels();
            this.combatSystem.syncActiveWeaponModels(this.ctx);
          }
          this.pipeline.syncShadowMaterials(this.pipeline.scene);
        });
      });
  }

  private buildLevelForMap(mapId: MapId): LevelData {
    if (mapId === 'karachi_old_city') {
      return buildKarachiLevel(
        this.pipeline.scene,
        this.pipeline.renderer,
        this.ctx.mats,
        this.pipeline.isSoftwareGl,
        this.ctx.settings.quality,
      );
    }
    if (mapId === 'movement_lab') {
      return buildMovementLabLevel(this.pipeline.scene, this.ctx.mats);
    }
    return buildSector09Level(this.pipeline.scene, this.ctx.mats);
  }

  public switchMap(mapId: MapId): void {
    if (this.ctx.disposed || this.ctx.mapId === mapId) return;
    this.ctx.settings.selectedMapId = mapId;
    this.ctx.mapId = mapId;

    this.ctx.ai.disposeAll();
    this.ctx.vfx.clearTransientEffects();
    this.ctx.level.dispose();

    const mapCfg = MAP_REGISTRY[mapId];
    const terrainFn = (x: number, z: number) => computeMapTerrainHeight(mapId, x, z);
    const nextLevel = this.buildLevelForMap(mapId);
    this.ctx.level = nextLevel;
    this.ctx.vfx.setWorldColliders(nextLevel.colliders);
    this.ctx.vfx.setTerrainHeightFn(terrainFn);
    this.ctx.ai.setTerrainHeightFn(terrainFn);
    this.ctx.ai.setNavGrid(
      new NavGrid(nextLevel.colliders, mapCfg.playableHalfExtent, mapCfg.navCellSize),
      nextLevel.colliders,
    );
    this.ctx.audio.setActiveMapId(mapId);
    this.ctx.radarObstaclesDirty = true;

    this.pipeline.applyMapAtmosphere(mapId);
    this.pipeline.syncShadowMaterials(this.pipeline.scene);
    if (this.assetTier !== 'critical') {
      nextLevel.upgradePropsWithPbrAssets(this.ctx.assets);
      this.pipeline.syncShadowMaterials(this.pipeline.scene);
    }

    this.ctx.currPlayerPos.set(mapCfg.spawnPos.x, mapCfg.spawnPos.y, mapCfg.spawnPos.z);
    this.ctx.prevPlayerPos.copy(this.ctx.currPlayerPos);
    this.ctx.playerPos.copy(this.ctx.currPlayerPos);
    this.ctx.playerVel.set(0, 0, 0);
    this.ctx.playerYaw = mapCfg.spawnPos.yaw;
    this.ctx.physicsAccumulatorSec = 0;
    this.ctx.lastActualHorizSpeed = 0;
    this.ctx.coyoteTimer = MOVEMENT_CONFIG.coyoteTimeSec;
    this.ctx.slideTimer = 0;
    this.ctx.slideCooldownTimer = 0;
    this.ctx.jumpKeyHeld = false;
    this.ctx.lastLandingImpactSpeed = 0;
    this.ctx.tpsCamDist = 2.42;
    this.ctx.movementDebug.mapId = mapId;
    this.ctx.tpsRig.root.position.copy(this.ctx.currPlayerPos);
    resetCharacterLocomotionFsm(this.ctx.tpsRig, true);

    if (mapId === 'karachi_old_city') {
      document.body.dataset.assets = 'loading';
      void Promise.race([
        Promise.all([
          nextLevel.whenReady ?? Promise.resolve(),
          this.pipeline.waitForKarachiEnvReady(),
        ]),
        new Promise<void>((resolve) => window.setTimeout(resolve, 3500)),
      ]).then(() => {
        if (this.ctx.disposed || this.ctx.mapId !== 'karachi_old_city') return;
        this.pipeline.applyMapAtmosphere('karachi_old_city');
        this.pipeline.renderFrame();
        document.body.dataset.assets = 'ready';
      });
    }

    if (this.ctx.phase === 'title') {
      this.missionController.spawnMissionEnemies(this.ctx);
      this.ctx.ai.attachAssetLibrary(this.ctx.assets);
      this.pipeline.syncShadowMaterials(this.pipeline.scene);
      this.cameraRig.updateCameraAndRigs(this.ctx, this.pipeline, 0.016);
      this.pipeline.updateAtmosphere(
        this.pipeline.camera.position.x,
        this.pipeline.camera.position.y,
        this.pipeline.camera.position.z,
        0,
        0.016,
      );
      this.pipeline.renderFrame();
    }
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public getGeoOverlaySnapshot() {
    return {
      mapId: this.ctx.mapId,
      colliders: this.ctx.level.colliders,
      playerPos: { x: this.ctx.playerPos.x, z: this.ctx.playerPos.z },
      playerYaw: this.ctx.playerYaw,
      trafficWaypoints: this.ctx.level.trafficWaypoints ?? [],
    };
  }

  public startNewMission(
    perspective?: 'fps' | 'tps',
    fromUserGesture = true,
    options?: { mode?: GameMode; dailySeedEnabled?: boolean; mapId?: MapId },
  ): void {
    const requestedMap = options?.mapId ?? this.ctx.settings.selectedMapId;
    if (requestedMap && requestedMap !== this.ctx.mapId) {
      this.switchMap(requestedMap);
    }
    this.missionController.startNewMission(
      this.ctx,
      this.pipeline,
      this.hudBridge,
      () => this.combatSystem.syncActiveWeaponModels(this.ctx),
      perspective,
      fromUserGesture,
      options,
    );
  }

  public setPhase(next: GamePhase, fromUserGesture = true): void {
    if (next !== 'playing') {
      this.combatSystem.cancelGrenadeCook(this.ctx);
    }
    this.missionController.setPhase(this.ctx, this.pipeline, this.hudBridge, next, fromUserGesture);
  }

  public purchaseQuartermasterItem(itemId: QuartermasterItemId): boolean {
    return this.missionController.purchaseQuartermasterItem(this.ctx, this.hudBridge, itemId);
  }

  public closeQuartermaster(): void {
    this.missionController.closeQuartermaster(this.ctx, this.pipeline, this.hudBridge, true);
  }

  public skipHoldoutIntermission(): void {
    this.missionController.skipHoldoutIntermission(this.ctx, this.pipeline, this.hudBridge);
  }

  private syncWeaponModVisuals(): void {
    const mods = this.ctx.settings.weaponMods;
    for (const wId of WEAPON_ORDER) {
      const sel = mods?.[wId];
      const fpRig = this.ctx.fpWeaponModels.get(wId);
      if (fpRig && !fpRig.group.userData?.hasCustomGlb) {
        applyWeaponModsToRig(wId, fpRig, sel);
      }
      const tpsRig = this.ctx.tpsWeaponRigs.get(wId);
      if (tpsRig) {
        applyWeaponModsToRig(wId, tpsRig, sel);
      }
      const soldierRig = this.ctx.tpsSoldierWeaponRigs.get(wId);
      if (soldierRig) {
        applyWeaponModsToRig(wId, soldierRig, sel);
      }
    }
  }

  public updateSettings(partial: Partial<GameSettings>): void {
    const mergedBusVolumes =
      partial.audioBusVolumes !== undefined
        ? { ...this.ctx.settings.audioBusVolumes, ...partial.audioBusVolumes }
        : this.ctx.settings.audioBusVolumes;
    this.ctx.settings = {
      ...this.ctx.settings,
      ...partial,
      audioBusVolumes: mergedBusVolumes,
    };
    if (partial.selectedMapId !== undefined && partial.selectedMapId !== this.ctx.mapId) {
      this.switchMap(partial.selectedMapId);
    }
    if (partial.gameMode !== undefined) {
      this.ctx.mode = partial.gameMode;
    }
    if (partial.subtitlesEnabled === false) {
      this.ctx.subtitleCues = [];
    }
    if (partial.crouchMode === 'hold') {
      this.ctx.crouchToggleActive = false;
    }
    if (partial.weaponMods !== undefined) {
      this.syncWeaponModVisuals();
      if (this.ctx.phase === 'title') {
        this.ctx.weapons = createInitialLoadout(this.ctx.settings.weaponMods);
      } else {
        const magScale = getEffectiveMagScale(this.ctx.upgrades);
        for (const slot of this.ctx.weapons) {
          const spec = resolveModifiedWeaponSpec(slot.id, this.ctx.settings.weaponMods);
          const cap = Math.round(spec.magSize * magScale);
          const resCap = Math.round(spec.reserveMax * magScale);
          slot.mag = Math.min(cap + 1, slot.mag);
          slot.reserve = Math.min(resCap, slot.reserve);
        }
      }
    }
    this.ctx.audio.setBusVolumes(
      this.ctx.settings.volume,
      this.ctx.settings.sfxVolume,
      this.ctx.settings.musicVolume,
      this.ctx.settings.audioBusVolumes,
    );
    this.ctx.audio.setAudioPreferences({
      suppressionTinnitusEnabled: Boolean(this.ctx.settings.suppressionTinnitusEnabled),
      flashbangRingEnabled: Boolean(this.ctx.settings.flashbangRingEnabled),
    });
    if (partial.muted !== undefined) {
      this.ctx.audio.setMuted(partial.muted);
    }
    if (partial.fov !== undefined) {
      this.pipeline.setFov(partial.fov);
    }
    if (partial.quality !== undefined) {
      this.pipeline.applyQualitySettings(partial.quality);
    }
    this.hudBridge.pushHudSnapshot(this.ctx);
  }

  public getSettings(): GameSettings {
    return {
      ...this.ctx.settings,
      audioBusVolumes: this.ctx.settings.audioBusVolumes
        ? { ...this.ctx.settings.audioBusVolumes }
        : undefined,
      keybinds: this.ctx.settings.keybinds ? { ...this.ctx.settings.keybinds } : undefined,
      weaponMods: this.ctx.settings.weaponMods
        ? {
            ar: { ...this.ctx.settings.weaponMods.ar },
            smg: { ...this.ctx.settings.weaponMods.smg },
            shotgun: { ...this.ctx.settings.weaponMods.shotgun },
            sniper: { ...this.ctx.settings.weaponMods.sniper },
            pistol: { ...this.ctx.settings.weaponMods.pistol },
          }
        : undefined,
    };
  }

  public setKeyRebinding(active: boolean): void {
    this.inputController.setKeyRebinding(active);
  }

  public isGamepadConnected(): boolean {
    return this.ctx.gamepadConnected;
  }

  public toggleMute(): boolean {
    const next = !this.ctx.audio.isMuted();
    this.ctx.audio.setMuted(next);
    this.ctx.settings.muted = next;
    return next;
  }

  public getAudioDiagnostics(): AudioDiagnosticSnapshot {
    return this.ctx.audio.getDiagnosticSnapshot();
  }

  public setAudioBusSolo(busId: AudioBusId | null): void {
    this.ctx.audio.setBusSolo(busId);
  }

  public setAudioBusMuted(busId: AudioBusId, muted: boolean): void {
    this.ctx.audio.setBusMuted(busId, muted);
  }

  public clearAudioBusIsolation(): void {
    this.ctx.audio.clearBusIsolation();
  }

  public requestPointerLockSafe(): void {
    this.pipeline.requestPointerLockSafe(this.ctx.touchActive);
  }

  public setTouchActive(active: boolean): void {
    this.inputController.setTouchActive(active);
  }

  public setVirtualMove(nx: number, ny: number, sprint: boolean): void {
    this.inputController.setVirtualMove(nx, ny, sprint);
  }

  public addLookDelta(dx: number, dy: number): void {
    this.inputController.addLookDelta(dx, dy);
  }

  public setTouchFire(held: boolean): void {
    this.inputController.setTouchFire(held);
  }

  public toggleTouchAds(): void {
    this.inputController.toggleTouchAds();
  }

  public toggleTouchCrouch(): void {
    this.inputController.toggleTouchCrouch();
  }

  public toggleTouchProne(): void {
    this.inputController.toggleTouchProne();
  }

  public toggleTouchHoldBreath(): void {
    this.inputController.toggleTouchHoldBreath();
  }

  public triggerTouchJump(): void {
    this.inputController.triggerTouchJump();
  }

  public triggerReload(): void {
    this.ctx.audio.unlock();
    this.combatSystem.startReload(this.ctx, this.hudBridge);
  }

  public triggerInteract(): void {
    this.ctx.audio.unlock();
    this.missionController.tryInteract(this.ctx, this.pipeline, this.hudBridge);
  }

  public cycleActiveFireMode(): void {
    this.combatSystem.cycleActiveFireMode(this.ctx, this.hudBridge);
  }

  public setTouchLean(dir: -1 | 0 | 1): void {
    this.inputController.setTouchLean(dir);
  }

  public triggerThrowGrenade(): void {
    if (this.ctx.phase !== 'playing') return;
    this.ctx.audio.unlock();
    this.combatSystem.throwGrenade(this.ctx, this.hudBridge);
  }

  public cycleGrenadeType(): void {
    this.combatSystem.cycleGrenadeType(this.ctx, this.hudBridge);
  }

  public triggerMeleeStrike(): void {
    this.combatSystem.triggerMeleeStrike(
      this.ctx,
      this.pipeline,
      this.hudBridge,
      this.missionController,
    );
  }

  public toggleMovementDebug(): boolean {
    this.ctx.movementDebugEnabled = !this.ctx.movementDebugEnabled;
    this.ctx.movementDebug.enabled = this.ctx.movementDebugEnabled;
    this.ctx.callbacks.onToggleMovementDebug?.();
    if (this.ctx.movementDebugEnabled) {
      this.ctx.callbacks.onMovementDebugUpdate?.(this.cloneMovementDebugSnapshot());
    }
    return this.ctx.movementDebugEnabled;
  }

  public getMovementDebugSnapshot(): MovementDebugSnapshot {
    return this.cloneMovementDebugSnapshot();
  }

  public teleportDev(x: number, y: number, z: number, yaw?: number): void {
    if (this.ctx.disposed) return;
    this.ctx.currPlayerPos.set(x, y, z);
    this.ctx.prevPlayerPos.copy(this.ctx.currPlayerPos);
    this.ctx.playerPos.copy(this.ctx.currPlayerPos);
    this.ctx.playerVel.set(0, 0, 0);
    this.ctx.isGrounded = true;
    this.ctx.wasGrounded = true;
    this.ctx.coyoteTimer = MOVEMENT_CONFIG.coyoteTimeSec;
    this.ctx.vaultState = null;
    this.ctx.slideTimer = 0;
    this.ctx.slideCooldownTimer = 0;
    this.ctx.physicsAccumulatorSec = 0;
    this.ctx.lastAccumulatorBacklogMs = 0;
    this.ctx.lastActualHorizSpeed = 0;
    this.ctx.lastLandingImpactSpeed = 0;
    this.ctx.tpsCamDist = 2.42;
    this.ctx.stepCamOffset = 0;
    this.ctx.snapCameraImmediate = true;
    resetCharacterLocomotionFsm(this.ctx.tpsRig, true);
    if (yaw !== undefined) {
      this.ctx.playerYaw = yaw;
    }
    this.ctx.movementDebug.posX = x;
    this.ctx.movementDebug.posY = y;
    this.ctx.movementDebug.posZ = z;
    this.ctx.movementDebug.velX = 0;
    this.ctx.movementDebug.velY = 0;
    this.ctx.movementDebug.velZ = 0;
    this.ctx.movementDebug.actualHorizSpeed = 0;
    this.ctx.movementDebug.grounded = true;
    if (this.ctx.movementDebugEnabled) {
      this.ctx.callbacks.onMovementDebugUpdate?.(this.cloneMovementDebugSnapshot());
    }
  }

  private cloneMovementDebugSnapshot(): MovementDebugSnapshot {
    const src = this.ctx.movementDebug;
    return {
      ...src,
      contacts: src.contacts.slice(0, src.contactCount).map((c) => ({ ...c })),
    };
  }

  private loop = (): void => {
    if (this.ctx.disposed) return;

    const now = performance.now();
    const rawDt = Math.max(0.0001, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const rawFrameGapMs = rawDt * 1000;
    const pageVisible = typeof document === 'undefined' || document.visibilityState === 'visible';
    this.ctx.pageVisible = pageVisible;
    this.ctx.lastRawFrameGapMs = rawFrameGapMs;

    if (!pageVisible) {
      this.ctx.physicsAccumulatorSec = 0;
      this.ctx.lastAccumulatorBacklogMs = 0;
      this.ctx.movementDebug.pageVisible = false;
      this.ctx.movementDebug.rawFrameGapMs = rawFrameGapMs;
      this.ctx.movementDebug.substeps = 0;
      this.ctx.movementDebug.accumulatorBacklogMs = 0;
      this.frameId = requestAnimationFrame(this.loop);
      return;
    }

    const clampedFrameDt = Math.min(MOVEMENT_CONFIG.maxFrameDtSec, rawDt);

    const cpuLoopStartMs = performance.now();
    resetFrameAnimCpuTimings();
    this.inputController.pollGamepad(clampedFrameDt);

    const fixedDt = MOVEMENT_CONFIG.fixedTimestepSec;
    let substeps = 0;
    let physCpuMs = 0;

    if (this.ctx.phase === 'playing') {
      if (!this.ctx.shopOpen) {
        this.ctx.physicsAccumulatorSec += clampedFrameDt;
        let accumAnimDt = 0;
        const physStart = performance.now();
        while (
          this.ctx.physicsAccumulatorSec >= fixedDt &&
          substeps < MOVEMENT_CONFIG.maxSubstepsPerFrame &&
          this.ctx.phase === 'playing'
        ) {
          this.ctx.physicsAccumulatorSec -= fixedDt;
          substeps++;
          const isFinalSubstep =
            this.ctx.physicsAccumulatorSec < fixedDt || substeps >= MOVEMENT_CONFIG.maxSubstepsPerFrame;

          this.ctx.prevPlayerPos.copy(this.ctx.currPlayerPos);
          this.ctx.playerPos.copy(this.ctx.currPlayerPos);

          stepSlowMotion(
            this.ctx.slowMoTimer,
            this.ctx.slowMoScale,
            this.ctx.timeScale,
            fixedDt,
            _slowMoOut,
          );
          this.ctx.slowMoTimer = _slowMoOut.timer;
          this.ctx.slowMoScale = _slowMoOut.scale;
          this.ctx.timeScale = _slowMoOut.currentTimeScale;

          const simDt = fixedDt * this.ctx.timeScale;
          if (this.ctx.simHitstop > 0) {
            this.ctx.simHitstop -= fixedDt;
          } else {
            this.ctx.elapsedSec += simDt;
            accumAnimDt += simDt;
            this.actorPosScratch.length = 0;
            this.actorPosScratch.push({ x: this.ctx.currPlayerPos.x, z: this.ctx.currPlayerPos.z });
            for (let i = 0; i < this.ctx.ai.enemies.length; i++) {
              const e = this.ctx.ai.enemies[i];
              if (e.state !== 'dead' && e.hp > 0) this.actorPosScratch.push({ x: e.x, z: e.z });
            }

            this.playerController.updatePlayer(
              this.ctx,
              this.pipeline,
              this.hudBridge,
              this.missionController,
              this.combatSystem,
              simDt,
            );
            this.combatSystem.updateProjectiles(
              this.ctx,
              this.pipeline,
              this.hudBridge,
              this.missionController,
              simDt,
            );
            this.combatSystem.updateGrenadesAndSmoke(
              this.ctx,
              this.pipeline,
              this.hudBridge,
              this.missionController,
              simDt,
            );
            this.combatSystem.handleEnemyShots(
              this.ctx,
              this.hudBridge,
              simDt,
              isFinalSubstep,
              accumAnimDt,
            );
            this.ctx.level.updateDynamicProps(simDt, this.actorPosScratch);
            this.ctx.vfx.update(simDt, this.pipeline.camera.quaternion);
          }
        }
        if (
          substeps >= MOVEMENT_CONFIG.maxSubstepsPerFrame &&
          this.ctx.physicsAccumulatorSec > fixedDt
        ) {
          this.ctx.physicsAccumulatorSec = fixedDt;
        }
        physCpuMs = performance.now() - physStart;
      } else {
        this.ctx.physicsAccumulatorSec = 0;
        this.ctx.prevPlayerPos.copy(this.ctx.currPlayerPos);
      }

      const alpha = this.ctx.shopOpen
        ? 1
        : Math.max(0, Math.min(1, this.ctx.physicsAccumulatorSec / fixedDt));
      this.ctx.lastPhysicsSubsteps = substeps;
      this.ctx.lastInterpolationAlpha = alpha;
      this.ctx.lastAccumulatorBacklogMs = this.ctx.physicsAccumulatorSec * 1000;
      if (substeps > 0) {
        this.ctx.lastPhysicsStepMs = physCpuMs / substeps;
      }

      this.ctx.playerPos.lerpVectors(this.ctx.prevPlayerPos, this.ctx.currPlayerPos, alpha);
      this.ctx.lastTpsCamCollisionMs = 0;
      this.cameraRig.updateCameraAndRigs(this.ctx, this.pipeline, clampedFrameDt);
      const animTimings = getFrameAnimCpuTimings();
      this.ctx.lastAnimMixerMs = animTimings.mixerMs;
      this.ctx.lastAnimIkMs = animTimings.ikMs;
      this.ctx.lastAnimTotalMs = animTimings.totalMs;

      const dbg = this.ctx.movementDebug;
      dbg.enabled = this.ctx.movementDebugEnabled;
      dbg.mapId = this.ctx.mapId;
      dbg.physicsStepMs = this.ctx.lastPhysicsStepMs;
      dbg.rawFrameGapMs = this.ctx.lastRawFrameGapMs;
      dbg.accumulatorBacklogMs = this.ctx.lastAccumulatorBacklogMs;
      dbg.pageVisible = pageVisible;
      dbg.substeps = substeps;
      dbg.interpolationAlpha = alpha;

      this.movementDebugVisuals.update(this.ctx.movementDebugEnabled, dbg);
      this.ctx.callbacks.onFastHudUpdate?.(this.hudBridge.computeFastHudTelemetry(this.ctx));
      this.hudSyncTimer += clampedFrameDt;
      if (this.hudSyncTimer >= 0.08) {
        this.hudSyncTimer = 0;
        this.hudBridge.pushHudSnapshot(this.ctx);
      }
    } else if (this.ctx.phase === 'title') {
      this.actorPosScratch.length = 0;
      this.actorPosScratch.push({ x: this.ctx.currPlayerPos.x, z: this.ctx.currPlayerPos.z });
      for (let i = 0; i < this.ctx.ai.enemies.length; i++) {
        const e = this.ctx.ai.enemies[i];
        if (e.state !== 'dead' && e.hp > 0) this.actorPosScratch.push({ x: e.x, z: e.z });
      }
      this.ctx.physicsAccumulatorSec = 0;
      this.ctx.lastAccumulatorBacklogMs = 0;
      this.ctx.prevPlayerPos.copy(this.ctx.currPlayerPos);
      this.ctx.playerPos.copy(this.ctx.currPlayerPos);
      this.ctx.level.updateDynamicProps(clampedFrameDt, this.actorPosScratch);
      this.cameraRig.updateCameraAndRigs(this.ctx, this.pipeline, clampedFrameDt);
      this.movementDebugVisuals.update(false, this.ctx.movementDebug);
    } else {
      this.ctx.physicsAccumulatorSec = 0;
      this.ctx.lastAccumulatorBacklogMs = 0;
      this.movementDebugVisuals.update(this.ctx.movementDebugEnabled, this.ctx.movementDebug);
    }

    const leadDoor = this.ctx.level.doors[0];
    const openDoorRatio = leadDoor
      ? Math.min(
          1,
          Math.abs(leadDoor.currentAngle) / Math.max(0.1, Math.abs(leadDoor.openAngle)),
        )
      : 0;
    if (this.ctx.phase !== 'playing' || !this.ctx.extractionFinale.active || this.ctx.shopOpen) {
      this.ctx.audio.updateChopperAudio(false, 999);
    }

    this.pipeline.camera.getWorldPosition(this.audioCamPos);
    this.pipeline.camera.getWorldDirection(this.audioCamDir);
    this.audioCamUp.set(0, 1, 0).applyQuaternion(this.pipeline.camera.quaternion).normalize();
    this.pipeline.updateAtmosphere(
      this.audioCamPos.x,
      this.audioCamPos.y,
      this.audioCamPos.z,
      openDoorRatio,
      clampedFrameDt,
    );
    this.ctx.audio.updateListener(
      this.audioCamPos.x,
      this.audioCamPos.y,
      this.audioCamPos.z,
      this.audioCamDir.x,
      this.audioCamDir.y,
      this.audioCamDir.z,
      this.audioCamUp.x,
      this.audioCamUp.y,
      this.audioCamUp.z,
      openDoorRatio,
    );
    let engaged = 0;
    for (let i = 0; i < this.ctx.ai.enemies.length; i++) {
      const st = this.ctx.ai.enemies[i].state;
      if (st === 'engage' || st === 'flank' || st === 'alert' || st === 'seek_cover') {
        engaged++;
      }
    }
    const combatIntensity =
      this.ctx.phase === 'playing'
        ? Math.min(
            1,
            engaged * 0.25 +
              this.ctx.suppressionFlash * 0.65 +
              (this.ctx.recentEnemyShots.length > 0 ? 0.35 : 0),
          )
        : 0;
    this.ctx.audio.updateDynamicState(clampedFrameDt, {
      phase: this.ctx.phase,
      suppression: this.ctx.suppressionFlash,
      combatIntensity,
      health: this.ctx.health,
    });

    this.ctx.level.updateVisibleChunks?.(this.pipeline.camera);
    const renderStartMs = performance.now();
    this.pipeline.renderFrame();
    const activeRenderMs = performance.now() - renderStartMs;
    const cpuFrameMs = performance.now() - cpuLoopStartMs;

    const isActiveViewportFrame =
      pageVisible &&
      rawDt < 0.25 &&
      (this.ctx.phase === 'playing' || this.ctx.phase === 'title') &&
      !this.ctx.shopOpen;
    if (isActiveViewportFrame) {
      this.smoothedFrameMs =
        this.smoothedFrameMs +
        (Math.min(180, rawFrameGapMs) - this.smoothedFrameMs) * Math.min(1, clampedFrameDt * 6);
      this.smoothedCpuFrameMs =
        this.smoothedCpuFrameMs +
        (Math.min(180, cpuFrameMs) - this.smoothedCpuFrameMs) * Math.min(1, clampedFrameDt * 6);
      this.pipeline.updateDynamicResolution(rawFrameGapMs, clampedFrameDt);
    }

    this.ctx.lastActiveRenderMs = activeRenderMs;
    this.ctx.lastRollingFrameMs = this.smoothedFrameMs;
    this.ctx.lastFrameMs = this.smoothedFrameMs;
    this.ctx.movementDebug.activeRenderMs = activeRenderMs;
    this.ctx.movementDebug.rollingFrameMs = this.smoothedFrameMs;
    this.ctx.movementDebug.frameMs = this.smoothedFrameMs;

    if (this.ctx.phase === 'playing' && this.ctx.movementDebugEnabled) {
      this.movementDebugSyncTimer += clampedFrameDt;
      if (this.movementDebugSyncTimer >= 0.066) {
        this.movementDebugSyncTimer = 0;
        this.ctx.callbacks.onMovementDebugUpdate?.(this.cloneMovementDebugSnapshot());
      }
    }

    this.perfSyncTimer += clampedFrameDt;
    if (this.perfSyncTimer >= 0.25) {
      this.perfSyncTimer = 0;
      this.emitPerfUpdate();
    }

    if (this.pipeline.isSoftwareGl) {
      this.pipeline.afterSoftwareDraw(this.loop, (id) => {
        this.frameId = id;
      });
    } else {
      this.frameId = requestAnimationFrame(this.loop);
    }
  };

  private emitPerfUpdate(): void {
    const metrics = this.pipeline.getPerfMetrics();
    const chunkStats = this.ctx.level.getRenderChunkStats?.();
    this.ctx.callbacks.onPerfUpdate?.({
      fps: Math.round(1000 / Math.max(1, this.smoothedFrameMs)),
      frameMs: Number(this.smoothedFrameMs.toFixed(1)),
      cpuFrameMs: Number(this.smoothedCpuFrameMs.toFixed(1)),
      dprScale: metrics.dprScale,
      effectiveDpr: metrics.effectiveDpr,
      drawCalls: metrics.drawCalls,
      triangles: metrics.triangles,
      geometries: metrics.geometries,
      textures: metrics.textures,
      bvhAccelerated: hasStaticBvh(this.ctx.level.colliders),
      bvhTriangles: this.ctx.level.bvhTriangles,
      staticMergedBatches: this.ctx.level.staticMergedBatches,
      originalStaticMeshes: this.ctx.level.originalStaticMeshes,
      activeChunks: chunkStats?.activeChunks,
      totalChunks: chunkStats?.totalChunks,
      assetTier: this.assetTier,
      adaptiveTier: metrics.adaptiveTier,
    });
  }

  public dispose(): void {
    this.ctx.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    this.inputController.dispose();
    this.movementDebugVisuals.dispose();

    this.ctx.level.dispose();
    this.ctx.ai.disposeAll();
    for (const g of this.ctx.activeGrenades) {
      g.mesh.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
      this.ctx.scene.remove(g.mesh);
    }
    this.ctx.activeGrenades = [];

    const disposeSubtreeGeometries = (root: THREE.Object3D) => {
      root.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
      });
    };
    disposeSubtreeGeometries(this.ctx.fpRoot);
    this.ctx.fpRoot.removeFromParent();
    disposeSubtreeGeometries(this.ctx.tpsRig.root);
    this.ctx.tpsRig.soldier?.mixer.stopAllAction();
    if (this.ctx.tpsRig.soldier) {
      for (const m of this.ctx.tpsRig.soldier.flashMaterials) {
        m.dispose();
      }
    }
    this.ctx.scene.remove(this.ctx.tpsRig.root);
    this.ctx.audio.updateChopperAudio(false, 999);
    if (this.ctx.grenadeArcLine) {
      this.ctx.grenadeArcLine.geometry.dispose();
      (this.ctx.grenadeArcLine.material as THREE.Material).dispose();
      this.ctx.scene.remove(this.ctx.grenadeArcLine);
      this.ctx.grenadeArcLine = null;
    }
    this.ctx.fpWeaponModels.clear();
    this.ctx.tpsWeaponModels.clear();
    this.ctx.tpsWeaponRigs.clear();
    this.ctx.tpsSoldierWeaponModels.clear();
    this.ctx.tpsSoldierWeaponRigs.clear();

    this.ctx.vfx.dispose();
    this.ctx.mats.dispose();
    this.ctx.assets.dispose();
    this.ctx.audio.dispose();
    this.pipeline.dispose();
  }
}
