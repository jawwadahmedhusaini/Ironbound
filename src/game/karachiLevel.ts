import * as THREE from 'three';
import type { ColliderBox, CoverNode, QualityMode, SurfaceMaterial } from './types';
import type { MaterialLibrary } from './textures';
import type { PbrAssetLibrary } from './assetLoader';
import type { DestructibleProp, InteractiveDoor, LevelData, SupplyPickup } from './level';
import { KARACHI_HALF_EXTENT, computePropDensityPer10Sqm } from './levelLayout';
import { StaticWorldBVH } from './bvhRaycast';
import { computeRotatedObbBounds, registerStaticBvh, unregisterStaticBvh } from './physics';
import { createChunkVisibilityUpdater, mergeStaticGroupByChunkAndMaterial } from './perfPipeline';
import {
  createExtractionChopper,
  createFuelDrum,
  createWoodCrate,
} from './models';
import { createKarachiMaterialSet } from './karachiMaterials';
import { buildAllSaddarArchitecture } from './karachiArchitecture';
import { buildKarachiStreetDressing } from './karachiStreetDressing';
import { buildKarachiVehiclesAndStreetLife } from './karachiVehicles';
import { EMPRESS_WORLD_TRANSFORM, empressLocalToWorld } from './karachiOsmData';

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

