import * as THREE from 'three';
import type { ColliderBox, CoverNode, SurfaceMaterial } from './types';
import type { KarachiMaterialSet } from './karachiMaterials';
import { computeRotatedObbBounds } from './physics';
import { EMPRESS_WORLD_TRANSFORM, empressLocalToWorld } from './karachiOsmData';

export interface KarachiCivilianRig {
  group: THREE.Group;
  head: THREE.Mesh;
  armR: THREE.Mesh;
  armL: THREE.Mesh;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  baseRotY: number;
  phase: number;
  role: 'chai_attendant' | 'vendor' | 'conversation' | 'pedestrian_patrol' | 'curb_commuter';
  patrolEndX?: number;
  patrolEndZ?: number;
}

export interface MovingTrafficUnit {
  id: string;
  collider: ColliderBox;
  group: THREE.Group;
  wheels: THREE.Object3D[];
  halfW: number;
  halfD: number;
  height: number;
  distanceM: number;
  baseSpeedMps: number;
  currentSpeedMps: number;
  isBraking: boolean;
}

export interface VehicleAndCivilianBuildContext {
  staticGroup: THREE.Group;
  dynamicGroup: THREE.Group;
  colliders: ColliderBox[];
  coverNodes: CoverNode[];
  ownedGeos: THREE.BufferGeometry[];
  ownedMats: THREE.Material[];
  mats: KarachiMaterialSet;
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

/**
 * Closed real-OSM Saddar traffic perimeter circuit connecting:
 * Dr. Daud Pota / Shahrah-e-Liaquat NB -> Talpur Chowk -> Mansfield link ->
 * Mansfield St N -> Empress North St -> Depot Lines -> Shahrah SW.
 */
export const KARACHI_TRAFFIC_LOOP: readonly { x: number; z: number }[] = [
  { x: -38.47, z: 109.22 },
  { x: 45.11, z: 64.64 },
  { x: 129.0, z: 12.2 },
  { x: 127.35, z: 2.15 },
  { x: 98.45, z: -52.5 },
  { x: 65.96, z: -114.07 },
  { x: -32.39, z: -62.8 },
  { x: -103.15, z: -25.13 },
  { x: -70.74, z: 38.32 },
  { x: -59.46, z: 60.42 },
  { x: -38.96, z: 100.27 },
];

/**
 * Pure hysteresis brake controller for Karachi moving street traffic:
 * - Engages full stop/brake when nearest obstacle ahead or beside lane <= 6.5m
 * - Releases brake and accelerates smoothly when clearance > 7.5m
 */
export function stepTrafficBrakeState(
  currentlyBraking: boolean,
  nearestObstacleDistM: number,
): boolean {
  if (!Number.isFinite(nearestObstacleDistM)) return false;
  if (currentlyBraking) {
    return nearestObstacleDistM <= 7.5;
  }
  return nearestObstacleDistM <= 6.5;
}

interface LoopSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  len: number;
  yaw: number;
  cumStart: number;
}

function buildClosedLoopMeta(pts: readonly { x: number; z: number }[]): {
  segments: LoopSegment[];
  totalLen: number;
} {
  const segments: LoopSegment[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    segments.push({
      ax: a.x,
      az: a.z,
      bx: b.x,
      bz: b.z,
      len,
      yaw: Math.atan2(dx, dz),
      cumStart: totalLen,
    });
    totalLen += len;
  }
  return { segments, totalLen: Math.max(1, totalLen) };
}

function sampleClosedLoop(
  segments: readonly LoopSegment[],
  totalLen: number,
  distanceM: number,
): { x: number; z: number; yaw: number } {
  const wrapped = ((distanceM % totalLen) + totalLen) % totalLen;
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (wrapped <= s.cumStart + s.len || i === segments.length - 1) {
      const t = Math.max(0, Math.min(1, (wrapped - s.cumStart) / s.len));
      return {
        x: s.ax + (s.bx - s.ax) * t,
        z: s.az + (s.bz - s.az) * t,
        yaw: s.yaw,
      };
    }
  }
  const first = segments[0];
  return { x: first.ax, z: first.az, yaw: first.yaw };
}

function addPart(
  ctx: VehicleAndCivilianBuildContext,
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  castShadow = true,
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
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addExtrudedSideProfile(
  ctx: VehicleAndCivilianBuildContext,
  parent: THREE.Object3D,
  buildShape: (s: THREE.Shape) => void,
  width: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  bevel = 0.035,
  castShadow = true,
): THREE.Mesh {
  const shape = new THREE.Shape();
  buildShape(shape);
  const innerDepth = Math.max(0.06, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 8,
  });
  geo.translate(0, 0, -innerDepth * 0.5);
  geo.rotateY(-Math.PI * 0.5);
  geo.computeVertexNormals();
  ctx.ownedGeos.push(geo);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addContactShadow(
  ctx: VehicleAndCivilianBuildContext,
  parent: THREE.Object3D,
  w: number,
  d: number,
  x = 0,
  z = 0,
): void {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI * 0.5);
  ctx.ownedGeos.push(geo);
  const shadow = new THREE.Mesh(geo, ctx.mats.contactShadowMat);
  shadow.position.set(x, 0.016, z);
  shadow.castShadow = false;
  shadow.receiveShadow = false;
  parent.add(shadow);
}

