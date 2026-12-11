import type { ArenaZoneId, CoverNode, MapId, SurfaceMaterial } from './types';

import { EMPRESS_WORLD_TRANSFORM, empressLocalToWorld } from './karachiOsmData';

export const COMPOUND_HALF_EXTENT = 72;
export const CONCRETE_SUPPORT_HALF_EXTENT = 73;
export const RADAR_HALF_EXTENT = 74;
export const COMPOUND_AREA_SQM = (COMPOUND_HALF_EXTENT * 2) * (COMPOUND_HALF_EXTENT * 2); // 20,736 m² (~2.56x prior 8,100 m²)

export const KARACHI_HALF_EXTENT = 116;
export const KARACHI_RADAR_HALF_EXTENT = 120;

export const WAREHOUSE_BOUNDS = {
  minX: 22,
  maxX: 62,
  minZ: -22,
  maxZ: 22,
  roofY: 7.6,
} as const;

export const EMPRESS_MARKET_BOUNDS = {
  minX: -35,
  maxX: 35,
  minZ: -31,
  maxZ: 27,
  courtyardMinX: -20,
  courtyardMaxX: 20,
  courtyardMinZ: -17,
  courtyardMaxZ: 13,
  galleryFloorY: 4.6,
  roofY: 9.2,
} as const;

export interface MapConfig {
  id: MapId;
  shortCode: string;
  name: string;
  subtitle: string;
  operationName: string;
  locationLabel: string;
  description: string;
  holdoutDescription: string;
  playableHalfExtent: number;
  radarHalfExtent: number;
  navCellSize: number;
  spawnPos: { x: number; y: number; z: number; yaw: number };
  holdoutSpawnPos: { x: number; y: number; z: number; yaw: number };
  lightingProfile: 'dusk_industrial' | 'karachi_late_afternoon';
}

export const MAP_REGISTRY: Record<MapId, MapConfig> = {
  sector_09: {
    id: 'sector_09',
    shortCode: 'SECTOR 09',
    name: 'SECTOR 09 — Logistics Yard',
    subtitle: 'Industrial Compound · Desert Perimeter',
    operationName: 'OPERATION SECTOR 09',
    locationLabel: 'Logistics Compound',
    description:
      'Infiltrate the occupied logistics compound, override the east bunker comms relay, and eliminate the Sector Commander.',
    holdoutDescription:
      'Hold the compound against 15 escalating AI Director waves, earn elimination credits, and requisition upgrades at the Quartermaster Armory.',
    playableHalfExtent: COMPOUND_HALF_EXTENT,
    radarHalfExtent: RADAR_HALF_EXTENT,
    navCellSize: 1.6,
    spawnPos: { x: 0, y: 0, z: 56, yaw: 0 },
    holdoutSpawnPos: { x: 0, y: 0, z: 48, yaw: 0 },
    lightingProfile: 'dusk_industrial',
  },
  karachi_old_city: {
    id: 'karachi_old_city',
    shortCode: 'KARACHI // SADDAR',
    name: 'KARACHI — The Old City',
    subtitle: 'Saddar · Empress Market & Talpur Rd Core',
    operationName: 'OPERATION OLD CITY',
    locationLabel: 'Saddar, Karachi · 24.8625°N 67.0295°E',
    description:
      'Push north up Mir Karam Ali Talpur Road past Quetta Chai Hotel and Talpur Chowk, breach Empress Market Courtyard & Service Gallery, override the upper arcade relay, and hold Empress North Forecourt for evac.',
    holdoutDescription:
      'Defend Empress Market Courtyard against 15 waves converging along Shahrah-e-Liaquat, Depot Lines, Mansfield Street, and Talpur Road.',
    playableHalfExtent: KARACHI_HALF_EXTENT,
    radarHalfExtent: KARACHI_RADAR_HALF_EXTENT,
    navCellSize: 1.2,
    spawnPos: { x: 62.5, y: 0, z: 100.6, yaw: 0.52 },
    holdoutSpawnPos: {
      x: empressLocalToWorld(0, 3.5).x,
      y: 0.08,
      z: empressLocalToWorld(0, 3.5).z,
      yaw: EMPRESS_WORLD_TRANSFORM.yawRad,
    },
    lightingProfile: 'karachi_late_afternoon',
  },
  movement_lab: {
    id: 'movement_lab',
    shortCode: 'DEV // MOVEMENT LAB',
    name: 'IRONBOUND — Movement Lab',
    subtitle: 'Phase 2A QA Proving Ground · 12 Test Stations',
    operationName: 'MOVEMENT VALIDATION LAB',
    locationLabel: 'QA Test Facility · 60 Hz Physics',
    description:
      'Developer-only locomotion test arena featuring 12 calibrated stations: sprint runway, staircases, ramps, narrow doorway, corners, curbs, thin anti-tunnel walls, material pads, and drop tower.',
    holdoutDescription: 'Developer Movement Validation Arena.',
    playableHalfExtent: 92,
    radarHalfExtent: 96,
    navCellSize: 1.5,
    spawnPos: { x: 0, y: 0, z: 0, yaw: 0 },
    holdoutSpawnPos: { x: 0, y: 0, z: 0, yaw: 0 },
    lightingProfile: 'dusk_industrial',
  },
};

