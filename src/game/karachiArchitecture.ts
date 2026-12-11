import * as THREE from 'three';
import type { ColliderBox, CoverNode, SurfaceMaterial } from './types';
import { EMPRESS_MARKET_BOUNDS } from './levelLayout';
import {
  EMPRESS_WORLD_TRANSFORM,
  SADDAR_BUILDINGS,
  empressLocalToWorld,
  type SaddarBuildingFootprint,
  type ShopCategory,
} from './karachiOsmData';
import type { KarachiMaterialSet } from './karachiMaterials';
import { computeRotatedObbBounds } from './physics';

export interface KarachiDoorGateSpec {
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

export interface ArchitectureBuildContext {
  staticGroup: THREE.Group;
  dynamicGroup: THREE.Group;
  colliders: ColliderBox[];
  coverNodes: CoverNode[];
  doors: KarachiDoorGateSpec[];
  ownedGeos: THREE.BufferGeometry[];
  mats: KarachiMaterialSet;
}

const TALPUR_ORIGIN_X = 45.11;
const TALPUR_ORIGIN_Z = 64.64;
const TALPUR_ALONG_X = 0.4351;
const TALPUR_ALONG_Z = 0.9004;
const TALPUR_EAST_X = 0.9004;
const TALPUR_EAST_Z = -0.4351;
const TALPUR_FRONT_YAW = Math.atan2(TALPUR_EAST_X, TALPUR_EAST_Z); // ~2.0211 rad (local +Z faces East onto Talpur Rd)

function talpurToWorld(along: number, east: number): { x: number; z: number } {
  return {
    x: Number((TALPUR_ORIGIN_X + along * TALPUR_ALONG_X + east * TALPUR_EAST_X).toFixed(2)),
    z: Number((TALPUR_ORIGIN_Z + along * TALPUR_ALONG_Z + east * TALPUR_EAST_Z).toFixed(2)),
  };
}

function addBoxMesh(
  ctx: ArchitectureBuildContext,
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
  if (rx !== 0 || ry !== 0 || rz !== 0) {
    mesh.rotation.set(rx, ry, rz);
  }
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

function pushAabbCollider(
  ctx: ArchitectureBuildContext,
  id: string,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  material: SurfaceMaterial = 'concrete',
  blocksMovement = true,
  blocksBullets = true,
  doorId?: string,
): void {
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
    doorId,
  });
}

function pushObbCollider(
  ctx: ArchitectureBuildContext,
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
  doorId?: string,
): void {
  if (Math.abs(yawRad) < 1e-4) {
    pushAabbCollider(ctx, id, cx, cy, cz, w, h, d, material, blocksMovement, blocksBullets, doorId);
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
    doorId,
  });
}

function pushLocalObbCollider(
  ctx: ArchitectureBuildContext,
  id: string,
  originX: number,
  originZ: number,
  yawRad: number,
  lx: number,
  cy: number,
  lz: number,
  w: number,
  h: number,
  d: number,
  material: SurfaceMaterial = 'concrete',
  blocksMovement = true,
  blocksBullets = true,
  doorId?: string,
): void {
  const cos = Math.cos(yawRad);
  const sin = Math.sin(yawRad);
  const wx = originX + lx * cos + lz * sin;
  const wz = originZ - lx * sin + lz * cos;
  pushObbCollider(ctx, id, wx, cy, wz, w, h, d, yawRad, material, blocksMovement, blocksBullets, doorId);
}

function addWallCover(
  ctx: ArchitectureBuildContext,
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

function addLocalCover(
  ctx: ArchitectureBuildContext,
  id: string,
  originX: number,
  originZ: number,
  yawRad: number,
  lx: number,
  y: number,
  lz: number,
  lnx: number,
  lnz: number,
  halfHeight = 0.72,
): void {
  const cos = Math.cos(yawRad);
  const sin = Math.sin(yawRad);
  const wx = originX + lx * cos + lz * sin;
  const wz = originZ - lx * sin + lz * cos;
  const wnx = lnx * cos + lnz * sin;
  const wnz = -lnx * sin + lnz * cos;
  addWallCover(ctx, id, wx, y, wz, wnx, wnz, halfHeight);
}

function createPointedArchSpandrelGeo(
  spanW: number,
  archRise: number,
  topPad: number,
  depth: number,
): THREE.ExtrudeGeometry {
  const halfS = spanW * 0.5;
  const clearHalf = Math.max(0.8, halfS - 0.36);
  const topY = archRise + topPad;

  const shape = new THREE.Shape();
  shape.moveTo(-halfS, 0);
  shape.lineTo(-clearHalf, 0);
  shape.quadraticCurveTo(-clearHalf * 0.86, archRise * 0.78, 0, archRise);
  shape.quadraticCurveTo(clearHalf * 0.86, archRise * 0.78, clearHalf, 0);
  shape.lineTo(halfS, 0);
  shape.lineTo(halfS, topY);
  shape.lineTo(-halfS, topY);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 1,
    curveSegments: 8,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  return geo;
}

function addSandstoneArchOpening(
  ctx: ArchitectureBuildContext,
  parent: THREE.Object3D,
  spanWidth: number,
  pierH: number,
  thickness: number,
  x: number,
  baseY: number,
  z: number,
  rotY: number,
  spandrelCache: Map<string, THREE.ExtrudeGeometry>,
): void {
  const g = new THREE.Group();
  g.position.set(x, baseY, z);
  g.rotation.y = rotY;
  parent.add(g);

  const halfS = spanWidth * 0.5;
  addBoxMesh(ctx, g, 0.72, pierH, thickness, -halfS, pierH * 0.5, 0, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, g, 0.72, pierH, thickness, halfS, pierH * 0.5, 0, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, g, 0.9, 0.3, thickness + 0.14, -halfS, 0.15, 0, ctx.mats.sandstoneRed);
  addBoxMesh(ctx, g, 0.9, 0.3, thickness + 0.14, halfS, 0.15, 0, ctx.mats.sandstoneRed);
  addBoxMesh(ctx, g, 0.9, 0.28, thickness + 0.14, -halfS, pierH - 0.12, 0, ctx.mats.sandstoneRed);
  addBoxMesh(ctx, g, 0.9, 0.28, thickness + 0.14, halfS, pierH - 0.12, 0, ctx.mats.sandstoneRed);

  const archRise = 1.15;
  const topPad = 0.42;
  const cacheKey = `${spanWidth.toFixed(2)}_${thickness.toFixed(2)}`;
  let spandrelGeo = spandrelCache.get(cacheKey);
  if (!spandrelGeo) {
    spandrelGeo = createPointedArchSpandrelGeo(spanWidth, archRise, topPad, thickness);
    ctx.ownedGeos.push(spandrelGeo);
    spandrelCache.set(cacheKey, spandrelGeo);
  }
  const spandrel = new THREE.Mesh(spandrelGeo, ctx.mats.limestoneGizri);
  spandrel.position.set(0, pierH, 0);
  spandrel.castShadow = true;
  spandrel.receiveShadow = true;
  g.add(spandrel);

  addBoxMesh(ctx, g, 0.44, 0.48, thickness + 0.12, 0, pierH + archRise * 0.88, 0, ctx.mats.sandstoneRed);
  addBoxMesh(
    ctx,
    g,
    spanWidth + 0.72,
    0.26,
    thickness + 0.18,
    0,
    pierH + archRise + topPad,
    0,
    ctx.mats.sandstoneRed,
  );
}

function createIndoSaracenicDomeGeo(radius: number, height: number): THREE.LatheGeometry {
  const pts: THREE.Vector2[] = [];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = radius * Math.sin((1 - t * 0.92) * Math.PI * 0.5) * (1 + 0.08 * Math.sin(t * Math.PI));
    const y = t * height;
    pts.push(new THREE.Vector2(Math.max(0.02, r), y));
  }
  pts.push(new THREE.Vector2(0, height + 0.15));
  return new THREE.LatheGeometry(pts, 14);
}

/**
 * Builds the bespoke 1889 Empress Market Quadrangle rotated at its authentic OSM ~29° azimuth:
 * - Warm Gizri buff limestone + deep Agra red sandstone masonry
 * - Curved ExtrudeGeometry pointed Indo-Gothic arches + 42.6m Clock Tower
 * - Enterable Ground-Floor Service Gallery (Interior #2) in the SE wing with >=2.6m open portals,
 *   tiled floor, plaster ceiling, stone merchant counter, shelving & penetrable glazed window bays
 */
