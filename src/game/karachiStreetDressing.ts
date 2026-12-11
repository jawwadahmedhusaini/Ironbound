import * as THREE from 'three';
import type { ColliderBox, CoverNode, QualityMode, SurfaceMaterial } from './types';
import {
  EMPRESS_WORLD_TRANSFORM,
  KARACHI_SHOP_SIGNS,
  SADDAR_PARKS,
  SADDAR_ROAD_WAYS,
  empressLocalToWorld,
  type LocalXZ,
} from './karachiOsmData';
import type { KarachiMaterialSet } from './karachiMaterials';
import { computeRotatedObbBounds, distancePointToSegment } from './physics';

export interface StreetDestructibleBlueprint {
  kind: 'drum' | 'crate';
  x: number;
  y: number;
  z: number;
  size?: number;
}

export interface KarachiGltfHost {
  grp: THREE.Group;
  fallbackMeshes: THREE.Object3D[];
}

export interface KarachiStreetDressingResult {
  destructibles: StreetDestructibleBlueprint[];
  barrierHosts: KarachiGltfHost[];
  generatorHosts: KarachiGltfHost[];
  coveredCarSpots: { x: number; z: number; yaw: number }[];
  parkFoliageSpots: {
    x: number;
    y: number;
    z: number;
    scale: number;
    yaw: number;
    kind: 'shrub' | 'fern';
  }[];
}

export interface StreetDressingBuildContext {
  staticGroup: THREE.Group;
  levelRoot: THREE.Group;
  colliders: ColliderBox[];
  coverNodes: CoverNode[];
  ownedGeos: THREE.BufferGeometry[];
  ownedMats: THREE.Material[];
  mats: KarachiMaterialSet;
  quality: QualityMode;
  isSoftwareGl: boolean;
}

const TALPUR_ORIGIN_X = 45.11;
const TALPUR_ORIGIN_Z = 64.64;
const TALPUR_ALONG_X = 0.4351;
const TALPUR_ALONG_Z = 0.9004;
const TALPUR_EAST_X = 0.9004;
const TALPUR_EAST_Z = -0.4351;
const TALPUR_FRONT_YAW = Math.atan2(TALPUR_EAST_X, TALPUR_EAST_Z);

function talpurToWorld(along: number, east: number): { x: number; z: number } {
  return {
    x: Number((TALPUR_ORIGIN_X + along * TALPUR_ALONG_X + east * TALPUR_EAST_X).toFixed(2)),
    z: Number((TALPUR_ORIGIN_Z + along * TALPUR_ALONG_Z + east * TALPUR_EAST_Z).toFixed(2)),
  };
}

