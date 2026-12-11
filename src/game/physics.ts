import type {
  ColliderBox,
  ColliderObb,
  CoverNode,
  EnemyArchetype,
  QualityMode,
  RunSummary,
  SmokeVolume,
  SurfaceMaterial,
} from './types';
import { CONCRETE_SUPPORT_HALF_EXTENT } from './levelLayout';
import { MOVEMENT_CONFIG } from './movementConfig';

export interface StaticBvhAccelerator {
  readonly triangleCount: number;
  raycastFirst(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDistance: number,
    ignoreColliderId?: string,
  ): RayHitResult | null;
}

const colliderBvhRegistry = new WeakMap<readonly ColliderBox[], StaticBvhAccelerator>();

export function registerStaticBvh(
  colliders: readonly ColliderBox[],
  bvh: StaticBvhAccelerator,
): void {
  colliderBvhRegistry.set(colliders, bvh);
}

export function unregisterStaticBvh(colliders: readonly ColliderBox[]): void {
  colliderBvhRegistry.delete(colliders);
}

export function hasStaticBvh(colliders: readonly ColliderBox[]): boolean {
  return colliderBvhRegistry.has(colliders);
}

export interface RayHitResult {
  distance: number;
  pointX: number;
  pointY: number;
  pointZ: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  collider: ColliderBox;
}