export function buildEmpressMarketLandmark(ctx: ArchitectureBuildContext): void {
  const b = EMPRESS_MARKET_BOUNDS;
  const centerX = (b.minX + b.maxX) * 0.5;
  const centerZ = (b.minZ + b.maxZ) * 0.5;
  const { cx: empCx, cz: empCz, yawRad: empYaw } = EMPRESS_WORLD_TRANSFORM;

  const empressRoot = new THREE.Group();
  empressRoot.position.set(empCx, 0, empCz);
  empressRoot.rotation.y = empYaw;
  ctx.staticGroup.add(empressRoot);

  const pushEmpressCol = (
    id: string,
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    material: SurfaceMaterial = 'concrete',
    blocksMovement = true,
    blocksBullets = true,
  ) => {
    pushLocalObbCollider(
      ctx,
      id,
      empCx,
      empCz,
      empYaw,
      lx,
      ly,
      lz,
      w,
      h,
      d,
      material,
      blocksMovement,
      blocksBullets,
    );
  };

  const addEmpressCover = (
    id: string,
    lx: number,
    ly: number,
    lz: number,
    lnx: number,
    lnz: number,
    halfHeight = 0.72,
  ) => {
    addLocalCover(ctx, id, empCx, empCz, empYaw, lx, ly, lz, lnx, lnz, halfHeight);
  };

  const spandrelCache = new Map<string, THREE.ExtrudeGeometry>();

  // 1. Stone quadrangle plinth & arcade paved decks
  addBoxMesh(ctx, empressRoot, 41, 0.08, 31, centerX, 0.0, centerZ, ctx.mats.courtyardStone, false, true);
  addBoxMesh(ctx, empressRoot, 71, 0.14, 14.2, 0, 0.05, -24, ctx.mats.courtyardStone, false, true);
  addBoxMesh(ctx, empressRoot, 71, 0.14, 14.2, 0, 0.05, 20, ctx.mats.courtyardStone, false, true);
  addBoxMesh(ctx, empressRoot, 15.2, 0.14, 30, -27.5, 0.05, -2, ctx.mats.courtyardStone, false, true);
  addBoxMesh(ctx, empressRoot, 15.2, 0.14, 30, 27.5, 0.05, -2, ctx.mats.courtyardStone, false, true);

  // 2. Second-Floor Gallery Slab (y = 4.6m)
  const gFloorY = b.galleryFloorY;
  addBoxMesh(ctx, empressRoot, 70, 0.42, 14, 0, gFloorY - 0.21, -24, ctx.mats.limestoneGizri);
  pushEmpressCol('em_g2_north', 0, gFloorY - 0.21, -24, 70, 0.42, 14, 'concrete');
  addBoxMesh(ctx, empressRoot, 70, 0.42, 14, 0, gFloorY - 0.21, 20, ctx.mats.limestoneGizri);
  pushEmpressCol('em_g2_south', 0, gFloorY - 0.21, 20, 70, 0.42, 14, 'concrete');
  addBoxMesh(ctx, empressRoot, 15, 0.42, 30, -27.5, gFloorY - 0.21, -2, ctx.mats.limestoneGizri);
  pushEmpressCol('em_g2_west', -27.5, gFloorY - 0.21, -2, 15, 0.42, 30, 'concrete');
  addBoxMesh(ctx, empressRoot, 15, 0.42, 30, 27.5, gFloorY - 0.21, -2, ctx.mats.limestoneGizri);
  pushEmpressCol('em_g2_east', 27.5, gFloorY - 0.21, -2, 15, 0.42, 30, 'concrete');

  // 3. Courtyard Inner Arcade Perimeter (Curved Gothic Arches + Pierced Upper Stone Balustrade)
  for (let ax = -15; ax <= 15; ax += 7.5) {
    addSandstoneArchOpening(ctx, empressRoot, 7.5, 3.05, 0.72, ax, 0.08, -17.0, 0, spandrelCache);
    addSandstoneArchOpening(ctx, empressRoot, 7.5, 3.05, 0.72, ax, 0.08, 13.0, 0, spandrelCache);
    addBoxMesh(ctx, empressRoot, 7.2, 0.22, 0.38, ax, gFloorY + 0.11, -17.0, ctx.mats.limestoneGizri, false, true);
    addBoxMesh(ctx, empressRoot, 7.2, 0.16, 0.42, ax, gFloorY + 0.98, -17.0, ctx.mats.sandstoneRed, false, true);
    addBoxMesh(ctx, empressRoot, 7.2, 0.22, 0.38, ax, gFloorY + 0.11, 13.0, ctx.mats.limestoneGizri, false, true);
    addBoxMesh(ctx, empressRoot, 7.2, 0.16, 0.42, ax, gFloorY + 0.98, 13.0, ctx.mats.sandstoneRed, false, true);
    for (let bx = -2.4; bx <= 2.4; bx += 1.2) {
      addBoxMesh(ctx, empressRoot, 0.24, 0.68, 0.24, ax + bx, gFloorY + 0.56, -17.0, ctx.mats.limestoneGizri, false, false);
      addBoxMesh(ctx, empressRoot, 0.24, 0.68, 0.24, ax + bx, gFloorY + 0.56, 13.0, ctx.mats.limestoneGizri, false, false);
    }
  }
  pushEmpressCol('em_rail_c_n_w', -11.5, gFloorY + 0.55, -17.0, 16, 1.1, 0.4, 'concrete');
  pushEmpressCol('em_rail_c_n_e', 11.5, gFloorY + 0.55, -17.0, 16, 1.1, 0.4, 'concrete');
  pushEmpressCol('em_rail_c_s', 0, gFloorY + 0.55, 13.0, 39, 1.1, 0.4, 'concrete');

  for (let az = -12; az <= 8; az += 6.6) {
    addSandstoneArchOpening(ctx, empressRoot, 6.6, 3.05, 0.72, -20.0, 0.08, az, Math.PI * 0.5, spandrelCache);
    addSandstoneArchOpening(ctx, empressRoot, 6.6, 3.05, 0.72, 20.0, 0.08, az, Math.PI * 0.5, spandrelCache);
    if (az > -8) {
      addBoxMesh(ctx, empressRoot, 0.38, 0.22, 6.4, -20.0, gFloorY + 0.11, az, ctx.mats.limestoneGizri);
      addBoxMesh(ctx, empressRoot, 0.42, 0.16, 6.4, -20.0, gFloorY + 0.98, az, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, 0.38, 0.22, 6.4, 20.0, gFloorY + 0.11, az, ctx.mats.limestoneGizri);
      addBoxMesh(ctx, empressRoot, 0.42, 0.16, 6.4, 20.0, gFloorY + 0.98, az, ctx.mats.sandstoneRed);
    }
  }
  pushEmpressCol('em_rail_c_w_s', -20.0, gFloorY + 0.55, 5.0, 0.4, 1.1, 16, 'concrete');
  pushEmpressCol('em_rail_c_e_s', 20.0, gFloorY + 0.55, 5.0, 0.4, 1.1, 16, 'concrete');

  // 4. Outer Facade Walls & Pointed Arch Entrances (including penetrable SE Service Gallery window bay)
  const addOuterWingWithPortals = (
    wingId: string,
    isHorizontal: boolean,
    fixedCoord: number,
    spanStart: number,
    spanEnd: number,
    portalRanges: readonly [number, number][],
    glazedWindowBayCenter?: number,
  ) => {
    const thickness = 1.05;
    const len = spanEnd - spanStart;
    const mid = (spanStart + spanEnd) * 0.5;
    if (isHorizontal) {
      addBoxMesh(ctx, empressRoot, len, 4.4, thickness, mid, 6.8, fixedCoord, ctx.mats.limestoneGizri);
      addBoxMesh(ctx, empressRoot, len + 0.65, 0.46, thickness + 0.42, mid, 4.65, fixedCoord, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, len + 0.65, 0.52, thickness + 0.48, mid, 9.05, fixedCoord, ctx.mats.sandstoneRed);
      pushEmpressCol(`em_up_${wingId}`, mid, 6.8, fixedCoord, len, 4.4, thickness, 'concrete');
      for (let wx = spanStart + 3.5; wx < spanEnd; wx += 7.0) {
        if (Math.abs(wx) < 5 && wingId === 'south') continue;
        addBoxMesh(ctx, empressRoot, 2.1, 2.35, thickness + 0.16, wx, 6.9, fixedCoord, ctx.mats.windowFacadeMat, false, false);
        addBoxMesh(ctx, empressRoot, 0.65, 4.4, thickness + 0.35, wx + 3.5, 6.8, fixedCoord, ctx.mats.sandstoneRed);
      }
    } else {
      addBoxMesh(ctx, empressRoot, thickness, 4.4, len, fixedCoord, 6.8, mid, ctx.mats.limestoneGizri);
      addBoxMesh(ctx, empressRoot, thickness + 0.42, 0.46, len + 0.65, fixedCoord, 4.65, mid, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, thickness + 0.48, 0.52, len + 0.65, fixedCoord, 9.05, mid, ctx.mats.sandstoneRed);
      pushEmpressCol(`em_up_${wingId}`, fixedCoord, 6.8, mid, thickness, 4.4, len, 'concrete');
      for (let wz = spanStart + 3.5; wz < spanEnd; wz += 7.0) {
        addBoxMesh(ctx, empressRoot, thickness + 0.16, 2.35, 2.1, fixedCoord, 6.9, wz, ctx.mats.windowFacadeMat, false, false);
        addBoxMesh(ctx, empressRoot, thickness + 0.35, 4.4, 0.65, fixedCoord, 6.8, wz + 3.5, ctx.mats.sandstoneRed);
      }
    }

    const step = 7.0;
    const isPortalPos = (p: number) => portalRanges.some(([p0, p1]) => p >= p0 && p <= p1);
    for (let pos = spanStart + step * 0.5; pos < spanEnd; pos += step) {
      const isPortal = isPortalPos(pos);
      const nextIsPortal = isPortal && pos + step < spanEnd && isPortalPos(pos + step);
      const bayCenter = nextIsPortal ? pos + step * 0.5 : pos;
      const bayWidth = nextIsPortal ? step * 2 : step;

      if (isHorizontal) {
        addSandstoneArchOpening(ctx, empressRoot, bayWidth, 3.15, thickness, bayCenter, 0.08, fixedCoord, 0, spandrelCache);
        const isGlazedGalleryWindow =
          glazedWindowBayCenter !== undefined && Math.abs(bayCenter - glazedWindowBayCenter) < 0.8 && !isPortal;

        if (isGlazedGalleryWindow) {
          // Real open window aperture [0.95m .. 2.35m] with translucent glass (NO solid collider in middle!)
          addBoxMesh(ctx, empressRoot, bayWidth - 0.72, 0.95, 0.52, bayCenter, 0.475, fixedCoord, ctx.mats.limestoneGizri);
          addBoxMesh(ctx, empressRoot, bayWidth - 0.62, 0.14, 0.66, bayCenter, 0.96, fixedCoord, ctx.mats.sandstoneRed);
          addBoxMesh(ctx, empressRoot, bayWidth - 0.72, 1.55, 0.52, bayCenter, 3.15, fixedCoord, ctx.mats.limestoneGizri);
          // Wooden side jambs & center mullion
          addBoxMesh(ctx, empressRoot, 0.14, 1.4, 0.38, bayCenter - 1.9, 1.65, fixedCoord, ctx.mats.karachiWood);
          addBoxMesh(ctx, empressRoot, 0.14, 1.4, 0.38, bayCenter + 1.9, 1.65, fixedCoord, ctx.mats.karachiWood);
          addBoxMesh(ctx, empressRoot, 0.1, 1.4, 0.32, bayCenter, 1.65, fixedCoord, ctx.mats.karachiWood);
          addBoxMesh(ctx, empressRoot, 3.7, 1.38, 0.05, bayCenter, 1.65, fixedCoord, ctx.mats.glassTranslucentMat, false, false);
          // Sill collider [0..0.95] + Header collider [2.35..4.0] ONLY -> bullets pass [0.95..2.35]!
          pushEmpressCol(`em_gal_sill_${Math.round(bayCenter)}`, bayCenter, 0.475, fixedCoord, bayWidth - 0.6, 0.95, thickness, 'concrete');
          pushEmpressCol(`em_gal_lint_${Math.round(bayCenter)}`, bayCenter, 3.175, fixedCoord, bayWidth - 0.6, 1.65, thickness, 'concrete');
        } else if (!isPortal) {
          addBoxMesh(ctx, empressRoot, bayWidth - 0.9, 3.6, 0.48, bayCenter, 1.88, fixedCoord, ctx.mats.limestoneGizri);
          addBoxMesh(ctx, empressRoot, 2.45, 2.0, 0.56, bayCenter, 2.25, fixedCoord, ctx.mats.darkRubberMat, false, false);
          addBoxMesh(ctx, empressRoot, 2.2, 1.8, 0.6, bayCenter, 2.25, fixedCoord, ctx.mats.windowFacadeMat, false, false);
          pushEmpressCol(`em_g_${wingId}_${Math.round(bayCenter)}`, bayCenter, 2.0, fixedCoord, bayWidth - 0.5, 4.0, thickness, 'concrete');
        } else {
          const lampZ = fixedCoord + (wingId === 'north' ? 2.4 : -2.4);
          addBoxMesh(ctx, empressRoot, 0.06, 0.65, 0.06, bayCenter, 4.1, lampZ, ctx.mats.wroughtIron, false, false);
          addBoxMesh(ctx, empressRoot, 0.34, 0.38, 0.34, bayCenter, 3.68, lampZ, ctx.mats.streetLampGlowMat, false, false);
          pushEmpressCol(`em_pL_${wingId}_${Math.round(bayCenter)}`, bayCenter - bayWidth * 0.5, 2.0, fixedCoord, 0.78, 4.0, thickness, 'concrete');
          pushEmpressCol(`em_pR_${wingId}_${Math.round(bayCenter)}`, bayCenter + bayWidth * 0.5, 2.0, fixedCoord, 0.78, 4.0, thickness, 'concrete');
        }
      } else {
        addSandstoneArchOpening(ctx, empressRoot, bayWidth, 3.15, thickness, fixedCoord, 0.08, bayCenter, Math.PI * 0.5, spandrelCache);
        if (!isPortal) {
          addBoxMesh(ctx, empressRoot, 0.48, 3.6, bayWidth - 0.9, fixedCoord, 1.88, bayCenter, ctx.mats.limestoneGizri);
          addBoxMesh(ctx, empressRoot, 0.56, 2.0, 2.45, fixedCoord, 2.25, bayCenter, ctx.mats.darkRubberMat, false, false);
          addBoxMesh(ctx, empressRoot, 0.6, 1.8, 2.2, fixedCoord, 2.25, bayCenter, ctx.mats.windowFacadeMat, false, false);
          pushEmpressCol(`em_g_${wingId}_${Math.round(bayCenter)}`, fixedCoord, 2.0, bayCenter, thickness, 4.0, bayWidth - 0.5, 'concrete');
        } else {
          const lampX = fixedCoord + (wingId === 'west' ? 2.4 : -2.4);
          addBoxMesh(ctx, empressRoot, 0.06, 0.65, 0.06, lampX, 4.1, bayCenter, ctx.mats.wroughtIron, false, false);
          addBoxMesh(ctx, empressRoot, 0.34, 0.38, 0.34, lampX, 3.68, bayCenter, ctx.mats.streetLampGlowMat, false, false);
          pushEmpressCol(`em_pN_${wingId}_${Math.round(bayCenter)}`, fixedCoord, 2.0, bayCenter - bayWidth * 0.5, thickness, 4.0, 0.78, 'concrete');
          pushEmpressCol(`em_pS_${wingId}_${Math.round(bayCenter)}`, fixedCoord, 2.0, bayCenter + bayWidth * 0.5, thickness, 4.0, 0.78, 'concrete');
        }
      }

      if (nextIsPortal) {
        pos += step;
      }
    }
  };

  addOuterWingWithPortals('north', true, b.minZ, -35, 35, [
    [-7.5, 7.5],
    [-24.5, -17.5],
  ]);
  addOuterWingWithPortals(
    'south',
    true,
    b.maxZ,
    -35,
    35,
    [
      [-7.5, 7.5],
      [17.5, 18.5],
    ],
    10.5,
  );
  addOuterWingWithPortals('west', false, b.minX, -28, 24, [[-7, 4]]);
  addOuterWingWithPortals('east', false, b.maxX, -28, 24, [[-7, 4]]);

  // 4B. ENTERABLE GROUND-FLOOR SERVICE GALLERY (Interior #2 — SE Wing, lx: +7.2 .. +25.2, lz: +13.4 .. +26.4)
  addBoxMesh(ctx, empressRoot, 18.0, 0.06, 13.0, 16.2, 0.13, 19.9, ctx.mats.chaiTileMat, false, true);
  addBoxMesh(ctx, empressRoot, 18.0, 0.12, 13.0, 16.2, 4.16, 19.9, ctx.mats.interiorCeilingMat, false, true);
  // Partition walls separating Service Gallery cleanly from Clock Tower hall (+7.2) and SE corner (+25.2)
  addBoxMesh(ctx, empressRoot, 0.42, 4.05, 13.0, 7.2, 2.1, 19.9, ctx.mats.interiorPlasterMat);
  pushEmpressCol('em_gal_wall_w', 7.2, 2.05, 19.9, 0.44, 4.1, 13.0, 'concrete');
  addBoxMesh(ctx, empressRoot, 0.42, 4.05, 13.0, 25.2, 2.1, 19.9, ctx.mats.interiorPlasterMat);
  pushEmpressCol('em_gal_wall_e', 25.2, 2.05, 19.9, 0.44, 4.1, 13.0, 'concrete');
  // Wainscot timber trim along Service Gallery walls
  addBoxMesh(ctx, empressRoot, 0.08, 1.05, 12.6, 7.45, 0.65, 19.9, ctx.mats.karachiWood);
  addBoxMesh(ctx, empressRoot, 0.08, 1.05, 12.6, 24.95, 0.65, 19.9, ctx.mats.karachiWood);
  // Courtyard-side low stone gallery balustrade piers flanking open >=3.2m entry portal (lx = 12..19 clear)
  addBoxMesh(ctx, empressRoot, 4.2, 0.95, 0.42, 9.6, 0.6, 13.2, ctx.mats.limestoneGizri);
  pushEmpressCol('em_gal_curb_w', 9.6, 0.6, 13.2, 4.2, 0.95, 0.44, 'concrete');
  // Central Stone & Timber Merchant Counter + Market Sacks & Storage Shelving
  addBoxMesh(ctx, empressRoot, 4.8, 1.02, 0.96, 14.0, 0.62, 18.2, ctx.mats.interiorCounterStoneMat);
  addBoxMesh(ctx, empressRoot, 5.0, 0.1, 1.12, 14.0, 1.14, 18.2, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, empressRoot, 0.52, 0.42, 0.42, 12.4, 1.4, 18.2, ctx.mats.chromeTrimMat); // brass tea/scale urn
  pushEmpressCol('em_gal_counter', 14.0, 0.62, 18.2, 4.9, 1.18, 1.04, 'concrete');
  addEmpressCover('cov_em_gal_cnt_n', 14.0, 0.14, 17.0, 0, 1, 0.68);
  addEmpressCover('cov_em_gal_cnt_s', 14.0, 0.14, 19.4, 0, -1, 0.68);
  // West wall display racks + spice crates (behind counter)
  addBoxMesh(ctx, empressRoot, 0.72, 2.35, 5.2, 7.85, 1.32, 21.8, ctx.mats.karachiWood);
  pushEmpressCol('em_gal_shelf', 7.85, 1.25, 21.8, 0.75, 2.35, 5.2, 'wood');
  // SE pillar crate stack for tactical cover facing SE doorway
  addBoxMesh(ctx, empressRoot, 1.6, 1.08, 1.3, 22.8, 0.68, 22.2, ctx.mats.karachiWood);
  pushEmpressCol('em_gal_crates', 22.8, 0.68, 22.2, 1.6, 1.12, 1.3, 'wood');
  addEmpressCover('cov_em_gal_crate_w', 21.4, 0.14, 22.2, 1, 0, 0.65);
  // Warm interior hanging pendant lanterns
  for (const [lxLamp, lzLamp] of [
    [12.0, 22.4],
    [19.5, 18.0],
  ] as [number, number][]) {
    addBoxMesh(ctx, empressRoot, 0.05, 0.62, 0.05, lxLamp, 3.85, lzLamp, ctx.mats.wroughtIron, false, false);
    addBoxMesh(ctx, empressRoot, 0.32, 0.24, 0.32, lxLamp, 3.45, lzLamp, ctx.mats.streetLampGlowMat, false, false);
  }

  // 5. Pitched Terracotta Tile Roofs + Heritage Stepped Pediment Gables over the 4 covered wings
  addBoxMesh(ctx, empressRoot, 70.6, 0.45, 14.4, 0, 9.2, -24, ctx.mats.courtyardStone);
  addBoxMesh(ctx, empressRoot, 70.6, 0.45, 14.4, 0, 9.2, 20, ctx.mats.courtyardStone);
  addBoxMesh(ctx, empressRoot, 15.4, 0.45, 30.4, -27.5, 9.2, -2, ctx.mats.courtyardStone);
  addBoxMesh(ctx, empressRoot, 15.4, 0.45, 30.4, 27.5, 9.2, -2, ctx.mats.courtyardStone);

  addBoxMesh(ctx, empressRoot, 66, 0.35, 7.6, 0, 10.35, -20.8, ctx.mats.terracottaRoofMat, true, true, 0.3, 0, 0);
  addBoxMesh(ctx, empressRoot, 66, 0.35, 7.6, 0, 10.35, -27.2, ctx.mats.terracottaRoofMat, true, true, -0.3, 0, 0);
  addBoxMesh(ctx, empressRoot, 66, 0.35, 7.6, 0, 10.35, 23.2, ctx.mats.terracottaRoofMat, true, true, 0.3, 0, 0);
  addBoxMesh(ctx, empressRoot, 66, 0.35, 7.6, 0, 10.35, 16.8, ctx.mats.terracottaRoofMat, true, true, -0.3, 0, 0);

  for (const gx of [-18, 18]) {
    for (const gz of [b.maxZ, b.minZ]) {
      addBoxMesh(ctx, empressRoot, 7.4, 1.4, 0.8, gx, 9.9, gz, ctx.mats.limestoneGizri);
      addBoxMesh(ctx, empressRoot, 4.8, 1.1, 0.85, gx, 11.1, gz, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, 1.8, 0.9, 0.9, gx, 12.1, gz, ctx.mats.limestoneGizri);
    }
  }

  const cornerDomeGeo = createIndoSaracenicDomeGeo(1.75, 2.9);
  ctx.ownedGeos.push(cornerDomeGeo);
  for (const [cx, cz] of [
    [-34.2, -30.2],
    [34.2, -30.2],
    [-34.2, 26.2],
    [34.2, 26.2],
  ] as [number, number][]) {
    addBoxMesh(ctx, empressRoot, 3.8, 12.8, 3.8, cx, 6.4, cz, ctx.mats.limestoneGizri);
    addBoxMesh(ctx, empressRoot, 4.2, 0.45, 4.2, cx, 9.2, cz, ctx.mats.sandstoneRed);
    addBoxMesh(ctx, empressRoot, 4.3, 0.55, 4.3, cx, 12.9, cz, ctx.mats.sandstoneRed);
    const dome = new THREE.Mesh(cornerDomeGeo, ctx.mats.limestoneGizri);
    dome.position.set(cx, 13.15, cz);
    dome.castShadow = true;
    empressRoot.add(dome);
  }

  // 6. ICONIC 42.6m INDO-GOTHIC CLOCK TOWER
  const towerX = 0;
  const towerZ = 25.4;
  addBoxMesh(ctx, empressRoot, 2.35, 10.6, 6.6, towerX - 3.7, 5.3, towerZ, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, empressRoot, 2.35, 10.6, 6.6, towerX + 3.7, 5.3, towerZ, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, empressRoot, 2.55, 0.6, 6.8, towerX - 3.7, 4.7, towerZ, ctx.mats.sandstoneRed);
  addBoxMesh(ctx, empressRoot, 2.55, 0.6, 6.8, towerX + 3.7, 4.7, towerZ, ctx.mats.sandstoneRed);
  pushEmpressCol('em_tower_pier_w', towerX - 3.7, 5.25, towerZ, 2.2, 10.5, 6.4, 'concrete');
  pushEmpressCol('em_tower_pier_e', towerX + 3.7, 5.25, towerZ, 2.2, 10.5, 6.4, 'concrete');

  addBoxMesh(ctx, empressRoot, 7.6, 13.4, 6.8, towerX, 17.2, towerZ, ctx.mats.limestoneGizri);
  for (const bandY of [11.2, 15.8, 20.4, 24.0]) {
    addBoxMesh(ctx, empressRoot, 8.35, 0.55, 7.55, towerX, bandY, towerZ, ctx.mats.sandstoneRed);
  }
  for (const wy of [13.5, 18.2, 22.1]) {
    for (const wxOff of [-1.45, 1.45]) {
      addBoxMesh(ctx, empressRoot, 1.1, 3.05, 6.96, towerX + wxOff, wy, towerZ, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, 0.85, 2.85, 7.04, towerX + wxOff, wy, towerZ, ctx.mats.darkRubberMat, false, false);
      addBoxMesh(ctx, empressRoot, 0.14, 2.85, 7.12, towerX + wxOff, wy, towerZ, ctx.mats.limestoneGizri, false, false);
    }
    for (const wzOff of [-1.45, 1.45]) {
      addBoxMesh(ctx, empressRoot, 7.76, 3.05, 1.1, towerX, wy, towerZ + wzOff, ctx.mats.sandstoneRed);
      addBoxMesh(ctx, empressRoot, 7.84, 2.85, 0.85, towerX, wy, towerZ + wzOff, ctx.mats.darkRubberMat, false, false);
      addBoxMesh(ctx, empressRoot, 7.92, 2.85, 0.14, towerX, wy, towerZ + wzOff, ctx.mats.limestoneGizri, false, false);
    }
  }

  for (const [px, pz] of [
    [-3.75, -3.35],
    [3.75, -3.35],
    [-3.75, 3.35],
    [3.75, 3.35],
  ] as [number, number][]) {
    addBoxMesh(ctx, empressRoot, 0.82, 24.0, 0.82, towerX + px, 16.5, towerZ + pz, ctx.mats.sandstoneRed);
    addBoxMesh(ctx, empressRoot, 1.15, 9.8, 1.15, towerX + px * 0.96, 28.8, towerZ + pz * 0.96, ctx.mats.limestoneGizri);
    const pinGeo = new THREE.ConeGeometry(0.68, 2.4, 6);
    ctx.ownedGeos.push(pinGeo);
    const pin = new THREE.Mesh(pinGeo, ctx.mats.sandstoneRed);
    pin.position.set(towerX + px * 0.96, 34.9, towerZ + pz * 0.96);
    pin.castShadow = true;
    empressRoot.add(pin);
  }

  addBoxMesh(ctx, empressRoot, 6.8, 9.8, 6.4, towerX, 28.9, towerZ, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, empressRoot, 7.8, 0.65, 7.4, towerX, 33.8, towerZ, ctx.mats.sandstoneRed);

  const dialR = 1.62;
  const dialPlaneGeo = new THREE.CircleGeometry(dialR, 24);
  ctx.ownedGeos.push(dialPlaneGeo);
  const dialPlacements: [number, number, number, number][] = [
    [towerX, 29.4, towerZ + 3.28, 0],
    [towerX, 29.4, towerZ - 3.28, Math.PI],
    [towerX + 3.48, 29.4, towerZ, Math.PI * 0.5],
    [towerX - 3.48, 29.4, towerZ, -Math.PI * 0.5],
  ];
  for (const [dx, dy, dz, ry] of dialPlacements) {
    const pg = new THREE.Group();
    pg.position.set(dx, dy, dz);
    pg.rotation.y = ry;
    empressRoot.add(pg);
    addBoxMesh(ctx, pg, 4.1, 4.1, 0.14, 0, 0, -0.06, ctx.mats.sandstoneRed);
    addBoxMesh(ctx, pg, 2.8, 0.28, 0.28, -0.95, 2.25, 0.05, ctx.mats.limestoneGizri, true, true, 0, 0, 0.62);
    addBoxMesh(ctx, pg, 2.8, 0.28, 0.28, 0.95, 2.25, 0.05, ctx.mats.limestoneGizri, true, true, 0, 0, -0.62);

    const bezel = new THREE.Mesh(
      new THREE.TorusGeometry(dialR + 0.08, 0.14, 8, 24),
      ctx.mats.wroughtIron,
    );
    ctx.ownedGeos.push(bezel.geometry);
    bezel.position.set(0, 0, 0.04);
    pg.add(bezel);

    const dial = new THREE.Mesh(dialPlaneGeo, ctx.mats.clockFaceMat);
    dial.position.set(0, 0, 0.04);
    pg.add(dial);
  }

  const cupDrumGeo = new THREE.CylinderGeometry(2.65, 3.05, 4.2, 8);
  const cupDomeGeo = createIndoSaracenicDomeGeo(3.1, 4.6);
  const spireGeo = new THREE.CylinderGeometry(0.05, 0.14, 2.1, 6);
  ctx.ownedGeos.push(cupDrumGeo, cupDomeGeo, spireGeo);

  const cupDrum = new THREE.Mesh(cupDrumGeo, ctx.mats.limestoneGizri);
  cupDrum.position.set(towerX, 36.1, towerZ);
  cupDrum.castShadow = true;
  empressRoot.add(cupDrum);
  addBoxMesh(ctx, empressRoot, 5.6, 0.42, 5.6, towerX, 38.25, towerZ, ctx.mats.sandstoneRed);

  const cupDome = new THREE.Mesh(cupDomeGeo, ctx.mats.terracottaRoofMat);
  cupDome.position.set(towerX, 38.45, towerZ);
  cupDome.castShadow = true;
  empressRoot.add(cupDome);

  const spire = new THREE.Mesh(spireGeo, ctx.mats.chromeTrimMat);
  spire.position.set(towerX, 43.2, towerZ);
  empressRoot.add(spire);

  // 7. Playable Stone Staircases ascending courtyard -> Upper Gallery Overlook (y = 0.08 -> 4.6m)
  const buildStoneStaircase = (stairId: string, baseX: number, dirSign: number) => {
    const numSteps = 14;
    const stairStartZ = 1.0;
    const stairRunZ = -10.5;
    for (let s = 0; s < numSteps; s++) {
      const t0 = s / numSteps;
      const t1 = (s + 1) / numSteps;
      const stepY = 0.08 + t1 * (gFloorY - 0.08);
      const stepZ = stairStartZ + (t0 + t1) * 0.5 * stairRunZ;
      const stepD = Math.abs(stairRunZ) / numSteps + 0.14;
      addBoxMesh(ctx, empressRoot, 3.0, stepY, stepD, baseX, stepY * 0.5, stepZ, ctx.mats.limestoneGizri);
      pushEmpressCol(`${stairId}_step_${s}`, baseX, stepY * 0.5, stepZ, 3.0, stepY, stepD, 'concrete');
    }
    addBoxMesh(ctx, empressRoot, 4.6, 0.42, 3.2, baseX - dirSign * 0.9, gFloorY - 0.21, -11.2, ctx.mats.limestoneGizri);
    pushEmpressCol(`${stairId}_landing`, baseX - dirSign * 0.9, gFloorY - 0.21, -11.2, 4.6, 0.42, 3.2, 'concrete');
  };
  buildStoneStaircase('em_stair_w', -18.2, -1);
  buildStoneStaircase('em_stair_e', 18.2, 1);

  // 8. Courtyard Octagonal Stone Fountain, Bazaar Stalls & Interactive Wrought-Iron Gate
  const basinGeo = new THREE.CylinderGeometry(3.4, 3.7, 0.78, 8);
  const pedestalGeo = new THREE.CylinderGeometry(0.75, 1.05, 1.85, 8);
  ctx.ownedGeos.push(basinGeo, pedestalGeo);
  const basin = new THREE.Mesh(basinGeo, ctx.mats.limestoneGizri);
  basin.position.set(0, 0.42, -2);
  basin.castShadow = true;
  basin.receiveShadow = true;
  empressRoot.add(basin);
  const ped = new THREE.Mesh(pedestalGeo, ctx.mats.sandstoneRed);
  ped.position.set(0, 1.25, -2);
  ped.castShadow = true;
  empressRoot.add(ped);
  pushEmpressCol('em_fountain', 0, 0.55, -2, 6.8, 1.1, 6.8, 'concrete');
  addEmpressCover('cov_em_fnt_n', 0, 0.08, -6.2, 0, 1, 0.65);
  addEmpressCover('cov_em_fnt_s', 0, 0.08, 2.2, 0, -1, 0.65);
  addEmpressCover('cov_em_fnt_w', -4.2, 0.08, -2, 1, 0, 0.65);
  addEmpressCover('cov_em_fnt_e', 4.2, 0.08, -2, -1, 0, 0.65);

  const stallSpots: [number, number, THREE.Material][] = [
    [-12, 4.5, ctx.mats.awningCrimson],
    [12, 4.5, ctx.mats.awningGreen],
    [-12, -9.5, ctx.mats.awningBlue],
    [12, -9.5, ctx.mats.awningCrimson],
  ];
  stallSpots.forEach(([sx, sz, awnMat], idx) => {
    addBoxMesh(ctx, empressRoot, 3.6, 0.95, 1.45, sx, 0.52, sz, ctx.mats.karachiWood);
    addBoxMesh(ctx, empressRoot, 0.1, 2.4, 0.1, sx - 1.65, 1.2, sz - 0.6, ctx.mats.wroughtIron);
    addBoxMesh(ctx, empressRoot, 0.1, 2.4, 0.1, sx + 1.65, 1.2, sz - 0.6, ctx.mats.wroughtIron);
    addBoxMesh(ctx, empressRoot, 3.9, 0.08, 1.9, sx, 2.38, sz, awnMat, true, true, 0.14, 0, 0);
    pushEmpressCol(`em_stall_${idx}`, sx, 0.6, sz, 3.6, 1.2, 1.45, 'wood');
    addEmpressCover(`cov_em_st_${idx}_n`, sx, 0.08, sz - 1.25, 0, 1, 0.6);
    addEmpressCover(`cov_em_st_${idx}_s`, sx, 0.08, sz + 1.25, 0, -1, 0.6);
  });

  // Upper gallery cover planters
  addBoxMesh(ctx, empressRoot, 2.6, 0.9, 1.2, -9, gFloorY + 0.45, -24, ctx.mats.karachiWood);
  pushEmpressCol('em_up_cover_1', -9, gFloorY + 0.45, -24, 2.6, 0.9, 1.2, 'wood');
  addBoxMesh(ctx, empressRoot, 2.6, 0.9, 1.2, 10, gFloorY + 0.45, 20, ctx.mats.karachiWood);
  pushEmpressCol('em_up_cover_2', 10, gFloorY + 0.45, 20, 2.6, 0.9, 1.2, 'wood');
  addEmpressCover('cov_em_g2_n', -9, gFloorY, -22.6, 0, -1, 0.65);
  addEmpressCover('cov_em_g2_s', 10, gFloorY, 18.6, 0, 1, 0.65);

  // Interactive East Courtyard Wrought-Iron Service Gate (aligned to rotated Empress quadrangle!)
  const gateHingeWorld = empressLocalToWorld(19.6, -7.2);
  const gatePivot = new THREE.Group();
  gatePivot.position.set(gateHingeWorld.x, 0.08, gateHingeWorld.z);
  gatePivot.rotation.y = empYaw;
  ctx.dynamicGroup.add(gatePivot);
  addBoxMesh(ctx, gatePivot, 0.14, 2.85, 3.4, 0, 1.42, 1.7, ctx.mats.wroughtIron);
  for (let pz = 0.4; pz <= 3.0; pz += 0.55) {
    addBoxMesh(ctx, gatePivot, 0.06, 2.7, 0.06, 0, 1.4, pz, ctx.mats.sandstoneRed);
  }
  const gateColId = 'karachi_market_gate_east';
  const gateBounds = computeRotatedObbBounds(
    gateHingeWorld.x,
    0.08,
    2.93,
    gateHingeWorld.z,
    0,
    1.7,
    0.12,
    1.7,
    empYaw,
  );
  ctx.colliders.push({
    id: gateColId,
    minX: gateBounds.minX,
    minY: gateBounds.minY,
    minZ: gateBounds.minZ,
    maxX: gateBounds.maxX,
    maxY: gateBounds.maxY,
    maxZ: gateBounds.maxZ,
    obb: gateBounds.obb,
    material: 'metal',
    blocksMovement: true,
    blocksBullets: true,
    doorId: gateColId,
  });
  ctx.doors.push({
    id: gateColId,
    colliderId: gateColId,
    pivot: gatePivot,
    closedAngle: empYaw,
    openAngle: empYaw + Math.PI * 0.48,
    currentAngle: empYaw,
    hingeYaw: empYaw,
    isOpen: false,
    hingeX: gateHingeWorld.x,
    hingeZ: gateHingeWorld.z,
    width: 3.4,
    height: 2.85,
    thickness: 0.24,
  });
}

