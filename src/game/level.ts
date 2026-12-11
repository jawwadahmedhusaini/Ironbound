import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ColliderBox, CoverNode, MapId, SurfaceMaterial } from './types';
import type { MaterialLibrary } from './textures';
import type { PbrAssetLibrary } from './assetLoader';
import type { NightHookRegistry } from './karachiMaterials';
import {
  COMPOUND_AREA_SQM,
  COMPOUND_HALF_EXTENT,
  WAREHOUSE_BOUNDS,
  computePropDensityPer10Sqm,
  computeTerrainHeight,
} from './levelLayout';
import { StaticWorldBVH } from './bvhRaycast';
import { computeRotatedObbBounds, registerStaticBvh, unregisterStaticBvh } from './physics';
import { mergeStaticGroupByMaterial } from './perfPipeline';
import { buildEastWarehouseHero, buildLogisticsYardHero, addSecurityCameraPod } from './warehouseHero';
import {
  applyBoxUVs,
  createArmoredVehicle,
  createExtractionChopper,
  createFloodlightTower,
  createFuelDrum,
  createPineTree,
  createSandbagWall,
  createShippingContainer,
  createWatchtower,
  createWoodCrate,
} from './models';

export { computeTerrainHeight };

/**
 * Generates subdivided box geometry with baked vertex-color ambient occlusion
 * along floor/ceiling contact edges and wall corners for practical-lit warehouse interiors.
 */
function makeAoBoxGeo(
  w: number,
  h: number,
  d: number,
  options?: {
    sx?: number;
    sy?: number;
    sz?: number;
    baseShade?: number;
    floorAo?: number;
    ceilingAo?: number;
    cornerAo?: number;
    uvScale?: number;
  },
): THREE.BufferGeometry {
  const sx = options?.sx ?? (w > 8 ? 6 : 2);
  const sy = options?.sy ?? (h > 3 ? 4 : 2);
  const sz = options?.sz ?? (d > 8 ? 6 : 2);
  const baseShade = options?.baseShade ?? 0.68;
  const floorAo = options?.floorAo ?? 0.56;
  const ceilingAo = options?.ceilingAo ?? 0.54;
  const cornerAo = options?.cornerAo ?? 0.72;

  const geo = new THREE.BoxGeometry(w, h, d, sx, sy, sz);
  applyBoxUVs(geo, options?.uvScale ?? 0.35);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const halfW = Math.max(0.1, w * 0.5);
  const halfH = Math.max(0.1, h * 0.5);
  const halfD = Math.max(0.1, d * 0.5);

  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);

    const ny = (vy + halfH) / (halfH * 2); // 0 bottom .. 1 top
    const nx = Math.abs(vx) / halfW;
    const nz = Math.abs(vz) / halfD;

    let shade = baseShade;
    if (ny < 0.25) {
      const t = ny / 0.25;
      shade *= floorAo + (1 - floorAo) * t;
    } else if (ny > 0.78) {
      const t = (1 - ny) / 0.22;
      shade *= ceilingAo + (1 - ceilingAo) * t;
    }
    const edgeFactor = Math.max(nx, nz);
    if (edgeFactor > 0.72) {
      const ct = (edgeFactor - 0.72) / 0.28;
      shade *= 1 - (1 - cornerAo) * ct;
    }

    colors[i * 3] = shade * 0.96;
    colors[i * 3 + 1] = shade * 0.98;
    colors[i * 3 + 2] = shade * 1.03;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

export interface DestructibleProp {
  id: string;
  colliderId: string;
  kind: 'drum' | 'crate' | 'glass';
  hp: number;
  x: number;
  y: number;
  z: number;
  mesh: THREE.Object3D;
  destroyed: boolean;
}

export interface InteractiveDoor {
  id: string;
  colliderId: string;
  pivot: THREE.Group;
  closedAngle: number;
  openAngle: number;
  currentAngle: number;
  hingeYaw?: number;
  isOpen: boolean;
  hingeX: number;
  hingeZ: number;
  width: number;
  height: number;
  thickness: number;
}

export interface SupplyPickup {
  id: string;
  kind: 'ammo' | 'armor' | 'medkit';
  x: number;
  y: number;
  z: number;
  mesh: THREE.Group;
  collected: boolean;
  respawnTimer: number;
}

export interface LevelData {
  mapId?: MapId;
  nightHooks?: NightHookRegistry;
  whenReady?: Promise<void>;
  trafficWaypoints?: readonly { x: number; z: number }[];
  getRenderChunkStats?: () => { activeChunks: number; totalChunks: number };
  updateVisibleChunks?: (camera: THREE.Camera) => void;
  colliders: ColliderBox[];
  coverNodes: CoverNode[];
  destructibles: DestructibleProp[];
  doors: InteractiveDoor[];
  pickups: SupplyPickup[];
  instancedPropCount: number;
  propDensityPer10Sqm: number;
  bvhTriangles: number;
  staticMergedBatches: number;
  originalStaticMeshes: number;
  commsTerminalPos: THREE.Vector3;
  commsScreenMat: THREE.MeshStandardMaterial;
  commsBeaconMesh: THREE.Mesh;
  evacPadPos: THREE.Vector3;
  evacRingMat: THREE.MeshBasicMaterial;
  evacBeaconMat: THREE.MeshBasicMaterial;
  quartermasterPos: THREE.Vector3;
  quartermasterMesh: THREE.Group;
  setExtractionChopperState: (active: boolean, countdownRatio: number, dt: number) => void;
  updateDynamicProps: (dt: number, actorPositions?: readonly { x: number; z: number }[]) => void;
  upgradePropsWithPbrAssets: (assets: PbrAssetLibrary) => void;
  dispose: () => void;
}