export interface ColliderRayOut {
  dist: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface ColliderSurfaceSample {
  hit: boolean;
  topY: number;
  nx: number;
  ny: number;
  nz: number;
  slopeDeg: number;
  material: SurfaceMaterial;
}

const _rayScratch: ColliderRayOut = { dist: 0, nx: 0, ny: 0, nz: 0 };

/**
 * Evaluates the top walkable/blocking surface elevation and unit normal of a ColliderBox
 * at horizontal position (x, z) within `footRadius`, supporting AABB, rotated OBB, and slope wedges.
 */
export function evaluateColliderSurfaceAtXZ(
  box: ColliderBox,
  x: number,
  z: number,
  footRadius: number,
  out: ColliderSurfaceSample,
): boolean {
  const rSq = footRadius * footRadius;
  let localX = x;
  let localZ = z;
  let hx = (box.maxX - box.minX) * 0.5;
  let hz = (box.maxZ - box.minZ) * 0.5;

  if (box.obb) {
    const obb = box.obb;
    const rx = x - obb.cx;
    const rz = z - obb.cz;
    localX = rx * obb.cosYaw - rz * obb.sinYaw;
    localZ = rx * obb.sinYaw + rz * obb.cosYaw;
    hx = obb.hx;
    hz = obb.hz;
    const clx = Math.max(-hx, Math.min(localX, hx));
    const clz = Math.max(-hz, Math.min(localZ, hz));
    const dlx = localX - clx;
    const dlz = localZ - clz;
    if (dlx * dlx + dlz * dlz >= rSq) {
      out.hit = false;
      return false;
    }
  } else {
    const cx = Math.max(box.minX, Math.min(x, box.maxX));
    const cz = Math.max(box.minZ, Math.min(z, box.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz >= rSq) {
      out.hit = false;
      return false;
    }
  }

  if (!box.slope) {
    out.hit = true;
    out.topY = box.maxY;
    out.nx = 0;
    out.ny = 1;
    out.nz = 0;
    out.slopeDeg = 0;
    out.material = box.material;
    return true;
  }

  const slope = box.slope;
  let run = 0;
  let t = 0;
  if (box.obb) {
    if (slope.axis === 'x') {
      run = Math.max(1e-4, hx * 2);
      const clamped = Math.max(-hx, Math.min(localX, hx));
      t = slope.dir === 1 ? (clamped + hx) / run : (hx - clamped) / run;
    } else {
      run = Math.max(1e-4, hz * 2);
      const clamped = Math.max(-hz, Math.min(localZ, hz));
      t = slope.dir === 1 ? (clamped + hz) / run : (hz - clamped) / run;
    }
  } else {
    if (slope.axis === 'x') {
      run = Math.max(1e-4, box.maxX - box.minX);
      const clamped = Math.max(box.minX, Math.min(x, box.maxX));
      t = slope.dir === 1 ? (clamped - box.minX) / run : (box.maxX - clamped) / run;
    } else {
      run = Math.max(1e-4, box.maxZ - box.minZ);
      const clamped = Math.max(box.minZ, Math.min(z, box.maxZ));
      t = slope.dir === 1 ? (clamped - box.minZ) / run : (box.maxZ - clamped) / run;
    }
  }

  t = Math.max(0, Math.min(1, t));
  const rise = slope.highY - slope.lowY;
  const hyp = Math.hypot(run, rise) || 1;
  const lny = run / hyp;
  const nHoriz = (-slope.dir * rise) / hyp;
  let lnx = slope.axis === 'x' ? nHoriz : 0;
  let lnz = slope.axis === 'z' ? nHoriz : 0;

  if (box.obb) {
    const wx = lnx * box.obb.cosYaw + lnz * box.obb.sinYaw;
    const wz = -lnx * box.obb.sinYaw + lnz * box.obb.cosYaw;
    lnx = wx;
    lnz = wz;
  }

  out.hit = true;
  out.topY = slope.lowY + t * rise;
  out.nx = lnx;
  out.ny = lny;
  out.nz = lnz;
  out.slopeDeg = Math.atan2(Math.abs(rise), run) * (180 / Math.PI);
  out.material = box.material;
  return true;
}

/**
 * Computes world-space OBB and tight enclosing AABB bounds for a Y-rotated hinge door or prop.
 */
export function computeRotatedObbBounds(
  hingeX: number,
  minY: number,
  maxY: number,
  hingeZ: number,
  localCenterX: number,
  localCenterZ: number,
  hx: number,
  hz: number,
  yawRad: number,
): {
  obb: ColliderObb;
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
} {
  const cosYaw = Math.cos(yawRad);
  const sinYaw = Math.sin(yawRad);
  const cx = hingeX + localCenterX * cosYaw + localCenterZ * sinYaw;
  const cz = hingeZ - localCenterX * sinYaw + localCenterZ * cosYaw;
  const hy = (maxY - minY) * 0.5;
  const cy = minY + hy;
  const extX = Math.abs(hx * cosYaw) + Math.abs(hz * sinYaw);
  const extZ = Math.abs(hx * sinYaw) + Math.abs(hz * cosYaw);
  return {
    obb: { cx, cy, cz, hx, hy, hz, cosYaw, sinYaw },
    minX: cx - extX,
    minY,
    minZ: cz - extZ,
    maxX: cx + extX,
    maxY,
    maxZ: cz + extZ,
  };
}

/**
 * Tests a ray against a single ColliderBox (supporting rotated OBB when present) without allocation.
 */
export function raycastColliderInto(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  b: ColliderBox,
  maxDist: number,
  out: ColliderRayOut,
): boolean {
  const obb = b.obb;
  if (!obb && !b.slope) {
    const invDx = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
    const invDy = Math.abs(dy) > 1e-8 ? 1 / dy : 1e8;
    const invDz = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;

    const tx1 = (b.minX - ox) * invDx;
    const tx2 = (b.maxX - ox) * invDx;
    let tmin = Math.min(tx1, tx2);
    let tmax = Math.max(tx1, tx2);
    let hitNormalAxis = 0;
    let hitNormalSign = dx > 0 ? -1 : 1;

    const ty1 = (b.minY - oy) * invDy;
    const ty2 = (b.maxY - oy) * invDy;
    const tyMin = Math.min(ty1, ty2);
    const tyMax = Math.max(ty1, ty2);

    if (tyMin > tmin) {
      tmin = tyMin;
      hitNormalAxis = 1;
      hitNormalSign = dy > 0 ? -1 : 1;
    }
    if (tyMax < tmax) tmax = tyMax;
    if (tmin > tmax) return false;

    const tz1 = (b.minZ - oz) * invDz;
    const tz2 = (b.maxZ - oz) * invDz;
    const tzMin = Math.min(tz1, tz2);
    const tzMax = Math.max(tz1, tz2);

    if (tzMin > tmin) {
      tmin = tzMin;
      hitNormalAxis = 2;
      hitNormalSign = dz > 0 ? -1 : 1;
    }
    if (tzMax < tmax) tmax = tzMax;

    if (tmin <= tmax && tmin >= 0 && tmin < maxDist) {
      out.dist = tmin;
      out.nx = hitNormalAxis === 0 ? hitNormalSign : 0;
      out.ny = hitNormalAxis === 1 ? hitNormalSign : 0;
      out.nz = hitNormalAxis === 2 ? hitNormalSign : 0;
      return true;
    }
    return false;
  }

  const cx = obb ? obb.cx : (b.minX + b.maxX) * 0.5;
  const cy = obb ? obb.cy : (b.minY + b.maxY) * 0.5;
  const cz = obb ? obb.cz : (b.minZ + b.maxZ) * 0.5;
  const hx = obb ? obb.hx : (b.maxX - b.minX) * 0.5;
  const hy = obb ? obb.hy : (b.maxY - b.minY) * 0.5;
  const hz = obb ? obb.hz : (b.maxZ - b.minZ) * 0.5;
  const cosYaw = obb ? obb.cosYaw : 1;
  const sinYaw = obb ? obb.sinYaw : 0;

  const rx = ox - cx;
  const ry = oy - cy;
  const rz = oz - cz;
  const lox = rx * cosYaw - rz * sinYaw;
  const loy = ry;
  const loz = rx * sinYaw + rz * cosYaw;

  const ldx = dx * cosYaw - dz * sinYaw;
  const ldy = dy;
  const ldz = dx * sinYaw + dz * cosYaw;

  const invX = Math.abs(ldx) > 1e-8 ? 1 / ldx : 1e8;
  const invY = Math.abs(ldy) > 1e-8 ? 1 / ldy : 1e8;
  const invZ = Math.abs(ldz) > 1e-8 ? 1 / ldz : 1e8;

  const tx1 = (-hx - lox) * invX;
  const tx2 = (hx - lox) * invX;
  let tmin = Math.min(tx1, tx2);
  let tmax = Math.max(tx1, tx2);
  let hitAxis = 0;
  let hitSign = ldx > 0 ? -1 : 1;

  const ty1 = (-hy - loy) * invY;
  const ty2 = (hy - loy) * invY;
  const tyMin = Math.min(ty1, ty2);
  const tyMax = Math.max(ty1, ty2);

  if (tyMin > tmin) {
    tmin = tyMin;
    hitAxis = 1;
    hitSign = ldy > 0 ? -1 : 1;
  }
  if (tyMax < tmax) tmax = tyMax;
  if (tmin > tmax) return false;

  const tz1 = (-hz - loz) * invZ;
  const tz2 = (hz - loz) * invZ;
  const tzMin = Math.min(tz1, tz2);
  const tzMax = Math.max(tz1, tz2);

  if (tzMin > tmin) {
    tmin = tzMin;
    hitAxis = 2;
    hitSign = ldz > 0 ? -1 : 1;
  }
  if (tzMax < tmax) tmax = tzMax;
  if (tmin > tmax) return false;

  // Clip against inclined half-space if ColliderBox is a wedge ramp
  let slopeNormalX = 0;
  let slopeNormalY = 1;
  let slopeNormalZ = 0;
  let hitSlopePlane = false;
  if (b.slope) {
    const s = b.slope;
    const run = Math.max(1e-4, s.axis === 'x' ? hx * 2 : hz * 2);
    const rise = s.highY - s.lowY;
    const hyp = Math.hypot(run, rise) || 1;
    const sny = run / hyp;
    const snHoriz = (-s.dir * rise) / hyp;
    const snx = s.axis === 'x' ? snHoriz : 0;
    const snz = s.axis === 'z' ? snHoriz : 0;
    // Reference point on ramp plane in local coords: low edge center (localLowY = s.lowY - cy)
    const refC = -s.dir * (s.axis === 'x' ? hx : hz);
    const refPx = s.axis === 'x' ? refC : 0;
    const refPy = s.lowY - cy;
    const refPz = s.axis === 'z' ? refC : 0;
    const signedDist0 = (lox - refPx) * snx + (loy - refPy) * sny + (loz - refPz) * snz;
    const nDotD = ldx * snx + ldy * sny + ldz * snz;
    if (Math.abs(nDotD) < 1e-8) {
      if (signedDist0 > 0) return false;
    } else {
      const tPlane = -signedDist0 / nDotD;
      if (nDotD < 0) {
        if (tPlane > tmin) {
          tmin = tPlane;
          hitSlopePlane = true;
          slopeNormalX = snx;
          slopeNormalY = sny;
          slopeNormalZ = snz;
        }
      } else {
        if (tPlane < tmax) tmax = tPlane;
      }
      if (tmin > tmax) return false;
    }
  }

  if (tmin <= tmax && tmin >= 0 && tmin < maxDist) {
    const lnx = hitSlopePlane ? slopeNormalX : hitAxis === 0 ? hitSign : 0;
    const lny = hitSlopePlane ? slopeNormalY : hitAxis === 1 ? hitSign : 0;
    const lnz = hitSlopePlane ? slopeNormalZ : hitAxis === 2 ? hitSign : 0;
    out.dist = tmin;
    out.nx = lnx * cosYaw + lnz * sinYaw;
    out.ny = lny;
    out.nz = -lnx * sinYaw + lnz * cosYaw;
    return true;
  }
  return false;
}

/**
 * Resolves horizontal (XZ) circle vs AABB/OBB collisions for a player/AI capsule.
 * Supports stepping up onto low surfaces (e.g. stairs/ramps/curbs up to stepHeight).
 */
export function resolveCapsuleXZ(
  pos: { x: number; y: number; z: number },
  radius: number,
  height: number,
  colliders: readonly ColliderBox[],
  stepHeight = 0.42,
): { steppedUpY: number | null } {
  let steppedUpY: number | null = null;
  const radiusSq = radius * radius;

  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < colliders.length; i++) {
      const box = colliders[i];
      if (!box.blocksMovement) continue;

      // Vertical overlap check
      if (pos.y + height <= box.minY + 0.01 || pos.y >= box.maxY - 0.01) {
        continue;
      }

      const obb = box.obb;
      if (obb) {
        const relX = pos.x - obb.cx;
        const relZ = pos.z - obb.cz;
        const lx = relX * obb.cosYaw - relZ * obb.sinYaw;
        const lz = relX * obb.sinYaw + relZ * obb.cosYaw;

        const clx = Math.max(-obb.hx, Math.min(lx, obb.hx));
        const clz = Math.max(-obb.hz, Math.min(lz, obb.hz));
        const dlx = lx - clx;
        const dlz = lz - clz;
        const distSq = dlx * dlx + dlz * dlz;
        if (distSq >= radiusSq) continue;

        const heightDiff = box.maxY - pos.y;
        if (heightDiff > 0 && heightDiff <= stepHeight) {
          if (steppedUpY === null || box.maxY > steppedUpY) {
            steppedUpY = box.maxY;
          }
          continue;
        }

        let pushLx = 0;
        let pushLz = 0;
        if (distSq > 1e-8) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          pushLx = (dlx / dist) * overlap;
          pushLz = (dlz / dist) * overlap;
        } else {
          const penNegX = lx + obb.hx;
          const penPosX = obb.hx - lx;
          const penNegZ = lz + obb.hz;
          const penPosZ = obb.hz - lz;
          const minPen = Math.min(penNegX, penPosX, penNegZ, penPosZ);
          if (minPen === penNegX) pushLx = -(penNegX + radius);
          else if (minPen === penPosX) pushLx = penPosX + radius;
          else if (minPen === penNegZ) pushLz = -(penNegZ + radius);
          else pushLz = penPosZ + radius;
        }

        pos.x += pushLx * obb.cosYaw + pushLz * obb.sinYaw;
        pos.z += -pushLx * obb.sinYaw + pushLz * obb.cosYaw;
        continue;
      }

      const closestX = Math.max(box.minX, Math.min(pos.x, box.maxX));
      const closestZ = Math.max(box.minZ, Math.min(pos.z, box.maxZ));

      const dx = pos.x - closestX;
      const dz = pos.z - closestZ;
      const distSq = dx * dx + dz * dz;

      if (distSq >= radiusSq) continue;

      // Check step-up eligibility (ramp/crate lip/curb)
      const heightDiff = box.maxY - pos.y;
      if (heightDiff > 0 && heightDiff <= stepHeight) {
        if (steppedUpY === null || box.maxY > steppedUpY) {
          steppedUpY = box.maxY;
        }
        continue;
      }

      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const overlap = radius - dist;
        pos.x += (dx / dist) * overlap;
        pos.z += (dz / dist) * overlap;
      } else {
        // Center is inside box; push out along shallowest axis
        const penLeft = pos.x - box.minX;
        const penRight = box.maxX - pos.x;
        const penFront = pos.z - box.minZ;
        const penBack = box.maxZ - pos.z;
        const minPen = Math.min(penLeft, penRight, penFront, penBack);

        if (minPen === penLeft) pos.x = box.minX - radius;
        else if (minPen === penRight) pos.x = box.maxX + radius;
        else if (minPen === penFront) pos.z = box.minZ - radius;
        else pos.z = box.maxZ + radius;
      }
    }
  }

  return { steppedUpY };
}