/**
 * Builds Enterable Interior #1: Quetta Al-Madina Chai Hotel Cafe (way/1479173923)
 * - Cleared cleanly behind Talpur Rd west curb with 0 overlap against neighboring buildings
 * - Hollow tiled interior floor, plaster walls & ceiling, 2.9m open Talpur front doorway + 2.8m rear alley door
 * - Two 4.2m wide transparent glazed Talpur street windows ([0.95..2.35] open to gunfire & sightlines!)
 * - Chai stone counter, brass samovar urn, two indoor Formica dining tables & cover nodes
 */
function buildQuettaChaiHotelBuilding(
  ctx: ArchitectureBuildContext,
  fp: SaddarBuildingFootprint,
): void {
  const pos = talpurToWorld(33.5, -10.8);
  const cx = pos.x;
  const cz = pos.z;
  const yaw = TALPUR_FRONT_YAW;
  const w = 16.8;
  const d = 9.8;
  const groundH = 3.9;
  const floorH = 3.35;
  const totalH = groundH + Math.max(1, fp.levels - 1) * floorH;
  const wallMat = ctx.mats.plasterMats[fp.plasterTone];

  const group = new THREE.Group();
  group.position.set(cx, 0, cz);
  group.rotation.y = yaw;
  ctx.staticGroup.add(group);

  // 1. Walkable Interior Tile Slab + Ceiling + Solid Upper Storeys (y = 3.9 .. totalH)
  addBoxMesh(ctx, group, w - 0.12, 0.08, d - 0.12, 0, 0.04, 0, ctx.mats.chaiTileMat, false, true);
  addBoxMesh(ctx, group, w - 0.2, 0.14, d - 0.2, 0, groundH - 0.07, 0, ctx.mats.interiorCeilingMat, false, true);

  const upperH = totalH - groundH;
  addBoxMesh(ctx, group, w - 0.3, upperH, d - 0.3, 0, groundH + upperH * 0.5, 0, wallMat);
  pushLocalObbCollider(
    ctx,
    `bldg_${fp.id}_upper`,
    cx,
    cz,
    yaw,
    0,
    groundH + upperH * 0.5,
    0,
    w,
    upperH,
    d,
    'concrete',
  );

  // 2. Hollow Ground-Floor Perimeter Walls (0.38m thick)
  // Left (North, lx = -8.21) & Right (South, lx = +8.21) end walls
  addBoxMesh(ctx, group, 0.38, groundH, d, -w * 0.5 + 0.19, groundH * 0.5, 0, ctx.mats.interiorPlasterMat);
  pushLocalObbCollider(ctx, 'chai_wall_n', cx, cz, yaw, -w * 0.5 + 0.19, groundH * 0.5, 0, 0.42, groundH, d, 'concrete');
  addBoxMesh(ctx, group, 0.38, groundH, d, w * 0.5 - 0.19, groundH * 0.5, 0, ctx.mats.interiorPlasterMat);
  pushLocalObbCollider(ctx, 'chai_wall_s', cx, cz, yaw, w * 0.5 - 0.19, groundH * 0.5, 0, 0.42, groundH, d, 'concrete');

  // West rear alley wall (lz = -d/2 + 0.19) with a 2.8m open doorway centered at lx = 0
  const rearZ = -d * 0.5 + 0.19;
  const sideLenW = (w - 2.8) * 0.5;
  addBoxMesh(ctx, group, sideLenW, groundH, 0.38, -1.4 - sideLenW * 0.5, groundH * 0.5, rearZ, ctx.mats.interiorPlasterMat);
  pushLocalObbCollider(ctx, 'chai_wall_w_l', cx, cz, yaw, -1.4 - sideLenW * 0.5, groundH * 0.5, rearZ, sideLenW, groundH, 0.42, 'concrete');
  addBoxMesh(ctx, group, sideLenW, groundH, 0.38, 1.4 + sideLenW * 0.5, groundH * 0.5, rearZ, ctx.mats.interiorPlasterMat);
  pushLocalObbCollider(ctx, 'chai_wall_w_r', cx, cz, yaw, 1.4 + sideLenW * 0.5, groundH * 0.5, rearZ, sideLenW, groundH, 0.42, 'concrete');
  addBoxMesh(ctx, group, 2.8, 1.0, 0.38, 0, groundH - 0.5, rearZ, ctx.mats.interiorPlasterMat);
  pushLocalObbCollider(ctx, 'chai_wall_w_hdr', cx, cz, yaw, 0, groundH - 0.5, rearZ, 2.8, 1.0, 0.42, 'concrete');

  // East Talpur-Road Frontage (lz = +d/2 - 0.22):
  // - Central 2.9m open cafe entrance [-1.45 .. +1.45]
  // - Structural masonry piers [-2.75 .. -1.45] & [+1.45 .. +2.75]
  // - North [-7.9 .. -2.75] & South [+2.75 .. +7.9] WIDE PENETRABLE GLAZED STREET WINDOWS!
  const frontZ = d * 0.5 - 0.22;
  addBoxMesh(ctx, group, 1.3, groundH, 0.44, -2.1, groundH * 0.5, frontZ, wallMat);
  pushLocalObbCollider(ctx, 'chai_front_pier_n', cx, cz, yaw, -2.1, groundH * 0.5, frontZ, 1.3, groundH, 0.48, 'concrete');
  addBoxMesh(ctx, group, 1.3, groundH, 0.44, 2.1, groundH * 0.5, frontZ, wallMat);
  pushLocalObbCollider(ctx, 'chai_front_pier_s', cx, cz, yaw, 2.1, groundH * 0.5, frontZ, 1.3, groundH, 0.48, 'concrete');
  // Entrance lintel above 2.9m open doorway (y = 2.95 .. 3.9m)
  addBoxMesh(ctx, group, 2.9, 0.95, 0.44, 0, 3.425, frontZ, wallMat);
  pushLocalObbCollider(ctx, 'chai_door_lintel', cx, cz, yaw, 0, 3.425, frontZ, 2.9, 0.95, 0.48, 'concrete');

  for (const winSign of [-1, 1] as const) {
    const wx = winSign * 5.325;
    const winW = 5.15;
    // Masonry sill [0..0.95] + sill trim + header lintel [2.35..3.90]
    addBoxMesh(ctx, group, winW, 0.95, 0.44, wx, 0.475, frontZ, wallMat);
    addBoxMesh(ctx, group, winW, 0.1, 0.54, wx, 0.95, frontZ, ctx.mats.courtyardStone);
    addBoxMesh(ctx, group, winW, 1.55, 0.44, wx, 3.125, frontZ, wallMat);
    // Wooden mullions + translucent glass pane (ZERO solid collider across y = 0.95 .. 2.35 -> bullets shoot clean!)
    addBoxMesh(ctx, group, 0.1, 1.4, 0.18, wx, 1.65, frontZ, ctx.mats.karachiWood);
    addBoxMesh(ctx, group, winW - 0.25, 1.38, 0.05, wx, 1.65, frontZ, ctx.mats.glassTranslucentMat, false, false);
    const tag = winSign < 0 ? 'n' : 's';
    pushLocalObbCollider(ctx, `chai_win_sill_${tag}`, cx, cz, yaw, wx, 0.475, frontZ, winW, 0.95, 0.48, 'concrete');
    pushLocalObbCollider(ctx, `chai_win_hdr_${tag}`, cx, cz, yaw, wx, 3.125, frontZ, winW, 1.55, 0.48, 'concrete');
  }

  // 3. Quetta Al-Madina Chai Hotel Fascia Signboards & Tarpaulin Awning facing Talpur Rd
  const chaiSign = ctx.mats.signMatsByCategory.chai;
  addBoxMesh(ctx, group, 7.6, 0.96, 0.14, 0, 3.72, d * 0.5 + 0.14, chaiSign, false, false);
  addBoxMesh(ctx, group, 3.8, 0.84, 0.14, -5.2, 3.7, d * 0.5 + 0.14, ctx.mats.signMatsByCategory.bakery, false, false);
  // Shallow projecting chappar awning along Talpur sidewalk
  addBoxMesh(ctx, group, 14.8, 0.07, 1.05, 0, 2.86, d * 0.5 + 0.5, ctx.mats.awningGreen, true, true, 0.24, 0, 0);
  addBoxMesh(ctx, group, 14.8, 0.16, 0.04, 0, 2.66, d * 0.5 + 1.0, ctx.mats.awningGreen, false, true);

  // 4. Interior Counter, Samovar Kettles, Hanging Lights & Dining Furniture
  // Counter along North interior section (lx = -4.2, lz = -1.6)
  addBoxMesh(ctx, group, 5.2, 1.02, 1.05, -4.2, 0.55, -1.6, ctx.mats.interiorCounterStoneMat);
  addBoxMesh(ctx, group, 5.35, 0.1, 1.2, -4.2, 1.1, -1.6, ctx.mats.limestoneGizri);
  addBoxMesh(ctx, group, 0.54, 0.48, 0.54, -2.5, 1.38, -1.6, ctx.mats.chromeTrimMat); // brass samovar
  addBoxMesh(ctx, group, 0.36, 0.32, 0.36, -3.4, 1.3, -1.6, ctx.mats.chromeTrimMat); // tea kettle
  addBoxMesh(ctx, group, 4.6, 0.85, 0.12, -4.2, 2.55, -d * 0.5 + 0.45, chaiSign, false, false); // interior menu board
  pushLocalObbCollider(ctx, 'chai_counter', cx, cz, yaw, -4.2, 0.6, -1.6, 5.25, 1.15, 1.1, 'concrete');
  addLocalCover(ctx, 'cov_chai_cnt_front', cx, cz, yaw, -4.2, 0.08, -0.35, 0, -1, 0.65);

  // Two indoor dining tables + wooden benches (in South dining bay)
  for (const [tx, tz, idx] of [
    [3.8, 1.4, 0],
    [3.8, -1.7, 1],
  ] as [number, number, number][]) {
    addBoxMesh(ctx, group, 1.9, 0.08, 0.88, tx, 0.76, tz, ctx.mats.karachiWood);
    addBoxMesh(ctx, group, 0.12, 0.74, 0.8, tx - 0.82, 0.38, tz, ctx.mats.wroughtIron);
    addBoxMesh(ctx, group, 0.12, 0.74, 0.8, tx + 0.82, 0.38, tz, ctx.mats.wroughtIron);
    addBoxMesh(ctx, group, 1.75, 0.08, 0.34, tx, 0.44, tz + 0.72, ctx.mats.karachiWood);
    addBoxMesh(ctx, group, 1.75, 0.08, 0.34, tx, 0.44, tz - 0.72, ctx.mats.karachiWood);
    pushLocalObbCollider(ctx, `chai_table_${idx}`, cx, cz, yaw, tx, 0.44, tz, 1.92, 0.82, 1.2, 'wood');
    addLocalCover(ctx, `cov_chai_tbl_${idx}`, cx, cz, yaw, tx - 1.35, 0.08, tz, 1, 0, 0.55);
  }

  // Interior ceiling fan & warm hanging pendant lamps
  for (const [px, pz] of [
    [-4.2, 0.2],
    [3.8, 0.0],
  ] as [number, number][]) {
    addBoxMesh(ctx, group, 0.05, 0.56, 0.05, px, groundH - 0.38, pz, ctx.mats.wroughtIron, false, false);
    addBoxMesh(ctx, group, 0.32, 0.2, 0.32, px, groundH - 0.72, pz, ctx.mats.streetLampGlowMat, false, false);
  }
  // Ceiling fan in center lounge
  addBoxMesh(ctx, group, 0.06, 0.48, 0.06, 0, groundH - 0.36, 0, ctx.mats.wroughtIron, false, false);
  addBoxMesh(ctx, group, 1.35, 0.03, 0.14, 0, groundH - 0.58, 0, ctx.mats.karachiSidewalk, false, false);
  addBoxMesh(ctx, group, 0.14, 0.03, 1.35, 0, groundH - 0.58, 0, ctx.mats.karachiSidewalk, false, false);

  // 5. Upper Storeys Bespoke Recessed Facade, Balconies, Chajjas & Rooftop Parapet / Water Tanks
  for (let fl = 1; fl < fp.levels; fl++) {
    const fy = groundH + (fl - 1) * floorH;
    addBoxMesh(ctx, group, w + 0.24, 0.22, d + 0.24, 0, fy, 0, ctx.mats.karachiSidewalk, false, true);
    for (let bx = -5.4; bx <= 5.4; bx += 3.6) {
      for (const zSign of [-1, 1] as const) {
        const zf = zSign * (d * 0.5);
        addBoxMesh(ctx, group, 1.65, 1.62, 0.2, bx, fy + 1.65, zf - zSign * 0.08, ctx.mats.windowFacadeMat, false, false);
        addBoxMesh(ctx, group, 0.24, 2.2, 0.32, bx - 0.94, fy + 1.65, zf, wallMat, false, true);
        addBoxMesh(ctx, group, 0.24, 2.2, 0.32, bx + 0.94, fy + 1.65, zf, wallMat, false, true);
        addBoxMesh(ctx, group, 1.95, 0.16, 0.36, bx, fy + 0.8, zf + zSign * 0.08, ctx.mats.limestoneGizri, false, true);
        addBoxMesh(ctx, group, 2.08, 0.14, 0.62, bx, fy + 2.58, zf + zSign * 0.22, ctx.mats.karachiSidewalk, false, true, zSign * 0.1, 0, 0);
      }
      if (fl === 1 || bx !== 0) {
        const balW = 2.9;
        addBoxMesh(ctx, group, balW, 0.2, 1.0, bx, fy + 0.08, d * 0.5 + 0.48, ctx.mats.karachiSidewalk, false, true);
        addBoxMesh(ctx, group, balW, 0.32, 0.14, bx, fy + 0.34, d * 0.5 + 0.9, wallMat, false, true);
        addBoxMesh(ctx, group, balW + 0.06, 0.07, 0.1, bx, fy + 1.02, d * 0.5 + 0.9, ctx.mats.wroughtIron, false, false);
        for (let rx = -1.1; rx <= 1.1; rx += 0.44) {
          addBoxMesh(ctx, group, 0.04, 0.56, 0.04, bx + rx, fy + 0.74, d * 0.5 + 0.9, ctx.mats.wroughtIron, false, false);
        }
      }
    }
  }

  addRoofParapetAndTanks(ctx, group, w, d, totalH, wallMat, true);
}