function addStaticBox(
  ctx: StreetDressingBuildContext,
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
  receiveShadow = true,
  rx = 0,
  ry = 0,
  rz = 0,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  ctx.ownedGeos.push(geo);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  if (rx !== 0 || ry !== 0 || rz !== 0) mesh.rotation.set(rx, ry, rz);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

function pushObbOrAabb(
  ctx: StreetDressingBuildContext,
  id: string,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  yawRad: number,
  material: SurfaceMaterial = 'concrete',
  blocksMovement = true,
  blocksBullets = true,
): void {
  if (Math.abs(yawRad) < 1e-4) {
    ctx.colliders.push({
      id,
      minX: cx - w * 0.5,
      minY: cy - h * 0.5,
      minZ: cz - d * 0.5,
      maxX: cx + w * 0.5,
      maxY: cy + h * 0.5,
      maxZ: cz + d * 0.5,
      material,
      blocksMovement,
      blocksBullets,
    });
    return;
  }
  const hx = w * 0.5;
  const hy = h * 0.5;
  const hz = d * 0.5;
  const bounds = computeRotatedObbBounds(cx, cy - hy, cy + hy, cz, 0, 0, hx, hz, yawRad);
  ctx.colliders.push({
    id,
    minX: bounds.minX,
    minY: bounds.minY,
    minZ: bounds.minZ,
    maxX: bounds.maxX,
    maxY: bounds.maxY,
    maxZ: bounds.maxZ,
    obb: bounds.obb,
    material,
    blocksMovement,
    blocksBullets,
  });
}

function addCover(
  ctx: StreetDressingBuildContext,
  id: string,
  x: number,
  y: number,
  z: number,
  nx: number,
  nz: number,
  halfHeight = 0.72,
): void {
  ctx.coverNodes.push({ id, x, y, z, normalX: nx, normalZ: nz, halfHeight });
}

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function pointHitsOtherRoadCarriageway(
  wx: number,
  wz: number,
  ownWayId: string,
  extraMargin = 0.35,
): boolean {
  for (const other of SADDAR_ROAD_WAYS) {
    if (other.id === ownWayId) continue;
    const halfW = other.widthM * 0.5 + extraMargin;
    for (let i = 0; i < other.points.length - 1; i++) {
      const p0 = other.points[i];
      const p1 = other.points[i + 1];
      const d = distancePointToSegment(wx, 0, wz, p0.x, 0, p0.z, p1.x, 0, p1.z);
      if (d <= halfW) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Builds Saddar asphalt carriageways, clean junction aprons, interlocking KMC tuff-tile sidewalks,
 * black-yellow curbstones, lane striping & zebra crosswalks strictly aligned to OSM road centerlines.
 */
function buildSaddarRoadsAndSidewalks(ctx: StreetDressingBuildContext): void {
  const root = ctx.staticGroup;

  const baseGeo = new THREE.PlaneGeometry(580, 580);
  baseGeo.rotateX(-Math.PI / 2);
  ctx.ownedGeos.push(baseGeo);
  const baseGround = new THREE.Mesh(baseGeo, ctx.mats.karachiDustApMat);
  baseGround.position.y = -0.025;
  baseGround.receiveShadow = true;
  root.add(baseGround);

  // Ground physics slab spanning +-124m so footsteps & bullets resolve on concrete
  ctx.colliders.push({
    id: 'karachi_ground_slab',
    minX: -124,
    minY: -0.35,
    minZ: -124,
    maxX: 124,
    maxY: -0.005,
    maxZ: 124,
    material: 'concrete',
    blocksMovement: true,
    blocksBullets: true,
  });

  const laneStripeMat = new THREE.MeshStandardMaterial({
    color: 0xe6dec6,
    roughness: 0.88,
    metalness: 0.03,
  });
  const yellowMedianPaintMat = new THREE.MeshStandardMaterial({
    color: 0xdca028,
    roughness: 0.86,
    metalness: 0.04,
  });
  const dustFilletMat = new THREE.MeshStandardMaterial({
    color: 0x9b8a70,
    roughness: 0.96,
    metalness: 0.01,
  });
  const catEyeMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.12,
    roughness: 0.25,
    metalness: 0.3,
  });
  ctx.ownedMats.push(laneStripeMat, yellowMedianPaintMat, dustFilletMat, catEyeMat);

  for (let wIdx = 0; wIdx < SADDAR_ROAD_WAYS.length; wIdx++) {
    const way = SADDAR_ROAD_WAYS[wIdx];
    const yLayerOffset = wIdx * 0.0006;
    for (let i = 0; i < way.points.length - 1; i++) {
      const a: LocalXZ = way.points[i];
      const b: LocalXZ = way.points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.5) continue;

      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const yaw = Math.atan2(dx, dz);

      const segGroup = new THREE.Group();
      segGroup.position.set(mx, 0, mz);
      segGroup.rotation.y = yaw;
      root.add(segGroup);

      const roadAsphaltMat = way.isFootway
        ? ctx.mats.getScaledSidewalkMat(way.widthM, len + way.widthM * 0.4)
        : ctx.mats.getScaledAsphaltMat(way.widthM, len + way.widthM * 0.4);
      addStaticBox(
        ctx,
        segGroup,
        way.widthM,
        0.026,
        len + way.widthM * 0.42,
        0,
        way.isFootway ? 0.028 : -0.012 + yLayerOffset,
        0,
        roadAsphaltMat,
        false,
        true,
      );

      if (way.roadClass !== 'lane' && !way.isFootway) {
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const numDashes = Math.floor(len / 7.5);
        for (let d = 0; d < numDashes; d++) {
          const lz = -len * 0.5 + 3.5 + d * 7.5;
          const wx = mx + lz * sinY;
          const wz = mz + lz * cosY;
          if (pointHitsOtherRoadCarriageway(wx, wz, way.id, -1.5)) continue;

          if (way.hasMedian) {
            addStaticBox(ctx, segGroup, 0.16, 0.008, 3.2, -0.16, 0.005 + yLayerOffset, lz, yellowMedianPaintMat, false, true);
            addStaticBox(ctx, segGroup, 0.16, 0.008, 3.2, 0.16, 0.005 + yLayerOffset, lz, yellowMedianPaintMat, false, true);
          } else {
            addStaticBox(ctx, segGroup, 0.18, 0.008, 3.0, 0, 0.005 + yLayerOffset, lz, laneStripeMat, false, true);
          }
          if (Math.abs(wx) < 115 && Math.abs(wz) < 115 && d % 2 === 0) {
            addStaticBox(ctx, segGroup, 0.12, 0.025, 0.12, 0, 0.012, lz - 1.9, catEyeMat, false, false);
          }
        }
      }

      if (!way.isFootway && Math.abs(mx) < 120 && Math.abs(mz) < 120) {
        const mhGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.024, 12);
        ctx.ownedGeos.push(mhGeo);
        const mh = new THREE.Mesh(mhGeo, ctx.mats.wroughtIron);
        mh.position.set((i % 2 === 0 ? 1 : -1) * (way.widthM * 0.37), 0.004 + yLayerOffset, 0);
        segGroup.add(mh);

        const grateX = (i % 2 === 0 ? -1 : 1) * (way.widthM * 0.44);
        addStaticBox(ctx, segGroup, 0.42, 0.016, 0.72, grateX, 0.003 + yLayerOffset, len * 0.18, ctx.mats.wroughtIron, false, true);
      }
    }
  }

  for (const way of SADDAR_ROAD_WAYS) {
    if (way.isFootway || way.roadClass === 'lane' || way.sidewalkWidthM <= 0.5) continue;

    for (let i = 0; i < way.points.length - 1; i++) {
      const a: LocalXZ = way.points[i];
      const b: LocalXZ = way.points[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 3) continue;

      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const yaw = Math.atan2(dx, dz);
      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);
      const rightX = cosY;
      const rightZ = -sinY;

      const segGroup = new THREE.Group();
      segGroup.position.set(mx, 0, mz);
      segGroup.rotation.y = yaw;
      root.add(segGroup);

      for (const sideSign of [-1, 1] as const) {
        const curbLocalX = sideSign * (way.widthM * 0.5 + 0.14);
        const swLocalX = sideSign * (way.widthM * 0.5 + way.sidewalkWidthM * 0.5);
        const stepM = 1.0;
        let runStart: number | null = null;

        const flushSpan = (z0: number, z1: number) => {
          const spanLen = z1 - z0;
          if (spanLen < 1.8) return;
          const zMid = (z0 + z1) * 0.5;
          const swMat = ctx.mats.getScaledSidewalkMat(way.sidewalkWidthM, spanLen);
          const curbMat = ctx.mats.getScaledCurbMat(spanLen);

          addStaticBox(ctx, segGroup, way.sidewalkWidthM, 0.14, spanLen, swLocalX, 0.055, zMid, swMat, false, true);
          addStaticBox(ctx, segGroup, 0.28, 0.165, spanLen, curbLocalX, 0.068, zMid, curbMat, false, true);
          addStaticBox(ctx, segGroup, 0.46, 0.008, spanLen, sideSign * (way.widthM * 0.5 - 0.18), 0.004, zMid, dustFilletMat, false, true);
        };

        for (let t = -len * 0.5; t <= len * 0.5; t += stepM) {
          const testX = mx + t * sinY + swLocalX * rightX;
          const testZ = mz + t * cosY + swLocalX * rightZ;
          const blockedByJunction = pointHitsOtherRoadCarriageway(testX, testZ, way.id, 0.9);
          if (!blockedByJunction) {
            if (runStart === null) runStart = t;
          } else if (runStart !== null) {
            flushSpan(runStart, t);
            runStart = null;
          }
        }
        if (runStart !== null) {
          flushSpan(runStart, len * 0.5);
        }
      }

      if (way.hasMedian && Math.abs(mx) < 120) {
        let medStart: number | null = null;
        for (let t = -len * 0.5 + 3; t <= len * 0.5 - 3; t += 1.0) {
          const testX = mx + t * sinY;
          const testZ = mz + t * cosY;
          const blocked = pointHitsOtherRoadCarriageway(testX, testZ, way.id, 1.5);
          if (!blocked) {
            if (medStart === null) medStart = t;
          } else if (medStart !== null) {
            const mLen = t - medStart;
            if (mLen >= 3) {
              addStaticBox(ctx, segGroup, 0.95, 0.22, mLen, 0, 0.11, (medStart + t) * 0.5, ctx.mats.getScaledCurbMat(mLen), true, true);
            }
            medStart = null;
          }
        }
        if (medStart !== null) {
          const mLen = len * 0.5 - 3 - medStart;
          if (mLen >= 3) {
            addStaticBox(ctx, segGroup, 0.95, 0.22, mLen, 0, 0.11, (medStart + len * 0.5 - 3) * 0.5, ctx.mats.getScaledCurbMat(mLen), true, true);
          }
        }
      }
    }
  }

  // Painted Zebra Crosswalks strictly anchored on real Saddar junctions (Talpur Chowk & Empress North)
  const addCrosswalk = (cx: number, cz: number, yaw: number, roadW: number) => {
    const g = new THREE.Group();
    g.position.set(cx, 0.008, cz);
    g.rotation.y = yaw;
    root.add(g);
    for (let sx = -roadW * 0.4; sx <= roadW * 0.4; sx += 1.2) {
      addStaticBox(ctx, g, 0.56, 0.008, 2.7, sx, 0, 0, laneStripeMat, false, true);
    }
    addStaticBox(ctx, g, roadW * 0.84, 0.008, 0.28, 0, 0, 2.2, laneStripeMat, false, true);
  };

  const talpurCross = talpurToWorld(8.5, 0);
  addCrosswalk(talpurCross.x, talpurCross.z, 0.45, 6.6);
  addCrosswalk(35.0, 70.0, -1.08, 11.0);
  addCrosswalk(57.5, 56.8, 2.13, 11.0);
  addCrosswalk(-24.0, -67.2, -1.09, 9.6);
}

