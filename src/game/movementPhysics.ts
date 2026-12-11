import { MOVEMENT_CONFIG } from './movementConfig';
import {
  evaluateColliderSurfaceAtXZ,
  isCapsuleClearXZ,
  type ColliderSurfaceSample,
} from './physics';
import type {
  ColliderBox,
  MovementContactInfo,
  MovementContactKind,
  MovementStateLabel,
  SurfaceMaterial,
} from './types';

export interface MovementStepInput {
  wishX: number;
  wishZ: number;
  hasMoveInput: boolean;
  moveFwdInput: number;
  moveStrafeInput: number;
  isSprinting: boolean;
  isAds: boolean;
  isCrouching: boolean;
  isProne: boolean;
  isSliding: boolean;
  slideVelX: number;
  slideVelZ: number;
  justJumped: boolean;
  jumpVelocityMps?: number;
}

export interface MovementStepState {
  posX: number;
  posY: number;
  posZ: number;
  velX: number;
  velY: number;
  velZ: number;
  grounded: boolean;
  coyoteTimer: number;
}

export interface MovementStepResult {
  stateLabel: MovementStateLabel;
  targetHorizSpeed: number;
  actualHorizSpeed: number;
  accelMps2: number;
  groundMaterial: SurfaceMaterial;
  groundNormalX: number;
  groundNormalY: number;
  groundNormalZ: number;
  slopeAngleDeg: number;
  steppedUpThisTick: boolean;
  steppedDownThisTick: boolean;
  onSteepSlope: boolean;
  landingImpactSpeed: number;
  contactCount: number;
  contacts: MovementContactInfo[];
}

export function createMovementStepResult(maxContacts = 16): MovementStepResult {
  const contacts: MovementContactInfo[] = [];
  for (let i = 0; i < maxContacts; i++) {
    contacts.push({
      kind: 'ground',
      colliderId: '',
      material: 'concrete',
      pointX: 0,
      pointY: 0,
      pointZ: 0,
      normalX: 0,
      normalY: 1,
      normalZ: 0,
      penetration: 0,
    });
  }
  return {
    stateLabel: 'idle',
    targetHorizSpeed: 0,
    actualHorizSpeed: 0,
    accelMps2: 0,
    groundMaterial: 'concrete',
    groundNormalX: 0,
    groundNormalY: 1,
    groundNormalZ: 0,
    slopeAngleDeg: 0,
    steppedUpThisTick: false,
    steppedDownThisTick: false,
    onSteepSlope: false,
    landingImpactSpeed: 0,
    contactCount: 0,
    contacts,
  };
}

const _surfScratch: ColliderSurfaceSample = {
  hit: false,
  topY: 0,
  nx: 0,
  ny: 1,
  nz: 0,
  slopeDeg: 0,
  material: 'concrete',
};

const _pushOut = {
  collided: false,
  nx: 0,
  nz: 0,
  overlap: 0,
  px: 0,
  pz: 0,
};

function dampValue(current: number, target: number, lambda: number, dt: number): number {
  return target + (current - target) * Math.exp(-lambda * dt);
}

function recordContact(
  out: MovementStepResult,
  kind: MovementContactKind,
  colliderId: string,
  material: SurfaceMaterial,
  pointX: number,
  pointY: number,
  pointZ: number,
  normalX: number,
  normalY: number,
  normalZ: number,
  penetration: number,
): void {
  for (let i = 0; i < out.contactCount; i++) {
    const existing = out.contacts[i];
    if (existing.colliderId === colliderId && existing.kind === kind) {
      if (penetration >= existing.penetration) {
        existing.pointX = pointX;
        existing.pointY = pointY;
        existing.pointZ = pointZ;
        existing.normalX = normalX;
        existing.normalY = normalY;
        existing.normalZ = normalZ;
        existing.penetration = penetration;
      }
      return;
    }
  }
  if (out.contactCount >= out.contacts.length) return;
  const c = out.contacts[out.contactCount++];
  c.kind = kind;
  c.colliderId = colliderId;
  c.material = material;
  c.pointX = pointX;
  c.pointY = pointY;
  c.pointZ = pointZ;
  c.normalX = normalX;
  c.normalY = normalY;
  c.normalZ = normalZ;
  c.penetration = penetration;
}