function addRoofParapetAndTanks(
  ctx: ArchitectureBuildContext,
  group: THREE.Group,
  w: number,
  d: number,
  totalH: number,
  wallMat: THREE.Material,
  hasRooftopRoom?: boolean,
): void {
  const paraH = 1.05;
  addBoxMesh(ctx, group, w, paraH, 0.34, 0, totalH + paraH * 0.5, d * 0.5 - 0.17, wallMat);
  addBoxMesh(ctx, group, w, paraH, 0.34, 0, totalH + paraH * 0.5, -d * 0.5 + 0.17, wallMat);
  addBoxMesh(ctx, group, 0.34, paraH, d, w * 0.5 - 0.17, totalH + paraH * 0.5, 0, wallMat);
  addBoxMesh(ctx, group, 0.34, paraH, d, -w * 0.5 + 0.17, totalH + paraH * 0.5, 0, wallMat);
  addBoxMesh(ctx, group, w + 0.24, 0.14, 0.44, 0, totalH + paraH + 0.05, d * 0.5 - 0.17, ctx.mats.karachiSidewalk, false, true);
  addBoxMesh(ctx, group, w + 0.24, 0.14, 0.44, 0, totalH + paraH + 0.05, -d * 0.5 + 0.17, ctx.mats.karachiSidewalk, false, true);

  if (hasRooftopRoom) {
    addBoxMesh(ctx, group, Math.min(4.2, w * 0.34), 2.5, Math.min(3.8, d * 0.42), -w * 0.18, totalH + 1.25, -d * 0.15, wallMat);
    addBoxMesh(ctx, group, Math.min(4.4, w * 0.36), 0.22, Math.min(4.0, d * 0.44), -w * 0.18, totalH + 2.55, -d * 0.15, ctx.mats.karachiSidewalk, false, true);
  }

  const tankGeo = new THREE.CylinderGeometry(0.75, 0.78, 1.55, 12);
  ctx.ownedGeos.push(tankGeo);
  for (let t = 0; t < 2; t++) {
    const tx = (t === 0 ? 1 : -1) * w * 0.22;
    const tz = (t === 0 ? -1 : 1) * d * 0.18;
    addBoxMesh(ctx, group, 1.35, 0.72, 1.35, tx, totalH + 0.36, tz, ctx.mats.wroughtIron, false, true);
    const tank = new THREE.Mesh(tankGeo, t === 0 ? ctx.mats.waterTankBlue : ctx.mats.waterTankBlack);
    tank.position.set(tx, totalH + 1.48, tz);
    tank.castShadow = true;
    group.add(tank);
    addBoxMesh(ctx, group, 0.08, 1.6, 0.08, tx + 0.78, totalH + 0.85, tz, ctx.mats.acBodyMat, false, false);
  }
}