const _groundSurfScratch: ColliderSurfaceSample = {
  hit: false,
  topY: 0,
  nx: 0,
  ny: 1,
  nz: 0,
  slopeDeg: 0,
  material: 'dirt',
};

/**
 * Computes highest walkable surface Y beneath a capsule footprint (supporting sloped ramps).
 */
export function resolveGroundSupportY(
  x: number,
  y: number,
  z: number,
  radius: number,
  colliders: readonly ColliderBox[],
  baseGroundY = 0,
  maxSlopeDeg = 46,
): { groundY: number; material: SurfaceMaterial; nx?: number; ny?: number; nz?: number; slopeDeg?: number } {
  let highest = baseGroundY;
  let material: SurfaceMaterial = 'dirt';
  let nx = 0;
  let ny = 1;
  let nz = 0;
  let slopeDeg = 0;

  // Asphalt courtyard region inside expanded 3-zone compound [-73, 73]
  if (
    Math.abs(x) <= CONCRETE_SUPPORT_HALF_EXTENT &&
    Math.abs(z) <= CONCRETE_SUPPORT_HALF_EXTENT
  ) {
    material = 'concrete';
  }

  const footRadius = radius * 0.72;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.blocksMovement) continue;
    if (!b.slope && b.maxY > y + 0.45) continue;

    if (!evaluateColliderSurfaceAtXZ(b, x, z, footRadius, _groundSurfScratch)) continue;
    if (_groundSurfScratch.topY > y + 0.45) continue;
    if (_groundSurfScratch.slopeDeg > maxSlopeDeg) continue;

    if (_groundSurfScratch.topY > highest) {
      highest = _groundSurfScratch.topY;
      material = _groundSurfScratch.material;
      nx = _groundSurfScratch.nx;
      ny = _groundSurfScratch.ny;
      nz = _groundSurfScratch.nz;
      slopeDeg = _groundSurfScratch.slopeDeg;
    }
  }

  return { groundY: highest, material, nx, ny, nz, slopeDeg };
}

/**
 * Zero-allocation walkable surface Y query beneath an individual foot XZ position
 * for procedural stair/ramp/curb foot placement IK.
 */
export function sampleFootGroundY(
  x: number,
  refY: number,
  z: number,
  colliders: readonly ColliderBox[],
  baseGroundY = 0,
  footRadius = 0.12,
  maxSlopeDeg = 46,
): number {
  let highest = baseGroundY;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.blocksMovement) continue;
    if (!b.slope && b.maxY > refY + 0.45) continue;
    if (!evaluateColliderSurfaceAtXZ(b, x, z, footRadius, _groundSurfScratch)) continue;
    if (_groundSurfScratch.topY > refY + 0.45) continue;
    if (_groundSurfScratch.slopeDeg > maxSlopeDeg) continue;
    if (_groundSurfScratch.topY > highest) {
      highest = _groundSurfScratch.topY;
    }
  }
  return highest;
}

/**
 * Fast slab-method ray vs AABB/OBB intersection against world colliders.
 * Returns the closest hit within maxDistance, or null.
 */
export function raycastBoxes(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  maxDistance: number,
  colliders: readonly ColliderBox[],
  ignoreColliderId?: string,
): RayHitResult | null {
  const bvh = colliderBvhRegistry.get(colliders);
  if (bvh) {
    return bvh.raycastFirst(ox, oy, oz, dx, dy, dz, maxDistance, ignoreColliderId);
  }

  let bestDist = maxDistance;
  let bestHit: RayHitResult | null = null;

  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.blocksBullets) continue;
    if (ignoreColliderId && b.id === ignoreColliderId) continue;

    if (raycastColliderInto(ox, oy, oz, dx, dy, dz, b, bestDist, _rayScratch)) {
      bestDist = _rayScratch.dist;
      bestHit = {
        distance: _rayScratch.dist,
        pointX: ox + dx * _rayScratch.dist,
        pointY: oy + dy * _rayScratch.dist,
        pointZ: oz + dz * _rayScratch.dist,
        normalX: _rayScratch.nx,
        normalY: _rayScratch.ny,
        normalZ: _rayScratch.nz,
        collider: b,
      };
    }
  }

  return bestHit;
}

/**
 * Ray vs sphere check for fast enemy hitbox/headshot evaluation.
 */
export function raycastSphere(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  maxDistance: number,
): number | null {
  const fx = ox - cx;
  const fy = oy - cy;
  const fz = oz - cz;
  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  const disc = b * b - 4 * c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const t1 = (-b - sqrtDisc) * 0.5;
  if (t1 >= 0 && t1 <= maxDistance) return t1;
  const t2 = (-b + sqrtDisc) * 0.5;
  if (t2 >= 0 && t2 <= maxDistance) return t2;
  return null;
}

/**
 * Exact analytic ray vs finite 3D capsule [A, B] of given radius.
 * Returns closest non-negative distance <= maxDistance, or null.
 */
export function raycastCapsule(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
  maxDistance: number,
): number | null {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  if (abLenSq < 1e-8) {
    return raycastSphere(ox, oy, oz, dx, dy, dz, ax, ay, az, radius, maxDistance);
  }

  const aox = ox - ax;
  const aoy = oy - ay;
  const aoz = oz - az;
  const rSq = radius * radius;

  const dDotAb = dx * abx + dy * aby + dz * abz;
  const aoDotAb = aox * abx + aoy * aby + aoz * abz;
  const dDotD = dx * dx + dy * dy + dz * dz;
  const aoDotD = aox * dx + aoy * dy + aoz * dz;
  const aoDotAo = aox * aox + aoy * aoy + aoz * aoz;

  let bestT = maxDistance;
  let hit = false;

  // 1. Finite cylinder body test
  const a = abLenSq * dDotD - dDotAb * dDotAb;
  const bHalf = abLenSq * aoDotD - aoDotAb * dDotAb;
  const c = abLenSq * (aoDotAo - rSq) - aoDotAb * aoDotAb;

  // Origin inside finite cylinder check
  if (c <= 0 && aoDotAb >= 0 && aoDotAb <= abLenSq) {
    return 0;
  }

  if (a > 1e-8) {
    const disc = bHalf * bHalf - a * c;
    if (disc >= 0) {
      const sqrtD = Math.sqrt(disc);
      const tCyl = (-bHalf - sqrtD) / a;
      if (tCyl >= 0 && tCyl <= bestT) {
        const yProj = aoDotAb + tCyl * dDotAb;
        if (yProj >= 0 && yProj <= abLenSq) {
          bestT = tCyl;
          hit = true;
        }
      }
    }
  }

  // 2. Hemisphere endcap spheres at A and B (also catches point-blank inside caps)
  const checkCap = (cx: number, cy: number, cz: number) => {
    const fx = ox - cx;
    const fy = oy - cy;
    const fz = oz - cz;
    const capB = fx * dx + fy * dy + fz * dz;
    const capC = fx * fx + fy * fy + fz * fz - rSq;
    if (capC <= 0) {
      bestT = 0;
      hit = true;
      return;
    }
    const disc = capB * capB - dDotD * capC;
    if (disc < 0) return;
    const tEntry = (-capB - Math.sqrt(disc)) / Math.max(1e-8, dDotD);
    if (tEntry >= 0 && tEntry <= bestT) {
      bestT = tEntry;
      hit = true;
    }
  };

  checkCap(ax, ay, az);
  checkCap(bx, by, bz);

  return hit ? bestT : null;
}