function addWheel(
  ctx: VehicleAndCivilianBuildContext,
  parent: THREE.Object3D,
  radius: number,
  width: number,
  x: number,
  y: number,
  z: number,
  withArch = true,
): THREE.Group {
  if (withArch) {
    const wellGeo = new THREE.CylinderGeometry(
      radius * 1.24,
      radius * 1.24,
      width + 0.08,
      12,
      1,
      false,
      -Math.PI * 0.5,
      Math.PI,
    );
    wellGeo.rotateZ(Math.PI * 0.5);
    wellGeo.rotateX(Math.PI * 0.5);
    ctx.ownedGeos.push(wellGeo);
    const well = new THREE.Mesh(wellGeo, ctx.mats.darkRubberMat);
    well.position.set(x > 0 ? x - 0.04 : x < 0 ? x + 0.04 : x, y + 0.02, z);
    parent.add(well);
  }

  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(x, y, z);
  parent.add(wheelPivot);

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 16);
  tireGeo.rotateZ(Math.PI * 0.5);
  ctx.ownedGeos.push(tireGeo);
  const tire = new THREE.Mesh(tireGeo, ctx.mats.vehicleTireMat);
  tire.castShadow = true;
  wheelPivot.add(tire);

  const innerRimGeo = new THREE.CylinderGeometry(radius * 0.64, radius * 0.64, width + 0.012, 12);
  innerRimGeo.rotateZ(Math.PI * 0.5);
  ctx.ownedGeos.push(innerRimGeo);
  wheelPivot.add(new THREE.Mesh(innerRimGeo, ctx.mats.darkRubberMat));

  const hubGeo = new THREE.CylinderGeometry(radius * 0.5, radius * 0.54, width + 0.022, 10);
  hubGeo.rotateZ(Math.PI * 0.5);
  ctx.ownedGeos.push(hubGeo);
  wheelPivot.add(new THREE.Mesh(hubGeo, ctx.mats.chromeTrimMat));

  const spokeSign = x >= 0 ? 1 : -1;
  for (let sp = 0; sp < 2; sp++) {
    addPart(
      ctx,
      wheelPivot,
      0.018,
      radius * 1.12,
      radius * 0.16,
      spokeSign * (width * 0.5 + 0.008),
      0,
      0,
      ctx.mats.vehicleSilverMat,
      false,
      sp * Math.PI * 0.5,
      0,
      0,
    );
  }

  return wheelPivot;
}

function pushVehicleCollider(
  ctx: VehicleAndCivilianBuildContext,
  id: string,
  cx: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  yawRad: number,
  emitCover = true,
  material: SurfaceMaterial = 'metal',
): ColliderBox {
  const hy = h * 0.5;
  const bounds = computeRotatedObbBounds(cx, 0, h, cz, 0, 0, w * 0.5, d * 0.5, yawRad);
  const col: ColliderBox = {
    id,
    minX: bounds.minX,
    minY: 0,
    minZ: bounds.minZ,
    maxX: bounds.maxX,
    maxY: h,
    maxZ: bounds.maxZ,
    obb: bounds.obb,
    material,
    blocksMovement: true,
    blocksBullets: true,
  };
  ctx.colliders.push(col);

  if (emitCover) {
    const cosY = Math.cos(yawRad);
    const sinY = Math.sin(yawRad);
    const emit = (lx: number, lz: number, lnx: number, lnz: number, tag: string) => {
      ctx.coverNodes.push({
        id: `cov_${id}_${tag}`,
        x: cx + lx * cosY + lz * sinY,
        y: 0,
        z: cz - lx * sinY + lz * cosY,
        normalX: lnx * cosY + lnz * sinY,
        normalZ: -lnx * sinY + lnz * cosY,
        halfHeight: Math.min(0.8, hy),
      });
    };
    emit(-w * 0.5 - 0.85, 0, 1, 0, 'l');
    emit(w * 0.5 + 0.85, 0, -1, 0, 'r');
    emit(0, d * 0.5 + 0.85, 0, -1, 'f');
    emit(0, -d * 0.5 - 0.85, 0, 1, 'b');
  }
  return col;
}

function buildCngRickshaw(
  ctx: VehicleAndCivilianBuildContext,
  id: string,
  x: number,
  z: number,
  yawRad: number,
  isDynamic = false,
): { group: THREE.Group; wheels: THREE.Object3D[]; collider: ColliderBox } {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yawRad;
  (isDynamic ? ctx.dynamicGroup : ctx.staticGroup).add(g);

  addContactShadow(ctx, g, 1.72, 2.95, 0, 0.05);

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(-1.14, 0.3);
      s.lineTo(-1.14, 0.96);
      s.lineTo(-0.22, 0.96);
      s.lineTo(-0.08, 0.58);
      s.lineTo(0.45, 0.56);
      s.lineTo(0.68, 0.96);
      s.quadraticCurveTo(0.95, 0.9, 1.02, 0.52);
      s.lineTo(0.74, 0.34);
      s.lineTo(-0.46, 0.28);
      s.closePath();
    },
    1.32,
    0,
    0,
    0,
    ctx.mats.rickshawGreenMat,
    0.03,
  );

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(0.56, 0.38);
      s.lineTo(0.72, 0.98);
      s.quadraticCurveTo(1.12, 0.92, 1.24, 0.62);
      s.lineTo(1.12, 0.4);
      s.closePath();
    },
    0.72,
    0,
    0,
    0,
    ctx.mats.rickshawGreenMat,
    0.03,
  );

  const frontFenderGeo = new THREE.CylinderGeometry(0.31, 0.31, 0.2, 12, 1, false, -Math.PI * 0.42, Math.PI * 0.84);
  frontFenderGeo.rotateZ(Math.PI * 0.5);
  ctx.ownedGeos.push(frontFenderGeo);
  const frontFender = new THREE.Mesh(frontFenderGeo, ctx.mats.chromeTrimMat);
  frontFender.position.set(0, 0.25, 0.98);
  frontFender.castShadow = true;
  g.add(frontFender);

  addPart(ctx, g, 0.07, 0.64, 0.07, 0, 0.66, 0.86, ctx.mats.chromeTrimMat, false, -0.22, 0, 0);
  addPart(ctx, g, 0.62, 0.045, 0.045, 0, 0.95, 0.68, ctx.mats.chromeTrimMat, false);
  addPart(ctx, g, 0.14, 0.055, 0.055, -0.32, 0.95, 0.68, ctx.mats.darkRubberMat, false);
  addPart(ctx, g, 0.14, 0.055, 0.055, 0.32, 0.95, 0.68, ctx.mats.darkRubberMat, false);

  addPart(ctx, g, 1.16, 0.56, 0.07, 0, 1.21, 0.72, ctx.mats.darkRubberMat, true, -0.21, 0, 0);
  addPart(ctx, g, 1.06, 0.46, 0.08, 0, 1.21, 0.72, ctx.mats.windowGlassDark, false, -0.21, 0, 0);
  addPart(ctx, g, 0.025, 0.34, 0.03, 0.08, 1.14, 0.76, ctx.mats.wroughtIron, false, -0.21, 0, 0.45);
  addPart(ctx, g, 1.2, 0.06, 0.1, 0, 0.95, 0.76, ctx.mats.chromeTrimMat, false);

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(-1.12, 0.94);
      s.lineTo(-1.14, 1.44);
      s.quadraticCurveTo(-0.92, 1.72, -0.04, 1.75);
      s.quadraticCurveTo(0.72, 1.72, 0.86, 1.54);
      s.lineTo(0.84, 1.41);
      s.lineTo(-0.84, 1.41);
      s.lineTo(-0.92, 0.94);
      s.closePath();
    },
    1.34,
    0,
    0,
    0,
    ctx.mats.rickshawYellowMat,
    0.025,
  );

  addPart(ctx, g, 1.04, 0.14, 0.46, 0, 0.64, -0.58, ctx.mats.darkRubberMat, false);
  addPart(ctx, g, 1.04, 0.36, 0.12, 0, 0.84, -0.84, ctx.mats.darkRubberMat, false, -0.1, 0, 0);
  addPart(ctx, g, 0.3, 0.12, 0.32, 0, 0.62, 0.14, ctx.mats.darkRubberMat, false);

  addPart(ctx, g, 1.32, 0.15, 0.24, 0, 0.36, -1.16, ctx.mats.truckArtTrimMat);
  addPart(ctx, g, 1.36, 0.08, 0.12, 0, 0.28, -1.24, ctx.mats.chromeTrimMat);
  addPart(ctx, g, 0.56, 0.22, 0.06, 0, 1.24, -1.13, ctx.mats.windowGlassDark, false);
  addPart(ctx, g, 0.34, 0.15, 0.04, 0, 0.52, -1.18, ctx.mats.licensePlateMat, false);

  for (const sx of [-0.61, 0.61]) {
    addPart(ctx, g, 0.055, 0.72, 0.055, sx, 1.18, 0.64, ctx.mats.wroughtIron);
    addPart(ctx, g, 0.055, 0.72, 0.055, sx, 1.18, -0.2, ctx.mats.wroughtIron);
    addPart(ctx, g, 0.22, 0.13, 0.58, sx * 1.12, 0.47, -0.78, ctx.mats.rickshawGreenMat);
    addPart(ctx, g, 0.19, 0.18, 0.03, sx * 1.12, 0.22, -1.06, ctx.mats.darkRubberMat, false);
    addPart(ctx, g, 0.14, 0.035, 0.035, sx * 1.14, 1.24, 0.76, ctx.mats.chromeTrimMat, false);
    addPart(ctx, g, 0.08, 0.11, 0.04, sx * 1.24, 1.28, 0.78, ctx.mats.wroughtIron, false);
  }

  const hlGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.08, 12);
  hlGeo.rotateX(Math.PI * 0.5);
  ctx.ownedGeos.push(hlGeo);
  const hl = new THREE.Mesh(hlGeo, ctx.mats.vehicleHeadlightMat);
  hl.position.set(0, 0.75, 1.23);
  g.add(hl);
  addPart(ctx, g, 0.18, 0.1, 0.06, -0.45, 0.56, -1.17, ctx.mats.vehicleTaillightMat, false);
  addPart(ctx, g, 0.18, 0.1, 0.06, 0.45, 0.56, -1.17, ctx.mats.vehicleTaillightMat, false);

  const wFront = addWheel(ctx, g, 0.25, 0.14, 0, 0.25, 0.98, false);
  const wRearL = addWheel(ctx, g, 0.25, 0.16, -0.62, 0.25, -0.78, true);
  const wRearR = addWheel(ctx, g, 0.25, 0.16, 0.62, 0.25, -0.78, true);

  const collider = pushVehicleCollider(ctx, id, x, z, 1.38, 1.72, 2.7, yawRad, !isDynamic, 'metal');
  return { group: g, wheels: [wFront, wRearL, wRearR], collider };
}