/**
 * Generates authentic Saddar commercial & residential buildings driven by OSM footprints,
 * with local overlap-resolution on Talpur West (`909201396` heritage block),
 * enterable Quetta Chai Hotel (`1479173923`), modernist brise-soleil Gadhially Building (`724176557`),
 * carved timber-balcony heritage masonry, and truly recessed window alcoves.
 */
export function buildSaddarBlockArchitecture(
  ctx: ArchitectureBuildContext,
  fp: SaddarBuildingFootprint,
  seedOffset: number,
): void {
  if (fp.isLandmarkQuad) return;
  if (fp.osmWayId === '1479173923') {
    buildQuettaChaiHotelBuilding(ctx, fp);
    return;
  }

  // Local clean placement adjustment for 909201396 (raw OSM polygon overlaps Talpur Rd & 1479173923):
  // Seat it along Talpur Chowk SW corner (along=16.5, east=-9.8) cleanly clear of both Talpur Rd and Shahrah-e-Liaquat!
  let cx = fp.cx;
  let cz = fp.cz;
  let width = fp.width;
  let depth = fp.depth;
  let yawRad = fp.yawRad;
  if (fp.osmWayId === '909201396') {
    const corner = talpurToWorld(16.5, -9.8);
    cx = corner.x;
    cz = corner.z;
    width = 16.4;
    depth = 8.2;
    yawRad = TALPUR_FRONT_YAW;
  }

  const isHorizon = fp.role === 'horizon_massing';
  const floorH = 3.35;
  const groundH = fp.hasGroundShops ? 3.9 : 3.45;
  const totalH = groundH + Math.max(1, fp.levels - 1) * floorH;
  const wallMat = ctx.mats.plasterMats[fp.plasterTone];

  const group = new THREE.Group();
  group.position.set(cx, 0, cz);
  group.rotation.y = yawRad;
  ctx.staticGroup.add(group);

  if (isHorizon) {
    addBoxMesh(ctx, group, width, totalH, depth, 0, totalH * 0.5, 0, wallMat, false, true);
    addBoxMesh(ctx, group, width + 0.5, 0.65, depth + 0.5, 0, totalH + 0.3, 0, ctx.mats.limestoneGizri, false, false);
    for (let fl = 1; fl < fp.levels; fl++) {
      const fy = groundH + (fl - 1) * floorH;
      addBoxMesh(ctx, group, width + 0.65, 0.22, depth + 0.65, 0, fy, 0, ctx.mats.karachiSidewalk, false, false);
    }
    addBoxMesh(ctx, group, 3.0, 2.1, 3.0, -width * 0.22, totalH + 1.3, 0, ctx.mats.waterTankBlue, false, false);
    return;
  }

  // Playable Saddar Block
  pushObbCollider(ctx, `bldg_${fp.id}`, cx, totalH * 0.5, cz, width, totalH, depth, yawRad, 'concrete');

  const coreW = Math.max(3.6, width - 0.58);
  const coreD = Math.max(3.6, depth - 0.58);
  addBoxMesh(ctx, group, coreW, totalH, coreD, 0, totalH * 0.5, 0, wallMat);
  addBoxMesh(ctx, group, width + 0.22, 0.22, depth + 0.22, 0, 0.11, 0, ctx.mats.karachiSidewalk, false, true);

  const isHeritage = fp.heroRole === 'hero_heritage_west';
  const isModernist = fp.heroRole === 'hero_gadhially_east';

  for (const cxSign of [-1, 1]) {
    addBoxMesh(
      ctx,
      group,
      0.13,
      totalH - 0.2,
      0.13,
      cxSign * (width * 0.5 - 0.18),
      totalH * 0.5,
      depth * 0.5 - 0.18,
      ctx.mats.wroughtIron,
      false,
      true,
    );
  }

  const buildFacadeFace = (
    faceWidth: number,
    faceOffset: number,
    rotY: number,
    isFrontPrimary: boolean,
  ) => {
    const faceGroup = new THREE.Group();
    faceGroup.rotation.y = rotY;
    group.add(faceGroup);

    const zFront = faceOffset;
    const numBays = Math.max(2, Math.floor(faceWidth / 4.6));
    const bayW = (faceWidth - 0.8) / numBays;
    const startX = -((numBays - 1) * bayW) * 0.5;

    // 1. Ground Floor Commercial Shop Bays
    if (fp.hasGroundShops) {
      addBoxMesh(ctx, faceGroup, faceWidth + 0.2, 0.42, 0.56, 0, groundH - 0.2, zFront + 0.06, ctx.mats.karachiSidewalk, false, true);

      for (let b = 0; b < numBays; b++) {
        const bx = startX + b * bayW;
        const shopHash = (seedOffset + b * 17 + (isFrontPrimary ? 3 : 9)) % 5;
        const catIdx = (seedOffset + b) % fp.shopCategories.length;
        const shopCat: ShopCategory = fp.shopCategories[catIdx];

        const pilasterMat = isHeritage ? ctx.mats.sandstoneRed : wallMat;
        addBoxMesh(ctx, faceGroup, 0.46, groundH, 0.56, bx - bayW * 0.46, groundH * 0.5, zFront + 0.04, pilasterMat);
        addBoxMesh(ctx, faceGroup, 0.5, 0.72, 0.6, bx - bayW * 0.46, 0.36, zFront + 0.05, ctx.mats.courtyardStone, false, true);
        if (b === numBays - 1) {
          addBoxMesh(ctx, faceGroup, 0.46, groundH, 0.56, bx + bayW * 0.46, groundH * 0.5, zFront + 0.04, pilasterMat);
          addBoxMesh(ctx, faceGroup, 0.5, 0.72, 0.6, bx + bayW * 0.46, 0.36, zFront + 0.05, ctx.mats.courtyardStone, false, true);
        }

        if (shopHash === 0 || shopHash === 3) {
          const sMat = shopHash === 3 ? ctx.mats.shutterRust : ctx.mats.shutterCorrugated;
          addBoxMesh(ctx, faceGroup, bayW - 0.55, 2.9, 0.16, bx, 1.52, zFront - 0.12, sMat, false, true);
          addBoxMesh(ctx, faceGroup, bayW - 0.45, 0.32, 0.28, bx, 3.12, zFront + 0.04, sMat, false, true);
        } else if (shopHash === 1) {
          addBoxMesh(ctx, faceGroup, bayW - 0.55, 1.38, 0.16, bx, 2.38, zFront - 0.1, ctx.mats.shutterCorrugated, false, true);
          addBoxMesh(ctx, faceGroup, bayW - 0.6, 1.75, 0.14, bx, 0.95, zFront - 0.26, ctx.mats.shopInteriorGlowMat, false, false);
          addBoxMesh(ctx, faceGroup, bayW - 0.8, 0.85, 0.42, bx, 0.52, zFront - 0.1, ctx.mats.karachiWood, false, true);
        } else {
          addBoxMesh(ctx, faceGroup, bayW - 0.6, 2.85, 0.14, bx, 1.48, zFront - 0.28, ctx.mats.shopInteriorGlowMat, false, false);
          addBoxMesh(ctx, faceGroup, bayW - 0.72, 0.92, 0.46, bx, 0.48, zFront - 0.08, ctx.mats.karachiWood, false, true);
          addBoxMesh(ctx, faceGroup, (bayW - 1.3) * 0.48, 0.34, 0.28, bx - 0.48, 1.12, zFront - 0.1, ctx.mats.terracottaRoofMat, false, false);
          addBoxMesh(ctx, faceGroup, 0.72, 1.82, 0.44, bx + (bayW - 1.4) * 0.36, 1.0, zFront - 0.14, ctx.mats.wroughtIron, false, false);
          addBoxMesh(ctx, faceGroup, 0.56, 1.38, 0.06, bx + (bayW - 1.4) * 0.36, 1.12, zFront + 0.05, ctx.mats.windowFacadeMat, false, false);
        }

        if (isFrontPrimary || b % 2 === 0) {
          const signW = Math.min(3.85, bayW - 0.48);
          const signMat = ctx.mats.signMatsByCategory[shopCat];
          addBoxMesh(ctx, faceGroup, signW, 0.88, 0.14, bx, groundH - 0.1, zFront + 0.3, signMat, false, false);
          if (isFrontPrimary && b % 2 === 1) {
            addBoxMesh(ctx, faceGroup, 0.07, 0.07, 0.84, bx - bayW * 0.46, 4.18, zFront + 0.42, ctx.mats.wroughtIron, false, false);
            addBoxMesh(ctx, faceGroup, 0.12, 0.98, 0.64, bx - bayW * 0.46, 4.02, zFront + 0.68, signMat, false, false);
          }
        }

        if (isFrontPrimary && shopHash !== 3) {
          const awnMat =
            b % 3 === 0 ? ctx.mats.awningGreen : b % 3 === 1 ? ctx.mats.awningCrimson : ctx.mats.awningBlue;
          addBoxMesh(ctx, faceGroup, bayW - 0.28, 0.07, 1.08, bx, 2.94, zFront + 0.56, awnMat, true, true, 0.28, 0, 0);
          addBoxMesh(ctx, faceGroup, bayW - 0.28, 0.16, 0.04, bx, 2.74, zFront + 1.08, awnMat, false, true);
        }
      }
    }

    // 2. Upper Storeys: Truly Recessed Window Reveals + Heritage Timber Balconies / Gadhially Brise-Soleil Fins
    for (let fl = 1; fl < fp.levels; fl++) {
      const floorBaseY = groundH + (fl - 1) * floorH;
      addBoxMesh(ctx, faceGroup, faceWidth + 0.22, 0.22, 0.44, 0, floorBaseY, zFront + 0.04, ctx.mats.karachiSidewalk, false, true);

      for (let b = 0; b < numBays; b++) {
        const bx = startX + b * bayW;
        // Deep masonry side reveals flanking window so glazing looks physically carved into the facade
        const winW = Math.min(1.72, bayW * 0.54);
        addBoxMesh(ctx, faceGroup, 0.34, 2.1, 0.34, bx - winW * 0.5 - 0.17, floorBaseY + 1.68, zFront - 0.06, isHeritage ? ctx.mats.limestoneGizri : wallMat, false, true);
        addBoxMesh(ctx, faceGroup, 0.34, 2.1, 0.34, bx + winW * 0.5 + 0.17, floorBaseY + 1.68, zFront - 0.06, isHeritage ? ctx.mats.limestoneGizri : wallMat, false, true);
        addBoxMesh(ctx, faceGroup, winW, 1.66, 0.12, bx, floorBaseY + 1.68, zFront - 0.16, ctx.mats.windowFacadeMat, false, false);
        addBoxMesh(ctx, faceGroup, winW + 0.24, 0.16, 0.34, bx, floorBaseY + 0.82, zFront + 0.02, ctx.mats.limestoneGizri, false, true);
        addBoxMesh(ctx, faceGroup, winW + 0.34, 0.14, 0.54, bx, floorBaseY + 2.58, zFront + 0.16, isHeritage ? ctx.mats.sandstoneRed : ctx.mats.karachiSidewalk, false, true, 0.1, 0, 0);

        if (isModernist && isFrontPrimary) {
          // Gadhially-style 1960s vertical brise-soleil concrete egg-crate louvers
          addBoxMesh(ctx, faceGroup, 0.16, floorH - 0.2, 0.72, bx - bayW * 0.44, floorBaseY + floorH * 0.5, zFront + 0.26, ctx.mats.karachiSidewalk, false, true);
        }

        if (fp.hasBalconies && isFrontPrimary && (b + fl) % 2 === 0) {
          const balW = Math.min(3.3, bayW - 0.55);
          if (isHeritage) {
            // Historic Saddar carved teakwood balcony with diagonal console brackets & slatted latticework
            addBoxMesh(ctx, faceGroup, balW, 0.18, 0.98, bx, floorBaseY + 0.08, zFront + 0.49, ctx.mats.karachiWood);
            addBoxMesh(ctx, faceGroup, balW, 0.86, 0.12, bx, floorBaseY + 0.56, zFront + 0.92, ctx.mats.karachiWood);
            for (const brX of [-balW * 0.38, balW * 0.38]) {
              addBoxMesh(ctx, faceGroup, 0.14, 0.52, 0.65, bx + brX, floorBaseY - 0.18, zFront + 0.34, ctx.mats.karachiWood, false, true, 0.45, 0, 0);
            }
            addBoxMesh(ctx, faceGroup, balW + 0.08, 0.09, 0.18, bx, floorBaseY + 1.02, zFront + 0.92, ctx.mats.sandstoneRed, false, true);
          } else {
            addBoxMesh(ctx, faceGroup, balW, 0.2, 0.96, bx, floorBaseY + 0.08, zFront + 0.48, ctx.mats.karachiSidewalk, false, true);
            addBoxMesh(ctx, faceGroup, balW, 0.34, 0.14, bx, floorBaseY + 0.34, zFront + 0.9, wallMat, false, true);
            addBoxMesh(ctx, faceGroup, balW + 0.06, 0.07, 0.1, bx, floorBaseY + 1.02, zFront + 0.9, ctx.mats.wroughtIron, false, false);
            for (let railX = -balW * 0.34; railX <= balW * 0.34; railX += 0.45) {
              addBoxMesh(ctx, faceGroup, 0.04, 0.56, 0.04, bx + railX, floorBaseY + 0.76, zFront + 0.9, ctx.mats.wroughtIron, false, false);
            }
          }

          const acX = bx + balW * 0.32;
          const acY = floorBaseY + 1.95;
          addBoxMesh(ctx, faceGroup, 0.72, 0.48, 0.3, acX, acY, zFront + 0.2, ctx.mats.acBodyMat, false, true);
          addBoxMesh(ctx, faceGroup, 0.36, 0.36, 0.06, acX - 0.08, acY, zFront + 0.35, ctx.mats.darkRubberMat, false, false);
        } else if ((seedOffset + b + fl) % 3 === 0) {
          const acX = bx + 1.05;
          const acY = floorBaseY + 1.1;
          addBoxMesh(ctx, faceGroup, 0.68, 0.46, 0.3, acX, acY, zFront + 0.18, ctx.mats.acBodyMat, false, true);
          addBoxMesh(ctx, faceGroup, 0.34, 0.34, 0.06, acX - 0.06, acY, zFront + 0.33, ctx.mats.darkRubberMat, false, false);
        }
      }
    }
  };

  buildFacadeFace(width, depth * 0.5, 0, true);
  buildFacadeFace(width, depth * 0.5, Math.PI, false);
  buildFacadeFace(depth, width * 0.5, Math.PI * 0.5, depth >= width);
  buildFacadeFace(depth, width * 0.5, -Math.PI * 0.5, false);

  addRoofParapetAndTanks(ctx, group, width, depth, totalH, wallMat, fp.hasRooftopRoom);

  addLocalCover(ctx, `cov_${fp.id}_front`, cx, cz, yawRad, 0, 0, depth * 0.5 + 1.25, 0, -1, 0.9);
  addLocalCover(ctx, `cov_${fp.id}_back`, cx, cz, yawRad, 0, 0, -depth * 0.5 - 1.25, 0, 1, 0.9);
  addLocalCover(ctx, `cov_${fp.id}_west`, cx, cz, yawRad, -width * 0.5 - 1.25, 0, 0, 1, 0, 0.9);
  addLocalCover(ctx, `cov_${fp.id}_east`, cx, cz, yawRad, width * 0.5 + 1.25, 0, 0, -1, 0, 0.9);
}

export function buildAllSaddarArchitecture(ctx: ArchitectureBuildContext): void {
  buildEmpressMarketLandmark(ctx);
  for (let i = 0; i < SADDAR_BUILDINGS.length; i++) {
    buildSaddarBlockArchitecture(ctx, SADDAR_BUILDINGS[i], i + 1);
  }
}
