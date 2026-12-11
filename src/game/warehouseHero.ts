import * as THREE from 'three';
import type { ColliderBox, CoverNode, SurfaceMaterial } from './types';
import type { MaterialLibrary } from './textures';
import { applyBoxUVs } from './models';

export type AddBoxColliderFn = (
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
) => ColliderBox;

export interface HeroBuildContext {
  staticWorldGroup: THREE.Group;
  levelRoot: THREE.Group;
  mats: MaterialLibrary;
  ownedGeometries: Set<THREE.BufferGeometry>;
  ownedMaterials: Set<THREE.Material>;
  colliders: ColliderBox[];
  coverNodes: CoverNode[];
  addBoxCollider: AddBoxColliderFn;
  nextId: (prefix: string) => string;
  stripeMat: THREE.MeshStandardMaterial;
  makeAoBoxGeo: (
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
  ) => THREE.BufferGeometry;
}

function addTexturedBox(
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  uvScale = 0.35,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  applyBoxUVs(geo, uvScale);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  parent.add(mesh);
  return mesh;
}

/**
 * Places a 2x2 UV-cropped signage plate sharing `mats.signageAtlasMat` (merges into 1 draw call).
 * Three.js CanvasTexture uses flipY=true, so row=0 (top half of canvas) maps to v=[0.5, 1.0].
 */
function addAtlasSign(
  parent: THREE.Object3D,
  mats: MaterialLibrary,
  x: number,
  y: number,
  z: number,
  rotY: number,
  w: number,
  h: number,
  col: 0 | 1,
  row: 0 | 1,
): void {
  const grp = new THREE.Group();
  grp.position.set(x, y, z);
  grp.rotation.y = rotY;

  addTexturedBox(grp, w + 0.1, h + 0.08, 0.04, mats.gunMetalDark, 0, 0, -0.02, 0.7, false, true);

  const faceGeo = new THREE.PlaneGeometry(w, h);
  const uv = faceGeo.attributes.uv;
  const pad = 0.008;
  const uMin = col * 0.5 + pad;
  const uMax = (col + 1) * 0.5 - pad;
  const vMin = (row === 0 ? 0.5 : 0.0) + pad;
  const vMax = (row === 0 ? 1.0 : 0.5) - pad;
  for (let i = 0; i < uv.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, uMin + u * (uMax - uMin), vMin + v * (vMax - vMin));
  }
  uv.needsUpdate = true;

  const face = new THREE.Mesh(faceGeo, mats.signageAtlasMat);
  face.position.z = 0.004;
  face.receiveShadow = true;
  grp.add(face);
  parent.add(grp);
}

/**
 * Articulated industrial CCTV security camera pod mounted on wall/parapet corners.
 */
export function addSecurityCameraPod(
  parent: THREE.Object3D,
  mats: MaterialLibrary,
  x: number,
  y: number,
  z: number,
  yaw: number,
  pitch = -0.34,
): void {
  const mount = new THREE.Group();
  mount.position.set(x, y, z);
  mount.rotation.y = yaw;

  addTexturedBox(mount, 0.14, 0.18, 0.06, mats.gunMetalDark, 0, 0, 0.03, 0.8, false);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.34, 6), mats.steelStructural);
  arm.rotation.x = Math.PI / 2;
  arm.position.set(0, -0.02, 0.18);
  mount.add(arm);

  const head = new THREE.Group();
  head.position.set(0, -0.04, 0.34);
  head.rotation.x = pitch;
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.28), mats.concreteTrim);
  head.add(body);
  addTexturedBox(head, 0.16, 0.04, 0.32, mats.polymer, 0, 0.065, 0.03, 0.9, false);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.04, 0.06, 8), mats.polymerKnurled);
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, -0.01, 0.15);
  head.add(lens);
  addTexturedBox(head, 0.025, 0.02, 0.02, mats.beaconGlow, 0.045, 0.02, 0.145, 1.0, false);

  mount.add(head);
  parent.add(mount);
}

/**
 * Builds the Hero East Warehouse interior & exterior architecture:
 * - Exterior concrete dado, corrugated steel upper cladding, steel pilasters & roof coping
 * - Rolling shutter hoods + exterior loading dock concrete aprons, bumpers & bollards
 * - Upgraded structural H-columns with base piers, 5 pitched Warren steel roof trusses
 * - Suspended HVAC main duct, cable trays, 6 industrial high-bay luminaires + volumetric cones
 * - Glazed Comms Relay Office partitions + interior server racks & equipment
 * - 12-part detailed industrial forklift carrying strapped pallet cargo
 * - 4 braced multi-tier pallet racks, perimeter workbenches, spill containment & rooftop HVAC units
 */