function buildSuzukiPickup(
  ctx: VehicleAndCivilianBuildContext,
  id: string,
  x: number,
  z: number,
  yawRad: number,
  bodyMat: THREE.Material,
  isDynamic = false,
): { group: THREE.Group; wheels: THREE.Object3D[]; collider: ColliderBox } {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yawRad;
  (isDynamic ? ctx.dynamicGroup : ctx.staticGroup).add(g);

  addContactShadow(ctx, g, 1.95, 3.85, 0, 0);

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(0.4, 0.34);
      s.lineTo(0.4, 1.66);
      s.quadraticCurveTo(0.42, 1.72, 1.32, 1.7);
      s.lineTo(1.5, 1.52);
      s.lineTo(1.66, 0.92);
      s.lineTo(1.66, 0.42);
      s.lineTo(1.36, 0.34);
      s.closePath();
    },
    1.46,
    0,
    0,
    0,
    bodyMat,
    0.035,
  );

  addPart(ctx, g, 1.48, 0.44, 0.72, 0, 1.38, 1.0, ctx.mats.darkRubberMat, false);
  addPart(ctx, g, 1.49, 0.38, 0.64, 0, 1.38, 1.0, ctx.mats.windowGlassDark, false);
  addPart(ctx, g, 1.28, 0.48, 0.08, 0, 1.38, 1.54, ctx.mats.windowGlassDark, false, -0.22, 0, 0);
  for (const mx of [-0.79, 0.79]) {
    addPart(ctx, g, 0.1, 0.15, 0.06, mx, 1.26, 1.36, ctx.mats.darkRubberMat, false);
  }
  addPart(ctx, g, 1.52, 0.2, 0.16, 0, 0.36, 1.67, ctx.mats.darkRubberMat);
  addPart(ctx, g, 0.82, 0.22, 0.06, 0, 0.66, 1.68, ctx.mats.wroughtIron, false);
  addPart(ctx, g, 0.74, 0.05, 0.07, 0, 0.68, 1.69, ctx.mats.chromeTrimMat, false);
  addPart(ctx, g, 0.38, 0.16, 0.04, 0, 0.38, 1.75, ctx.mats.licensePlateMat, false);

  addPart(ctx, g, 1.36, 0.2, 2.08, 0, 0.44, -0.62, ctx.mats.darkRubberMat);
  addPart(ctx, g, 1.48, 0.42, 0.09, 0, 0.84, -1.68, bodyMat);
  addPart(ctx, g, 0.09, 0.42, 2.12, -0.7, 0.84, -0.62, bodyMat);
  addPart(ctx, g, 0.09, 0.42, 2.12, 0.7, 0.84, -0.62, bodyMat);
  addPart(ctx, g, 0.06, 0.11, 2.04, -0.7, 1.24, -0.62, ctx.mats.karachiWood);
  addPart(ctx, g, 0.06, 0.11, 2.04, 0.7, 1.24, -0.62, ctx.mats.karachiWood);
  addPart(ctx, g, 0.06, 0.11, 2.04, -0.7, 1.42, -0.62, ctx.mats.karachiWood);
  addPart(ctx, g, 0.06, 0.11, 2.04, 0.7, 1.42, -0.62, ctx.mats.karachiWood);
  for (const pz of [-1.55, -0.62, 0.28]) {
    addPart(ctx, g, 0.07, 0.5, 0.07, -0.71, 1.22, pz, ctx.mats.wroughtIron);
    addPart(ctx, g, 0.07, 0.5, 0.07, 0.71, 1.22, pz, ctx.mats.wroughtIron);
  }

  addPart(ctx, g, 1.42, 0.54, 0.09, 0, 1.38, 0.36, ctx.mats.truckArtTrimMat);
  addPart(ctx, g, 0.78, 0.56, 0.82, -0.22, 0.82, -0.42, ctx.mats.karachiWood);
  addPart(ctx, g, 0.62, 0.32, 0.76, 0.24, 0.72, -1.1, ctx.mats.sandbagMat);
  addPart(ctx, g, 0.56, 0.28, 0.68, 0.2, 0.98, -1.06, ctx.mats.sandbagMat);

  addPart(ctx, g, 0.24, 0.14, 0.06, -0.49, 0.64, 1.68, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.24, 0.14, 0.06, 0.49, 0.64, 1.68, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.22, 0.12, 0.06, -0.52, 0.56, -1.72, ctx.mats.vehicleTaillightMat, false);
  addPart(ctx, g, 0.22, 0.12, 0.06, 0.52, 0.56, -1.72, ctx.mats.vehicleTaillightMat, false);
  addPart(ctx, g, 0.36, 0.15, 0.04, 0, 0.48, -1.73, ctx.mats.licensePlateMat, false);

  const wheels: THREE.Object3D[] = [];
  for (const wx of [-0.66, 0.66]) {
    wheels.push(addWheel(ctx, g, 0.28, 0.18, wx, 0.28, 1.05, true));
    wheels.push(addWheel(ctx, g, 0.28, 0.18, wx, 0.28, -1.05, true));
  }

  const collider = pushVehicleCollider(ctx, id, x, z, 1.52, 1.72, 3.45, yawRad, !isDynamic, 'metal');
  return { group: g, wheels, collider };
}