export function rayIntersectsSmoke(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  smokes: readonly SmokeVolume[],
): boolean {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const lenSq = vx * vx + vy * vy + vz * vz;

  for (let i = 0; i < smokes.length; i++) {
    const s = smokes[i];
    if (s.remainingTime <= 0) continue;
    let t = 0;
    if (lenSq > 1e-8) {
      t = ((s.x - ax) * vx + (s.y - ay) * vy + (s.z - az) * vz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
    }
    const cx = ax + vx * t - s.x;
    const cy = ay + vy * t - s.y;
    const cz = az + vz * t - s.z;
    if (cx * cx + cy * cy + cz * cz <= s.radius * s.radius) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether there is an unobstructed line of sight between two 3D points.
 */
export function hasLineOfSight(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: readonly ColliderBox[],
  smokes?: readonly SmokeVolume[],
): boolean {
  if (smokes && smokes.length > 0 && rayIntersectsSmoke(ax, ay, az, bx, by, bz, smokes)) {
    return false;
  }
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const dist = Math.hypot(vx, vy, vz);
  if (dist < 0.05) return true;
  const inv = 1 / dist;
  const hit = raycastBoxes(ax, ay, az, vx * inv, vy * inv, vz * inv, dist - 0.15, colliders);
  return hit === null;
}

export interface BallisticStepResult {
  nextX: number;
  nextY: number;
  nextZ: number;
  nextVx: number;
  nextVy: number;
  nextVz: number;
  dirX: number;
  dirY: number;
  dirZ: number;
  segLen: number;
}

/**
 * Advances a ballistic projectile over dt with gravity acceleration.
 */
export function stepBallisticSegment(
  pos: { x: number; y: number; z: number },
  vel: { vx: number; vy: number; vz: number },
  gravity: number,
  dt: number,
): BallisticStepResult {
  const nextVx = vel.vx;
  const nextVy = vel.vy - gravity * dt;
  const nextVz = vel.vz;
  const nextX = pos.x + nextVx * dt;
  const nextY = pos.y + (vel.vy + nextVy) * 0.5 * dt;
  const nextZ = pos.z + nextVz * dt;

  const sx = nextX - pos.x;
  const sy = nextY - pos.y;
  const sz = nextZ - pos.z;
  const segLen = Math.hypot(sx, sy, sz);
  const inv = segLen > 1e-8 ? 1 / segLen : 0;

  return {
    nextX,
    nextY,
    nextZ,
    nextVx,
    nextVy,
    nextVz,
    dirX: sx * inv,
    dirY: sy * inv,
    dirZ: sz * inv,
    segLen,
  };
}

export type PlayerStance = 'stand' | 'crouch' | 'prone';

export interface VaultTarget {
  landX: number;
  landY: number;
  landZ: number;
  apexY: number;
  obstacleHeight: number;
  isMantle: boolean;
  dirX?: number;
  dirZ?: number;
}

const _clearSurfScratch: ColliderSurfaceSample = {
  hit: false,
  topY: 0,
  nx: 0,
  ny: 1,
  nz: 0,
  slopeDeg: 0,
  material: 'concrete',
};

export function isCapsuleClearXZ(
  x: number,
  y: number,
  z: number,
  radius: number,
  height: number,
  colliders: readonly ColliderBox[],
): boolean {
  const radiusSq = radius * radius;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.blocksMovement) continue;
    if (y + height <= b.minY + 0.02 || y >= b.maxY - 0.02) continue;
    if (b.slope) {
      if (!evaluateColliderSurfaceAtXZ(b, x, z, radius, _clearSurfScratch)) continue;
      if (y < _clearSurfScratch.topY - 0.02 && y + height > b.minY + 0.02) return false;
      continue;
    }
    if (b.obb) {
      const rx = x - b.obb.cx;
      const rz = z - b.obb.cz;
      const lx = rx * b.obb.cosYaw - rz * b.obb.sinYaw;
      const lz = rx * b.obb.sinYaw + rz * b.obb.cosYaw;
      const clx = Math.max(-b.obb.hx, Math.min(lx, b.obb.hx));
      const clz = Math.max(-b.obb.hz, Math.min(lz, b.obb.hz));
      const dlx = lx - clx;
      const dlz = lz - clz;
      if (dlx * dlx + dlz * dlz < radiusSq) return false;
      continue;
    }
    const cx = Math.max(b.minX, Math.min(x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < radiusSq) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether sufficient vertical clearance exists at player pos to rise into targetStance
 * without colliding with overhead beams, ledges, or vehicle undercarriages.
 * Uses 98% of the movement capsule radius so stance clearance and collision geometry stay consistent.
 */
export function hasStanceClearance(
  pos: { x: number; y: number; z: number },
  targetStance: PlayerStance,
  colliders: readonly ColliderBox[],
  radius = MOVEMENT_CONFIG.capsuleRadius * 0.98,
): boolean {
  const bandStart = MOVEMENT_CONFIG.proneHeight - 0.04;
  const targetTop =
    targetStance === 'prone'
      ? MOVEMENT_CONFIG.proneHeight
      : targetStance === 'crouch'
        ? MOVEMENT_CONFIG.crouchHeight
        : MOVEMENT_CONFIG.standingHeight;
  if (targetTop <= bandStart) return true;
  return isCapsuleClearXZ(
    pos.x,
    pos.y + bandStart,
    pos.z,
    radius,
    targetTop - bandStart,
    colliders,
  );
}

/**
 * Resolves safe target stance respecting desired crouch/prone state and overhead clearance.
 */
export function resolveSafePlayerStance(
  pos: { x: number; y: number; z: number },
  desiredStance: PlayerStance,
  colliders: readonly ColliderBox[],
): PlayerStance {
  if (desiredStance === 'prone') return 'prone';
  if (desiredStance === 'stand') {
    if (hasStanceClearance(pos, 'stand', colliders)) return 'stand';
    if (hasStanceClearance(pos, 'crouch', colliders)) return 'crouch';
    return 'prone';
  }
  return hasStanceClearance(pos, 'crouch', colliders) ? 'crouch' : 'prone';
}

function raySpanThroughBoxXZ(
  ox: number,
  oz: number,
  dx: number,
  dz: number,
  b: ColliderBox,
): number {
  if (b.obb) {
    const rx = ox - b.obb.cx;
    const rz = oz - b.obb.cz;
    const lox = rx * b.obb.cosYaw - rz * b.obb.sinYaw;
    const loz = rx * b.obb.sinYaw + rz * b.obb.cosYaw;
    const ldx = dx * b.obb.cosYaw - dz * b.obb.sinYaw;
    const ldz = dx * b.obb.sinYaw + dz * b.obb.cosYaw;
    const invX = Math.abs(ldx) > 1e-8 ? 1 / ldx : 1e8;
    const invZ = Math.abs(ldz) > 1e-8 ? 1 / ldz : 1e8;
    const tx1 = (-b.obb.hx - lox) * invX;
    const tx2 = (b.obb.hx - lox) * invX;
    const tz1 = (-b.obb.hz - loz) * invZ;
    const tz2 = (b.obb.hz - loz) * invZ;
    const tMin = Math.max(Math.min(tx1, tx2), Math.min(tz1, tz2));
    const tMax = Math.min(Math.max(tx1, tx2), Math.max(tz1, tz2));
    return Math.max(0, tMax - Math.max(0, tMin));
  }
  const invX = Math.abs(dx) > 1e-8 ? 1 / dx : 1e8;
  const invZ = Math.abs(dz) > 1e-8 ? 1 / dz : 1e8;
  const tx1 = (b.minX - ox) * invX;
  const tx2 = (b.maxX - ox) * invX;
  const tz1 = (b.minZ - oz) * invZ;
  const tz2 = (b.maxZ - oz) * invZ;
  const tMin = Math.max(Math.min(tx1, tx2), Math.min(tz1, tz2));
  const tMax = Math.min(Math.max(tx1, tx2), Math.max(tz1, tz2));
  return Math.max(0, tMax - Math.max(0, tMin));
}

/**
 * Detects whether a chest-high obstacle along (dirX, dirZ) can be vaulted over or mantled onto.
 */
export function findVaultTarget(
  pos: { x: number; y: number; z: number },
  dirX: number,
  dirZ: number,
  colliders: readonly ColliderBox[],
): VaultTarget | null {
  const fLen = Math.hypot(dirX, dirZ);
  if (fLen < 1e-5) return null;
  const nx = dirX / fLen;
  const nz = dirZ / fLen;

  const probeHeights = [0.56, 0.92];
  let bestHit: RayHitResult | null = null;
  for (const hOff of probeHeights) {
    const hit = raycastBoxes(pos.x, pos.y + hOff, pos.z, nx, 0, nz, 1.18, colliders);
    if (hit && hit.collider.blocksMovement && hit.distance >= 0.12) {
      const obsHeight = hit.collider.maxY - pos.y;
      if (obsHeight >= 0.48 && obsHeight <= 1.38) {
        if (!bestHit || hit.distance < bestHit.distance) {
          bestHit = hit;
        }
      }
    }
  }
  if (!bestHit) return null;

  const col = bestHit.collider;
  const obsHeight = col.maxY - pos.y;
  const boxDepth = raySpanThroughBoxXZ(pos.x, pos.z, nx, nz, col);

  // Over-vault thin barriers (sandbags, concrete jersey barriers, low walls)
  if (boxDepth > 0.05 && boxDepth <= 0.98) {
    const farDist = bestHit.distance + boxDepth + 0.56;
    const farX = pos.x + nx * farDist;
    const farZ = pos.z + nz * farDist;
    const farSupport = resolveGroundSupportY(farX, col.maxY + 0.25, farZ, 0.36, colliders, 0);
    const midX = pos.x + nx * (bestHit.distance + boxDepth * 0.5);
    const midZ = pos.z + nz * (bestHit.distance + boxDepth * 0.5);

    if (
      farSupport.groundY <= col.maxY + 0.1 &&
      farSupport.groundY >= pos.y - 1.5 &&
      isCapsuleClearXZ(midX, col.maxY + 0.06, midZ, 0.34, 1.5, colliders) &&
      isCapsuleClearXZ(farX, farSupport.groundY + 0.05, farZ, 0.36, 1.7, colliders)
    ) {
      return {
        landX: farX,
        landY: farSupport.groundY,
        landZ: farZ,
        apexY: col.maxY + 0.24,
        obstacleHeight: obsHeight,
        isMantle: false,
        dirX: nx,
        dirZ: nz,
      };
    }
  }

  // Mantle onto wider/deeper crates or elevated decks
  const topDist = bestHit.distance + 0.54;
  const topX = pos.x + nx * topDist;
  const topZ = pos.z + nz * topDist;
  const topY = col.maxY;
  if (
    topX >= col.minX - 0.12 &&
    topX <= col.maxX + 0.12 &&
    topZ >= col.minZ - 0.12 &&
    topZ <= col.maxZ + 0.12 &&
    isCapsuleClearXZ(topX, topY + 0.05, topZ, 0.36, 1.65, colliders)
  ) {
    return {
      landX: topX,
      landY: topY,
      landZ: topZ,
      apexY: topY + 0.14,
      obstacleHeight: obsHeight,
      isMantle: true,
      dirX: nx,
      dirZ: nz,
    };
  }

  return null;
}

/**
 * Selects directional vault target along the player's world wish vector (allowing forward, diagonal,
 * or lateral strafe vaults) with camera-forward fallback when advancing diagonally.
 */
export function resolveDirectionalVaultTarget(
  pos: { x: number; y: number; z: number },
  wishX: number,
  wishZ: number,
  fwdX: number,
  fwdZ: number,
  colliders: readonly ColliderBox[],
): VaultTarget | null {
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 0.15) {
    const primary = findVaultTarget(pos, wishX / wishLen, wishZ / wishLen, colliders);
    if (primary) return primary;
  }
  const fLen = Math.hypot(fwdX, fwdZ);
  if (fLen > 0.15) {
    return findVaultTarget(pos, fwdX / fLen, fwdZ / fLen, colliders);
  }
  return null;
}

/**
 * Evaluates cover nodes and selects the best tactical cover point shielding the AI
 * from the player's position while staying within engagement distance.
 */
export function findBestCoverPoint(
  aiX: number,
  aiZ: number,
  playerX: number,
  playerZ: number,
  coverNodes: readonly CoverNode[],
  occupiedCoverIds: ReadonlySet<string>,
  preferredRange = 18,
  aiY?: number,
): CoverNode | null {
  let bestNode: CoverNode | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < coverNodes.length; i++) {
    const node = coverNodes[i];
    if (occupiedCoverIds.has(node.id)) continue;
    if (aiY !== undefined && Math.abs(node.y - aiY) > 2.6) continue;

    const toPlayerX = playerX - node.x;
    const toPlayerZ = playerZ - node.z;
    const distToPlayer = Math.hypot(toPlayerX, toPlayerZ);
    if (distToPlayer < 4.5 || distToPlayer > 72) continue;

    const invP = 1 / distToPlayer;
    // Dot between cover wall normal (from cover point toward the barrier) and direction to player:
    // Positive dot means the barrier stands BETWEEN this cover spot and the player!
    const coverProtection = (toPlayerX * invP) * node.normalX + (toPlayerZ * invP) * node.normalZ;
    if (coverProtection < 0.28) continue;

    const distFromAi = Math.hypot(node.x - aiX, node.z - aiZ);
    if (distFromAi > 48) continue;

    const rangePenalty = Math.abs(distToPlayer - preferredRange) * 0.25;
    const score = coverProtection * 18 - distFromAi * 0.45 - rangePenalty;

    if (score > bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }

  return bestNode;
}

/**
 * Shortest Euclidean distance from a 3D point to a finite 3D segment [a, b].
 */
export function distancePointToSegment(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vy = by - ay;
  const vz = bz - az;
  const wx = px - ax;
  const wy = py - ay;
  const wz = pz - az;
  const vv = vx * vx + vy * vy + vz * vz;
  const t = vv > 1e-8 ? Math.max(0, Math.min(1, (wx * vx + wy * vy + wz * vz) / vv)) : 0;
  const cx = ax + vx * t;
  const cy = ay + vy * t;
  const cz = az + vz * t;
  return Math.hypot(px - cx, py - cy, pz - cz);
}

/**
 * Converts engine playerYaw (0 = North -Z, negative = turning right/East) into 0..359 compass degrees.
 */
export function computeCompassBearingDeg(yawRad: number): number {
  const raw = ((-yawRad * 180) / Math.PI) % 360;
  return Math.round((raw + 360) % 360) % 360;
}

/**
 * Signed horizontal bearing offset [-180, 180] from player look direction to a world target.
 * Positive = target is to the right; Negative = target is to the left.
 */
export function computeRelativeBearingDeg(
  playerX: number,
  playerZ: number,
  playerYaw: number,
  targetX: number,
  targetZ: number,
): number {
  const dx = targetX - playerX;
  const dz = targetZ - playerZ;
  const fx = -Math.sin(playerYaw);
  const fz = -Math.cos(playerYaw);
  const rx = Math.cos(playerYaw);
  const rz = -Math.sin(playerYaw);
  const fwdDot = dx * fx + dz * fz;
  const rightDot = dx * rx + dz * rz;
  return (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
}

/**
 * Determines whether a projectile penetrates glass or wood cover based on weapon penetrationPower.
 */
export function canPenetrateMaterial(
  material: SurfaceMaterial,
  penetrationPower: number,
  isThinPenetrable?: boolean,
): { penetrates: boolean; damageScale: number } {
  if ((isThinPenetrable || material === 'glass') && penetrationPower >= 0.4) {
    return { penetrates: true, damageScale: 0.78 };
  }
  if (material === 'wood' && penetrationPower >= 0.85) {
    return {
      penetrates: true,
      damageScale: penetrationPower >= 1.8 ? 0.68 : 0.56,
    };
  }
  return { penetrates: false, damageScale: 0 };
}

/**
 * Computes radial blast damage with linear distance falloff and solid-cover occlusion.
 */
export function computeBlastFalloffDamage(
  distance: number,
  blastRadius: number,
  maxDamage: number,
  hasLineOfSightToOrigin: boolean,
  occludedScale = 0.25,
): number {
  if (distance >= blastRadius || blastRadius <= 0) return 0;
  const falloff = Math.max(0, 1 - distance / blastRadius);
  const coverScale = hasLineOfSightToOrigin ? 1.0 : occludedScale;
  return Math.round(maxDamage * falloff * coverScale);
}

/**
 * Computes tactical mission performance grade ('S' | 'A' | 'B' | 'C' | 'F') from debrief stats.
 */
export function computeOperatorRank(summary: RunSummary): 'S' | 'A' | 'B' | 'C' | 'F' {
  if (!summary.victory) return 'F';
  let score = 0;
  if (summary.elapsedSec <= 150) score += 3;
  else if (summary.elapsedSec <= 240) score += 2;
  else score += 1;

  if (summary.accuracyPct >= 38) score += 3;
  else if (summary.accuracyPct >= 22) score += 2;
  else score += 1;

  if (summary.headshots >= 4) score += 2;
  else if (summary.headshots >= 2) score += 1;

  if (summary.damageTaken <= 70) score += 2;
  else if (summary.damageTaken <= 150) score += 1;

  if (score >= 9) return 'S';
  if (score >= 7) return 'A';
  if (score >= 5) return 'B';
  return 'C';
}

/**
 * Computes normalized ricochet direction when a projectile strikes metal or concrete at a grazing angle.
 */
export function computeRicochetVector(
  dirX: number,
  dirY: number,
  dirZ: number,
  normalX: number,
  normalY: number,
  normalZ: number,
  material: SurfaceMaterial,
  maxGrazingDot = 0.38,
): { rx: number; ry: number; rz: number } | null {
  if (material !== 'metal' && material !== 'concrete') return null;
  const dLen = Math.hypot(dirX, dirY, dirZ);
  const nLen = Math.hypot(normalX, normalY, normalZ);
  if (dLen < 1e-6 || nLen < 1e-6) return null;

  const dx = dirX / dLen;
  const dy = dirY / dLen;
  const dz = dirZ / dLen;
  const nx = normalX / nLen;
  const ny = normalY / nLen;
  const nz = normalZ / nLen;

  const dot = dx * nx + dy * ny + dz * nz;
  // Must be heading into surface (dot < 0) at a shallow grazing incidence
  const grazingIncidence = -dot;
  if (grazingIncidence <= 0.01 || grazingIncidence > maxGrazingDot) return null;

  const rx = dx - 2 * dot * nx;
  const ry = dy - 2 * dot * ny;
  const rz = dz - 2 * dot * nz;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-6) return null;

  return { rx: rx / rLen, ry: ry / rLen, rz: rz / rLen };
}

/**
 * Computes instantaneous horizontal speed during a tactical sprint-slide.
 */
export function computeSlideSpeed(
  elapsedSec: number,
  durationSec = 0.56,
  startSpeed = 9.4,
  endSpeed = 2.7,
): number {
  if (durationSec <= 0) return endSpeed;
  const t = Math.max(0, Math.min(1, elapsedSec / durationSec));
  const ease = 1 - Math.pow(t, 1.55);
  return endSpeed + (startSpeed - endSpeed) * ease;
}

/**
 * Evaluates whether a target lies within a tactical melee strike forward cone and range,
 * and detects whether the strike hits from behind the target's facing direction.
 */
export function evaluateMeleeCone(
  ox: number,
  oy: number,
  oz: number,
  fx: number,
  fy: number,
  fz: number,
  tx: number,
  ty: number,
  tz: number,
  targetYawRad: number,
  maxRange = 2.45,
  minForwardDot = 0.65,
): { inRange: boolean; dist: number; isBackstab: boolean } {
  const dx = tx - ox;
  const dy = ty - oy;
  const dz = tz - oz;
  const dist = Math.hypot(dx, dy, dz);
  if (dist > maxRange || dist < 1e-4) {
    return { inRange: dist <= 0.4, dist, isBackstab: false };
  }

  const fLen = Math.hypot(fx, fy, fz);
  if (fLen < 1e-6) return { inRange: false, dist, isBackstab: false };

  const dot = (dx / dist) * (fx / fLen) + (dy / dist) * (fy / fLen) + (dz / dist) * (fz / fLen);
  if (dot < minForwardDot) {
    return { inRange: false, dist, isBackstab: false };
  }

  // Target forward vector (0 yaw = North -Z)
  const targetFwdX = -Math.sin(targetYawRad);
  const targetFwdZ = -Math.cos(targetYawRad);
  const horizLen = Math.hypot(dx, dz);
  let isBackstab = false;
  if (horizLen > 1e-4) {
    // Attacker-to-target vector dotted with target forward > 0.35 means attacker is behind target
    const rearDot = (dx / horizLen) * targetFwdX + (dz / horizLen) * targetFwdZ;
    isBackstab = rearDot > 0.35;
  }

  return { inRange: true, dist, isBackstab };
}

/**
 * Returns deterministic combat tuning scalars for Standard vs Veteran tactical difficulty.
 */
export function getDifficultyModifiers(difficulty: 'standard' | 'veteran'): {
  enemyDamageScale: number;
  enemySpreadScale: number;
  enemyReactionScale: number;
  playerArmorStart: number;
} {
  if (difficulty === 'veteran') {
    return {
      enemyDamageScale: 1.35,
      enemySpreadScale: 0.78,
      enemyReactionScale: 0.72,
      playerArmorStart: 50,
    };
  }
  return {
    enemyDamageScale: 1.0,
    enemySpreadScale: 1.0,
    enemyReactionScale: 1.0,
    playerArmorStart: 75,
  };
}

const RANK_SCORE_ORDER: Record<'S' | 'A' | 'B' | 'C' | 'F', number> = {
  S: 5,
  A: 4,
  B: 3,
  C: 2,
  F: 1,
};

/**
 * Updates persisted personal-best record on mission victory.
 */
export function updateBestMissionRecord(
  prev: { bestTimeSec: number; bestRank: 'S' | 'A' | 'B' | 'C' | 'F'; accuracyPct: number } | null,
  summary: RunSummary,
): { record: { bestTimeSec: number; bestRank: 'S' | 'A' | 'B' | 'C' | 'F'; accuracyPct: number } | null; isNewBest: boolean } {
  if (!summary.victory) {
    return { record: prev, isNewBest: false };
  }
  const rank = computeOperatorRank(summary);
  const candidate = {
    bestTimeSec: summary.elapsedSec,
    bestRank: rank,
    accuracyPct: summary.accuracyPct,
  };
  if (!prev) {
    return { record: candidate, isNewBest: true };
  }

  const prevScore = RANK_SCORE_ORDER[prev.bestRank];
  const nextScore = RANK_SCORE_ORDER[rank];
  const isBetter =
    nextScore > prevScore ||
    (nextScore === prevScore && summary.elapsedSec < prev.bestTimeSec);

  if (isBetter) {
    return { record: candidate, isNewBest: true };
  }
  return { record: prev, isNewBest: false };
}

/**
 * Formats tactical target intel telemetry for a hostile currently under the player's reticle.
 */
export function computeTargetIntelSummary(params: {
  archetype: EnemyArchetype;
  hp: number;
  maxHp: number;
  armor: number;
  maxArmor: number;
  distM: number;
  isTelegraphing: boolean;
}): {
  name: string;
  archetype: EnemyArchetype;
  hpPct: number;
  armorPct: number;
  distM: number;
  isTelegraphing: boolean;
} {
  const name =
    params.archetype === 'heavy'
      ? 'Heavy Juggernaut'
      : params.archetype === 'rusher'
        ? 'Flank Rusher'
        : params.archetype === 'sniper'
          ? 'Marksman Sniper'
          : params.archetype === 'shield'
            ? 'Riot Shield'
            : params.archetype === 'breacher'
              ? 'Flash Breacher'
              : params.archetype === 'drone'
                ? 'Hunter Drone'
                : params.archetype === 'commander'
                  ? 'Sector Commander'
                  : 'Rifleman';
  const hpPct =
    params.maxHp > 0 ? Math.max(0, Math.min(100, Math.round((params.hp / params.maxHp) * 100))) : 0;
  const armorPct =
    params.maxArmor > 0
      ? Math.max(0, Math.min(100, Math.round((params.armor / params.maxArmor) * 100)))
      : 0;
  return {
    name,
    archetype: params.archetype,
    hpPct,
    armorPct,
    distM: Math.max(1, Math.round(params.distM)),
    isTelegraphing: params.isTelegraphing,
  };
}

/**
 * Resolves rendering quality scalars for Balanced, Ultra, and Cinematic presets.
 */
export function getQualityPresetConfig(
  quality: QualityMode,
  isSoftwareGl: boolean,
): {
  maxPixelRatio: number;
  shadowsEnabled: boolean;
  shadowCascades: 1 | 2;
  shadowMapSize: 1024 | 2048;
  bloomEnabled: boolean;
  gtaoEnabled: boolean;
  bloomStrength: number;
  shadowRadius: number;
  envIntensity: number;
  exposure: number;
} {
  if (isSoftwareGl) {
    return {
      maxPixelRatio: quality === 'balanced' ? 0.65 : quality === 'cinematic' ? 0.9 : 0.85,
      shadowsEnabled: false,
      shadowCascades: 1,
      shadowMapSize: 1024,
      bloomEnabled: false,
      gtaoEnabled: false,
      bloomStrength: 0,
      shadowRadius: 1,
      envIntensity: quality === 'balanced' ? 0.88 : quality === 'cinematic' ? 1.04 : 1.0,
      exposure: quality === 'cinematic' ? 1.06 : 1.0,
    };
  }
  if (quality === 'balanced') {
    return {
      maxPixelRatio: 1.25,
      shadowsEnabled: true,
      shadowCascades: 1,
      shadowMapSize: 1024,
      bloomEnabled: false,
      gtaoEnabled: false,
      bloomStrength: 0,
      shadowRadius: 1.5,
      envIntensity: 0.92,
      exposure: 1.0,
    };
  }
  if (quality === 'cinematic') {
    return {
      maxPixelRatio: 2,
      shadowsEnabled: true,
      shadowCascades: 2,
      shadowMapSize: 2048,
      bloomEnabled: true,
      gtaoEnabled: true,
      bloomStrength: 0.11,
      shadowRadius: 2.3,
      envIntensity: 1.04,
      exposure: 1.03,
    };
  }
  return {
    maxPixelRatio: 2,
    shadowsEnabled: true,
    shadowCascades: 2,
    shadowMapSize: 2048,
    bloomEnabled: true,
    gtaoEnabled: true,
    bloomStrength: 0.08,
    shadowRadius: 2.0,
    envIntensity: 0.98,
    exposure: 1.0,
  };
}

/**
 * Computes exponential damping rate for crisp ground start, counter-strafe reversal, braking, and air control.
 */
export function computeMovementResponseRate(params: {
  isGrounded: boolean;
  hasMoveInput: boolean;
  velX: number;
  velZ: number;
  wishX: number;
  wishZ: number;
}): number {
  if (!params.isGrounded) {
    return params.hasMoveInput ? 6.4 : 1.4;
  }
  if (!params.hasMoveInput) {
    return 19.0;
  }
  const horizSpeed = Math.hypot(params.velX, params.velZ);
  const wishMag = Math.hypot(params.wishX, params.wishZ);
  if (horizSpeed > 0.35 && wishMag > 0.05) {
    const dot =
      (params.velX * params.wishX + params.velZ * params.wishZ) / (horizSpeed * wishMag);
    if (dot < -0.15) {
      return 24.0;
    }
  }
  return 17.0;
}

/**
 * Accumulates opposing vertical camera offset when stepping across stair treads so eye height glides smoothly.
 */
export function stepStairSmoothingOffset(
  currentOffset: number,
  deltaY: number,
  shouldSmooth: boolean,
): number {
  const maxOffset = MOVEMENT_CONFIG.stairCamMaxOffsetM;
  const safeCurrent = Number.isFinite(currentOffset) ? currentOffset : 0;
  const safeDelta = Number.isFinite(deltaY) ? deltaY : 0;
  if (!shouldSmooth || Math.abs(safeDelta) < 0.005 || Math.abs(safeDelta) > 0.55) {
    return Math.max(-maxOffset, Math.min(maxOffset, safeCurrent));
  }
  return Math.max(-maxOffset, Math.min(maxOffset, safeCurrent - safeDelta));
}

export interface EnemyHitSphere {
  zone: 'head' | 'torso' | 'limb';
  cx: number;
  cy: number;
  cz: number;
  radius: number;
}

export interface EnemyHitCapsule {
  zone: 'head' | 'torso' | 'limb';
  ax: number;
  ay: number;
  az: number;
  bx: number;
  by: number;
  bz: number;
  radius: number;
}

/**
 * Computes posture-accurate & archetype-scaled bounding spheres for enemy hit detection.
 * Crouched units lower their head and torso spheres behind waist-high barriers cleanly.
 */
export function computeEnemyHitSpheres(params: {
  x: number;
  y: number;
  z: number;
  archetype: EnemyArchetype;
  isCrouching: boolean;
}): EnemyHitSphere[] {
  const { x, y, z, archetype, isCrouching } = params;
  if (archetype === 'drone') {
    return [{ zone: 'torso', cx: x, cy: y + 0.35, cz: z, radius: 0.48 }];
  }

  const scale = archetype === 'commander' ? 1.16 : archetype === 'heavy' ? 1.12 : 1.0;

  if (isCrouching) {
    return [
      { zone: 'head', cx: x, cy: y + 1.12 * scale, cz: z, radius: 0.2 * scale },
      { zone: 'torso', cx: x, cy: y + 0.78 * scale, cz: z, radius: 0.34 * scale },
      { zone: 'limb', cx: x, cy: y + 0.36 * scale, cz: z, radius: 0.26 * scale },
    ];
  }

  return [
    { zone: 'head', cx: x, cy: y + 1.66 * scale, cz: z, radius: 0.2 * scale },
    { zone: 'torso', cx: x, cy: y + 1.18 * scale, cz: z, radius: 0.34 * scale },
    { zone: 'limb', cx: x, cy: y + 0.52 * scale, cz: z, radius: 0.28 * scale },
  ];
}

function setCapsuleAt(
  out: EnemyHitCapsule[],
  idx: number,
  zone: 'head' | 'torso' | 'limb',
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  radius: number,
): void {
  if (idx < out.length) {
    const c = out[idx];
    c.zone = zone;
    c.ax = ax;
    c.ay = ay;
    c.az = az;
    c.bx = bx;
    c.by = by;
    c.bz = bz;
    c.radius = radius;
  } else {
    out.push({ zone, ax, ay, az, bx, by, bz, radius });
  }
}

/**
 * Pure bone-aligned capsule builder for anatomical head, spine/torso, arms, and legs
 * accounting for archetype scale, crouch compression, and horizontal facing yaw.
 */
export function computeEnemyHitCapsules(params: {
  x: number;
  y: number;
  z: number;
  yaw?: number;
  archetype: EnemyArchetype;
  isCrouching: boolean;
  out?: EnemyHitCapsule[];
}): EnemyHitCapsule[] {
  const { x, y, z, archetype, isCrouching } = params;
  const out = params.out ?? [];
  if (archetype === 'drone') {
    const yaw = params.yaw ?? 0;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    setCapsuleAt(out, 0, 'torso', x - rx * 0.26, y + 0.36, z - rz * 0.26, x + rx * 0.26, y + 0.36, z + rz * 0.26, 0.24);
    setCapsuleAt(out, 1, 'head', x + fx * 0.14, y + 0.36, z + fz * 0.14, x + fx * 0.24, y + 0.36, z + fz * 0.24, 0.13);
    out.length = 2;
    return out;
  }

  const s = archetype === 'commander' ? 1.16 : archetype === 'heavy' ? 1.12 : 1.0;
  const yaw = params.yaw ?? 0;
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);

  const pelvisY = y + (isCrouching ? 0.58 : 0.92) * s;
  const shoulderY = y + (isCrouching ? 0.98 : 1.42) * s;
  const headBaseY = y + (isCrouching ? 1.05 : 1.54) * s;
  const headTopY = y + (isCrouching ? 1.24 : 1.78) * s;
  const leanFwd = isCrouching ? 0.12 * s : 0.02 * s;

  // 0: Head capsule
  setCapsuleAt(
    out,
    0,
    'head',
    x + fx * leanFwd,
    headBaseY,
    z + fz * leanFwd,
    x + fx * (leanFwd + 0.02 * s),
    headTopY,
    z + fz * (leanFwd + 0.02 * s),
    0.145 * s,
  );
  // 1: Spine / Torso capsule
  setCapsuleAt(
    out,
    1,
    'torso',
    x,
    pelvisY,
    z,
    x + fx * leanFwd,
    shoulderY,
    z + fz * leanFwd,
    0.225 * s,
  );
  // 2: Left arm (shoulder -> weapon foregrip forward)
  setCapsuleAt(
    out,
    2,
    'limb',
    x - rx * 0.21 * s + fx * leanFwd,
    shoulderY - 0.04 * s,
    z - rz * 0.21 * s + fz * leanFwd,
    x - rx * 0.06 * s + fx * 0.34 * s,
    shoulderY - 0.16 * s,
    z - rz * 0.06 * s + fz * 0.34 * s,
    0.095 * s,
  );
  // 3: Right arm (shoulder -> pistol grip)
  setCapsuleAt(
    out,
    3,
    'limb',
    x + rx * 0.21 * s + fx * leanFwd,
    shoulderY - 0.04 * s,
    z + rz * 0.21 * s + fz * leanFwd,
    x + rx * 0.12 * s + fx * 0.26 * s,
    shoulderY - 0.16 * s,
    z + rz * 0.12 * s + fz * 0.26 * s,
    0.095 * s,
  );
  // 4: Left leg (hip -> ankle)
  setCapsuleAt(
    out,
    4,
    'limb',
    x - rx * 0.11 * s,
    pelvisY - 0.03 * s,
    z - rz * 0.11 * s,
    x - rx * 0.12 * s + fx * (isCrouching ? 0.14 : 0) * s,
    y + 0.08 * s,
    z - rz * 0.12 * s + fz * (isCrouching ? 0.14 : 0) * s,
    0.115 * s,
  );
  // 5: Right leg (hip -> ankle)
  setCapsuleAt(
    out,
    5,
    'limb',
    x + rx * 0.11 * s,
    pelvisY - 0.03 * s,
    z + rz * 0.11 * s,
    x + rx * 0.12 * s - fx * (isCrouching ? 0.08 : 0) * s,
    y + 0.08 * s,
    z + rz * 0.12 * s - fz * (isCrouching ? 0.08 : 0) * s,
    0.115 * s,
  );
  out.length = 6;
  return out;
}

/**
 * Computes enemy ballistic damage with realistic distance falloff (no lethal sniping with shotgun pellets).
 */
export function computeEnemyWeaponDamage(
  weaponId: 'ar' | 'smg' | 'shotgun' | 'sniper' | 'pistol',
  distanceMeters = 15,
): number {
  const d = Number.isFinite(distanceMeters) ? Math.max(0, distanceMeters) : 15;
  let base = 7;
  let falloffStart = 18;
  let maxRange = 60;
  let minFactor = 0.45;

  switch (weaponId) {
    case 'sniper':
      base = 30;
      falloffStart = 45;
      maxRange = 120;
      minFactor = 0.78;
      break;
    case 'shotgun':
      base = 17;
      falloffStart = 8;
      maxRange = 30;
      minFactor = 0.22;
      break;
    case 'ar':
      base = 11;
      falloffStart = 22;
      maxRange = 70;
      minFactor = 0.52;
      break;
    case 'pistol':
      base = 9;
      falloffStart = 15;
      maxRange = 50;
      minFactor = 0.48;
      break;
    default:
      base = 7;
      falloffStart = 14;
      maxRange = 52;
      minFactor = 0.42;
      break;
  }

  if (d <= falloffStart) return base;
  const t = Math.min(1, (d - falloffStart) / Math.max(1, maxRange - falloffStart));
  return Math.max(2, Math.round(base * (1 - t * (1 - minFactor))));
}

/**
 * Counts how many solid architectural/prop colliders lie strictly along segment A->B.
 * Used by spatial audio for realistic gunfire, footstep, and reload wall occlusion.
 */
export function countOccludingWalls(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  colliders: readonly ColliderBox[],
  maxWalls = 4,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-4) return 0;

  const invLen = 1 / len;
  const ndx = dx * invLen;
  const ndy = dy * invLen;
  const ndz = dz * invLen;
  const minDist = len * 0.015;
  const maxDist = len * 0.985;

  let count = 0;
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (!box.blocksBullets || box.destructibleId) continue;

    if (raycastColliderInto(ax, ay, az, ndx, ndy, ndz, box, maxDist, _rayScratch)) {
      if (_rayScratch.dist >= minDist) {
        count++;
        if (count >= maxWalls) break;
      }
    }
  }
  return count;
}

