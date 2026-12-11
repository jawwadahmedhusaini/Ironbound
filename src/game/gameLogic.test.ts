import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WEAPON_SPECS,
  computeDamageWithFalloffAndArmor,
  computeEffectiveSpread,
  computeOpticalAdsSensitivityScale,
  computeRecoilResetStep,
  computeRecoilStep,
  createInitialLoadout,
  cycleFireMode,
  resolveModifiedWeaponSpec,
} from './weapons';
import {
  canPenetrateMaterial,
  computeBlastFalloffDamage,
  computeCompassBearingDeg,
  computeEnemyHitCapsules,
  computeEnemyHitSpheres,
  computeEnemyWeaponDamage,
  computeMovementResponseRate,
  computeOperatorRank,
  computeRelativeBearingDeg,
  computeRicochetVector,
  computeRotatedObbBounds,
  computeSlideSpeed,
  computeTargetIntelSummary,
  countOccludingWalls,
  distancePointToSegment,
  evaluateMeleeCone,
  findBestCoverPoint,
  findVaultTarget,
  getDifficultyModifiers,
  getQualityPresetConfig,
  hasLineOfSight,
  hasStanceClearance,
  raycastBoxes,
  raycastCapsule,
  raycastSphere,
  rayIntersectsSmoke,
  resolveBloodSplatterProjection,
  resolveCapsuleXZ,
  resolveDirectionalVaultTarget,
  resolveGroundSupportY,
  resolveSafePlayerStance,
  stepBallisticSegment,
  stepRigidDebrisChunk,
  stepStairSmoothingOffset,
  updateBestMissionRecord,
  type RigidDebrisChunk,
} from './physics';
import {
  RagdollNodeId,
  buildDefaultRagdollPose,
  createRagdollFromPose,
  stepRagdoll,
} from './ragdoll';
import {
  DUSK_LOOK_BIBLE,
  KARACHI_LOOK_BIBLE,
  computeInteriorAtmosphereState,
  computeSunDirection,
  resolveOptionalPublicAsset,
  softClampHdrChannel,
} from './duskAtmosphere';
import {
  AUDIO_BUS_ORDER,
  DEFAULT_AUDIO_BUS_VOLUMES,
  clampAudioBusVolumes,
  computeDistanceLowpassHz,
  computeDoorwayPortalState,
  computeDynamicMusicMix,
  computeEffectiveBusGains,
  computeSpeedOfSoundDelaySec,
  computeStaminaBreathingState,
  computeSuppressionMuffleState,
  computeWallOcclusionFactor,
  isPointInWarehouseBounds,
  sanitizeAudioGain,
  softClipAudioSample,
} from './audioMath';
import { AUDIO_MANIFEST } from './audio';
import { computeTerrainSurfaceAt } from './levelLayout';
import { NavGrid } from './navGrid';
import {
  computeDirectionalFlinch,
  decomposeLocomotion8Way,
  selectMixerUpdateSteps,
} from './animationMath';
import {
  WEAPON_CANONICAL_LENGTH_M,
  computeViewmodelSwayAndBob,
  computeWallPullback,
  evaluateInspectTimeline,
  evaluateReloadTimeline,
  stepAdsSpring,
} from './viewmodelMath';
import {
  computeBlastScorchScale,
  computeDecalFadeFactor,
  computeImpactSparkStretch,
  computeSmokeBillboardAlpha,
  computeWeaponVisualKick,
  evaluateTraumaShake,
  stepLocalizedVentEmission,
  stepSlowMotion,
  stepSpring1D,
} from './gameFeelMath';
import {
  DEFAULT_KEYBINDS,
  createDefaultSettings,
  formatKeyCodeLabel,
  isActionKeyHeld,
  matchesActionKeyCode,
  normalizeGamepadAxes,
  rebindActionKey,
  resolveSettingsFromStorage,
} from './inputConfig';
import {
  computeHoldoutScore,
  computeFlashbangIntensity,
  createInitialDirectorState,
  createSeededRng,
  evaluateShieldFrontalBlock,
  filterHoldoutLeaderboard,
  generateHoldoutWaveRoster,
  getDailySeedString,
  getEffectiveDamageMultiplier,
  getEffectiveMagScale,
  getEffectiveReloadScale,
  getEnemyCreditReward,
  getQuartermasterItemCost,
  mulberry32,
  sortHoldoutLeaderboard,
  stepAIDirector,
} from './holdoutDirector';
import {
  clampAccessibilityScalar,
  computeAccessibleBloodParticleCount,
  formatRelativeDirectionTag,
  pushSubtitleCue,
  resolveDamageFlashTint,
  resolveEnemyOutlineColorHex,
  resolveHitmarkerStyle,
  stepSubtitleQueue,
  type AudioSubtitleEntry,
} from './accessibility';
import * as THREE from 'three';
import {
  COMPOUND_AREA_SQM,
  COMPOUND_HALF_EXTENT,
  KARACHI_HALF_EXTENT,
  KARACHI_RADAR_HALF_EXTENT,
  MAP_REGISTRY,
  computeMapTerrainHeight,
  computePropDensityPer10Sqm,
  mapWorldToRadar,
  resolveArenaZone,
  resolveMapZone,
  summarizeCoverByZone,
} from './levelLayout';
import {
  ASSET_LICENSE_REGISTER,
  EMPRESS_WORLD_TRANSFORM,
  KARACHI_GAMEPLAY_OVERRIDES,
  KARACHI_OSM_ATTRIBUTION,
  KARACHI_SHOP_SIGNS,
  SADDAR_BUILDINGS,
  SADDAR_OSM_ORIGIN,
  SADDAR_PARKS,
  SADDAR_ROAD_WAYS,
  empressLocalToWorld,
  latLonToLocalXZ,
  localXZToLatLon,
} from './karachiOsmData';
import { computeOsmAlignmentReport } from './karachiGeoOverlay';
import { stepTrafficBrakeState } from './karachiVehicles';
import { NightHookRegistry } from './karachiMaterials';
import {
  hasStaticBvh,
  registerStaticBvh,
  unregisterStaticBvh,
} from './physics';
import { StaticWorldBVH, benchmarkRaycastVsBvh } from './bvhRaycast';
import {
  CRITICAL_BOOT_BUDGET_BYTES,
  computeAssetManifestStats,
  createAdaptivePostFxState,
  createChunkVisibilityUpdater,
  createDynamicDprState,
  getAdaptiveGtaoConfig,
  mergeStaticGroupByChunkAndMaterial,
  mergeStaticGroupByMaterial,
  stepAdaptivePostFxTier,
  stepDynamicDprScale,
} from './perfPipeline';
import type {
  ColliderBox,
  ColorBlindMode,
  CoverNode,
  EnemyArchetype,
  HoldoutLeaderboardEntry,
  SmokeVolume,
} from './types';

test('damage falloff and armor interaction scale realistically by zone and distance', () => {
  const ar = WEAPON_SPECS.ar;

  const closeHeadshot = computeDamageWithFalloffAndArmor({
    baseDamage: ar.damage,
    headshotMultiplier: ar.headshotMultiplier,
    limbMultiplier: ar.limbMultiplier,
    armorPenetration: ar.armorPenetration,
    zone: 'head',
    distance: 15,
    falloffStart: ar.falloffStart,
    maxRange: ar.maxRange,
    falloffMinFactor: ar.falloffMinFactor,
    targetArmor: 50,
  });
  assert.equal(closeHeadshot.healthDamage, Math.round(ar.damage * ar.headshotMultiplier));
  assert.equal(closeHeadshot.armorDamage, 0);

  const closeBodyArmored = computeDamageWithFalloffAndArmor({
    baseDamage: ar.damage,
    headshotMultiplier: ar.headshotMultiplier,
    limbMultiplier: ar.limbMultiplier,
    armorPenetration: ar.armorPenetration,
    zone: 'torso',
    distance: 15,
    falloffStart: ar.falloffStart,
    maxRange: ar.maxRange,
    falloffMinFactor: ar.falloffMinFactor,
    targetArmor: 50,
  });
  assert.ok(closeBodyArmored.armorDamage > 0, 'armor absorbs portion of torso damage');
  assert.ok(
    closeBodyArmored.healthDamage < ar.damage,
    'armored torso shot deals less direct HP damage than unarmored',
  );

  const farBodyUnarmored = computeDamageWithFalloffAndArmor({
    baseDamage: ar.damage,
    headshotMultiplier: ar.headshotMultiplier,
    limbMultiplier: ar.limbMultiplier,
    armorPenetration: ar.armorPenetration,
    zone: 'torso',
    distance: ar.maxRange,
    falloffStart: ar.falloffStart,
    maxRange: ar.maxRange,
    falloffMinFactor: ar.falloffMinFactor,
    targetArmor: 0,
  });
  assert.equal(farBodyUnarmored.healthDamage, Math.round(ar.damage * ar.falloffMinFactor));
});

test('ADS and crouch tighten weapon spread and recoil kick', () => {
  const sniper = WEAPON_SPECS.sniper;
  const hipMoveSpread = computeEffectiveSpread(sniper, {
    isAds: false,
    isCrouching: false,
    moveSpeedRatio: 1,
    recoilBloom: 0.01,
  });
  const adsCrouchSpread = computeEffectiveSpread(sniper, {
    isAds: true,
    isCrouching: true,
    moveSpeedRatio: 0,
    recoilBloom: 0,
  });
  assert.ok(adsCrouchSpread < hipMoveSpread * 0.05);

  const hipRecoil = computeRecoilStep(WEAPON_SPECS.ar, 2, false, false, 0.5);
  const adsCrouchRecoil = computeRecoilStep(WEAPON_SPECS.ar, 2, true, true, 0.5);
  assert.ok(adsCrouchRecoil.pitchKick < hipRecoil.pitchKick);
  assert.equal(cycleFireMode(WEAPON_SPECS.ar, 'auto'), 'semi');
  assert.equal(cycleFireMode(WEAPON_SPECS.ar, 'semi'), 'auto');
});

test('capsule collision pushes player cleanly out of solid walls and steps onto low platforms', () => {
  const wall: ColliderBox = {
    id: 'wall_1',
    minX: 2,
    minY: 0,
    minZ: -2,
    maxX: 4,
    maxY: 3,
    maxZ: 2,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };
  const step: ColliderBox = {
    id: 'step_1',
    minX: -3,
    minY: 0,
    minZ: -1,
    maxX: -1,
    maxY: 0.3,
    maxZ: 1,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
  };

  const pos = { x: 1.8, y: 0, z: 0 };
  resolveCapsuleXZ(pos, 0.4, 1.8, [wall, step]);
  assert.ok(pos.x <= 1.6001, `expected pos.x <= 1.6, got ${pos.x}`);

  const posStep = { x: -1.2, y: 0, z: 0 };
  const res = resolveCapsuleXZ(posStep, 0.4, 1.8, [wall, step]);
  assert.equal(res.steppedUpY, 0.3);

  const support = resolveGroundSupportY(-2, 0.3, 0, 0.4, [wall, step]);
  assert.equal(support.groundY, 0.3);
  assert.equal(support.material, 'metal');
});

test('raycastBoxes, raycastSphere, hasLineOfSight, and cover selection work accurately', () => {
  const coverWall: ColliderBox = {
    id: 'cover_wall',
    minX: -2,
    minY: 0,
    minZ: 4,
    maxX: 2,
    maxY: 2.2,
    maxZ: 5,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };

  const hit = raycastBoxes(0, 1.2, 0, 0, 0, 1, 50, [coverWall]);
  assert.ok(hit !== null);
  assert.ok(Math.abs(hit.distance - 4) < 1e-4);
  assert.equal(hit.normalZ, -1);

  assert.equal(hasLineOfSight(0, 1.2, 0, 0, 1.2, 8, [coverWall]), false);
  assert.equal(hasLineOfSight(0, 1.2, 0, 5, 1.2, 8, [coverWall]), true);

  const sphereHit = raycastSphere(0, 1.6, 0, 0, 0, 1, 0, 1.6, 10, 0.25, 30);
  assert.ok(sphereHit !== null && Math.abs(sphereHit - 9.75) < 1e-4);

  const nodes: CoverNode[] = [
    // Exposed side (normal points away from player at z=-10)
    { id: 'c_exposed', x: 0, y: 0, z: 3.2, normalX: 0, normalZ: 1, halfHeight: 1.1 },
    // Shielded side (normal points toward player at z=-10)
    { id: 'c_shielded', x: 0, y: 0, z: 5.8, normalX: 0, normalZ: -1, halfHeight: 1.1 },
  ];
  const chosen = findBestCoverPoint(1, 7, 0, -10, nodes, new Set());
  assert.equal(chosen?.id, 'c_shielded');
});

test('ballistic projectile drops under gravity over flight distance', () => {
  const pos = { x: 0, y: 1.6, z: 0 };
  const vel = { vx: 0, vy: 0, vz: -200 };
  for (let i = 0; i < 10; i++) {
    const step = stepBallisticSegment(pos, vel, 9.81, 0.05);
    assert.ok(step.segLen > 9.5 && step.segLen < 10.5);
    pos.x = step.nextX;
    pos.y = step.nextY;
    pos.z = step.nextZ;
    vel.vx = step.nextVx;
    vel.vy = step.nextVy;
    vel.vz = step.nextVz;
  }
  // Over t = 0.5s, bullet drops by 0.5 * g * t^2 ≈ 1.226m
  assert.ok(pos.y < 0.42 && pos.y > 0.32, `expected drop to ~0.37m, got ${pos.y}`);
  assert.ok(vel.vy < -4.8);
});

test('active smoke volumes occlude AI line of sight until expired', () => {
  const smoke: SmokeVolume = {
    id: 1,
    x: 0,
    y: 1.4,
    z: 6,
    radius: 3.5,
    remainingTime: 8.0,
  };
  assert.equal(rayIntersectsSmoke(0, 1.5, 0, 0, 1.5, 14, [smoke]), true);
  assert.equal(hasLineOfSight(0, 1.5, 0, 0, 1.5, 14, [], [smoke]), false);
  assert.equal(hasLineOfSight(8, 1.5, 0, 8, 1.5, 14, [], [smoke]), true);

  smoke.remainingTime = 0;
  assert.equal(hasLineOfSight(0, 1.5, 0, 0, 1.5, 14, [], [smoke]), true);
});

test('findVaultTarget detects over-vault barriers, mantles crates, and rejects high walls', () => {
  const sandbag: ColliderBox = {
    id: 'sb',
    minX: -1.7,
    minY: 0,
    minZ: -0.325,
    maxX: 1.7,
    maxY: 0.9,
    maxZ: 0.325,
    material: 'dirt',
    blocksMovement: true,
    blocksBullets: true,
  };
  const crate: ColliderBox = {
    id: 'cr',
    minX: 4,
    minY: 0,
    minZ: -0.65,
    maxX: 5.3,
    maxY: 1.25,
    maxZ: 0.65,
    material: 'wood',
    blocksMovement: true,
    blocksBullets: true,
  };
  const highWall: ColliderBox = {
    id: 'hw',
    minX: -10,
    minY: 0,
    minZ: -0.5,
    maxX: -7,
    maxY: 2.6,
    maxZ: 0.5,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };
  const colliders = [sandbag, crate, highWall];

  const sbVault = findVaultTarget({ x: 0, y: 0, z: 0.9 }, 0, -1, colliders);
  assert.ok(sbVault !== null);
  assert.equal(sbVault.isMantle, false);
  assert.ok(sbVault.landZ < -0.5 && sbVault.landY === 0);

  const crMantle = findVaultTarget({ x: 4.65, y: 0, z: 1.25 }, 0, -1, colliders);
  assert.ok(crMantle !== null);
  assert.equal(crMantle.isMantle, true);
  assert.equal(crMantle.landY, 1.25);

  const blocked = findVaultTarget({ x: -8.5, y: 0, z: 1.1 }, 0, -1, colliders);
  assert.equal(blocked, null);
});

test('distancePointToSegment measures near-miss bullet proximity accurately', () => {
  const near = distancePointToSegment(1.0, 1.6, 5.0, 0, 1.6, 0, 0, 1.6, 10);
  assert.ok(Math.abs(near - 1.0) < 1e-4);
  const clampedStart = distancePointToSegment(0, 1.6, -2.0, 0, 1.6, 0, 0, 1.6, 10);
  assert.ok(Math.abs(clampedStart - 2.0) < 1e-4);
});

