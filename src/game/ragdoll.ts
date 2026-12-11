import type { ColliderBox } from './types';
import { computeTerrainHeight } from './levelLayout';
import { resolveCapsuleXZ, resolveGroundSupportY } from './physics';

export const enum RagdollNodeId {
  Pelvis = 0,
  Chest = 1,
  Head = 2,
  LeftElbow = 3,
  LeftHand = 4,
  RightElbow = 5,
  RightHand = 6,
  LeftKnee = 7,
  LeftFoot = 8,
  RightKnee = 9,
  RightFoot = 10,
}

export const RAGDOLL_NODE_COUNT = 11;

export interface RagdollNode {
  x: number;
  y: number;
  z: number;
  prevX: number;
  prevY: number;
  prevZ: number;
  radius: number;
  invMass: number;
}

export interface RagdollConstraint {
  a: number;
  b: number;
  restLen: number;
  stiffness: number;
  minOnly?: boolean;
}

export interface RagdollBody {
  nodes: RagdollNode[];
  constraints: RagdollConstraint[];
  age: number;
  settledTime: number;
  settled: boolean;
}

export interface RagdollPosePoints {
  pelvis: [number, number, number];
  chest: [number, number, number];
  head: [number, number, number];
  leftElbow: [number, number, number];
  leftHand: [number, number, number];
  rightElbow: [number, number, number];
  rightHand: [number, number, number];
  leftKnee: [number, number, number];
  leftFoot: [number, number, number];
  rightKnee: [number, number, number];
  rightFoot: [number, number, number];
}

const NODE_RADII: readonly number[] = [
  0.14, // pelvis
  0.17, // chest
  0.13, // head
  0.075, // leftElbow
  0.065, // leftHand
  0.075, // rightElbow
  0.065, // rightHand
  0.095, // leftKnee
  0.08, // leftFoot
  0.095, // rightKnee
  0.08, // rightFoot
];

const NODE_INV_MASS: readonly number[] = [
  0.75, // pelvis (heavy)
  0.75, // chest (heavy)
  1.25, // head
  1.6, // leftElbow
  1.8, // leftHand
  1.6, // rightElbow
  1.8, // rightHand
  1.2, // leftKnee
  1.4, // leftFoot
  1.2, // rightKnee
  1.4, // rightFoot
];

const _capScratch = { x: 0, y: 0, z: 0 };

function distNodes(a: RagdollNode, b: RagdollNode): number {
  return Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
}

/**
 * Builds default upright humanoid joint coordinates around base position & yaw.
 */
export function buildDefaultRagdollPose(
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale = 1,
): RagdollPosePoints {
  const rx = Math.cos(yaw);
  const rz = -Math.sin(yaw);
  const fx = -Math.sin(yaw);
  const fz = -Math.cos(yaw);

  return {
    pelvis: [x, y + 0.92 * scale, z],
    chest: [x, y + 1.38 * scale, z],
    head: [x + fx * 0.02 * scale, y + 1.72 * scale, z + fz * 0.02 * scale],
    leftElbow: [
      x - rx * 0.28 * scale + fx * 0.08 * scale,
      y + 1.18 * scale,
      z - rz * 0.28 * scale + fz * 0.08 * scale,
    ],
    leftHand: [
      x - rx * 0.14 * scale + fx * 0.34 * scale,
      y + 1.24 * scale,
      z - rz * 0.14 * scale + fz * 0.34 * scale,
    ],
    rightElbow: [
      x + rx * 0.28 * scale + fx * 0.04 * scale,
      y + 1.18 * scale,
      z + rz * 0.28 * scale + fz * 0.04 * scale,
    ],
    rightHand: [
      x + rx * 0.14 * scale + fx * 0.28 * scale,
      y + 1.24 * scale,
      z + rz * 0.14 * scale + fz * 0.28 * scale,
    ],
    leftKnee: [
      x - rx * 0.12 * scale + fx * 0.04 * scale,
      y + 0.50 * scale,
      z - rz * 0.12 * scale + fz * 0.04 * scale,
    ],
    leftFoot: [
      x - rx * 0.13 * scale,
      y + 0.09 * scale,
      z - rz * 0.13 * scale,
    ],
    rightKnee: [
      x + rx * 0.12 * scale - fx * 0.04 * scale,
      y + 0.50 * scale,
      z + rz * 0.12 * scale - fz * 0.04 * scale,
    ],
    rightFoot: [
      x + rx * 0.13 * scale,
      y + 0.09 * scale,
      z + rz * 0.13 * scale,
    ],
  };
}

/**
 * Instantiates a 11-node Verlet constrained ragdoll with directional ballistic/blast impulse.
 */