function createArchedPalmFrondGeo(): THREE.BufferGeometry {
  const segs = 7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const z = t * 2.85;
    const y = Math.sin(t * Math.PI * 0.88) * 0.92 - t * t * 0.72;
    const halfW = 0.44 * Math.sin(Math.pow(t, 0.65) * Math.PI * 0.92) + 0.04;
    const vCrease = 0.09 * Math.sin(t * Math.PI);

    positions.push(-halfW, y - vCrease, z);
    positions.push(0, y + vCrease * 0.4, z);
    positions.push(halfW, y - vCrease, z);

    uvs.push(0, t);
    uvs.push(0.5, t);
    uvs.push(1, t);

    if (i < segs) {
      const b0 = i * 3;
      const b1 = (i + 1) * 3;
      indices.push(b0, b1, b0 + 1, b0 + 1, b1, b1 + 1);
      indices.push(b0 + 1, b1 + 1, b0 + 2, b0 + 2, b1 + 1, b1 + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDatePalm(
  ctx: StreetDressingBuildContext,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  heightM: number,
  leanRad: number,
  yawRad: number,
  sharedFrondGeo: THREE.BufferGeometry,
): void {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  g.rotation.y = yawRad;
  parent.add(g);

  const shadGeo = new THREE.PlaneGeometry(2.4, 2.4);
  shadGeo.rotateX(-Math.PI * 0.5);
  ctx.ownedGeos.push(shadGeo);
  const shad = new THREE.Mesh(shadGeo, ctx.mats.contactShadowMat);
  shad.position.y = 0.018;
  g.add(shad);

  const segments = 6;
  const segH = heightM / segments;
  let curX = 0;
  let curY = 0;

  for (let s = 0; s < segments; s++) {
    const rBot = 0.27 - s * 0.025;
    const rTop = 0.25 - s * 0.024;
    const segGeo = new THREE.CylinderGeometry(rTop, rBot, segH + 0.1, 9);
    ctx.ownedGeos.push(segGeo);
    const mesh = new THREE.Mesh(segGeo, ctx.mats.palmBarkMat);
    const tilt = leanRad * ((s + 0.5) / segments);
    curX += Math.sin(tilt) * segH * 0.45;
    mesh.position.set(curX, curY + segH * 0.5, 0);
    mesh.rotation.z = -tilt;
    mesh.castShadow = true;
    g.add(mesh);
    curY += segH;
  }

  const crownHeartGeo = new THREE.CylinderGeometry(0.28, 0.2, 0.55, 8);
  ctx.ownedGeos.push(crownHeartGeo);
  const crownHeart = new THREE.Mesh(crownHeartGeo, ctx.mats.palmBarkMat);
  crownHeart.position.set(curX, curY + 0.15, 0);
  g.add(crownHeart);

  const numFronds = 14;
  for (let f = 0; f < numFronds; f++) {
    const tier = f % 2;
    const az = (f / numFronds) * Math.PI * 2 + tier * 0.22;
    const scale = (tier === 0 ? 0.92 : 1.08) + ((f * 7) % 3) * 0.07;
    const frond = new THREE.Mesh(sharedFrondGeo, ctx.mats.palmFrondMat);
    frond.position.set(curX, curY + (tier === 0 ? 0.25 : 0.08), 0);
    frond.rotation.set(tier === 0 ? -0.34 : 0.06, az, ((f % 3) - 1) * 0.08);
    frond.scale.set(scale, scale, scale);
    frond.castShadow = true;
    frond.receiveShadow = false;
    g.add(frond);
  }
}

function buildMultiTierNeemTree(
  ctx: StreetDressingBuildContext,
  parent: THREE.Object3D,
  x: number,
  z: number,
  scale: number,
  rng: () => number,
  trunkGeo: THREE.BufferGeometry,
  crownGeo: THREE.BufferGeometry,
): void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = rng() * Math.PI * 2;
  parent.add(g);

  const trunk = new THREE.Mesh(trunkGeo, ctx.mats.palmBarkMat);
  trunk.position.set(0, 2.0 * scale, 0);
  trunk.scale.set(scale * 0.92, scale, scale * 0.92);
  trunk.rotation.z = (rng() - 0.5) * 0.08;
  trunk.castShadow = true;
  g.add(trunk);

  const canopyOffsets: [number, number, number, number, number][] = [
    [0, 4.9, 0, 1.18, 0.72],
    [-1.4, 4.35, 0.9, 0.88, 0.65],
    [1.35, 4.45, -0.7, 0.86, 0.64],
    [0.2, 5.5, 0.4, 0.78, 0.58],
  ];
  for (const [ox, oy, oz, sx, sy] of canopyOffsets) {
    const c = new THREE.Mesh(crownGeo, ctx.mats.neemCanopyMat);
    c.position.set(ox * scale, oy * scale, oz * scale);
    c.scale.set(sx * scale, sy * scale, sx * scale);
    c.rotation.y = rng() * Math.PI;
    c.castShadow = true;
    g.add(c);
  }
}

/**
 * Builds Jahangir Park (way/313212947) strictly West of Depot Lines (zero road clipping),
 * plus Empress Market Garden (way/1056867759) lawn quadrants around Empress Market,
 * Date Palms & multi-tier Neem trees.
 */
function buildJahangirParkAndEmpressGarden(
  ctx: StreetDressingBuildContext,
): KarachiStreetDressingResult['parkFoliageSpots'] {
  const root = ctx.staticGroup;
  const rng = makeSeededRng(1893);
  const parkFoliageSpots: KarachiStreetDressingResult['parkFoliageSpots'] = [];

  const trunkGeo = new THREE.CylinderGeometry(0.24, 0.38, 4.2, 7);
  const crownGeo = new THREE.DodecahedronGeometry(2.55, 1);
  const sharedFrondGeo = createArchedPalmFrondGeo();
  ctx.ownedGeos.push(trunkGeo, crownGeo, sharedFrondGeo);

  // 1. Jahangir Park (way/313212947) bounded cleanly West of Depot Lines (-104.2, 38.7), yaw ~ 0.473 rad
  const jpPark = SADDAR_PARKS.find((p) => p.id === 'jahangir_park');
  const jpCx = -104.2;
  const jpCz = 38.7;
  const jpYaw = 0.473;
  const jpW = 42.0;
  const jpD = 56.0;
  if (jpPark) {
    const g = new THREE.Group();
    g.position.set(jpCx, 0, jpCz);
    g.rotation.y = jpYaw;
    root.add(g);

    addStaticBox(ctx, g, jpW, 0.14, jpD, 0, 0.05, 0, ctx.mats.parkGrassMat, false, true);
    addStaticBox(ctx, g, jpW - 6, 0.16, 4.2, 0, 0.06, 0, ctx.mats.courtyardStone, false, true);

    // East perimeter dwarf sandstone wall + wrought-iron fence facing Depot Lines (+21m local X -> clears road by >2m!)
    const eastX = jpW * 0.5;
    for (const [segZ, segD, tag] of [
      [-15.5, 22.0, 'n'],
      [15.5, 22.0, 's'],
    ] as [number, number, string][]) {
      addStaticBox(ctx, g, 0.44, 0.85, segD, eastX, 0.45, segZ, ctx.mats.sandstoneRed, false, true);
      addStaticBox(ctx, g, 0.52, 0.14, segD, eastX, 0.9, segZ, ctx.mats.limestoneGizri, false, true);
      addStaticBox(ctx, g, 0.08, 0.08, segD, eastX, 2.1, segZ, ctx.mats.wroughtIron, false, false);
      for (let pz = segZ - segD * 0.5 + 0.7; pz < segZ + segD * 0.5; pz += 1.4) {
        addStaticBox(ctx, g, 0.07, 1.2, 0.07, eastX, 1.5, pz, ctx.mats.wroughtIron, false, false);
      }
      const cosY = Math.cos(jpYaw);
      const sinY = Math.sin(jpYaw);
      const wx = jpCx + eastX * cosY + segZ * sinY;
      const wz = jpCz - eastX * sinY + segZ * cosY;
      pushObbOrAabb(ctx, `jahangir_fence_${tag}`, wx, 1.05, wz, 0.5, 2.1, segD, jpYaw, 'metal');
    }
    // Gate pillars flanking the central walk into Jahangir Park
    addStaticBox(ctx, g, 1.1, 3.2, 1.1, eastX, 1.6, -4.0, ctx.mats.limestoneGizri);
    addStaticBox(ctx, g, 1.1, 3.2, 1.1, eastX, 1.6, 4.0, ctx.mats.limestoneGizri);
    addStaticBox(ctx, g, 1.35, 0.34, 1.35, eastX, 3.35, -4.0, ctx.mats.sandstoneRed);
    addStaticBox(ctx, g, 1.35, 0.34, 1.35, eastX, 3.35, 4.0, ctx.mats.sandstoneRed);

    for (const [lx, lz, sc] of [
      [-6, -14, 1.15],
      [6, -16, 1.25],
      [-8, 12, 1.2],
      [8, 15, 1.1],
      [-2, 2, 1.35],
    ] as [number, number, number][]) {
      buildMultiTierNeemTree(ctx, g, lx, lz, sc, rng, trunkGeo, crownGeo);
    }
  }

  // 2. Empress Market Garden (way/1056867759) Turf Beds & Perimeter Landscaping
  const empGardenBeds: [number, number, number, number][] = [
    [-46.5, -13.0, 14.0, 22.0], // West lawn clear of Depot Lines
    [-16.0, -40.5, 24.0, 12.5], // North-west lawn clear of Empress North St
    [45.5, -14.0, 14.0, 22.0],  // East lawn clear of Mansfield St
    [-21.0, 36.0, 22.0, 11.5],  // South-west lawn clear of Shahrah & Footway
  ];
  for (const [lx, lz, bw, bd] of empGardenBeds) {
    const wPos = empressLocalToWorld(lx, lz);
    const bg = new THREE.Group();
    bg.position.set(wPos.x, 0, wPos.z);
    bg.rotation.y = EMPRESS_WORLD_TRANSFORM.yawRad;
    root.add(bg);

    addStaticBox(ctx, bg, bw, 0.12, bd, 0, 0.04, 0, ctx.mats.parkGrassMat, false, true);
    addStaticBox(ctx, bg, bw + 0.4, 0.24, 0.32, 0, 0.12, bd * 0.5, ctx.mats.sandstoneRed);
    addStaticBox(ctx, bg, bw + 0.4, 0.24, 0.32, 0, 0.12, -bd * 0.5, ctx.mats.sandstoneRed);
    buildMultiTierNeemTree(ctx, bg, -bw * 0.24, 0, 1.05, rng, trunkGeo, crownGeo);
    parkFoliageSpots.push({ x: wPos.x + 2.4, y: 0.1, z: wPos.z - 1.5, scale: 2.3, yaw: rng() * 6.28, kind: 'shrub' });
    parkFoliageSpots.push({ x: wPos.x - 2.2, y: 0.1, z: wPos.z + 2.0, scale: 1.7, yaw: rng() * 6.28, kind: 'fern' });
  }

  // 3. Date Palms framing Talpur Chowk, Empress South Footway, Empress North Forecourt & Depot Lines
  const empSouthPortalL = empressLocalToWorld(-11.5, 31.5);
  const empSouthPortalR = empressLocalToWorld(11.5, 31.5);
  const empNorthPortalL = empressLocalToWorld(-12.5, -35.5);
  const empNorthPortalR = empressLocalToWorld(12.5, -35.5);
  const empEastLawnPalm = empressLocalToWorld(41.5, 4.0);
  const empWestLawnPalm = empressLocalToWorld(-41.5, 8.0);
  const talpurPalmW = talpurToWorld(6.5, -6.2);
  const talpurPalmE = talpurToWorld(6.5, 6.2);

  const palmPlacements: [number, number, number, number][] = [
    [empSouthPortalL.x, empSouthPortalL.z, 9.2, 0.12],
    [empSouthPortalR.x, empSouthPortalR.z, 8.8, -0.11],
    [empNorthPortalL.x, empNorthPortalL.z, 9.0, 0.11],
    [empNorthPortalR.x, empNorthPortalR.z, 9.3, -0.12],
    [empEastLawnPalm.x, empEastLawnPalm.z, 8.6, 0.14],
    [empWestLawnPalm.x, empWestLawnPalm.z, 8.9, -0.13],
    [talpurPalmW.x, talpurPalmW.z, 8.5, 0.1],
    [talpurPalmE.x, talpurPalmE.z, 8.8, -0.1],
    [-20.0, -52.5, 9.2, 0.08],
    [-40.0, -45.0, 8.7, -0.12],
  ];

  palmPlacements.forEach(([px, pz, h, lean], idx) => {
    buildDatePalm(ctx, root, px, 0, pz, h, lean, idx * 1.3, sharedFrondGeo);
    pushObbOrAabb(ctx, `karachi_palm_${idx}`, px, 2.0, pz, 0.55, 4.0, 0.55, 0, 'wood');
    if (idx % 2 === 0) {
      parkFoliageSpots.push({ x: px + 0.9, y: 0.08, z: pz + 0.6, scale: 1.65, yaw: idx * 0.9, kind: 'fern' });
    }
  });

  return parkFoliageSpots;
}

/**
 * Builds K-Electric concrete utility poles along true Saddar sidewalks, transformers,
 * streetlights, overhead sagging multi-wire catenary spans, backup generators & standing signs.
 */
function buildKarachiUtilitiesAndWiring(ctx: StreetDressingBuildContext): KarachiGltfHost[] {
  const root = ctx.staticGroup;

  const tw1 = talpurToWorld(44.0, -4.55);
  const tw2 = talpurToWorld(25.0, -4.55);
  const tw3 = talpurToWorld(10.0, -4.55);
  const te1 = talpurToWorld(44.0, 4.55);
  const te2 = talpurToWorld(25.0, 4.55);
  const te3 = talpurToWorld(10.0, 4.55);
  const chaiDropTarget = talpurToWorld(27.5, -6.2);
  const gadhiallyDropTarget = talpurToWorld(24.0, 6.4);

  const poleSpecs: {
    id: string;
    x: number;
    z: number;
    hasLamp: boolean;
    lampYaw: number;
    hasTransformer?: boolean;
    dropTarget?: [number, number, number];
  }[] = [
    { id: 'talpur_w_1', x: tw1.x, z: tw1.z, hasLamp: true, lampYaw: TALPUR_FRONT_YAW },
    {
      id: 'talpur_w_2',
      x: tw2.x,
      z: tw2.z,
      hasLamp: true,
      lampYaw: TALPUR_FRONT_YAW,
      hasTransformer: true,
      dropTarget: [chaiDropTarget.x, 5.4, chaiDropTarget.z],
    },
    { id: 'talpur_w_3', x: tw3.x, z: tw3.z, hasLamp: true, lampYaw: TALPUR_FRONT_YAW },
    { id: 'talpur_e_1', x: te1.x, z: te1.z, hasLamp: true, lampYaw: TALPUR_FRONT_YAW - Math.PI },
    {
      id: 'talpur_e_2',
      x: te2.x,
      z: te2.z,
      hasLamp: true,
      lampYaw: TALPUR_FRONT_YAW - Math.PI,
      dropTarget: [gadhiallyDropTarget.x, 5.4, gadhiallyDropTarget.z],
    },
    { id: 'talpur_e_3', x: te3.x, z: te3.z, hasLamp: true, lampYaw: TALPUR_FRONT_YAW - Math.PI },
    { id: 'shahrah_w', x: -14.0, z: 86.0, hasLamp: true, lampYaw: 2.6 },
    { id: 'shahrah_c', x: 22.0, z: 66.5, hasLamp: true, lampYaw: 2.6, hasTransformer: true },
    { id: 'shahrah_e', x: 78.0, z: 32.5, hasLamp: true, lampYaw: 2.6 },
    { id: 'emp_n_1', x: -66.0, z: -37.5, hasLamp: true, lampYaw: -0.5 },
    { id: 'emp_n_2', x: -26.0, z: -59.0, hasLamp: true, lampYaw: -0.5, hasTransformer: true },
    { id: 'emp_n_3', x: 18.0, z: -82.0, hasLamp: true, lampYaw: -0.5 },
    { id: 'mans_1', x: 72.0, z: -88.0, hasLamp: true, lampYaw: 1.1 },
    { id: 'mans_2', x: 92.0, z: -50.0, hasLamp: true, lampYaw: 1.1 },
    { id: 'depot_1', x: -74.0, z: -10.0, hasLamp: true, lampYaw: -2.0 },
    { id: 'depot_2', x: -55.0, z: 26.0, hasLamp: true, lampYaw: -2.0 },
  ];

  const poleMap = new Map<string, (typeof poleSpecs)[number]>();
  for (const p of poleSpecs) {
    poleMap.set(p.id, p);

    addStaticBox(ctx, root, 0.34, 6.2, 0.34, p.x, 4.5, p.z, ctx.mats.karachiSidewalk);
    addStaticBox(ctx, root, 0.38, 1.4, 0.38, p.x, 0.72, p.z, ctx.mats.karachiCurbMat, false, true);
    addStaticBox(ctx, root, 1.55, 0.1, 0.1, p.x, 7.25, p.z, ctx.mats.wroughtIron, false, false, 0, p.lampYaw, 0);
    addStaticBox(ctx, root, 1.2, 0.08, 0.08, p.x, 6.45, p.z, ctx.mats.wroughtIron, false, false, 0, p.lampYaw, 0);

    const coilGeo = new THREE.TorusGeometry(0.28, 0.045, 6, 12);
    ctx.ownedGeos.push(coilGeo);
    const coil = new THREE.Mesh(coilGeo, ctx.mats.wroughtIron);
    coil.position.set(p.x + 0.16, 5.25, p.z);
    coil.rotation.y = p.lampYaw;
    root.add(coil);

    addStaticBox(ctx, root, 0.36, 0.52, 0.24, p.x + 0.24, 1.65, p.z, ctx.mats.shutterCorrugated, false, true);
    pushObbOrAabb(ctx, `pole_${p.id}`, p.x, 1.8, p.z, 0.48, 3.6, 0.48, 0, 'concrete');

    if (p.hasTransformer) {
      addStaticBox(ctx, root, 1.15, 0.14, 0.85, p.x, 4.75, p.z, ctx.mats.wroughtIron);
      const txGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.96, 10);
      ctx.ownedGeos.push(txGeo);
      const txMesh = new THREE.Mesh(txGeo, ctx.mats.shutterCorrugated);
      txMesh.position.set(p.x + 0.35, 5.3, p.z);
      txMesh.castShadow = true;
      root.add(txMesh);
    }

    if (p.hasLamp) {
      const armDirX = Math.sin(p.lampYaw);
      const armDirZ = Math.cos(p.lampYaw);
      const headX = p.x + armDirX * 1.45;
      const headZ = p.z + armDirZ * 1.45;
      addStaticBox(ctx, root, 0.1, 0.09, 1.65, p.x + armDirX * 0.8, 5.95, p.z + armDirZ * 0.8, ctx.mats.wroughtIron, false, false, 0, p.lampYaw, 0);
      addStaticBox(ctx, root, 0.34, 0.1, 0.62, headX, 5.9, headZ, ctx.mats.streetLampGlowMat, false, false, 0, p.lampYaw, 0);
    }

    if (p.dropTarget) {
      const [tx, ty, tz] = p.dropTarget;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(p.x, 6.2, p.z),
        new THREE.Vector3((p.x + tx) * 0.5, Math.min(6.2, ty) - 0.85, (p.z + tz) * 0.5),
        new THREE.Vector3(tx, ty, tz),
      ]);
      const tubeGeo = new THREE.TubeGeometry(curve, 6, 0.032, 4, false);
      ctx.ownedGeos.push(tubeGeo);
      root.add(new THREE.Mesh(tubeGeo, ctx.mats.wroughtIron));
    }
  }

  // Night-ready PointLights on street & interior hubs (0 intensity during afternoon)
  if (!ctx.isSoftwareGl) {
    const chaiLight = talpurToWorld(33.5, -10.0);
    const empGalleryLight = empressLocalToWorld(16.0, 19.5);
    const empCourtLight = empressLocalToWorld(0, 2.0);
    for (const [lx, ly, lz] of [
      [chaiLight.x, 3.2, chaiLight.z],
      [empGalleryLight.x, 3.4, empGalleryLight.z],
      [empCourtLight.x, 5.2, empCourtLight.z],
      [45.1, 5.8, 64.6],
      [-26.0, 5.4, -52.0],
    ] as [number, number, number][]) {
      const pt = new THREE.PointLight(0xffb454, 0, 22, 1.6);
      pt.position.set(lx, ly, lz);
      ctx.levelRoot.add(pt);
      ctx.mats.nightHooks.registerPointLight(pt, 0, 2.8);
    }
  }

  const cableSpans: [string, string][] = [
    ['talpur_w_1', 'talpur_w_2'],
    ['talpur_w_2', 'talpur_w_3'],
    ['talpur_e_1', 'talpur_e_2'],
    ['talpur_e_2', 'talpur_e_3'],
    ['talpur_w_2', 'talpur_e_2'],
    ['talpur_w_3', 'talpur_e_3'],
    ['shahrah_w', 'shahrah_c'],
    ['shahrah_c', 'shahrah_e'],
    ['emp_n_1', 'emp_n_2'],
    ['emp_n_2', 'emp_n_3'],
    ['mans_1', 'mans_2'],
    ['depot_1', 'depot_2'],
  ];
  const strandOffsets = ctx.quality === 'balanced' ? [-0.25, 0.25] : [-0.35, 0, 0.35];

  for (const [idA, idB] of cableSpans) {
    const a = poleMap.get(idA);
    const b = poleMap.get(idB);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1) continue;

    const nx = -dz / len;
    const nz = dx / len;
    const sagM = Math.min(1.25, len * 0.032);

    for (let sIdx = 0; sIdx < strandOffsets.length; sIdx++) {
      const off = strandOffsets[sIdx];
      const baseH = sIdx === 1 ? 6.55 : 7.22;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(a.x + nx * off, baseH, a.z + nz * off),
        new THREE.Vector3((a.x + b.x) * 0.5 + nx * off, baseH - sagM, (a.z + b.z) * 0.5 + nz * off),
        new THREE.Vector3(b.x + nx * off, baseH, b.z + nz * off),
      ]);
      const wireGeo = new THREE.TubeGeometry(curve, 6, 0.034, 4, false);
      ctx.ownedGeos.push(wireGeo);
      const wire = new THREE.Mesh(wireGeo, ctx.mats.wroughtIron);
      wire.castShadow = false;
      wire.receiveShadow = false;
      root.add(wire);
    }
  }

  // Commercial Backup Diesel Generators along Saddar building corners
  const generatorHosts: KarachiGltfHost[] = [];
  const genTalpurE = talpurToWorld(18.0, 6.2);
  const genEmpW = empressLocalToWorld(-40.0, 2.0);
  const genEmpS = empressLocalToWorld(28.0, 32.0);
  const genSpots: [number, number, number][] = [
    [genTalpurE.x, genTalpurE.z, TALPUR_FRONT_YAW],
    [genEmpW.x, genEmpW.z, EMPRESS_WORLD_TRANSFORM.yawRad],
    [genEmpS.x, genEmpS.z, EMPRESS_WORLD_TRANSFORM.yawRad],
  ];
  genSpots.forEach(([gx, gz, ry], idx) => {
    const gg = new THREE.Group();
    gg.position.set(gx, 0, gz);
    gg.rotation.y = ry;
    ctx.levelRoot.add(gg);

    const pad = addStaticBox(ctx, gg, 2.5, 0.16, 1.35, 0, 0.08, 0, ctx.mats.karachiSidewalk);
    const body = addStaticBox(ctx, gg, 2.15, 1.25, 1.05, 0, 0.78, 0, ctx.mats.awningGreen);
    const grille = addStaticBox(ctx, gg, 0.55, 0.72, 1.08, 0.45, 0.79, 0, ctx.mats.wroughtIron);
    generatorHosts.push({ grp: gg, fallbackMeshes: [pad, body, grille] });

    pushObbOrAabb(ctx, `karachi_gen_${idx}`, gx, 0.75, gz, 2.4, 1.5, 1.3, ry, 'metal');
    addCover(ctx, `cov_gen_${idx}_n`, gx, 0, gz - 1.35, 0, 1, 0.75);
    addCover(ctx, `cov_gen_${idx}_s`, gx, 0, gz + 1.35, 0, -1, 0.75);
  });

  // Standing Commercial Sidewalk Signboards near Quetta Chai Hotel & Talpur corners
  const signChaiN = talpurToWorld(25.2, -5.0);
  const signChaiS = talpurToWorld(41.5, -5.0);
  const signGad = talpurToWorld(13.5, 5.2);
  const standSigns: [number, number, number, number][] = [
    [signChaiN.x, signChaiN.z, TALPUR_FRONT_YAW - 0.3, 3],
    [signChaiS.x, signChaiS.z, TALPUR_FRONT_YAW + 0.3, 2],
    [signGad.x, signGad.z, TALPUR_FRONT_YAW + Math.PI + 0.25, 1],
  ];
  for (const [sx, sz, sry, signIdx] of standSigns) {
    const signDesc = KARACHI_SHOP_SIGNS[signIdx];
    const sg = new THREE.Group();
    sg.position.set(sx, 0.08, sz);
    sg.rotation.y = sry;
    root.add(sg);
    addStaticBox(ctx, sg, 0.08, 1.35, 0.08, -0.45, 0.67, 0, ctx.mats.wroughtIron, false, true);
    addStaticBox(ctx, sg, 0.08, 1.35, 0.08, 0.45, 0.67, 0, ctx.mats.wroughtIron, false, true);
    addStaticBox(ctx, sg, 1.12, 0.72, 0.08, 0, 0.95, 0, ctx.mats.signMatsByCategory[signDesc.category], false, false);
  }

  return generatorHosts;
}