test('compass bearings and relative target offsets wrap accurately', () => {
  assert.equal(computeCompassBearingDeg(0), 0);
  assert.equal(computeCompassBearingDeg(-Math.PI / 2), 90);
  assert.equal(computeCompassBearingDeg(Math.PI), 180);
  assert.equal(computeCompassBearingDeg(Math.PI / 2), 270);

  const ahead = computeRelativeBearingDeg(0, 10, 0, 0, 0);
  assert.ok(Math.abs(ahead) < 1e-4);
  const right = computeRelativeBearingDeg(0, 0, 0, 12, 0);
  assert.ok(Math.abs(right - 90) < 1e-4);
  const left = computeRelativeBearingDeg(0, 0, 0, -12, 0);
  assert.ok(Math.abs(left + 90) < 1e-4);
});

test('ballistic material penetration allows rifle/sniper wallbangs through wood crates and glass', () => {
  assert.equal(canPenetrateMaterial('glass', WEAPON_SPECS.pistol.penetrationPower, true).penetrates, true);
  assert.equal(canPenetrateMaterial('wood', WEAPON_SPECS.ar.penetrationPower).penetrates, true);
  assert.equal(canPenetrateMaterial('wood', WEAPON_SPECS.sniper.penetrationPower).damageScale, 0.68);
  assert.equal(canPenetrateMaterial('wood', WEAPON_SPECS.smg.penetrationPower).penetrates, false);
  assert.equal(canPenetrateMaterial('concrete', WEAPON_SPECS.sniper.penetrationPower).penetrates, false);
});

test('blast falloff scales cleanly by distance and respects solid cover occlusion', () => {
  assert.equal(computeBlastFalloffDamage(0, 8, 160, true), 160);
  assert.equal(computeBlastFalloffDamage(4, 8, 160, true), 80);
  assert.equal(computeBlastFalloffDamage(4, 8, 160, false, 0.25), 20);
  assert.equal(computeBlastFalloffDamage(8.1, 8, 160, true), 0);
});

test('operator rank evaluates victory debrief tiers cleanly', () => {
  assert.equal(
    computeOperatorRank({
      victory: false,
      elapsedSec: 100,
      kills: 10,
      headshots: 5,
      accuracyPct: 50,
      damageTaken: 20,
      objectivesCompleted: 2,
      totalObjectives: 3,
      stageReached: 3,
    }),
    'F',
  );
  assert.equal(
    computeOperatorRank({
      victory: true,
      elapsedSec: 130,
      kills: 10,
      headshots: 4,
      accuracyPct: 44,
      damageTaken: 45,
      objectivesCompleted: 3,
      totalObjectives: 3,
      stageReached: 3,
    }),
    'S',
  );
  assert.equal(
    computeOperatorRank({
      victory: true,
      elapsedSec: 290,
      kills: 10,
      headshots: 0,
      accuracyPct: 16,
      damageTaken: 220,
      objectivesCompleted: 3,
      totalObjectives: 3,
      stageReached: 3,
    }),
    'C',
  );
});

test('computeRicochetVector reflects grazing metal/concrete hits and rejects steep or soft hits', () => {
  // Grazing hit against metal wall with normal (-1, 0, 0)
  const dir = { x: 0.25, y: 0, z: -0.968 };
  const metalBounce = computeRicochetVector(dir.x, dir.y, dir.z, -1, 0, 0, 'metal');
  assert.ok(metalBounce !== null);
  assert.ok(metalBounce.rx < -0.2, 'reflected X should bounce away from normal');
  assert.ok(metalBounce.rz < -0.9, 'forward Z momentum preserved on grazing deflection');

  // Grazing concrete floor hit
  const floorBounce = computeRicochetVector(0, -0.2, -0.98, 0, 1, 0, 'concrete');
  assert.ok(floorBounce !== null);
  assert.ok(floorBounce.ry > 0.15);

  // Steep perpendicular hit should NOT ricochet
  assert.equal(computeRicochetVector(0.9, 0, -0.1, -1, 0, 0, 'metal'), null);

  // Soft wood/dirt should NOT ricochet even at grazing angle
  assert.equal(computeRicochetVector(0.2, 0, -0.98, -1, 0, 0, 'wood'), null);
  assert.equal(computeRicochetVector(0.2, 0, -0.98, -1, 0, 0, 'dirt'), null);
});

test('computeSlideSpeed bursts above sprint speed and tapers smoothly to crouch speed', () => {
  const start = computeSlideSpeed(0, 0.56, 9.4, 2.7);
  const mid = computeSlideSpeed(0.28, 0.56, 9.4, 2.7);
  const end = computeSlideSpeed(0.56, 0.56, 9.4, 2.7);
  const clamped = computeSlideSpeed(1.2, 0.56, 9.4, 2.7);

  assert.equal(start, 9.4);
  assert.ok(mid > 5.0 && mid < 8.0, `expected smooth midpoint decay, got ${mid}`);
  assert.equal(end, 2.7);
  assert.equal(clamped, 2.7);
});

test('evaluateMeleeCone detects frontal strikes, rear takedowns, and rejects out-of-cone or far targets', () => {
  // Player at origin facing North (0, 0, -1); target 1.8m ahead facing South (PI) -> frontal
  const front = evaluateMeleeCone(0, 1.5, 0, 0, 0, -1, 0, 1.2, -1.8, Math.PI);
  assert.equal(front.inRange, true);
  assert.equal(front.isBackstab, false);

  // Target 1.8m ahead facing North (0) -> player is behind target -> backstab takedown
  const back = evaluateMeleeCone(0, 1.5, 0, 0, 0, -1, 0, 1.2, -1.8, 0);
  assert.equal(back.inRange, true);
  assert.equal(back.isBackstab, true);

  // Target to the side outside cone -> miss
  const side = evaluateMeleeCone(0, 1.5, 0, 0, 0, -1, 1.8, 1.5, 0, 0);
  assert.equal(side.inRange, false);

  // Target beyond reach -> miss
  const far = evaluateMeleeCone(0, 1.5, 0, 0, 0, -1, 0, 1.5, -3.2, 0);
  assert.equal(far.inRange, false);
});

test('getDifficultyModifiers and updateBestMissionRecord rank and tune veteran difficulty accurately', () => {
  const std = getDifficultyModifiers('standard');
  const vet = getDifficultyModifiers('veteran');
  assert.equal(std.playerArmorStart, 75);
  assert.ok(vet.enemyDamageScale > std.enemyDamageScale);
  assert.ok(vet.enemySpreadScale < std.enemySpreadScale);
  assert.ok(vet.playerArmorStart < std.playerArmorStart);

  const firstWin = updateBestMissionRecord(null, {
    victory: true,
    elapsedSec: 210,
    kills: 10,
    headshots: 3,
    accuracyPct: 30,
    damageTaken: 90,
    objectivesCompleted: 3,
    totalObjectives: 3,
    stageReached: 3,
  });
  assert.equal(firstWin.isNewBest, true);
  assert.equal(firstWin.record?.bestRank, 'B');

  const slowerWin = updateBestMissionRecord(firstWin.record, {
    victory: true,
    elapsedSec: 230,
    kills: 10,
    headshots: 3,
    accuracyPct: 30,
    damageTaken: 90,
    objectivesCompleted: 3,
    totalObjectives: 3,
    stageReached: 3,
  });
  assert.equal(slowerWin.isNewBest, false);

  const fasterWin = updateBestMissionRecord(firstWin.record, {
    victory: true,
    elapsedSec: 180,
    kills: 10,
    headshots: 3,
    accuracyPct: 30,
    damageTaken: 90,
    objectivesCompleted: 3,
    totalObjectives: 3,
    stageReached: 3,
  });
  assert.equal(fasterWin.isNewBest, true);
  assert.equal(fasterWin.record?.bestTimeSec, 180);
});

test('computeTargetIntelSummary formats hostile archetype, clamped vitals, and distance accurately', () => {
  const heavy = computeTargetIntelSummary({
    archetype: 'heavy',
    hp: 105,
    maxHp: 210,
    armor: 47.5,
    maxArmor: 95,
    distM: 18.7,
    isTelegraphing: true,
  });
  assert.equal(heavy.name, 'Heavy Juggernaut');
  assert.equal(heavy.hpPct, 50);
  assert.equal(heavy.armorPct, 50);
  assert.equal(heavy.distM, 19);
  assert.equal(heavy.isTelegraphing, true);

  const rusher = computeTargetIntelSummary({
    archetype: 'rusher',
    hp: -5,
    maxHp: 80,
    armor: 0,
    maxArmor: 15,
    distM: 0.4,
    isTelegraphing: false,
  });
  assert.equal(rusher.name, 'Flank Rusher');
  assert.equal(rusher.hpPct, 0);
  assert.equal(rusher.armorPct, 0);
  assert.equal(rusher.distM, 1);
});

test('getQualityPresetConfig balances shadows, bloom, and DPR across hardware and software WebGL', () => {
  const hwCin = getQualityPresetConfig('cinematic', false);
  const hwUltra = getQualityPresetConfig('ultra', false);
  const hwBal = getQualityPresetConfig('balanced', false);
  const swCin = getQualityPresetConfig('cinematic', true);
  const swUltra = getQualityPresetConfig('ultra', true);
  const swBal = getQualityPresetConfig('balanced', true);

  assert.equal(hwCin.shadowsEnabled, true);
  assert.equal(hwCin.shadowCascades, 2);
  assert.equal(hwCin.shadowMapSize, 2048);
  assert.equal(hwCin.bloomEnabled, true);
  assert.equal(hwCin.gtaoEnabled, true);
  assert.equal(hwCin.maxPixelRatio, 2);
  assert.ok(hwCin.shadowRadius >= hwUltra.shadowRadius);
  assert.ok(hwCin.envIntensity >= hwUltra.envIntensity);

  assert.equal(hwUltra.shadowsEnabled, true);
  assert.equal(hwUltra.shadowCascades, 2);
  assert.equal(hwUltra.shadowMapSize, 2048);
  assert.equal(hwUltra.bloomEnabled, true);
  assert.equal(hwUltra.maxPixelRatio, 2);

  assert.equal(hwBal.shadowsEnabled, true);
  assert.equal(hwBal.shadowCascades, 1);
  assert.equal(hwBal.shadowMapSize, 1024);
  assert.equal(hwBal.bloomEnabled, false);
  assert.ok(hwBal.maxPixelRatio < hwUltra.maxPixelRatio);

  assert.equal(swCin.shadowsEnabled, false);
  assert.equal(swUltra.shadowsEnabled, false);
  assert.equal(swBal.shadowsEnabled, false);
  assert.ok(swBal.maxPixelRatio < swUltra.maxPixelRatio);
  assert.ok(swCin.maxPixelRatio <= 1.0);
});

test('dusk atmosphere computes normalized 18-22 deg sun vector and resolves optional public assets safely', () => {
  const dir = computeSunDirection(DUSK_LOOK_BIBLE.sunElevationDeg, DUSK_LOOK_BIBLE.sunAzimuthDeg);
  const mag = Math.hypot(dir.x, dir.y, dir.z);
  assert.ok(Math.abs(mag - 1) < 1e-6, 'sun direction must be unit-length');
  const elevDeg = (Math.asin(dir.y) * 180) / Math.PI;
  assert.ok(elevDeg >= 18 && elevDeg <= 22, `expected 18-22 deg dusk elevation, got ${elevDeg}`);

  const present = resolveOptionalPublicAsset('/env/sky_dusk_4k.jpg', '/fallback.jpg', [
    '/env/sky_dusk_4k.jpg',
    '/env/bismarckturm_hillside_1k.hdr',
  ]);
  assert.equal(present, '/env/sky_dusk_4k.jpg');

  const missing = resolveOptionalPublicAsset('/textures/asphalt_worn/diff.jpg', '/fallback_diff.jpg', [
    '/env/bismarckturm_hillside_1k.hdr',
  ]);
  assert.equal(missing, '/fallback_diff.jpg');
});

test('audio DSP math computes speed-of-sound delay, distance rolloff, suppression muffling, and dynamic music mix', () => {
  assert.equal(computeSpeedOfSoundDelaySec(2), 0);
  const farDelay = computeSpeedOfSoundDelaySec(72.1);
  assert.ok(farDelay > 0.19 && farDelay < 0.21, `expected ~0.2s delay, got ${farDelay}`);
  assert.equal(computeSpeedOfSoundDelaySec(500), 0.45);

  const nearLp = computeDistanceLowpassHz(2, 80);
  const farLp = computeDistanceLowpassHz(75, 80);
  assert.equal(nearLp, 18000);
  assert.ok(farLp < 1500 && farLp >= 950);

  const clear = computeSuppressionMuffleState(0);
  const heavyDefault = computeSuppressionMuffleState(1);
  const heavyOptIn = computeSuppressionMuffleState(1, true);
  assert.equal(clear.lowpassHz, 18000);
  assert.equal(clear.earRingGain, 0);
  assert.equal(heavyDefault.lowpassHz, 650);
  assert.equal(heavyDefault.earRingGain, 0);
  assert.equal(heavyOptIn.lowpassHz, 650);
  assert.ok(heavyOptIn.earRingGain > 0.04);

  const titleMix = computeDynamicMusicMix('title', 1, 100);
  assert.equal(titleMix.combatGain, 0);
  assert.ok(titleMix.exploreGain > 0.3);

  const combatMix = computeDynamicMusicMix('playing', 0.9, 100);
  assert.ok(combatMix.combatGain > combatMix.exploreGain);

  const buses = clampAudioBusVolumes({ volume: 1.5, sfxVolume: -0.2, musicVolume: 0.6 });
  assert.equal(buses.master, 1);
  assert.equal(buses.sfx, 0);
  assert.equal(buses.music, 0.6);
  assert.deepEqual(buses.subBuses, DEFAULT_AUDIO_BUS_VOLUMES);
});

test('decomposeLocomotion8Way computes 8-way sector weights, sprint blend, strafe, and backpedal factors', () => {
  const idle = decomposeLocomotion8Way(0, 0, 0, false);
  assert.equal(idle.idleWeight, 1);
  assert.equal(idle.walkWeight, 0);
  assert.equal(idle.runWeight, 0);

  // Facing north (yaw = 0 -> fwd = (0,-1), right = (1,0)); moving forward at sprint speed
  const sprintFwd = decomposeLocomotion8Way(0, -6.8, 0, true);
  assert.ok(sprintFwd.runWeight > 0.9);
  assert.ok(sprintFwd.sectorWeights[0] > 0.9, 'sector 0 is fwd');
  assert.equal(sprintFwd.backpedalFactor, 0);

  // Moving diagonally forward-right (+X, -Z)
  const diagFR = decomposeLocomotion8Way(3.0, -3.0, 0, false);
  assert.ok(diagFR.sectorWeights[1] > 0.9, 'sector 1 is fwdRight');
  assert.ok(diagFR.strafeSign > 0.5);

  // Moving straight right (+X)
  const strafeR = decomposeLocomotion8Way(4.2, 0, 0, false);
  assert.ok(strafeR.sectorWeights[2] > 0.9, 'sector 2 is right');

  // Backpedaling (+Z while facing -Z)
  const back = decomposeLocomotion8Way(0, 4.0, 0, false);
  assert.ok(back.sectorWeights[4] > 0.9, 'sector 4 is back');
  assert.ok(back.backpedalFactor > 0.9);
});

test('computeDirectionalFlinch pitches and rolls away from incoming bullet vector', () => {
  // Facing north (yaw = 0, fwd = (0,-1)). Hit travels south (0, +1) -> frontal shot!
  const frontal = computeDirectionalFlinch(0, 1, 0);
  assert.ok(frontal.spinePitchRad > 0.25, 'frontal shot snaps torso backward (+pitch)');
  assert.ok(frontal.deathPitchRad > 0, 'frontal kill falls backward');

  // Hit travels north (0, -1) -> shot from behind!
  const rear = computeDirectionalFlinch(0, -1, 0);
  assert.ok(rear.spinePitchRad < -0.25, 'rear shot pitches torso forward (-pitch)');
  assert.ok(rear.deathPitchRad < 0, 'rear kill falls forward');

  // Hit travels right (+1, 0) -> shot from left flank pushes torso right (-roll)
  const fromLeft = computeDirectionalFlinch(1, 0, 0);
  assert.ok(fromLeft.spineRollRad < -0.2, 'left flank hit rolls torso right');
});