function buildKarachiMinibus(
  ctx: VehicleAndCivilianBuildContext,
  id: string,
  x: number,
  z: number,
  yawRad: number,
): void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yawRad;
  ctx.staticGroup.add(g);

  addContactShadow(ctx, g, 2.35, 5.25, 0, 0);

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(-2.4, 0.34);
      s.lineTo(-2.42, 1.82);
      s.quadraticCurveTo(-2.38, 1.94, -2.18, 1.96);
      s.lineTo(1.85, 1.96);
      s.quadraticCurveTo(2.14, 1.92, 2.26, 1.52);
      s.lineTo(2.42, 0.96);
      s.lineTo(2.42, 0.4);
      s.lineTo(2.16, 0.32);
      s.closePath();
    },
    1.84,
    0,
    0,
    0,
    ctx.mats.vehicleWhiteMat,
    0.04,
  );

  addPart(ctx, g, 1.88, 0.22, 4.78, 0, 0.36, 0, ctx.mats.darkRubberMat);
  addPart(ctx, g, 1.92, 0.16, 0.18, 0, 0.38, 2.44, ctx.mats.chromeTrimMat);
  addPart(ctx, g, 1.92, 0.16, 0.18, 0, 0.38, -2.44, ctx.mats.chromeTrimMat);
  addPart(ctx, g, 1.87, 0.22, 4.66, 0, 0.88, -0.02, ctx.mats.truckArtTrimMat);
  addPart(ctx, g, 1.87, 0.09, 4.66, 0, 1.05, -0.02, ctx.mats.rickshawYellowMat);
  addPart(ctx, g, 1.76, 0.22, 0.14, 0, 1.88, 2.26, ctx.mats.truckArtTrimMat);

  for (const bz of [-1.62, -0.66, 0.3, 1.24]) {
    addPart(ctx, g, 1.86, 0.56, 0.82, 0, 1.48, bz, ctx.mats.darkRubberMat, false);
    addPart(ctx, g, 1.87, 0.48, 0.74, 0, 1.48, bz, ctx.mats.windowGlassDark, false);
  }
  addPart(ctx, g, 1.66, 0.58, 0.08, 0, 1.48, 2.24, ctx.mats.windowGlassDark, false, -0.2, 0, 0);
  addPart(ctx, g, 0.06, 0.56, 0.09, 0, 1.48, 2.24, ctx.mats.darkRubberMat, false, -0.2, 0, 0);
  addPart(ctx, g, 1.36, 0.5, 0.08, 0, 1.48, -2.42, ctx.mats.windowGlassDark, false);

  addPart(ctx, g, 1.02, 0.24, 0.06, 0, 0.72, 2.43, ctx.mats.chromeTrimMat, false);
  addPart(ctx, g, 0.42, 0.17, 0.04, 0, 0.42, 2.52, ctx.mats.licensePlateMat, false);
  addPart(ctx, g, 0.42, 0.17, 0.04, 0, 0.46, -2.52, ctx.mats.licensePlateMat, false);
  for (const mx of [-0.98, 0.98]) {
    addPart(ctx, g, 0.16, 0.035, 0.035, mx, 1.44, 2.1, ctx.mats.chromeTrimMat, false);
    addPart(ctx, g, 0.08, 0.2, 0.06, mx + (mx > 0 ? 0.07 : -0.07), 1.4, 2.12, ctx.mats.darkRubberMat, false);
  }

  addPart(ctx, g, 1.56, 0.05, 2.6, 0, 1.98, -0.4, ctx.mats.wroughtIron);
  for (const rx of [-0.74, 0.74]) {
    addPart(ctx, g, 0.05, 0.16, 2.6, rx, 2.06, -0.4, ctx.mats.wroughtIron);
  }
  addPart(ctx, g, 1.54, 0.05, 0.05, 0, 2.13, 0.9, ctx.mats.wroughtIron);
  addPart(ctx, g, 1.54, 0.05, 0.05, 0, 2.13, -1.7, ctx.mats.wroughtIron);
  addPart(ctx, g, 0.95, 0.36, 1.15, -0.1, 2.18, -0.5, ctx.mats.awningBlue);

  addPart(ctx, g, 0.28, 0.16, 0.06, -0.64, 0.72, 2.43, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.28, 0.16, 0.06, 0.64, 0.72, 2.43, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.22, 0.22, 0.06, -0.7, 0.72, -2.43, ctx.mats.vehicleTaillightMat, false);
  addPart(ctx, g, 0.22, 0.22, 0.06, 0.7, 0.72, -2.43, ctx.mats.vehicleTaillightMat, false);

  for (const wx of [-0.82, 0.82]) {
    addWheel(ctx, g, 0.34, 0.22, wx, 0.34, 1.55, true);
    addWheel(ctx, g, 0.34, 0.22, wx, 0.34, -1.45, true);
  }

  pushVehicleCollider(ctx, id, x, z, 1.88, 2.15, 4.86, yawRad, true, 'metal');
}

