import * as THREE from 'three';
import { MeshBVH, SAH } from 'three-mesh-bvh';
import type { ColliderBox } from './types';
import { raycastColliderInto } from './physics';

export interface BvhRayHitResult {
  distance: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  collider: ColliderBox;
}

const _ray = new THREE.Ray();
const _dynOut = { dist: 0, nx: 0, ny: 0, nz: 0 };

// 6 faces per box x 2 triangles per face = 12 triangles = 36 vertices
const TRIS_PER_BOX = 12;
const VERTS_PER_BOX = 36;

// Face index mapping: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z
const FACE_NORMALS: readonly [number, number, number][] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function writeBoxTriangles(
  out: Float32Array,
  vertOffset: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): void {
  let ptr = vertOffset * 3;
  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
  ) => {
    out[ptr++] = ax;
    out[ptr++] = ay;
    out[ptr++] = az;
    out[ptr++] = bx;
    out[ptr++] = by;
    out[ptr++] = bz;
    out[ptr++] = cx;
    out[ptr++] = cy;
    out[ptr++] = cz;
  };

  // Face 0: +X
  pushTri(maxX, minY, maxZ, maxX, minY, minZ, maxX, maxY, minZ);
  pushTri(maxX, minY, maxZ, maxX, maxY, minZ, maxX, maxY, maxZ);
  // Face 1: -X
  pushTri(minX, minY, minZ, minX, minY, maxZ, minX, maxY, maxZ);
  pushTri(minX, minY, minZ, minX, maxY, maxZ, minX, maxY, minZ);
  // Face 2: +Y
  pushTri(minX, maxY, maxZ, maxX, maxY, maxZ, maxX, maxY, minZ);
  pushTri(minX, maxY, maxZ, maxX, maxY, minZ, minX, maxY, minZ);
  // Face 3: -Y
  pushTri(minX, minY, minZ, maxX, minY, minZ, maxX, minY, maxZ);
  pushTri(minX, minY, minZ, maxX, minY, maxZ, minX, minY, maxZ);
  // Face 4: +Z
  pushTri(minX, minY, maxZ, maxX, minY, maxZ, maxX, maxY, maxZ);
  pushTri(minX, minY, maxZ, maxX, maxY, maxZ, minX, maxY, maxZ);
  // Face 5: -Z
  pushTri(maxX, minY, minZ, minX, minY, minZ, minX, maxY, minZ);
  pushTri(maxX, minY, minZ, minX, maxY, minZ, maxX, maxY, minZ);
}

function writeObbTriangles(
  out: Float32Array,
  vertOffset: number,
  cx: number,
  cy: number,
  cz: number,
  hx: number,
  hy: number,
  hz: number,
  cosYaw: number,
  sinYaw: number,
): void {
  let ptr = vertOffset * 3;
  const pushWorldVert = (lx: number, ly: number, lz: number) => {
    out[ptr++] = cx + lx * cosYaw + lz * sinYaw;
    out[ptr++] = cy + ly;
    out[ptr++] = cz - lx * sinYaw + lz * cosYaw;
  };
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cxL: number, cyL: number, czL: number,
  ) => {
    pushWorldVert(ax, ay, az);
    pushWorldVert(bx, by, bz);
    pushWorldVert(cxL, cyL, czL);
  };

  // Face 0: +X
  pushTri(hx, -hy, hz, hx, -hy, -hz, hx, hy, -hz);
  pushTri(hx, -hy, hz, hx, hy, -hz, hx, hy, hz);
  // Face 1: -X
  pushTri(-hx, -hy, -hz, -hx, -hy, hz, -hx, hy, hz);
  pushTri(-hx, -hy, -hz, -hx, hy, hz, -hx, hy, -hz);
  // Face 2: +Y
  pushTri(-hx, hy, hz, hx, hy, hz, hx, hy, -hz);
  pushTri(-hx, hy, hz, hx, hy, -hz, -hx, hy, -hz);
  // Face 3: -Y
  pushTri(-hx, -hy, -hz, hx, -hy, -hz, hx, -hy, hz);
  pushTri(-hx, -hy, -hz, hx, -hy, hz, -hx, -hy, hz);
  // Face 4: +Z
  pushTri(-hx, -hy, hz, hx, -hy, hz, hx, hy, hz);
  pushTri(-hx, -hy, hz, hx, hy, hz, -hx, hy, hz);
  // Face 5: -Z
  pushTri(hx, -hy, -hz, -hx, -hy, -hz, -hx, hy, -hz);
  pushTri(hx, -hy, -hz, -hx, hy, -hz, hx, hy, -hz);
}