test('selectMixerUpdateSteps caps full-rate mixers at 8 and conserves accumulated dt for distant units', () => {
  const count = 18;
  let entries = Array.from({ length: count }, (_, i) => ({
    id: `u_${i}`,
    distSq: (count - i) * (count - i), // intentionally reverse order so sorting by dist is verified
    accumulatedDt: 0,
  }));

  const stepTotals = new Map<string, number>();
  const updateCounts = new Map<string, number>();
  const dt = 0.016;
  const frames = 6;

  for (let frame = 0; frame < frames; frame++) {
    const decisions = selectMixerUpdateSteps(entries, dt, 8, frame);
    const fullRateThisFrame = decisions.filter((d) => d.tier === 'full').length;
    assert.equal(fullRateThisFrame, 8, 'exactly 8 nearest units run at full rate');

    for (let i = 0; i < decisions.length; i++) {
      const d = decisions[i];
      if (d.shouldUpdate) {
        stepTotals.set(d.id, (stepTotals.get(d.id) ?? 0) + d.stepDt);
        updateCounts.set(d.id, (updateCounts.get(d.id) ?? 0) + 1);
      }
      entries[i].accumulatedDt = d.nextAccumulatedDt;
    }
  }

  // Closest unit (u_17, distSq=1) updated all 6 frames
  assert.equal(updateCounts.get('u_17'), 6);
  assert.ok(Math.abs((stepTotals.get('u_17') ?? 0) - frames * dt) < 1e-6);

  // Far unit (u_0, distSq=324, rank=17) updated at third-rate (2 times in 6 frames) with exact dt conservation
  assert.equal(updateCounts.get('u_0'), 2);
  assert.ok(Math.abs((stepTotals.get('u_0') ?? 0) + entries[0].accumulatedDt - frames * dt) < 1e-6);
});

test('stepAdsSpring exhibits subtle optic overshoot then settles cleanly to target', () => {
  let pos = 0;
  let vel = 0;
  let peak = 0;
  for (let i = 0; i < 60; i++) {
    const res = stepAdsSpring(pos, vel, 1, 0.016);
    pos = res.pos;
    vel = res.vel;
    if (pos > peak) peak = pos;
  }
  assert.ok(peak > 1.01 && peak < 1.12, `expected 1-12% ADS overshoot, got peak=${peak}`);
  assert.ok(Math.abs(pos - 1) < 0.002, `expected settle near 1.0, got ${pos}`);
  assert.ok(Math.abs(vel) < 0.02);
});

test('computeWallPullback tucks long barrels near walls and stays zero beyond weapon length', () => {
  const clear = computeWallPullback(null, WEAPON_CANONICAL_LENGTH_M.sniper);
  assert.equal(clear.pullBackZ, 0);
  assert.equal(clear.cantPitch, 0);

  const far = computeWallPullback(1.2, WEAPON_CANONICAL_LENGTH_M.ar);
  assert.equal(far.pullBackZ, 0);

  const close = computeWallPullback(0.25, WEAPON_CANONICAL_LENGTH_M.sniper);
  assert.ok(close.pullBackZ > 0.1);
  assert.ok(close.cantPitch > 0.2);
  assert.ok(close.cantYaw > 0.1);
});

test('evaluateReloadTimeline animates ballistic mag drop, seat bump, and shotgun pump rack', () => {
  const dropStart = evaluateReloadTimeline('ar', 0.25);
  const dropLate = evaluateReloadTimeline('ar', 0.42);
  assert.equal(dropStart.magVisible, true);
  assert.ok(dropLate.magOffsetY < dropStart.magOffsetY - 0.15, 'mag accelerates downward during drop');
  assert.ok(dropLate.magRotX > dropStart.magRotX, 'dropped mag tumbles forward');

  const seatBump = evaluateReloadTimeline('ar', 0.72);
  assert.ok(seatBump.bodyOffsetY > -0.06, 'seat bump applies tactile upward impulse');

  const sgShell = evaluateReloadTimeline('shotgun', 0.4);
  const sgRack = evaluateReloadTimeline('shotgun', 0.89);
  assert.equal(sgShell.leftHandMode, 'shellFeed');
  assert.equal(sgRack.leftHandMode, 'pump');
  assert.ok(sgRack.pumpOffsetZ > 0.08);
});

test('evaluateInspectTimeline starts/ends at rest and peaks mid-inspection, while bob scales by ADS', () => {
  const start = evaluateInspectTimeline(0);
  const mid = evaluateInspectTimeline(0.48);
  const end = evaluateInspectTimeline(1);
  assert.equal(start.rotY, 0);
  assert.equal(end.rotY, 0);
  assert.ok(Math.abs(mid.rotY) > 0.4 && Math.abs(mid.rotZ) > 0.1);

  const hipBob = computeViewmodelSwayAndBob(0.01, 0.005, 0.9, 1.0, 0, 0, 0);
  const adsBob = computeViewmodelSwayAndBob(0.01, 0.005, 0.9, 1.0, 1.0, 0, 0);
  assert.ok(Math.abs(adsBob.posX) < Math.abs(hipBob.posX) * 0.35);
});

test('evaluateTraumaShake scales quadratically with trauma across pitch, yaw, and roll', () => {
  const zero = evaluateTraumaShake(0, 1.25);
  assert.equal(zero.pitchRad, 0);
  assert.equal(zero.yawRad, 0);
  assert.equal(zero.rollRad, 0);

  const half = evaluateTraumaShake(0.4, 2.13);
  const full = evaluateTraumaShake(0.8, 2.13);
  // Doubling trauma quadruples trauma^2 amplitude exactly at the same sample time
  assert.ok(Math.abs(full.pitchRad - half.pitchRad * 4) < 1e-6);
  assert.ok(Math.abs(full.yawRad - half.yawRad * 4) < 1e-6);
  assert.ok(Math.abs(full.rollRad - half.rollRad * 4) < 1e-6);
});

test('stepSpring1D and computeWeaponVisualKick produce crisp punch that settles cleanly to zero', () => {
  const kick = computeWeaponVisualKick('sniper', false, 0.5);
  assert.ok(kick.visualPitchKick > 0.04 && kick.fovKickImpulse > 2.0);
  const adsKick = computeWeaponVisualKick('sniper', true, 0.5);
  assert.ok(adsKick.visualPitchKick < kick.visualPitchKick);

  let pos = 0;
  let vel = kick.visualPitchKick * 34;
  let peak = 0;
  for (let i = 0; i < 90; i++) {
    const res = stepSpring1D(pos, vel, 0, 28, 0.68, 0.016);
    pos = res.pos;
    vel = res.vel;
    if (pos > peak) peak = pos;
  }
  assert.ok(peak > 0.015 && peak < 0.06, `expected crisp visual punch peak, got ${peak}`);
  assert.ok(Math.abs(pos) < 0.0005 && Math.abs(vel) < 0.002);
});

test('stepSlowMotion engages smoothly and recovers to 1.0 after timer expires, and decals fade cleanly', () => {
  let state = stepSlowMotion(0.35, 0.35, 1.0, 0.05);
  assert.ok(state.timer > 0.29 && state.currentTimeScale < 0.75);
  for (let i = 0; i < 6; i++) {
    state = stepSlowMotion(state.timer, state.scale, state.currentTimeScale, 0.05);
  }
  assert.ok(state.currentTimeScale < 0.45);
  // Let slow-mo expire and recover back to 1.0
  for (let i = 0; i < 30; i++) {
    state = stepSlowMotion(state.timer, state.scale, state.currentTimeScale, 0.05);
  }
  assert.equal(state.timer, 0);
  assert.equal(state.currentTimeScale, 1.0);

  assert.equal(computeDecalFadeFactor(4, 16), 1);
  assert.equal(computeDecalFadeFactor(12, 16), 1);
  assert.ok(Math.abs(computeDecalFadeFactor(14, 16) - 0.5) < 1e-6);
  assert.equal(computeDecalFadeFactor(16.5, 16), 0);
});

test('keybind formatter, collision-swap rebinding, and action matchers operate deterministically', () => {
  assert.equal(formatKeyCodeLabel('KeyW'), 'W');
  assert.equal(formatKeyCodeLabel('Digit4'), '4');
  assert.equal(formatKeyCodeLabel('Space'), 'SPACE');
  assert.equal(formatKeyCodeLabel('ShiftLeft'), 'SHIFT');
  assert.equal(formatKeyCodeLabel('ControlLeft'), 'CTRL');
  assert.equal(formatKeyCodeLabel('ArrowUp'), 'UP');

  // Rebinding reload ('KeyR') onto melee's key ('KeyT') swaps melee cleanly to 'KeyR'
  const swapped = rebindActionKey(DEFAULT_KEYBINDS, 'reload', 'KeyT');
  assert.equal(swapped.reload, 'KeyT');
  assert.equal(swapped.melee, 'KeyR');
  assert.equal(DEFAULT_KEYBINDS.reload, 'KeyR');

  // Escape cancels without mutating
  assert.equal(rebindActionKey(swapped, 'reload', 'Escape'), swapped);

  // Action matchers honor custom bindings and default convenience alternates
  assert.equal(matchesActionKeyCode('KeyT', swapped, 'reload'), true);
  assert.equal(matchesActionKeyCode('KeyR', swapped, 'reload'), false);

  const heldKeys = new Set<string>(['ArrowUp', 'KeyT']);
  assert.equal(isActionKeyHeld(heldKeys, swapped, 'moveForward'), true);
  assert.equal(isActionKeyHeld(heldKeys, swapped, 'reload'), true);
});

test('resolveSettingsFromStorage clamps invalid fields, recovers from corrupt JSON, and normalizes gamepad axes', () => {
  const fallback = resolveSettingsFromStorage('{corrupt json', 'balanced');
  assert.equal(fallback.quality, 'balanced');
  assert.equal(fallback.fov, 78);
  assert.equal(fallback.keybinds?.jump, 'Space');

  const parsed = resolveSettingsFromStorage(
    JSON.stringify({
      sensitivity: 99,
      fov: 40,
      volume: -0.5,
      perspective: 'fps',
      difficulty: 'veteran',
      invertY: true,
      keybinds: { reload: 'KeyU' },
    }),
    'ultra',
  );
  assert.equal(parsed.sensitivity, 2.5);
  assert.equal(parsed.fov, 65);
  assert.equal(parsed.volume, 0);
  assert.equal(parsed.perspective, 'fps');
  assert.equal(parsed.difficulty, 'veteran');
  assert.equal(parsed.invertY, true);
  assert.equal(parsed.keybinds?.reload, 'KeyU');
  assert.equal(parsed.keybinds?.jump, 'Space');

  const out = { moveX: 9, moveY: 9, lookX: 9, lookY: 9 };
  // Inside radial deadzone -> zeroed
  normalizeGamepadAxes(0.08, -0.05, 0.1, 0.05, out, 0.16);
  assert.deepEqual(out, { moveX: 0, moveY: 0, lookX: 0, lookY: 0 });

  // Full forward left stick (-1 rawLy) and half right look (+0.58 rawRx)
  normalizeGamepadAxes(0, -1, 0.58, 0, out, 0.16);
  assert.ok(Math.abs(out.moveY - 1) < 1e-6);
  assert.ok(out.lookX > 0.25 && out.lookX < 0.45);
});

test('seeded mulberry32 RNG, daily seed formatting, and wave roster boss spawns are deterministic', () => {
  const daily = getDailySeedString(new Date('2026-11-29T14:22:00Z'));
  assert.equal(daily, '2026-11-29');

  const rngA = mulberry32(123456);
  const rngB = mulberry32(123456);
  for (let i = 0; i < 10; i++) {
    assert.equal(rngA(), rngB());
  }

  const seededA = generateHoldoutWaveRoster(7, createSeededRng('2026-11-29'));
  const seededB = generateHoldoutWaveRoster(7, createSeededRng('2026-11-29'));
  assert.deepEqual(seededA, seededB);
  assert.ok(seededA.includes('shield') && seededA.includes('sniper') && seededA.includes('drone'));

  const wave5 = generateHoldoutWaveRoster(5, createSeededRng('boss-5'));
  const wave10 = generateHoldoutWaveRoster(10, createSeededRng('boss-10'));
  const wave15 = generateHoldoutWaveRoster(15, createSeededRng('boss-15'));
  assert.ok(wave5.includes('commander'));
  assert.ok(wave10.includes('commander'));
  assert.ok(wave15.includes('commander'));
  assert.notEqual(wave15[0], 'commander', 'boss arrives mid/late wave rather than first');
});

test('stepAIDirector escalates from build_up to peak and cycles into relax pacing', () => {
  let state = createInitialDirectorState();
  assert.equal(state.phase, 'build_up');

  // High combat pressure drives intensity into peak
  let reachedPeak = false;
  for (let i = 0; i < 45; i++) {
    const res = stepAIDirector(state, {
      dt: 0.2,
      playerHpPct: 0.3,
      recentDamageRatio: 0.8,
      killsPerSec: 1.5,
      activeHostiles: 7,
      isBossAlive: true,
    });
    state = res.state;
    if (state.phase === 'peak') {
      reachedPeak = true;
      assert.ok(res.spawnIntervalScale < 1);
      assert.equal(res.maxConcurrentHostiles, 7);
      break;
    }
  }
  assert.equal(reachedPeak, true);

  // Sustained peak transitions cleanly to relax phase
  let reachedRelax = false;
  for (let i = 0; i < 60; i++) {
    const res = stepAIDirector(state, {
      dt: 0.2,
      playerHpPct: 0.85,
      recentDamageRatio: 0.1,
      killsPerSec: 0.4,
      activeHostiles: 4,
      isBossAlive: false,
    });
    state = res.state;
    if (state.phase === 'relax') {
      reachedRelax = true;
      assert.ok(res.spawnIntervalScale > 1.2);
      assert.equal(res.maxConcurrentHostiles, 4);
      break;
    }
  }
  assert.equal(reachedRelax, true);
});

test('computeFlashbangIntensity attenuates by LOS, camera facing angle, distance, and blast shield perk', () => {
  const directLook = computeFlashbangIntensity({
    distanceM: 2.5,
    hasLineOfSight: true,
    lookDot: 0.9,
  });
  const turnedAway = computeFlashbangIntensity({
    distanceM: 2.5,
    hasLineOfSight: true,
    lookDot: -0.8,
  });
  const behindWall = computeFlashbangIntensity({
    distanceM: 2.5,
    hasLineOfSight: false,
    lookDot: 0.9,
  });
  const withPerk = computeFlashbangIntensity({
    distanceM: 2.5,
    hasLineOfSight: true,
    lookDot: 0.9,
    blastShieldActive: true,
  });

  assert.ok(directLook > 0.75);
  assert.ok(turnedAway < directLook * 0.4);
  assert.ok(behindWall < directLook * 0.2);
  assert.ok(withPerk < directLook * 0.45);
  assert.equal(
    computeFlashbangIntensity({ distanceM: 18, hasLineOfSight: true, lookDot: 1 }),
    0,
  );
});

test('evaluateShieldFrontalBlock stops standard frontal chest fire, exposes head/flank, and allows sniper viewport pierce', () => {
  // Shield unit facing South (yaw = PI -> fwd = (0, +1)), projectile traveling North (0, -1)
  const frontAr = evaluateShieldFrontalBlock({
    projectileDirX: 0,
    projectileDirZ: -1,
    shieldYaw: Math.PI,
    hitY: 1.1,
    enemyY: 0,
    armorPenetration: 0.45,
  });
  assert.equal(frontAr.blocked, true);
  assert.equal(frontAr.pierceFactor, 0);

  const frontSniper = evaluateShieldFrontalBlock({
    projectileDirX: 0,
    projectileDirZ: -1,
    shieldYaw: Math.PI,
    hitY: 1.1,
    enemyY: 0,
    armorPenetration: 0.85,
  });
  assert.equal(frontSniper.blocked, false);
  assert.equal(frontSniper.pierceFactor, 0.45);

  const headshotAboveShield = evaluateShieldFrontalBlock({
    projectileDirX: 0,
    projectileDirZ: -1,
    shieldYaw: Math.PI,
    hitY: 1.68,
    enemyY: 0,
    armorPenetration: 0.25,
  });
  assert.equal(headshotAboveShield.blocked, false);
  assert.equal(headshotAboveShield.pierceFactor, 1);

  const flankShot = evaluateShieldFrontalBlock({
    projectileDirX: 1,
    projectileDirZ: 0,
    shieldYaw: Math.PI,
    hitY: 1.1,
    enemyY: 0,
    armorPenetration: 0.25,
  });
  assert.equal(flankShot.blocked, false);
  assert.equal(flankShot.pierceFactor, 1);
});