function buildSedanOrHatchback(
  ctx: VehicleAndCivilianBuildContext,
  id: string,
  x: number,
  z: number,
  yawRad: number,
  paintMat: THREE.Material,
  isHatchback: boolean,
): void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yawRad;
  ctx.staticGroup.add(g);

  const length = isHatchback ? 3.58 : 4.32;
  const halfL = length * 0.5;
  addContactShadow(ctx, g, 2.12, length + 0.45, 0, 0);

  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      if (isHatchback) {
        s.moveTo(-halfL, 0.28);
        s.lineTo(-halfL + 0.02, 0.88);
        s.lineTo(-halfL + 0.38, 1.42);
        s.lineTo(0.28, 1.42);
        s.lineTo(0.84, 0.94);
        s.lineTo(halfL - 0.05, 0.78);
        s.lineTo(halfL, 0.32);
        s.closePath();
      } else {
        s.moveTo(-halfL, 0.28);
        s.lineTo(-halfL + 0.04, 0.86);
        s.lineTo(-halfL + 0.68, 0.95);
        s.lineTo(-1.05, 1.41);
        s.lineTo(0.32, 1.41);
        s.lineTo(0.92, 0.95);
        s.lineTo(halfL - 0.06, 0.76);
        s.lineTo(halfL, 0.32);
        s.closePath();
      }
    },
    1.62,
    0,
    0,
    0,
    paintMat,
    0.04,
  );

  const glassLen = isHatchback ? 1.56 : 1.78;
  const glassZ = isHatchback ? -0.34 : -0.22;
  addPart(ctx, g, 1.63, 0.38, glassLen, 0, 1.16, glassZ, ctx.mats.windowGlassDark, false);
  addPart(ctx, g, 1.65, 0.42, 0.1, 0, 1.17, glassZ + 0.08, paintMat);
  addPart(ctx, g, 1.38, 0.42, 0.08, 0, 1.15, glassZ + glassLen * 0.48, ctx.mats.windowGlassDark, false, -0.58, 0, 0);
  addPart(ctx, g, 1.38, 0.42, 0.08, 0, 1.15, glassZ - glassLen * 0.48, ctx.mats.windowGlassDark, false, 0.52, 0, 0);
  addPart(ctx, g, 1.65, 0.06, length * 0.76, 0, 0.66, 0, ctx.mats.darkRubberMat, false);
  for (const mx of [-0.86, 0.86]) {
    addPart(ctx, g, 0.11, 0.1, 0.08, mx, 1.0, glassZ + glassLen * 0.42, paintMat, false);
    addPart(ctx, g, 0.04, 0.04, 0.14, mx > 0 ? 0.82 : -0.82, 0.84, glassZ + 0.24, ctx.mats.chromeTrimMat, false);
  }

  addPart(ctx, g, 1.64, 0.18, 0.16, 0, 0.36, halfL + 0.04, ctx.mats.darkRubberMat);
  addPart(ctx, g, 1.64, 0.18, 0.16, 0, 0.36, -halfL - 0.04, ctx.mats.darkRubberMat);
  addPart(ctx, g, 0.78, 0.14, 0.06, 0, 0.62, halfL + 0.02, ctx.mats.wroughtIron, false);
  addPart(ctx, g, 0.78, 0.04, 0.07, 0, 0.66, halfL + 0.02, ctx.mats.chromeTrimMat, false);
  addPart(ctx, g, 0.38, 0.15, 0.04, 0, 0.38, halfL + 0.12, ctx.mats.licensePlateMat, false);
  addPart(ctx, g, 0.38, 0.15, 0.04, 0, 0.46, -halfL - 0.11, ctx.mats.licensePlateMat, false);

  addPart(ctx, g, 0.28, 0.13, 0.06, -0.54, 0.65, halfL + 0.02, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.28, 0.13, 0.06, 0.54, 0.65, halfL + 0.02, ctx.mats.vehicleHeadlightMat, false);
  addPart(ctx, g, 0.3, 0.14, 0.06, -0.54, 0.68, -halfL - 0.02, ctx.mats.vehicleTaillightMat, false);
  addPart(ctx, g, 0.3, 0.14, 0.06, 0.54, 0.68, -halfL - 0.02, ctx.mats.vehicleTaillightMat, false);

  for (const wx of [-0.74, 0.74]) {
    addWheel(ctx, g, 0.3, 0.19, wx, 0.3, length * 0.32, true);
    addWheel(ctx, g, 0.3, 0.19, wx, 0.3, -length * 0.32, true);
  }

  pushVehicleCollider(ctx, id, x, z, 1.7, 1.5, length + 0.12, yawRad, true, 'metal');
}

