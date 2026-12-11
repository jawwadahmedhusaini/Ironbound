import type { ColliderBox, SmokeVolume } from './types';
import { COMPOUND_HALF_EXTENT } from './levelLayout';

export interface NavNode {
  id: number;
  gx: number;
  gz: number;
  x: number;
  y: number;
  z: number;
  blockerDoorIds: string[];
  blockerDestructibleIds: string[];
}

export interface NavWaypoint {
  x: number;
  y: number;
  z: number;
}

export interface NavQueryOptions {
  smokes?: readonly SmokeVolume[];
  openDoorIds?: ReadonlySet<string>;
  destroyedDestructibleIds?: ReadonlySet<string>;
  maxExpansions?: number;
  avoidSmokePenalty?: number;
  closedDoorCost?: number;
  smoothPath?: boolean;
}

class MinHeap {
  private ids: number[] = [];
  private scores: number[] = [];

  public get length(): number {
    return this.ids.length;
  }

  public push(id: number, score: number): void {
    let idx = this.ids.length;
    this.ids.push(id);
    this.scores.push(score);
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.scores[parent] <= score) break;
      this.ids[idx] = this.ids[parent];
      this.scores[idx] = this.scores[parent];
      idx = parent;
    }
    this.ids[idx] = id;
    this.scores[idx] = score;
  }

  public pop(): number {
    const top = this.ids[0];
    const lastId = this.ids.pop()!;
    const lastScore = this.scores.pop()!;
    const n = this.ids.length;
    if (n > 0) {
      let idx = 0;
      while (true) {
        const left = idx * 2 + 1;
        const right = left + 1;
        let smallest = idx;
        let smallScore = lastScore;
        if (left < n && this.scores[left] < smallScore) {
          smallest = left;
          smallScore = this.scores[left];
        }
        if (right < n && this.scores[right] < smallScore) {
          smallest = right;
        }
        if (smallest === idx) break;
        this.ids[idx] = this.ids[smallest];
        this.scores[idx] = this.scores[smallest];
        idx = smallest;
      }
      this.ids[idx] = lastId;
      this.scores[idx] = lastScore;
    }
    return top;
  }
}

export class NavGrid {
  public readonly minCoord: number;
  public readonly cellSize: number;
  public readonly gridDim: number;
  public readonly nodes: NavNode[] = [];
  private readonly cellLayers: number[][];
  private readonly neighbors: number[][];
  private readonly colliders: readonly ColliderBox[];

  constructor(
    colliders: readonly ColliderBox[],
    halfExtent = COMPOUND_HALF_EXTENT,
    cellSize = 1.6,
  ) {
    this.colliders = colliders;
    this.minCoord = -halfExtent;
    this.cellSize = cellSize;
    this.gridDim = Math.floor((halfExtent * 2) / cellSize);
    this.cellLayers = Array.from({ length: this.gridDim * this.gridDim }, () => []);
    this.neighbors = [];

    this.bakeGrid();
    this.linkNeighbors();
  }