test('Quartermaster costs, perk/upgrade multipliers, and Holdout leaderboard sorting/filtering behave accurately', () => {
  const t0 = { damageTier: 0, reloadTier: 0, magTier: 0 };
  const t2 = { damageTier: 2, reloadTier: 2, magTier: 2 };
  assert.ok(getQuartermasterItemCost('upgrade_damage', t2) > getQuartermasterItemCost('upgrade_damage', t0));
  assert.ok(getEffectiveDamageMultiplier(t2) > 1.2);
  assert.ok(getEffectiveMagScale(t2) > 1.35);
  assert.ok(getEffectiveReloadScale(t2, ['sleight_of_hand']) < getEffectiveReloadScale(t2, []));

  const vetScore = computeHoldoutScore({
    waveReached: 10,
    victory: false,
    kills: 60,
    headshots: 25,
    creditsEarned: 4000,
    difficulty: 'veteran',
  });
  const stdScore = computeHoldoutScore({
    waveReached: 10,
    victory: false,
    kills: 60,
    headshots: 25,
    creditsEarned: 4000,
    difficulty: 'standard',
  });
  assert.ok(vetScore > stdScore);

  const entries: HoldoutLeaderboardEntry[] = [
    {
      id: 'a',
      dateSeed: '2026-11-28',
      isDailySeed: false,
      difficulty: 'standard',
      waveReached: 6,
      victory: false,
      score: 4800,
      kills: 30,
      headshots: 8,
      elapsedSec: 210,
      rank: 'C',
      timestamp: 1,
    },
    {
      id: 'b',
      dateSeed: '2026-11-29',
      isDailySeed: true,
      difficulty: 'veteran',
      waveReached: 12,
      victory: false,
      score: 11200,
      kills: 85,
      headshots: 34,
      elapsedSec: 540,
      rank: 'B',
      timestamp: 2,
    },
  ];
  const sorted = sortHoldoutLeaderboard(entries);
  assert.equal(sorted[0].id, 'b');
  const dailyFiltered = filterHoldoutLeaderboard(sorted, true, '2026-11-29');
  assert.equal(dailyFiltered.length, 1);
  assert.equal(dailyFiltered[0].id, 'b');
});

test('expanded 3-zone compound satisfies >= 2.5x area, >= 3 props/10m², radar mapping, and elevation-aware cover', () => {
  assert.equal(COMPOUND_HALF_EXTENT, 72);
  assert.ok(COMPOUND_AREA_SQM >= 8100 * 2.5, `expected >= 20250 m², got ${COMPOUND_AREA_SQM}`);
  assert.ok(computePropDensityPer10Sqm(6360, COMPOUND_AREA_SQM) >= 3.0);

  assert.equal(resolveArenaZone(0, 0, 56).id, 'logistics_yard');
  assert.equal(resolveArenaZone(36, 0.14, 4).id, 'warehouse');
  assert.equal(resolveArenaZone(30, 7.6, -12).id, 'rooftops_gantries');
  assert.equal(resolveArenaZone(-8, 3.8, -34).id, 'rooftops_gantries');
  assert.equal(resolveArenaZone(0, 0.25, -56).id, 'rooftops_gantries');

  const centerRadar = mapWorldToRadar(0, 0, 112, 6);
  assert.equal(centerRadar.rx, 56);
  assert.equal(centerRadar.ry, 56);
  const nwClamp = mapWorldToRadar(-95, -95, 112, 6);
  assert.equal(nwClamp.rx, 6);
  assert.equal(nwClamp.ry, 6);

  const sampleCover: CoverNode[] = [
    { id: 'c1', x: 4, y: 0, z: 22, normalX: 0, normalZ: -1, halfHeight: 1.1 },
    { id: 'c2', x: 34, y: 0.14, z: 10, normalX: -1, normalZ: 0, halfHeight: 1.2 },
    { id: 'c3', x: 32, y: 7.6, z: -10, normalX: 0, normalZ: 1, halfHeight: 1.0 },
    { id: 'c4', x: -22, y: 3.8, z: -34, normalX: 0, normalZ: 1, halfHeight: 0.8 },
  ];
  assert.deepEqual(summarizeCoverByZone(sampleCover), {
    logistics_yard: 1,
    warehouse: 1,
    rooftops_gantries: 2,
  });

  // Elevation filtering keeps rooftop AI from picking ground cover 7.6m below
  const roofChoice = findBestCoverPoint(32, -8, 24, 48, sampleCover, new Set(), 35, 7.6);
  assert.equal(roofChoice?.id, 'c3');

  // Widened compound distance allows cover selection across 60m engagements
  const yardChoice = findBestCoverPoint(4, 20, 0, -40, sampleCover, new Set(), 45, 0);
  assert.equal(yardChoice?.id, 'c1');
});

test('Step 10 performance pipeline: boot payload <= 15 MiB, dynamic DPR hysteresis, BVH raycast parity/speedup, and static mesh merging', () => {
  // 1. Critical boot budget ceiling (< 15 MiB)
  const budget = computeAssetManifestStats();
  assert.equal(budget.withinBudget, true);
  assert.ok(
    budget.criticalBytes < CRITICAL_BOOT_BUDGET_BYTES,
    `critical boot bytes (${budget.criticalBytes}) must stay under ${CRITICAL_BOOT_BUDGET_BYTES}`,
  );
  assert.ok(budget.deferredBytes > 0);

  // 2. Dynamic DPR scaler with hysteresis & spike resistance
  const dprState = createDynamicDprState();
  // Single frame spike must not thrash resolution immediately
  const spikeStep = stepDynamicDprScale(dprState, 42, false, 0.016);
  assert.equal(spikeStep.quantizedScale, 1.0);

  // Sustained heavy frames step DPR down in quantized increments
  for (let i = 0; i < 40; i++) {
    stepDynamicDprScale(dprState, 32, false, 0.1);
  }
  assert.ok(dprState.quantizedScale < 1.0, `expected downscaled DPR, got ${dprState.quantizedScale}`);
  assert.ok(dprState.quantizedScale >= 0.6);

  // Sustained fast frames recover DPR smoothly back to 1.0 (each +0.05 step enforces hysteresis + cooldown)
  for (let i = 0; i < 280; i++) {
    stepDynamicDprScale(dprState, 10, false, 0.1);
  }
  assert.equal(dprState.quantizedScale, 1.0);

  // 3. BVH raycast parity and speedup over 1,600 colliders (19,200 triangles) + dynamic destructible toggle parity
  const benchColliders: ColliderBox[] = [];
  for (let i = 0; i < 1600; i++) {
    const gx = (i % 40) * 3.5 - 68;
    const gz = Math.floor(i / 40) * 3.5 - 68;
    benchColliders.push({
      id: `blk_${i}`,
      minX: gx - 0.8,
      minY: 0,
      minZ: gz - 0.8,
      maxX: gx + 0.8,
      maxY: 2.8 + (i % 4),
      maxZ: gz + 0.8,
      material: i % 2 === 0 ? 'concrete' : 'metal',
      blocksMovement: true,
      blocksBullets: true,
    });
  }
  const dynBox: ColliderBox = {
    id: 'dyn_crate',
    minX: -1,
    minY: 0,
    minZ: -1,
    maxX: 1,
    maxY: 1.5,
    maxZ: 1,
    material: 'wood',
    blocksMovement: true,
    blocksBullets: true,
    destructibleId: 'crate_dyn',
  };
  benchColliders.push(dynBox);

  const bench = benchmarkRaycastVsBvh(benchColliders, 600);
  assert.equal(bench.parityMismatches, 0, 'BVH raycast must match linear AABB slab hits 100%');
  assert.ok(bench.bvhTriangles === 1600 * 12);
  assert.ok(
    bench.speedupRatio > 1.0,
    `expected BVH speedup > 1.0x across ${benchColliders.length} boxes, got ${bench.speedupRatio.toFixed(2)}x`,
  );

  // Verify physics.raycastBoxes uses registered BVH and respects runtime destructible disabling
  const bvh = new StaticWorldBVH(benchColliders);
  registerStaticBvh(benchColliders, bvh);
  assert.equal(hasStaticBvh(benchColliders), true);
  const hitBeforeDestroy = raycastBoxes(0, 0.8, -5, 0, 0, 1, 20, benchColliders);
  assert.equal(hitBeforeDestroy?.collider.id, 'dyn_crate');
  dynBox.blocksBullets = false;
  const hitAfterDestroy = raycastBoxes(0, 0.8, -5, 0, 0, 1, 20, benchColliders);
  assert.notEqual(hitAfterDestroy?.collider.id, 'dyn_crate');
  unregisterStaticBvh(benchColliders);
  bvh.dispose();
  assert.equal(hasStaticBvh(benchColliders), false);

  // 4. Static mesh batching merges 6 opaque meshes across 2 materials into 2 draw batches
  const staticGrp = new THREE.Group();
  const matA = new THREE.MeshStandardMaterial({ color: 0x334455 });
  const matB = new THREE.MeshStandardMaterial({ color: 0x885522 });
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), i < 3 ? matA : matB);
    m.position.set(i * 3, 0.5, 0);
    staticGrp.add(m);
  }
  const mergeRes = mergeStaticGroupByMaterial(staticGrp, true);
  assert.equal(mergeRes.originalStaticMeshes, 6);
  assert.equal(mergeRes.staticMergedBatches, 2);
  assert.equal(staticGrp.children.length, 2);
  for (const geo of mergeRes.mergedGeometries) {
    geo.dispose();
  }
  matA.dispose();
  matB.dispose();
});