export function computeTerrainHeight(x: number, z: number): number {
  const edge = Math.max(Math.abs(x), Math.abs(z));
  if (edge <= 76) return -0.04;
  const t = Math.min(1, (edge - 76) / 72);
  const smooth = t * t * (3 - 2 * t);
  const ridge =
    Math.sin(x * 0.032 + 0.4) * Math.cos(z * 0.029 - 0.3) * 13.5 +
    Math.sin((x + z) * 0.019) * 10.5 +
    Math.cos(x * 0.072 - z * 0.056) * 3.0 +
    11.0;
  return -0.04 + smooth * Math.max(1.8, ridge);
}

export function computeMapTerrainHeight(mapId: MapId, x: number, z: number): number {
  if (mapId === 'karachi_old_city') {
    void x;
    void z;
    return -0.02;
  }
  if (mapId === 'movement_lab') {
    void x;
    void z;
    return 0;
  }
  return computeTerrainHeight(x, z);
}

/**
 * Returns authoritative player ground floor height (m) and surface material under (x, z)
 * when standing outside elevated collider geometry.
 */
export function computeMapGroundSupport(
  mapId: MapId,
  x: number,
  z: number,
): { heightY: number; material: SurfaceMaterial } {
  if (mapId === 'karachi_old_city' || mapId === 'movement_lab') {
    void x;
    void z;
    return { heightY: 0, material: 'concrete' };
  }
  if (
    Math.abs(x) <= CONCRETE_SUPPORT_HALF_EXTENT &&
    Math.abs(z) <= CONCRETE_SUPPORT_HALF_EXTENT
  ) {
    return { heightY: 0, material: 'concrete' };
  }
  return { heightY: Math.max(-0.04, computeTerrainHeight(x, z)), material: 'dirt' };
}

export function computeTerrainSurfaceAt(
  x: number,
  z: number,
): { heightY: number; nx: number; ny: number; nz: number; material: 'concrete' | 'dirt' } {
  const insidePad =
    Math.abs(x) <= CONCRETE_SUPPORT_HALF_EXTENT && Math.abs(z) <= CONCRETE_SUPPORT_HALF_EXTENT;
  if (insidePad) {
    return { heightY: 0.02, nx: 0, ny: 1, nz: 0, material: 'concrete' };
  }
  const h = computeTerrainHeight(x, z);
  const eps = 0.5;
  const hx = computeTerrainHeight(x + eps, z) - computeTerrainHeight(x - eps, z);
  const hz = computeTerrainHeight(x, z + eps) - computeTerrainHeight(x, z - eps);
  const nx = -hx;
  const ny = 2 * eps;
  const nz = -hz;
  const len = Math.hypot(nx, ny, nz) || 1;
  return {
    heightY: Math.max(-0.04, h),
    nx: nx / len,
    ny: ny / len,
    nz: nz / len,
    material: 'dirt',
  };
}

export const ZONE_LABELS: Record<ArenaZoneId, string> = {
  logistics_yard: 'Logistics Yard',
  warehouse: 'Warehouse Interior',
  rooftops_gantries: 'Rooftops & Gantries',
  preedy_corridor: 'Preedy St Corridor',
  empress_courtyard: 'Empress Market Courtyard',
  arcade_gallery: 'Market Arcade Gallery',
  bazaar_lane: 'Saddar Bazaar & Talpur Rd',
  jahangir_edge: 'Jahangir Park Forecourt',
  movement_lab: 'Movement QA Lab',
};

/**
 * Classifies an entity world position into Sector 09's tactical zones (backward-compatible default).
 */