function testCircleOverlapBoxXZ(
  x: number,
  z: number,
  radius: number,
  box: ColliderBox,
  out: typeof _pushOut,
): boolean {
  const radiusSq = radius * radius;
  const obb = box.obb;
  if (obb) {
    const relX = x - obb.cx;
    const relZ = z - obb.cz;
    const lx = relX * obb.cosYaw - relZ * obb.sinYaw;
    const lz = relX * obb.sinYaw + relZ * obb.cosYaw;

    const clx = Math.max(-obb.hx, Math.min(lx, obb.hx));
    const clz = Math.max(-obb.hz, Math.min(lz, obb.hz));
    const dlx = lx - clx;
    const dlz = lz - clz;
    const distSq = dlx * dlx + dlz * dlz;
    if (distSq >= radiusSq) {
      out.collided = false;
      return false;
    }

    let pushLx = 0;
    let pushLz = 0;
    let lnx = 0;
    let lnz = 0;
    let overlap = 0;
    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      overlap = radius - dist;
      lnx = dlx / dist;
      lnz = dlz / dist;
      pushLx = lnx * overlap;
      pushLz = lnz * overlap;
    } else {
      const penNegX = lx + obb.hx;
      const penPosX = obb.hx - lx;
      const penNegZ = lz + obb.hz;
      const penPosZ = obb.hz - lz;
      const minPen = Math.min(penNegX, penPosX, penNegZ, penPosZ);
      overlap = minPen + radius;
      if (minPen === penNegX) {
        lnx = -1;
        lnz = 0;
        pushLx = -overlap;
      } else if (minPen === penPosX) {
        lnx = 1;
        lnz = 0;
        pushLx = overlap;
      } else if (minPen === penNegZ) {
        lnx = 0;
        lnz = -1;
        pushLz = -overlap;
      } else {
        lnx = 0;
        lnz = 1;
        pushLz = overlap;
      }
    }

    out.collided = true;
    out.nx = lnx * obb.cosYaw + lnz * obb.sinYaw;
    out.nz = -lnx * obb.sinYaw + lnz * obb.cosYaw;
    out.px = pushLx * obb.cosYaw + pushLz * obb.sinYaw;
    out.pz = -pushLx * obb.sinYaw + pushLz * obb.cosYaw;
    out.overlap = overlap;
    return true;
  }

  const closestX = Math.max(box.minX, Math.min(x, box.maxX));
  const closestZ = Math.max(box.minZ, Math.min(z, box.maxZ));
  const dx = x - closestX;
  const dz = z - closestZ;
  const distSq = dx * dx + dz * dz;
  if (distSq >= radiusSq) {
    out.collided = false;
    return false;
  }

  let nx = 0;
  let nz = 0;
  let overlap = 0;
  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    overlap = radius - dist;
    nx = dx / dist;
    nz = dz / dist;
  } else {
    const penLeft = x - box.minX;
    const penRight = box.maxX - x;
    const penFront = z - box.minZ;
    const penBack = box.maxZ - z;
    const minPen = Math.min(penLeft, penRight, penFront, penBack);
    overlap = minPen + radius;
    if (minPen === penLeft) nx = -1;
    else if (minPen === penRight) nx = 1;
    else if (minPen === penFront) nz = -1;
    else nz = 1;
  }

  out.collided = true;
  out.nx = nx;
  out.nz = nz;
  out.px = nx * overlap;
  out.pz = nz * overlap;
  out.overlap = overlap;
  return true;
}

/**
 * Evaluates directional ground speed scaling cleanly without sudden speed spikes on diagonals.
 */