test('Step 11 accessibility: settings clamping, color-blind hitmarkers/outlines, non-blood flash, directional subtitles & gore scaling', () => {
  // 1. Storage resolution & validation for accessibility settings
  const resolved = resolveSettingsFromStorage(
    JSON.stringify({
      colorBlindMode: 'deuteranopia',
      enemyOutlines: true,
      subtitlesEnabled: true,
      bloodIntensity: 1.8, // clamped to 1
      screenShakeScale: -0.4, // clamped to 0
    }),
  );
  assert.equal(resolved.colorBlindMode, 'deuteranopia');
  assert.equal(resolved.enemyOutlines, true);
  assert.equal(resolved.subtitlesEnabled, true);
  assert.equal(resolved.bloodIntensity, 1);
  assert.equal(resolved.screenShakeScale, 0);

  const invalidFallback = resolveSettingsFromStorage(
    JSON.stringify({
      colorBlindMode: 'invalid_palette',
      bloodIntensity: 'NaN',
    }),
  );
  assert.equal(invalidFallback.colorBlindMode, 'off');
  assert.equal(invalidFallback.bloodIntensity, 1);
  assert.equal(clampAccessibilityScalar(0.35, 1), 0.35);
  assert.equal(clampAccessibilityScalar(Number.NaN, 0.75), 0.75);

  // 2. Color-blind modes emit distinct palette colors AND unique geometric hitmarker shapes
  const modes: ColorBlindMode[] = ['off', 'deuteranopia', 'protanopia', 'tritanopia'];
  const shapesByKind = new Set(
    (['body', 'head', 'kill', 'armor', 'armor_break'] as const).map(
      (k) => resolveHitmarkerStyle(k, 'deuteranopia').shape,
    ),
  );
  assert.equal(shapesByKind.size, 5, 'each hit kind must map to a distinct geometric shape');

  const killColors = new Set(modes.map((m) => resolveHitmarkerStyle('kill', m).color));
  assert.ok(killColors.size >= 3, 'color-blind modes must adapt kill hitmarker hues');
  assert.equal(resolveHitmarkerStyle('none', 'protanopia').color, 'transparent');

  // 3. Enemy outline colors and damage flash non-blood mode
  assert.notEqual(resolveEnemyOutlineColorHex('off'), resolveEnemyOutlineColorHex('deuteranopia'));
  assert.notEqual(
    resolveEnemyOutlineColorHex('protanopia'),
    resolveEnemyOutlineColorHex('tritanopia'),
  );
  assert.match(resolveDamageFlashTint('off', 1), /rgba\(190,25,25/);
  assert.match(resolveDamageFlashTint('deuteranopia', 1), /rgba\(249,115,22/);
  assert.match(resolveDamageFlashTint('off', 0), /rgba\(245,158,11/);
  assert.match(resolveDamageFlashTint('tritanopia', 0), /rgba\(45,212,191/);

  // 4. Relative directional audio cue formatting & subtitle queue cap/deduplication/expiry
  // Listener facing -Z (yaw = 0): -Z is FRONT, +X is RIGHT, -X is LEFT, +Z is REAR
  assert.deepEqual(formatRelativeDirectionTag(0, -15, 0, 0, 0), {
    direction: 'FRONT',
    distanceM: 15,
  });
  assert.deepEqual(formatRelativeDirectionTag(12, 0, 0, 0, 0), {
    direction: 'RIGHT',
    distanceM: 12,
  });
  assert.deepEqual(formatRelativeDirectionTag(-10, -10, 0, 0, 0), {
    direction: 'FRONT-L',
    distanceM: 14,
  });
  assert.deepEqual(formatRelativeDirectionTag(0, 0.2, 0, 0, 0), {
    direction: 'CLOSE',
    distanceM: 0,
  });

  const queue: AudioSubtitleEntry[] = [];
  let seq = 0;
  seq = pushSubtitleCue(queue, seq, {
    key: 'enemy_fire',
    label: 'HOSTILE GUNFIRE',
    direction: 'FRONT-L',
    distanceM: 14,
    tone: 'warning',
    durationSec: 1.5,
  });
  // Deduplicate matching cue without incrementing seq or adding duplicate row
  const seqAfterDup = pushSubtitleCue(queue, seq, {
    key: 'enemy_fire',
    label: 'HOSTILE GUNFIRE',
    direction: 'FRONT-L',
    distanceM: 13,
    tone: 'warning',
    durationSec: 2.0,
  });
  assert.equal(seqAfterDup, seq);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].distanceM, 13);

  seq = pushSubtitleCue(queue, seq, { key: 'reload', label: 'RELOADING WEAPON', durationSec: 1.2 });
  seq = pushSubtitleCue(queue, seq, { key: 'frag', label: 'FRAG DETONATION', durationSec: 1.8 });
  seq = pushSubtitleCue(queue, seq, { key: 'wave', label: 'WAVE 02 INBOUND', durationSec: 2.5 });
  assert.equal(queue.length, 3, 'subtitle stack must cap at 3 concurrent entries');
  assert.equal(queue[0].key, 'wave');

  stepSubtitleQueue(queue, 1.3);
  assert.equal(queue.some((c) => c.key === 'reload'), false);
  assert.equal(queue.some((c) => c.key === 'wave'), true);

  // 5. Blood particle scaling respects 0% gore toggle
  assert.equal(computeAccessibleBloodParticleCount(8, 0), 0);
  assert.equal(computeAccessibleBloodParticleCount(8, 0.5), 4);
  assert.equal(computeAccessibleBloodParticleCount(8, 1), 8);
});

test('Step 11 regression: Holdout waves 1..15, AI Director phase cycle, Quartermaster scaling & all 8 enemy archetypes', () => {
  // Waves 1..15 rosters validate deterministically with bosses at waves 5, 10, 15
  const rngA = createSeededRng('2026-12-01');
  const rngB = createSeededRng('2026-12-01');
  const w5A = generateHoldoutWaveRoster(5, rngA);
  const w5B = generateHoldoutWaveRoster(5, rngB);
  assert.deepEqual(w5A, w5B);

  for (let wave = 1; wave <= 15; wave++) {
    const roster = generateHoldoutWaveRoster(wave, createSeededRng(`TEST-${wave}`));
    assert.ok(roster.length >= 5, `wave ${wave} must spawn >= 5 enemies`);
    if (wave === 5 || wave === 10 || wave === 15) {
      assert.ok(roster.includes('commander'), `boss wave ${wave} must include Sector Commander`);
    }
  }

  // AI Director transitions build_up -> peak -> relax -> build_up smoothly
  let dir = createInitialDirectorState();
  assert.equal(dir.phase, 'build_up');
  for (let i = 0; i < 30; i++) {
    dir = stepAIDirector(dir, {
      dt: 0.25,
      playerHpPct: 0.35,
      recentDamageRatio: 0.5,
      killsPerSec: 0.6,
      activeHostiles: 6,
      isBossAlive: true,
    }).state;
  }
  assert.equal(dir.phase, 'peak');

  // Sustain peak through phaseTimer to reach relax breather
  for (let i = 0; i < 45; i++) {
    dir = stepAIDirector(dir, {
      dt: 0.25,
      playerHpPct: 0.85,
      recentDamageRatio: 0.05,
      killsPerSec: 0.2,
      activeHostiles: 3,
      isBossAlive: false,
    }).state;
  }
  assert.equal(dir.phase, 'relax');

  for (let i = 0; i < 30; i++) {
    dir = stepAIDirector(dir, {
      dt: 0.25,
      playerHpPct: 1,
      recentDamageRatio: 0,
      killsPerSec: 0,
      activeHostiles: 0,
      isBossAlive: false,
    }).state;
  }
  assert.equal(dir.phase, 'build_up');

  // Quartermaster costs & perk multipliers across tiers
  const baseUpgrades = { damageTier: 0, reloadTier: 0, magTier: 0 };
  const tier2Upgrades = { damageTier: 2, reloadTier: 2, magTier: 2 };
  assert.ok(
    getQuartermasterItemCost('upgrade_damage', tier2Upgrades) >
      getQuartermasterItemCost('upgrade_damage', baseUpgrades),
  );
  assert.equal(getEffectiveDamageMultiplier(tier2Upgrades), 1.24);
  assert.equal(getEffectiveMagScale(tier2Upgrades), 1.4);
  assert.ok(
    getEffectiveReloadScale(tier2Upgrades, ['sleight_of_hand']) <
      getEffectiveReloadScale(baseUpgrades, []),
  );

  // All 8 enemy archetypes yield strictly positive credit rewards, boosted by headshots & Scavenger
  const allArchetypes: EnemyArchetype[] = [
    'rifleman',
    'rusher',
    'heavy',
    'sniper',
    'shield',
    'breacher',
    'drone',
    'commander',
  ];
  for (const arch of allArchetypes) {
    const baseCr = getEnemyCreditReward(arch, false, false);
    const hsScavCr = getEnemyCreditReward(arch, true, true);
    assert.ok(baseCr > 0);
    assert.ok(hsScavCr > baseCr);
  }
});

test('Milestone 1 regression: Cinematic preset resolves from storage and preserves valid exposure/bloom bounds', () => {
  const cinStored = resolveSettingsFromStorage(JSON.stringify({ quality: 'cinematic' }), 'balanced');
  assert.equal(cinStored.quality, 'cinematic');

  const ultraStored = resolveSettingsFromStorage(JSON.stringify({ quality: 'ultra' }), 'balanced');
  assert.equal(ultraStored.quality, 'ultra');

  const invalidQuality = resolveSettingsFromStorage(JSON.stringify({ quality: 'potato' }), 'balanced');
  assert.equal(invalidQuality.quality, 'balanced');

  for (const q of ['balanced', 'ultra', 'cinematic'] as const) {
    for (const sw of [false, true]) {
      const cfg = getQualityPresetConfig(q, sw);
      assert.ok(cfg.exposure >= 0.85 && cfg.exposure <= 1.25);
      assert.ok(cfg.bloomStrength >= 0 && cfg.bloomStrength <= 0.35);
      assert.ok(cfg.maxPixelRatio > 0 && cfg.maxPixelRatio <= 2.0);
    }
  }
});

test('Milestone 2 regression: Dusk lighting contrast, fog density bounds & Cinematic/Ultra post-FX separation', () => {
  const sun = computeSunDirection(DUSK_LOOK_BIBLE.sunElevationDeg, DUSK_LOOK_BIBLE.sunAzimuthDeg);
  const mag = Math.hypot(sun.x, sun.y, sun.z);
  assert.ok(Math.abs(mag - 1) < 1e-6, 'sun direction vector must be unit normalized');
  assert.ok(sun.y > 0.3 && sun.y < 0.4, '20 deg dusk elevation stays low-angle');
  assert.ok(DUSK_LOOK_BIBLE.fogDensity >= 0.006 && DUSK_LOOK_BIBLE.fogDensity <= 0.011);
  assert.ok(DUSK_LOOK_BIBLE.sunIntensity >= 2.8 && DUSK_LOOK_BIBLE.sunIntensity <= 3.8);

  const hwUltra = getQualityPresetConfig('ultra', false);
  const hwCin = getQualityPresetConfig('cinematic', false);
  assert.ok(hwCin.shadowRadius > hwUltra.shadowRadius);
  assert.ok(hwCin.bloomStrength > hwUltra.bloomStrength);
  assert.ok(hwCin.envIntensity > hwUltra.envIntensity);
  assert.ok(hwCin.exposure > hwUltra.exposure);
});

test('Milestone 3 regression: Idle breathing sway animates standing viewmodel and damps under ADS / hold-breath', () => {
  const restA = computeViewmodelSwayAndBob(0, 0, 0, 0, 0, 0, 0, undefined, 0.85, 0);
  const restB = computeViewmodelSwayAndBob(0, 0, 0, 0, 0, 0, 0, undefined, 2.45, 0);
  assert.notEqual(restA.posX, restB.posX, 'resting breath phase shifts horizontal idle pose smoothly');
  assert.ok(Math.abs(restA.posY) <= 0.004 && Math.abs(restB.posY) <= 0.004, 'idle breathing stays subtle around sight line');

  const adsIdle = computeViewmodelSwayAndBob(0, 0, 0, 0, 1.0, 0, 0, undefined, 0.85, 0);
  const steadyScope = computeViewmodelSwayAndBob(0, 0, 0, 0, 1.0, 0, 0, undefined, 0.85, 1.0);
  assert.ok(Math.abs(adsIdle.posX) < Math.abs(restA.posX) * 0.4, 'ADS damps idle breath drift');
  assert.ok(Math.abs(steadyScope.posX) < Math.abs(adsIdle.posX) * 0.25, 'holding breath stabilizes sniper optic');
});

test('Milestone 4 regression: Velocity-stretched sparks, fuel/frag blast scorch scales, and vent cadence', () => {
  // 1. Directional sparks stretch smoothly with particle velocity while non-streak particles stay unstretched
  assert.equal(computeImpactSparkStretch(6, 4, 2, false), 1);
  assert.equal(computeImpactSparkStretch(0, 0, 0, true), 1);
  const slowSpark = computeImpactSparkStretch(1.5, 0.5, 0.5, true);
  const fastSpark = computeImpactSparkStretch(8, 5, 4, true);
  assert.ok(slowSpark > 1.2 && fastSpark > slowSpark && fastSpark <= 5.2);

  // 2. Blast scorch decals scale proportionally to blast radius and emphasize fuel drums
  const fragScale = computeBlastScorchScale(8.5, false);
  const drumScale = computeBlastScorchScale(8.5, true);
  assert.ok(fragScale >= 10 && drumScale > fragScale);
  assert.ok(computeBlastScorchScale(Number.NaN, false) > 0);

  // 3. Localized vent accumulator emits reliably on fixed intervals without drift overflow
  const t1 = stepLocalizedVentEmission(0.12, 0.08, 0.34);
  assert.equal(t1.shouldEmit, false);
  assert.ok(Math.abs(t1.nextTimer - 0.2) < 1e-6);

  const t2 = stepLocalizedVentEmission(t1.nextTimer, 0.16, 0.34);
  assert.equal(t2.shouldEmit, true);
  assert.ok(t2.nextTimer >= 0 && t2.nextTimer < 0.05);
});

test('Milestone 5 regression: Adaptive post-FX tier scales GTAO gracefully under load and recovers cleanly', () => {
  const swState = createAdaptivePostFxState();
  const swStep = stepAdaptivePostFxTier(swState, 40, 0.72, 'cinematic', true, 0.1);
  assert.equal(swStep.tier, 0);

  const balState = createAdaptivePostFxState();
  const balStep = stepAdaptivePostFxTier(balState, 35, 0.65, 'balanced', false, 0.1);
  assert.equal(balStep.tier, 0);
  assert.equal(getAdaptiveGtaoConfig('balanced', 0).enabled, false);

  // Full fidelity stays intact until DPR has already scaled <= 0.8 and frame time > 25.5ms
  const hwState = createAdaptivePostFxState();
  assert.equal(stepAdaptivePostFxTier(hwState, 27, 0.9, 'cinematic', false, 0.1).tier, 0);
  const t1 = stepAdaptivePostFxTier(hwState, 27, 0.8, 'cinematic', false, 0.1);
  assert.equal(t1.changed, true);
  assert.equal(t1.tier, 1);
  assert.deepEqual(getAdaptiveGtaoConfig('cinematic', 1), { enabled: true, samples: 8 });
  assert.deepEqual(getAdaptiveGtaoConfig('ultra', 1), { enabled: true, samples: 6 });

  // Cooldown prevents instant jump from tier 1 -> tier 2 within same frame
  assert.equal(stepAdaptivePostFxTier(hwState, 34, 0.65, 'cinematic', false, 0.1).tier, 1);

  // After cooldown under severe GPU load, steps to tier 2 (AO off while bloom & grading stay alive)
  for (let i = 0; i < 25; i++) {
    stepAdaptivePostFxTier(hwState, 33, 0.65, 'cinematic', false, 0.1);
  }
  assert.equal(hwState.tier, 2);
  assert.deepEqual(getAdaptiveGtaoConfig('cinematic', 2), { enabled: false, samples: 0 });

  // Under sustained headroom (< 15.2ms and >= 0.9 DPR), recovers cleanly 2 -> 1 -> 0
  for (let i = 0; i < 120; i++) {
    stepAdaptivePostFxTier(hwState, 12.5, 0.95, 'cinematic', false, 0.1);
  }
  assert.equal(hwState.tier, 0);
  assert.deepEqual(getAdaptiveGtaoConfig('cinematic', 0), { enabled: true, samples: 16 });
});

test('Audio soft-clipping and gain sanitization guard against harsh digital clipping and invalid numbers', () => {
  assert.equal(softClipAudioSample(0), 0);
  assert.equal(softClipAudioSample(Number.NaN), 0);
  assert.equal(softClipAudioSample(Infinity, 1.5), 0);

  const posLow = softClipAudioSample(0.25, 1.2);
  const posHigh = softClipAudioSample(2.5, 1.2);
  const negHigh = softClipAudioSample(-2.5, 1.2);
  assert.ok(posLow > 0 && posLow < posHigh);
  assert.ok(posHigh > 0.9 && posHigh <= 1.0);
  assert.ok(Math.abs(posHigh + negHigh) < 1e-6, 'soft clip maintains odd symmetry');

  assert.equal(sanitizeAudioGain(Number.NaN), 0);
  assert.equal(sanitizeAudioGain(-0.4), 0);
  assert.equal(sanitizeAudioGain(0.45, 0.8), 0.45);
  assert.equal(sanitizeAudioGain(1.7, 0.8), 0.8);
});

test('Movement response rates prioritize crisp counter-strafing, stopping, and smooth stair eye smoothing', () => {
  const startRate = computeMovementResponseRate({
    isGrounded: true,
    hasMoveInput: true,
    velX: 0,
    velZ: 0,
    wishX: 1,
    wishZ: 0,
  });
  const counterStrafeRate = computeMovementResponseRate({
    isGrounded: true,
    hasMoveInput: true,
    velX: 5.2,
    velZ: 0,
    wishX: -1,
    wishZ: 0,
  });
  const stopRate = computeMovementResponseRate({
    isGrounded: true,
    hasMoveInput: false,
    velX: 4.5,
    velZ: 0,
    wishX: 0,
    wishZ: 0,
  });
  const airSteerRate = computeMovementResponseRate({
    isGrounded: false,
    hasMoveInput: true,
    velX: 0,
    velZ: 5,
    wishX: 1,
    wishZ: 0,
  });
  const airCoastRate = computeMovementResponseRate({
    isGrounded: false,
    hasMoveInput: false,
    velX: 0,
    velZ: 5,
    wishX: 0,
    wishZ: 0,
  });

  assert.ok(counterStrafeRate > stopRate && stopRate > startRate);
  assert.ok(airSteerRate > airCoastRate && airSteerRate >= 6);

  // Stair step-up produces opposing negative camera offset clamped within safe bounds
  const upOffset = stepStairSmoothingOffset(0, 0.24, true);
  assert.ok(Math.abs(upOffset + 0.24) < 1e-6);

  // Descending a tread produces positive offset
  const downOffset = stepStairSmoothingOffset(0, -0.22, true);
  assert.ok(Math.abs(downOffset - 0.22) < 1e-6);

  // Large drops or disabled smoothing ignore delta and preserve clamp
  assert.equal(stepStairSmoothingOffset(0.1, -1.2, true), 0.1);
  assert.equal(stepStairSmoothingOffset(0.1, 0.2, false), 0.1);
  assert.equal(stepStairSmoothingOffset(-0.35, 0.25, true), -0.45);
});

test('Anti-bloom lighting regression keeps hardware bloom subtle so static lamps never strobe', () => {
  const hwUltra = getQualityPresetConfig('ultra', false);
  const hwCin = getQualityPresetConfig('cinematic', false);
  assert.ok(hwUltra.bloomStrength <= 0.08);
  assert.ok(hwCin.bloomStrength <= 0.11);
  assert.ok(hwCin.exposure <= 1.05);
});

test('HDR environment soft clamping suppresses specular sun spikes while keeping midtones linear', () => {
  assert.equal(softClampHdrChannel(Number.NaN), 0);
  assert.equal(softClampHdrChannel(Infinity), 0);
  assert.equal(softClampHdrChannel(-0.5), 0);
  assert.equal(softClampHdrChannel(1.25), 1.25);
  assert.equal(softClampHdrChannel(2.4), 2.4);
  const sunPeak = softClampHdrChannel(41.25);
  assert.ok(sunPeak > 2.4 && sunPeak < 3.5);
});

test('NavGrid 2.5D A* routes around solid walls, ascends elevated platforms, and updates dynamically on doors/crates', () => {
  const colliders: ColliderBox[] = [
    {
      id: 'baffle_wall',
      minX: -6,
      minY: 0,
      minZ: -0.6,
      maxX: 6,
      maxY: 3.0,
      maxZ: 0.6,
      material: 'concrete',
      blocksMovement: true,
      blocksBullets: true,
    },
    {
      id: 'elevated_deck',
      minX: 12,
      minY: 0,
      minZ: -4,
      maxX: 20,
      maxY: 2.0,
      maxZ: 4,
      material: 'metal',
      blocksMovement: true,
      blocksBullets: true,
    },
    {
      id: 'deck_step_1',
      minX: 10,
      minY: 0,
      minZ: -1.5,
      maxX: 12,
      maxY: 1.0,
      maxZ: 1.5,
      material: 'metal',
      blocksMovement: true,
      blocksBullets: true,
    },
    {
      id: 'doorway_gate',
      minX: -1.2,
      minY: 0,
      minZ: 9.4,
      maxX: 1.2,
      maxY: 2.6,
      maxZ: 10.4,
      material: 'metal',
      blocksMovement: true,
      blocksBullets: true,
      doorId: 'door_blast_1',
    },
  ];

  const grid = new NavGrid(colliders, 28, 1.6);
  const detour = grid.findPath(0, 0, -6, 0, 0, 6);
  assert.ok(detour.length >= 3, 'A* must detour around baffle wall');
  for (const wp of detour) {
    assert.ok(
      !(wp.x >= -6 && wp.x <= 6 && wp.z >= -0.6 && wp.z <= 0.6),
      'detour waypoint must not cut through solid wall',
    );
  }

  // Dynamic open door removes closedDoorCost penalty and routes cleanly through doorway
  const closedRoute = grid.findPath(0, 0, 6, 0, 0, 14, { closedDoorCost: 50 });
  const openRoute = grid.findPath(0, 0, 6, 0, 0, 14, {
    openDoorIds: new Set(['door_blast_1']),
    closedDoorCost: 50,
  });
  assert.ok(openRoute.length >= 2 && closedRoute.length >= 2);
  const elevatedPath = grid.findPath(7, 0, 0, 16, 2.0, 0);
  assert.ok(elevatedPath[elevatedPath.length - 1].y >= 1.8, 'path climbs multi-floor step onto deck');
});

test('Posture-accurate hit spheres lower crouched heads and enemy weapon damage attenuates with distance', () => {
  const standing = computeEnemyHitSpheres({
    x: 0,
    y: 0,
    z: 0,
    archetype: 'rifleman',
    isCrouching: false,
  });
  const crouched = computeEnemyHitSpheres({
    x: 0,
    y: 0,
    z: 0,
    archetype: 'rifleman',
    isCrouching: true,
  });
  const standHead = standing.find((s) => s.zone === 'head')!;
  const crouchHead = crouched.find((s) => s.zone === 'head')!;
  assert.ok(crouchHead.cy < standHead.cy - 0.45, 'crouching enemy drops head sphere behind cover');

  const drone = computeEnemyHitSpheres({
    x: 2,
    y: 3.0,
    z: -4,
    archetype: 'drone',
    isCrouching: false,
  });
  assert.equal(drone.length, 1);
  assert.equal(drone[0].zone, 'torso');

  // Shotgun drops off steeply beyond 25m whereas sniper retains high damage
  const sgClose = computeEnemyWeaponDamage('shotgun', 4);
  const sgFar = computeEnemyWeaponDamage('shotgun', 28);
  const snpFar = computeEnemyWeaponDamage('sniper', 50);
  assert.ok(sgClose > sgFar * 3);
  assert.ok(snpFar > sgFar * 4);
});

test('Audio wall occlusion counts intervening concrete/metal walls and detects warehouse zone', () => {
  const wallA: ColliderBox = {
    id: 'wA',
    minX: -4,
    minY: 0,
    minZ: 4,
    maxX: 4,
    maxY: 4,
    maxZ: 5,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };
  const wallB: ColliderBox = {
    id: 'wB',
    minX: -4,
    minY: 0,
    minZ: 10,
    maxX: 4,
    maxY: 4,
    maxZ: 11,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
  };
  assert.equal(countOccludingWalls(0, 1.5, 0, 0, 1.5, 2, [wallA, wallB]), 0);
  assert.equal(countOccludingWalls(0, 1.5, 0, 0, 1.5, 8, [wallA, wallB]), 1);
  assert.equal(countOccludingWalls(0, 1.5, 0, 0, 1.5, 14, [wallA, wallB]), 2);

  const zeroWallGain = computeWallOcclusionFactor(0, true);
  const oneWallGain = computeWallOcclusionFactor(1, true);
  const twoWallOutZoneGain = computeWallOcclusionFactor(2, false);
  assert.equal(zeroWallGain, 1.0);
  assert.ok(oneWallGain < 0.65 && twoWallOutZoneGain < oneWallGain);
  assert.equal(isPointInWarehouseBounds(36, 4), true);
  assert.equal(isPointInWarehouseBounds(0, 40), false);
});

test('Weapon loadout mods, optical ADS sensitivity scaling, and downward recoil compensation clamping behave accurately', () => {
  const suppressedExt = resolveModifiedWeaponSpec('ar', {
    ar: { optic: 'acog', barrel: 'suppressor', magazine: 'extended' },
  });
  const baseSpec = WEAPON_SPECS.ar;
  assert.equal(suppressedExt.suppressed, true);
  assert.equal(suppressedExt.aiAlertRadius, 15);
  assert.ok(suppressedExt.magSize > baseSpec.magSize);
  assert.ok(suppressedExt.adsFov < baseSpec.adsFov);

  const customLoadout = createInitialLoadout({
    ar: { optic: 'acog', barrel: 'suppressor', magazine: 'extended' },
  });
  assert.equal(customLoadout[0].mag, suppressedExt.magSize);
  assert.equal(customLoadout[0].reserve, suppressedExt.reserveMax);

  // Tangent optical ADS sensitivity scaling slows aim proportionally to zoom
  const hipRatio = computeOpticalAdsSensitivityScale(78, 78);
  const acogRatio = computeOpticalAdsSensitivityScale(78, 38);
  const sniperRatio = computeOpticalAdsSensitivityScale(78, 22);
  assert.equal(hipRatio, 1.0);
  assert.ok(acogRatio > 0.35 && acogRatio < 0.6);
  assert.ok(sniperRatio < acogRatio);

  // Recoil recovery pauses during delay then clamps against manual downward mouse compensation
  const delayed = computeRecoilResetStep({
    recoilPitch: 0.08,
    recoilYaw: 0.02,
    recoveryRate: 0.25,
    recoveryDelayRemaining: 0.14,
    manualCompensationPitch: 0.05,
    dt: 0.05,
  });
  assert.equal(delayed.recoilPitch, 0.08);
  assert.ok(delayed.recoveryDelayRemaining > 0.08);

  const clampedRecovery = computeRecoilResetStep({
    recoilPitch: 0.08,
    recoilYaw: 0.02,
    recoveryRate: 6.0,
    recoveryDelayRemaining: 0,
    manualCompensationPitch: 0.06,
    dt: 0.1,
  });
  const unclampedRecovery = computeRecoilResetStep({
    recoilPitch: 0.08,
    recoilYaw: 0.02,
    recoveryRate: 6.0,
    recoveryDelayRemaining: 0,
    manualCompensationPitch: 0,
    dt: 0.1,
  });
  assert.ok(
    clampedRecovery.recoilPitch > unclampedRecovery.recoilPitch,
    'manual downward mouse pull resists automatic downward snapback',
  );
});

test('Stage 1 audio & ballistics: terrain ground surface, doorway portal reverb blending, and stamina breathing cadence', () => {
  // 1. Terrain surface elevation, normal, and material
  const pad = computeTerrainSurfaceAt(0, 0);
  assert.equal(pad.heightY, 0.02);
  assert.equal(pad.ny, 1);
  assert.equal(pad.material, 'concrete');

  const ridge = computeTerrainSurfaceAt(108, 104);
  assert.equal(ridge.material, 'dirt');
  assert.ok(ridge.heightY > 1.0, `outer perimeter ridge should rise above compound floor, got ${ridge.heightY}`);
  const normalLen = Math.hypot(ridge.nx, ridge.ny, ridge.nz);
  assert.ok(Math.abs(normalLen - 1) < 1e-4, 'terrain normal must be unit normalized');
  assert.ok(ridge.ny > 0.2 && ridge.ny < 1.0, 'sloped perimeter ridge must have tilted normal');

  // 2. Doorway reverb portaling blends smoothly across open warehouse bays and blast door
  const deepOutside = computeDoorwayPortalState(0, 32, -8, 18, 0);
  assert.equal(deepOutside.warehouseBlend, 0);
  assert.equal(deepOutside.courtyardSend, 1);
  assert.equal(deepOutside.warehouseSend, 0);

  const deepInside = computeDoorwayPortalState(46, 0, 38, -4, 0);
  assert.equal(deepInside.warehouseBlend, 1);
  assert.equal(deepInside.warehouseSend, 1);
  assert.ok(deepInside.courtyardSend < 0.3);

  const southThreshold = computeDoorwayPortalState(34, 21.8, 34, 21.8, 0);
  assert.ok(
    southThreshold.warehouseBlend > 0.35 && southThreshold.warehouseBlend < 0.65,
    `south loading bay threshold should blend around 0.5, got ${southThreshold.warehouseBlend}`,
  );

  const doorClosedOutside = computeDoorwayPortalState(20.6, -1.2, 24.0, -1.2, 0);
  const doorOpenOutside = computeDoorwayPortalState(20.6, -1.2, 24.0, -1.2, 1);
  assert.ok(
    doorOpenOutside.listenerBlend > doorClosedOutside.listenerBlend,
    'opening west blast door widens acoustic portal bleed outside',
  );

  // 3. Stamina breathing cadence & exhaustion gasp threshold
  const rested = computeStaminaBreathingState(85, true, false);
  assert.equal(rested.shouldBreathe, false);
  const holdingBreath = computeStaminaBreathingState(18, false, true);
  assert.equal(holdingBreath.shouldBreathe, false);

  const fatigued = computeStaminaBreathingState(28, true, false);
  assert.equal(fatigued.shouldBreathe, true);
  assert.equal(fatigued.isGasp, false);

  const exhausted = computeStaminaBreathingState(8, false, false);
  assert.equal(exhausted.shouldBreathe, true);
  assert.equal(exhausted.isGasp, true);
  assert.ok(exhausted.intensity > fatigued.intensity);
  assert.ok(exhausted.intervalSec < fatigued.intervalSec);
});

test('Stage 2 physics: rotated OBB door colliders block cleanly when closed, deflect mid-swing, and clear doorway when open', () => {
  const hingeX = 22.4;
  const hingeZ = -2.4;
  const doorWidth = 2.4;
  const doorThickness = 0.14;
  const makeDoorCollider = (yawRad: number) => {
    const b = computeRotatedObbBounds(
      hingeX,
      0,
      2.6,
      hingeZ,
      0,
      doorWidth * 0.5,
      doorThickness * 0.5,
      doorWidth * 0.5,
      yawRad,
    );
    return {
      id: 'door_blast_0',
      minX: b.minX,
      minY: b.minY,
      minZ: b.minZ,
      maxX: b.maxX,
      maxY: b.maxY,
      maxZ: b.maxZ,
      obb: b.obb,
      blocksMovement: true,
      blocksBullets: true,
      material: 'metal' as const,
    };
  };

  // 1. Closed (yaw = 0): door blocks doorway center (x = hingeX, z = hingeZ + 1.2)
  const closedDoor = makeDoorCollider(0);
  const closedRay = raycastBoxes(hingeX - 4, 1.3, hingeZ + 1.2, 1, 0, 0, 10, [closedDoor]);
  assert.ok(closedRay !== null, 'closed blast door must stop bullets across doorway');
  assert.ok(Math.abs(closedRay.normalX + 1) < 1e-4);
  assert.equal(countOccludingWalls(hingeX - 3, 1.3, hingeZ + 1.2, hingeX + 3, 1.3, hingeZ + 1.2, [closedDoor]), 1);

  // 2. Mid-swing (yaw = -0.85 rad): doorway center is clear at far side while rotated leaf returns rotated normal
  const midDoor = makeDoorCollider(-0.85);
  const clearGapRay = raycastBoxes(hingeX - 4, 1.3, hingeZ + 2.1, 1, 0, 0, 10, [midDoor]);
  assert.equal(clearGapRay, null, 'ray past swung tip of mid-open door must not hit phantom enclosing AABB');

  const leafCenterX = midDoor.obb.cx;
  const leafCenterZ = midDoor.obb.cz;
  const angledRay = raycastBoxes(leafCenterX, 1.3, leafCenterZ + 3, 0, 0, -1, 10, [midDoor]);
  assert.ok(angledRay !== null, 'ray aimed at rotated leaf center must intersect OBB');
  const normMag = Math.hypot(angledRay.normalX, angledRay.normalY, angledRay.normalZ);
  assert.ok(Math.abs(normMag - 1) < 1e-4, 'OBB ray hit normal must be normalized');
  assert.ok(
    Math.abs(angledRay.normalX) > 0.3 && Math.abs(angledRay.normalZ) > 0.3,
    'rotated door normal must tilt along blade orientation',
  );

  // Capsule sliding right along empty corner inside AABB but outside OBB should remain unpushed
  const cornerClearPos = { x: hingeX + 0.35, y: 0, z: hingeZ + 2.1 };
  const beforeX = cornerClearPos.x;
  resolveCapsuleXZ(cornerClearPos, 0.32, 1.75, [midDoor]);
  assert.ok(Math.abs(cornerClearPos.x - beforeX) < 1e-5, 'capsule outside rotated OBB blade should not be pushed');

  // 3. Fully open (yaw = -Math.PI * 0.56): doorway walkable & acoustically open
  const openDoor = makeDoorCollider(-Math.PI * 0.56);
  const walkPos = { x: hingeX, y: 0, z: hingeZ + 1.2 };
  resolveCapsuleXZ(walkPos, 0.38, 1.75, [openDoor]);
  assert.equal(walkPos.x, hingeX);
  assert.equal(walkPos.z, hingeZ + 1.2);
  assert.equal(countOccludingWalls(hingeX - 3, 1.3, hingeZ + 1.2, hingeX + 3, 1.3, hingeZ + 1.2, [openDoor]), 0);
});

test('Stage 2 hitboxes: analytic capsule raycasts, between-the-legs misses, crouch lowering, and drone optic weakpoint', () => {
  // Direct cylinder side hit and cap hit
  const sideHit = raycastCapsule(0, 1.0, 5, 0, 0, -1, 0, 0.5, 0, 0, 1.5, 0, 0.25, 20);
  assert.ok(sideHit !== null && Math.abs(sideHit - 4.75) < 1e-4, `expected 4.75, got ${sideHit}`);

  const topCapHit = raycastCapsule(0, 3.0, 0, 0, -1, 0, 0, 0.5, 0, 0, 1.5, 0, 0.25, 20);
  assert.ok(topCapHit !== null && Math.abs(topCapHit - 1.25) < 1e-4, `expected 1.25, got ${topCapHit}`);

  const nearMiss = raycastCapsule(0.32, 1.0, 5, 0, 0, -1, 0, 0.5, 0, 0, 1.5, 0, 0.25, 20);
  assert.equal(nearMiss, null);

  // Standing enemy has anatomical gaps between legs & around neck compared to coarse bounding boxes
  const standingCaps = computeEnemyHitCapsules({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    archetype: 'rifleman',
    isCrouching: false,
  });
  assert.equal(standingCaps.length, 6);
  assert.equal(standingCaps[0].zone, 'head');

  let hitBetweenLegs = false;
  for (const cap of standingCaps) {
    if (raycastCapsule(0, 0.35, 6, 0, 0, -1, cap.ax, cap.ay, cap.az, cap.bx, cap.by, cap.bz, cap.radius, 20) !== null) {
      hitBetweenLegs = true;
    }
  }
  assert.equal(hitBetweenLegs, false, 'shot strictly between separated leg capsules must miss');

  // Crouched enemy lowers head capsule behind 1.25m waist cover
  const crouchedCaps = computeEnemyHitCapsules({
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    archetype: 'rifleman',
    isCrouching: true,
  });
  assert.ok(crouchedCaps[0].by < 1.35, 'crouching lowers head capsule top below chest wall');
  const highStandingShotHitsCrouchedHead = raycastCapsule(
    0,
    1.62,
    6,
    0,
    0,
    -1,
    crouchedCaps[0].ax,
    crouchedCaps[0].ay,
    crouchedCaps[0].az,
    crouchedCaps[0].bx,
    crouchedCaps[0].by,
    crouchedCaps[0].bz,
    crouchedCaps[0].radius,
    20,
  );
  assert.equal(highStandingShotHitsCrouchedHead, null);

  // Drone optic eye capsule acts as front head weakpoint
  const droneCaps = computeEnemyHitCapsules({
    x: 0,
    y: 1.4,
    z: 0,
    yaw: 0,
    archetype: 'drone',
    isCrouching: false,
  });
  assert.equal(droneCaps.length, 2);
  assert.equal(droneCaps[1].zone, 'head');
  const opticHit = raycastCapsule(
    0,
    1.76,
    -4,
    0,
    0,
    1,
    droneCaps[1].ax,
    droneCaps[1].ay,
    droneCaps[1].az,
    droneCaps[1].bx,
    droneCaps[1].by,
    droneCaps[1].bz,
    droneCaps[1].radius,
    20,
  );
  assert.ok(opticHit !== null, 'frontal shot into drone optic capsule hits head weakpoint');
});

test('Stage 2 physics: Verlet ragdoll preserves skeleton constraints, collides with walls/platforms, and settles', () => {
  const pose = buildDefaultRagdollPose(0, 0, 0, 0, 1);
  const ragdoll = createRagdollFromPose(pose, {
    dirX: 0,
    dirY: 0.1,
    dirZ: -1,
    strength: 7.5,
    hitZone: 'head',
    seed: 3,
  });

  const wallCollider = {
    id: 'back_wall',
    minX: -5,
    minY: 0,
    minZ: -1.4,
    maxX: 5,
    maxY: 4,
    maxZ: -1.0,
    blocksMovement: true,
    blocksBullets: true,
    material: 'concrete' as const,
  };

  // Step 1: initial headshot kick drives head strongly backward before pelvis
  stepRagdoll(ragdoll, 1 / 60, [wallCollider], () => 0);
  const headZAfterKick = ragdoll.nodes[RagdollNodeId.Head].z;
  const pelvisZAfterKick = ragdoll.nodes[RagdollNodeId.Pelvis].z;
  assert.ok(headZAfterKick < pelvisZAfterKick, 'headshot impulse should snap head node back relative to pelvis');

  // Step 2: simulate collapse & settle onto ground without piercing floor or back wall
  for (let i = 0; i < 220; i++) {
    stepRagdoll(ragdoll, 1 / 60, [wallCollider], () => 0);
  }

  assert.equal(ragdoll.settled, true, 'ragdoll should come to rest cleanly within ~3.5s');

  for (const node of ragdoll.nodes) {
    assert.ok(node.y >= node.radius - 1e-4, `ragdoll node clipped below floor: y=${node.y}`);
    assert.ok(
      node.z >= wallCollider.maxZ + node.radius - 0.06,
      `ragdoll node penetrated wall: z=${node.z}, wall maxZ=${wallCollider.maxZ}`,
    );
  }

  // Spine length remains tightly constrained to rest distance
  const pelvis = ragdoll.nodes[RagdollNodeId.Pelvis];
  const chest = ragdoll.nodes[RagdollNodeId.Chest];
  const spineDist = Math.hypot(chest.x - pelvis.x, chest.y - pelvis.y, chest.z - pelvis.z);
  const spineRest = ragdoll.constraints[0].restLen;
  assert.ok(
    Math.abs(spineDist - spineRest) < 0.08,
    `spine constraint drifted excessively: ${spineDist} vs ${spineRest}`,
  );

  // Elevated platform ragdoll settles onto platform top rather than falling through to y = 0
  const deckCollider = {
    id: 'upper_deck',
    minX: -4,
    minY: 0,
    minZ: -4,
    maxX: 4,
    maxY: 2.2,
    maxZ: 4,
    blocksMovement: true,
    blocksBullets: true,
    material: 'metal' as const,
  };
  const deckPose = buildDefaultRagdollPose(0, 2.2, 0, 0, 1);
  const deckRagdoll = createRagdollFromPose(deckPose, {
    dirX: 1,
    dirY: 0.1,
    dirZ: 0,
    strength: 3.5,
    hitZone: 'torso',
  });
  for (let i = 0; i < 200; i++) {
    stepRagdoll(deckRagdoll, 1 / 60, [deckCollider], () => 0);
  }
  assert.ok(deckRagdoll.nodes[RagdollNodeId.Pelvis].y >= 2.2, 'ragdoll on deck must remain above deck surface');
});

test('Stage 2 physics: rigid debris bounces off OBB walls and floors before settling', () => {
  const obbBounds = computeRotatedObbBounds(0, 0, 3, -1.5, 0, 0, 2.0, 0.25, 0.45);
  const obbWall = {
    id: 'angled_wall',
    minX: obbBounds.minX,
    minY: obbBounds.minY,
    minZ: obbBounds.minZ,
    maxX: obbBounds.maxX,
    maxY: obbBounds.maxY,
    maxZ: obbBounds.maxZ,
    obb: obbBounds.obb,
    blocksMovement: true,
    blocksBullets: true,
    material: 'metal' as const,
  };

  const chunk: RigidDebrisChunk = {
    x: 0,
    y: 1.2,
    z: -0.6,
    vx: 0,
    vy: 1.5,
    vz: -8.0,
    rx: 0.2,
    ry: 0.4,
    rz: -0.3,
    vrx: 6,
    vry: 4,
    vrz: -5,
    halfRadius: 0.12,
    halfThicknessY: 0.05,
    gravity: 22,
    bounce: 0.45,
    friction: 0.7,
    settled: false,
  };

  let reflectedForward = false;
  for (let i = 0; i < 160; i++) {
    stepRigidDebrisChunk(chunk, 1 / 60, [obbWall], 0);
    if (chunk.vz > 0.5) {
      reflectedForward = true;
    }
  }

  assert.equal(reflectedForward, true, 'debris flying into angled OBB wall must bounce back');
  assert.equal(chunk.settled, true, 'debris should settle cleanly on ground');
  assert.ok(Math.abs(chunk.y - chunk.halfThicknessY) < 1e-4, 'settled debris rests flush on terrain');
});

test('Stage 3 graphics: computeInteriorAtmosphereState swaps probe cleanly inside East Warehouse without roof bleed', () => {
  const outdoor = computeInteriorAtmosphereState(0, 1.6, 40, 0);
  assert.equal(outdoor.interiorBlend, 0);
  assert.equal(outdoor.useWarehouseProbe, false);
  assert.equal(outdoor.hemiIntensityScale, 1);
  assert.equal(outdoor.fogDensityScale, 1);

  const doorwayEdge = computeInteriorAtmosphereState(22.2, 1.6, -1.2, 0.8);
  assert.ok(doorwayEdge.interiorBlend > 0.3 && doorwayEdge.interiorBlend < 0.7, 'doorway should smoothly blend near 0.5');
  assert.ok(doorwayEdge.envIntensityScale >= 0.55 && doorwayEdge.envIntensityScale <= 1.0);

  const interior = computeInteriorAtmosphereState(38, 1.6, 0, 0);
  assert.equal(interior.useWarehouseProbe, true);
  assert.ok(interior.interiorBlend >= 0.9);
  assert.ok(interior.hemiIntensityScale < 0.6, 'interior ceiling damps outdoor sky hemi');
  assert.ok(interior.fogDensityScale < 0.9, 'interior fog softens slightly indoors');

  const rooftop = computeInteriorAtmosphereState(38, 7.6, 0, 0);
  assert.equal(rooftop.interiorBlend, 0, 'rooftop above y >= 7.1 must remain outdoors');
  assert.equal(rooftop.useWarehouseProbe, false);
  assert.equal(rooftop.hemiIntensityScale, 1);
});

test('Stage 3 graphics: resolveBloodSplatterProjection maps exit wall hits, floor pools, ignores glass, and obeys bloodIntensity', () => {
  const concreteWall = {
    id: 'back_wall',
    minX: -4,
    minY: 0,
    minZ: 2.0,
    maxX: 4,
    maxY: 4,
    maxZ: 2.5,
    blocksMovement: true,
    blocksBullets: true,
    material: 'concrete' as const,
  };
  const glassPane = {
    ...concreteWall,
    id: 'window_glass',
    minZ: 1.5,
    maxZ: 1.6,
    material: 'glass' as const,
  };

  // Respects zero blood intensity
  assert.equal(resolveBloodSplatterProjection(0, 1.3, 0.8, 0, 0, 1, [concreteWall], 0), null);

  // Projects onto concrete wall within 2.6m behind target
  const wallSplatter = resolveBloodSplatterProjection(0, 1.3, 0.8, 0, 0, 1, [concreteWall], 1);
  assert.ok(wallSplatter !== null);
  assert.ok(Math.abs(wallSplatter.z - 2.0) < 1e-4);
  assert.equal(wallSplatter.nz, -1);
  assert.ok(wallSplatter.scale > 0.75);

  // Ignores glass collider and falls back to ground pool
  const glassFallback = resolveBloodSplatterProjection(0, 1.3, 0.8, 0, 0, 1, [glassPane], 1);
  assert.ok(glassFallback !== null);
  assert.equal(glassFallback.ny, 1);
  assert.equal(glassFallback.y, 0);

  // Open space far beyond 2.6m falls back to floor pool beneath trajectory
  const openFloor = resolveBloodSplatterProjection(0, 1.4, 0, 1, 0, 0, [], 1);
  assert.ok(openFloor !== null);
  assert.equal(openFloor.ny, 1);
  assert.ok(Math.abs(openFloor.x - 0.55) < 1e-4);

  // Mid-air hit > 1.85m above floor with no wall behind returns null
  assert.equal(resolveBloodSplatterProjection(0, 3.0, 0, 1, 0, 0, [], 1), null);
});

test('Stage 3 graphics: computeSmokeBillboardAlpha fades in cleanly and fades out to zero', () => {
  assert.equal(computeSmokeBillboardAlpha(0, 1.5), 0);
  const early = computeSmokeBillboardAlpha(0.1, 1.5);
  const peak = computeSmokeBillboardAlpha(0.25, 1.5);
  const late = computeSmokeBillboardAlpha(1.2, 1.5);
  assert.ok(early > 0 && early < peak);
  assert.ok(peak > late && late > 0);
  assert.equal(computeSmokeBillboardAlpha(1.5, 1.5), 0);
  assert.equal(computeSmokeBillboardAlpha(2.0, 1.5), 0);
});

test('Stage 4 movement: directional vaulting works sideways/diagonally, clearance blocks unsafe stand-up, and prone stabilizes weapons', () => {
  // 1. Directional vault clears low sandbag along movement direction even while camera aims parallel
  const barrier = {
    id: 'vault_sandbag',
    minX: -2.0,
    minY: 0,
    minZ: -2.2,
    maxX: 2.0,
    maxY: 0.92,
    maxZ: -1.65,
    blocksMovement: true,
    blocksBullets: true,
    material: 'dirt' as const,
  };
  // Player stands South of barrier facing East (+1, 0), strafing North (wish = 0, -1)
  const sidewaysVault = resolveDirectionalVaultTarget(
    { x: 0, y: 0, z: -1.1 },
    0,
    -1,
    1,
    0,
    [barrier],
  );
  assert.ok(sidewaysVault !== null, 'lateral strafe toward low barrier must trigger directional vault');
  assert.equal(sidewaysVault.isMantle, false);
  assert.ok(sidewaysVault.landZ < barrier.minZ, 'vault must land across barrier on far side');
  assert.ok(Math.abs((sidewaysVault.dirZ ?? 0) + 1) < 1e-4);

  // Diagonal vault across east-west wall also resolves valid far landing
  const diagVault = resolveDirectionalVaultTarget(
    { x: 0, y: 0, z: -1.1 },
    0.45,
    -0.89,
    1,
    0,
    [barrier],
  );
  assert.ok(diagVault !== null);
  assert.ok(diagVault.landX > 0 && diagVault.landZ < barrier.minZ);

  // 2. Overhead beam prevents rising into stand/crouch, while waist-high adjacent barrier does not block stand
  const lowBeam = {
    id: 'low_duct',
    minX: -1.5,
    minY: 0.85,
    minZ: -1.5,
    maxX: 1.5,
    maxY: 1.4,
    maxZ: 1.5,
    blocksMovement: true,
    blocksBullets: true,
    material: 'metal' as const,
  };
  assert.equal(hasStanceClearance({ x: 0, y: 0, z: 0 }, 'crouch', [lowBeam]), false);
  assert.equal(hasStanceClearance({ x: 0, y: 0, z: 0 }, 'stand', [lowBeam]), false);
  assert.equal(resolveSafePlayerStance({ x: 0, y: 0, z: 0 }, 'stand', [lowBeam]), 'prone');

  const highVent = {
    ...lowBeam,
    id: 'mid_beam',
    minY: 1.35,
    maxY: 1.85,
  };
  assert.equal(resolveSafePlayerStance({ x: 0, y: 0, z: 0 }, 'stand', [highVent]), 'crouch');

  // Waist barrier touching outside player's radius (minZ = -1.65 while player stands at z = -1.1) stays stand-safe
  assert.equal(resolveSafePlayerStance({ x: 0, y: 0, z: -1.1 }, 'stand', [barrier]), 'stand');

  // 3. Prone tightens weapon spread and reduces recoil/bloom more than crouching
  const standSpread = computeEffectiveSpread(WEAPON_SPECS.ar, {
    isAds: true,
    isCrouching: false,
    isProne: false,
    moveSpeedRatio: 0,
    recoilBloom: 0,
  });
  const crouchSpread = computeEffectiveSpread(WEAPON_SPECS.ar, {
    isAds: true,
    isCrouching: true,
    isProne: false,
    moveSpeedRatio: 0,
    recoilBloom: 0,
  });
  const proneSpread = computeEffectiveSpread(WEAPON_SPECS.ar, {
    isAds: true,
    isCrouching: false,
    isProne: true,
    moveSpeedRatio: 0,
    recoilBloom: 0,
  });
  assert.ok(proneSpread < crouchSpread && crouchSpread < standSpread);

  const crouchRecoil = computeRecoilStep(WEAPON_SPECS.ar, 1, true, true, 0.25, false);
  const proneRecoil = computeRecoilStep(WEAPON_SPECS.ar, 1, true, false, 0.25, true);
  assert.ok(proneRecoil.pitchKick < crouchRecoil.pitchKick);
  assert.ok(proneRecoil.bloomAdd < crouchRecoil.bloomAdd);

  // 4. Prone default & custom keybind persistence
  assert.equal(DEFAULT_KEYBINDS.prone, 'KeyZ');
  const rebound = resolveSettingsFromStorage(
    JSON.stringify({ keybinds: { prone: 'ControlLeft' } }),
    'balanced',
  );
  assert.equal(rebound.keybinds?.prone, 'ControlLeft');
});

test('Karachi Saddar: equirectangular 1:1 projection round-trips cleanly and OSM road/building dataset is intact', () => {
  const originLocal = latLonToLocalXZ(SADDAR_OSM_ORIGIN.lat, SADDAR_OSM_ORIGIN.lon);
  assert.equal(originLocal.x, 0);
  assert.equal(originLocal.z, 0);

  // Sample Preedy St & Talpur Rd Chowk coordinate (~42m south of Empress Market center)
  const testLat = 24.86172;
  const testLon = 67.02952;
  const local = latLonToLocalXZ(testLat, testLon);
  assert.ok(Math.abs(local.x) < 10 && local.z > 30 && local.z < 55);
  const back = localXZToLatLon(local.x, local.z);
  assert.ok(Math.abs(back.lat - testLat) < 1e-4);
  assert.ok(Math.abs(back.lon - testLon) < 1e-4);

  // Road ways & park coverage
  assert.ok(SADDAR_ROAD_WAYS.length >= 6);
  for (const road of SADDAR_ROAD_WAYS) {
    assert.ok(road.points.length >= 2, `road ${road.id} must have >= 2 polyline points`);
    assert.ok(road.widthM > 2 && road.sidewalkWidthM >= 0);
  }
  assert.ok(SADDAR_PARKS.some((p) => p.id === 'jahangir_park'));

  // Playable buildings inside ±108m must have non-overlapping XZ centers and valid footprint geometry
  const playable = SADDAR_BUILDINGS.filter((b) => b.role === 'playable_block');
  assert.ok(playable.length >= 6);
  for (let i = 0; i < playable.length; i++) {
    const a = playable[i];
    assert.ok(a.width >= 4 && a.depth >= 4 && a.levels >= 1);
    for (let j = i + 1; j < playable.length; j++) {
      const b = playable[j];
      const dist = Math.hypot(a.cx - b.cx, a.cz - b.cz);
      assert.ok(dist > 4, `playable buildings ${a.id} and ${b.id} overlap at centers`);
    }
  }
});

test('Karachi Saddar: shop signage contains readable English & Urdu text and provenance register includes ODbL', () => {
  assert.ok(KARACHI_SHOP_SIGNS.length >= 8);
  const arabicUrduRegex = /[\u0600-\u06FF]/;
  for (const sign of KARACHI_SHOP_SIGNS) {
    assert.ok(sign.english.trim().length > 4);
    assert.ok(arabicUrduRegex.test(sign.urdu), `sign ${sign.id} missing Urdu script`);
  }

  assert.ok(KARACHI_OSM_ATTRIBUTION.toLowerCase().includes('openstreetmap'));
  assert.ok(KARACHI_OSM_ATTRIBUTION.toUpperCase().includes('ODBL'));
  assert.ok(
    ASSET_LICENSE_REGISTER.some(
      (rec) => rec.mapScope === 'karachi_old_city' && rec.license.toUpperCase().includes('ODBL'),
    ),
  );
});

test('Karachi Saddar: map registry, 5 zones, flat street elevation, and 110m radar projection scale accurately', () => {
  const cfg = MAP_REGISTRY.karachi_old_city;
  assert.equal(cfg.playableHalfExtent, KARACHI_HALF_EXTENT);
  assert.equal(cfg.radarHalfExtent, KARACHI_RADAR_HALF_EXTENT);
  assert.equal(cfg.lightingProfile, 'karachi_late_afternoon');

  // Flat Saddar street level even past ±76m where Sector 09 desert terrain rises
  assert.equal(computeMapTerrainHeight('karachi_old_city', 0, 0), -0.02);
  assert.equal(computeMapTerrainHeight('karachi_old_city', 100, 100), -0.02);
  assert.ok(computeMapTerrainHeight('sector_09', 100, 100) > 1.0);

  // Zone classification across all 5 Karachi tactical zones
  assert.equal(resolveMapZone('karachi_old_city', 0, 0.5, 0).id, 'empress_courtyard');
  assert.equal(resolveMapZone('karachi_old_city', -28, 1.0, 0).id, 'arcade_gallery');
  assert.equal(resolveMapZone('karachi_old_city', -25, 0.5, -58).id, 'jahangir_edge');
  assert.equal(resolveMapZone('karachi_old_city', 24, 0.5, -42).id, 'preedy_corridor');
  assert.equal(resolveMapZone('karachi_old_city', -2, 0.5, 62).id, 'bazaar_lane');

  // Radar scaling keeps far south spawn inside [padding, viewportSize - padding]
  const radarSpawn = mapWorldToRadar(0, 86, 112, 6, KARACHI_RADAR_HALF_EXTENT);
  assert.ok(radarSpawn.ry > 56 && radarSpawn.ry < 106);
});

test('Karachi lighting: KARACHI_LOOK_BIBLE, NightHookRegistry transitions, and computeInteriorAtmosphereState work cleanly', () => {
  assert.ok(KARACHI_LOOK_BIBLE.sunIntensity > DUSK_LOOK_BIBLE.sunIntensity);
  assert.ok(KARACHI_LOOK_BIBLE.fogDensity < DUSK_LOOK_BIBLE.fogDensity);

  const nightHooks = new NightHookRegistry();
  const signMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: new THREE.Color(0x000000),
    emissiveIntensity: 0.1,
  });
  const streetLamp = new THREE.PointLight(0xffcb88, 0.2, 22);

  nightHooks.registerEmissive({
    material: signMat,
    dayIntensity: 0.15,
    nightIntensity: 1.45,
    dayColorHex: 0x332818,
    nightColorHex: 0xffc878,
  });
  nightHooks.registerPointLight(streetLamp, 0.0, 4.2);

  assert.equal(nightHooks.getRegisteredCount(), 2);
  assert.ok(Math.abs(signMat.emissiveIntensity - 0.15) < 1e-5);
  assert.equal(streetLamp.intensity, 0);

  nightHooks.setNightFactor(1);
  assert.ok(Math.abs(signMat.emissiveIntensity - 1.45) < 1e-5);
  assert.ok(Math.abs(streetLamp.intensity - 4.2) < 1e-5);

  nightHooks.setNightFactor(0);
  assert.ok(Math.abs(signMat.emissiveIntensity - 0.15) < 1e-5);
  assert.equal(streetLamp.intensity, 0);

  const courtyardAtmo = computeInteriorAtmosphereState(0, 1.6, 0, 0, 'karachi_old_city');
  assert.equal(courtyardAtmo.useWarehouseProbe, false);
  const arcadeAtmo = computeInteriorAtmosphereState(-26, 1.6, 0, 0, 'karachi_old_city');
  assert.ok(arcadeAtmo.interiorBlend >= courtyardAtmo.interiorBlend);
  signMat.dispose();
});