export function createRagdollFromPose(
  pose: RagdollPosePoints,
  impulse?: {
    dirX: number;
    dirY: number;
    dirZ: number;
    strength: number;
    hitZone?: 'head' | 'torso' | 'limb';
    seed?: number;
  },
): RagdollBody {
  const ordered: readonly [number, number, number][] = [
    pose.pelvis,
    pose.chest,
    pose.head,
    pose.leftElbow,
    pose.leftHand,
    pose.rightElbow,
    pose.rightHand,
    pose.leftKnee,
    pose.leftFoot,
    pose.rightKnee,
    pose.rightFoot,
  ];

  const nodes: RagdollNode[] = new Array(RAGDOLL_NODE_COUNT);
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const [px, py, pz] = ordered[i];
    nodes[i] = {
      x: px,
      y: py,
      z: pz,
      prevX: px,
      prevY: py,
      prevZ: pz,
      radius: NODE_RADII[i],
      invMass: NODE_INV_MASS[i],
    };
  }

  const addDist = (
    list: RagdollConstraint[],
    a: number,
    b: number,
    stiffness = 0.92,
    minFactor?: number,
  ) => {
    const d = Math.max(0.08, distNodes(nodes[a], nodes[b]));
    list.push({
      a,
      b,
      restLen: minFactor !== undefined ? d * minFactor : d,
      stiffness,
      minOnly: minFactor !== undefined,
    });
  };

  const constraints: RagdollConstraint[] = [];
  // Structural anatomical skeleton links
  addDist(constraints, RagdollNodeId.Pelvis, RagdollNodeId.Chest, 0.96);
  addDist(constraints, RagdollNodeId.Chest, RagdollNodeId.Head, 0.95);
  addDist(constraints, RagdollNodeId.Chest, RagdollNodeId.LeftElbow, 0.9);
  addDist(constraints, RagdollNodeId.LeftElbow, RagdollNodeId.LeftHand, 0.9);
  addDist(constraints, RagdollNodeId.Chest, RagdollNodeId.RightElbow, 0.9);
  addDist(constraints, RagdollNodeId.RightElbow, RagdollNodeId.RightHand, 0.9);
  addDist(constraints, RagdollNodeId.Pelvis, RagdollNodeId.LeftKnee, 0.94);
  addDist(constraints, RagdollNodeId.LeftKnee, RagdollNodeId.LeftFoot, 0.94);
  addDist(constraints, RagdollNodeId.Pelvis, RagdollNodeId.RightKnee, 0.94);
  addDist(constraints, RagdollNodeId.RightKnee, RagdollNodeId.RightFoot, 0.94);

  // Anti-collapse joint limits so limbs and torso fold realistically instead of telescoping flat
  addDist(constraints, RagdollNodeId.Pelvis, RagdollNodeId.Head, 0.72, 0.68);
  addDist(constraints, RagdollNodeId.Chest, RagdollNodeId.LeftKnee, 0.62, 0.62);
  addDist(constraints, RagdollNodeId.Chest, RagdollNodeId.RightKnee, 0.62, 0.62);
  addDist(constraints, RagdollNodeId.LeftElbow, RagdollNodeId.RightElbow, 0.55, 0.72);
  addDist(constraints, RagdollNodeId.LeftKnee, RagdollNodeId.RightKnee, 0.62, 0.85);
  addDist(constraints, RagdollNodeId.LeftFoot, RagdollNodeId.RightFoot, 0.5, 0.82);

  if (impulse) {
    applyRagdollImpulse(
      { nodes, constraints, age: 0, settledTime: 0, settled: false },
      impulse.dirX,
      impulse.dirY,
      impulse.dirZ,
      impulse.strength,
      impulse.hitZone,
      impulse.seed ?? 0,
    );
  }

  return {
    nodes,
    constraints,
    age: 0,
    settledTime: 0,
    settled: false,
  };
}

/**
 * Applies a velocity kick to ragdoll nodes weighted by hit zone (headshots snap the head/upper torso back,
 * torso/blast hits drive chest & pelvis, limb shots spin the flank).
 */
export function applyRagdollImpulse(
  body: RagdollBody,
  dirX: number,
  dirY: number,
  dirZ: number,
  strength: number,
  hitZone: 'head' | 'torso' | 'limb' = 'torso',
  seed = 0,
): void {
  const len = Math.hypot(dirX, dirY, dirZ);
  if (len < 1e-5 || strength <= 0) return;
  const nx = dirX / len;
  const ny = dirY / len;
  const nz = dirZ / len;
  // Orthogonal horizontal vector for slight natural twist asymmetry
  const perpX = -nz;
  const perpZ = nx;
  const twistSign = Math.sin(seed * 12.9898) >= 0 ? 1 : -1;

  // Convert m/s velocity into Verlet displacement delta at reference step dtRef = 1/60s
  const dtRef = 1 / 60;
  for (let i = 0; i < body.nodes.length; i++) {
    const n = body.nodes[i];
    let scale = 0.55;
    let upLift = 0.85;
    let twist = 0;

    if (hitZone === 'head') {
      if (i === RagdollNodeId.Head) {
        scale = 1.65;
        upLift = 1.35;
        twist = 0.35 * twistSign;
      } else if (i === RagdollNodeId.Chest) {
        scale = 1.05;
        upLift = 0.65;
        twist = 0.25 * twistSign;
      } else if (i === RagdollNodeId.Pelvis) {
        scale = 0.45;
      }
    } else if (hitZone === 'limb') {
      if (i === RagdollNodeId.LeftKnee || i === RagdollNodeId.LeftFoot) {
        scale = 1.15;
        twist = 0.55 * twistSign;
      } else if (i === RagdollNodeId.Chest || i === RagdollNodeId.Pelvis) {
        scale = 0.72;
        twist = 0.4 * twistSign;
      }
    } else {
      if (i === RagdollNodeId.Chest) {
        scale = 1.25;
        upLift = 1.05;
        twist = 0.22 * twistSign;
      } else if (i === RagdollNodeId.Pelvis) {
        scale = 0.95;
        upLift = 0.75;
      } else if (i === RagdollNodeId.Head) {
        scale = 1.1;
        upLift = 0.95;
      }
    }

    const vx = (nx * strength * scale + perpX * strength * twist) * dtRef;
    const vy = (Math.max(-0.2, ny) * strength * 0.45 + upLift) * dtRef;
    const vz = (nz * strength * scale + perpZ * strength * twist) * dtRef;

    n.prevX -= vx;
    n.prevY -= vy;
    n.prevZ -= vz;
  }
  body.settled = false;
  body.settledTime = 0;
}

