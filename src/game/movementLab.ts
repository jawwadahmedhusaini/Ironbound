import * as THREE from 'three';
import { StaticWorldBVH } from './bvhRaycast';
import { computeRotatedObbBounds, registerStaticBvh, unregisterStaticBvh } from './physics';
import type { LevelData } from './level';
import type { PbrAssetLibrary } from './assetLoader';
import type { MaterialLibrary } from './textures';
import type { ColliderBox, ColliderSlope, CoverNode, SurfaceMaterial } from './types';

export interface MovementLabStation {
  id: string;
  label: string;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export const MOVEMENT_LAB_STATIONS: readonly MovementLabStation[] = [
  { id: '01_walk_pad', label: '01 Flat Walk Pad', x: 0, y: 0, z: 0, yaw: 0 },
  { id: '02_sprint_runway', label: '02 60m Sprint Runway', x: -26, y: 0, z: 26, yaw: 0 },
  { id: '03_stairs', label: '03 Multi-Height Stairs', x: 23, y: 0, z: -8, yaw: 0 },
  { id: '04_ramps_up', label: '04 Upward Ramps (13.5°/28°/52°)', x: 0, y: 0, z: -27, yaw: 0 },
  { id: '05_ramp_down', label: '05 Downward Ramp', x: 18, y: 3.0, z: -33, yaw: 0 },
  { id: '06_corridor', label: '06 Narrow Corridor (1.15m)', x: -46, y: 0, z: 9, yaw: 0 },
  { id: '07_doorway', label: '07 Doorway & Low Lintel', x: -46, y: 0, z: -15, yaw: 0 },
  { id: '08_corners', label: '08 90° & 45° Corners', x: 42, y: 0, z: 10, yaw: -Math.PI / 2 },
  { id: '09_low_obstacles', label: '09 Curb (0.35m) & Vault (0.85m)', x: 0, y: 0, z: 13, yaw: Math.PI },
  { id: '10_walls', label: '10 High Block / Wall / 0.12m Thin', x: 25, y: 0, z: 14, yaw: Math.PI },
  { id: '11_material_pads', label: '11 Material Pads', x: 0, y: 0, z: 30, yaw: Math.PI },
  { id: '12_drop_tower', label: '12 Jump Platforms & 3.2m Drop', x: -42, y: 0, z: 34, yaw: Math.PI / 2 },
] as const;

function createGridTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#3c434d';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle speckle texture
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  for (let i = 0; i < 600; i++) {
    const x = (i * 97) % 512;
    const y = (i * 53) % 512;
    ctx.fillRect(x, y, 2, 2);
  }

  // 1m grid over 4m tile (128px = 1m)
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 4; i++) {
    const p = i * 128;
    ctx.beginPath();
    ctx.moveTo(p, 0);
    ctx.lineTo(p, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(512, p);
    ctx.stroke();
  }

  // 4m major border
  ctx.strokeStyle = 'rgba(224,138,46,0.34)';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 508, 508);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(45, 45);
  return tex;
}