test('Karachi navigation: NavGrid handles angled Saddar OBB footprint over 108m map extent', () => {
  const obbBounds = computeRotatedObbBounds(18, 0, 10, 48, 0, 0, 12, 7, -0.05);
  const blockCollider: ColliderBox = {
    id: 'saddar_angled_block',
    minX: obbBounds.minX,
    minY: obbBounds.minY,
    minZ: obbBounds.minZ,
    maxX: obbBounds.maxX,
    maxY: obbBounds.maxY,
    maxZ: obbBounds.maxZ,
    obb: obbBounds.obb,
    blocksMovement: true,
    blocksBullets: true,
    material: 'concrete',
  };

  const nav = new NavGrid([blockCollider], KARACHI_HALF_EXTENT, 2.0);
  const insideFootprint = nav.nodes.some(
    (n) => n.y < 1 && Math.abs(n.x - 18) < 5.5 && Math.abs(n.z - 48) < 3.0,
  );
  assert.equal(insideFootprint, false, 'center of Saddar angled block must have no ground nav nodes');
  assert.notEqual(nav.findClosestNodeId(-2, 0, 86), -1, 'Talpur Rd south approach must be walkable');

  const path = nav.findPath(-2, 0, 86, 0, 0, 4);
  assert.ok(path.length >= 2, 'NavGrid should route from Talpur Rd spawn to Empress Courtyard across 108m grid');
});