export function buildSector09Level(scene: THREE.Scene, mats: MaterialLibrary): LevelData {
  const levelRoot = new THREE.Group();
  const staticWorldGroup = new THREE.Group();
  scene.add(levelRoot);

  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const ownedMaterials = new Set<THREE.Material>();
  const trackObjectGeometries = (root: THREE.Object3D) => {
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) ownedGeometries.add(m.geometry);
    });
  };

  const colliders: ColliderBox[] = [];
  const coverNodes: CoverNode[] = [];
  const destructibles: DestructibleProp[] = [];
  const doors: InteractiveDoor[] = [];
  const pickups: SupplyPickup[] = [];
  let idCounter = 0;
  const nextId = (prefix: string) => `${prefix}_${++idCounter}`;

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
      isThinPenetrable?: boolean;
      destructibleId?: string;
      doorId?: string;
    },
  ): ColliderBox => {
    const col: ColliderBox = {
      id: nextId('col'),
      minX: cx - w / 2,
      maxX: cx + w / 2,
      minY: cy - h / 2,
      maxY: cy + h / 2,
      minZ: cz - d / 2,
      maxZ: cz + d / 2,
      material,
      blocksMovement: opts?.blocksMovement ?? true,
      blocksBullets: opts?.blocksBullets ?? true,
      isThinPenetrable: opts?.isThinPenetrable,
      destructibleId: opts?.destructibleId,
      doorId: opts?.doorId,
    };
    colliders.push(col);
    return col;
  };

  // =========================================================================
  // 1. CONTINUOUS ROLLING HILLSIDE TERRAIN & 144m x 144m COMPOUND ASPHALT YARD
  // =========================================================================
  const outerGeo = new THREE.PlaneGeometry(560, 560, 84, 84);
  outerGeo.rotateX(-Math.PI / 2);
  const posAttr = outerGeo.attributes.position;
  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i);
    posAttr.setY(i, computeTerrainHeight(vx, vz));
  }
  outerGeo.computeVertexNormals();
  const outerGround = new THREE.Mesh(outerGeo, mats.terrainDirt);
  outerGround.receiveShadow = true;
  levelRoot.add(outerGround);
  ownedGeometries.add(outerGeo);

  // Playable Weathered Asphalt Compound Yard (148m x 148m slab under ±72m walls)
  const yardFloor = new THREE.Mesh(new THREE.PlaneGeometry(148, 148), mats.asphalt);
  yardFloor.rotation.x = -Math.PI / 2;
  yardFloor.position.y = 0;
  yardFloor.receiveShadow = true;
  staticWorldGroup.add(yardFloor);

  // Road Center Stripes along Convoy Corridor (z = -46..+66) & East/West Cross Apron
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xc2922c,
    roughness: 0.78,
    metalness: 0.05,
  });
  ownedMaterials.add(stripeMat);
  for (let z = -44; z <= 64; z += 8) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 3.8), stripeMat);
    stripe.rotation.x = -Math.PI / 2;
    stripe.position.set(0, 0.030, z);
    stripe.receiveShadow = true;
    staticWorldGroup.add(stripe);
  }
  for (let x = -62; x <= 14; x += 8) {
    if (Math.abs(x) < 6) continue;
    const crossStripe = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 0.24), stripeMat);
    crossStripe.rotation.x = -Math.PI / 2;
    crossStripe.position.set(x, 0.030, 10);
    crossStripe.receiveShadow = true;
    staticWorldGroup.add(crossStripe);
  }

  for (const [dx, dz] of [
    [-8, 38],
    [8, 22],
    [-12, -16],
    [10, -28],
    [-34, 8],
    [42, 34],
  ]) {
    const grate = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.03, 1.15), mats.steelGrate);
    grate.position.set(dx, 0.017, dz);
    grate.receiveShadow = true;
    staticWorldGroup.add(grate);
  }

  // Concrete road curbs flanking main convoy avenue
  for (const cx of [-6.6, 6.6]) {
    const curbGeo = new THREE.BoxGeometry(0.24, 0.08, 114);
    applyBoxUVs(curbGeo, 0.5);
    const curb = new THREE.Mesh(curbGeo, mats.concreteTrim);
    curb.position.set(cx, 0.04, 10);
    curb.receiveShadow = true;
    staticWorldGroup.add(curb);
  }

  // Tire Tracks, Reflective Rain Puddles & Grimy Oil/Crack Decals
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x16191e,
    roughness: 0.92,
    metalness: 0.02,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  ownedMaterials.add(tireMat);
  for (const [tx, tz, rot, len] of [
    [-1.4, 34, 0.02, 52],
    [1.4, 34, 0.02, 52],
    [3.8, 16, 0.32, 18],
    [5.8, 15.5, 0.32, 18],
    [-22, 12, 0.25, 22],
    [28, 34, -0.45, 18],
    [3.6, 26.2, 0.35, 7.2],
    [5.4, 25.5, 0.35, 7.2],
    [-17.2, 32.6, 0.08, 6.4],
    [-15.6, 32.6, 0.08, 6.4],
  ] as [number, number, number, number][]) {
    const track = new THREE.Mesh(new THREE.PlaneGeometry(0.42, len), tireMat);
    track.rotation.x = -Math.PI / 2;
    track.rotation.z = rot;
    track.position.set(tx, 0.015, tz);
    staticWorldGroup.add(track);
  }

  // Precast concrete parking wheel-stops (parked sedan bay & gate shoulders)
  for (const [wx, wz, ww, wd, rotY] of [
    [-16.5, 25.1, 1.85, 0.18, 0.08],
    [-7.6, 42.6, 0.18, 1.5, 0],
    [7.6, 42.6, 0.18, 1.5, 0],
  ] as [number, number, number, number, number][]) {
    const wGeo = new THREE.BoxGeometry(ww, 0.13, wd);
    applyBoxUVs(wGeo, 0.5);
    const ws = new THREE.Mesh(wGeo, mats.concreteTrim);
    ws.position.set(wx, 0.065, wz);
    ws.rotation.y = rotY;
    ws.receiveShadow = true;
    staticWorldGroup.add(ws);
  }

  const unitQuadGeo = new THREE.PlaneGeometry(1, 1);
  unitQuadGeo.rotateX(-Math.PI / 2);

  for (const [px, pz, pw, pd, rot] of [
    [-2.4, 42.0, 5.2, 3.5, 0.32],
    [3.6, 29.0, 4.6, 3.1, -0.45],
    [-21.5, 21.0, 4.8, 3.0, 0.85],
    [13.5, 4.5, 4.4, 2.9, 0.18],
    [4.2, -24.5, 4.6, 3.2, -0.7],
    [-28.0, -14.0, 4.2, 2.8, 1.1],
    [34.0, 32.0, 5.0, 3.3, 0.22],
    [-42.0, 28.0, 4.5, 3.0, -0.32],
  ] as [number, number, number, number, number][]) {
    const puddle = new THREE.Mesh(unitQuadGeo, mats.puddleMat);
    puddle.position.set(px, 0.026, pz);
    puddle.rotation.y = rot;
    puddle.scale.set(pw, 1, pd);
    puddle.receiveShadow = true;
    staticWorldGroup.add(puddle);
  }

  for (const [ox, oz, ow, od, rot] of [
    [4.6, 22.0, 3.4, 2.6, 0.35],
    [-16.5, 28.0, 3.0, 2.4, -0.4],
    [-28.0, 12.0, 2.6, 2.1, 0.9],
    [15.5, 8.5, 2.5, 2.0, -0.2],
    [34.0, 25.0, 3.2, 2.5, 0.4],
    [-48.0, -32.0, 3.0, 2.4, -0.5],
  ] as [number, number, number, number, number][]) {
    const stain = new THREE.Mesh(unitQuadGeo, mats.oilStainMat);
    stain.position.set(ox, 0.022, oz);
    stain.rotation.y = rot;
    stain.scale.set(ow, 1, od);
    stain.receiveShadow = true;
    staticWorldGroup.add(stain);
  }

  // East Warehouse interior floor grime & hydraulic oil spots (above y = 0.14 slab)
  for (const [ox, oz, ow, od, rot] of [
    [35.2, 12.6, 3.0, 2.3, 0.28],
    [33.8, 18.2, 3.4, 2.6, -0.35],
    [34.2, -14.8, 3.1, 2.4, 0.52],
    [46.0, 15.0, 2.8, 2.2, -0.18],
  ] as [number, number, number, number, number][]) {
    const whStain = new THREE.Mesh(unitQuadGeo, mats.oilStainMat);
    whStain.position.set(ox, 0.147, oz);
    whStain.rotation.y = rot;
    whStain.scale.set(ow, 1, od);
    whStain.receiveShadow = true;
    staticWorldGroup.add(whStain);
  }

  for (const [cx, cz, cw, cd, rot] of [
    [-1.2, 46.0, 3.8, 3.0, 0.2],
    [2.2, 4.0, 4.0, 3.2, -0.6],
    [16.0, -8.5, 3.4, 2.8, 0.9],
    [-24.0, -6.0, 3.8, 3.1, 1.4],
    [0.4, -40.5, 4.0, 3.2, -0.35],
    [44.0, 40.0, 3.6, 2.8, 0.55],
  ] as [number, number, number, number, number][]) {
    const crack = new THREE.Mesh(unitQuadGeo, mats.asphaltCrackMat);
    crack.position.set(cx, 0.018, cz);
    crack.rotation.y = rot;
    crack.scale.set(cw, 1, cd);
    crack.receiveShadow = true;
    staticWorldGroup.add(crack);
  }

  // =========================================================================
  // 2. FAR HORIZON LANDMARKS (Cooling Towers, Radar Spire, Refinery, Dockyards)
  // =========================================================================
  const cliffGeo = new THREE.IcosahedronGeometry(1.0, 1);
  const cPos = cliffGeo.attributes.position;
  for (let i = 0; i < cPos.count; i++) {
    let vx = cPos.getX(i);
    let vy = cPos.getY(i);
    let vz = cPos.getZ(i);
    const jag =
      1 +
      0.24 * Math.sin(vx * 3.7 + vz * 2.3) +
      0.16 * Math.cos(vy * 4.1 - vx * 2.9);
    vx *= jag;
    vz *= jag;
    vy = vy < -0.35 ? -0.45 : vy * (0.95 + 0.18 * Math.sin(vx * 2.1 + vz * 3.4));
    cPos.setXYZ(i, vx, vy, vz);
  }
  cliffGeo.computeVertexNormals();
  applyBoxUVs(cliffGeo, 1.4);

  const cliffCount = 48;
  const cliffInst = new THREE.InstancedMesh(cliffGeo, mats.cliffRock, cliffCount);
  const cliffDummy = new THREE.Object3D();
  const cliffColor = new THREE.Color();
  let cliffSeed = 5147;
  const cliffRand = () => {
    cliffSeed = (cliffSeed * 16807) % 2147483647;
    return (cliffSeed - 1) / 2147483646;
  };
  for (let i = 0; i < cliffCount; i++) {
    const angle = (i / cliffCount) * Math.PI * 2 + (cliffRand() - 0.5) * 0.16;
    const dist = 96 + cliffRand() * 68;
    const rx = Math.cos(angle) * dist;
    const rz = Math.sin(angle) * dist;
    const ry = computeTerrainHeight(rx, rz) - 1.4;
    cliffDummy.position.set(rx, ry, rz);
    cliffDummy.rotation.set(
      (cliffRand() - 0.5) * 0.18,
      cliffRand() * Math.PI * 2,
      (cliffRand() - 0.5) * 0.18,
    );
    cliffDummy.scale.set(
      5.4 + cliffRand() * 8.2,
      6.4 + cliffRand() * 10.2,
      5.2 + cliffRand() * 7.8,
    );
    cliffDummy.updateMatrix();
    cliffInst.setMatrixAt(i, cliffDummy.matrix);
    const shade = 0.72 + cliffRand() * 0.36;
    cliffColor.setRGB(shade * 0.96, shade * 0.99, shade * 1.05);
    cliffInst.setColorAt(i, cliffColor);
  }
  cliffInst.instanceMatrix.needsUpdate = true;
  if (cliffInst.instanceColor) cliffInst.instanceColor.needsUpdate = true;
  cliffInst.receiveShadow = true;
  cliffInst.computeBoundingSphere();
  levelRoot.add(cliffInst);
  ownedGeometries.add(cliffGeo);

  // Far Landmarks shared materials
  const horizonConcreteMat = new THREE.MeshStandardMaterial({
    color: 0x525861,
    roughness: 0.9,
    metalness: 0.08,
  });
  const horizonSteelMat = new THREE.MeshStandardMaterial({
    color: 0x3b444f,
    roughness: 0.76,
    metalness: 0.34,
  });
  const aviationRedMat = new THREE.MeshBasicMaterial({ color: 0xff3b2f });
  ownedMaterials.add(horizonConcreteMat);
  ownedMaterials.add(horizonSteelMat);
  ownedMaterials.add(aviationRedMat);

  // Landmark A: Twin Hyperbolic Cooling Towers (North-East Valley Silhouette)
  const coolingPts = [
    new THREE.Vector2(11.5, 0),
    new THREE.Vector2(9.2, 10),
    new THREE.Vector2(7.4, 21),
    new THREE.Vector2(7.6, 30),
    new THREE.Vector2(8.6, 38),
  ];
  const coolingGeo = new THREE.LatheGeometry(coolingPts, 18);
  for (const [tx, tz] of [
    [108, -118],
    [136, -124],
  ]) {
    const baseY = computeTerrainHeight(tx, tz) - 1.5;
    const towerMesh = new THREE.Mesh(coolingGeo, horizonConcreteMat);
    towerMesh.position.set(tx, baseY, tz);
    staticWorldGroup.add(towerMesh);
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), aviationRedMat);
    beacon.position.set(tx, baseY + 38.6, tz);
    staticWorldGroup.add(beacon);
  }

  // Landmark B: Tall Telecom & Radar Spire (West-Northwest Horizon)
  const spireX = -112;
  const spireZ = -88;
  const spireBaseY = computeTerrainHeight(spireX, spireZ) - 1.0;
  const spireBase = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 3.2, 34, 8), horizonSteelMat);
  spireBase.position.set(spireX, spireBaseY + 17, spireZ);
  staticWorldGroup.add(spireBase);
  const spireUpper = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.35, 22, 8), horizonSteelMat);
  spireUpper.position.set(spireX, spireBaseY + 44, spireZ);
  staticWorldGroup.add(spireUpper);
  const radome = new THREE.Mesh(new THREE.SphereGeometry(2.6, 12, 10), mats.concreteTrim);
  radome.position.set(spireX, spireBaseY + 35, spireZ);
  staticWorldGroup.add(radome);
  const spireBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.75, 8, 8), aviationRedMat);
  spireBeacon.position.set(spireX, spireBaseY + 55.6, spireZ);
  staticWorldGroup.add(spireBeacon);

  // Landmark C: Distant North Hangars & Twin Dockyard Gantry Cranes
  for (const [hx, hz, hw, hh, hd] of [
    [42, -114, 32, 12, 20],
    [-48, -118, 28, 10, 18],
  ]) {
    const hangar = new THREE.Mesh(new THREE.BoxGeometry(hw, hh, hd), horizonSteelMat);
    hangar.position.set(hx, computeTerrainHeight(hx, hz) + hh * 0.45, hz);
    staticWorldGroup.add(hangar);
  }
  for (const [cx, cz, boomDir] of [
    [-26, -122, 1],
    [8, -126, -1],
  ]) {
    const cy = computeTerrainHeight(cx, cz) - 0.5;
    const mast = new THREE.Mesh(new THREE.BoxGeometry(2.2, 28, 2.2), horizonSteelMat);
    mast.position.set(cx, cy + 14, cz);
    staticWorldGroup.add(mast);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(26, 1.6, 1.8), horizonSteelMat);
    boom.position.set(cx + boomDir * 9, cy + 27.5, cz);
    staticWorldGroup.add(boom);
  }

  // Landmark D: South-East Oil Refinery Storage Tanks
  for (const [rx, rz, rad, h] of [
    [106, 86, 7.5, 14],
    [122, 96, 6.5, 12],
    [108, 108, 8.2, 15],
  ]) {
    const ry = computeTerrainHeight(rx, rz) - 0.8;
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, h, 16), horizonSteelMat);
    tank.position.set(rx, ry + h * 0.5, rz);
    staticWorldGroup.add(tank);
  }

  // =========================================================================
  // 3. COMPOUND PERIMETER SECURITY WALLS (±72m, 144m x 144m = 20,736 m²)
  // =========================================================================
  const addPerimeterWall = (cx: number, cz: number, w: number, d: number, alongX: boolean) => {
    const h = 4.2;
    const wallGeo = new THREE.BoxGeometry(w, h, d);
    applyBoxUVs(wallGeo, 0.35);
    const mesh = new THREE.Mesh(wallGeo, mats.concrete);
    mesh.position.set(cx, h / 2, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    staticWorldGroup.add(mesh);

    const plinthGeo = new THREE.BoxGeometry(w + 0.14, 0.34, d + 0.14);
    applyBoxUVs(plinthGeo, 0.4);
    const plinth = new THREE.Mesh(plinthGeo, mats.concreteTrim);
    plinth.position.set(cx, 0.17, cz);
    plinth.receiveShadow = true;
    staticWorldGroup.add(plinth);

    const capGeo = new THREE.BoxGeometry(w + 0.22, 0.26, d + 0.22);
    applyBoxUVs(capGeo, 0.4);
    const cap = new THREE.Mesh(capGeo, mats.concreteTrim);
    cap.position.set(cx, h + 0.13, cz);
    staticWorldGroup.add(cap);

    const span = alongX ? w : d;
    const postGeo = new THREE.BoxGeometry(0.1, 1.1, 0.1);
    for (let s = -span * 0.46; s <= span * 0.46; s += 8) {
      const post = new THREE.Mesh(postGeo, mats.steelStructural);
      post.position.set(alongX ? cx + s : cx, h + 0.75, alongX ? cz : cz + s);
      staticWorldGroup.add(post);
    }
    const topWire = new THREE.Mesh(
      new THREE.BoxGeometry(alongX ? span : 0.08, 0.08, alongX ? 0.08 : span),
      mats.gunMetal,
    );
    topWire.position.set(cx, h + 1.25, cz);
    staticWorldGroup.add(topWire);

    addBoxCollider(cx, h / 2, cz, w, h, d, 'concrete');
  };
  addPerimeterWall(0, -COMPOUND_HALF_EXTENT, 146, 1.2, true);
  addPerimeterWall(0, COMPOUND_HALF_EXTENT, 146, 1.2, true);
  addPerimeterWall(-COMPOUND_HALF_EXTENT, 0, 1.2, 146, false);
  addPerimeterWall(COMPOUND_HALF_EXTENT, 0, 1.2, 146, false);

  // =========================================================================
  // 4. OUTER FOREST BELT (136 INSTANCED SCOTS PINES) + CORNER PINES
  // =========================================================================
  let pineSeed = 9182;
  const pineRand = () => {
    pineSeed = (pineSeed * 16807) % 2147483647;
    return (pineSeed - 1) / 2147483646;
  };

  const buildMergedBoughTierGeo = (
    tiers: { y: number; count: number; radius: number; scale: number; pitch: number }[],
    includeCrown: boolean,
  ): THREE.BufferGeometry => {
    const parts: THREE.BufferGeometry[] = [];
    const baseCard = new THREE.PlaneGeometry(3.8, 2.5);
    const boughDummy = new THREE.Object3D();
    for (let ti = 0; ti < tiers.length; ti++) {
      const tier = tiers[ti];
      for (let bi = 0; bi < tier.count; bi++) {
        const angle = (bi / tier.count) * Math.PI * 2 + ti * 0.68;
        boughDummy.position.set(
          Math.sin(angle) * tier.radius * 0.6,
          tier.y + (bi % 2) * 0.22,
          Math.cos(angle) * tier.radius * 0.6,
        );
        boughDummy.rotation.set(-Math.PI * 0.24 - tier.pitch, angle, 0, 'YXZ');
        boughDummy.scale.setScalar(tier.scale);
        boughDummy.updateMatrix();
        parts.push(baseCard.clone().applyMatrix4(boughDummy.matrix));

        boughDummy.position.y += 0.14;
        boughDummy.rotation.set(-Math.PI * 0.34 - tier.pitch, angle + 0.52, 0, 'YXZ');
        boughDummy.updateMatrix();
        parts.push(baseCard.clone().applyMatrix4(boughDummy.matrix));
      }
    }
    if (includeCrown) {
      const crownBase = new THREE.PlaneGeometry(2.0, 2.0);
      boughDummy.position.set(0, 10.3, 0);
      boughDummy.scale.setScalar(1);
      boughDummy.rotation.set(-Math.PI * 0.35, 0, 0, 'YXZ');
      boughDummy.updateMatrix();
      parts.push(crownBase.clone().applyMatrix4(boughDummy.matrix));

      boughDummy.rotation.set(-Math.PI * 0.35, Math.PI * 0.5, 0, 'YXZ');
      boughDummy.updateMatrix();
      parts.push(crownBase.clone().applyMatrix4(boughDummy.matrix));
      crownBase.dispose();
    }
    baseCard.dispose();
    const merged = mergeGeometries(parts, false);
    parts.forEach((p) => p.dispose());
    return merged ?? new THREE.PlaneGeometry(2, 2);
  };

  const trunkInstGeo = new THREE.CylinderGeometry(0.11, 0.34, 10.4, 7);
  trunkInstGeo.translate(0, 5.2, 0);

  const lowerBoughGeo = buildMergedBoughTierGeo(
    [
      { y: 3.3, count: 4, radius: 1.75, scale: 1.24, pitch: 0.44 },
      { y: 4.7, count: 4, radius: 1.55, scale: 1.14, pitch: 0.38 },
      { y: 6.2, count: 4, radius: 1.38, scale: 1.02, pitch: 0.34 },
    ],
    false,
  );
  const upperBoughGeo = buildMergedBoughTierGeo(
    [
      { y: 7.7, count: 4, radius: 1.1, scale: 0.88, pitch: 0.28 },
      { y: 9.2, count: 3, radius: 0.8, scale: 0.68, pitch: 0.22 },
    ],
    true,
  );

  const outerPineCount = 136;
  const trunkInst = new THREE.InstancedMesh(trunkInstGeo, mats.treeBark, outerPineCount);
  const lowerBoughInst = new THREE.InstancedMesh(lowerBoughGeo, mats.pineFoliage, outerPineCount);
  const upperBoughInst = new THREE.InstancedMesh(upperBoughGeo, mats.pineFoliage, outerPineCount);

  const pineDummy = new THREE.Object3D();
  const pineTint = new THREE.Color();
  for (let i = 0; i < outerPineCount; i++) {
    const angle = (i / outerPineCount) * Math.PI * 2 + pineRand() * 0.14;
    const dist = 88 + pineRand() * 88;
    const tx = Math.cos(angle) * dist;
    const tz = Math.sin(angle) * dist;
    const ty = computeTerrainHeight(tx, tz) - 0.18;
    const scaleJitter = 0.84 + pineRand() * 0.38;

    pineDummy.position.set(tx, ty, tz);
    pineDummy.rotation.set((pineRand() - 0.5) * 0.04, pineRand() * Math.PI * 2, (pineRand() - 0.5) * 0.04);
    pineDummy.scale.setScalar(scaleJitter);
    pineDummy.updateMatrix();

    trunkInst.setMatrixAt(i, pineDummy.matrix);
    lowerBoughInst.setMatrixAt(i, pineDummy.matrix);
    upperBoughInst.setMatrixAt(i, pineDummy.matrix);

    const tone = 0.8 + pineRand() * 0.32;
    pineTint.setRGB(tone * 0.95, tone * 1.02, tone * 0.92);
    lowerBoughInst.setColorAt(i, pineTint);
    upperBoughInst.setColorAt(i, pineTint);
  }
  trunkInst.instanceMatrix.needsUpdate = true;
  lowerBoughInst.instanceMatrix.needsUpdate = true;
  upperBoughInst.instanceMatrix.needsUpdate = true;
  if (lowerBoughInst.instanceColor) lowerBoughInst.instanceColor.needsUpdate = true;
  if (upperBoughInst.instanceColor) upperBoughInst.instanceColor.needsUpdate = true;
  trunkInst.computeBoundingSphere();
  lowerBoughInst.computeBoundingSphere();
  upperBoughInst.computeBoundingSphere();
  levelRoot.add(trunkInst, lowerBoughInst, upperBoughInst);
  ownedGeometries.add(trunkInstGeo);
  ownedGeometries.add(lowerBoughGeo);
  ownedGeometries.add(upperBoughGeo);

  // Tactical interior compound corner pines inside perimeter with THREE.LOD (high detail <52m, low-poly >=52m)
  const lowPolyTrunkGeo = new THREE.CylinderGeometry(0.14, 0.34, 10.2, 6);
  lowPolyTrunkGeo.translate(0, 5.1, 0);
  const lowPolyCrownGeo = new THREE.PlaneGeometry(5.2, 7.6);
  ownedGeometries.add(lowPolyTrunkGeo);
  ownedGeometries.add(lowPolyCrownGeo);
  for (const [tx, tz, ts] of [
    [-62, 62, 1.0],
    [62, 62, 1.05],
    [64, -62, 1.05],
    [-63, -58, 0.96],
  ] as [number, number, number][]) {
    const lod = new THREE.LOD();
    lod.position.set(tx, 0, tz);
    lod.rotation.y = tx * 0.4;

    const treeHi = createPineTree(mats, ts);
    trackObjectGeometries(treeHi);
    lod.addLevel(treeHi, 0);

    const treeLo = new THREE.Group();
    treeLo.scale.setScalar(ts);
    const loTrunk = new THREE.Mesh(lowPolyTrunkGeo, mats.treeBark);
    const loCardA = new THREE.Mesh(lowPolyCrownGeo, mats.pineFoliage);
    loCardA.position.y = 6.2;
    const loCardB = new THREE.Mesh(lowPolyCrownGeo, mats.pineFoliage);
    loCardB.position.y = 6.2;
    loCardB.rotation.y = Math.PI * 0.5;
    treeLo.add(loTrunk, loCardA, loCardB);
    lod.addLevel(treeLo, 52);

    levelRoot.add(lod);
  }

  // Industrial Floodlight Towers (2 outdoor yard PointLights + 3 warehouse lights = 5 total PointLights)
  const towerConfigs: { x: number; z: number; rotY: number; emitPointLight?: boolean }[] = [
    { x: -20, z: 44, rotY: Math.PI * 0.82, emitPointLight: true },
    { x: 20, z: 44, rotY: -Math.PI * 0.82 },
    { x: -32, z: 10, rotY: Math.PI * 0.42 },
    { x: -22, z: -24, rotY: Math.PI * 0.2 },
    { x: 16, z: -28, rotY: -Math.PI * 0.25, emitPointLight: true },
    { x: 16, z: 26, rotY: -Math.PI * 0.65 },
  ];
  for (const tc of towerConfigs) {
    const fl = createFloodlightTower(mats);
    fl.position.set(tc.x, 0, tc.z);
    fl.rotation.y = tc.rotY;
    staticWorldGroup.add(fl);
    addBoxCollider(tc.x, 0.5, tc.z, 1.15, 1.0, 1.15, 'concrete');
    if (tc.emitPointLight) {
      const floodPool = new THREE.PointLight(0xffb668, 3.6, 32, 1.2);
      floodPool.position.set(tc.x + Math.sin(tc.rotY) * 2.6, 6.2, tc.z + Math.cos(tc.rotY) * 2.6);
      levelRoot.add(floodPool);
    }
  }

  // =========================================================================
  // 5. ZONE 1: LOGISTICS YARD (Vehicles, Containers, Barriers, Sandbags)
  // =========================================================================
  const vehicle = createArmoredVehicle(mats);
  vehicle.position.set(4.8, 0, 22.0);
  vehicle.rotation.y = 0.35;
  staticWorldGroup.add(vehicle);
  addBoxCollider(4.8, 1.15, 22.0, 2.6, 2.3, 4.9, 'metal');
  coverNodes.push(
    { id: nextId('cov'), x: 4.8, y: 0, z: 25.1, normalX: 0, normalZ: -1, halfHeight: 1.1 },
    { id: nextId('cov'), x: 4.8, y: 0, z: 18.8, normalX: 0, normalZ: 1, halfHeight: 1.1 },
    { id: nextId('cov'), x: 2.7, y: 0, z: 22.0, normalX: 1, normalZ: 0, halfHeight: 1.1 },
    { id: nextId('cov'), x: 6.9, y: 0, z: 22.0, normalX: -1, normalZ: 0, halfHeight: 1.1 },
  );

  // Parked Sedan Cover in West Container Yard (Upgraded with PolyHaven covered_car)
  addBoxCollider(-16.5, 0.85, 28.0, 2.0, 1.7, 4.4, 'metal');
  coverNodes.push(
    { id: nextId('cov'), x: -18.2, y: 0, z: 28.0, normalX: 1, normalZ: 0, halfHeight: 0.9 },
    { id: nextId('cov'), x: -14.8, y: 0, z: 28.0, normalX: -1, normalZ: 0, halfHeight: 0.9 },
  );

  const placeContainer = (
    x: number,
    y: number,
    z: number,
    rot90: boolean,
    variant: 'slate' | 'rust' | 'olive',
  ) => {
    const c = createShippingContainer(variant, mats);
    c.position.set(x, y, z);
    if (rot90) c.rotation.y = Math.PI / 2;
    staticWorldGroup.add(c);
    const w = rot90 ? 6.0 : 2.5;
    const d = rot90 ? 2.5 : 6.0;
    addBoxCollider(x, y + 1.3, z, w, 2.6, d, 'metal');

    if (y === 0) {
      const containerAo = new THREE.Mesh(
        new THREE.PlaneGeometry(w + 1.4, d + 1.4),
        mats.contactShadow,
      );
      containerAo.rotation.x = -Math.PI / 2;
      containerAo.position.set(x, 0.012, z);
      staticWorldGroup.add(containerAo);

      if (rot90) {
        coverNodes.push(
          { id: nextId('cov'), x: x - 1.5, y: 0, z: z + 2.1, normalX: 0, normalZ: -1, halfHeight: 1.3 },
          { id: nextId('cov'), x: x + 1.5, y: 0, z: z - 2.1, normalX: 0, normalZ: 1, halfHeight: 1.3 },
        );
      } else {
        coverNodes.push(
          { id: nextId('cov'), x: x + 2.1, y: 0, z: z - 1.2, normalX: -1, normalZ: 0, halfHeight: 1.3 },
          { id: nextId('cov'), x: x - 2.1, y: 0, z: z + 1.2, normalX: 1, normalZ: 0, halfHeight: 1.3 },
        );
      }
    }
  };

  // West Container Yard & South-East Staging Bays
  placeContainer(-28, 0, 18, false, 'rust');
  placeContainer(-36, 0, -2, true, 'olive');
  placeContainer(-36, 2.62, -2, true, 'slate');
  placeContainer(-28, 0, -16, false, 'slate');
  placeContainer(-48, 0, 12, false, 'olive');
  placeContainer(-52, 0, -12, true, 'rust');
  placeContainer(-46, 0, 34, true, 'slate');
  placeContainer(-24, 0, 40, true, 'olive');
  placeContainer(16, 0, 32, true, 'olive');
  placeContainer(46, 0, 38, true, 'rust');
  placeContainer(32, 0, 46, false, 'slate');
  placeContainer(18, 0, -34, false, 'rust');

  // Tapered Concrete Jersey Barriers (upgraded to PolyHaven concrete_road_barrier_02)
  const barrierHosts: { grp: THREE.Group; fallbackMeshes: THREE.Object3D[] }[] = [];
  const barrierShape = new THREE.Shape();
  barrierShape.moveTo(-0.36, 0);
  barrierShape.lineTo(0.36, 0);
  barrierShape.lineTo(0.32, 0.34);
  barrierShape.lineTo(0.16, 1.18);
  barrierShape.lineTo(-0.16, 1.18);
  barrierShape.lineTo(-0.32, 0.34);
  barrierShape.closePath();

  const barrierGeo = new THREE.ExtrudeGeometry(barrierShape, {
    depth: 3.4,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  barrierGeo.translate(0, 0, -1.7);
  barrierGeo.computeVertexNormals();
  applyBoxUVs(barrierGeo, 1.35);

  const barrierAoGeo = new THREE.PlaneGeometry(1.35, 4.1);

  const addJerseyBarrier = (x: number, z: number, rot90 = false, covY = 0) => {
    const len = 3.4;
    const w = rot90 ? len : 0.72;
    const d = rot90 ? 0.72 : len;

    const grp = new THREE.Group();
    grp.position.set(x, covY, z);
    if (rot90) grp.rotation.y = Math.PI / 2;

    const ao = new THREE.Mesh(barrierAoGeo, mats.contactShadow);
    ao.rotation.order = 'YXZ';
    ao.rotation.set(-Math.PI / 2, rot90 ? Math.PI / 2 : 0, 0);
    ao.position.set(x, covY + 0.013, z);
    staticWorldGroup.add(ao);

    const body = new THREE.Mesh(barrierGeo, mats.concrete);
    body.castShadow = true;
    body.receiveShadow = true;
    grp.add(body);

    const fallbacks: THREE.Object3D[] = [body];
    for (const ez of [-1.45, 1.45]) {
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.38, 0.45), mats.hazardConcrete);
      cap.position.set(0, 0.2, ez);
      grp.add(cap);
      fallbacks.push(cap);
    }
    levelRoot.add(grp);
    trackObjectGeometries(grp);
    barrierHosts.push({ grp, fallbackMeshes: fallbacks });

    addBoxCollider(x, covY + 0.6, z, w, 1.22, d, 'concrete');

    if (rot90) {
      coverNodes.push(
        { id: nextId('cov'), x, y: covY, z: z - 1.1, normalX: 0, normalZ: 1, halfHeight: 0.65 },
        { id: nextId('cov'), x, y: covY, z: z + 1.1, normalX: 0, normalZ: -1, halfHeight: 0.65 },
      );
    } else {
      coverNodes.push(
        { id: nextId('cov'), x: x - 1.1, y: covY, z, normalX: 1, normalZ: 0, halfHeight: 0.65 },
        { id: nextId('cov'), x: x + 1.1, y: covY, z, normalX: -1, normalZ: 0, halfHeight: 0.65 },
      );
    }
  };

  addJerseyBarrier(-4.2, 40.0, true);
  addJerseyBarrier(4.8, 37.0, true);
  addJerseyBarrier(-14.5, 14.0, false);
  addJerseyBarrier(10.5, 4.0, false);
  addJerseyBarrier(-22.0, 26.0, true);
  addJerseyBarrier(28.0, 34.0, true);
  addJerseyBarrier(52.0, 29.0, false);
  addJerseyBarrier(-14.0, -40.0, true);
  addJerseyBarrier(14.0, -40.0, true);
  addJerseyBarrier(-38.0, 22.0, false);
  // North Helipad perimeter tactical barriers
  addJerseyBarrier(-11.0, -52.0, false);
  addJerseyBarrier(11.0, -52.0, false);

  const addSandbagEmplacement = (x: number, z: number, rotY = 0, len = 3.2) => {
    const sb = createSandbagWall(len, mats);
    sb.position.set(x, 0, z);
    sb.rotation.y = rotY;
    staticWorldGroup.add(sb);
    const rot90 = Math.abs(Math.sin(rotY)) > 0.7;
    addBoxCollider(x, 0.45, z, rot90 ? 0.65 : len, 0.9, rot90 ? len : 0.65, 'dirt');
    coverNodes.push({
      id: nextId('cov'),
      x: x + Math.sin(rotY) * 1.0,
      y: 0,
      z: z + Math.cos(rotY) * 1.0,
      normalX: -Math.sin(rotY),
      normalZ: -Math.cos(rotY),
      halfHeight: 0.65,
    });
  };
  addSandbagEmplacement(0, 44.0, 0, 3.6);
  addSandbagEmplacement(-10.0, 33.5, 0.25, 3.2);
  addSandbagEmplacement(14.0, 18.0, -0.35, 3.2);
  addSandbagEmplacement(-34.0, 34.0, 0.15, 3.2);
  addSandbagEmplacement(-5.6, -44.0, 0.12, 3.0);
  addSandbagEmplacement(5.6, -44.0, -0.12, 3.0);

  // Small non-colliding field ammo tins tucked directly behind sandbag firing steps
  for (const [ax, az, rot] of [
    [-0.55, 44.75, 0.18],
    [-10.25, 34.25, -0.22],
    [-5.3, -43.25, 0.3],
  ] as [number, number, number][]) {
    const tinGrp = new THREE.Group();
    tinGrp.position.set(ax, 0, az);
    tinGrp.rotation.y = rot;
    const tin = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.2, 0.18), mats.steelContainerOlive);
    tin.position.y = 0.1;
    tin.castShadow = true;
    tinGrp.add(tin);
    const latch = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 0.05), mats.safetyOrangeBeam);
    latch.position.y = 0.16;
    tinGrp.add(latch);
    staticWorldGroup.add(tinGrp);
  }

  const heroCtx = {
    staticWorldGroup,
    levelRoot,
    mats,
    ownedGeometries,
    ownedMaterials,
    colliders,
    coverNodes,
    addBoxCollider,
    nextId,
    stripeMat,
    makeAoBoxGeo,
  };
  buildLogisticsYardHero(heroCtx);

  // =========================================================================
  // 6. ZONE 2: PRACTICAL-LIT EAST WAREHOUSE (x = 22..62, z = -22..22, h = 7.4m)
  //    Three entrances: West Blast Door, South 7.6m Loading Dock, North 6.4m Bay
  // =========================================================================
  const whMinX = WAREHOUSE_BOUNDS.minX; // 22
  const whMaxX = WAREHOUSE_BOUNDS.maxX; // 62
  const whMinZ = WAREHOUSE_BOUNDS.minZ; // -22
  const whMaxZ = WAREHOUSE_BOUNDS.maxZ; // 22
  const whRoofY = WAREHOUSE_BOUNDS.roofY; // 7.6

  // Warehouse Floor Slab (y = 0..0.14) with vertex-color corner/wall AO darkening
  const whFloorGeo = makeAoBoxGeo(40, 0.14, 44, {
    sx: 10,
    sy: 1,
    sz: 10,
    baseShade: 0.74,
    floorAo: 0.85,
    ceilingAo: 0.85,
    cornerAo: 0.52,
    uvScale: 0.3,
  });
  const whFloor = new THREE.Mesh(whFloorGeo, mats.warehouseFloor);
  whFloor.position.set(42, 0.07, 0);
  whFloor.receiveShadow = true;
  staticWorldGroup.add(whFloor);
  addBoxCollider(42, 0.07, 0, 40, 0.14, 44, 'concrete');

  // Helper for vertex-AO darkened warehouse concrete walls
  const addWhWall = (cx: number, cy: number, cz: number, w: number, h: number, d: number) => {
    const geo = makeAoBoxGeo(w, h, d, {
      baseShade: 0.66,
      floorAo: 0.48,
      ceilingAo: 0.44,
      cornerAo: 0.65,
      uvScale: 0.32,
    });
    const m = new THREE.Mesh(geo, mats.warehouseConcrete);
    m.position.set(cx, cy, cz);
    m.castShadow = true;
    m.receiveShadow = true;
    staticWorldGroup.add(m);
    addBoxCollider(cx, cy, cz, w, h, d, 'concrete');
  };

  // East Outer Wall (solid x = 61.8, z = -22..22)
  addWhWall(61.8, 3.8, 0, 0.4, 7.2, 44);

  // South Wall (z = 21.8) with 7.6m Wide Open Loading Dock Bay (x = 30.2..37.8, h = 4.5m)
  addWhWall(26.1, 3.8, 21.8, 8.2, 7.2, 0.4); // x = 22..30.2
  addWhWall(49.9, 3.8, 21.8, 24.2, 7.2, 0.4); // x = 37.8..62
  addWhWall(34.0, 5.95, 21.8, 7.6, 2.9, 0.4); // lintel y = 4.5..7.4
  // Partially raised corrugated loading bay roll-up shutter + hazard bollards
  const southShutter = new THREE.Mesh(new THREE.BoxGeometry(7.5, 1.4, 0.16), mats.steelContainerSlate);
  southShutter.position.set(34.0, 5.1, 21.56);
  staticWorldGroup.add(southShutter);
  const southHeaderTrim = new THREE.Mesh(new THREE.BoxGeometry(8.0, 0.28, 0.52), mats.hazardConcrete);
  southHeaderTrim.position.set(34.0, 4.52, 21.8);
  staticWorldGroup.add(southHeaderTrim);

  // North Wall (z = -21.8) with 6.4m Wide Open Service Portal (x = 30.8..37.2, h = 4.2m)
  addWhWall(26.4, 3.8, -21.8, 8.8, 7.2, 0.4); // x = 22..30.8
  addWhWall(49.6, 3.8, -21.8, 24.8, 7.2, 0.4); // x = 37.2..62
  addWhWall(34.0, 5.8, -21.8, 6.4, 3.2, 0.4); // lintel y = 4.2..7.4
  const northHeaderTrim = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.28, 0.52), mats.hazardConcrete);
  northHeaderTrim.position.set(34.0, 4.22, -21.8);
  staticWorldGroup.add(northHeaderTrim);

  // West Facade Wall (x = 22.2) with Blast Door (z = -2.2..-0.2) + Observation Glass Window (z = 3.5..10.5)
  addWhWall(22.2, 3.8, -12.1, 0.4, 7.2, 19.8); // z = -22..-2.2
  addWhWall(22.2, 5.1, -1.2, 0.4, 4.6, 2.0); // over Blast Door (y = 2.8..7.4)
  addWhWall(22.2, 3.8, 1.65, 0.4, 7.2, 3.7); // pillar z = -0.2..3.5
  addWhWall(22.2, 0.65, 7.0, 0.4, 1.0, 7.0); // window sill z = 3.5..10.5 (y = 0.15..1.15)
  addWhWall(22.2, 4.9, 7.0, 0.4, 5.0, 7.0); // above window (y = 2.4..7.4)
  addWhWall(22.2, 3.8, 16.25, 0.4, 7.2, 11.5); // z = 10.5..22

  // Exterior Warehouse Plinths, Steel Window Mullions & Entrance Sconce
  for (const mx of [5.2, 7.0, 8.8]) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.44, 1.32, 0.08), mats.gunMetalDark);
    mullion.position.set(22.2, 1.78, mx);
    staticWorldGroup.add(mullion);
  }
  const doorJamb = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.28, 2.2), mats.hazardConcrete);
  doorJamb.position.set(22.2, 2.85, -1.2);
  staticWorldGroup.add(doorJamb);
  const sconceHousing = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.32), mats.gunMetalDark);
  sconceHousing.position.set(21.9, 3.1, -2.5);
  staticWorldGroup.add(sconceHousing);
  const sconceLens = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.24), mats.beaconGlow);
  sconceLens.position.set(21.84, 3.06, -2.5);
  staticWorldGroup.add(sconceLens);

  // Destructible Tempered Observation Window in Warehouse West Wall
  const glassId = nextId('glass');
  const glassMesh = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.28, 6.9), mats.glass);
  glassMesh.position.set(22.2, 1.78, 7.0);
  levelRoot.add(glassMesh);
  ownedGeometries.add(glassMesh.geometry);
  const glassCol = addBoxCollider(22.2, 1.78, 7.0, 0.14, 1.28, 6.9, 'glass', {
    isThinPenetrable: true,
    destructibleId: glassId,
  });
  destructibles.push({
    id: glassId,
    colliderId: glassCol.id,
    kind: 'glass',
    hp: 35,
    x: 22.2,
    y: 1.78,
    z: 7.0,
    mesh: glassMesh,
    destroyed: false,
  });

  // Interactive Hinged Steel Blast Door (Warehouse West Entrance)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(22.2, 0.14, -2.2);
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.62, 1.98), mats.steelStructural);
  doorLeaf.position.set(0, 1.31, 0.99);
  doorLeaf.castShadow = true;
  doorPivot.add(doorLeaf);
  const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.3, 1.94), mats.hazardConcrete);
  doorStripe.position.set(0, 1.22, 0.99);
  doorPivot.add(doorStripe);
  const doorHandle = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.07, 0.18), mats.brass);
  doorHandle.position.set(0, 1.15, 1.72);
  doorPivot.add(doorHandle);
  levelRoot.add(doorPivot);
  trackObjectGeometries(doorPivot);

  const doorId = nextId('door');
  const doorCol = addBoxCollider(22.2, 1.45, -1.21, 0.16, 2.62, 1.98, 'metal', { doorId });
  const initDoorBounds = computeRotatedObbBounds(
    22.2,
    doorCol.minY,
    doorCol.maxY,
    -2.2,
    0,
    0.99,
    0.08,
    0.99,
    0,
  );
  doorCol.obb = initDoorBounds.obb;
  doors.push({
    id: doorId,
    colliderId: doorCol.id,
    pivot: doorPivot,
    closedAngle: 0,
    openAngle: -Math.PI * 0.56,
    currentAngle: 0,
    isOpen: false,
    hingeX: 22.2,
    hingeZ: -2.2,
    width: 1.98,
    height: 2.62,
    thickness: 0.16,
  });

  // Warehouse Roof Slabs (y = 7.2..7.6, top at 7.6m) leaving Roof Stair Hatch Open (x = 58.2..61.0, z = -20.5..-12.8)
  const addRoofSlab = (cx: number, cz: number, w: number, d: number) => {
    const rGeo = makeAoBoxGeo(w, 0.4, d, {
      baseShade: 0.72,
      floorAo: 0.46,
      ceilingAo: 0.92,
      cornerAo: 0.78,
      uvScale: 0.3,
    });
    const slab = new THREE.Mesh(rGeo, mats.warehouseConcrete);
    slab.position.set(cx, 7.4, cz);
    slab.castShadow = true;
    slab.receiveShadow = true;
    staticWorldGroup.add(slab);
    addBoxCollider(cx, 7.4, cz, w, 0.4, d, 'concrete');
  };
  addRoofSlab(40.1, 0, 36.2, 44.0); // West major deck (x = 22..58.2, z = -22..22)
  addRoofSlab(60.1, 4.6, 3.8, 34.8); // East-South deck (x = 58.2..62, z = -12.8..22)
  addRoofSlab(60.1, -21.25, 3.8, 1.5); // East-North rim (x = 58.2..62, z = -22..-20.5)
  addRoofSlab(61.5, -16.65, 1.0, 7.7); // East outer strip (x = 61..62, z = -20.5..-12.8)

  buildEastWarehouseHero(heroCtx);

  // Comms Relay Terminal at (55.5, 0.14, 0)
  const terminalGroup = new THREE.Group();
  terminalGroup.position.set(55.5, 0.14, 0);
  const desk = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.95, 1.9), mats.steelStructural);
  desk.position.y = 0.475;
  desk.castShadow = true;
  terminalGroup.add(desk);

  const monitor = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.55, 0.92), mats.gunMetalDark);
  monitor.position.set(0.1, 1.25, 0);
  terminalGroup.add(monitor);

  const commsScreenMat = new THREE.MeshStandardMaterial({
    color: 0xf0a63a,
    emissive: 0xd97706,
    emissiveIntensity: 0.78,
    roughness: 0.25,
  });
  ownedMaterials.add(commsScreenMat);
  const screenFace = new THREE.Mesh(new THREE.PlaneGeometry(0.82, 0.44), commsScreenMat);
  screenFace.rotation.y = -Math.PI / 2;
  screenFace.position.set(0.035, 1.25, 0);
  terminalGroup.add(screenFace);
  staticWorldGroup.add(terminalGroup);
  addBoxCollider(55.5, 0.84, 0, 1.1, 1.4, 1.9, 'metal');

  const commsBeaconMat = new THREE.MeshBasicMaterial({
    color: 0xf59e0b,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  ownedMaterials.add(commsBeaconMat);
  const commsBeaconMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.36, 2.2, 14, 1, true),
    commsBeaconMat,
  );
  commsBeaconMesh.position.set(55.5, 2.3, 0);
  commsBeaconMesh.visible = false;
  levelRoot.add(commsBeaconMesh);
  ownedGeometries.add(commsBeaconMesh.geometry);

  // 3 Practical Warehouse Interior PointLights (fixtures & cones handled in buildEastWarehouseHero)
  const warehouseLights: { x: number; y: number; z: number; color: number; intensity: number; dist: number }[] = [
    { x: 34.0, y: 5.2, z: 12.0, color: 0xffac54, intensity: 3.8, dist: 32 },
    { x: 53.5, y: 3.0, z: 0.0, color: 0x9ad8ff, intensity: 3.4, dist: 20 },
    { x: 44.0, y: 5.2, z: -12.0, color: 0xffb45c, intensity: 3.8, dist: 32 },
  ];
  for (const wl of warehouseLights) {
    const pt = new THREE.PointLight(wl.color, wl.intensity, wl.dist, 1.2);
    pt.position.set(wl.x, wl.y, wl.z);
    levelRoot.add(pt);
  }

  // Interior Warehouse Mezzanine Deck (x = 52..61.4, z = -20..-10, top y = 3.60)
  const mezzDeck = new THREE.Mesh(new THREE.BoxGeometry(9.4, 0.24, 10.0), mats.steelGrate);
  mezzDeck.position.set(56.7, 3.48, -15.0);
  mezzDeck.castShadow = true;
  mezzDeck.receiveShadow = true;
  staticWorldGroup.add(mezzDeck);
  addBoxCollider(56.7, 3.48, -15.0, 9.4, 0.24, 10.0, 'metal');
  // Mezzanine support columns & guardrails
  for (const [mx, mz] of [
    [52.2, -19.8],
    [52.2, -10.2],
  ]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, 3.4, 0.24), mats.steelStructural);
    col.position.set(mx, 1.84, mz);
    staticWorldGroup.add(col);
    addBoxCollider(mx, 1.84, mz, 0.26, 3.4, 0.26, 'metal');
  }
  // Mezzanine West guardrail (leaving x = 52, z = -13..-11 clear for lower stair arrival)
  for (const [gx, gz, gw, gd] of [
    [52.05, -16.5, 0.12, 7.0],
    [55.3, -10.05, 6.6, 0.12],
  ] as [number, number, number, number][]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(gw, 0.92, gd), mats.steelStructural);
    rail.position.set(gx, 4.06, gz);
    staticWorldGroup.add(rail);
    addBoxCollider(gx, 4.06, gz, gw, 0.92, gd, 'metal');
  }
  coverNodes.push(
    { id: nextId('cov'), x: 53.0, y: 3.6, z: -16.0, normalX: 1, normalZ: 0, halfHeight: 0.7 },
    { id: nextId('cov'), x: 55.2, y: 3.6, z: -11.0, normalX: 0, normalZ: 1, halfHeight: 0.7 },
    { id: nextId('cov'), x: 56.5, y: 3.6, z: -18.5, normalX: 0, normalZ: 1, halfHeight: 0.8 },
  );

  // Lower Interior Stairs: Ground (x = 45.6, y = 0.14) -> Mezzanine (x = 52.0, y = 3.60) at z = -12.0
  const mezzSteps = 11;
  for (let s = 0; s < mezzSteps; s++) {
    const t = (s + 1) / mezzSteps;
    const stepTop = 0.14 + t * (3.6 - 0.14);
    const sx = 45.7 + s * 0.57;
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.2, 1.9), mats.steelGrate);
    step.position.set(sx, stepTop - 0.1, -12.0);
    step.castShadow = true;
    step.receiveShadow = true;
    staticWorldGroup.add(step);
    addBoxCollider(sx, stepTop * 0.5, -12.0, 0.62, stepTop, 1.9, 'metal');
  }

  // Upper Interior Stairs: Mezzanine (z = -10.8, y = 3.60) -> Warehouse Roof Hatch (z = -19.2, y = 7.60) at x = 59.6
  const roofHatchSteps = 13;
  for (let s = 0; s < roofHatchSteps; s++) {
    const t = (s + 1) / roofHatchSteps;
    const stepTop = 3.6 + t * (whRoofY - 3.6);
    const sz = -11.2 - s * 0.64;
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.2, 0.68), mats.steelGrate);
    step.position.set(59.6, stepTop - 0.1, sz);
    step.castShadow = true;
    step.receiveShadow = true;
    staticWorldGroup.add(step);
    const colH = stepTop - 3.6;
    addBoxCollider(59.6, 3.6 + colH * 0.5, sz, 1.85, colH, 0.68, 'metal');
  }
  // Roof Stairwell Safety Parapet & Penthouse Hood around hatch (x = 58.2..61.0, z = -20.5..-12.8)
  addBoxCollider(58.2, 8.1, -16.65, 0.18, 1.0, 7.7, 'metal');
  addBoxCollider(59.6, 8.1, -12.8, 2.8, 1.0, 0.18, 'metal');
  const hatchRailW = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.0, 7.7), mats.steelStructural);
  hatchRailW.position.set(58.2, 8.1, -16.65);
  staticWorldGroup.add(hatchRailW);
  const hatchRailS = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.0, 0.16), mats.steelStructural);
  hatchRailS.position.set(59.6, 8.1, -12.8);
  staticWorldGroup.add(hatchRailS);
  const hatchRoof = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.18, 6.2), mats.steelContainerSlate);
  hatchRoof.position.set(59.6, 9.9, -15.8);
  hatchRoof.castShadow = true;
  staticWorldGroup.add(hatchRoof);

  // =========================================================================
  // 7. ZONE 3: VERTICAL ROOFTOPS, OVERHEAD GANTRIES, SILOS & NORTH HELIPAD
  // =========================================================================
  // 7A. Central Watchtower at (-8, 0, -6) with East & North Gantry Openings
  const tower = createWatchtower(mats, { north: true, east: true });
  tower.position.set(-8, 0, -6);
  staticWorldGroup.add(tower);

  addBoxCollider(-8, 3.8, -6, 4.6, 0.24, 4.6, 'metal'); // Deck top = 3.92
  for (const [px, pz] of [
    [-10, -8],
    [-6, -8],
    [-10, -4],
    [-6, -4],
  ]) {
    addBoxCollider(px, 2.5, pz, 0.35, 5.0, 0.35, 'metal');
  }
  // West parapet + split North/East parapets matching Watchtower openings
  addBoxCollider(-10.19, 4.44, -6, 0.24, 1.05, 4.4, 'concrete');
  addBoxCollider(-9.68, 4.44, -8.19, 1.24, 1.05, 0.24, 'concrete');
  addBoxCollider(-6.32, 4.44, -8.19, 1.24, 1.05, 0.24, 'concrete');
  addBoxCollider(-5.81, 4.44, -7.65, 0.24, 1.05, 1.1, 'concrete');
  addBoxCollider(-5.81, 4.44, -4.35, 0.24, 1.05, 1.1, 'concrete');
  coverNodes.push(
    { id: nextId('cov'), x: -9.2, y: 3.92, z: -7.1, normalX: 1, normalZ: 0, halfHeight: 0.75 },
    { id: nextId('cov'), x: -6.8, y: 3.92, z: -7.1, normalX: 0, normalZ: 1, halfHeight: 0.75 },
  );
  addSecurityCameraPod(staticWorldGroup, mats, -10.22, 5.14, -8.2, -Math.PI * 0.78, -0.32);

  // Watchtower South Access Ramp: (-8, 0, 5.4) -> (-8, 3.8, -2.8)
  const rampSteps = 12;
  for (let s = 0; s < rampSteps; s++) {
    const t = (s + 1) / rampSteps;
    const stepH = t * 3.8;
    const stepZ = 4.9 - s * 0.66;
    const stepMesh = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.22, 0.7), mats.steelGrate);
    stepMesh.position.set(-8, stepH - 0.11, stepZ);
    stepMesh.castShadow = true;
    stepMesh.receiveShadow = true;
    staticWorldGroup.add(stepMesh);
    addBoxCollider(-8, stepH / 2, stepZ, 1.9, stepH, 0.7, 'metal');
  }

  // Helper for Overhead Steel Gantry Deck Spans
  const addGantrySpan = (
    cx: number,
    cz: number,
    w: number,
    d: number,
    railNorth: boolean,
    railSouth: boolean,
    railWest: boolean,
    railEast: boolean,
    bentXs?: number[],
    bentZs?: number[],
  ) => {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(w, 0.24, d), mats.steelGrate);
    deck.position.set(cx, 3.68, cz);
    deck.castShadow = true;
    deck.receiveShadow = true;
    staticWorldGroup.add(deck);
    addBoxCollider(cx, 3.68, cz, w, 0.24, d, 'metal'); // top = 3.80

    const railH = 0.96;
    const railY = 3.8 + railH * 0.5;
    if (railNorth) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(w, railH, 0.12), mats.steelStructural);
      r.position.set(cx, railY, cz - d * 0.5 + 0.06);
      staticWorldGroup.add(r);
      addBoxCollider(cx, railY, cz - d * 0.5 + 0.06, w, railH, 0.14, 'metal');
    }
    if (railSouth) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(w, railH, 0.12), mats.steelStructural);
      r.position.set(cx, railY, cz + d * 0.5 - 0.06);
      staticWorldGroup.add(r);
      addBoxCollider(cx, railY, cz + d * 0.5 - 0.06, w, railH, 0.14, 'metal');
    }
    if (railWest) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, railH, d), mats.steelStructural);
      r.position.set(cx - w * 0.5 + 0.06, railY, cz);
      staticWorldGroup.add(r);
      addBoxCollider(cx - w * 0.5 + 0.06, railY, cz, 0.14, railH, d, 'metal');
    }
    if (railEast) {
      const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, railH, d), mats.steelStructural);
      r.position.set(cx + w * 0.5 - 0.06, railY, cz);
      staticWorldGroup.add(r);
      addBoxCollider(cx + w * 0.5 - 0.06, railY, cz, 0.14, railH, d, 'metal');
    }
    if (bentXs) {
      for (const bx of bentXs) {
        for (const offsetZ of [-d * 0.42, d * 0.42]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.6, 0.26), mats.steelStructural);
          leg.position.set(bx, 1.8, cz + offsetZ);
          leg.castShadow = true;
          staticWorldGroup.add(leg);
          addBoxCollider(bx, 1.8, cz + offsetZ, 0.28, 3.6, 0.28, 'metal');
        }
      }
    }
    if (bentZs) {
      for (const bz of bentZs) {
        for (const offsetX of [-w * 0.42, w * 0.42]) {
          const leg = new THREE.Mesh(new THREE.BoxGeometry(0.26, 3.6, 0.26), mats.steelStructural);
          leg.position.set(cx + offsetX, 1.8, bz);
          leg.castShadow = true;
          staticWorldGroup.add(leg);
          addBoxCollider(cx + offsetX, 1.8, bz, 0.28, 3.6, 0.28, 'metal');
        }
      }
    }
  };

  // 7B. East Gantry Bridge (Watchtower x = -5.7 -> Warehouse West Overlook x = 22.0, z = -6)
  addGantrySpan(8.15, -6.0, 27.7, 2.4, true, true, false, false, [4.5, 14.5]);
  coverNodes.push(
    { id: nextId('cov'), x: 4.5, y: 3.8, z: -6.0, normalX: 0, normalZ: 1, halfHeight: 0.7 },
    { id: nextId('cov'), x: 14.5, y: 3.8, z: -6.0, normalX: 0, normalZ: -1, halfHeight: 0.7 },
  );

  // Warehouse West Overlook Balcony (x = 19.6..22.0, z = -12..-4.8) + Stairs to Roof (y = 3.8 -> 7.6)
  addGantrySpan(20.8, -8.4, 2.4, 7.2, false, true, false, false, undefined, [-11.5]);
  // Exterior West Staircase ascending North along x = 20.8 from z = -11.6 (y=3.8) to z = -19.8 (y=7.6)
  for (let s = 0; s < 12; s++) {
    const t = (s + 1) / 12;
    const stepTop = 3.8 + t * (whRoofY - 3.8);
    const sz = -12.1 - s * 0.66;
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.2, 0.68), mats.steelGrate);
    step.position.set(20.8, stepTop - 0.1, sz);
    step.castShadow = true;
    staticWorldGroup.add(step);
    const hCol = stepTop - 3.6;
    addBoxCollider(20.8, 3.6 + hCol * 0.5, sz, 2.1, hCol, 0.68, 'metal');
  }
  const westTopLanding = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.24, 2.6), mats.steelGrate);
  westTopLanding.position.set(20.8, 7.48, -20.6);
  staticWorldGroup.add(westTopLanding);
  addBoxCollider(20.8, 7.48, -20.6, 2.4, 0.24, 2.6, 'metal');

  // 7C. North Gantry Spine (x = -8, z = -8.3..-32.7) -> North Helipad Overlook Bridge (x = -46..23.3, z = -34)
  addGantrySpan(-8.0, -20.5, 2.4, 24.4, false, false, true, true, undefined, [-18, -27]);
  addGantrySpan(-11.35, -34.0, 69.3, 2.6, false, false, false, false, [-36, -18, 12]);
  // Split North/South rails on North Gantry Bridge leaving junctions open at x = -8, x = -44, and x = 20.7..23.3
  for (const [rx, rw, rz] of [
    [-27.5, 33.0, -35.24],
    [7.65, 31.3, -35.24],
    [-26.0, 32.0, -32.76],
    [6.9, 27.6, -32.76],
  ] as [number, number, number][]) {
    const rail = new THREE.Mesh(new THREE.BoxGeometry(rw, 0.96, 0.12), mats.steelStructural);
    rail.position.set(rx, 4.28, rz);
    staticWorldGroup.add(rail);
    addBoxCollider(rx, 4.28, rz, rw, 0.96, 0.14, 'metal');
  }
  coverNodes.push(
    { id: nextId('cov'), x: -34.0, y: 3.8, z: -34.0, normalX: 0, normalZ: 1, halfHeight: 0.7 },
    { id: nextId('cov'), x: -22.0, y: 3.8, z: -34.0, normalX: 0, normalZ: -1, halfHeight: 0.7 },
    { id: nextId('cov'), x: -8.0, y: 3.8, z: -34.0, normalX: 0, normalZ: -1, halfHeight: 0.7 },
    { id: nextId('cov'), x: 10.0, y: 3.8, z: -34.0, normalX: 0, normalZ: -1, halfHeight: 0.7 },
  );

  // East Wing of North Gantry Bridge ascending to Warehouse Roof NW Edge (x = 20.8..24.0, z = -34..-22)
  for (let s = 0; s < 12; s++) {
    const t = (s + 1) / 12;
    const stepTop = 3.8 + t * (whRoofY - 3.8);
    const sz = -32.2 + s * 0.86;
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.2, 0.88), mats.steelGrate);
    step.position.set(22.2, stepTop - 0.1, sz);
    step.castShadow = true;
    staticWorldGroup.add(step);
    const hCol = stepTop - 3.6;
    addBoxCollider(22.2, 3.6 + hCol * 0.5, sz, 2.1, hCol, 0.88, 'metal');
  }

  // 7D. NW Fuel Silos (-50, -34) & (-50, -46) + External Stairs up to NW Gantry (-44, 0, -22 -> -32.8)
  for (const [sx, sz] of [
    [-50, -34],
    [-50, -46],
  ]) {
    const siloAo = new THREE.Mesh(new THREE.PlaneGeometry(8.6, 8.6), mats.contactShadow);
    siloAo.rotation.x = -Math.PI / 2;
    siloAo.position.set(sx, 0.012, sz);
    staticWorldGroup.add(siloAo);

    const silo = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.1, 9.0, 20), mats.steelContainerSlate);
    silo.position.set(sx, 4.5, sz);
    silo.castShadow = true;
    silo.receiveShadow = true;
    staticWorldGroup.add(silo);
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(3.1, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.5),
      mats.concreteTrim,
    );
    dome.position.set(sx, 9.0, sz);
    staticWorldGroup.add(dome);
    addBoxCollider(sx, 4.5, sz, 5.8, 9.0, 5.8, 'metal');
    coverNodes.push({
      id: nextId('cov'),
      x: sx + 3.9,
      y: 0,
      z: sz,
      normalX: -1,
      normalZ: 0,
      halfHeight: 1.4,
    });
  }
  const pipeBridge = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 12, 10), mats.gunMetal);
  pipeBridge.rotation.x = Math.PI / 2;
  pipeBridge.position.set(-50, 7.2, -40);
  staticWorldGroup.add(pipeBridge);

  // NW External Silo Stairs: (-44, 0, -21.5) -> (-44, 3.8, -32.7)
  for (let s = 0; s < 12; s++) {
    const t = (s + 1) / 12;
    const stepTop = t * 3.8;
    const sz = -21.8 - s * 0.92;
    const step = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.22, 0.96), mats.steelGrate);
    step.position.set(-44, stepTop - 0.11, sz);
    step.castShadow = true;
    staticWorldGroup.add(step);
    addBoxCollider(-44, stepTop * 0.5, sz, 2.0, stepTop, 0.96, 'metal');
  }

  // 7E. Warehouse Flat Rooftop Parapets, HVAC Cover Units & Comms Dish (y = 7.6)
  const addRoofParapet = (cx: number, cz: number, w: number, d: number) => {
    const p = new THREE.Mesh(new THREE.BoxGeometry(w, 1.05, d), mats.concreteTrim);
    p.position.set(cx, whRoofY + 0.525, cz);
    p.castShadow = true;
    staticWorldGroup.add(p);
    addBoxCollider(cx, whRoofY + 0.525, cz, w, 1.05, d, 'concrete');
  };
  addRoofParapet(42.0, 21.8, 40.0, 0.35); // South roof parapet
  addRoofParapet(61.8, 0, 0.35, 44.0); // East roof parapet
  addRoofParapet(43.2, -21.8, 37.6, 0.35); // North roof parapet (leaves x = 22..24.4 open for stair arrival!)
  addRoofParapet(22.2, 2.0, 0.35, 36.0); // West roof parapet (leaves z = -22..-16 open for West stair arrival!)

  // Rooftop HVAC & Skylights built inside buildEastWarehouseHero; preserve Comms Dish on NE roof
  const dishMast = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.14, 2.4, 8), mats.gunMetalDark);
  dishMast.position.set(53.0, whRoofY + 1.2, 14.0);
  staticWorldGroup.add(dishMast);
  const dish = new THREE.Mesh(new THREE.ConeGeometry(1.3, 0.55, 16, 1, true), mats.steelContainerSlate);
  dish.position.set(53.0, whRoofY + 2.5, 14.0);
  dish.rotation.x = Math.PI * 0.65;
  staticWorldGroup.add(dish);

  // 7F. North Extraction Helipad (x = 0, y = 0.25, z = -56)
  const padMesh = new THREE.Mesh(new THREE.CylinderGeometry(6.4, 6.8, 0.25, 12), mats.concreteTrim);
  padMesh.position.set(0, 0.125, -56);
  padMesh.receiveShadow = true;
  staticWorldGroup.add(padMesh);
  addBoxCollider(0, 0.125, -56, 12.0, 0.25, 12.0, 'concrete');

  for (const [hx, hw, hd] of [
    [-1.1, 0.4, 3.0],
    [1.1, 0.4, 3.0],
    [0, 2.6, 0.4],
  ] as [number, number, number][]) {
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(hw, hd), stripeMat);
    bar.rotation.x = -Math.PI / 2;
    bar.position.set(hx, 0.258, -56);
    staticWorldGroup.add(bar);
  }

  // Helipad corner perimeter stencil brackets & wind-sock mast
  for (const [sx, sz] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ]) {
    const bx = sx * 4.4;
    const bz = -56 + sz * 4.4;
    const armX = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.18), stripeMat);
    armX.rotation.x = -Math.PI / 2;
    armX.position.set(bx - sx * 0.46, 0.258, bz);
    staticWorldGroup.add(armX);
    const armZ = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 1.1), stripeMat);
    armZ.rotation.x = -Math.PI / 2;
    armZ.position.set(bx, 0.258, bz - sz * 0.46);
    staticWorldGroup.add(armZ);
  }
  const sockFooting = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.18, 0.55), mats.concreteTrim);
  sockFooting.position.set(7.8, 0.09, -61.8);
  staticWorldGroup.add(sockFooting);
  const sockPole = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.06, 3.6, 8), mats.steelStructural);
  sockPole.position.set(7.8, 1.85, -61.8);
  sockPole.castShadow = true;
  staticWorldGroup.add(sockPole);
  const sockArm = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.45, 6), mats.gunMetalDark);
  sockArm.rotation.z = Math.PI / 2;
  sockArm.position.set(8.0, 3.56, -61.8);
  staticWorldGroup.add(sockArm);
  const sockCone = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.07, 0.85, 10), mats.safetyOrangeBeam);
  sockCone.rotation.z = Math.PI * 0.42;
  sockCone.position.set(8.42, 3.44, -61.8);
  sockCone.castShadow = true;
  staticWorldGroup.add(sockCone);

  const evacRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.55,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  ownedMaterials.add(evacRingMat);
  const evacRing = new THREE.Mesh(new THREE.RingGeometry(2.8, 3.4, 32), evacRingMat);
  evacRing.rotation.x = -Math.PI / 2;
  evacRing.position.set(0, 0.27, -56);
  levelRoot.add(evacRing);
  ownedGeometries.add(evacRing.geometry);

  const evacBeaconMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  ownedMaterials.add(evacBeaconMat);
  const evacBeacon = new THREE.Mesh(
    new THREE.CylinderGeometry(2.9, 3.3, 16, 24, 1, true),
    evacBeaconMat,
  );
  evacBeacon.position.set(0, 8.25, -56);
  levelRoot.add(evacBeacon);
  ownedGeometries.add(evacBeacon.geometry);

  // Stage 3 Extraction UH-60 Chopper (strictly hidden until Extraction Finale activation)
  const extractionChopper = createExtractionChopper(mats);
  extractionChopper.group.visible = false;
  extractionChopper.group.position.set(0, 48, -56);
  extractionChopper.group.rotation.y = Math.PI * 0.88;
  extractionChopper.searchlight.intensity = 0;
  levelRoot.add(extractionChopper.group);
  trackObjectGeometries(extractionChopper.group);
  let chopperFlightTime = 0;

  // =========================================================================
  // 8. DESTRUCTIBLE SUPPLY CRATES & EXPLOSIVE FUEL DRUMS (Across All 3 Zones)
  // =========================================================================
  const crateHosts: { grp: THREE.Group; size: number; idx: number }[] = [];
  const drumHosts: { grp: THREE.Group }[] = [];

  const addCrate = (x: number, z: number, size = 1.25, y = 0) => {
    const id = nextId('crate');
    const mesh = createWoodCrate(size, size, size, mats);
    mesh.position.set(x, y, z);
    levelRoot.add(mesh);
    trackObjectGeometries(mesh);
    crateHosts.push({ grp: mesh, size, idx: crateHosts.length });
    const col = addBoxCollider(x, y + size / 2, z, size, size, size, 'wood', {
      destructibleId: id,
    });
    destructibles.push({
      id,
      colliderId: col.id,
      kind: 'crate',
      hp: 65,
      x,
      y,
      z,
      mesh,
      destroyed: false,
    });
  };

  addCrate(-18.0, 34.0, 1.25);
  addCrate(10.5, 29.0, 1.35);
  addCrate(-24.0, 8.0, 1.25);
  addCrate(17.5, -16.0, 1.3);
  addCrate(-16.0, -32.0, 1.25);
  addCrate(31.0, 16.5, 1.25, 0.14); // Inside Warehouse South Dock
  addCrate(45.0, -4.0, 1.3, 0.14); // Inside Warehouse Central Hall
  addCrate(38.0, -16.0, 1.25, whRoofY); // Warehouse Rooftop

  const addDrum = (x: number, z: number, y = 0) => {
    const id = nextId('drum');
    const mesh = createFuelDrum(mats);
    mesh.position.set(x, y, z);
    levelRoot.add(mesh);
    trackObjectGeometries(mesh);
    drumHosts.push({ grp: mesh });
    const col = addBoxCollider(x, y + 0.58, z, 0.86, 1.16, 0.86, 'metal', {
      destructibleId: id,
    });
    destructibles.push({
      id,
      colliderId: col.id,
      kind: 'drum',
      hp: 45,
      x,
      y,
      z,
      mesh,
      destroyed: false,
    });
  };

  addDrum(-19.5, 22.0);
  addDrum(12.5, 15.0);
  addDrum(-16.0, -14.0);
  addDrum(16.0, -24.0);
  addDrum(7.0, -42.0);
  addDrum(32.5, 6.5, 0.14); // Warehouse Interior
  addDrum(46.0, 16.0, 0.14); // Warehouse Interior
  addDrum(-38.0, -28.0); // Near NW Silos

  // =========================================================================
  // 9. TACTICAL SUPPLY PICKUPS & HOLDOUT QUARTERMASTER CRATE
  // =========================================================================
  const addPickup = (x: number, z: number, kind: 'ammo' | 'armor' | 'medkit', surfaceY = 0) => {
    const g = new THREE.Group();
    const baseY = surfaceY + 0.26;
    g.position.set(x, baseY, z);
    const baseColor = kind === 'armor' ? 0x3b82f6 : kind === 'medkit' ? 0x22c55e : 0xf59e0b;
    const caseBody = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.26, 0.44), mats.polymer);
    caseBody.castShadow = true;
    g.add(caseBody);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.06, 0.46), mats.steelStructural);
    lid.position.y = 0.14;
    g.add(lid);
    const statusMat = new THREE.MeshStandardMaterial({
      color: baseColor,
      emissive: baseColor,
      emissiveIntensity: 0.75,
      roughness: 0.28,
    });
    ownedMaterials.add(statusMat);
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

  addPickup(-5.0, 46.0, 'ammo', 0);
  addPickup(13.0, 26.0, 'armor', 0);
  addPickup(-30.0, 4.0, 'medkit', 0);
  addPickup(36.0, 18.0, 'armor', 0.14); // Warehouse South Dock
  addPickup(55.5, -16.0, 'medkit', 3.6); // Warehouse Mezzanine
  addPickup(38.0, -6.0, 'ammo', whRoofY); // Warehouse Rooftop
  addPickup(-8.0, -34.0, 'armor', 3.8); // North Gantry Overlook
  addPickup(-10.0, -48.0, 'medkit', 0); // North Helipad Approach

  // Holdout Quartermaster Armory Crate at (6.5, 0, 44.0)
  const qmX = 6.5;
  const qmZ = 44.0;
  const qmGroup = new THREE.Group();
  qmGroup.position.set(qmX, 0, qmZ);

  const qmBase = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.86, 1.15), mats.steelContainerOlive);
  qmBase.position.y = 0.43;
  qmBase.castShadow = true;
  qmBase.receiveShadow = true;
  qmGroup.add(qmBase);

  const qmTrim = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.1, 1.22), mats.hazardConcrete);
  qmTrim.position.y = 0.88;
  qmGroup.add(qmTrim);

  const qmScreenMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x0ea5e9,
    emissiveIntensity: 0.72,
    roughness: 0.28,
  });
  ownedMaterials.add(qmScreenMat);
  const qmScreen = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.42, 0.08),
    qmScreenMat,
  );
  qmScreen.position.set(0, 1.16, 0.25);
  qmScreen.rotation.x = -0.35;
  qmGroup.add(qmScreen);

  const qmHoloMat = new THREE.MeshBasicMaterial({
    color: 0xe08a2e,
    wireframe: true,
    transparent: true,
    opacity: 0.85,
  });
  ownedMaterials.add(qmHoloMat);
  const qmHolo = new THREE.Mesh(
    new THREE.OctahedronGeometry(0.22, 0),
    qmHoloMat,
  );
  qmHolo.position.set(0, 1.75, 0);
  qmGroup.add(qmHolo);

  const qmRingMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  ownedMaterials.add(qmRingMat);
  const qmRing = new THREE.Mesh(
    new THREE.RingGeometry(1.35, 1.55, 24),
    qmRingMat,
  );
  qmRing.rotation.x = -Math.PI / 2;
  qmRing.position.y = 0.03;
  qmGroup.add(qmRing);
  qmGroup.visible = false;
  levelRoot.add(qmGroup);
  trackObjectGeometries(qmGroup);

  colliders.push({
    id: nextId('qm_crate'),
    minX: qmX - 0.92,
    minY: 0,
    minZ: qmZ - 0.62,
    maxX: qmX + 0.92,
    maxY: 0.96,
    maxZ: qmZ + 0.62,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
  });

  // =========================================================================
  // 10. CURATED INSTANCED MICRO-PROPS (ART-DIRECTED CLUSTERS, CLEAN ROADWAY)
  // =========================================================================
  let propSeed = 20736;
  const pRand = () => {
    propSeed = (propSeed * 16807) % 2147483647;
    return (propSeed - 1) / 2147483646;
  };
  const pDummy = new THREE.Object3D();
  const inWarehouseFloor = (x: number, z: number) =>
    x >= whMinX - 0.8 && x <= whMaxX + 0.8 && z >= whMinZ - 0.8 && z <= whMaxZ + 0.8;

  // 10A. Gravel / Rubble Pebbles strictly tucked along outer wall shoulders & container edges (960 instances)
  const pebbleCount = 960;
  const pebbleGeo = new THREE.DodecahedronGeometry(0.06, 0);
  const pebbleInst = new THREE.InstancedMesh(pebbleGeo, mats.concreteTrim, pebbleCount);
  for (let i = 0; i < pebbleCount; i++) {
    let px: number;
    let pz: number;
    if (i < 580) {
      const side = i % 4;
      const offset = (pRand() * 2 - 1) * 69;
      px = side === 0 ? -70.8 + pRand() * 3.8 : side === 1 ? 70.8 - pRand() * 3.8 : offset;
      pz = side === 2 ? -70.8 + pRand() * 3.8 : side === 3 ? 70.8 - pRand() * 3.8 : offset;
    } else {
      px = (i % 2 === 0 ? -1 : 1) * (8.5 + pRand() * 58);
      pz = (pRand() * 2 - 1) * 65;
      if (inWarehouseFloor(px, pz) || Math.abs(px) < 7.8) {
        px = -46 + (pRand() - 0.5) * 18;
      }
    }
    pDummy.position.set(px, 0.018, pz);
    pDummy.rotation.set(pRand() * 3.1, pRand() * 6.2, pRand() * 3.1);
    pDummy.scale.set(0.6 + pRand() * 0.85, 0.32 + pRand() * 0.35, 0.6 + pRand() * 0.85);
    pDummy.updateMatrix();
    pebbleInst.setMatrixAt(i, pDummy.matrix);
  }
  pebbleInst.instanceMatrix.needsUpdate = true;
  pebbleInst.receiveShadow = true;
  pebbleInst.computeBoundingSphere();
  levelRoot.add(pebbleInst);
  ownedGeometries.add(pebbleGeo);

  // 10B. Dry Scrub Weed Tufts strictly along outer perimeter wall base (240 instances, zero asphalt spikes)
  const tuftCount = 240;
  const tuftGeo = new THREE.ConeGeometry(0.22, 0.34, 5);
  tuftGeo.translate(0, 0.17, 0);
  const tuftInst = new THREE.InstancedMesh(tuftGeo, mats.foliageTuft, tuftCount);
  for (let i = 0; i < tuftCount; i++) {
    const side = i % 4;
    const offset = (pRand() * 2 - 1) * 69;
    const tx = side === 0 ? -70.9 + pRand() * 1.9 : side === 1 ? 70.9 - pRand() * 1.9 : offset;
    const tz = side === 2 ? -70.9 + pRand() * 1.9 : side === 3 ? 70.9 - pRand() * 1.9 : offset;
    pDummy.position.set(tx, 0, tz);
    pDummy.rotation.set((pRand() - 0.5) * 0.18, pRand() * Math.PI * 2, (pRand() - 0.5) * 0.18);
    const sc = 0.55 + pRand() * 0.55;
    pDummy.scale.set(sc, sc * (0.65 + pRand() * 0.45), sc);
    pDummy.updateMatrix();
    tuftInst.setMatrixAt(i, pDummy.matrix);
  }
  tuftInst.instanceMatrix.needsUpdate = true;
  tuftInst.computeBoundingSphere();
  levelRoot.add(tuftInst);
  ownedGeometries.add(tuftGeo);

  // 10C. Wooden Cargo Pallets on intentional yard & dock staging pads (180 instances)
  const palletCount = 180;
  const palletGeo = new THREE.BoxGeometry(1.18, 0.13, 0.98);
  const palletInst = new THREE.InstancedMesh(palletGeo, mats.woodCrate, palletCount);
  const palletAnchors: [number, number, number][] = [
    [-25, 0, 14],
    [-33, 0, 2],
    [-45, 0, 8],
    [-42, 0, 30],
    [-20, 0, 44],
    [14, 0, 36],
    [28, 0, 38],
    [42, 0, 32],
    [52, 0, 36],
    [26.2, 0.14, 18.2],
    [32.2, 0.14, -17.2],
    [-18, 0, -28],
    [16, 0, -30],
  ];
  for (let i = 0; i < palletCount; i++) {
    const anchor = palletAnchors[i % palletAnchors.length];
    const stackLayer = Math.floor(i / palletAnchors.length) % 3;
    const spreadIdx = Math.floor(i / (palletAnchors.length * 3));
    const px = anchor[0] + ((spreadIdx % 3) - 1.0) * 1.4 + (pRand() - 0.5) * 0.14;
    const pz = anchor[2] + (Math.floor(spreadIdx / 3) - 0.5) * 1.3 + (pRand() - 0.5) * 0.14;
    const py = anchor[1] + 0.065 + stackLayer * 0.135;
    pDummy.position.set(px, py, pz);
    pDummy.rotation.set(0, (pRand() - 0.5) * 0.18 + (i % 2) * 0.08, 0);
    pDummy.scale.set(0.95 + pRand() * 0.08, 1, 0.95 + pRand() * 0.08);
    pDummy.updateMatrix();
    palletInst.setMatrixAt(i, pDummy.matrix);
  }
  palletInst.instanceMatrix.needsUpdate = true;
  palletInst.receiveShadow = true;
  palletInst.computeBoundingSphere();
  levelRoot.add(palletInst);
  ownedGeometries.add(palletGeo);

  // 10D. Supply Cartons / Storage Boxes neatly atop pallet stacks (240 instances)
  const boxCount = 240;
  const boxGeo = new THREE.BoxGeometry(0.46, 0.34, 0.36);
  const boxInst = new THREE.InstancedMesh(boxGeo, mats.woodCrate, boxCount);
  for (let i = 0; i < boxCount; i++) {
    const anchor = palletAnchors[i % palletAnchors.length];
    const tier = Math.floor(i / palletAnchors.length) % 3;
    const col = Math.floor(i / (palletAnchors.length * 3));
    const bx = anchor[0] + ((col % 3) - 1.0) * 1.38 + (pRand() - 0.5) * 0.34;
    const bz = anchor[2] + (Math.floor(col / 3) - 0.5) * 1.25 + (pRand() - 0.5) * 0.34;
    const by = anchor[1] + 0.38 + (tier % 2) * 0.34;
    pDummy.position.set(bx, by, bz);
    pDummy.rotation.set(0, pRand() * Math.PI * 0.5, 0);
    pDummy.scale.set(0.85 + pRand() * 0.32, 0.85 + pRand() * 0.25, 0.85 + pRand() * 0.32);
    pDummy.updateMatrix();
    boxInst.setMatrixAt(i, pDummy.matrix);
  }
  boxInst.instanceMatrix.needsUpdate = true;
  boxInst.receiveShadow = true;
  boxInst.computeBoundingSphere();
  levelRoot.add(boxInst);
  ownedGeometries.add(boxGeo);

  // 10E. Safety Cones clustered purposefully at Gatehouse, Loading Docks & Helipad perimeter (64 instances)
  const coneCount = 64;
  const coneGeo = new THREE.ConeGeometry(0.18, 0.56, 8);
  coneGeo.translate(0, 0.28, 0);
  const coneInst = new THREE.InstancedMesh(coneGeo, mats.safetyOrangeBeam, coneCount);
  for (let i = 0; i < coneCount; i++) {
    let cx: number;
    let cz: number;
    if (i < 16) {
      // South Gate Checkpoint island cones
      cx = i % 2 === 0 ? -7.2 : 7.2;
      cz = 42.0 + Math.floor(i / 2) * 1.4;
    } else if (i < 40) {
      // East Warehouse Loading Dock Apron lanes (South & North)
      const k = i - 16;
      const isSouth = k < 12;
      const idx = k % 12;
      cx = idx < 6 ? 29.0 : 39.0;
      cz = (isSouth ? 22.8 : -22.8) + (isSouth ? 1 : -1) * (idx % 6) * 0.9;
    } else {
      // North Helipad outer safety ring
      const a = ((i - 40) / 24) * Math.PI * 2;
      cx = Math.cos(a) * 8.4;
      cz = -56 + Math.sin(a) * 8.4;
    }
    pDummy.position.set(cx, 0, cz);
    pDummy.rotation.set(0, pRand() * 3.1, 0);
    pDummy.scale.setScalar(0.94 + pRand() * 0.1);
    pDummy.updateMatrix();
    coneInst.setMatrixAt(i, pDummy.matrix);
  }
  coneInst.instanceMatrix.needsUpdate = true;
  coneInst.computeBoundingSphere();
  levelRoot.add(coneInst);
  ownedGeometries.add(coneGeo);

  // 10F. Steel Safety Bollards around Gatehouse Island, Fuel Depot & West Facade Apron (56 instances)
  const bollardCount = 56;
  const bollardGeo = new THREE.CylinderGeometry(0.11, 0.12, 0.88, 8);
  bollardGeo.translate(0, 0.44, 0);
  const bollardInst = new THREE.InstancedMesh(bollardGeo, mats.hazardConcrete, bollardCount);
  for (let i = 0; i < bollardCount; i++) {
    let bx: number;
    let bz: number;
    if (i < 12) {
      // Guardhouse curb protection
      bx = i < 6 ? -8.9 : -13.5;
      bz = 44.2 + (i % 6) * 0.9;
    } else if (i < 36) {
      // East Warehouse West Facade pedestrian/doorway bollards (gapped clear of blast door)
      const k = i - 12;
      bx = 21.1;
      bz = k < 12 ? -19.5 + k * 1.4 : 2.5 + (k - 12) * 1.65;
    } else {
      // South Gate curb edges
      const k = i - 36;
      bx = k < 10 ? -62 + k * 5.2 : 12 + (k - 10) * 5.2;
      bz = 61.5;
    }
    pDummy.position.set(bx, 0, bz);
    pDummy.rotation.set(0, 0, 0);
    pDummy.scale.setScalar(1);
    pDummy.updateMatrix();
    bollardInst.setMatrixAt(i, pDummy.matrix);
  }
  bollardInst.instanceMatrix.needsUpdate = true;
  bollardInst.computeBoundingSphere();
  levelRoot.add(bollardInst);
  ownedGeometries.add(bollardGeo);

  // 10G. Flanged Multi-Part Industrial Cable Reels near Docks, Yards & Rooftop (48 instances)
  const spoolCount = 48;
  const flangeTopGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.055, 12);
  flangeTopGeo.translate(0, 0.41, 0);
  const flangeBotGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.055, 12);
  flangeBotGeo.translate(0, 0.028, 0);
  const coreDrumGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.34, 12);
  coreDrumGeo.translate(0, 0.22, 0);
  const spoolGeo = mergeGeometries([flangeBotGeo, coreDrumGeo, flangeTopGeo], false) ?? coreDrumGeo;
  flangeTopGeo.dispose();
  flangeBotGeo.dispose();
  coreDrumGeo.dispose();
  const spoolInst = new THREE.InstancedMesh(spoolGeo, mats.treeBark, spoolCount);
  for (let i = 0; i < spoolCount; i++) {
    let sx: number;
    let sz: number;
    let sy = 0;
    if (i < 18) {
      // Yard utility staging clusters
      const cluster = i % 3;
      const bases: [number, number][] = [
        [-22.0, 20.5],
        [-40.5, 15.0],
        [15.5, 22.0],
      ];
      sx = bases[cluster][0] + (pRand() - 0.5) * 2.8;
      sz = bases[cluster][1] + (pRand() - 0.5) * 2.8;
    } else if (i < 34) {
      // Warehouse corner & workbench staging
      const k = i - 18;
      sx = k < 8 ? 24.0 + (k % 4) * 1.4 : 58.0 - (k % 4) * 1.3;
      sz = k < 8 ? -19.5 + Math.floor(k / 4) * 1.4 : 18.8 + Math.floor((k - 8) / 4) * 1.2;
      sy = 0.14;
    } else {
      // Rooftop comms/power spool clusters
      const k = i - 34;
      const basePts: [number, number][] = [
        [27.5, -13.5],
        [49.5, 11.5],
        [54.2, -9.2],
        [26.5, 15.0],
      ];
      const [bx, bz] = basePts[k % 4];
      sx = bx + (pRand() - 0.5) * 2.4;
      sz = bz + (pRand() - 0.5) * 2.4;
      sy = whRoofY;
    }
    pDummy.position.set(sx, sy, sz);
    pDummy.rotation.set(0, pRand() * Math.PI, 0);
    pDummy.scale.setScalar(0.85 + pRand() * 0.25);
    pDummy.updateMatrix();
    spoolInst.setMatrixAt(i, pDummy.matrix);
  }
  spoolInst.instanceMatrix.needsUpdate = true;
  spoolInst.computeBoundingSphere();
  levelRoot.add(spoolInst);
  ownedGeometries.add(spoolGeo);

  // =========================================================================
  // 11. STATIC GEOMETRY MERGE + SAH BVH ACCELERATION STRUCTURE
  // =========================================================================
  const mergeResult = mergeStaticGroupByMaterial(staticWorldGroup, true);
  for (let i = 0; i < mergeResult.mergedGeometries.length; i++) {
    ownedGeometries.add(mergeResult.mergedGeometries[i]);
  }
  levelRoot.add(staticWorldGroup);

  const staticBvh = new StaticWorldBVH(colliders);
  registerStaticBvh(colliders, staticBvh);

  const instancedPropCount =
    pebbleCount + tuftCount + palletCount + boxCount + coneCount + bollardCount + spoolCount;
  const propDensityPer10Sqm = computePropDensityPer10Sqm(instancedPropCount, COMPOUND_AREA_SQM);

  const updateDynamicProps = (dt: number) => {
    const t = performance.now() * 0.002;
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
      extractionChopper.group.position.set(0, 48, -56);
      return;
    }
    chopperFlightTime += Math.max(0, dt);
    const ratio = Math.max(0, Math.min(1, countdownRatio));
    const approach = 1 - ratio;
    const hoverBob = Math.sin(chopperFlightTime * 1.45) * 0.28;
    const targetY = 5.5 + ratio * ratio * 42.5 + hoverBob;
    const driftZ = -56 - ratio * 22;
    extractionChopper.group.position.set(Math.sin(chopperFlightTime * 0.4) * 0.45 * ratio, targetY, driftZ);
    extractionChopper.group.rotation.y = Math.PI * 0.88 + Math.sin(chopperFlightTime * 0.35) * 0.05;
    extractionChopper.group.rotation.x = 0.08 * ratio;
    extractionChopper.group.rotation.z = Math.sin(chopperFlightTime * 0.6) * 0.04;
    extractionChopper.mainRotor.rotation.y += dt * (22 + approach * 4);
    extractionChopper.tailRotor.rotation.x += dt * 36;
    extractionChopper.searchTarget.position.set(
      Math.sin(chopperFlightTime * 0.85) * 8.5,
      -targetY - 1.2,
      4.5 + Math.cos(chopperFlightTime * 0.65) * 5.0,
    );
    extractionChopper.searchlight.intensity = 12.5;
  };

  const pbrPropsAnchor = new THREE.Group();
  levelRoot.add(pbrPropsAnchor);
  const upgradedTargets = new Set<string>();
  const barrierMatCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();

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

  const instDummy = new THREE.Object3D();
  const instLocalMat = new THREE.Matrix4();

  const upgradePropsWithPbrAssets = (assets: PbrAssetLibrary) => {
    if (!upgradedTargets.has('barriers')) {
      const barrierProto = assets.getPropPrototype('concrete_road_barrier_02');
      if (barrierProto) {
        const barrierMatrices: THREE.Matrix4[] = [];
        for (let i = 0; i < barrierHosts.length; i++) {
          const bh = barrierHosts[i];
          bh.grp.updateMatrixWorld(true);
          bh.fallbackMeshes.forEach((m) => (m.visible = false));
          for (const zOff of [-0.84, 0.84]) {
            instDummy.position.set(0, 0, zOff);
            instDummy.rotation.set(0, Math.PI * 0.5, 0);
            instDummy.scale.setScalar(1.08);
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
            weathered.color.multiplyScalar(0.68);
            weathered.roughness = Math.max(weathered.roughness, 0.88);
            weathered.envMapIntensity = Math.min(weathered.envMapIntensity, 0.45);
            barrierMatCache.set(mat, weathered);
            ownedMaterials.add(weathered);
          }
          return weathered;
        });
        if (ok) upgradedTargets.add('barriers');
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

    if (!upgradedTargets.has('covered_car')) {
      const car = assets.instantiateProp('covered_car', 1.06);
      if (car) {
        upgradedTargets.add('covered_car');
        car.position.set(-16.5, 0, 28.0);
        car.rotation.y = 0.08;
        pbrPropsAnchor.add(car);
      }
    }

    if (!upgradedTargets.has('portable_generator')) {
      const gen = assets.instantiateProp('portable_generator', 1.38);
      if (gen) {
        upgradedTargets.add('portable_generator');
        gen.position.set(20.2, 0, 12.0);
        gen.rotation.y = -0.4;
        pbrPropsAnchor.add(gen);
      }
    }

    if (!upgradedTargets.has('metal_jerrycan_green')) {
      const jerry1 = assets.instantiateProp('metal_jerrycan_green', 1.45);
      const jerry2 = assets.instantiateProp('metal_jerrycan_green', 1.45);
      if (jerry1 && jerry2) {
        upgradedTargets.add('metal_jerrycan_green');
        jerry1.position.set(19.2, 0, 13.1);
        jerry1.rotation.y = 0.5;
        jerry2.position.set(-21.2, 0, 27.4);
        jerry2.rotation.y = -0.7;
        pbrPropsAnchor.add(jerry1, jerry2);
      }
    }

    if (!upgradedTargets.has('vintage_radio_transceiver')) {
      const radio = assets.instantiateProp('vintage_radio_transceiver', 1.65);
      if (radio) {
        upgradedTargets.add('vintage_radio_transceiver');
        radio.position.set(55.4, 1.09, -0.55);
        radio.rotation.y = -Math.PI * 0.5;
        pbrPropsAnchor.add(radio);
      }
    }

    let envSeed = 4077;
    const eRand = () => {
      envSeed = (envSeed * 16807) % 2147483647;
      return (envSeed - 1) / 2147483646;
    };

    if (!upgradedTargets.has('rock_07')) {
      const rockProto = assets.getPropPrototype('rock_07');
      const rockMatrices: THREE.Matrix4[] = [];
      for (let r = 0; r < 22; r++) {
        const a = (r / 22) * Math.PI * 2 + eRand() * 0.3;
        const dist = 78 + eRand() * 52;
        const rx = Math.cos(a) * dist;
        const rz = Math.sin(a) * dist;
        const sc = 8.5 + eRand() * 7.5;
        const ry = eRand() * Math.PI * 2;
        if (rockProto) {
          instDummy.position.set(rx, computeTerrainHeight(rx, rz) - 0.15, rz);
          instDummy.rotation.set(0, ry, 0);
          instDummy.scale.setScalar(sc);
          instDummy.updateMatrix();
          rockMatrices.push(instDummy.matrix.clone());
        }
      }
      if (rockProto && placeInstancedGltfProp(rockProto, rockMatrices)) {
        upgradedTargets.add('rock_07');
      }
    } else {
      for (let r = 0; r < 22; r++) {
        eRand(); eRand(); eRand(); eRand();
      }
    }

    if (!upgradedTargets.has('shrub_03')) {
      const shrubProto = assets.getPropPrototype('shrub_03');
      const shrubMatrices: THREE.Matrix4[] = [];
      for (let b = 0; b < 32; b++) {
        const inside = b < 12;
        const bx = inside ? (b % 2 === 0 ? -68 : 68) + (eRand() - 0.5) * 4 : Math.cos(b * 0.7) * (80 + eRand() * 34);
        const bz = inside ? (b - 6) * 10.5 : Math.sin(b * 0.7) * (80 + eRand() * 34);
        const sc = 3.4 + eRand() * 1.4;
        const ry = eRand() * Math.PI * 2;
        if (shrubProto) {
          instDummy.position.set(bx, inside ? 0 : computeTerrainHeight(bx, bz) - 0.08, bz);
          instDummy.rotation.set(0, ry, 0);
          instDummy.scale.setScalar(sc);
          instDummy.updateMatrix();
          shrubMatrices.push(instDummy.matrix.clone());
        }
      }
      if (shrubProto && placeInstancedGltfProp(shrubProto, shrubMatrices)) {
        upgradedTargets.add('shrub_03');
      }
    } else {
      for (let b = 0; b < 32; b++) {
        if (b < 12) { eRand(); eRand(); eRand(); }
        else { eRand(); eRand(); eRand(); eRand(); }
      }
    }

    if (!upgradedTargets.has('fern_02')) {
      const fernProto = assets.getPropPrototype('fern_02');
      const fernMatrices: THREE.Matrix4[] = [];
      for (let f = 0; f < 22; f++) {
        const fx = f < 8 ? (f % 2 === 0 ? -66.5 : 66.5) : Math.cos(f * 1.1) * (82 + eRand() * 28);
        const fz = f < 8 ? (f - 3.5) * 15 : Math.sin(f * 1.1) * (82 + eRand() * 28);
        const sc = 1.8 + eRand() * 0.6;
        const ry = eRand() * Math.PI * 2;
        if (fernProto) {
          instDummy.position.set(fx, f < 8 ? 0 : computeTerrainHeight(fx, fz) - 0.04, fz);
          instDummy.rotation.set(0, ry, 0);
          instDummy.scale.setScalar(sc);
          instDummy.updateMatrix();
          fernMatrices.push(instDummy.matrix.clone());
        }
      }
      if (fernProto && placeInstancedGltfProp(fernProto, fernMatrices)) {
        upgradedTargets.add('fern_02');
      }
    }
  };

  const dispose = () => {
    unregisterStaticBvh(colliders);
    staticBvh.dispose();
    scene.remove(levelRoot);
    ownedGeometries.forEach((geo) => geo.dispose());
    ownedGeometries.clear();
    ownedMaterials.forEach((mat) => mat.dispose());
    ownedMaterials.clear();
    barrierMatCache.clear();
  };

  return {
    colliders,
    coverNodes,
    destructibles,
    doors,
    pickups,
    instancedPropCount,
    propDensityPer10Sqm,
    bvhTriangles: staticBvh.triangleCount,
    staticMergedBatches: mergeResult.staticMergedBatches,
    originalStaticMeshes: mergeResult.originalStaticMeshes,
    commsTerminalPos: new THREE.Vector3(55.5, 1.0, 0),
    commsScreenMat,
    commsBeaconMesh,
    evacPadPos: new THREE.Vector3(0, 0.25, -56),
    evacRingMat,
    evacBeaconMat,
    quartermasterPos: new THREE.Vector3(qmX, 0, qmZ),
    quartermasterMesh: qmGroup,
    setExtractionChopperState,
    updateDynamicProps,
    upgradePropsWithPbrAssets,
    dispose,
  };
}