function createSignTexture(title: string, subtitle: string, accentHex = '#e08a2e'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#111824';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 500, 180);
  ctx.fillStyle = accentHex;
  ctx.fillRect(6, 6, 500, 34);

  ctx.fillStyle = '#0c1016';
  ctx.font = 'bold 21px monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('IRONBOUND // MOVEMENT LAB', 20, 24);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText(title, 20, 92);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '22px monospace';
  ctx.fillText(subtitle, 20, 142);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createWedgeGeometry(
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  lowY: number,
  highY: number,
  dir: 1 | -1,
  baseY = 0,
): THREE.BufferGeometry {
  // Bottom sits at baseY; top slopes along Z:
  // dir === 1 => z = minZ has lowY, z = maxZ has highY
  // dir === -1 => z = maxZ has lowY, z = minZ has highY
  const yAtMinZ = dir === 1 ? lowY : highY;
  const yAtMaxZ = dir === 1 ? highY : lowY;

  const p0 = [minX, baseY, minZ];
  const p1 = [maxX, baseY, minZ];
  const p2 = [maxX, baseY, maxZ];
  const p3 = [minX, baseY, maxZ];
  const p4 = [minX, yAtMinZ, minZ];
  const p5 = [maxX, yAtMinZ, minZ];
  const p6 = [maxX, yAtMaxZ, maxZ];
  const p7 = [minX, yAtMaxZ, maxZ];

  const verts: number[] = [];
  const pushTri = (a: number[], b: number[], c: number[]) => {
    verts.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (a: number[], b: number[], c: number[], d: number[]) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  // Top sloped face (counter-clockwise outward normal +Y)
  pushQuad(p4, p7, p6, p5);
  // Bottom face
  pushQuad(p0, p1, p2, p3);
  // Left face (minX)
  pushQuad(p0, p3, p7, p4);
  // Right face (maxX)
  pushQuad(p1, p5, p6, p2);
  // North face (minZ)
  if (yAtMinZ > baseY + 1e-4) {
    pushQuad(p0, p4, p5, p1);
  }
  // South face (maxZ)
  if (yAtMaxZ > baseY + 1e-4) {
    pushQuad(p3, p2, p6, p7);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

export function buildMovementLabLevel(scene: THREE.Scene, mats: MaterialLibrary): LevelData {
  const root = new THREE.Group();
  scene.add(root);

  const ownedGeometries = new Set<THREE.BufferGeometry>();
  const ownedMaterials = new Set<THREE.Material>();
  const ownedTextures = new Set<THREE.Texture>();
  const colliders: ColliderBox[] = [];
  const coverNodes: CoverNode[] = [];
  let colIdx = 0;

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    ownedGeometries.add(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    ownedMaterials.add(m);
    return m;
  };

  const gridTex = createGridTexture();
  ownedTextures.add(gridTex);

  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: gridTex,
      roughness: 0.85,
      metalness: 0.08,
    }),
  );
  const blockConcreteMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x76808c, roughness: 0.88, metalness: 0.06 }),
  );
  const darkSteelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b4450, roughness: 0.42, metalness: 0.65 }),
  );
  const woodMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x8f663e, roughness: 0.84, metalness: 0.04 }),
  );
  const dirtMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x6f5a44, roughness: 0.96, metalness: 0.0 }),
  );
  const amberTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xe08a2e, roughness: 0.55, metalness: 0.2 }),
  );
  const redSteepMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb93838, roughness: 0.72, metalness: 0.1 }),
  );
  const tealRampMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2e7d8a, roughness: 0.75, metalness: 0.12 }),
  );
  const greenRampMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x3b8a5a, roughness: 0.75, metalness: 0.12 }),
  );
  const runwayStripMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x222933, roughness: 0.82, metalness: 0.08 }),
  );

  // Main 180m x 180m ground plane
  const groundGeo = trackGeo(new THREE.BoxGeometry(180, 0.2, 180));
  const groundMesh = new THREE.Mesh(groundGeo, floorMat);
  groundMesh.position.set(0, -0.1, 0);
  groundMesh.receiveShadow = true;
  root.add(groundMesh);

  const addBox = (
    cx: number,
    minY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    material: SurfaceMaterial,
    meshMat: THREE.Material,
  ): ColliderBox => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, meshMat);
    mesh.position.set(cx, minY + h * 0.5, cz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);

    const col: ColliderBox = {
      id: `lab_${++colIdx}`,
      minX: cx - w * 0.5,
      maxX: cx + w * 0.5,
      minY,
      maxY: minY + h,
      minZ: cz - d * 0.5,
      maxZ: cz + d * 0.5,
      material,
      blocksMovement: true,
      blocksBullets: true,
    };
    colliders.push(col);
    return col;
  };

  const addObbWall = (
    cx: number,
    minY: number,
    cz: number,
    w: number,
    h: number,
    d: number,
    yawRad: number,
    material: SurfaceMaterial,
    meshMat: THREE.Material,
  ): ColliderBox => {
    const geo = trackGeo(new THREE.BoxGeometry(w, h, d));
    const mesh = new THREE.Mesh(geo, meshMat);
    mesh.position.set(cx, minY + h * 0.5, cz);
    mesh.rotation.y = yawRad;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);

    const bounds = computeRotatedObbBounds(
      cx,
      minY,
      minY + h,
      cz,
      0,
      0,
      w * 0.5,
      d * 0.5,
      yawRad,
    );
    const col: ColliderBox = {
      id: `lab_obb_${++colIdx}`,
      minX: bounds.minX,
      maxX: bounds.maxX,
      minY: bounds.minY,
      maxY: bounds.maxY,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
      obb: bounds.obb,
      material,
      blocksMovement: true,
      blocksBullets: true,
    };
    colliders.push(col);
    return col;
  };

  const addSlopeRamp = (
    cx: number,
    minZ: number,
    maxZ: number,
    width: number,
    lowY: number,
    highY: number,
    dir: 1 | -1,
    material: SurfaceMaterial,
    meshMat: THREE.Material,
  ): ColliderBox => {
    const minX = cx - width * 0.5;
    const maxX = cx + width * 0.5;
    const baseY = Math.min(lowY, 0);
    const geo = trackGeo(
      createWedgeGeometry(minX, maxX, minZ, maxZ, lowY, highY, dir, baseY),
    );
    const mesh = new THREE.Mesh(geo, meshMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);

    const slope: ColliderSlope = {
      axis: 'z',
      dir,
      lowY,
      highY,
    };
    const col: ColliderBox = {
      id: `lab_ramp_${++colIdx}`,
      minX,
      maxX,
      minY: baseY,
      maxY: highY,
      minZ,
      maxZ,
      material,
      blocksMovement: true,
      blocksBullets: true,
      slope,
    };
    colliders.push(col);
    return col;
  };

  const addPlacard = (x: number, y: number, z: number, yaw: number, title: string, subtitle: string, accent = '#e08a2e') => {
    const tex = createSignTexture(title, subtitle, accent);
    ownedTextures.add(tex);
    const mat = trackMat(new THREE.MeshBasicMaterial({ map: tex }));
    const board = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(3.2, 1.2)), mat);
    board.position.set(x, y + 1.5, z);
    board.rotation.y = yaw;
    root.add(board);

    const post = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.12, y + 1.5, 0.12)), darkSteelMat);
    post.position.set(x, (y + 1.5) * 0.5, z);
    root.add(post);
  };

  // Perimeter Boundary Walls (+/-90m)
  addBox(0, 0, -90, 180, 4.0, 1.2, 'concrete', blockConcreteMat);
  addBox(0, 0, 90, 180, 4.0, 1.2, 'concrete', blockConcreteMat);
  addBox(-90, 0, 0, 1.2, 4.0, 180, 'concrete', blockConcreteMat);
  addBox(90, 0, 0, 1.2, 4.0, 180, 'concrete', blockConcreteMat);

  // =========================================================================
  // STATION 01: FLAT WALK PAD & CALIBRATION MARKERS (center around 0,0,0)
  // =========================================================================
  const padHighlight = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(14, 14)),
    trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xe08a2e,
        wireframe: true,
        transparent: true,
        opacity: 0.22,
      }),
    ),
  );
  padHighlight.rotation.x = -Math.PI * 0.5;
  padHighlight.position.set(0, 0.012, -2);
  root.add(padHighlight);
  addPlacard(0, 0, -10.5, 0, '01 FLAT WALK PAD', 'Spawn (0,0,0) · Walk / Strafe / Zero Idle Drift');

  // =========================================================================
  // STATION 02: 60M SPRINT RUNWAY (x = -26, z = 28 -> -34)
  // =========================================================================
  const runwayMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.2, 0.02, 64)), runwayStripMat);
  runwayMesh.position.set(-26, 0.01, -3);
  runwayMesh.receiveShadow = true;
  root.add(runwayMesh);
  for (let m = 0; m <= 60; m += 10) {
    const marker = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(7.2, 0.025, 0.18)), amberTrimMat);
    marker.position.set(-26, 0.015, 26 - m);
    root.add(marker);
  }
  addPlacard(-26, 0, 29, 0, '02 60M SPRINT RUNWAY', '0m -> 60m North (-Z) · 7.45 m/s Target');

  // =========================================================================
  // STATION 03: MULTI-HEIGHT STAIRCASES (x = 16, 23, 30; ascending toward -Z)
  // =========================================================================
  const buildStaircase = (
    cx: number,
    startZ: number,
    width: number,
    steps: number,
    riserH: number,
    treadD: number,
    mat: THREE.Material,
  ) => {
    for (let i = 0; i < steps; i++) {
      const h = (i + 1) * riserH;
      const cz = startZ - (i + 0.5) * treadD;
      addBox(cx, 0, cz, width, h, treadD, 'concrete', mat);
    }
    const topH = steps * riserH;
    const deckStartZ = startZ - steps * treadD;
    addBox(cx, 0, deckStartZ - 1.5, width, topH, 3.0, 'concrete', mat);
  };

  buildStaircase(16, -12, 3.4, 14, 0.12, 0.4, blockConcreteMat);
  addPlacard(13.6, 0, -11.0, 0, '03A STAIRS 0.12M', '14 steps x 0.12m riser / 0.40m tread');

  buildStaircase(23, -12, 3.4, 10, 0.2, 0.36, blockConcreteMat);
  addPlacard(20.6, 0, -11.0, 0, '03B STAIRS 0.20M', '10 steps x 0.20m riser / 0.36m tread');

  buildStaircase(30, -12, 3.4, 6, 0.34, 0.45, amberTrimMat);
  addPlacard(33.0, 0, -11.0, 0, '03C STAIRS 0.34M', '6 steps x 0.34m riser (Near Step-Up Max)');

  // =========================================================================
  // STATION 04: UPWARD RAMPS (13.5 deg, 28 deg, 52 deg steep block/slide)
  // =========================================================================
  addSlopeRamp(-8, -44, -32, 4.0, 0, 2.88, -1, 'concrete', greenRampMat);
  addBox(-8, 0, -46.5, 4.0, 2.88, 5.0, 'concrete', blockConcreteMat);
  addPlacard(-11.8, 0, -32.2, 0, '04A RAMP 13.5 DEG', 'Walkable Smooth Climb & Descent');

  addSlopeRamp(0, -40, -32, 4.0, 0, 4.25, -1, 'concrete', tealRampMat);
  addBox(0, 0, -43.0, 4.0, 4.25, 6.0, 'concrete', blockConcreteMat);
  addPlacard(-3.8, 0, -32.2, 0, '04B RAMP 28.0 DEG', 'Moderate Walkable Slope (< 45 deg)', '#38bdf8');

  addSlopeRamp(8, -36, -32, 4.0, 0, 5.12, -1, 'concrete', redSteepMat);
  addBox(8, 0, -38.5, 4.0, 5.12, 5.0, 'concrete', blockConcreteMat);
  addPlacard(11.8, 0, -32.2, 0, '04C STEEP 52.0 DEG', 'Unwalkable Slope (> 45 deg) -> Slide', '#ef4444');

  // =========================================================================
  // STATION 05: DOWNWARD RAMP (Start on y = 3.0m deck at z = -34, slope down toward -Z)
  // =========================================================================
  addBox(18, 0, -33.5, 4.0, 3.0, 4.0, 'concrete', blockConcreteMat);
  addSlopeRamp(18, -47.5, -35.5, 4.0, 0, 3.0, 1, 'concrete', tealRampMat);
  buildStaircase(22.2, -26, 2.6, 15, 0.2, 0.36, blockConcreteMat); // entry stairs to deck
  addPlacard(18, 3.0, -34.0, 0, '05 DOWNWARD RAMP', '14 deg Descent · Ground Contact Snap Check', '#38bdf8');

  // =========================================================================
  // STATION 06: NARROW CORRIDOR (1.15m clear gap between walls, x = -46)
  // =========================================================================
  addBox(-46.875, 0, -2, 0.6, 2.6, 16, 'concrete', blockConcreteMat);
  addBox(-45.125, 0, -2, 0.6, 2.6, 16, 'concrete', blockConcreteMat);
  // Check exact gap: (-45.125 - 0.3) - (-46.875 + 0.3) = -45.425 - (-46.575) = 1.15m!
  addBox(-46.0, 2.6, -2, 2.35, 0.35, 16, 'concrete', darkSteelMat);
  addPlacard(-46, 0, 7.5, 0, '06 NARROW CORRIDOR', '1.15m Clear Width (0.84m Capsule Diameter)');

  // =========================================================================
  // STATION 07: NARROW DOORWAY (1.25m x 2.40m) + CROUCH LINTEL (1.30m)
  // =========================================================================
  // Doorway centered at (-46, 0, -20): Left jamb -48.625..-46.625, right jamb -45.375..-43.375 -> 1.25m opening
  addBox(-47.625, 0, -20, 2.0, 3.4, 0.6, 'concrete', blockConcreteMat);
  addBox(-44.375, 0, -20, 2.0, 3.4, 0.6, 'concrete', blockConcreteMat);
  addBox(-46.0, 2.4, -20, 1.25, 1.0, 0.6, 'concrete', amberTrimMat);
  addPlacard(-46, 0, -18.0, 0, '07A DOORWAY 1.25M', '1.25m W x 2.40m H Clear Opening');

  // Low crouch lintel at (-53.5, 0, -20): 2.0m wide passage with overhead beam at y = 1.30m..2.8m
  addBox(-55.0, 0, -20, 1.0, 2.8, 2.4, 'concrete', blockConcreteMat);
  addBox(-52.0, 0, -20, 1.0, 2.8, 2.4, 'concrete', blockConcreteMat);
  addBox(-53.5, 1.3, -20, 2.0, 1.5, 2.4, 'metal', darkSteelMat);
  addPlacard(-53.5, 0, -18.0, 0, '07B LOW LINTEL 1.30M', 'Blocks Stand (1.82m) · Crouch Passes (1.12m)');

  // =========================================================================
  // STATION 08: CORNERS (90 DEG + 45 DEG ROTATED OBB)
  // =========================================================================
  // 08A 90-degree L-pocket at (48, 4)
  addBox(48, 0, 4, 6.0, 2.8, 0.6, 'concrete', blockConcreteMat);
  addBox(50.7, 0, 7, 0.6, 2.8, 6.0, 'concrete', blockConcreteMat);
  addPlacard(46.5, 0, 7.5, -Math.PI * 0.5, '08A 90 DEG CORNER', 'Inside & Outside Sliding Depenetration');

  // 08B 45-degree rotated OBB V-wedge at (54, 16)
  addObbWall(52.5, 0, 15.0, 5.0, 2.8, 0.6, Math.PI * 0.25, 'concrete', amberTrimMat);
  addObbWall(52.5, 0, 18.5, 5.0, 2.8, 0.6, -Math.PI * 0.25, 'concrete', amberTrimMat);
  addPlacard(47.0, 0, 16.5, -Math.PI * 0.5, '08B 45 DEG CORNER', 'Angled OBB Wall Contact Slide');

  // =========================================================================
  // STATION 09: LOW OBSTACLES (0.35m Steppable Curb + 0.85m Vault Barrier)
  // =========================================================================
  addBox(-5.0, 0, 18.0, 5.0, 0.35, 1.0, 'concrete', greenRampMat);
  addPlacard(-5.0, 0, 16.5, Math.PI, '09A CURB 0.35M', 'Steppable (< 0.44m Max Step-Up)');

  addBox(5.0, 0, 18.0, 5.0, 0.85, 0.55, 'concrete', amberTrimMat);
  addPlacard(5.0, 0, 16.5, Math.PI, '09B BARRIER 0.85M', 'Non-Steppable · Vault / Jumpable');

  // =========================================================================
  // STATION 10: HIGH BLOCK (0.58m), SOLID WALL (2.6m), THIN ANTI-TUNNEL WALL (0.12m)
  // =========================================================================
  addBox(17.5, 0, 20.0, 4.5, 0.58, 1.2, 'concrete', redSteepMat);
  addPlacard(17.5, 0.6, 20.0, Math.PI, '10A HIGH BLOCK 0.58M', 'Blocks Walk Step-Up (> 0.44m) · Must Jump');

  addBox(24.5, 0, 20.0, 5.0, 2.6, 0.8, 'concrete', blockConcreteMat);
  addPlacard(24.5, 2.6, 20.0, Math.PI, '10B SOLID WALL 2.6M', 'Zero Wall Clipping · Zero Footstep Spam');

  addBox(32.0, 0, 20.0, 5.5, 2.6, 0.12, 'metal', darkSteelMat);
  addPlacard(32.0, 2.6, 20.0, Math.PI, '10C THIN WALL 0.12M', 'Swept Micro-Step Anti-Tunnel Test');

  // =========================================================================
  // STATION 11: MULTI-MATERIAL SURFACE PADS (Concrete / Metal / Wood / Dirt)
  // =========================================================================
  addBox(-11.25, 0, 36.0, 6.0, 0.04, 6.0, 'concrete', blockConcreteMat);
  addPlacard(-11.25, 0, 32.5, Math.PI, '11A CONCRETE PAD', 'Material: concrete');

  addBox(-3.75, 0, 36.0, 6.0, 0.04, 6.0, 'metal', darkSteelMat);
  addPlacard(-3.75, 0, 32.5, Math.PI, '11B METAL PAD', 'Material: metal');

  addBox(3.75, 0, 36.0, 6.0, 0.04, 6.0, 'wood', woodMat);
  addPlacard(3.75, 0, 32.5, Math.PI, '11C WOOD PAD', 'Material: wood');

  addBox(11.25, 0, 36.0, 6.0, 0.04, 6.0, 'dirt', dirtMat);
  addPlacard(11.25, 0, 32.5, Math.PI, '11D DIRT PAD', 'Material: dirt');

  // =========================================================================
  // STATION 12: STEPPED JUMP PLATFORMS, CEILING HEAD-BONK & 3.2M DROP TOWER
  // =========================================================================
  // Ascending jump blocks along X = -44..-56 at Z = 34
  addBox(-44.0, 0, 34.0, 2.8, 0.65, 2.8, 'concrete', tealRampMat);
  addBox(-48.4, 0, 34.0, 2.8, 1.25, 2.8, 'concrete', tealRampMat);
  addBox(-52.8, 0, 34.0, 2.8, 1.9, 2.8, 'concrete', tealRampMat);
  addBox(-57.2, 0, 34.0, 2.8, 2.55, 2.8, 'concrete', amberTrimMat);
  addPlacard(-41.0, 0, 31.2, Math.PI, '12A JUMP PLATFORMS', 'Heights: 0.65m / 1.25m / 1.90m / 2.55m');

  // 3.2m Drop Tower with staircase access + Drop Pad below
  addBox(-50.0, 0, 43.0, 4.4, 3.2, 4.4, 'metal', darkSteelMat);
  buildStaircase(-45.2, 47.0, 2.8, 16, 0.2, 0.36, blockConcreteMat);
  addPlacard(-50.0, 3.2, 41.2, Math.PI, '12B 3.2M DROP TOWER', 'Test Drop Impact Dip & Landing SFX');

  // Ceiling head-bonk test frame at (-36, 0, 34): overhang height y = 2.15m
  addBox(-37.8, 0, 34.0, 0.6, 3.2, 3.0, 'concrete', blockConcreteMat);
  addBox(-34.2, 0, 34.0, 0.6, 3.2, 3.0, 'concrete', blockConcreteMat);
  addBox(-36.0, 2.15, 34.0, 4.2, 0.45, 3.0, 'metal', redSteepMat);
  addPlacard(-36.0, 0, 31.2, Math.PI, '12C CEILING BONK 2.15M', 'Jump Clamps velY <= 0 Against Ceiling');

  // Register BVH so weapon fire / TPS camera arm / LOS work seamlessly in Lab
  const staticBvh = new StaticWorldBVH(colliders);
  registerStaticBvh(colliders, staticBvh);

  // Required LevelData telemetry stubs (hidden from player)
  const commsScreenMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1a2634 }));
  const commsBeaconMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.1, 0.1, 0.1)), commsScreenMat);
  commsBeaconMesh.visible = false;
  const evacRingMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8 }));
  const evacBeaconMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0 }));
  const quartermasterMesh = new THREE.Group();
  quartermasterMesh.visible = false;

  void mats;

  return {
    colliders,
    coverNodes,
    destructibles: [],
    doors: [],
    pickups: [],
    instancedPropCount: 0,
    propDensityPer10Sqm: 0,
    bvhTriangles: staticBvh.triangleCount,
    staticMergedBatches: 0,
    originalStaticMeshes: 0,
    commsTerminalPos: new THREE.Vector3(0, -100, 0),
    commsScreenMat,
    commsBeaconMesh,
    evacPadPos: new THREE.Vector3(0, -100, 0),
    evacRingMat,
    evacBeaconMat,
    quartermasterPos: new THREE.Vector3(0, -100, 0),
    quartermasterMesh,
    setExtractionChopperState: () => {},
    updateDynamicProps: () => {},
    upgradePropsWithPbrAssets: (_assets: PbrAssetLibrary) => {},
    dispose: () => {
      unregisterStaticBvh(colliders);
      staticBvh.dispose();
      scene.remove(root);
      ownedGeometries.forEach((g) => g.dispose());
      ownedGeometries.clear();
      ownedMaterials.forEach((m) => m.dispose());
      ownedMaterials.clear();
      ownedTextures.forEach((t) => t.dispose());
      ownedTextures.clear();
    },
  };
}