export function buildKarachiLevel(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  sharedMats: MaterialLibrary,
  isSoftwareGl: boolean,
  quality: QualityMode,
): LevelData {
  const levelRoot = new THREE.Group();
  const staticWorldGroup = new THREE.Group();
  const dynamicWorldGroup = new THREE.Group();
  scene.add(levelRoot);
  levelRoot.add(dynamicWorldGroup);

  const karachiMats = createKarachiMaterialSet(renderer, isSoftwareGl);
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedMats: THREE.Material[] = [];

  const trackObjectGeometries = (root: THREE.Object3D) => {
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) ownedGeos.push(m.geometry);
    });
  };

  const colliders: ColliderBox[] = [];
  const coverNodes: CoverNode[] = [];
  const destructibles: DestructibleProp[] = [];
  const doors: InteractiveDoor[] = [];
  const pickups: SupplyPickup[] = [];
  let idSeq = 0;
  const nextId = (prefix: string) => `kh_${prefix}_${++idSeq}`;

  const addBoxCollider = (
    cx: number,
    cy: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    material: SurfaceMaterial,
    opts?: {
      blocksMovement?: boolean;
      blocksBullets?: boolean;
      destructibleId?: string;
    },
  ): ColliderBox => {
    const col: ColliderBox = {
      id: nextId('col'),
      minX: cx - w * 0.5,
      minY: cy - h * 0.5,
      minZ: cz - d * 0.5,
      maxX: cx + w * 0.5,
      maxY: cy + h * 0.5,
      maxZ: cz + d * 0.5,
      material,
      blocksMovement: opts?.blocksMovement ?? true,
      blocksBullets: opts?.blocksBullets ?? true,
      destructibleId: opts?.destructibleId,
    };
    colliders.push(col);
    return col;
  };

  // 1. Empress Market Quadrangle, 42.6m Clock Tower & Saddar Commercial/Residential Blocks
  buildAllSaddarArchitecture({
    staticGroup: staticWorldGroup,
    dynamicGroup: dynamicWorldGroup,
    colliders,
    coverNodes,
    doors,
    ownedGeos,
    mats: karachiMats,
  });

  // 2. Saddar Road Network, Sidewalks, Jahangir Park (1893), K-Electric Poles, Wires & Tactical Cover
  const streetDressing = buildKarachiStreetDressing({
    staticGroup: staticWorldGroup,
    levelRoot,
    colliders,
    coverNodes,
    ownedGeos,
    ownedMats,
    mats: karachiMats,
    quality,
    isSoftwareGl,
  });
  const streetDestructibles = streetDressing.destructibles;

  // 3. Pakistani Parked Vehicles, Moving Traffic Loop (CNG Rickshaw + Ravi Pickup) & Multi-State Civilians
  const { updateCivilians, updateTraffic, trafficWaypoints } = buildKarachiVehiclesAndStreetLife({
    staticGroup: staticWorldGroup,
    dynamicGroup: dynamicWorldGroup,
    colliders,
    coverNodes,
    ownedGeos,
    ownedMats,
    mats: karachiMats,
  });

  // 4. Playable Sector Perimeter Containment (±108m invisible movement boundary; bullets/sightlines reach horizon!)
  const bound = KARACHI_HALF_EXTENT;
  addBoxCollider(0, 7, -bound, bound * 2 + 4, 14, 1.5, 'concrete', { blocksBullets: false });
  addBoxCollider(0, 7, bound, bound * 2 + 4, 14, 1.5, 'concrete', { blocksBullets: false });
  addBoxCollider(-bound, 7, 0, 1.5, 14, bound * 2 + 4, 'concrete', { blocksBullets: false });
  addBoxCollider(bound, 7, 0, 1.5, 14, bound * 2 + 4, 'concrete', { blocksBullets: false });

  // 5. Destructible Bazaar Crates & Explosive Kerosene Drums
  const crateHosts: { grp: THREE.Group; idx: number }[] = [];
  const drumHosts: { grp: THREE.Group }[] = [];
  for (const item of streetDestructibles) {
    if (item.kind === 'crate') {
      const size = item.size ?? 1.25;
      const id = nextId('crate');
      const mesh = createWoodCrate(size, size, size, sharedMats);
      mesh.position.set(item.x, item.y, item.z);
      levelRoot.add(mesh);
      trackObjectGeometries(mesh);
      crateHosts.push({ grp: mesh, idx: crateHosts.length });
      const col = addBoxCollider(item.x, item.y + size * 0.5, item.z, size, size, size, 'wood', {
        destructibleId: id,
      });
      destructibles.push({
        id,
        colliderId: col.id,
        kind: 'crate',
        hp: 65,
        x: item.x,
        y: item.y,
        z: item.z,
        mesh,
        destroyed: false,
      });
    } else {
      const id = nextId('drum');
      const mesh = createFuelDrum(sharedMats);
      mesh.position.set(item.x, item.y, item.z);
      levelRoot.add(mesh);
      trackObjectGeometries(mesh);
      drumHosts.push({ grp: mesh });
      const col = addBoxCollider(item.x, item.y + 0.58, item.z, 0.86, 1.16, 0.86, 'metal', {
        destructibleId: id,
      });
      destructibles.push({
        id,
        colliderId: col.id,
        kind: 'drum',
        hp: 45,
        x: item.x,
        y: item.y,
        z: item.z,
        mesh,
        destroyed: false,
      });
    }
  }

  // 6. Stage 2 Comms Relay Override Terminal on Empress Market Upper North Gallery (rotated to Empress frame)
  const commsXZ = empressLocalToWorld(0, -21.0);
  const commsPos = new THREE.Vector3(commsXZ.x, 4.6, commsXZ.z);
  const terminalGroup = new THREE.Group();
  terminalGroup.position.copy(commsPos);
  terminalGroup.rotation.y = EMPRESS_WORLD_TRANSFORM.yawRad;
  const desk = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.95, 1.1), sharedMats.steelStructural);
  desk.position.y = 0.475;
  desk.castShadow = true;
  terminalGroup.add(desk);

  const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.55, 0.12), sharedMats.gunMetalDark);
  monitor.position.set(0, 1.25, 0.1);
  terminalGroup.add(monitor);

  const commsScreenMat = new THREE.MeshStandardMaterial({
    color: 0xf0a63a,
    emissive: 0xd97706,
    emissiveIntensity: 0.78,
    roughness: 0.25,
  });
  ownedMats.push(commsScreenMat);
  const screenFace = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.44), commsScreenMat);
  screenFace.position.set(0, 1.25, 0.17);
  terminalGroup.add(screenFace);
  staticWorldGroup.add(terminalGroup);
  const commsBounds = computeRotatedObbBounds(
    commsXZ.x,
    4.6,
    6.0,
    commsXZ.z,
    0,
    0,
    0.95,
    0.55,
    EMPRESS_WORLD_TRANSFORM.yawRad,
  );
  colliders.push({
    id: nextId('col'),
    minX: commsBounds.minX,
    minY: commsBounds.minY,
    minZ: commsBounds.minZ,
    maxX: commsBounds.maxX,
    maxY: commsBounds.maxY,
    maxZ: commsBounds.maxZ,
    obb: commsBounds.obb,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
  });

  const commsBeaconMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  ownedMats.push(commsBeaconMat);
  const commsBeaconMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.36, 2.4, 14, 1, true),
    commsBeaconMat,
  );
  commsBeaconMesh.position.set(commsPos.x, commsPos.y + 2.2, commsPos.z);
  commsBeaconMesh.visible = false;
  levelRoot.add(commsBeaconMesh);
  ownedGeos.push(commsBeaconMesh.geometry);

  // 7. Stage 3 Extraction Pad & UH-60 Approach at Empress North Forecourt (clear of lawn beds & traffic loop)
  const evacXZ = empressLocalToWorld(3.5, -45.0);
  const evacPadPos = new THREE.Vector3(evacXZ.x, 0.15, evacXZ.z);
  const evacPadMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(5.8, 6.2, 0.18, 16),
    karachiMats.courtyardStone,
  );
  evacPadMesh.position.set(evacPadPos.x, 0.06, evacPadPos.z);
  evacPadMesh.receiveShadow = true;
  staticWorldGroup.add(evacPadMesh);

  const evacRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  ownedMats.push(evacRingMat);
  const evacRing = new THREE.Mesh(new THREE.RingGeometry(2.8, 3.4, 32), evacRingMat);
  evacRing.rotation.x = -Math.PI / 2;
  evacRing.position.set(evacPadPos.x, 0.19, evacPadPos.z);
  levelRoot.add(evacRing);
  ownedGeos.push(evacRing.geometry);

  const evacBeaconMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  ownedMats.push(evacBeaconMat);
  const evacBeacon = new THREE.Mesh(
    new THREE.CylinderGeometry(2.9, 3.3, 18, 24, 1, true),
    evacBeaconMat,
  );
  evacBeacon.position.set(evacPadPos.x, 9.0, evacPadPos.z);
  levelRoot.add(evacBeacon);
  ownedGeos.push(evacBeacon.geometry);

  const extractionChopper = createExtractionChopper(sharedMats);
  extractionChopper.group.visible = false;
  extractionChopper.group.position.set(evacPadPos.x, 48, evacPadPos.z);
  extractionChopper.group.rotation.y = Math.PI * 0.72;
  extractionChopper.searchlight.intensity = 0;
  levelRoot.add(extractionChopper.group);
  trackObjectGeometries(extractionChopper.group);
  let chopperFlightTime = 0;

  // 8. Tactical Supply Pickups across Saddar & Empress Market
  const addPickup = (x: number, z: number, kind: 'ammo' | 'armor' | 'medkit', surfaceY = 0) => {
    const g = new THREE.Group();
    const baseY = surfaceY + 0.26;
    g.position.set(x, baseY, z);
    const baseColor = kind === 'armor' ? 0x3b82f6 : kind === 'medkit' ? 0x22c55e : 0xf59e0b;
    const caseBody = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.26, 0.44), sharedMats.polymer);
    caseBody.castShadow = true;
    g.add(caseBody);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.06, 0.46), sharedMats.steelStructural);
    lid.position.y = 0.14;
    g.add(lid);
    const statusMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: baseColor,
      emissiveIntensity: 0.75,
      roughness: 0.28,
    });
    ownedMats.push(statusMat);
    const ledStrip = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.03, 0.47), statusMat);
    ledStrip.position.y = 0.09;
    g.add(ledStrip);
    levelRoot.add(g);
    trackObjectGeometries(g);
    pickups.push({
      id: nextId('pk'),
      kind,
      x,
      y: baseY,
      z,
      mesh: g,
      collected: false,
      respawnTimer: 0,
    });
  };

  const pkTalpurApproach = talpurToWorld(38.0, -2.5);
  const pkChaiInterior = talpurToWorld(33.5, -8.5);
  const pkTalpurEast = talpurToWorld(15.5, 4.2);
  const pkEmpGallery = empressLocalToWorld(16.2, 21.8);
  const pkEmpWest = empressLocalToWorld(-13.5, 2.5);
  const pkEmpEast = empressLocalToWorld(14.5, -6.5);
  const pkUpperWest = empressLocalToWorld(-26.0, -18.0);
  const pkUpperEast = empressLocalToWorld(26.0, -18.0);
  const pkNorthFore = empressLocalToWorld(8.0, -42.5);

  addPickup(pkTalpurApproach.x, pkTalpurApproach.z, 'ammo', 0); // Talpur Rd Approach
  addPickup(pkChaiInterior.x, pkChaiInterior.z, 'medkit', 0.08); // Quetta Chai Hotel Cafe Interior
  addPickup(pkTalpurEast.x, pkTalpurEast.z, 'armor', 0); // Talpur / Gadhially East Sidewalk
  addPickup(pkEmpGallery.x, pkEmpGallery.z, 'ammo', 0.16); // Empress Service Gallery Interior
  addPickup(pkEmpWest.x, pkEmpWest.z, 'medkit', 0.08); // Empress Courtyard West
  addPickup(pkEmpEast.x, pkEmpEast.z, 'ammo', 0.08); // Empress Courtyard East
  addPickup(pkUpperWest.x, pkUpperWest.z, 'armor', 4.6); // Empress Upper West/North Gallery
  addPickup(pkUpperEast.x, pkUpperEast.z, 'medkit', 4.6); // Empress Upper East/North Gallery
  addPickup(pkNorthFore.x, pkNorthFore.z, 'ammo', 0); // Empress North Forecourt

  // 9. Holdout Quartermaster Armory inside rotated Empress Market Courtyard
  const qmXZ = empressLocalToWorld(8.5, 2.0);
  const qmX = qmXZ.x;
  const qmZ = qmXZ.z;
  const qmGroup = new THREE.Group();
  qmGroup.position.set(qmX, 0.04, qmZ);
  qmGroup.rotation.y = EMPRESS_WORLD_TRANSFORM.yawRad;

  const qmBase = new THREE.Mesh(
    new THREE.BoxGeometry(1.75, 0.86, 1.15),
    sharedMats.steelContainerOlive,
  );
  qmBase.position.y = 0.43;
  qmBase.castShadow = true;
  qmBase.receiveShadow = true;
  qmGroup.add(qmBase);

  const qmTrim = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.1, 1.22), sharedMats.hazardConcrete);
  qmTrim.position.y = 0.88;
  qmGroup.add(qmTrim);

  const qmScreenMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.72,
    roughness: 0.28,
  });
  ownedMats.push(qmScreenMat);
  const qmScreen = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.42, 0.08), qmScreenMat);
  qmScreen.position.set(0, 1.16, 0.25);
  qmScreen.rotation.x = -0.35;
  qmGroup.add(qmScreen);

  const qmHoloMat = new THREE.MeshBasicMaterial({
    color: 0xe08a2e,
    wireframe: true,
    transparent: true,
    opacity: 0.85,
  });
  ownedMats.push(qmHoloMat);
  const qmHolo = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), qmHoloMat);
  qmHolo.position.set(0, 1.75, 0);
  qmGroup.add(qmHolo);

  const qmRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  ownedMats.push(qmRingMat);
  const qmRing = new THREE.Mesh(new THREE.RingGeometry(1.35, 1.55, 24), qmRingMat);
  qmRing.rotation.x = -Math.PI / 2;
  qmRing.position.y = 0.03;
  qmGroup.add(qmRing);
  qmGroup.visible = false;
  levelRoot.add(qmGroup);
  trackObjectGeometries(qmGroup);
  const qmBounds = computeRotatedObbBounds(
    qmX,
    0.04,
    1.0,
    qmZ,
    0,
    0,
    0.92,
    0.62,
    EMPRESS_WORLD_TRANSFORM.yawRad,
  );
  colliders.push({
    id: nextId('col'),
    minX: qmBounds.minX,
    minY: qmBounds.minY,
    minZ: qmBounds.minZ,
    maxX: qmBounds.maxX,
    maxY: qmBounds.maxY,
    maxZ: qmBounds.maxZ,
    obb: qmBounds.obb,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
  });

  // 10. Merge Static Saddar Geometry into 64m Spatial Chunks by Material & Bake SAH BVH
  const chunkResult = mergeStaticGroupByChunkAndMaterial(staticWorldGroup, 64, true);
  for (let i = 0; i < chunkResult.mergedGeometries.length; i++) {
    ownedGeos.push(chunkResult.mergedGeometries[i]);
  }
  const chunkUpdater = createChunkVisibilityUpdater(chunkResult.chunks, 195);
  levelRoot.add(staticWorldGroup);

  const staticBvh = new StaticWorldBVH(colliders);
  registerStaticBvh(colliders, staticBvh);

  const areaSqm = (KARACHI_HALF_EXTENT * 2) * (KARACHI_HALF_EXTENT * 2);
  const instancedPropCount = streetDestructibles.length + 18;
  const propDensityPer10Sqm = computePropDensityPer10Sqm(instancedPropCount, areaSqm);

  const updateDynamicProps = (
    dt: number,
    actorPositions: readonly { x: number; z: number }[] = [],
  ) => {
    const t = performance.now() * 0.002;
    updateCivilians(t * 0.5);
    updateTraffic(dt, actorPositions);

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (p.collected) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.collected = false;
          p.mesh.visible = true;
        }
      } else {
        p.mesh.rotation.y += dt * 1.4;
        p.mesh.position.y = p.y + 0.08 + Math.sin(t + i) * 0.06;
      }
    }

    if (qmGroup.visible) {
      qmHolo.rotation.y += dt * 1.8;
      qmHolo.position.y = 1.75 + Math.sin(t * 1.6) * 0.08;
    }

    for (let i = 0; i < doors.length; i++) {
      const d = doors[i];
      const target = d.isOpen ? d.openAngle : d.closedAngle;
      d.currentAngle = THREE.MathUtils.damp(d.currentAngle, target, 8, dt);
      d.pivot.rotation.y = d.currentAngle;

      const col = colliders.find((c) => c.id === d.colliderId);
      if (col) {
        const bounds = computeRotatedObbBounds(
          d.hingeX,
          col.minY,
          col.maxY,
          d.hingeZ,
          0,
          d.width * 0.5,
          d.thickness * 0.5,
          d.width * 0.5,
          d.currentAngle,
        );
        col.obb = bounds.obb;
        col.minX = bounds.minX;
        col.maxX = bounds.maxX;
        col.minZ = bounds.minZ;
        col.maxZ = bounds.maxZ;
      }
    }

    if (commsBeaconMesh.visible) {
      commsBeaconMat.opacity = 0.18 + (Math.sin(t * 2.2) * 0.5 + 0.5) * 0.16;
    }
    if (evacBeaconMat.opacity > 0.01) {
      evacRingMat.opacity = 0.42 + (Math.sin(t * 2.5) * 0.5 + 0.5) * 0.35;
    }
  };

  const setExtractionChopperState = (active: boolean, countdownRatio: number, dt: number) => {
    extractionChopper.group.visible = active;
    if (!active) {
      extractionChopper.searchlight.intensity = 0;
      extractionChopper.group.position.set(evacPadPos.x, 48, evacPadPos.z);
      return;
    }
    chopperFlightTime += Math.max(0, dt);
    const ratio = Math.max(0, Math.min(1, countdownRatio));
    const approach = 1 - ratio;
    const hoverBob = Math.sin(chopperFlightTime * 1.45) * 0.28;
    const targetY = 6.4 + ratio * ratio * 41.6 + hoverBob;
    const driftZ = evacPadPos.z - ratio * 24;
    extractionChopper.group.position.set(
      evacPadPos.x + Math.sin(chopperFlightTime * 0.4) * 0.5 * ratio,
      targetY,
      driftZ,
    );
    extractionChopper.group.rotation.y = Math.PI * 0.72 + Math.sin(chopperFlightTime * 0.35) * 0.05;
    extractionChopper.group.rotation.x = 0.08 * ratio;
    extractionChopper.group.rotation.z = Math.sin(chopperFlightTime * 0.6) * 0.04;
    extractionChopper.mainRotor.rotation.y += dt * (22 + approach * 4);
    extractionChopper.tailRotor.rotation.x += dt * 36;
    extractionChopper.searchTarget.position.set(
      Math.sin(chopperFlightTime * 0.85) * 8.5,
      -targetY - 1.2,
      4.5 + Math.cos(chopperFlightTime * 0.65) * 5.0,
    );
    extractionChopper.searchlight.intensity = 11.5;
  };

  const pbrPropsAnchor = new THREE.Group();
  levelRoot.add(pbrPropsAnchor);
  const upgradedTargets = new Set<string>();
  const barrierMatCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const instDummy = new THREE.Object3D();
  const instLocalMat = new THREE.Matrix4();

  const placeInstancedGltfProp = (
    proto: THREE.Group,
    matrices: THREE.Matrix4[],
    materialMap?: (mat: THREE.Material) => THREE.Material,
  ): boolean => {
    if (matrices.length === 0) return false;
    proto.updateMatrixWorld(true);
    let createdAny = false;
    const combinedMat = new THREE.Matrix4();
    proto.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || !m.geometry || Array.isArray(m.material) || !m.material) return;
      const mat = materialMap ? materialMap(m.material) : m.material;
      const inst = new THREE.InstancedMesh(m.geometry, mat, matrices.length);
      inst.castShadow = m.castShadow;
      inst.receiveShadow = m.receiveShadow;
      for (let i = 0; i < matrices.length; i++) {
        combinedMat.multiplyMatrices(matrices[i], m.matrixWorld);
        inst.setMatrixAt(i, combinedMat);
      }
      inst.instanceMatrix.needsUpdate = true;
      inst.computeBoundingSphere();
      pbrPropsAnchor.add(inst);
      createdAny = true;
    });
    return createdAny;
  };

  const upgradePropsWithPbrAssets = (assets: PbrAssetLibrary) => {
    if (!upgradedTargets.has('barriers')) {
      const barrierProto = assets.getPropPrototype('concrete_road_barrier_02');
      if (barrierProto) {
        const barrierMatrices: THREE.Matrix4[] = [];
        for (const bh of streetDressing.barrierHosts) {
          bh.grp.updateMatrixWorld(true);
          bh.fallbackMeshes.forEach((m) => (m.visible = false));
          for (const xOff of [-0.78, 0.78]) {
            instDummy.position.set(xOff, 0, 0);
            instDummy.rotation.set(0, 0, 0);
            instDummy.scale.setScalar(1.06);
            instDummy.updateMatrix();
            instLocalMat.multiplyMatrices(bh.grp.matrixWorld, instDummy.matrix);
            barrierMatrices.push(instLocalMat.clone());
          }
        }
        const ok = placeInstancedGltfProp(barrierProto, barrierMatrices, (mat) => {
          if (!(mat instanceof THREE.MeshStandardMaterial)) return mat;
          let weathered = barrierMatCache.get(mat);
          if (!weathered) {
            weathered = mat.clone();
            weathered.color.multiplyScalar(0.76);
            weathered.roughness = Math.max(weathered.roughness, 0.88);
            weathered.envMapIntensity = Math.min(weathered.envMapIntensity, 0.45);
            barrierMatCache.set(mat, weathered);
            ownedMats.push(weathered);
          }
          return weathered;
        });
        if (ok) upgradedTargets.add('barriers');
      }
    }

    if (!upgradedTargets.has('generators')) {
      let anyGen = false;
      for (const gh of streetDressing.generatorHosts) {
        const genModel = assets.instantiateProp('portable_generator', 1.38);
        if (genModel) {
          anyGen = true;
          gh.fallbackMeshes.forEach((m) => (m.visible = false));
          gh.grp.add(genModel);
        }
      }
      if (anyGen) upgradedTargets.add('generators');
    }

    if (!upgradedTargets.has('covered_cars')) {
      let anyCar = false;
      for (const cc of streetDressing.coveredCarSpots) {
        const carModel = assets.instantiateProp('covered_car', 1.06);
        if (carModel) {
          anyCar = true;
          carModel.position.set(cc.x, 0, cc.z);
          carModel.rotation.y = cc.yaw;
          pbrPropsAnchor.add(carModel);
        }
      }
      if (anyCar) upgradedTargets.add('covered_cars');
    }

    if (!upgradedTargets.has('park_shrubs')) {
      const shrubProto = assets.getPropPrototype('shrub_03');
      if (shrubProto) {
        const matrices: THREE.Matrix4[] = [];
        for (const sp of streetDressing.parkFoliageSpots) {
          if (sp.kind !== 'shrub') continue;
          instDummy.position.set(sp.x, sp.y, sp.z);
          instDummy.rotation.set(0, sp.yaw, 0);
          instDummy.scale.setScalar(sp.scale);
          instDummy.updateMatrix();
          matrices.push(instDummy.matrix.clone());
        }
        if (placeInstancedGltfProp(shrubProto, matrices)) {
          upgradedTargets.add('park_shrubs');
        }
      }
    }

    if (!upgradedTargets.has('park_ferns')) {
      const fernProto = assets.getPropPrototype('fern_02');
      if (fernProto) {
        const matrices: THREE.Matrix4[] = [];
        for (const sp of streetDressing.parkFoliageSpots) {
          if (sp.kind !== 'fern') continue;
          instDummy.position.set(sp.x, sp.y, sp.z);
          instDummy.rotation.set(0, sp.yaw, 0);
          instDummy.scale.setScalar(sp.scale);
          instDummy.updateMatrix();
          matrices.push(instDummy.matrix.clone());
        }
        if (placeInstancedGltfProp(fernProto, matrices)) {
          upgradedTargets.add('park_ferns');
        }
      }
    }

    if (!upgradedTargets.has('drums')) {
      let anyDrums = false;
      for (const dh of drumHosts) {
        const barrel = assets.instantiateProp('Barrel_01', 1.28);
        if (barrel) {
          anyDrums = true;
          dh.grp.children.forEach((c, idx) => {
            if (idx > 0) c.visible = false;
          });
          dh.grp.add(barrel);
        }
      }
      if (anyDrums) upgradedTargets.add('drums');
    }

    for (const ch of crateHosts) {
      const key = `crate_${ch.idx}`;
      if (upgradedTargets.has(key)) continue;
      const useOld = ch.idx % 2 === 1;
      const crateModel = assets.instantiateProp(
        useOld ? 'old_military_crate' : 'wooden_military_crate',
        useOld ? 1.48 : 1.18,
      );
      if (crateModel) {
        upgradedTargets.add(key);
        ch.grp.children.forEach((c, idx) => {
          if (idx > 0) c.visible = false;
        });
        crateModel.rotation.y = ch.idx * 0.6;
        ch.grp.add(crateModel);
      }
    }

    for (const pk of pickups) {
      const key = `pickup_${pk.id}`;
      if (upgradedTargets.has(key)) continue;
      const model =
        pk.kind === 'ammo'
          ? assets.instantiateProp('ammo_box', 2.8)
          : pk.kind === 'medkit'
            ? assets.instantiateProp('medical_box', 1.45)
            : assets.instantiateProp('old_military_crate', 0.82);
      if (model) {
        upgradedTargets.add(key);
        pk.mesh.children.forEach((c, idx) => {
          if (idx < 2) c.visible = false;
          else {
            c.scale.set(0.55, 0.85, 0.48);
            c.position.y = -0.13;
          }
        });
        model.position.y = -0.14;
        pk.mesh.add(model);
      }
    }
  };

  const dispose = () => {
    unregisterStaticBvh(colliders);
    staticBvh.dispose();
    scene.remove(levelRoot);
    for (let i = 0; i < ownedGeos.length; i++) ownedGeos[i].dispose();
    for (let i = 0; i < ownedMats.length; i++) ownedMats[i].dispose();
    karachiMats.dispose();
  };

  return {
    mapId: 'karachi_old_city',
    nightHooks: karachiMats.nightHooks,
    whenReady: karachiMats.readyPromise,
    trafficWaypoints,
    getRenderChunkStats: chunkUpdater.getStats,
    updateVisibleChunks: chunkUpdater.updateVisibleChunks,
    colliders,
    coverNodes,
    destructibles,
    doors,
    pickups,
    instancedPropCount,
    propDensityPer10Sqm,
    bvhTriangles: staticBvh.triangleCount,
    staticMergedBatches: chunkResult.staticMergedBatches,
    originalStaticMeshes: chunkResult.originalStaticMeshes,
    commsTerminalPos: commsPos,
    commsScreenMat,
    commsBeaconMesh,
    evacPadPos,
    evacRingMat,
    evacBeaconMat,
    quartermasterPos: new THREE.Vector3(qmX, 0.04, qmZ),
    quartermasterMesh: qmGroup,
    setExtractionChopperState,
    updateDynamicProps,
    upgradePropsWithPbrAssets,
    dispose,
  };
}