/**
 * Spatial BVH acceleration structure over all static bullet-blocking world AABB/OBB colliders.
 * Dynamic colliders (destructible crates/drums/glass, hinged doors, and moving traffic) remain evaluated dynamically
 * so runtime destruction, door rotation, and traffic movement preserve 100% behavioral accuracy.
 */
export class StaticWorldBVH {
  public readonly geometry: THREE.BufferGeometry;
  public readonly bvh: MeshBVH;
  public readonly staticColliders: ColliderBox[];
  public readonly dynamicColliders: ColliderBox[];
  public readonly triangleCount: number;
  private disposed = false;

  constructor(colliders: readonly ColliderBox[]) {
    this.staticColliders = [];
    this.dynamicColliders = [];

    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      if (c.destructibleId || c.doorId || c.isDynamic || c.slope) {
        this.dynamicColliders.push(c);
      } else if (c.blocksBullets) {
        this.staticColliders.push(c);
      }
    }

    const staticCount = this.staticColliders.length;
    this.triangleCount = staticCount * TRIS_PER_BOX;
    const positions = new Float32Array(Math.max(1, staticCount) * VERTS_PER_BOX * 3);

    for (let i = 0; i < staticCount; i++) {
      const b = this.staticColliders[i];
      if (b.obb) {
        writeObbTriangles(
          positions,
          i * VERTS_PER_BOX,
          b.obb.cx,
          b.obb.cy,
          b.obb.cz,
          b.obb.hx,
          b.obb.hy,
          b.obb.hz,
          b.obb.cosYaw,
          b.obb.sinYaw,
        );
      } else {
        writeBoxTriangles(
          positions,
          i * VERTS_PER_BOX,
          b.minX,
          b.minY,
          b.minZ,
          b.maxX,
          b.maxY,
          b.maxZ,
        );
      }
    }

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.bvh = new MeshBVH(this.geometry, {
      strategy: SAH,
      maxDepth: 28,
      targetLeafSize: 4,
      setBoundingBox: true,
    });
  }

  public raycastFirst(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    ignoreColliderId?: string,
  ): BvhRayHitResult | null {
    if (this.disposed) return null;

    let bestDist = maxDistance;
    let bestHit: BvhRayHitResult | null = null;

    // 1. BVH traversal across static world geometry
    if (this.staticColliders.length > 0) {
      let curDist = 0;
      for (let attempt = 0; attempt < 4; attempt++) {
        _ray.origin.set(ox + dx * curDist, oy + dy * curDist, oz + dz * curDist);
        _ray.direction.set(dx, dy, dz);
        const remaining = bestDist - curDist;
        if (remaining <= 0) break;

        const hit = this.bvh.raycastFirst(_ray, THREE.FrontSide, 0, remaining);
        if (!hit || hit.faceIndex == null) break;

        const faceIndex = hit.faceIndex;
        const totalDist = curDist + hit.distance;
        if (totalDist >= bestDist) break;

        const colliderIdx = Math.floor(faceIndex / TRIS_PER_BOX);
        const collider = this.staticColliders[colliderIdx];
        if (!collider || !collider.blocksBullets || (ignoreColliderId && collider.id === ignoreColliderId)) {
          curDist = totalDist + 0.002;
          continue;
        }

        const faceGroup = Math.floor((faceIndex % TRIS_PER_BOX) / 2);
        const n = FACE_NORMALS[faceGroup] ?? FACE_NORMALS[0];
        let nx = n[0];
        const ny = n[1];
        let nz = n[2];
        if (collider.obb && ny === 0) {
          nx = n[0] * collider.obb.cosYaw + n[2] * collider.obb.sinYaw;
          nz = -n[0] * collider.obb.sinYaw + n[2] * collider.obb.cosYaw;
        }

        bestDist = totalDist;
        bestHit = {
          distance: totalDist,
          pointX: ox + dx * totalDist,
          pointY: oy + dy * totalDist,
          pointZ: oz + dz * totalDist,
          normalX: nx,
          normalY: ny,
          normalZ: nz,
          collider,
        };
        break;
      }
    }

    // 2. Dynamic subset slab AABB/OBB check (destructibles, doors, moving traffic)
    if (this.dynamicColliders.length > 0) {
      for (let i = 0; i < this.dynamicColliders.length; i++) {
        const b = this.dynamicColliders[i];
        if (!b.blocksBullets) continue;
        if (ignoreColliderId && b.id === ignoreColliderId) continue;

        if (raycastColliderInto(ox, oy, oz, dx, dy, dz, b, bestDist, _dynOut)) {
          bestDist = _dynOut.dist;
          bestHit = {
            distance: _dynOut.dist,
            pointX: ox + dx * _dynOut.dist,
            pointY: oy + dy * _dynOut.dist,
            pointZ: oz + dz * _dynOut.dist,
            normalX: _dynOut.nx,
            normalY: _dynOut.ny,
            normalZ: _dynOut.nz,
            collider: b,
          };
        }
      }
    }

    return bestHit;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.geometry.dispose();
  }
}