/**
 * Steps Verlet integration, constraint relaxation, and world ground/wall/OBB collisions.
 */
export function stepRagdoll(
  body: RagdollBody,
  dt: number,
  colliders: readonly ColliderBox[],
  getTerrainY: (x: number, z: number) => number = computeTerrainHeight,
): void {
  if (body.settled) return;
  const clampedDt = Math.min(0.033, Math.max(0.001, dt));
  body.age += clampedDt;

  const nodes = body.nodes;
  const gravityStep = 21.5 * clampedDt * clampedDt;
  const airDamp = Math.pow(0.985, clampedDt * 60);

  // 1. Verlet integration step
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const vx = (n.x - n.prevX) * airDamp;
    const vy = (n.y - n.prevY) * airDamp;
    const vz = (n.z - n.prevZ) * airDamp;
    n.prevX = n.x;
    n.prevY = n.y;
    n.prevZ = n.z;
    n.x += vx;
    n.y += vy - gravityStep;
    n.z += vz;
  }

  // 2. Constraint relaxation + world collider enforcement
  const constraints = body.constraints;
  const iterations = 4;
  for (let iter = 0; iter < iterations; iter++) {
    for (let cIdx = 0; cIdx < constraints.length; cIdx++) {
      const c = constraints[cIdx];
      const na = nodes[c.a];
      const nb = nodes[c.b];
      const dx = nb.x - na.x;
      const dy = nb.y - na.y;
      const dz = nb.z - na.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 1e-6) continue;
      if (c.minOnly && dist >= c.restLen) continue;

      const diff = ((dist - c.restLen) / dist) * c.stiffness;
      const wSum = na.invMass + nb.invMass;
      if (wSum <= 1e-6) continue;
      const wA = na.invMass / wSum;
      const wB = nb.invMass / wSum;

      na.x += dx * diff * wA;
      na.y += dy * diff * wA;
      na.z += dz * diff * wA;
      nb.x -= dx * diff * wB;
      nb.y -= dy * diff * wB;
      nb.z -= dz * diff * wB;
    }

    // Clamp every node above floors/platforms/stairs first, then push outside walls/OBB doors
    if (iter === iterations - 1) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const baseY = getTerrainY(n.x, n.z);
        const probeY = Math.max(n.y, n.prevY) + 0.25;
        const supportY = resolveGroundSupportY(
          n.x,
          probeY,
          n.z,
          n.radius * 1.15,
          colliders,
          baseY,
        ).groundY;
        const floorY = supportY + n.radius;
        if (n.y < floorY) {
          n.y = floorY;
          // Apply ground tangential friction so corpses come cleanly to rest
          const vx = n.x - n.prevX;
          const vz = n.z - n.prevZ;
          n.prevX = n.x - vx * 0.72;
          n.prevZ = n.z - vz * 0.72;
          if (n.y - n.prevY < 0) {
            n.prevY = n.y;
          }
        }

        _capScratch.x = n.x;
        _capScratch.y = Math.max(0, n.y - n.radius);
        _capScratch.z = n.z;
        resolveCapsuleXZ(_capScratch, n.radius, n.radius * 2, colliders, 0.05);
        n.x = _capScratch.x;
        n.z = _capScratch.z;
      }
    }
  }

  // 3. Sleep detection after settling cleanly on the ground
  let maxDispSq = 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const dx = n.x - n.prevX;
    const dy = n.y - n.prevY;
    const dz = n.z - n.prevZ;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq > maxDispSq) maxDispSq = dSq;
  }
  const speedSq = maxDispSq / (clampedDt * clampedDt);
  if (body.age > 0.35 && speedSq < 0.015) {
    body.settledTime += clampedDt;
    if (body.settledTime > 0.45 || body.age > 3.2) {
      body.settled = true;
    }
  } else {
    body.settledTime = 0;
    if (body.age > 3.5) {
      body.settled = true;
    }
  }
}