export interface RigidDebrisChunk {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  vrx: number;
  vry: number;
  vrz: number;
  halfRadius: number;
  halfThicknessY: number;
  gravity: number;
  bounce: number;
  friction: number;
  settled: boolean;
}

/**
 * Steps a single rigid debris chunk with gravity, horizontal wall/OBB bounce, and floor/platform settling.
 */
export function stepRigidDebrisChunk(
  d: RigidDebrisChunk,
  dt: number,
  colliders: readonly ColliderBox[],
  baseTerrainY = 0,
): void {
  if (d.settled) return;
  const clampedDt = Math.min(0.05, Math.max(0.0001, dt));
  d.vy -= d.gravity * clampedDt;

  let nx = d.x + d.vx * clampedDt;
  let ny = d.y + d.vy * clampedDt;
  let nz = d.z + d.vz * clampedDt;
  const r = d.halfRadius;
  const rSq = r * r;

  // Horizontal wall / crate / rotating door OBB deflection
  for (let i = 0; i < colliders.length; i++) {
    const box = colliders[i];
    if (!box.blocksMovement) continue;
    if (ny + r <= box.minY + 0.02 || ny - r >= box.maxY - 0.02) continue;

    let pnx = 0;
    let pnz = 0;
    let distSq = 0;

    if (box.obb) {
      const obb = box.obb;
      const rx = nx - obb.cx;
      const rz = nz - obb.cz;
      const lx = rx * obb.cosYaw - rz * obb.sinYaw;
      const lz = rx * obb.sinYaw + rz * obb.cosYaw;
      const clx = Math.max(-obb.hx, Math.min(lx, obb.hx));
      const clz = Math.max(-obb.hz, Math.min(lz, obb.hz));
      const dlx = lx - clx;
      const dlz = lz - clz;
      distSq = dlx * dlx + dlz * dlz;
      if (distSq >= rSq) continue;

      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        const lnx = dlx / dist;
        const lnz = dlz / dist;
        const overlap = r - dist;
        const pLx = lnx * overlap;
        const pLz = lnz * overlap;
        nx += pLx * obb.cosYaw + pLz * obb.sinYaw;
        nz += -pLx * obb.sinYaw + pLz * obb.cosYaw;
        pnx = lnx * obb.cosYaw + lnz * obb.sinYaw;
        pnz = -lnx * obb.sinYaw + lnz * obb.cosYaw;
      } else {
        continue;
      }
    } else {
      const cx = Math.max(box.minX, Math.min(nx, box.maxX));
      const cz = Math.max(box.minZ, Math.min(nz, box.maxZ));
      const dx = nx - cx;
      const dz = nz - cz;
      distSq = dx * dx + dz * dz;
      if (distSq >= rSq) continue;

      if (distSq > 1e-8) {
        const dist = Math.sqrt(distSq);
        pnx = dx / dist;
        pnz = dz / dist;
        const overlap = r - dist;
        nx += pnx * overlap;
        nz += pnz * overlap;
      } else {
        continue;
      }
    }

    const vn = d.vx * pnx + d.vz * pnz;
    if (vn < 0) {
      const reflectScale = 1 + d.bounce;
      d.vx = (d.vx - reflectScale * vn * pnx) * 0.78;
      d.vz = (d.vz - reflectScale * vn * pnz) * 0.78;
    }
  }

  // Ground / platform / stair tread bounce
  const support = resolveGroundSupportY(
    nx,
    Math.max(baseTerrainY + 0.2, ny + 0.28),
    nz,
    r,
    colliders,
    baseTerrainY,
  );
  const floorY = support.groundY + d.halfThicknessY;
  if (ny <= floorY) {
    ny = floorY;
    if (d.vy < -0.55) {
      d.vy = -d.vy * d.bounce;
      d.vx *= d.friction;
      d.vz *= d.friction;
      d.vrx *= 0.65;
      d.vry *= 0.65;
      d.vrz *= 0.65;
    } else {
      d.vy = 0;
      const damp = Math.max(0, 1 - clampedDt * 6.5);
      d.vx *= damp;
      d.vz *= damp;
      d.vrx *= damp;
      d.vry *= damp;
      d.vrz *= damp;
      const rotSettle = Math.max(0, 1 - clampedDt * 6);
      d.rx *= rotSettle;
      d.rz *= rotSettle;
      if (d.vx * d.vx + d.vz * d.vz < 0.008) {
        d.vx = 0;
        d.vy = 0;
        d.vz = 0;
        d.vrx = 0;
        d.vry = 0;
        d.vrz = 0;
        d.settled = true;
      }
    }
  }

  d.x = nx;
  d.y = ny;
  d.z = nz;
  if (!d.settled) {
    d.rx += d.vrx * clampedDt;
    d.ry += d.vry * clampedDt;
    d.rz += d.vrz * clampedDt;
  }
}