test('Karachi OSM Vertical Slice: computeOsmAlignmentReport, rotated Empress Market transform, and enterable interiors verify 1:1', () => {
  const report = computeOsmAlignmentReport();
  assert.ok(report.rawNodeCount >= 900);
  assert.ok(report.rawWayCount >= 150);
  assert.ok(report.projectedBuildingsCount >= 30);
  assert.ok(report.projectedRoadsCount >= 12);
  assert.equal(report.maxBuildingCentroidDeviationM, 0);
  assert.equal(report.maxRoadVertexDeviationM, 0);
  assert.equal(report.allSourcesVerified, true);

  // Empress local-to-world rotation consistency & zone classification
  const upperRelay = empressLocalToWorld(0, -21);
  assert.ok(Math.abs(upperRelay.x - (EMPRESS_WORLD_TRANSFORM.cx - 21 * Math.sin(EMPRESS_WORLD_TRANSFORM.yawRad))) < 0.05);
  assert.equal(resolveMapZone('karachi_old_city', upperRelay.x, 4.6, upperRelay.z).id, 'arcade_gallery');
  const serviceGallery = empressLocalToWorld(16, 19.5);
  assert.equal(resolveMapZone('karachi_old_city', serviceGallery.x, 0.2, serviceGallery.z).id, 'arcade_gallery');

  // Both enterable tactical interiors have >= 2.6m minimum door clearance
  assert.equal(KARACHI_GAMEPLAY_OVERRIDES.enterableInteriors.length, 2);
  for (const intr of KARACHI_GAMEPLAY_OVERRIDES.enterableInteriors) {
    assert.ok(intr.minDoorWidthM >= 2.6);
  }
});