function buildParkedMotorcycle(
  ctx: VehicleAndCivilianBuildContext,
  x: number,
  z: number,
  yawRad: number,
  tankMat: THREE.Material,
): void {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  g.rotation.y = yawRad;
  g.rotation.z = 0.08;
  ctx.staticGroup.add(g);

  addContactShadow(ctx, g, 0.75, 1.75, 0, 0);

  addWheel(ctx, g, 0.28, 0.085, 0, 0.28, 0.64, false);
  addWheel(ctx, g, 0.28, 0.09, 0, 0.28, -0.62, false);

  addPart(ctx, g, 0.24, 0.3, 0.55, 0, 0.48, 0.02, ctx.mats.wroughtIron);
  addPart(ctx, g, 0.22, 0.18, 0.2, 0, 0.6, 0.18, ctx.mats.chromeTrimMat);
  addExtrudedSideProfile(
    ctx,
    g,
    (s) => {
      s.moveTo(-0.04, 0.7);
      s.lineTo(0.02, 0.88);
      s.quadraticCurveTo(0.28, 0.94, 0.45, 0.84);
      s.lineTo(0.45, 0.7);
      s.closePath();
    },
    0.26,
    0,
    0,
    0,
    tankMat,
    0.025,
  );
  addPart(ctx, g, 0.22, 0.12, 0.62, 0, 0.73, -0.34, ctx.mats.darkRubberMat);

  for (const fx of [-0.09, 0.09]) {
    addPart(ctx, g, 0.04, 0.66, 0.04, fx, 0.62, 0.55, ctx.mats.chromeTrimMat, false, -0.34, 0, 0);
  }
  addPart(ctx, g, 0.12, 0.06, 0.38, 0, 0.56, 0.64, ctx.mats.chromeTrimMat, false, 0.16, 0, 0);
  addPart(ctx, g, 0.12, 0.06, 0.42, 0, 0.6, -0.64, ctx.mats.chromeTrimMat, false, -0.32, 0, 0);
  addPart(ctx, g, 0.66, 0.04, 0.05, 0, 0.95, 0.46, ctx.mats.chromeTrimMat, false);
  addPart(ctx, g, 0.075, 0.085, 0.88, 0.16, 0.33, -0.24, ctx.mats.chromeTrimMat, false);

  const hlGeo = new THREE.CylinderGeometry(0.08, 0.07, 0.1, 10);
  hlGeo.rotateX(Math.PI * 0.5);
  ctx.ownedGeos.push(hlGeo);
  const hl = new THREE.Mesh(hlGeo, ctx.mats.vehicleHeadlightMat);
  hl.position.set(0, 0.84, 0.64);
  g.add(hl);
  addPart(ctx, g, 0.1, 0.07, 0.06, 0, 0.72, -0.78, ctx.mats.vehicleTaillightMat, false);
}

/**
 * Multi-state articulated Saddar street life (6 role-differentiated civilians):
 * - Chai Hotel counter attendant inside Quetta Al-Madina Chai Hotel
 * - Outdoor thela vendor beside Talpur pushcart
 * - Conversing pair on Talpur West curb
 * - Sidewalk pedestrian patrolling along Talpur East sidewalk
 * - Curb commuter watching approaching Talpur Chowk traffic
 */
function buildSafeZoneCivilians(ctx: VehicleAndCivilianBuildContext): KarachiCivilianRig[] {
  const rigs: KarachiCivilianRig[] = [];

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc28e6c, roughness: 0.78 });
  const shalwarLight = new THREE.MeshStandardMaterial({ color: 0xe6e0d4, roughness: 0.88 });
  const shalwarBlue = new THREE.MeshStandardMaterial({ color: 0x3b5b7d, roughness: 0.88 });
  const shalwarBrown = new THREE.MeshStandardMaterial({ color: 0x6b5642, roughness: 0.88 });
  const shalwarEmerald = new THREE.MeshStandardMaterial({ color: 0x265c47, roughness: 0.88 });
  const waistcoatMat = new THREE.MeshStandardMaterial({ color: 0x2a292b, roughness: 0.84 });
  ctx.ownedMats.push(skinMat, shalwarLight, shalwarBlue, shalwarBrown, shalwarEmerald, waistcoatMat);

  const kameezPalette = [shalwarLight, shalwarBlue, shalwarBrown, shalwarEmerald];
  const chaiCounterSpot = talpurToWorld(31.2, -12.8);
  const vendorSpot = talpurToWorld(20.5, 5.2);
  const convA = talpurToWorld(23.0, -5.4);
  const convB = talpurToWorld(24.1, -5.4);
  const pedStart = talpurToWorld(42.0, 5.4);
  const pedEnd = talpurToWorld(18.0, 5.4);
  const commuterSpot = { x: 40.5, z: 58.2 };

  const placements: {
    x: number;
    y: number;
    z: number;
    rotY: number;
    role: KarachiCivilianRig['role'];
    hasWaistcoat?: boolean;
    patrolEndX?: number;
    patrolEndZ?: number;
  }[] = [
    { x: chaiCounterSpot.x, y: 0.08, z: chaiCounterSpot.z, rotY: TALPUR_FRONT_YAW, role: 'chai_attendant', hasWaistcoat: true },
    { x: vendorSpot.x, y: 0.12, z: vendorSpot.z, rotY: TALPUR_FRONT_YAW + Math.PI, role: 'vendor', hasWaistcoat: true },
    { x: convA.x, y: 0.12, z: convA.z, rotY: 0.45, role: 'conversation' },
    { x: convB.x, y: 0.12, z: convB.z, rotY: -2.7, role: 'conversation', hasWaistcoat: true },
    {
      x: pedStart.x,
      y: 0.12,
      z: pedStart.z,
      rotY: TALPUR_FRONT_YAW - Math.PI * 0.5,
      role: 'pedestrian_patrol',
      patrolEndX: pedEnd.x,
      patrolEndZ: pedEnd.z,
    },
    { x: commuterSpot.x, y: 0.12, z: commuterSpot.z, rotY: 2.35, role: 'curb_commuter', hasWaistcoat: true },
  ];

  const legGeo = new THREE.CylinderGeometry(0.08, 0.065, 0.72, 8);
  const torsoGeo = new THREE.CylinderGeometry(0.2, 0.18, 0.66, 8);
  const armGeo = new THREE.CylinderGeometry(0.055, 0.048, 0.56, 7);
  const headGeo = new THREE.SphereGeometry(0.125, 10, 10);
  const shadowGeo = new THREE.PlaneGeometry(0.76, 0.76);
  shadowGeo.rotateX(-Math.PI * 0.5);
  ctx.ownedGeos.push(legGeo, torsoGeo, armGeo, headGeo, shadowGeo);

  placements.forEach((p, idx) => {
    const g = new THREE.Group();
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = p.rotY;
    ctx.dynamicGroup.add(g);

    const groundShadow = new THREE.Mesh(shadowGeo, ctx.mats.contactShadowMat);
    groundShadow.position.y = 0.02;
    g.add(groundShadow);

    const outfitMat = kameezPalette[idx % kameezPalette.length];
    const legL = new THREE.Mesh(legGeo, outfitMat);
    legL.position.set(-0.1, 0.36, 0);
    g.add(legL);
    const legR = new THREE.Mesh(legGeo, outfitMat);
    legR.position.set(0.1, 0.36, 0);
    g.add(legR);

    const torsoMat = p.hasWaistcoat ? waistcoatMat : outfitMat;
    const torso = new THREE.Mesh(torsoGeo, torsoMat);
    torso.scale.set(1.08, 1, 0.65);
    torso.position.set(0, 1.0, 0);
    torso.castShadow = true;
    g.add(torso);

    const skirtGeo = new THREE.CylinderGeometry(0.18, 0.22, 0.28, 8);
    ctx.ownedGeos.push(skirtGeo);
    const skirt = new THREE.Mesh(skirtGeo, outfitMat);
    skirt.scale.set(1.08, 1, 0.66);
    skirt.position.set(0, 0.66, 0);
    g.add(skirt);

    const armL = new THREE.Mesh(armGeo, outfitMat);
    armL.position.set(-0.26, 0.96, 0);
    armL.rotation.z = 0.08;
    g.add(armL);
    const armR = new THREE.Mesh(armGeo, outfitMat);
    armR.position.set(0.26, 0.96, 0);
    armR.rotation.z = -0.08;
    g.add(armR);

    const head = new THREE.Mesh(headGeo, skinMat);
    head.position.set(0, 1.48, 0);
    head.castShadow = true;
    g.add(head);

    rigs.push({
      group: g,
      head,
      armR,
      armL,
      legL,
      legR,
      baseX: p.x,
      baseY: p.y,
      baseZ: p.z,
      baseRotY: p.rotY,
      phase: idx * 1.15,
      role: p.role,
      patrolEndX: p.patrolEndX,
      patrolEndZ: p.patrolEndZ,
    });
  });

  return rigs;
}