export function computeTargetGroundSpeed(input: MovementStepInput): number {
  if (input.isSliding) {
    return Math.hypot(input.slideVelX, input.slideVelZ);
  }
  const base = input.isProne
    ? MOVEMENT_CONFIG.walkSpeedMps * MOVEMENT_CONFIG.proneSpeedFactor
    : input.isCrouching
      ? MOVEMENT_CONFIG.walkSpeedMps * MOVEMENT_CONFIG.crouchSpeedFactor
      : input.isAds
        ? MOVEMENT_CONFIG.walkSpeedMps * MOVEMENT_CONFIG.adsWalkSpeedFactor
        : input.isSprinting
          ? MOVEMENT_CONFIG.sprintSpeedMps
          : MOVEMENT_CONFIG.walkSpeedMps;

  if (input.isSprinting || !input.hasMoveInput) {
    return base;
  }
  const absF = Math.abs(input.moveFwdInput);
  const absS = Math.abs(input.moveStrafeInput);
  const weightSum = absF + absS;
  if (weightSum < 1e-4) return base;
  const fwdFactor =
    input.moveFwdInput < -0.1
      ? MOVEMENT_CONFIG.backwardSpeedFactor
      : MOVEMENT_CONFIG.forwardSpeedFactor;
  const dirScale =
    (absF * fwdFactor + absS * MOVEMENT_CONFIG.strafeSpeedFactor) / weightSum;
  return base * dirScale;
}

export type GroundSupportSampler = (x: number, z: number) => {
  heightY: number;
  material: SurfaceMaterial;
};

/**
 * Fixed-timestep, contact-aware swept capsule player movement solver.
 * Handles acceleration/braking/counter-strafe, zero idle drift, thin-wall anti-tunneling,
 * wall normal sliding, step-up headroom check, ceiling bonk, walkable slopes, and steep slope sliding.
 */