export interface BloodSplatterPlacement {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  scale: number;
}

/**
 * Projects an exit blood splatter behind a flesh impact onto nearby walls/props (within 2.6m)
 * or falls back to a ground/platform pool beneath the hit when fighting in open space.
 */
export function resolveBloodSplatterProjection(
  hitX: number,
  hitY: number,
  hitZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  colliders: readonly ColliderBox[],
  bloodIntensity = 1,
): BloodSplatterPlacement | null {
  if (!Number.isFinite(bloodIntensity) || bloodIntensity <= 0.05) return null;
  const len = Math.hypot(dirX, dirY, dirZ);
  if (len < 1e-4) return null;
  const ndx = dirX / len;
  const ndy = dirY / len;
  const ndz = dirZ / len;

  const wallHit = raycastBoxes(hitX, hitY, hitZ, ndx, ndy, ndz, 2.6, colliders);
  if (wallHit && wallHit.collider.material !== 'glass') {
    const scale = Math.max(0.75, 1.38 - wallHit.distance * 0.2);
    return {
      x: wallHit.pointX,
      y: wallHit.pointY,
      z: wallHit.pointZ,
      nx: wallHit.normalX,
      ny: wallHit.normalY,
      nz: wallHit.normalZ,
      scale,
    };
  }

  const dropX = hitX + ndx * 0.55;
  const dropZ = hitZ + ndz * 0.55;
  const floorY = resolveGroundSupportY(dropX, hitY + 0.3, dropZ, 0.15, colliders, 0).groundY;
  if (hitY - floorY <= 1.85 && hitY >= floorY - 0.15) {
    return {
      x: dropX,
      y: floorY,
      z: dropZ,
      nx: 0,
      ny: 1,
      nz: 0,
      scale: 1.05,
    };
  }

  return null;
}