  private bakeGrid(): void {
    const halfBody = 0.28;
    const minPlayable = this.minCoord + 1.3;
    const maxPlayable = -this.minCoord - 1.3;

    const overlapsFootprint = (b: ColliderBox, wx: number, wz: number, margin: number): boolean => {
      if (b.obb) {
        const obb = b.obb;
        const rx = wx - obb.cx;
        const rz = wz - obb.cz;
        const lx = rx * obb.cosYaw - rz * obb.sinYaw;
        const lz = rx * obb.sinYaw + rz * obb.cosYaw;
        return Math.abs(lx) < obb.hx + margin && Math.abs(lz) < obb.hz + margin;
      }
      return (
        wx + margin > b.minX &&
        wx - margin < b.maxX &&
        wz + margin > b.minZ &&
        wz - margin < b.maxZ
      );
    };

    for (let gx = 0; gx < this.gridDim; gx++) {
      const wx = this.minCoord + (gx + 0.5) * this.cellSize;
      if (wx < minPlayable || wx > maxPlayable) continue;

      for (let gz = 0; gz < this.gridDim; gz++) {
        const wz = this.minCoord + (gz + 0.5) * this.cellSize;
        if (wz < minPlayable || wz > maxPlayable) continue;

        const candidateYs: number[] = [0];
        for (let i = 0; i < this.colliders.length; i++) {
          const b = this.colliders[i];
          if (!b.blocksMovement) continue;
          if (b.maxY > 8.2 || b.maxY < 0.05) continue;
          // Exclude thin walls, fences, and guardrails from spawning rooftop walkways
          const spanX = b.obb ? b.obb.hx * 2 : b.maxX - b.minX;
          const spanZ = b.obb ? b.obb.hz * 2 : b.maxZ - b.minZ;
          if (Math.min(spanX, spanZ) < 0.52) continue;
          if (overlapsFootprint(b, wx, wz, 0.25)) {
            candidateYs.push(b.maxY);
          }
        }

        // Deduplicate closely stacked plateaus, keeping the topmost surface per cluster
        candidateYs.sort((a, b) => a - b);
        const layers: number[] = [];
        for (let i = 0; i < candidateYs.length; i++) {
          const y = candidateYs[i];
          if (layers.length === 0 || y - layers[layers.length - 1] > 0.42) {
            layers.push(y);
          } else {
            layers[layers.length - 1] = y;
          }
        }

        const cellIdx = gx * this.gridDim + gz;
        for (let li = 0; li < layers.length; li++) {
          const floorY = layers[li];
          let solidlyBlocked = false;
          const blockerDoorIds: string[] = [];
          const blockerDestructibleIds: string[] = [];

          for (let ci = 0; ci < this.colliders.length; ci++) {
            const b = this.colliders[ci];
            if (!b.blocksMovement) continue;
            // Anything at or below step-up threshold (0.44m) is stepped over cleanly
            if (b.maxY <= floorY + 0.44 || b.minY >= floorY + 1.68) continue;

            if (overlapsFootprint(b, wx, wz, halfBody)) {
              if (b.doorId) {
                if (!blockerDoorIds.includes(b.doorId)) blockerDoorIds.push(b.doorId);
              } else if (b.destructibleId) {
                if (!blockerDestructibleIds.includes(b.destructibleId)) {
                  blockerDestructibleIds.push(b.destructibleId);
                }
              } else {
                solidlyBlocked = true;
                break;
              }
            }
          }

          if (solidlyBlocked) continue;

          const nodeId = this.nodes.length;
          this.nodes.push({
            id: nodeId,
            gx,
            gz,
            x: wx,
            y: floorY,
            z: wz,
            blockerDoorIds,
            blockerDestructibleIds,
          });
          this.cellLayers[cellIdx].push(nodeId);
          this.neighbors.push([]);
        }
      }
    }
  }

  private linkNeighbors(): void {
    const dirs: [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ];
    const maxStepY = 1.25;

    for (let uId = 0; uId < this.nodes.length; uId++) {
      const u = this.nodes[uId];
      for (let d = 0; d < dirs.length; d++) {
        const dx = dirs[d][0];
        const dz = dirs[d][1];
        const nx = u.gx + dx;
        const nz = u.gz + dz;
        if (nx < 0 || nx >= this.gridDim || nz < 0 || nz >= this.gridDim) continue;

        const targetLayers = this.cellLayers[nx * this.gridDim + nz];
        if (targetLayers.length === 0) continue;

        let bestV = -1;
        let bestDy = maxStepY + 0.01;
        for (let k = 0; k < targetLayers.length; k++) {
          const vId = targetLayers[k];
          const v = this.nodes[vId];
          const dy = Math.abs(v.y - u.y);
          if (dy <= maxStepY && dy < bestDy) {
            bestDy = dy;
            bestV = vId;
          }
        }
        if (bestV === -1) continue;

        // Prevent diagonal corner cutting across wall/container edges
        if (dx !== 0 && dz !== 0) {
          const v = this.nodes[bestV];
          const c1 = this.cellLayers[(u.gx + dx) * this.gridDim + u.gz];
          const c2 = this.cellLayers[u.gx * this.gridDim + (u.gz + dz)];
          const hasCorner1 = c1.some(
            (id) =>
              Math.abs(this.nodes[id].y - u.y) <= maxStepY &&
              Math.abs(this.nodes[id].y - v.y) <= maxStepY,
          );
          const hasCorner2 = c2.some(
            (id) =>
              Math.abs(this.nodes[id].y - u.y) <= maxStepY &&
              Math.abs(this.nodes[id].y - v.y) <= maxStepY,
          );
          if (!hasCorner1 || !hasCorner2) continue;
        }

        this.neighbors[uId].push(bestV);
      }
    }
  }