export function buildEastWarehouseHero(ctx: HeroBuildContext): void {
  const {
    staticWorldGroup,
    levelRoot,
    mats,
    colliders,
    coverNodes,
    addBoxCollider,
    nextId,
    stripeMat,
    makeAoBoxGeo,
  } = ctx;

  const whRoofY = 7.6;

  // -------------------------------------------------------------------------
  // 1. EXTERIOR CONCRETE DADO PLINTHS & CORRUGATED STEEL CLADDING PANELS
  // -------------------------------------------------------------------------
  // West Facade (x = 22.0 outer face) — gapped cleanly around Blast Door (z=-2.2..-0.2) & Window (z=3.5..10.5)
  for (const [cz, len] of [
    [-12.15, 19.7],
    [1.65, 3.6],
    [16.25, 11.5],
  ] as [number, number][]) {
    addTexturedBox(staticWorldGroup, 0.14, 1.38, len, mats.warehouseDado, 21.95, 0.69, cz, 0.36);
    addTexturedBox(staticWorldGroup, 0.12, 5.86, len, mats.warehouseCorrugated, 21.96, 4.32, cz, 0.28);
  }
  // West Window concrete apron + corrugated fascia above Blast Door & Window
  addTexturedBox(staticWorldGroup, 0.16, 1.15, 7.1, mats.warehouseDado, 21.94, 0.575, 7.0, 0.36);
  addTexturedBox(staticWorldGroup, 0.12, 4.25, 2.1, mats.warehouseCorrugated, 21.96, 5.12, -1.2, 0.28);
  addTexturedBox(staticWorldGroup, 0.12, 4.82, 7.1, mats.warehouseCorrugated, 21.96, 4.84, 7.0, 0.28);

  // Exterior West Switchgear & Conduit Risers (south of window, x = 21.78, z = 14.5..16.2)
  addTexturedBox(staticWorldGroup, 0.28, 1.55, 1.45, mats.gunMetalDark, 21.78, 1.25, 15.4, 0.6);
  addTexturedBox(staticWorldGroup, 0.06, 0.32, 0.42, mats.hazardConcrete, 21.63, 1.5, 15.4, 0.8, false);
  for (const cz of [14.95, 15.85]) {
    const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 5.4, 8), mats.gunMetal);
    pipe.position.set(21.84, 4.5, cz);
    staticWorldGroup.add(pipe);
  }

  // South Facade (z = 22.0 outer face) — gapped around 7.6m Loading Bay (x = 30.2..37.8)
  for (const [cx, len] of [
    [26.05, 8.1],
    [49.95, 24.1],
  ] as [number, number][]) {
    addTexturedBox(staticWorldGroup, len, 1.38, 0.14, mats.warehouseDado, cx, 0.69, 22.05, 0.36);
    addTexturedBox(staticWorldGroup, len, 5.86, 0.12, mats.warehouseCorrugated, cx, 4.32, 22.04, 0.28);
  }
  addTexturedBox(staticWorldGroup, 7.8, 2.15, 0.12, mats.warehouseCorrugated, 34.0, 6.18, 22.04, 0.28);

  // North Facade (z = -22.0 outer face) — gapped around 6.4m Service Portal (x = 30.8..37.2)
  for (const [cx, len] of [
    [26.35, 8.7],
    [49.65, 24.7],
  ] as [number, number][]) {
    addTexturedBox(staticWorldGroup, len, 1.38, 0.14, mats.warehouseDado, cx, 0.69, -22.05, 0.36);
    addTexturedBox(staticWorldGroup, len, 5.86, 0.12, mats.warehouseCorrugated, cx, 4.32, -22.04, 0.28);
  }
  addTexturedBox(staticWorldGroup, 6.6, 2.45, 0.12, mats.warehouseCorrugated, 34.0, 6.02, -22.04, 0.28);

  // East Facade (x = 62.0 outer face)
  addTexturedBox(staticWorldGroup, 0.14, 1.38, 44.1, mats.warehouseDado, 62.05, 0.69, 0.0, 0.36);
  addTexturedBox(staticWorldGroup, 0.12, 5.86, 44.1, mats.warehouseCorrugated, 62.04, 4.32, 0.0, 0.28);
  addTexturedBox(staticWorldGroup, 0.62, 1.75, 2.2, mats.gunMetalDark, 62.38, 0.88, 7.5, 0.5);

  // Exterior Steel Pilaster Ribs + Roof Coping Fascia Band (eliminates flat box silhouette)
  for (const pz of [-21.4, -14.0, -7.0, -2.5, 3.4, 10.6, 16.5, 21.4]) {
    addTexturedBox(staticWorldGroup, 0.22, 7.35, 0.34, mats.steelStructural, 21.9, 3.68, pz, 0.45);
    addTexturedBox(staticWorldGroup, 0.22, 7.35, 0.34, mats.steelStructural, 62.1, 3.68, pz, 0.45);
  }
  for (const px of [22.4, 29.95, 38.05, 45.5, 53.5, 61.6]) {
    addTexturedBox(staticWorldGroup, 0.34, 7.35, 0.22, mats.steelStructural, px, 3.68, 22.1, 0.45);
    addTexturedBox(staticWorldGroup, 0.34, 7.35, 0.22, mats.steelStructural, px, 3.68, -22.1, 0.45);
  }
  // Coping Rim along y = 7.28..7.65
  addTexturedBox(staticWorldGroup, 0.34, 0.38, 44.5, mats.gunMetalDark, 21.92, 7.46, 0.0, 0.4);
  addTexturedBox(staticWorldGroup, 0.34, 0.38, 44.5, mats.gunMetalDark, 62.08, 7.46, 0.0, 0.4);
  addTexturedBox(staticWorldGroup, 40.5, 0.38, 0.34, mats.gunMetalDark, 42.0, 7.46, 22.08, 0.4);
  addTexturedBox(staticWorldGroup, 40.5, 0.38, 0.34, mats.gunMetalDark, 42.0, 7.46, -22.08, 0.4);

  // Downspouts along South & West corners
  for (const [dx, dz] of [
    [21.84, 20.6],
    [21.84, -20.6],
    [45.8, 22.18],
    [61.3, 22.18],
  ]) {
    addTexturedBox(staticWorldGroup, 0.14, 7.2, 0.14, mats.gunMetal, dx, 3.62, dz, 0.6);
  }

  // -------------------------------------------------------------------------
  // 2. ROLLING SHUTTER ASSEMBLIES + EXTERIOR LOADING DOCK APRONS
  // -------------------------------------------------------------------------
  const addLoadingDockBay = (cx: number, zWall: number, width: number, clearH: number, outwardDir: number) => {
    const halfW = width * 0.5;
    // Guide C-channels flanking opening
    for (const sx of [-1, 1]) {
      addTexturedBox(
        staticWorldGroup,
        0.24,
        clearH + 0.8,
        0.48,
        mats.gunMetalDark,
        cx + sx * (halfW + 0.08),
        (clearH + 0.8) * 0.5 + 0.14,
        zWall,
        0.6,
      );
      // Dock safety wheel/corner bollard outside apron
      const bollard = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.15, 0.96, 10), mats.safetyOrangeBeam);
      bollard.position.set(cx + sx * (halfW + 0.55), 0.48, zWall + outwardDir * 0.85);
      bollard.castShadow = true;
      staticWorldGroup.add(bollard);
      // Rubber dock bumper block
      addTexturedBox(
        staticWorldGroup,
        0.38,
        0.45,
        0.2,
        mats.tireRubber,
        cx + sx * (halfW + 0.12),
        0.55,
        zWall + outwardDir * 0.35,
        0.8,
      );
    }

    // Motorized Roll-up Shutter Barrel Hood above doorway (keeps full clearH unobstructed)
    const rollHood = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.32, width + 0.5, 14),
      mats.gunMetalDark,
    );
    rollHood.rotation.z = Math.PI / 2;
    rollHood.position.set(cx, clearH + 0.92, zWall + outwardDir * 0.18);
    rollHood.castShadow = true;
    staticWorldGroup.add(rollHood);

    // Ribbed corrugated shutter curtain bottom edge tucked cleanly outside header face
    addTexturedBox(
      staticWorldGroup,
      width - 0.1,
      0.56,
      0.16,
      mats.warehouseCorrugated,
      cx,
      clearH + 0.34,
      zWall + outwardDir * 0.16,
      0.35,
    );
    // Illuminated bay header lamp bar
    addTexturedBox(staticWorldGroup, 1.8, 0.1, 0.18, mats.amberLampGlow, cx, clearH + 0.65, zWall + outwardDir * 0.38, 1.0, false);

    // Exterior Concrete Dock Apron Slab + Transition Ramp Lip (y = 0..0.14 matching warehouse floor)
    addTexturedBox(
      staticWorldGroup,
      width + 2.4,
      0.14,
      3.1,
      mats.concreteTrim,
      cx,
      0.07,
      zWall + outwardDir * 1.75,
      0.32,
      false,
      true,
    );
    // Yellow dock threshold line
    const dockStripe = new THREE.Mesh(new THREE.PlaneGeometry(width + 1.8, 0.22), stripeMat);
    dockStripe.rotation.x = -Math.PI / 2;
    dockStripe.position.set(cx, 0.145, zWall + outwardDir * 3.15);
    staticWorldGroup.add(dockStripe);
  };

  addLoadingDockBay(34.0, 21.8, 7.6, 4.5, 1);
  addLoadingDockBay(34.0, -21.8, 6.4, 4.2, -1);

  // -------------------------------------------------------------------------
  // 3. INTERIOR STRUCTURAL H-COLUMNS, WALL PILASTERS & WARREN ROOF TRUSSES
  // -------------------------------------------------------------------------
  for (const px of [30.2, 41.5]) {
    for (const pz of [-11, 11]) {
      // Concrete pier base + steel base plate
      addTexturedBox(staticWorldGroup, 0.72, 0.44, 0.72, mats.warehouseDado, px, 0.36, pz, 0.5);
      addTexturedBox(staticWorldGroup, 0.56, 0.08, 0.56, mats.gunMetalDark, px, 0.6, pz, 0.6);
      // Built-up H-beam column (two flanges + central web + safety orange hazard collar)
      addTexturedBox(staticWorldGroup, 0.46, 6.72, 0.1, mats.steelStructural, px, 3.96, pz - 0.17, 0.16);
      addTexturedBox(staticWorldGroup, 0.46, 6.72, 0.1, mats.steelStructural, px, 3.96, pz + 0.17, 0.16);
      addTexturedBox(staticWorldGroup, 0.12, 6.72, 0.28, mats.gunMetalDark, px, 3.96, pz, 0.16);
      addTexturedBox(staticWorldGroup, 0.49, 0.36, 0.48, mats.safetyOrangeBeam, px, 1.32, pz, 0.8);

      addBoxCollider(px, 3.68, pz, 0.52, 7.1, 0.52, 'metal');
      coverNodes.push(
        { id: nextId('cov'), x: px - 0.98, y: 0.14, z: pz, normalX: 1, normalZ: 0, halfHeight: 1.4 },
        { id: nextId('cov'), x: px + 0.98, y: 0.14, z: pz, normalX: -1, normalZ: 0, halfHeight: 1.4 },
      );
    }
    // Main longitudinal girder beam over H-columns
    addTexturedBox(staticWorldGroup, 0.38, 0.44, 43.2, mats.steelStructural, px, 6.92, 0, 0.35);
  }

  // Interior wall-flush structural pilasters along West & East interior walls
  for (const iz of [-14, -7, 0, 7, 14]) {
    if (iz !== 0) {
      addTexturedBox(staticWorldGroup, 0.24, 7.05, 0.32, mats.steelStructural, 22.5, 3.66, iz, 0.4);
    }
    addTexturedBox(staticWorldGroup, 0.24, 7.05, 0.32, mats.steelStructural, 61.5, 3.66, iz, 0.4);
  }

  // 5 Pitched Warren Steel Roof Trusses (spanning X across warehouse, leaving roof stair hatch x=58.2..61, z=-20.5..-12.8 clear)
  const addDiagonalTrussStrut = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    z: number,
    thickness = 0.11,
  ) => {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const geo = new THREE.BoxGeometry(len, thickness, thickness);
    applyBoxUVs(geo, 0.6);
    const m = new THREE.Mesh(geo, mats.steelStructural);
    m.position.set((x1 + x2) * 0.5, (y1 + y2) * 0.5, z);
    m.rotation.z = Math.atan2(dy, dx);
    staticWorldGroup.add(m);
  };

  for (const tz of [-14, -7, 0, 7, 14]) {
    const minX = 22.45;
    // Keep z=-14 truss clear of roof stair hatch (x=58.2..61.0, z=-20.5..-12.8)
    const maxX = tz === -14 ? 57.5 : 61.55;
    const span = maxX - minX;
    const midX = (minX + maxX) * 0.5;
    const botY = 6.08;
    const edgeTopY = 6.95;
    const ridgeY = 7.12;

    // Bottom horizontal chord
    addTexturedBox(staticWorldGroup, span, 0.16, 0.18, mats.steelStructural, midX, botY, tz, 0.5);
    // Top sloped chords (two halves meeting at ridge)
    addDiagonalTrussStrut(minX, edgeTopY, 42.0, ridgeY, tz, 0.15);
    addDiagonalTrussStrut(42.0, ridgeY, maxX, edgeTopY, tz, 0.15);

    // Alternating Warren diagonal web struts & vertical tie posts
    const bays = Math.max(6, Math.round(span / 4.2));
    for (let b = 0; b < bays; b++) {
      const bx0 = minX + (b / bays) * span;
      const bx1 = minX + ((b + 1) / bays) * span;
      const topAtX = (x: number) => {
        const t = x <= 42 ? (x - minX) / (42 - minX) : (maxX - x) / Math.max(0.5, maxX - 42);
        return THREE.MathUtils.lerp(edgeTopY, ridgeY, THREE.MathUtils.clamp(t, 0, 1));
      };
      if (b % 2 === 0) {
        addDiagonalTrussStrut(bx0, botY, bx1, topAtX(bx1), tz, 0.09);
      } else {
        addDiagonalTrussStrut(bx0, topAtX(bx0), bx1, botY, tz, 0.09);
      }
      if (b > 0 && b % 2 === 0) {
        addTexturedBox(
          staticWorldGroup,
          0.1,
          topAtX(bx0) - botY,
          0.1,
          mats.gunMetalDark,
          bx0,
          (topAtX(bx0) + botY) * 0.5,
          tz,
          0.6,
        );
      }
    }
  }

  // Secondary Longitudinal Roof Purlins (avoiding stair hatch x>57.5, z<-12)
  for (const px of [26.2, 35.8, 48.2, 54.8]) {
    const startZ = -21.2;
    const endZ = 21.2;
    addTexturedBox(staticWorldGroup, 0.12, 0.14, endZ - startZ, mats.gunMetalDark, px, 6.96, 0, 0.5);
  }

  // -------------------------------------------------------------------------
  // 4. SUSPENDED MEP UTILITIES, HIGH-BAY LUMINAIRES & VOLUMETRIC POOLS
  // -------------------------------------------------------------------------
  // Main Galvanized Supply HVAC Duct along South-to-North aisle (x = 36.0, y = 5.62)
  addTexturedBox(staticWorldGroup, 1.05, 0.62, 34.0, mats.steelStructural, 36.0, 5.62, 0.5, 0.35);
  for (let dz = -15; dz <= 16; dz += 4.5) {
    // Duct seam flange collar + twin steel hanger rods
    addTexturedBox(staticWorldGroup, 1.13, 0.68, 0.08, mats.gunMetalDark, 36.0, 5.62, dz, 0.6);
    for (const sx of [-0.56, 0.56]) {
      addTexturedBox(staticWorldGroup, 0.04, 1.35, 0.04, mats.gunMetal, 36.0 + sx, 6.45, dz, 0.8, false);
    }
  }
  // West branch HVAC arm toward Comms & West Window ceiling
  addTexturedBox(staticWorldGroup, 10.2, 0.44, 0.72, mats.steelStructural, 41.2, 5.65, 2.0, 0.4);

  // Overhead Cable Tray Spine (x = 46.2, y = 5.32) feeding Comms Office roof
  addTexturedBox(staticWorldGroup, 0.52, 0.09, 34.0, mats.gunMetalDark, 46.2, 5.32, 0.0, 0.45);
  addTexturedBox(staticWorldGroup, 0.18, 1.75, 0.18, mats.gunMetal, 49.4, 4.42, -1.8, 0.6);
  addTexturedBox(staticWorldGroup, 3.2, 0.14, 0.24, mats.gunMetal, 47.8, 5.32, -1.8, 0.6);

  // High-Bay Industrial Luminaires + Subtle Volumetric Light Cones (reuses PointLights in level.ts)
  const addHighBayLuminaire = (x: number, y: number, z: number, withCone: boolean, cool = false) => {
    // Upper canopy & drop rod
    addTexturedBox(staticWorldGroup, 0.14, 0.75, 0.14, mats.gunMetalDark, x, y + 0.52, z, 0.8, false);
    // Steel reflector shade hood
    addTexturedBox(staticWorldGroup, 1.65, 0.16, 0.62, mats.gunMetalDark, x, y + 0.1, z, 0.5);
    // Glowing luminaire lens strip
    addTexturedBox(
      staticWorldGroup,
      1.48,
      0.07,
      0.44,
      cool ? mats.coolSecurityGlow : mats.amberLampGlow,
      x,
      y,
      z,
      1.0,
      false,
    );
    if (withCone) {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(2.85, 4.9, 16, 1, true),
        mats.lightBeamMat,
      );
      cone.position.set(x, y - 2.48, z);
      staticWorldGroup.add(cone);
    }
  };
  addHighBayLuminaire(34.0, 5.75, 12.0, true, false);
  addHighBayLuminaire(34.0, 5.75, 0.5, false, false);
  addHighBayLuminaire(44.0, 5.75, -12.0, true, false);
  addHighBayLuminaire(28.5, 5.75, -6.5, false, false);
  addHighBayLuminaire(55.5, 6.25, -15.5, false, false);
  addHighBayLuminaire(53.5, 3.36, 0.0, false, true);

  // Doorway emergency bulkhead sconce lights inside & outside West blast door
  addTexturedBox(staticWorldGroup, 0.14, 0.16, 0.34, mats.amberLampGlow, 22.46, 3.05, -1.2, 1.0, false);

  // -------------------------------------------------------------------------
  // 5. GLAZED COMMS RELAY OFFICE (x = 49.0..61.6, z = -5.5..5.5, ceiling y = 3.55)
  // -------------------------------------------------------------------------
  const addWhOfficeWall = (cx: number, cy: number, cz: number, w: number, h: number, d: number) => {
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

  // West Office Wing walls with glazed upper viewing windows (dark dado base y=0.14..1.20 + steel header y=2.52..3.54)
  for (const [cz, len] of [
    [-3.55, 3.9],
    [3.55, 3.9],
  ] as [number, number][]) {
    // Knee wall + header + steel window frame + tempered glass (collider matches 3.4m wall for fair AI LOS)
    addTexturedBox(staticWorldGroup, 0.32, 1.06, len, mats.warehouseDado, 49.0, 0.67, cz, 0.32);
    addTexturedBox(staticWorldGroup, 0.32, 0.98, len, mats.concreteTrim, 49.0, 3.05, cz, 0.32);
    addTexturedBox(staticWorldGroup, 0.36, 0.1, len, mats.gunMetalDark, 49.0, 1.22, cz, 0.5);
    addTexturedBox(staticWorldGroup, 0.36, 0.1, len, mats.gunMetalDark, 49.0, 2.52, cz, 0.5);
    addTexturedBox(staticWorldGroup, 0.14, 1.24, 0.12, mats.gunMetalDark, 49.0, 1.87, cz - len * 0.25, 0.6);
    addTexturedBox(staticWorldGroup, 0.14, 1.24, 0.12, mats.gunMetalDark, 49.0, 1.87, cz + len * 0.25, 0.6);
    const pane = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.22, len - 0.18), mats.glass);
    pane.position.set(49.0, 1.87, cz);
    levelRoot.add(pane);
    ctx.ownedGeometries.add(pane.geometry);
    addBoxCollider(49.0, 1.84, cz, 0.32, 3.4, len, 'concrete');
  }
  // Doorway lintel (z = -1.6..1.6) + badge reader
  addWhOfficeWall(49.0, 3.04, 0, 0.32, 1.0, 3.2);
  addTexturedBox(staticWorldGroup, 0.38, 0.22, 0.16, mats.coolSecurityGlow, 48.88, 1.38, -1.78, 1.0, false);

  // Office North wall (solid concrete adjacent to mezzanine stairs)
  addWhOfficeWall(55.3, 1.84, -5.5, 12.6, 3.4, 0.32);

  // Office South wall (dark dado knee wall + observation strip x=51.0..59.0)
  addTexturedBox(staticWorldGroup, 12.6, 1.08, 0.32, mats.warehouseDado, 55.3, 0.68, 5.5, 0.32);
  addTexturedBox(staticWorldGroup, 12.6, 0.96, 0.32, mats.concreteTrim, 55.3, 3.06, 5.5, 0.32);
  addTexturedBox(staticWorldGroup, 2.1, 1.34, 0.32, mats.concreteTrim, 50.05, 1.88, 5.5, 0.32);
  addTexturedBox(staticWorldGroup, 2.5, 1.34, 0.32, mats.concreteTrim, 60.35, 1.88, 5.5, 0.32);
  addTexturedBox(staticWorldGroup, 8.1, 0.08, 0.36, mats.gunMetalDark, 55.1, 1.24, 5.5, 0.5);
  addTexturedBox(staticWorldGroup, 8.1, 0.08, 0.36, mats.gunMetalDark, 55.1, 2.52, 5.5, 0.5);
  for (const mx of [53.6, 56.4]) {
    addTexturedBox(staticWorldGroup, 0.14, 1.28, 0.28, mats.gunMetalDark, mx, 1.88, 5.5, 0.6);
  }
  const southOfficeGlass = new THREE.Mesh(new THREE.BoxGeometry(7.9, 1.26, 0.06), mats.glass);
  southOfficeGlass.position.set(55.1, 1.88, 5.5);
  levelRoot.add(southOfficeGlass);
  ctx.ownedGeometries.add(southOfficeGlass.geometry);
  addBoxCollider(55.3, 1.84, 5.5, 12.6, 3.4, 0.32, 'concrete');

  // Office Ceiling Slab + Roof HVAC conduit
  const offCeil = new THREE.Mesh(
    makeAoBoxGeo(12.6, 0.24, 11.3, { baseShade: 0.56, floorAo: 0.45, ceilingAo: 0.72 }),
    mats.warehouseConcrete,
  );
  offCeil.position.set(55.3, 3.55, 0);
  offCeil.receiveShadow = true;
  staticWorldGroup.add(offCeil);
  addBoxCollider(55.3, 3.55, 0, 12.6, 0.24, 11.3, 'concrete');

  // Interior Server Rack Cabinets & Tech Table inside Comms Office (clear of center terminal 55.5, 0)
  for (const rz of [-3.6, 3.6]) {
    addTexturedBox(staticWorldGroup, 0.88, 2.18, 1.08, mats.gunMetalDark, 60.55, 1.23, rz, 0.5);
    addTexturedBox(staticWorldGroup, 0.06, 1.85, 0.86, mats.polymer, 60.1, 1.24, rz, 0.8);
    addTexturedBox(staticWorldGroup, 0.07, 0.06, 0.72, mats.coolSecurityGlow, 60.08, 1.85, rz, 1.0, false);
    addTexturedBox(staticWorldGroup, 0.07, 0.05, 0.55, mats.amberLampGlow, 60.08, 1.45, rz, 1.0, false);
    addBoxCollider(60.55, 1.23, rz, 0.9, 2.18, 1.1, 'metal');
  }
  coverNodes.push(
    { id: nextId('cov'), x: 48.1, y: 0.14, z: -2.8, normalX: 1, normalZ: 0, halfHeight: 1.2 },
    { id: nextId('cov'), x: 48.1, y: 0.14, z: 2.8, normalX: 1, normalZ: 0, halfHeight: 1.2 },
    { id: nextId('cov'), x: 52.8, y: 0.14, z: 2.2, normalX: 0, normalZ: -1, halfHeight: 0.9 },
  );

  // -------------------------------------------------------------------------
  // 6. BRACED MULTI-TIER PALLET RACKS & CARGO VARIATION
  // -------------------------------------------------------------------------
  const addHeroPalletRack = (cx: number, cz: number, lenZ: number, seedOffset: number) => {
    const rackW = 1.65;
    const rackH = 3.9;
    const rackGrp = new THREE.Group();
    rackGrp.position.set(cx, 0.14, cz);

    // Uprights with steel base plates + diagonal X-brace struts
    for (const sx of [-0.74, 0.74]) {
      for (const sz of [-lenZ * 0.46, 0, lenZ * 0.46]) {
        addTexturedBox(rackGrp, 0.11, rackH, 0.11, mats.steelStructural, sx, rackH * 0.5, sz, 0.6);
        addTexturedBox(rackGrp, 0.22, 0.05, 0.22, mats.gunMetalDark, sx, 0.025, sz, 0.8, false);
      }
    }
    // End frame horizontal braces
    for (const sz of [-lenZ * 0.46, lenZ * 0.46]) {
      for (const by of [0.85, 2.1, 3.3]) {
        addTexturedBox(rackGrp, 1.48, 0.07, 0.07, mats.steelStructural, 0, by, sz, 0.8);
      }
    }
    // Safety-orange horizontal load beams + timber shelf decking
    for (const sy of [1.28, 2.58, 3.72]) {
      for (const sx of [-0.74, 0.74]) {
        addTexturedBox(rackGrp, 0.09, 0.12, lenZ, mats.safetyOrangeBeam, sx, sy, 0, 0.6);
      }
      addTexturedBox(rackGrp, rackW - 0.16, 0.06, lenZ - 0.12, mats.woodCrate, 0, sy + 0.05, 0, 0.4);
    }

    // Varied Cargo Crates & Drums per tier
    addTexturedBox(rackGrp, 1.32, 1.06, lenZ * 0.4, mats.woodCrate, 0, 0.56, -lenZ * 0.24, 0.45);
    addTexturedBox(rackGrp, 1.28, 0.96, lenZ * 0.36, mats.steelContainerOlive, 0, 0.51, lenZ * 0.24, 0.45);
    addTexturedBox(rackGrp, 1.26, 0.92, lenZ * 0.38, mats.steelContainerSlate, 0, 1.84, -lenZ * 0.22 + (seedOffset % 2) * 0.1, 0.45);
    addTexturedBox(rackGrp, 1.18, 0.78, lenZ * 0.32, mats.woodCrate, 0, 1.78, lenZ * 0.24, 0.45);
    addTexturedBox(rackGrp, 1.12, 0.74, lenZ * 0.34, mats.steelContainerRust, 0, 3.04, 0.0, 0.45);

    staticWorldGroup.add(rackGrp);
    addBoxCollider(cx, 0.14 + rackH * 0.5, cz, rackW, rackH, lenZ, 'metal');
    coverNodes.push(
      { id: nextId('cov'), x: cx - 1.48, y: 0.14, z: cz, normalX: 1, normalZ: 0, halfHeight: 1.2 },
      { id: nextId('cov'), x: cx + 1.48, y: 0.14, z: cz, normalX: -1, normalZ: 0, halfHeight: 1.2 },
    );
  };
  addHeroPalletRack(28.5, 15.0, 5.8, 0);
  addHeroPalletRack(28.5, -12.0, 6.2, 1);
  addHeroPalletRack(41.5, -13.0, 6.4, 2);
  addHeroPalletRack(41.5, 12.5, 6.4, 3);

  // -------------------------------------------------------------------------
  // 7. 12-PART HERO INDUSTRIAL FORKLIFT ((36.2, 0.14, 11.2), rotY = -0.45)
  // -------------------------------------------------------------------------
  const forklift = new THREE.Group();
  forklift.position.set(36.2, 0.14, 11.2);
  forklift.rotation.y = -0.45;

  // 1-2. Stepped lower chassis skirt + engine hood
  addTexturedBox(forklift, 1.32, 0.48, 2.05, mats.gunMetalDark, 0, 0.44, 0.06, 0.5);
  addTexturedBox(forklift, 1.26, 0.44, 1.28, mats.safetyOrangeBeam, 0, 0.86, 0.24, 0.5);
  // 3. Heavy curved-feel rear cast counterweight
  addTexturedBox(forklift, 1.34, 0.76, 0.62, mats.gunMetalDark, 0, 0.68, 0.88, 0.5);
  // 4. Operator seat + steering column
  addTexturedBox(forklift, 0.52, 0.14, 0.5, mats.polymer, 0, 1.14, 0.18, 0.8, false);
  addTexturedBox(forklift, 0.5, 0.52, 0.14, mats.polymer, 0, 1.42, 0.38, 0.8, false);
  addTexturedBox(forklift, 0.12, 0.62, 0.14, mats.gunMetalDark, 0, 1.32, -0.34, 0.8, false);
  // 5-8. 4-Post Tubular Open ROPS Rollcage + Overhead Safety Grid + Amber Beacon
  for (const [rx, rz] of [
    [-0.54, -0.46],
    [0.54, -0.46],
    [-0.52, 0.52],
    [0.52, 0.52],
  ]) {
    addTexturedBox(forklift, 0.07, 1.12, 0.07, mats.gunMetalDark, rx, 1.6, rz, 0.8);
  }
  addTexturedBox(forklift, 1.16, 0.07, 1.12, mats.gunMetalDark, 0, 2.18, 0.04, 0.6);
  const flBeacon = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.14, 10), mats.beaconGlow);
  flBeacon.position.set(0, 2.28, 0.42);
  forklift.add(flBeacon);
  // 9. Twin Vertical C-channel Mast Rails + Crossmembers + Hydraulic Lift Cylinders
  for (const mx of [-0.36, 0.36]) {
    addTexturedBox(forklift, 0.12, 2.48, 0.16, mats.gunMetalDark, mx, 1.36, -1.08, 0.6);
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 2.15, 8), mats.boltSteel);
    cyl.position.set(mx * 0.55, 1.24, -1.04);
    forklift.add(cyl);
  }
  addTexturedBox(forklift, 0.84, 0.14, 0.14, mats.gunMetalDark, 0, 2.42, -1.08, 0.6);
  addTexturedBox(forklift, 0.88, 0.56, 0.08, mats.steelStructural, 0, 0.62, -1.19, 0.6);
  // 10. Tapered Steel Forks + Strapped Pallet Crate Load
  for (const fx of [-0.32, 0.32]) {
    addTexturedBox(forklift, 0.11, 0.055, 1.18, mats.steelStructural, fx, 0.22, -1.72, 0.6);
  }
  addTexturedBox(forklift, 1.08, 0.12, 1.0, mats.woodCrate, 0, 0.31, -1.78, 0.5);
  addTexturedBox(forklift, 0.94, 0.72, 0.86, mats.steelContainerOlive, 0, 0.73, -1.78, 0.5);
  // 11-12. Tires & Hubs
  for (const [wx, wz, rad] of [
    [-0.72, -0.78, 0.31],
    [0.72, -0.78, 0.31],
    [-0.68, 0.78, 0.25],
    [0.68, 0.78, 0.25],
  ]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.24, 14), mats.tireRubber);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(wx, rad, wz);
    forklift.add(wheel);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(rad * 0.48, rad * 0.48, 0.26, 10), mats.safetyOrangeBeam);
    hub.rotation.z = Math.PI / 2;
    hub.position.set(wx, rad, wz);
    forklift.add(hub);
  }

  staticWorldGroup.add(forklift);
  addBoxCollider(36.2, 1.14, 11.2, 1.7, 2.0, 2.6, 'metal');
  coverNodes.push(
    { id: nextId('cov'), x: 34.6, y: 0.14, z: 11.2, normalX: 1, normalZ: 0, halfHeight: 0.9 },
    { id: nextId('cov'), x: 37.8, y: 0.14, z: 11.2, normalX: -1, normalZ: 0, halfHeight: 0.9 },
  );

  // -------------------------------------------------------------------------
  // 8. WORKBENCHES, FLOOR BAY STRIPING & DRUM CONTAINMENT PALLET
  // -------------------------------------------------------------------------
  const addWorkbench = (x: number, z: number, facingWest: boolean) => {
    const g = new THREE.Group();
    g.position.set(x, 0.14, z);
    if (!facingWest) g.rotation.y = Math.PI;
    // Steel frame legs + lower shelf + timber benchtop + tool pegboard
    for (const [lx, lz] of [
      [-0.36, -1.15],
      [0.36, -1.15],
      [-0.36, 1.15],
      [0.36, 1.15],
    ]) {
      addTexturedBox(g, 0.08, 0.86, 0.08, mats.gunMetalDark, lx, 0.43, lz, 0.8);
    }
    addTexturedBox(g, 0.78, 0.06, 2.4, mats.steelStructural, 0, 0.28, 0, 0.5);
    addTexturedBox(g, 0.86, 0.07, 2.52, mats.woodCrate, 0, 0.89, 0, 0.45);
    addTexturedBox(g, 0.08, 0.92, 2.46, mats.gunMetalDark, 0.39, 1.38, 0, 0.5);
    addTexturedBox(g, 0.24, 0.22, 0.28, mats.safetyOrangeBeam, -0.22, 1.03, -0.75, 0.8);
    // Tabletop bench vise + diagnostic calibration module + lower shelf tool tray
    addTexturedBox(g, 0.16, 0.15, 0.2, mats.steelStructural, -0.26, 0.99, 0.85, 0.9, false);
    addTexturedBox(g, 0.2, 0.05, 0.06, mats.boltSteel, -0.34, 1.01, 0.85, 1.0, false);
    addTexturedBox(g, 0.26, 0.18, 0.36, mats.gunMetalDark, 0.08, 1.01, 0.18, 0.8, false);
    addTexturedBox(g, 0.04, 0.12, 0.24, mats.coolSecurityGlow, -0.05, 1.02, 0.18, 1.0, false);
    addTexturedBox(g, 0.42, 0.16, 0.48, mats.polymer, 0.05, 0.38, -0.45, 0.7, false);
    staticWorldGroup.add(g);
    addBoxCollider(x, 0.75, z, 0.95, 1.5, 2.55, 'metal');
  };
  addWorkbench(60.6, 15.5, true);
  addWorkbench(23.1, -17.5, false);

  // Pressurized Welding Shield-Gas Cylinder parked flush beside West Workbench
  const gasTankBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 1.18, 10), mats.steelContainerOlive);
  gasTankBase.position.set(23.05, 0.73, -19.22);
  gasTankBase.castShadow = true;
  staticWorldGroup.add(gasTankBase);
  const gasRegulator = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.16, 8), mats.brass);
  gasRegulator.position.set(23.05, 1.38, -19.22);
  staticWorldGroup.add(gasRegulator);

  // Forklift Maintenance Cluster (x = 38.2, z = 10.6 — safely off loading bay lane & forklift collider)
  const jackGrp = new THREE.Group();
  jackGrp.position.set(38.18, 0.14, 10.65);
  jackGrp.rotation.y = 0.42;
  addTexturedBox(jackGrp, 0.34, 0.1, 0.78, mats.safetyOrangeBeam, 0, 0.08, 0, 0.7);
  addTexturedBox(jackGrp, 0.14, 0.09, 0.34, mats.gunMetalDark, 0, 0.16, -0.14, 0.8, false);
  const jackHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.95, 6), mats.boltSteel);
  jackHandle.rotation.x = -0.62;
  jackHandle.position.set(0, 0.46, 0.62);
  jackGrp.add(jackHandle);
  for (const [wx, wz] of [
    [-0.18, -0.3],
    [0.18, -0.3],
    [-0.18, 0.3],
    [0.18, 0.3],
  ]) {
    const caster = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.04, 8), mats.tireRubber);
    caster.rotation.z = Math.PI / 2;
    caster.position.set(wx, 0.045, wz);
    jackGrp.add(caster);
  }
  staticWorldGroup.add(jackGrp);
  // Red/orange cantilevered steel mechanics chest beside jack
  addTexturedBox(staticWorldGroup, 0.56, 0.32, 0.32, mats.safetyOrangeBeam, 38.48, 0.3, 11.42, 0.7);
  addTexturedBox(staticWorldGroup, 0.52, 0.05, 0.28, mats.gunMetalDark, 38.48, 0.48, 11.42, 0.8, false);

  // Spill containment pallet beneath East Warehouse interior drum at (46.0, 0.14, 16.0)
  addTexturedBox(staticWorldGroup, 1.55, 0.12, 1.55, mats.safetyOrangeBeam, 46.0, 0.2, 16.0, 0.6, false, true);

  // Floor safety bay lane stripes around South loading aisle & forklift bay
  for (const [sx, sz, sw, sd] of [
    [30.0, 17.5, 0.16, 7.6],
    [38.0, 17.5, 0.16, 7.6],
    [34.0, 13.7, 8.0, 0.16],
    [34.0, -17.5, 6.8, 0.16],
  ] as [number, number, number, number][]) {
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(sw, sd), stripeMat);
    lane.rotation.x = -Math.PI / 2;
    lane.position.set(sx, 0.146, sz);
    staticWorldGroup.add(lane);
  }

  // -------------------------------------------------------------------------
  // 8B. INDUSTRIAL SIGNAGE ATLAS PLATES & SURVEILLANCE CCTV PODS
  // -------------------------------------------------------------------------
  // BAY 01 // RECEIVING (above South Loading Dock shutter hood, exterior & interior)
  addAtlasSign(staticWorldGroup, mats, 34.0, 6.38, 22.15, 0, 2.4, 0.92, 0, 0);
  addAtlasSign(staticWorldGroup, mats, 34.0, 6.32, 21.54, Math.PI, 2.2, 0.84, 0, 0);
  // BAY 02 // NORTH GATE (above North Service Portal shutter hood, exterior & interior)
  addAtlasSign(staticWorldGroup, mats, 34.0, 6.24, -22.15, Math.PI, 2.3, 0.88, 1, 0);
  addAtlasSign(staticWorldGroup, mats, 34.0, 6.22, -21.54, 0, 2.1, 0.82, 1, 0);
  // COMMS RELAY (above Comms Office doorway + exterior West Blast Door)
  addAtlasSign(staticWorldGroup, mats, 48.8, 3.02, 0.0, -Math.PI / 2, 2.05, 0.74, 0, 1);
  addAtlasSign(staticWorldGroup, mats, 21.86, 3.82, -1.2, -Math.PI / 2, 1.75, 0.66, 0, 1);
  // CAUTION // DIESEL (beside West Switchgear + Diesel Tank Pad)
  addAtlasSign(staticWorldGroup, mats, 21.86, 1.92, 17.25, -Math.PI / 2, 1.55, 0.62, 1, 1);

  // Warehouse Corner & Comms Aisle Surveillance CCTV Pods
  addSecurityCameraPod(staticWorldGroup, mats, 21.8, 6.25, 20.6, -Math.PI * 0.28, -0.36);
  addSecurityCameraPod(staticWorldGroup, mats, 21.8, 6.25, -20.6, -Math.PI * 0.72, -0.36);
  addSecurityCameraPod(staticWorldGroup, mats, 48.8, 3.44, -5.1, -Math.PI * 0.36, -0.3);

  // -------------------------------------------------------------------------
  // 9. DETAILED ROOFTOP HVAC UNITS (y = 7.6, preserving sniper cover colliders)
  // -------------------------------------------------------------------------
  const addHeroRoofHvac = (x: number, z: number, w: number, h: number, d: number) => {
    // Curb plinth + louvered condenser cabinet + twin top fan shrouds + side exhaust elbow
    addTexturedBox(staticWorldGroup, w + 0.16, 0.18, d + 0.16, mats.concreteTrim, x, whRoofY + 0.09, z, 0.45);
    addTexturedBox(staticWorldGroup, w, h - 0.14, d, mats.steelStructural, x, whRoofY + 0.14 + (h - 0.14) * 0.5, z, 0.4);
    addTexturedBox(staticWorldGroup, w + 0.04, 0.36, d * 0.66, mats.gunMetalDark, x, whRoofY + h * 0.55, z, 0.5, false);
    for (const fx of [-w * 0.24, w * 0.24]) {
      const fanRing = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.16, 12), mats.gunMetalDark);
      fanRing.position.set(x + fx, whRoofY + h + 0.07, z);
      fanRing.castShadow = true;
      staticWorldGroup.add(fanRing);
    }
    addTexturedBox(staticWorldGroup, 0.65, 0.45, 0.65, mats.steelContainerSlate, x + w * 0.5 + 0.3, whRoofY + 0.55, z, 0.5);
    addBoxCollider(x, whRoofY + h * 0.5, z, w, h, d, 'metal');
    coverNodes.push(
      { id: nextId('cov'), x: x - w * 0.5 - 0.8, y: whRoofY, z, normalX: 1, normalZ: 0, halfHeight: h * 0.5 },
      { id: nextId('cov'), x, y: whRoofY, z: z - d * 0.5 - 0.8, normalX: 0, normalZ: 1, halfHeight: h * 0.5 },
    );
  };
  addHeroRoofHvac(32.0, -10.0, 3.2, 1.4, 2.2);
  addHeroRoofHvac(46.0, 8.0, 3.6, 1.5, 2.4);
  addHeroRoofHvac(32.0, 12.0, 2.6, 1.2, 2.0);
  // Roof Skylight Steel Framing + Glass (3 tactical skylight bays + interior clerestory shafts)
  const skylightPositions: [number, number][] = [
    [42.0, -6.0],
    [42.0, 4.0],
    [33.0, -3.5],
  ];
  const skylightPaneMat = new THREE.MeshBasicMaterial({
    color: 0xffd09a,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
  });
  ctx.ownedMaterials.add(skylightPaneMat);
  const shaftGeo = new THREE.CylinderGeometry(1.08, 1.92, 6.85, 18, 1, true);
  ctx.ownedGeometries.add(shaftGeo);
  const shaftTiltQuat = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    new THREE.Vector3(-0.24, 1.0, -0.22).normalize(),
  );

  for (const [sx, sz] of skylightPositions) {
    // Exterior rooftop skylight curb + breakable glass
    addTexturedBox(staticWorldGroup, 3.4, 0.24, 2.6, mats.gunMetalDark, sx, whRoofY + 0.12, sz, 0.5);
    const sky = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.36, 2.3), mats.glass);
    sky.position.set(sx, whRoofY + 0.28, sz);
    staticWorldGroup.add(sky);
    addBoxCollider(sx, whRoofY + 0.22, sz, 3.2, 0.45, 2.4, 'glass', { isThinPenetrable: true });

    // Interior recessed skylight clerestory coffer & dusk sky diffuser pane (y = 7.12)
    addTexturedBox(staticWorldGroup, 3.28, 0.16, 2.48, mats.gunMetalDark, sx, 7.12, sz, 0.5, false, false);
    const diffuserPane = new THREE.Mesh(new THREE.PlaneGeometry(2.88, 2.08), skylightPaneMat);
    diffuserPane.rotation.x = Math.PI / 2;
    diffuserPane.position.set(sx, 7.03, sz);
    staticWorldGroup.add(diffuserPane);

    // Angled Fresnel-faded volumetric dusk sun shaft descending toward East-South
    const shaft = new THREE.Mesh(shaftGeo, mats.skylightShaftMat);
    shaft.position.set(sx + 0.76, 3.62, sz + 0.7);
    shaft.quaternion.copy(shaftTiltQuat);
    staticWorldGroup.add(shaft);
  }

  // Silence unused collider check warning while confirming bounds
  void colliders;
}