/**
 * Pure benchmark helper comparing brute-force linear AABB/OBB raycasts against StaticWorldBVH.
 */
export function benchmarkRaycastVsBvh(
  colliders: readonly ColliderBox[],
  rayCount = 800,
): {
  naiveMs: number;
  bvhMs: number;
  speedupRatio: number;
  bvhTriangles: number;
  parityMismatches: number;
} {
  const bvh = new StaticWorldBVH(colliders);
  let seed = 424242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const rays: { ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }[] = [];
  for (let i = 0; i < rayCount; i++) {
    const ox = (rand() * 2 - 1) * 60;
    const oy = 0.5 + rand() * 8;
    const oz = (rand() * 2 - 1) * 60;
    const theta = rand() * Math.PI * 2;
    const pitch = (rand() - 0.5) * 0.6;
    const cp = Math.cos(pitch);
    rays.push({
      ox,
      oy,
      oz,
      dx: Math.cos(theta) * cp,
      dy: Math.sin(pitch),
      dz: Math.sin(theta) * cp,
    });
  }

  const naiveOut: { dist: number; nx: number; ny: number; nz: number } = { dist: 0, nx: 0, ny: 0, nz: 0 };
  const naiveCast = (ox: number, oy: number, oz: number, dx: number, dy: number, dz: number) => {
    let bestDist = 140;
    let bestId: string | null = null;
    for (let i = 0; i < colliders.length; i++) {
      const b = colliders[i];
      if (!b.blocksBullets) continue;
      if (raycastColliderInto(ox, oy, oz, dx, dy, dz, b, bestDist, naiveOut)) {
        bestDist = naiveOut.dist;
        bestId = b.id;
      }
    }
    return bestId ? { dist: bestDist, id: bestId } : null;
  };

  let parityMismatches = 0;
  for (let i = 0; i < rayCount; i++) {
    const r = rays[i];
    const nHit = naiveCast(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
    const bHit = bvh.raycastFirst(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz, 140);
    if ((nHit === null) !== (bHit === null)) {
      parityMismatches++;
    } else if (nHit && bHit && Math.abs(nHit.dist - bHit.distance) > 1e-3) {
      parityMismatches++;
    }
  }

  // Warmup pass for JIT stability before timing
  for (let i = 0; i < Math.min(250, rayCount); i++) {
    const r = rays[i];
    naiveCast(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
    bvh.raycastFirst(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz, 140);
  }

  let naiveMs = 0;
  let bvhMs = 0;
  for (let pass = 0; pass < 6; pass++) {
    const naiveFirst = pass % 2 === 0;
    if (naiveFirst) {
      const t0 = performance.now();
      for (let i = 0; i < rayCount; i++) {
        const r = rays[i];
        naiveCast(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
      }
      naiveMs += performance.now() - t0;
      const t1 = performance.now();
      for (let i = 0; i < rayCount; i++) {
        const r = rays[i];
        bvh.raycastFirst(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz, 140);
      }
      bvhMs += performance.now() - t1;
    } else {
      const t1 = performance.now();
      for (let i = 0; i < rayCount; i++) {
        const r = rays[i];
        bvh.raycastFirst(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz, 140);
      }
      bvhMs += performance.now() - t1;
      const t0 = performance.now();
      for (let i = 0; i < rayCount; i++) {
        const r = rays[i];
        naiveCast(r.ox, r.oy, r.oz, r.dx, r.dy, r.dz);
      }
      naiveMs += performance.now() - t0;
    }
  }

  const bvhTriangles = bvh.triangleCount;
  bvh.dispose();

  return {
    naiveMs,
    bvhMs,
    speedupRatio: bvhMs > 0 ? naiveMs / bvhMs : 1,
    bvhTriangles,
    parityMismatches,
  };
}