function buildDistantKarachiSkylineRing(ctx: StreetDressingBuildContext): void {
  const root = ctx.staticGroup;
  const rng = makeSeededRng(1947);
  const plasterValues = Object.values(ctx.mats.plasterMats);
  const ringTowers: [number, number, number, number, number][] = [
    [-168, -125, 28, 32, 22],
    [-108, -168, 32, 38, 24],
    [-26, -172, 26, 44, 22],
    [52, -166, 30, 34, 24],
    [136, -155, 28, 40, 24],
    [172, -72, 24, 30, 32],
    [174, 18, 26, 36, 28],
    [166, 112, 28, 28, 24],
    [98, 168, 30, 34, 24],
    [18, 174, 26, 42, 22],
    [-76, 166, 32, 30, 26],
    [-164, 128, 26, 36, 24],
    [-176, 28, 24, 32, 30],
    [-174, -48, 22, 26, 28],
  ];

  ringTowers.forEach(([tx, tz, w, h, d], idx) => {
    const wallMat = plasterValues[idx % plasterValues.length];
    addStaticBox(ctx, root, w, h, d, tx, h * 0.5, tz, wallMat, false, false);
    addStaticBox(ctx, root, w * 0.42, 3.2, d * 0.42, tx + (rng() - 0.5) * 4, h + 1.6, tz, ctx.mats.karachiSidewalk, false, false);
    addStaticBox(ctx, root, 2.8, 2.2, 2.8, tx - w * 0.24, h + 1.1, tz + d * 0.18, ctx.mats.waterTankBlack, false, false);
  });

  for (const [mx, mz] of [
    [-142, -138],
    [146, 118],
  ] as [number, number][]) {
    addStaticBox(ctx, root, 2.2, 54, 2.2, mx, 27, mz, ctx.mats.wroughtIron, false, false);
    addStaticBox(ctx, root, 4.6, 0.35, 0.35, mx, 48, mz, ctx.mats.chromeTrimMat, false, false);
    addStaticBox(ctx, root, 0.65, 0.65, 0.65, mx, 54.4, mz, ctx.mats.vehicleTaillightMat, false, false);
  }
}