/**
 * Builds the Hero Logistics Yard compound details:
 * - South Gate Security Guardhouse, concrete island & raised striped barrier gate arm
 * - Fuel Containment & Generator Pad beside East Warehouse West apron
 * - Reinforced concrete perimeter buttress pilasters & CCTV camera heads
 */
export function buildLogisticsYardHero(ctx: HeroBuildContext): void {
  const { staticWorldGroup, levelRoot, mats, coverNodes, addBoxCollider, nextId, stripeMat } = ctx;

  // -------------------------------------------------------------------------
  // 1. SOUTH GATE SECURITY GUARDHOUSE & BARRIER ISLAND (x = -11.2, z = 46.5)
  //    Leaves main convoy lane (x = -6.6..6.6) 100% open & unobstructed
  // -------------------------------------------------------------------------
  const gx = -11.2;
  const gz = 46.5;
  // Raised concrete curb island
  addTexturedBox(staticWorldGroup, 3.8, 0.14, 4.4, mats.concreteTrim, gx, 0.07, gz, 0.35, false, true);
  // Concrete lower booth walls (y = 0.14..1.24) + corner steel posts
  addTexturedBox(staticWorldGroup, 2.8, 1.1, 2.5, mats.warehouseDado, gx, 0.69, gz, 0.4);
  for (const [cx, cz] of [
    [-1.32, -1.16],
    [1.32, -1.16],
    [-1.32, 1.16],
    [1.32, 1.16],
  ]) {
    addTexturedBox(staticWorldGroup, 0.14, 1.45, 0.14, mats.gunMetalDark, gx + cx, 1.96, gz + cz, 0.6);
  }
  // Wraparound guardhouse glazing + interior console desk/bezel + wall AC unit
  const boothGlass = new THREE.Mesh(new THREE.BoxGeometry(2.62, 1.18, 2.34), mats.glass);
  boothGlass.position.set(gx, 1.88, gz);
  levelRoot.add(boothGlass);
  ctx.ownedGeometries.add(boothGlass.geometry);
  addTexturedBox(staticWorldGroup, 0.95, 0.1, 1.6, mats.gunMetalDark, gx + 0.55, 1.24, gz, 0.6, false);
  addTexturedBox(staticWorldGroup, 0.12, 0.44, 0.78, mats.polymer, gx + 0.55, 1.54, gz, 0.8, false);
  addTexturedBox(staticWorldGroup, 0.06, 0.34, 0.66, mats.coolSecurityGlow, gx + 0.48, 1.54, gz, 1.0, false);
  addTexturedBox(staticWorldGroup, 0.28, 0.42, 0.56, mats.steelStructural, gx - 1.48, 0.85, gz, 0.5);
  // Overhanging dark corrugated canopy roof + amber rotating roof beacon
  addTexturedBox(staticWorldGroup, 3.45, 0.2, 3.15, mats.warehouseCorrugated, gx, 2.78, gz, 0.4);
  addTexturedBox(staticWorldGroup, 3.52, 0.08, 3.22, mats.gunMetalDark, gx, 2.89, gz, 0.5);
  const boothBeacon = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 10), mats.beaconGlow);
  boothBeacon.position.set(gx + 1.1, 3.02, gz + 0.9);
  staticWorldGroup.add(boothBeacon);

  addBoxCollider(gx, 1.5, gz, 2.9, 2.95, 2.6, 'concrete');
  coverNodes.push(
    { id: nextId('cov'), x: gx + 2.1, y: 0, z: gz, normalX: -1, normalZ: 0, halfHeight: 1.2 },
    { id: nextId('cov'), x: gx, y: 0, z: gz - 2.0, normalX: 0, normalZ: 1, halfHeight: 1.2 },
  );

  // Barrier Gate Stanchion (x = -8.4, z = 46.5) with raised 58° gate arm over road curb
  addTexturedBox(staticWorldGroup, 0.46, 1.18, 0.46, mats.safetyOrangeBeam, -8.4, 0.72, gz, 0.6);
  const gateArmPivot = new THREE.Group();
  gateArmPivot.position.set(-8.4, 1.12, gz);
  gateArmPivot.rotation.z = 0.98; // Raised ~56° so road lane has generous overhead clearance
  addTexturedBox(gateArmPivot, 5.2, 0.11, 0.08, mats.hazardConcrete, 2.4, 0, 0, 0.4);
  addTexturedBox(gateArmPivot, 0.52, 0.22, 0.18, mats.gunMetalDark, -0.35, 0, 0, 0.6);
  staticWorldGroup.add(gateArmPivot);
  addBoxCollider(-8.4, 0.65, gz, 0.5, 1.25, 0.5, 'metal');

  // -------------------------------------------------------------------------
  // 2. GENERATOR & BULK DIESEL FUEL CONTAINMENT DEPOT (x = 20.0, z = 12..17.5)
  // -------------------------------------------------------------------------
  // Concrete bund containment pad beside portable_generator (20.2, 0, 12.0)
  addTexturedBox(staticWorldGroup, 3.8, 0.08, 6.4, mats.concreteTrim, 19.9, 0.04, 14.4, 0.35, false, true);
  // Safety-yellow containment lip & corner bollards
  for (const [bx, bz] of [
    [18.1, 11.4],
    [18.1, 17.3],
    [21.6, 17.3],
  ]) {
    const padBollard = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.88, 8), mats.safetyOrangeBeam);
    padBollard.position.set(bx, 0.44, bz);
    padBollard.castShadow = true;
    staticWorldGroup.add(padBollard);
  }
  // Twin Horizontal Cylindrical Diesel Tanks on Steel Saddles at (20.1, 0, 16.0)
  for (const tz of [15.4, 16.6]) {
    for (const sx of [19.3, 20.9]) {
      addTexturedBox(staticWorldGroup, 0.22, 0.52, 0.72, mats.gunMetalDark, sx, 0.3, tz, 0.6);
    }
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 2.15, 14), mats.steelContainerSlate);
    tank.rotation.z = Math.PI / 2;
    tank.position.set(20.1, 0.94, tz);
    tank.castShadow = true;
    tank.receiveShadow = true;
    staticWorldGroup.add(tank);
    // Top fuel filler cap & hazard placard
    addTexturedBox(staticWorldGroup, 0.22, 0.12, 0.22, mats.safetyOrangeBeam, 20.5, 1.44, tz, 0.8);
  }
  // Fuel manifold pipe running toward portable_generator at (20.2, 0, 12.0)
  addTexturedBox(staticWorldGroup, 0.1, 0.1, 2.2, mats.gunMetal, 20.6, 0.28, 14.1, 0.8);
  addBoxCollider(20.1, 0.8, 16.0, 2.35, 1.55, 2.25, 'metal');
  coverNodes.push({
    id: nextId('cov'),
    x: 18.2,
    y: 0,
    z: 16.0,
    normalX: 1,
    normalZ: 0,
    halfHeight: 0.9,
  });

  // -------------------------------------------------------------------------
  // 3. PERIMETER CONCRETE BUTTRESS PILASTERS & CORNER SECURITY CAMERAS
  // -------------------------------------------------------------------------
  for (let s = -54; s <= 54; s += 18) {
    addTexturedBox(staticWorldGroup, 0.95, 3.55, 1.42, mats.concreteTrim, s, 1.78, -72.0, 0.4);
    addTexturedBox(staticWorldGroup, 0.95, 3.55, 1.42, mats.concreteTrim, s, 1.78, 72.0, 0.4);
    addTexturedBox(staticWorldGroup, 1.42, 3.55, 0.95, mats.concreteTrim, -72.0, 1.78, s, 0.4);
    addTexturedBox(staticWorldGroup, 1.42, 3.55, 0.95, mats.concreteTrim, 72.0, 1.78, s, 0.4);
  }

  // Guardhouse canopy corner CCTV overlooking South Gate convoy entry
  addSecurityCameraPod(staticWorldGroup, mats, gx + 1.56, 2.66, gz - 1.38, -Math.PI * 0.72, -0.28);

  // Compound entrance yard chevron markings & gate stop line
  const gateStopLine = new THREE.Mesh(new THREE.PlaneGeometry(12.2, 0.34), stripeMat);
  gateStopLine.rotation.x = -Math.PI / 2;
  gateStopLine.position.set(0, 0.022, 46.5);
  staticWorldGroup.add(gateStopLine);
}