export function buildKarachiVehiclesAndStreetLife(
  ctx: VehicleAndCivilianBuildContext,
): {
  updateCivilians: (timeSec: number) => void;
  updateTraffic: (dt: number, actorPositions?: readonly { x: number; z: number }[]) => void;
  trafficWaypoints: readonly { x: number; z: number }[];
} {
  // 1. Static Parked Karachi Street Fleet (cleanly tucked on curbside bays, clear of moving traffic lanes!)
  const pTalpurW1 = talpurToWorld(47.0, -4.4);
  const pTalpurE1 = talpurToWorld(35.0, 4.3);
  const pTalpurE2 = talpurToWorld(4.0, 4.2);
  const pEmpFoot1 = empressLocalToWorld(-12.5, 42.0);
  const pEmpFoot2 = empressLocalToWorld(15.5, 46.5);
  const pEmpNorth = empressLocalToWorld(-2.0, -35.5);

  buildCngRickshaw(ctx, 'veh_rickshaw_talpur_p1', pTalpurE1.x, pTalpurE1.z, TALPUR_FRONT_YAW - Math.PI * 0.5);
  buildCngRickshaw(ctx, 'veh_rickshaw_emp_south', pEmpFoot1.x, pEmpFoot1.z, EMPRESS_WORLD_TRANSFORM.yawRad - 0.15);
  buildCngRickshaw(ctx, 'veh_rickshaw_emp_north', pEmpNorth.x, pEmpNorth.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.5);

  buildSuzukiPickup(ctx, 'veh_ravi_talpur_p1', pTalpurW1.x, pTalpurW1.z, TALPUR_FRONT_YAW - Math.PI * 0.5, ctx.mats.vehicleWhiteMat);
  buildSuzukiPickup(ctx, 'veh_ravi_emp_south', pEmpFoot2.x, pEmpFoot2.z, EMPRESS_WORLD_TRANSFORM.yawRad + 0.4, ctx.mats.vehicleSilverMat);

  buildKarachiMinibus(ctx, 'veh_minibus_shahrah', 72.0, 32.0, 2.13);
  buildKarachiMinibus(ctx, 'veh_minibus_mansfield', 86.0, -44.0, -0.46);

  buildSedanOrHatchback(ctx, 'veh_sedan_talpur_e', pTalpurE2.x, pTalpurE2.z, TALPUR_FRONT_YAW + Math.PI * 0.5, ctx.mats.vehicleBlueMat, false);
  buildSedanOrHatchback(ctx, 'veh_hatch_shahrah', -8.0, 82.0, -1.08, ctx.mats.vehicleSilverMat, true);
  buildSedanOrHatchback(ctx, 'veh_sedan_depot', -54.0, 32.0, 0.48, ctx.mats.vehicleMaroonMat, false);

  const moto1 = talpurToWorld(29.5, 4.4);
  const moto2 = talpurToWorld(31.2, 4.4);
  const moto3 = empressLocalToWorld(27.0, 30.0);
  buildParkedMotorcycle(ctx, moto1.x, moto1.z, 1.05, ctx.mats.awningCrimson);
  buildParkedMotorcycle(ctx, moto2.x, moto2.z, 1.15, ctx.mats.wroughtIron);
  buildParkedMotorcycle(ctx, moto3.x, moto3.z, -0.9, ctx.mats.vehicleBlueMat);

  // 2. Moving Street Traffic along closed real-OSM Saddar perimeter loop:
  //    - 1 Moving CNG Auto-Rickshaw (starting just west of Talpur Chowk heading East across Talpur Chowk)
  //    - 1 Moving Suzuki Ravi Cargo Pickup (starting on Empress North St heading WSW onto Depot Lines)
  const loopMeta = buildClosedLoopMeta(KARACHI_TRAFFIC_LOOP);
  const rickshawStartDist = loopMeta.totalLen * 0.115;
  const raviStartDist = loopMeta.totalLen * 0.54;

  const rickStartPose = sampleClosedLoop(loopMeta.segments, loopMeta.totalLen, rickshawStartDist);
  const raviStartPose = sampleClosedLoop(loopMeta.segments, loopMeta.totalLen, raviStartDist);

  const dynRickshaw = buildCngRickshaw(
    ctx,
    'veh_traffic_cng_rickshaw',
    rickStartPose.x,
    rickStartPose.z,
    rickStartPose.yaw,
    true,
  );
  dynRickshaw.collider.isDynamic = true;
  const dynRavi = buildSuzukiPickup(
    ctx,
    'veh_traffic_ravi_pickup',
    raviStartPose.x,
    raviStartPose.z,
    raviStartPose.yaw,
    ctx.mats.vehicleWhiteMat,
    true,
  );
  dynRavi.collider.isDynamic = true;

  const trafficUnits: MovingTrafficUnit[] = [
    {
      id: 'traffic_cng_rickshaw',
      collider: dynRickshaw.collider,
      group: dynRickshaw.group,
      wheels: dynRickshaw.wheels,
      halfW: 0.69,
      halfD: 1.35,
      height: 1.72,
      distanceM: rickshawStartDist,
      baseSpeedMps: 7.2,
      currentSpeedMps: 7.2,
      isBraking: false,
    },
    {
      id: 'traffic_ravi_pickup',
      collider: dynRavi.collider,
      group: dynRavi.group,
      wheels: dynRavi.wheels,
      halfW: 0.76,
      halfD: 1.725,
      height: 1.72,
      distanceM: raviStartDist,
      baseSpeedMps: 6.2,
      currentSpeedMps: 6.2,
      isBraking: false,
    },
  ];

  const updateTraffic = (dt: number, actorPositions: readonly { x: number; z: number }[] = []) => {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    for (let i = 0; i < trafficUnits.length; i++) {
      const unit = trafficUnits[i];
      const curX = unit.group.position.x;
      const curZ = unit.group.position.z;
      const fwdX = Math.sin(unit.group.rotation.y);
      const fwdZ = Math.cos(unit.group.rotation.y);

      let nearestAheadDist = Infinity;
      for (let a = 0; a < actorPositions.length; a++) {
        const actor = actorPositions[a];
        const dx = actor.x - curX;
        const dz = actor.z - curZ;
        const dist = Math.hypot(dx, dz);
        const dot = dx * fwdX + dz * fwdZ;
        const lateral = Math.abs(-dx * fwdZ + dz * fwdX);
        if (dot > -1.0 && lateral < 3.4 && dist < nearestAheadDist) {
          nearestAheadDist = dist;
        }
      }

      // Yield cleanly if another traffic unit is directly ahead in lane
      for (let j = 0; j < trafficUnits.length; j++) {
        if (i === j) continue;
        const other = trafficUnits[j];
        const dx = other.group.position.x - curX;
        const dz = other.group.position.z - curZ;
        const dist = Math.hypot(dx, dz);
        const dot = dx * fwdX + dz * fwdZ;
        if (dot > 0 && dist < nearestAheadDist) {
          nearestAheadDist = dist;
        }
      }

      unit.isBraking = stepTrafficBrakeState(unit.isBraking, nearestAheadDist);
      const targetSpeed = unit.isBraking ? 0 : unit.baseSpeedMps;
      unit.currentSpeedMps = THREE.MathUtils.damp(unit.currentSpeedMps, targetSpeed, unit.isBraking ? 6.5 : 3.2, safeDt);

      const stepDist = unit.currentSpeedMps * safeDt;
      unit.distanceM = (unit.distanceM + stepDist) % loopMeta.totalLen;
      const pose = sampleClosedLoop(loopMeta.segments, loopMeta.totalLen, unit.distanceM);

      unit.group.position.set(pose.x, 0, pose.z);
      // Smooth yaw blend around corners
      let yawDiff = pose.yaw - unit.group.rotation.y;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      unit.group.rotation.y += yawDiff * Math.min(1, safeDt * 7.5);

      const wheelRoll = stepDist / 0.26;
      for (let w = 0; w < unit.wheels.length; w++) {
        unit.wheels[w].rotation.x += wheelRoll;
      }

      const bounds = computeRotatedObbBounds(
        pose.x,
        0,
        unit.height,
        pose.z,
        0,
        0,
        unit.halfW,
        unit.halfD,
        unit.group.rotation.y,
      );
      unit.collider.obb = bounds.obb;
      unit.collider.minX = bounds.minX;
      unit.collider.maxX = bounds.maxX;
      unit.collider.minZ = bounds.minZ;
      unit.collider.maxZ = bounds.maxZ;
    }
  };

  // 3. Multi-State Articulated Safe-Zone Civilians
  const civilians = buildSafeZoneCivilians(ctx);
  const updateCivilians = (timeSec: number) => {
    for (let i = 0; i < civilians.length; i++) {
      const c = civilians[i];
      if (c.role === 'pedestrian_patrol' && c.patrolEndX !== undefined && c.patrolEndZ !== undefined) {
        const cycle = (timeSec * 0.085 + c.phase) % 2;
        const forward = cycle <= 1;
        const u = forward ? cycle : 2 - cycle;
        const wx = c.baseX + (c.patrolEndX - c.baseX) * u;
        const wz = c.baseZ + (c.patrolEndZ - c.baseZ) * u;
        c.group.position.set(wx, c.baseY, wz);
        const dirYaw = Math.atan2(c.patrolEndX - c.baseX, c.patrolEndZ - c.baseZ);
        c.group.rotation.y = forward ? dirYaw : dirYaw + Math.PI;
        const stride = Math.sin(timeSec * 5.2 + c.phase);
        c.legL.rotation.x = stride * 0.34;
        c.legR.rotation.x = -stride * 0.34;
        c.armL.rotation.x = -stride * 0.26;
        c.armR.rotation.x = stride * 0.26;
        c.head.rotation.y = Math.sin(timeSec * 1.1) * 0.14;
      } else if (c.role === 'chai_attendant') {
        c.head.rotation.y = Math.sin(timeSec * 1.1 + c.phase) * 0.3;
        c.armR.rotation.x = -0.35 + Math.sin(timeSec * 2.6 + c.phase) * 0.18;
        c.armL.rotation.x = -0.22 + Math.cos(timeSec * 2.2) * 0.12;
      } else if (c.role === 'vendor') {
        c.head.rotation.y = Math.sin(timeSec * 1.4 + c.phase) * 0.28;
        c.armR.rotation.x = -0.2 + Math.sin(timeSec * 2.1 + c.phase) * 0.24;
      } else if (c.role === 'curb_commuter') {
        c.head.rotation.y = Math.sin(timeSec * 0.8 + c.phase) * 0.42;
        c.group.rotation.y = c.baseRotY + Math.sin(timeSec * 0.35) * 0.1;
      } else {
        // conversation pair
        c.head.rotation.y = Math.sin(timeSec * 1.5 + c.phase) * 0.22;
        c.armR.rotation.x = -0.18 + Math.sin(timeSec * 2.3 + c.phase) * 0.16;
        c.group.rotation.y = c.baseRotY + Math.sin(timeSec * 0.45 + c.phase) * 0.08;
      }
    }
  };

  return {
    updateCivilians,
    updateTraffic,
    trafficWaypoints: KARACHI_TRAFFIC_LOOP,
  };
}