/**
 * Builds Saddar tactical cover: Jersey barriers, sandbags, Thela pushcarts, Chai Hotel patio tables,
 * and destructibles strictly anchored to real OSM roads & plazas (keeping moving traffic lanes unobstructed).
 */
function buildSaddarStreetCover(
  ctx: StreetDressingBuildContext,
): {
  destructibles: StreetDestructibleBlueprint[];
  barrierHosts: KarachiGltfHost[];
  coveredCarSpots: { x: number; z: number; yaw: number }[];
} {
  const root = ctx.staticGroup;

  // Concrete Jersey Barriers at Saddar Militia Checkpoints (off main moving-traffic perimeter lane!)
  const barrierHosts: KarachiGltfHost[] = [];
  const jb1 = talpurToWorld(30.0, 2.1);
  const jb2 = talpurToWorld(15.0, -2.1);
  const jbEmpS = empressLocalToWorld(-4.5, 34.5);
  const jbEmpS2 = empressLocalToWorld(6.5, 39.5);
  const jbEmpN1 = empressLocalToWorld(-10.0, -39.5);
  const jbEmpN2 = empressLocalToWorld(8.0, -39.5);

  const jerseySpecs: [number, number, number][] = [
    [jb1.x, jb1.z, TALPUR_FRONT_YAW + 0.1],
    [jb2.x, jb2.z, TALPUR_FRONT_YAW - 0.1],
    [jbEmpS.x, jbEmpS.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.08],
    [jbEmpS2.x, jbEmpS2.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.12],
    [jbEmpN1.x, jbEmpN1.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.05],
    [jbEmpN2.x, jbEmpN2.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.08],
  ];
  jerseySpecs.forEach(([jx, jz, jry], idx) => {
    const jg = new THREE.Group();
    jg.position.set(jx, 0, jz);
    jg.rotation.y = jry;
    ctx.levelRoot.add(jg);
    const mBase = addStaticBox(ctx, jg, 3.0, 0.36, 0.72, 0, 0.18, 0, ctx.mats.karachiSidewalk);
    const mBody = addStaticBox(ctx, jg, 2.95, 0.66, 0.42, 0, 0.68, 0, ctx.mats.karachiSidewalk);
    const mBand = addStaticBox(ctx, jg, 2.96, 0.18, 0.44, 0, 0.88, 0, ctx.mats.karachiCurbMat);
    barrierHosts.push({ grp: jg, fallbackMeshes: [mBase, mBody, mBand] });

    pushObbOrAabb(ctx, `karachi_jersey_${idx}`, jx, 0.52, jz, 3.0, 1.04, 0.72, jry, 'concrete');
    const cosY = Math.cos(jry);
    const sinY = Math.sin(jry);
    addCover(ctx, `cov_jersey_${idx}_s`, jx + 1.15 * sinY, 0, jz + 1.15 * cosY, -sinY, -cosY, 0.55);
    addCover(ctx, `cov_jersey_${idx}_n`, jx - 1.15 * sinY, 0, jz - 1.15 * cosY, sinY, cosY, 0.55);
  });

  // Two draped covered cars parked cleanly in off-lane Saddar side bays
  const ccTalpur = talpurToWorld(47.0, 4.6);
  const ccEmpWest = empressLocalToWorld(-43.0, -4.0);
  const coveredCarSpots = [
    { x: ccTalpur.x, z: ccTalpur.z, yaw: TALPUR_FRONT_YAW + 0.05 },
    { x: ccEmpWest.x, z: ccEmpWest.z, yaw: EMPRESS_WORLD_TRANSFORM.yawRad },
  ];
  coveredCarSpots.forEach((cc, idx) => {
    pushObbOrAabb(ctx, `karachi_covcar_${idx}`, cc.x, 0.85, cc.z, 2.0, 1.7, 4.4, cc.yaw, 'metal');
    addCover(ctx, `cov_cc_${idx}_w`, cc.x - 1.6, 0, cc.z, 1, 0, 0.82);
    addCover(ctx, `cov_cc_${idx}_e`, cc.x + 1.6, 0, cc.z, -1, 0, 0.82);
  });

  // Sandbag Militia Positions guarding Empress Market South Footway, Courtyard & North Forecourt
  const bagGeo = new THREE.BoxGeometry(0.68, 0.34, 0.42);
  ctx.ownedGeos.push(bagGeo);
  const sbSouthL = empressLocalToWorld(-7.0, 32.0);
  const sbSouthR = empressLocalToWorld(8.0, 33.0);
  const sbNorthL = empressLocalToWorld(-15.0, -34.0);
  const sbNorthR = empressLocalToWorld(13.0, -34.5);
  const sbTalpurN = talpurToWorld(19.5, 2.5);
  const sandbagSpots: [number, number, number][] = [
    [sbSouthL.x, sbSouthL.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.2],
    [sbSouthR.x, sbSouthR.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.18],
    [sbNorthL.x, sbNorthL.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.1],
    [sbNorthR.x, sbNorthR.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.14],
    [sbTalpurN.x, sbTalpurN.z, TALPUR_FRONT_YAW],
  ];
  sandbagSpots.forEach(([sx, sz, sry], idx) => {
    const sg = new THREE.Group();
    sg.position.set(sx, 0, sz);
    sg.rotation.y = sry;
    root.add(sg);

    const shGeo = new THREE.PlaneGeometry(3.6, 1.45);
    shGeo.rotateX(-Math.PI * 0.5);
    ctx.ownedGeos.push(shGeo);
    const sh = new THREE.Mesh(shGeo, ctx.mats.contactShadowMat);
    sh.position.y = 0.017;
    sg.add(sh);

    const layers = [
      { y: 0.17, cols: 5, rows: 2, span: 2.8 },
      { y: 0.49, cols: 4, rows: 2, span: 2.3 },
      { y: 0.81, cols: 4, rows: 1, span: 2.1 },
    ];
    for (let li = 0; li < layers.length; li++) {
      const layer = layers[li];
      for (let c = 0; c < layer.cols; c++) {
        const bx = layer.cols === 1 ? 0 : -layer.span * 0.5 + (c / (layer.cols - 1)) * layer.span;
        for (let r = 0; r < layer.rows; r++) {
          const bz = layer.rows === 1 ? 0 : (r - 0.5) * 0.38;
          const bag = new THREE.Mesh(bagGeo, ctx.mats.sandbagMat);
          bag.position.set(bx + ((li + c) % 2 === 0 ? 0.03 : -0.03), layer.y, bz);
          bag.rotation.y = ((c + r + li) % 3 - 1) * 0.06;
          bag.castShadow = true;
          bag.receiveShadow = true;
          sg.add(bag);
        }
      }
    }

    pushObbOrAabb(ctx, `karachi_sandbag_${idx}`, sx, 0.55, sz, 3.2, 1.1, 0.84, sry, 'dirt');
    addCover(ctx, `cov_sb_${idx}_n`, sx, 0, sz - 1.1, 0, 1, 0.62);
    addCover(ctx, `cov_sb_${idx}_s`, sx, 0, sz + 1.1, 0, -1, 0.62);
  });

  // Wooden Karachi Street-Vendor Pushcarts (Thela) tucked cleanly along sidewalks & Empress Garden plaza
  const thTalpurE = talpurToWorld(20.5, 4.4);
  const thFootway = empressLocalToWorld(18.0, 38.0);
  const thEmpN = empressLocalToWorld(-25.0, -38.0);
  const thShahrahW = { x: -12.0, z: 75.5 };
  const thelaSpots: [number, number, number, THREE.Material][] = [
    [thTalpurE.x, thTalpurE.z, TALPUR_FRONT_YAW + 0.12, ctx.mats.awningCrimson],
    [thFootway.x, thFootway.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.2, ctx.mats.awningGreen],
    [thEmpN.x, thEmpN.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.4, ctx.mats.awningBlue],
    [thShahrahW.x, thShahrahW.z, -1.05, ctx.mats.awningGreen],
  ];
  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.08, 12);
  wheelGeo.rotateZ(Math.PI * 0.5);
  const umbrellaGeo = new THREE.ConeGeometry(1.15, 0.42, 8);
  const thelaShadowGeo = new THREE.PlaneGeometry(1.75, 2.55);
  thelaShadowGeo.rotateX(-Math.PI * 0.5);
  ctx.ownedGeos.push(wheelGeo, umbrellaGeo, thelaShadowGeo);

  thelaSpots.forEach(([tx, tz, tryaw, umbMat], idx) => {
    const tg = new THREE.Group();
    tg.position.set(tx, 0, tz);
    tg.rotation.y = tryaw;
    root.add(tg);

    const tShad = new THREE.Mesh(thelaShadowGeo, ctx.mats.contactShadowMat);
    tShad.position.y = 0.017;
    tg.add(tShad);

    addStaticBox(ctx, tg, 1.32, 0.14, 2.1, 0, 0.72, 0, ctx.mats.karachiWood);
    addStaticBox(ctx, tg, 1.36, 0.22, 2.14, 0, 0.9, 0, ctx.mats.truckArtTrimMat);
    addStaticBox(ctx, tg, 0.56, 0.32, 0.75, -0.26, 1.12, -0.35, ctx.mats.rickshawYellowMat);
    addStaticBox(ctx, tg, 0.54, 0.28, 0.75, 0.28, 1.1, 0.42, ctx.mats.awningGreen);
    addStaticBox(ctx, tg, 0.08, 0.08, 0.65, -0.52, 0.8, -1.25, ctx.mats.karachiWood);
    addStaticBox(ctx, tg, 0.08, 0.08, 0.65, 0.52, 0.8, -1.25, ctx.mats.karachiWood);
    addStaticBox(ctx, tg, 0.06, 1.85, 0.06, 0, 1.6, 0.1, ctx.mats.wroughtIron);
    const umb = new THREE.Mesh(umbrellaGeo, umbMat);
    umb.position.set(0, 2.52, 0.1);
    umb.castShadow = true;
    tg.add(umb);
    for (const wx of [-0.72, 0.72]) {
      const w = new THREE.Mesh(wheelGeo, ctx.mats.vehicleTireMat);
      w.position.set(wx, 0.32, 0.15);
      w.castShadow = true;
      tg.add(w);
    }
    pushObbOrAabb(ctx, `thela_${idx}`, tx, 0.58, tz, 1.45, 1.16, 2.2, tryaw, 'wood');
    addCover(ctx, `cov_thela_${idx}_e`, tx + 1.2, 0, tz, -1, 0, 0.65);
    addCover(ctx, `cov_thela_${idx}_w`, tx - 1.2, 0, tz, 1, 0, 0.65);
  });

  // Quetta Chai Hotel Outdoor Sidewalk Patio Tables + Empress South Terrace Tables
  const chaiShadowGeo = new THREE.PlaneGeometry(2.15, 1.75);
  chaiShadowGeo.rotateX(-Math.PI * 0.5);
  ctx.ownedGeos.push(chaiShadowGeo);

  const patioN = talpurToWorld(28.0, -5.2);
  const patioS = talpurToWorld(39.0, -5.2);
  const terrace1 = empressLocalToWorld(15.0, 31.0);
  const terrace2 = empressLocalToWorld(22.0, 31.0);
  const chaiSpots: [number, number, number][] = [
    [patioN.x, patioN.z, TALPUR_FRONT_YAW],
    [patioS.x, patioS.z, TALPUR_FRONT_YAW],
    [terrace1.x, terrace1.z, EMPRESS_WORLD_TRANSFORM.yawRad],
    [terrace2.x, terrace2.z, EMPRESS_WORLD_TRANSFORM.yawRad],
  ];
  chaiSpots.forEach(([cx, cz, cyaw], idx) => {
    const cg = new THREE.Group();
    cg.position.set(cx, 0, cz);
    cg.rotation.y = cyaw;
    root.add(cg);

    const cShad = new THREE.Mesh(chaiShadowGeo, ctx.mats.contactShadowMat);
    cShad.position.set(0, 0.132, 0);
    cg.add(cShad);

    addStaticBox(ctx, cg, 1.85, 0.09, 0.72, 0, 0.56, 0, ctx.mats.karachiWood);
    addStaticBox(ctx, cg, 0.1, 0.54, 0.68, -0.8, 0.27, 0, ctx.mats.wroughtIron);
    addStaticBox(ctx, cg, 0.1, 0.54, 0.68, 0.8, 0.27, 0, ctx.mats.wroughtIron);
    if (idx % 2 === 0) {
      addStaticBox(ctx, cg, 0.26, 0.36, 0.26, 0.45, 0.78, 0, ctx.mats.chromeTrimMat);
    }
    for (const side of [-0.62, 0.62]) {
      addStaticBox(ctx, cg, 0.42, 0.42, 0.42, 0, 0.21, side, ctx.mats.vehicleBlueMat);
      addStaticBox(ctx, cg, 0.42, 0.38, 0.08, 0, 0.58, side + (side > 0 ? 0.18 : -0.18), ctx.mats.vehicleBlueMat);
    }
    pushObbOrAabb(ctx, `chai_table_${idx}`, cx, 0.34, cz, 1.85, 0.68, 0.72, cyaw, 'wood');
  });

  // Destructible Crates & Explosive Drums along Talpur Approach, Empress Courtyard & North Forecourt
  const cTalpur1 = talpurToWorld(38.0, 3.2);
  const cTalpur2 = talpurToWorld(12.0, -3.5);
  const cEmpFoot = empressLocalToWorld(-14.0, 33.5);
  const cEmpCourt = empressLocalToWorld(-4.0, -8.0);
  const cEmpGal = empressLocalToWorld(19.0, 23.0);
  const cNorthW = empressLocalToWorld(-22.0, -37.0);
  const cNorthE = empressLocalToWorld(16.0, -38.0);

  const dTalpur1 = talpurToWorld(24.0, 2.8);
  const dTalpur2 = talpurToWorld(44.5, -2.5);
  const dFoot = empressLocalToWorld(6.5, 42.0);
  const dCourtE = empressLocalToWorld(14.5, 1.0);
  const dCourtW = empressLocalToWorld(-14.5, -6.0);
  const dForeN = empressLocalToWorld(-6.0, -40.0);

  const destructibles: StreetDestructibleBlueprint[] = [
    { kind: 'crate', x: cTalpur1.x, y: 0, z: cTalpur1.z, size: 1.25 },
    { kind: 'crate', x: cTalpur2.x, y: 0, z: cTalpur2.z, size: 1.25 },
    { kind: 'crate', x: cEmpFoot.x, y: 0, z: cEmpFoot.z, size: 1.3 },
    { kind: 'crate', x: cEmpCourt.x, y: 0.08, z: cEmpCourt.z, size: 1.25 },
    { kind: 'crate', x: cEmpGal.x, y: 0.16, z: cEmpGal.z, size: 1.2 },
    { kind: 'crate', x: cNorthW.x, y: 0, z: cNorthW.z, size: 1.25 },
    { kind: 'crate', x: cNorthE.x, y: 0, z: cNorthE.z, size: 1.3 },
    { kind: 'drum', x: dTalpur1.x, y: 0, z: dTalpur1.z },
    { kind: 'drum', x: dTalpur2.x, y: 0, z: dTalpur2.z },
    { kind: 'drum', x: dFoot.x, y: 0, z: dFoot.z },
    { kind: 'drum', x: dCourtE.x, y: 0.08, z: dCourtE.z },
    { kind: 'drum', x: dCourtW.x, y: 0.08, z: dCourtW.z },
    { kind: 'drum', x: dForeN.x, y: 0, z: dForeN.z },
  ];

  return { destructibles, barrierHosts, coveredCarSpots };
}

export function buildKarachiStreetDressing(
  ctx: StreetDressingBuildContext,
): KarachiStreetDressingResult {
  buildSaddarRoadsAndSidewalks(ctx);
  const parkFoliageSpots = buildJahangirParkAndEmpressGarden(ctx);
  const generatorHosts = buildKarachiUtilitiesAndWiring(ctx);
  buildDistantKarachiSkylineRing(ctx);
  const { destructibles, barrierHosts, coveredCarSpots } = buildSaddarStreetCover(ctx);
  return {
    destructibles,
    barrierHosts,
    generatorHosts,
    coveredCarSpots,
    parkFoliageSpots,
  };
}