export function stepPlayerMovement(
  input: MovementStepInput,
  colliders: readonly ColliderBox[],
  groundSampler: GroundSupportSampler | ((x: number, z: number) => number) | null,
  state: MovementStepState,
  dt: number,
  out: MovementStepResult,
): void {
  const safeDt = Math.max(1e-5, Math.min(0.05, dt));
  const cfg = MOVEMENT_CONFIG;
  out.contactCount = 0;
  out.steppedUpThisTick = false;
  out.steppedDownThisTick = false;
  out.onSteepSlope = false;
  out.landingImpactSpeed = 0;

  const radius = cfg.capsuleRadius;
  const capsuleH = input.isProne
    ? cfg.proneHeight
    : input.isCrouching
      ? cfg.crouchHeight
      : cfg.standingHeight;
  const preMoveX = state.posX;
  const preMoveY = state.posY;
  const preMoveZ = state.posZ;
  const prevVelX = state.velX;
  const prevVelZ = state.velZ;
  const wasGrounded = state.grounded;

  // 1. Horizontal acceleration / deceleration / air control
  const targetSpeed = computeTargetGroundSpeed(input);
  out.targetHorizSpeed = input.hasMoveInput || input.isSliding ? targetSpeed : 0;

  if (input.isSliding) {
    state.velX = input.slideVelX;
    state.velZ = input.slideVelZ;
  } else {
    let targetVx = 0;
    let targetVz = 0;
    let accelRate: number;

    if (wasGrounded) {
      if (!input.hasMoveInput) {
        accelRate = cfg.groundBrakeRate;
      } else {
        const curSpd = Math.hypot(state.velX, state.velZ);
        const wishMag = Math.hypot(input.wishX, input.wishZ);
        let isReversal = false;
        if (curSpd > 0.35 && wishMag > 0.05) {
          const dot =
            (state.velX * input.wishX + state.velZ * input.wishZ) / (curSpd * wishMag);
          isReversal = dot < -0.15;
        }
        accelRate = isReversal ? cfg.groundReversalRate : cfg.groundAccelRate;
        targetVx = input.wishX * targetSpeed;
        targetVz = input.wishZ * targetSpeed;
      }
      state.velX = dampValue(state.velX, targetVx, accelRate, safeDt);
      state.velZ = dampValue(state.velZ, targetVz, accelRate, safeDt);
      if (!input.hasMoveInput && Math.hypot(state.velX, state.velZ) < cfg.idleVelocitySnapMps) {
        state.velX = 0;
        state.velZ = 0;
      }
    } else {
      // Constrained realistic air control: allows micro-adjustments without unbounded bunnyhop speedups
      if (input.hasMoveInput) {
        const curAirSpd = Math.hypot(state.velX, state.velZ);
        const preservedCap = Math.max(targetSpeed, Math.min(cfg.sprintSpeedMps + 0.45, curAirSpd));
        const airWishSpeed = preservedCap * cfg.airControlFactor + targetSpeed * (1 - cfg.airControlFactor);
        targetVx = input.wishX * airWishSpeed;
        targetVz = input.wishZ * airWishSpeed;
        state.velX = dampValue(state.velX, targetVx, cfg.airAccelRate, safeDt);
        state.velZ = dampValue(state.velZ, targetVz, cfg.airAccelRate, safeDt);
      } else {
        state.velX = dampValue(state.velX, 0, cfg.airDragRate, safeDt);
        state.velZ = dampValue(state.velZ, 0, cfg.airDragRate, safeDt);
      }
    }
  }

  out.accelMps2 = Math.hypot(state.velX - prevVelX, state.velZ - prevVelZ) / safeDt;

  // 2. Jump initiation
  if (input.justJumped) {
    state.velY = input.jumpVelocityMps ?? cfg.jumpVelocityMps;
    state.grounded = false;
    state.coyoteTimer = 0;
  }

  // 3. Swept Horizontal Movement & Contact-Aware Resolution
  const totalDx = state.velX * safeDt;
  const totalDz = state.velZ * safeDt;
  const totalDisp = Math.hypot(totalDx, totalDz);
  const sweepSteps =
    totalDisp > 1e-6
      ? Math.max(1, Math.min(cfg.maxSweptSubsteps, Math.ceil(totalDisp / cfg.sweptMaxStepDistM)))
      : 1;
  const subDx = totalDx / sweepSteps;
  const subDz = totalDz / sweepSteps;

  let steppedUpY: number | null = null;
  let steppedUpCollider: ColliderBox | null = null;

  for (let s = 0; s < sweepSteps; s++) {
    state.posX += subDx;
    state.posZ += subDz;

    for (let pass = 0; pass < cfg.depentrationPasses; pass++) {
      for (let i = 0; i < colliders.length; i++) {
        const box = colliders[i];
        if (!box.blocksMovement) continue;
        if (state.posY + capsuleH <= box.minY + 0.015 || state.posY >= box.maxY - 0.01) {
          continue;
        }

        if (box.slope) {
          if (evaluateColliderSurfaceAtXZ(box, state.posX, state.posZ, radius, _surfScratch)) {
            const diffToSlope = _surfScratch.topY - state.posY;
            const slopeWalkable = _surfScratch.slopeDeg <= cfg.maxWalkableSlopeDeg;
            // Walkable ramp: let player walk up smoothly if feet are within step height of ramp surface at (x, z)
            if (slopeWalkable && diffToSlope <= cfg.stepUpMaxHeightM) {
              if (diffToSlope > 0) {
                if (
                  isCapsuleClearXZ(
                    state.posX,
                    _surfScratch.topY + cfg.headroomCheckMarginM,
                    state.posZ,
                    radius * 0.98,
                    capsuleH - cfg.headroomCheckMarginM,
                    colliders,
                  )
                ) {
                  if (steppedUpY === null || _surfScratch.topY > steppedUpY) {
                    steppedUpY = _surfScratch.topY;
                    steppedUpCollider = box;
                  }
                  continue;
                }
              } else {
                continue;
              }
            }
            // Non-walkable steep ramp (e.g. 52°): if approaching the steep face near feet,
            // slide along horizontal slope normal and block uphill climbing without bounding-box jitter.
            if (!slopeWalkable && diffToSlope <= cfg.stepUpMaxHeightM) {
              if (diffToSlope > 0.015) {
                const hLen = Math.hypot(_surfScratch.nx, _surfScratch.nz);
                if (hLen > 1e-4) {
                  const hnx = _surfScratch.nx / hLen;
                  const hnz = _surfScratch.nz / hLen;
                  const tanSlope = Math.max(0.5, Math.tan((_surfScratch.slopeDeg * Math.PI) / 180));
                  const pushBack = Math.min(0.25, diffToSlope / tanSlope + 0.01);
                  state.posX += hnx * pushBack;
                  state.posZ += hnz * pushBack;
                  const vn = state.velX * hnx + state.velZ * hnz;
                  if (vn < 0) {
                    state.velX -= vn * hnx;
                    state.velZ -= vn * hnz;
                  }
                  out.onSteepSlope = true;
                  recordContact(
                    out,
                    'slope',
                    box.id,
                    box.material,
                    state.posX,
                    _surfScratch.topY,
                    state.posZ,
                    _surfScratch.nx,
                    _surfScratch.ny,
                    _surfScratch.nz,
                    diffToSlope,
                  );
                }
              }
              continue;
            }
          } else {
            continue;
          }
        }

        if (!testCircleOverlapBoxXZ(state.posX, state.posZ, radius, box, _pushOut)) {
          continue;
        }

        // Flat / vertical obstacle step-up check (must pass overhead clearance!)
        const heightDiff = box.maxY - state.posY;
        if (!box.slope && heightDiff > 0 && heightDiff <= cfg.stepUpMaxHeightM) {
          const hasHeadroom = isCapsuleClearXZ(
            state.posX,
            box.maxY + cfg.headroomCheckMarginM,
            state.posZ,
            radius * 0.98,
            capsuleH - cfg.headroomCheckMarginM,
            colliders,
          );
          if (hasHeadroom) {
            if (steppedUpY === null || box.maxY > steppedUpY) {
              steppedUpY = box.maxY;
              steppedUpCollider = box;
            }
            continue;
          }
        }

        // Solid wall depenetration + velocity projection along wall normal
        state.posX += _pushOut.px;
        state.posZ += _pushOut.pz;

        const vn = state.velX * _pushOut.nx + state.velZ * _pushOut.nz;
        if (vn < 0) {
          state.velX -= vn * _pushOut.nx;
          state.velZ -= vn * _pushOut.nz;
        }

        recordContact(
          out,
          'wall',
          box.id,
          box.material,
          state.posX - _pushOut.nx * radius,
          state.posY + capsuleH * 0.45,
          state.posZ - _pushOut.nz * radius,
          _pushOut.nx,
          0,
          _pushOut.nz,
          _pushOut.overlap,
        );
      }
    }
  }

  if (steppedUpY !== null && steppedUpY > state.posY && steppedUpCollider) {
    const stillSupported = evaluateColliderSurfaceAtXZ(
      steppedUpCollider,
      state.posX,
      state.posZ,
      radius * 0.95,
      _surfScratch,
    );
    const stillHasHeadroom = isCapsuleClearXZ(
      state.posX,
      steppedUpY + cfg.headroomCheckMarginM,
      state.posZ,
      radius * 0.98,
      capsuleH - cfg.headroomCheckMarginM,
      colliders,
    );
    if (stillSupported && stillHasHeadroom) {
      state.posY = steppedUpY;
      out.steppedUpThisTick = true;
      recordContact(
        out,
        steppedUpCollider.slope ? 'slope' : 'step',
        steppedUpCollider.id,
        steppedUpCollider.material,
        state.posX,
        steppedUpY,
        state.posZ,
        0,
        1,
        0,
        steppedUpY - preMoveY,
      );
    } else {
      steppedUpY = null;
    }
  }

  // 4. Ground & Slope Surface Support Query + Ceiling Collision
  let walkableY = 0;
  let walkableMat: SurfaceMaterial = 'concrete';
  if (groundSampler) {
    const sample = groundSampler(state.posX, state.posZ);
    if (typeof sample === 'number') {
      walkableY = sample;
      walkableMat = 'dirt';
    } else {
      walkableY = sample.heightY;
      walkableMat = sample.material;
    }
  }
  let walkableNx = 0;
  let walkableNy = 1;
  let walkableNz = 0;
  let walkableSlopeDeg = 0;
  let walkableId = 'terrain';

  let steepY = -Infinity;
  let steepNx = 0;
  let steepNy = 1;
  let steepNz = 0;
  let steepDeg = 0;
  let steepMat: SurfaceMaterial = 'concrete';
  let steepId = '';

  const footRadius = radius * cfg.stepFootProbeFraction;
  for (let i = 0; i < colliders.length; i++) {
    const b = colliders[i];
    if (!b.blocksMovement) continue;
    if (!b.slope && b.maxY > state.posY + cfg.stepUpMaxHeightM + 0.02) continue;
    if (!evaluateColliderSurfaceAtXZ(b, state.posX, state.posZ, footRadius, _surfScratch)) {
      continue;
    }
    if (_surfScratch.topY > state.posY + cfg.stepUpMaxHeightM + 0.02) continue;

    if (_surfScratch.slopeDeg <= cfg.maxWalkableSlopeDeg) {
      if (_surfScratch.topY > walkableY) {
        walkableY = _surfScratch.topY;
        walkableMat = _surfScratch.material;
        walkableNx = _surfScratch.nx;
        walkableNy = _surfScratch.ny;
        walkableNz = _surfScratch.nz;
        walkableSlopeDeg = _surfScratch.slopeDeg;
        walkableId = b.id;
      }
    } else if (_surfScratch.topY > steepY) {
      steepY = _surfScratch.topY;
      steepNx = _surfScratch.nx;
      steepNy = _surfScratch.ny;
      steepNz = _surfScratch.nz;
      steepDeg = _surfScratch.slopeDeg;
      steepMat = _surfScratch.material;
      steepId = b.id;
    }
  }

  // Vertical integration & upward ceiling head-bonk check
  const effectiveSupportY =
    out.steppedUpThisTick && steppedUpY !== null ? Math.max(walkableY, steppedUpY) : walkableY;
  const stepDownDelta = state.posY - effectiveSupportY;
  const canSnapDown =
    wasGrounded &&
    !input.justJumped &&
    !out.steppedUpThisTick &&
    state.velY <= 0 &&
    stepDownDelta > 0 &&
    stepDownDelta <= cfg.stepDownSnapDistM;

  if (canSnapDown) {
    state.posY = effectiveSupportY;
    state.velY = 0;
    state.grounded = true;
    if (stepDownDelta > 0.008) {
      out.steppedDownThisTick = true;
    }
  } else if (!state.grounded || input.justJumped || state.posY > effectiveSupportY + 0.03) {
    state.velY = Math.max(-cfg.maxFallSpeedMps, state.velY - cfg.gravityMps2 * safeDt);
    let nextY = state.posY + state.velY * safeDt;

    if (state.velY > 0) {
      let minCeilingY = Infinity;
      let ceilingBox: ColliderBox | null = null;
      const headRadius = radius * 0.88;
      for (let i = 0; i < colliders.length; i++) {
        const b = colliders[i];
        if (!b.blocksMovement) continue;
        if (b.minY >= state.posY + capsuleH - 0.08 && b.minY <= nextY + capsuleH + 0.01) {
          if (evaluateColliderSurfaceAtXZ(b, state.posX, state.posZ, headRadius, _surfScratch)) {
            if (b.minY < minCeilingY) {
              minCeilingY = b.minY;
              ceilingBox = b;
            }
          }
        }
      }
      if (ceilingBox !== null && minCeilingY < Infinity) {
        nextY = Math.max(state.posY, minCeilingY - capsuleH - cfg.ceilingClearenceEpsilonM);
        state.velY = 0;
        recordContact(
          out,
          'ceiling',
          ceilingBox.id,
          ceilingBox.material,
          state.posX,
          minCeilingY,
          state.posZ,
          0,
          -1,
          0,
          0.02,
        );
      }
    }

    state.posY = nextY;

    // Steep non-walkable slope collision: deflect & slide downhill instead of standing
    if (steepY > walkableY && state.posY <= steepY + 0.02 && steepId) {
      state.posY = steepY;
      state.grounded = false;
      out.onSteepSlope = true;
      const horizNLen = Math.hypot(steepNx, steepNz) || 1;
      const slopeDownX = steepNx / horizNLen;
      const slopeDownZ = steepNz / horizNLen;
      const uphillDot = state.velX * slopeDownX + state.velZ * slopeDownZ;
      if (uphillDot < 0) {
        state.velX -= uphillDot * slopeDownX;
        state.velZ -= uphillDot * slopeDownZ;
      }
      state.velX += slopeDownX * cfg.steepSlopeSlideAccelMps2 * safeDt;
      state.velZ += slopeDownZ * cfg.steepSlopeSlideAccelMps2 * safeDt;
      if (state.velY < 0) state.velY = 0;
      walkableMat = steepMat;
      walkableNx = steepNx;
      walkableNy = steepNy;
      walkableNz = steepNz;
      walkableSlopeDeg = steepDeg;
      walkableId = steepId;
    } else if (state.posY <= effectiveSupportY) {
      if (!wasGrounded && state.velY < 0) {
        out.landingImpactSpeed = Math.abs(state.velY);
      }
      state.posY = effectiveSupportY;
      state.velY = 0;
      state.grounded = true;
    } else {
      state.grounded = false;
    }
  } else {
    state.posY = effectiveSupportY;
    state.velY = 0;
    state.grounded = true;
  }

  if (state.grounded) {
    state.coyoteTimer = cfg.coyoteTimeSec;
    recordContact(
      out,
      walkableSlopeDeg > 0.5 ? 'slope' : 'ground',
      walkableId,
      walkableMat,
      state.posX,
      state.posY,
      state.posZ,
      walkableNx,
      walkableNy,
      walkableNz,
      0,
    );
  } else {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - safeDt);
    if (out.onSteepSlope) {
      recordContact(
        out,
        'slope',
        walkableId,
        walkableMat,
        state.posX,
        state.posY,
        state.posZ,
        walkableNx,
        walkableNy,
        walkableNz,
        0,
      );
    }
  }

  // 5. Post-collision ground displacement & diagnostic telemetry
  const actualHorizDisp = Math.hypot(state.posX - preMoveX, state.posZ - preMoveZ);
  const actualSpeed = actualHorizDisp / safeDt;
  out.actualHorizSpeed = actualSpeed < 1e-4 ? 0 : actualSpeed;
  out.groundMaterial = walkableMat;
  out.groundNormalX = walkableNx;
  out.groundNormalY = walkableNy;
  out.groundNormalZ = walkableNz;
  out.slopeAngleDeg = walkableSlopeDeg;

  if (out.onSteepSlope) {
    out.stateLabel = 'slope_slide';
  } else if (!state.grounded) {
    out.stateLabel = 'airborne';
  } else if (input.isSliding) {
    out.stateLabel = 'slide';
  } else if (input.isProne) {
    out.stateLabel = 'prone';
  } else if (input.isCrouching) {
    out.stateLabel = 'crouch';
  } else if (input.isSprinting && out.actualHorizSpeed > cfg.walkSpeedMps * 0.9) {
    out.stateLabel = 'sprint';
  } else if (out.actualHorizSpeed > 0.15) {
    out.stateLabel = 'walk';
  } else {
    out.stateLabel = 'idle';
  }
}