  public findClosestNodeId(
    x: number,
    y: number,
    z: number,
    options?: NavQueryOptions,
  ): number {
    const cgx = Math.max(
      0,
      Math.min(this.gridDim - 1, Math.floor((x - this.minCoord) / this.cellSize)),
    );
    const cgz = Math.max(
      0,
      Math.min(this.gridDim - 1, Math.floor((z - this.minCoord) / this.cellSize)),
    );

    let bestId = -1;
    let bestScore = Infinity;

    for (let radius = 0; radius <= 4; radius++) {
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
          if (Math.abs(dx) !== radius && Math.abs(dz) !== radius) continue;
          const gx = cgx + dx;
          const gz = cgz + dz;
          if (gx < 0 || gx >= this.gridDim || gz < 0 || gz >= this.gridDim) continue;
          const layers = this.cellLayers[gx * this.gridDim + gz];
          for (let li = 0; li < layers.length; li++) {
            const id = layers[li];
            const n = this.nodes[id];
            if (!this.isNodeTraversable(n, options)) continue;
            const dy = Math.abs(n.y - y);
            const horiz = Math.hypot(n.x - x, n.z - z);
            const score = horiz + dy * 2.8;
            if (score < bestScore) {
              bestScore = score;
              bestId = id;
            }
          }
        }
      }
      if (bestId !== -1 && bestScore < 6.0) break;
    }

    return bestId;
  }

  private isNodeTraversable(node: NavNode, options?: NavQueryOptions): boolean {
    if (node.blockerDestructibleIds.length > 0) {
      const destroyed = options?.destroyedDestructibleIds;
      for (let i = 0; i < node.blockerDestructibleIds.length; i++) {
        if (!destroyed || !destroyed.has(node.blockerDestructibleIds[i])) {
          return false;
        }
      }
    }
    return true;
  }

  private getNodePenalty(node: NavNode, options?: NavQueryOptions): number {
    let penalty = 0;
    if (node.blockerDoorIds.length > 0) {
      const openDoors = options?.openDoorIds;
      const closedCost = options?.closedDoorCost ?? 2.6;
      for (let i = 0; i < node.blockerDoorIds.length; i++) {
        if (!openDoors || !openDoors.has(node.blockerDoorIds[i])) {
          penalty += closedCost;
        }
      }
    }

    if (options?.smokes && options.smokes.length > 0) {
      const smokePen = options.avoidSmokePenalty ?? 12.0;
      for (let i = 0; i < options.smokes.length; i++) {
        const s = options.smokes[i];
        if (s.remainingTime <= 0) continue;
        const dSq = (node.x - s.x) ** 2 + (node.z - s.z) ** 2;
        const effR = s.radius + 0.9;
        if (dSq <= effR * effR && Math.abs(node.y - s.y) < 3.6) {
          penalty += smokePen;
          break;
        }
      }
    }
    return penalty;
  }

  public findPath(
    startX: number,
    startY: number,
    startZ: number,
    goalX: number,
    goalY: number,
    goalZ: number,
    options?: NavQueryOptions,
  ): NavWaypoint[] {
    const startId = this.findClosestNodeId(startX, startY, startZ, options);
    const goalId = this.findClosestNodeId(goalX, goalY, goalZ, options);
    if (startId === -1 || goalId === -1) return [];
    if (startId === goalId) {
      const n = this.nodes[goalId];
      return [{ x: n.x, y: n.y, z: n.z }];
    }

    const goalNode = this.nodes[goalId];
    const maxExpansions = options?.maxExpansions ?? 1400;

    const gScore = new Map<number, number>();
    const cameFrom = new Map<number, number>();
    const closed = new Set<number>();
    const open = new MinHeap();

    gScore.set(startId, 0);
    const startNode = this.nodes[startId];
    const h0 = Math.hypot(
      goalNode.x - startNode.x,
      (goalNode.y - startNode.y) * 1.4,
      goalNode.z - startNode.z,
    );
    open.push(startId, h0);

    let bestPartialId = startId;
    let bestPartialH = h0;
    let expansions = 0;
    let foundGoal = false;

    while (open.length > 0 && expansions < maxExpansions) {
      const current = open.pop();
      if (closed.has(current)) continue;
      closed.add(current);
      expansions++;

      if (current === goalId) {
        foundGoal = true;
        break;
      }

      const curNode = this.nodes[current];
      const curG = gScore.get(current) ?? Infinity;
      const nbrs = this.neighbors[current];

      for (let i = 0; i < nbrs.length; i++) {
        const nextId = nbrs[i];
        if (closed.has(nextId)) continue;
        const nextNode = this.nodes[nextId];
        if (!this.isNodeTraversable(nextNode, options)) continue;

        const stepDist = Math.hypot(
          nextNode.x - curNode.x,
          (nextNode.y - curNode.y) * 1.35,
          nextNode.z - curNode.z,
        );
        const penalty = this.getNodePenalty(nextNode, options);
        const tentativeG = curG + stepDist + penalty;

        if (tentativeG < (gScore.get(nextId) ?? Infinity)) {
          cameFrom.set(nextId, current);
          gScore.set(nextId, tentativeG);
          const h = Math.hypot(
            goalNode.x - nextNode.x,
            (goalNode.y - nextNode.y) * 1.4,
            goalNode.z - nextNode.z,
          );
          if (h < bestPartialH) {
            bestPartialH = h;
            bestPartialId = nextId;
          }
          open.push(nextId, tentativeG + h);
        }
      }
    }

    const endId = foundGoal ? goalId : bestPartialId;
    const raw: NavWaypoint[] = [];
    let walk: number | undefined = endId;
    while (walk !== undefined) {
      const n = this.nodes[walk];
      raw.push({ x: n.x, y: n.y, z: n.z });
      if (walk === startId) break;
      walk = cameFrom.get(walk);
    }
    raw.reverse();

    if (raw.length <= 2 || options?.smoothPath === false) {
      return raw;
    }
    return this.smoothNavPath(raw, options);
  }

  public smoothNavPath(
    waypoints: readonly NavWaypoint[],
    options?: NavQueryOptions,
  ): NavWaypoint[] {
    if (waypoints.length <= 2) return [...waypoints];
    const smoothed: NavWaypoint[] = [waypoints[0]];
    let anchorIdx = 0;

    while (anchorIdx < waypoints.length - 1) {
      let furthest = anchorIdx + 1;
      for (let probe = waypoints.length - 1; probe > anchorIdx + 1; probe--) {
        if (this.hasFlatWalkCorridor(waypoints[anchorIdx], waypoints[probe], options)) {
          furthest = probe;
          break;
        }
      }
      smoothed.push(waypoints[furthest]);
      anchorIdx = furthest;
    }
    return smoothed;
  }

  private hasFlatWalkCorridor(
    a: NavWaypoint,
    b: NavWaypoint,
    options?: NavQueryOptions,
  ): boolean {
    if (Math.abs(b.y - a.y) > 0.48) return false;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.2) return true;
    const steps = Math.max(2, Math.ceil(dist / (this.cellSize * 0.6)));
    const avgY = (a.y + b.y) * 0.5;

    for (let s = 1; s < steps; s++) {
      const t = s / steps;
      const px = a.x + dx * t;
      const pz = a.z + dz * t;
      const gx = Math.floor((px - this.minCoord) / this.cellSize);
      const gz = Math.floor((pz - this.minCoord) / this.cellSize);
      if (gx < 0 || gx >= this.gridDim || gz < 0 || gz >= this.gridDim) return false;

      const layers = this.cellLayers[gx * this.gridDim + gz];
      let matched: NavNode | null = null;
      for (let i = 0; i < layers.length; i++) {
        const candidate = this.nodes[layers[i]];
        if (Math.abs(candidate.y - avgY) <= 0.55) {
          matched = candidate;
          break;
        }
      }
      if (!matched || !this.isNodeTraversable(matched, options)) return false;

      if (options?.smokes && options.smokes.length > 0) {
        for (let i = 0; i < options.smokes.length; i++) {
          const sm = options.smokes[i];
          if (sm.remainingTime <= 0) continue;
          const dSq = (px - sm.x) ** 2 + (pz - sm.z) ** 2;
          if (dSq <= (sm.radius + 0.7) ** 2 && Math.abs(avgY - sm.y) < 3.6) {
            return false;
          }
        }
      }
    }
    return true;
  }
}

export function buildDoorAndDestructibleSets(
  doors: readonly { id: string; isOpen: boolean }[],
  destructibles: readonly { id: string; destroyed: boolean }[],
): {
  openDoorIds: Set<string>;
  destroyedDestructibleIds: Set<string>;
} {
  const openDoorIds = new Set<string>();
  const destroyedDestructibleIds = new Set<string>();
  for (let i = 0; i < doors.length; i++) {
    if (doors[i].isOpen) openDoorIds.add(doors[i].id);
  }
  for (let i = 0; i < destructibles.length; i++) {
    if (destructibles[i].destroyed) destroyedDestructibleIds.add(destructibles[i].id);
  }
  return { openDoorIds, destroyedDestructibleIds };
}