test('Karachi street traffic: stepTrafficBrakeState enforces obstacle hysteresis (<=6.5m brake, >7.5m release)', () => {
  assert.equal(stepTrafficBrakeState(false, Infinity), false);
  assert.equal(stepTrafficBrakeState(false, 7.0), false);
  assert.equal(stepTrafficBrakeState(false, 6.4), true);
  // Remains braked inside hysteresis band [6.5..7.5]
  assert.equal(stepTrafficBrakeState(true, 7.2), true);
  // Releases cleanly once clearance exceeds 7.5m
  assert.equal(stepTrafficBrakeState(true, 7.6), false);
  assert.equal(stepTrafficBrakeState(true, Infinity), false);
});

test('Perf pipeline: mergeStaticGroupByChunkAndMaterial batches 40m spatial chunks and culls off-frustum distant chunks', () => {
  const grp = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color: 0xcccccc });
  const positions: [number, number][] = [
    [0, 0],
    [4, 2],
    [90, 90],
    [-95, -95],
  ];
  const geos: THREE.BoxGeometry[] = [];
  for (const [x, z] of positions) {
    const g = new THREE.BoxGeometry(2, 2, 2);
    geos.push(g);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, 1, z);
    m.updateMatrixWorld(true);
    grp.add(m);
  }

  const res = mergeStaticGroupByChunkAndMaterial(grp, 40, true);
  assert.equal(res.originalStaticMeshes, 4);
  // Two boxes near (0,0) merge into 1 chunk; (90,90) and (-95,-95) get separate 40m chunks -> 3 total chunks
  assert.equal(res.chunks.length, 3);
  assert.equal(res.staticMergedBatches, 3);

  const updater = createChunkVisibilityUpdater(res.chunks, 120);
  const cam = new THREE.PerspectiveCamera(75, 1.6, 0.2, 300);
  cam.position.set(0, 2, 10);
  cam.lookAt(0, 1, 0);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  updater.updateVisibleChunks(cam);

  const stats = updater.getStats();
  assert.equal(stats.totalChunks, 3);
  assert.ok(stats.activeChunks < stats.totalChunks, `expected culling (<3), got ${stats.activeChunks}`);

  for (const g of res.mergedGeometries) g.dispose();
  mat.dispose();
});

test('StaticWorldBVH: rotated OBB colliders match raycastColliderInto 1:1 without AABB corner overhangs and route dynamic traffic colliders', () => {
  // Replicate rotated Gadhially Building near Talpur Rd spawn (62.5, 100.6)
  const bnd = computeRotatedObbBounds(76.22, 0, 12, 76.3, 0, 0, 17.95, 16.76, 2.0163);
  const rotatedBldg: ColliderBox = {
    id: 'bldg_gadhially',
    minX: bnd.minX,
    minY: bnd.minY,
    minZ: bnd.minZ,
    maxX: bnd.maxX,
    maxY: bnd.maxY,
    maxZ: bnd.maxZ,
    obb: bnd.obb,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  };
  const dynTraffic: ColliderBox = {
    id: 'veh_traffic_cng_rickshaw',
    minX: -1,
    minY: 0,
    minZ: -1,
    maxX: 1,
    maxY: 1.7,
    maxZ: 1,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
    isDynamic: true,
  };

  const bvh = new StaticWorldBVH([rotatedBldg, dynTraffic]);
  assert.equal(bvh.staticColliders.length, 1);
  assert.equal(bvh.dynamicColliders.length, 1);

  // Ray from Talpur Rd spawn (62.5, 1.4, 100.6) heading NW (yaw=0.52) passes through AABB overhang (z<=99.7)
  // in open street and MUST NOT trigger a false hit!
  const yaw = 0.52;
  const streetRay = bvh.raycastFirst(62.5, 1.4, 100.6, -Math.sin(yaw), 0, -Math.cos(yaw), 15.0);
  assert.equal(streetRay, null, 'open Talpur Rd sightline must not hit rotated building AABB overhang');

  // Direct ray aimed East straight into Gadhially Building face must hit cleanly
  const wallHit = bvh.raycastFirst(55.0, 2.0, 76.3, 1, 0, 0, 30.0);
  assert.ok(wallHit !== null && wallHit.distance > 0 && wallHit.collider.id === 'bldg_gadhially');

  // Parity check across 300 random rays
  const bench = benchmarkRaycastVsBvh([rotatedBldg], 300);
  assert.equal(bench.parityMismatches, 0);
  bvh.dispose();
});

test('Audio Phase 1: default settings disable suppression tinnitus and flashbang ringing while preserving lowpass muffle', () => {
  const defaults = createDefaultSettings('ultra');
  assert.equal(defaults.muted, false);
  assert.equal(defaults.suppressionTinnitusEnabled, false);
  assert.equal(defaults.flashbangRingEnabled, false);
  assert.deepEqual(defaults.audioBusVolumes, DEFAULT_AUDIO_BUS_VOLUMES);

  // Default suppression state keeps low-pass muffling active while keeping earRingGain strictly 0
  const muffleDefault = computeSuppressionMuffleState(0.92, false);
  assert.ok(muffleDefault.lowpassHz < 1200, `expected muffled lowpassHz, got ${muffleDefault.lowpassHz}`);
  assert.equal(muffleDefault.earRingGain, 0);

  // Opt-in tinnitus enables earRingGain only under heavy suppression (>0.45)
  const muffleOptInLow = computeSuppressionMuffleState(0.3, true);
  assert.equal(muffleOptInLow.earRingGain, 0);
  const muffleOptInHigh = computeSuppressionMuffleState(0.95, true);
  assert.ok(muffleOptInHigh.earRingGain > 0);
  assert.equal(muffleOptInHigh.lowpassHz, computeSuppressionMuffleState(0.95, false).lowpassHz);

  // Storage hydration preserves opt-in toggles and clamps bus volumes
  const hydrated = resolveSettingsFromStorage(
    JSON.stringify({
      muted: true,
      suppressionTinnitusEnabled: true,
      flashbangRingEnabled: true,
      audioBusVolumes: { weapons: 0.4, ui: 2.5, environment: -1 },
    }),
    'ultra',
  );
  assert.equal(hydrated.muted, true);
  assert.equal(hydrated.suppressionTinnitusEnabled, true);
  assert.equal(hydrated.flashbangRingEnabled, true);
  assert.equal(hydrated.audioBusVolumes?.weapons, 0.4);
  assert.equal(hydrated.audioBusVolumes?.ui, 1);
  assert.equal(hydrated.audioBusVolumes?.environment, 0);
});

test('Audio Phase 1: 8-bus routing enforces zero unintended minimum floors, full mute, and solo/mute isolation', () => {
  assert.equal(AUDIO_BUS_ORDER.length, 8);

  // When sfxVolume = 0, ALL SFX-derived buses including UI must hit exact 0 (no 0.15/0.25 floor)
  const zeroSfx = computeEffectiveBusGains({
    masterVolume: 0.8,
    sfxVolume: 0,
    musicVolume: 0.6,
    tinnitusAnyEnabled: true,
  });
  assert.equal(zeroSfx.master, 0.8);
  assert.equal(zeroSfx.weapons, 0);
  assert.equal(zeroSfx.playerFoley, 0);
  assert.equal(zeroSfx.environment, 0);
  assert.equal(zeroSfx.combatFx, 0);
  assert.equal(zeroSfx.ui, 0);
  assert.equal(zeroSfx.tinnitus, 0);
  assert.equal(zeroSfx.music, 0.6);

  // Global mute silences every bus including master
  const muted = computeEffectiveBusGains({
    masterVolume: 1,
    sfxVolume: 1,
    musicVolume: 1,
    globalMuted: true,
    tinnitusAnyEnabled: true,
  });
  for (const desc of AUDIO_BUS_ORDER) {
    assert.equal(muted[desc.id], 0, `expected ${desc.id} === 0 when muted`);
  }

  // Tinnitus bus stays 0 whenever both suppression & flashbang ringing are disabled
  const tinnitusDisabled = computeEffectiveBusGains({
    masterVolume: 1,
    sfxVolume: 1,
    musicVolume: 1,
    tinnitusAnyEnabled: false,
  });
  assert.equal(tinnitusDisabled.tinnitus, 0);
  assert.ok(tinnitusDisabled.weapons > 0);

  // Solo isolation silences every other child bus
  const soloWeapons = computeEffectiveBusGains({
    masterVolume: 0.9,
    sfxVolume: 0.8,
    musicVolume: 0.5,
    soloBus: 'weapons',
    tinnitusAnyEnabled: true,
  });
  assert.ok(soloWeapons.weapons > 0.7);
  assert.equal(soloWeapons.playerFoley, 0);
  assert.equal(soloWeapons.environment, 0);
  assert.equal(soloWeapons.combatFx, 0);
  assert.equal(soloWeapons.ui, 0);
  assert.equal(soloWeapons.music, 0);
  assert.equal(soloWeapons.tinnitus, 0);
});

test('Audio Phase 1: AUDIO_MANIFEST required assets exist on disk with non-zero bytes and declared CC0/PD/original licenses', () => {
  const publicRoot = path.resolve(process.cwd(), 'public');
  const entries = Object.entries(AUDIO_MANIFEST);
  assert.ok(entries.length >= 34);

  let requiredCount = 0;
  for (const [key, spec] of entries) {
    assert.ok(spec.license.length > 0, `${key} missing license`);
    assert.ok(spec.source.length > 0, `${key} missing source`);
    if (spec.required) {
      requiredCount++;
      const diskPath = path.join(publicRoot, spec.path.replace(/^\/+/, ''));
      assert.ok(fs.existsSync(diskPath), `required audio asset missing on disk: ${diskPath}`);
      const stat = fs.statSync(diskPath);
      assert.ok(stat.size > 256, `required audio asset unexpectedly small (${stat.size}B): ${diskPath}`);
    }
  }
  assert.ok(requiredCount >= 32, `expected >= 32 required audio files, found ${requiredCount}`);
});