export function resolveArenaZone(
  x: number,
  y: number,
  z: number,
): { id: ArenaZoneId; label: string } {
  if (y >= 3.2) {
    return { id: 'rooftops_gantries', label: ZONE_LABELS.rooftops_gantries };
  }
  if (
    x >= WAREHOUSE_BOUNDS.minX - 0.5 &&
    x <= WAREHOUSE_BOUNDS.maxX + 0.5 &&
    z >= WAREHOUSE_BOUNDS.minZ - 0.5 &&
    z <= WAREHOUSE_BOUNDS.maxZ + 0.5
  ) {
    return { id: 'warehouse', label: ZONE_LABELS.warehouse };
  }
  if (z <= -32) {
    return { id: 'rooftops_gantries', label: ZONE_LABELS.rooftops_gantries };
  }
  return { id: 'logistics_yard', label: ZONE_LABELS.logistics_yard };
}

export function resolveMapZone(
  mapId: MapId,
  x: number,
  y: number,
  z: number,
): { id: ArenaZoneId; label: string } {
  if (mapId === 'movement_lab') {
    return { id: 'movement_lab', label: ZONE_LABELS.movement_lab };
  }
  if (mapId !== 'karachi_old_city') {
    return resolveArenaZone(x, y, z);
  }
  const dx = x - EMPRESS_WORLD_TRANSFORM.cx;
  const dz = z - EMPRESS_WORLD_TRANSFORM.cz;
  const cos = Math.cos(EMPRESS_WORLD_TRANSFORM.yawRad);
  const sin = Math.sin(EMPRESS_WORLD_TRANSFORM.yawRad);
  const lx = dx * cos - dz * sin;
  const lz = dx * sin + dz * cos;

  if (
    lx >= EMPRESS_MARKET_BOUNDS.courtyardMinX &&
    lx <= EMPRESS_MARKET_BOUNDS.courtyardMaxX &&
    lz >= EMPRESS_MARKET_BOUNDS.courtyardMinZ &&
    lz <= EMPRESS_MARKET_BOUNDS.courtyardMaxZ &&
    y < 3.4
  ) {
    return { id: 'empress_courtyard', label: ZONE_LABELS.empress_courtyard };
  }
  if (
    lx >= EMPRESS_MARKET_BOUNDS.minX - 0.5 &&
    lx <= EMPRESS_MARKET_BOUNDS.maxX + 0.5 &&
    lz >= EMPRESS_MARKET_BOUNDS.minZ - 0.5 &&
    lz <= EMPRESS_MARKET_BOUNDS.maxZ + 0.5
  ) {
    return { id: 'arcade_gallery', label: ZONE_LABELS.arcade_gallery };
  }
  if (z <= -54 && x <= 2) {
    return { id: 'jahangir_edge', label: ZONE_LABELS.jahangir_edge };
  }
  if (z <= -30) {
    return { id: 'preedy_corridor', label: ZONE_LABELS.preedy_corridor };
  }
  return { id: 'bazaar_lane', label: ZONE_LABELS.bazaar_lane };
}

/**
 * Maps world (x, z) coordinates inside [-extent, +extent] onto the SVG radar viewport.
 */
export function mapWorldToRadar(
  wx: number,
  wz: number,
  viewportSize = 112,
  padding = 6,
  halfExtent = RADAR_HALF_EXTENT,
): { rx: number; ry: number } {
  const safeExtent = Math.max(1, halfExtent);
  const half = viewportSize * 0.5;
  const span = half - padding;
  const nx = Math.max(-1, Math.min(1, wx / safeExtent));
  const nz = Math.max(-1, Math.min(1, wz / safeExtent));
  return {
    rx: half + nx * span,
    ry: half + nz * span,
  };
}

/**
 * Computes prop density normalized per 10 square meters.
 */
export function computePropDensityPer10Sqm(propCount: number, areaSqm = COMPOUND_AREA_SQM): number {
  if (areaSqm <= 0) return 0;
  return Number(((propCount / areaSqm) * 10).toFixed(2));
}

/**
 * Summarizes cover node distribution across Sector 09 zones for level validation.
 */
export function summarizeCoverByZone(
  nodes: readonly CoverNode[],
  mapId: MapId = 'sector_09',
): Partial<Record<ArenaZoneId, number>> & Record<'logistics_yard' | 'warehouse' | 'rooftops_gantries', number> {
  const counts = {
    logistics_yard: 0,
    warehouse: 0,
    rooftops_gantries: 0,
  } as Partial<Record<ArenaZoneId, number>> & Record<'logistics_yard' | 'warehouse' | 'rooftops_gantries', number>;

  if (mapId === 'karachi_old_city') {
    counts.preedy_corridor = 0;
    counts.empress_courtyard = 0;
    counts.arcade_gallery = 0;
    counts.bazaar_lane = 0;
    counts.jahangir_edge = 0;
  }

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    const z = resolveMapZone(mapId, n.x, n.y, n.z);
    counts[z.id] = (counts[z.id] ?? 0) + 1;
  }
  return counts;
}

