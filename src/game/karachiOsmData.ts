import type { MapId } from './types';
import {
  OSM_EXTRACT_METADATA,
  OSM_RAW_NODES,
  OSM_RAW_RELATIONS,
  OSM_RAW_WAYS,
  type OsmRawWay,
} from './karachiOsmExtract';

export interface GeoCoord {
  lat: number;
  lon: number;
}

export interface LocalXZ {
  x: number;
  z: number;
}

/**
 * Legacy-compatible Saddar anchor origin (preserved for equirectangular round-trip tests).
 */
export const SADDAR_OSM_ORIGIN: GeoCoord = {
  lat: 24.8621,
  lon: 67.0295,
};

/**
 * Primary Three.js local-tangent origin centered at Empress Market Quadrangle centroid
 * (OSM rel/9463320, way/682020798) inside our dated 240m x 240m Saddar extract.
 * True North = -Z, East = +X, 1 unit = 1 meter.
 */
export const WORLD_OSM_ANCHOR: GeoCoord = {
  lat: OSM_EXTRACT_METADATA.worldAnchorGeo.lat,
  lon: OSM_EXTRACT_METADATA.worldAnchorGeo.lon,
};

const METERS_PER_DEG_LAT = 110760;

export function latLonToLocalXZ(
  lat: number,
  lon: number,
  origin: GeoCoord = SADDAR_OSM_ORIGIN,
): LocalXZ {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const metersPerDegLon = 111320 * cosLat;
  const x = (lon - origin.lon) * metersPerDegLon;
  const z = -(lat - origin.lat) * METERS_PER_DEG_LAT;
  return {
    x: Number(x.toFixed(2)),
    z: Number(z.toFixed(2)),
  };
}

export function localXZToLatLon(
  x: number,
  z: number,
  origin: GeoCoord = SADDAR_OSM_ORIGIN,
): GeoCoord {
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const metersPerDegLon = 111320 * cosLat;
  return {
    lat: Number((origin.lat - z / METERS_PER_DEG_LAT).toFixed(6)),
    lon: Number((origin.lon + x / metersPerDegLon).toFixed(6)),
  };
}

export function osmGeoToWorldXZ(lat: number, lon: number): LocalXZ {
  return latLonToLocalXZ(lat, lon, WORLD_OSM_ANCHOR);
}

export function worldXZToOsmGeo(x: number, z: number): GeoCoord {
  return localXZToLatLon(x, z, WORLD_OSM_ANCHOR);
}

export function projectOsmWayPoints(way: OsmRawWay): LocalXZ[] {
  const pts: LocalXZ[] = [];
  for (let i = 0; i < way.nodeIds.length; i++) {
    const n = OSM_RAW_NODES[way.nodeIds[i]];
    if (!n) continue;
    pts.push(osmGeoToWorldXZ(n.lat, n.lon));
  }
  return pts;
}

export function computePolygonCentroid(pts: readonly LocalXZ[]): LocalXZ {
  if (pts.length === 0) return { x: 0, z: 0 };
  const limit =
    pts.length > 2 &&
    Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.05
      ? pts.length - 1
      : pts.length;
  let sx = 0;
  let sz = 0;
  for (let i = 0; i < limit; i++) {
    sx += pts[i].x;
    sz += pts[i].z;
  }
  return {
    x: Number((sx / Math.max(1, limit)).toFixed(2)),
    z: Number((sz / Math.max(1, limit)).toFixed(2)),
  };
}

/**
 * Fits an oriented bounding rectangle (center, width, depth, yawRad) directly to an arbitrary
 * OSM building polygon using its longest exterior edge as the primary structural axis.
 */
export function fitOrientedRectToPolygon(pts: readonly LocalXZ[]): {
  cx: number;
  cz: number;
  width: number;
  depth: number;
  yawRad: number;
} {
  if (pts.length < 3) {
    const c = computePolygonCentroid(pts);
    return { cx: c.x, cz: c.z, width: 6, depth: 6, yawRad: 0 };
  }
  const ring =
    Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].z - pts[pts.length - 1].z) < 0.05
      ? pts.slice(0, -1)
      : pts.slice();

  let bestLen = -1;
  let bestAngle = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len > bestLen) {
      bestLen = len;
      bestAngle = Math.atan2(-dz, dx);
    }
  }

  const cos = Math.cos(bestAngle);
  const sin = Math.sin(bestAngle);
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of ring) {
    const u = p.x * cos - p.z * sin;
    const v = p.x * sin + p.z * cos;
    if (u < minU) minU = u;
    if (u > maxU) maxU = u;
    if (v < minV) minV = v;
    if (v > maxV) maxV = v;
  }
  const cu = (minU + maxU) * 0.5;
  const cv = (minV + maxV) * 0.5;
  const cx = cu * cos + cv * sin;
  const cz = -cu * sin + cv * cos;

  return {
    cx: Number(cx.toFixed(2)),
    cz: Number(cz.toFixed(2)),
    width: Number(Math.max(3, maxU - minU).toFixed(2)),
    depth: Number(Math.max(3, maxV - minV).toFixed(2)),
    yawRad: Number(bestAngle.toFixed(4)),
  };
}

export interface SaddarLandmarkAnchor {
  id: string;
  name: string;
  osmId: string;
  geo: GeoCoord;
  local: LocalXZ;
  realBearingNote: string;
}

export const SADDAR_LANDMARK_ANCHORS: readonly SaddarLandmarkAnchor[] = [
  {
    id: 'empress_market',
    name: 'Empress Market (1889)',
    osmId: 'rel/9463320 (way/682020798)',
    geo: WORLD_OSM_ANCHOR,
    local: osmGeoToWorldXZ(WORLD_OSM_ANCHOR.lat, WORLD_OSM_ANCHOR.lon),
    realBearingNote: 'Indo-Gothic sandstone quadrangle & 42.6m clock tower at real OSM ~29° Saddar azimuth',
  },
  {
    id: 'talpur_shahrah_chowk',
    name: 'Mir Karam Ali Talpur Rd & Shahrah-e-Liaquat Chowk',
    osmId: 'node/569823390 (way/22744943 x way/484235178)',
    geo: worldXZToOsmGeo(45.11, 64.64),
    local: { x: 45.11, z: 64.64 },
    realBearingNote: 'Hero street approach junction facing Empress Market South Wing',
  },
  {
    id: 'jahangir_park_edge',
    name: 'Jehangir Park (Mackenzie Pavilion Ground)',
    osmId: 'way/313212947',
    geo: worldXZToOsmGeo(-85.0, 28.0),
    local: { x: -85.0, z: 28.0 },
    realBearingNote: '1893 shaded public ground directly west across Depot Lines',
  },
  {
    id: 'gadhially_building',
    name: 'Gadhially Building',
    osmId: 'way/724176557',
    geo: worldXZToOsmGeo(77.2, 73.9),
    local: { x: 77.2, z: 73.9 },
    realBearingNote: 'East corner commercial anchor on Talpur Rd & Shahrah-e-Liaquat',
  },
  {
    id: 'rainbow_centre',
    name: 'Rainbow Centre',
    osmId: 'way/354298947',
    geo: worldXZToOsmGeo(106.7, -94.3),
    local: { x: 106.7, z: -94.3 },
    realBearingNote: '10-storey Saddar electronics & commercial tower northeast of Empress Market',
  },
];

export type RoadClass = 'primary' | 'secondary' | 'lane';

export interface SaddarRoadWay {
  id: string;
  osmWayId: string;
  osmNodeIds: readonly string[];
  osmTags: Readonly<Record<string, string>>;
  name: string;
  roadClass: RoadClass;
  widthM: number;
  sidewalkWidthM: number;
  hasMedian?: boolean;
  hasCrosswalk?: boolean;
  isFootway?: boolean;
  points: readonly LocalXZ[];
}

export type KarachiPlasterTone =
  | 'cream'
  | 'ochre'
  | 'mint'
  | 'sandstone'
  | 'slate_grey'
  | 'terracotta';
export type ShopCategory =
  | 'kiryana'
  | 'pharmacy'
  | 'mobile'
  | 'bakery'
  | 'chai'
  | 'biryani'
  | 'hardware'
  | 'cloth';

export type KarachiHeroRole =
  | 'landmark_empress'
  | 'hero_chai_hotel'
  | 'hero_heritage_west'
  | 'hero_gadhially_east'
  | 'playable_shell'
  | 'horizon_shell';

export interface SaddarBuildingFootprint {
  id: string;
  osmWayId: string;
  osmRelationId?: string;
  osmNodeIds: readonly string[];
  osmTags: Readonly<Record<string, string>>;
  name: string;
  role: 'landmark' | 'playable_block' | 'horizon_massing';
  heroRole: KarachiHeroRole;
  polygon: readonly LocalXZ[];
  innerPolygons?: readonly (readonly LocalXZ[])[];
  cx: number;
  cz: number;
  width: number;
  depth: number;
  yawRad: number;
  levels: number;
  plasterTone: KarachiPlasterTone;
  hasGroundShops: boolean;
  hasBalconies: boolean;
  hasExternalStairs?: boolean;
  hasRooftopRoom?: boolean;
  shopCategories: readonly ShopCategory[];
  isLandmarkQuad?: boolean;
}

export const EMPRESS_WORLD_TRANSFORM = {
  cx: 4.06,
  cz: -2.4,
  yawRad: 0.4863,
} as const;

export function empressLocalToWorld(lx: number, lz: number): LocalXZ {
  const cos = Math.cos(EMPRESS_WORLD_TRANSFORM.yawRad);
  const sin = Math.sin(EMPRESS_WORLD_TRANSFORM.yawRad);
  return {
    x: Number((EMPRESS_WORLD_TRANSFORM.cx + lx * cos + lz * sin).toFixed(2)),
    z: Number((EMPRESS_WORLD_TRANSFORM.cz - lx * sin + lz * cos).toFixed(2)),
  };
}

/**
 * SEPARATE GAMEPLAY OVERRIDES LAYER
 * Keeps immutable OSM source coordinates/tags cleanly decoupled from gameplay engineering:
 * road widths, default storey estimates where OSM omits building:levels, interior allocations,
 * and architectural tone/shop assignments.
 */
export const KARACHI_GAMEPLAY_OVERRIDES = {
  heroSliceBoundsM: 120,
  playableContainmentHalfExtentM: 116,
  enterableInteriors: [
    {
      id: 'quetta_chai_hotel',
      osmWayId: 'way/1479173923',
      label: 'Quetta Al-Madina Chai Hotel Cafe',
      center: { x: 51.19, z: 100.34 },
      minDoorWidthM: 2.6,
    },
    {
      id: 'empress_service_gallery',
      osmWayId: 'way/682020798',
      label: 'Empress Market Ground-Floor Service Gallery',
      center: empressLocalToWorld(15.0, 22.0),
      minDoorWidthM: 2.6,
    },
  ],
  roadWidthByOsmWayId: {
    '22744943': { widthM: 6.8, sidewalkWidthM: 1.5, hasCrosswalk: true }, // Mir Karam Ali Talpur Rd (Napier Rd)
    '484235178': { widthM: 11.4, sidewalkWidthM: 2.2, hasCrosswalk: true }, // Shahrah-e-Liaquat Northbound
    '529602956': { widthM: 11.4, sidewalkWidthM: 2.2, hasMedian: true, hasCrosswalk: true }, // Shahrah-e-Liaquat Southbound
    '909201406': { widthM: 11.4, sidewalkWidthM: 2.2 }, // Shahrah-e-Liaquat West
    '755781927': { widthM: 10.2, sidewalkWidthM: 2.0, hasCrosswalk: true }, // Depot Lines
    '756845514': { widthM: 9.8, sidewalkWidthM: 2.0, hasCrosswalk: true }, // Empress North St (closes northern perimeter loop)
    '757520990': { widthM: 10.2, sidewalkWidthM: 2.0, hasCrosswalk: true }, // Dr. Daud Pota Rd
    '529602955': { widthM: 9.6, sidewalkWidthM: 1.9 }, // Dr. Daud Pota connector
    '58704859': { widthM: 10.8, sidewalkWidthM: 2.0 }, // Mansfield St north
    '484235174': { widthM: 10.5, sidewalkWidthM: 1.8 }, // Mansfield intersection link across Shahrah-e-Liaquat
    '724423720': { widthM: 10.6, sidewalkWidthM: 2.0 }, // Mansfield Rd south
    '176333916': { widthM: 12.0, sidewalkWidthM: 2.2 }, // New M.A. Jinnah Rd NE
    '484235175': { widthM: 12.0, sidewalkWidthM: 2.2 }, // New M.A. Jinnah Rd East
    '678832755': { widthM: 7.4, sidewalkWidthM: 1.5 }, // Jehangir Rd
    '737442851': { widthM: 6.4, sidewalkWidthM: 1.2 }, // Living street west
    '1056867760': { widthM: 3.6, sidewalkWidthM: 0.4, isFootway: true }, // Empress North Walk
    '1056867761': { widthM: 4.0, sidewalkWidthM: 0.4, isFootway: true }, // Empress SE Axial Walk
  } as Record<
    string,
    {
      widthM: number;
      sidewalkWidthM: number;
      hasMedian?: boolean;
      hasCrosswalk?: boolean;
      isFootway?: boolean;
    }
  >,
  buildingStyleByOsmWayId: {
    '682020798': {
      name: 'Empress Market (1889)',
      role: 'landmark' as const,
      heroRole: 'landmark_empress' as const,
      levels: 2,
      plasterTone: 'sandstone' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: false,
      shopCategories: ['cloth', 'kiryana', 'bakery'] as ShopCategory[],
    },
    '1479173923': {
      name: 'Quetta Al-Madina Chai Hotel Block',
      role: 'playable_block' as const,
      heroRole: 'hero_chai_hotel' as const,
      levels: 3,
      plasterTone: 'cream' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      hasRooftopRoom: true,
      shopCategories: ['chai', 'bakery'] as ShopCategory[],
    },
    '909201396': {
      name: 'Talpur Heritage Timber-Balcony Block',
      role: 'playable_block' as const,
      heroRole: 'hero_heritage_west' as const,
      levels: 4,
      plasterTone: 'ochre' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      hasExternalStairs: true,
      hasRooftopRoom: true,
      shopCategories: ['pharmacy', 'mobile', 'cloth'] as ShopCategory[],
    },
    '724176565': {
      name: 'JD Apartments (Talpur Corner)',
      role: 'playable_block' as const,
      heroRole: 'hero_heritage_west' as const,
      levels: 4,
      plasterTone: 'terracotta' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['hardware', 'kiryana'] as ShopCategory[],
    },
    '724176557': {
      name: 'Gadhially Building',
      role: 'playable_block' as const,
      heroRole: 'hero_gadhially_east' as const,
      levels: 4,
      plasterTone: 'sandstone' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      hasRooftopRoom: true,
      shopCategories: ['mobile', 'biryani', 'pharmacy'] as ShopCategory[],
    },
    '724176554': {
      name: 'Talpur East Commercial Row',
      role: 'playable_block' as const,
      heroRole: 'hero_gadhially_east' as const,
      levels: 3,
      plasterTone: 'mint' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['cloth', 'hardware'] as ShopCategory[],
    },
    '724176556': {
      name: 'Paris Market Mall',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 4,
      plasterTone: 'cream' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['cloth', 'mobile'] as ShopCategory[],
    },
    '724176571': {
      name: 'Talpur South Annex',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 3,
      plasterTone: 'slate_grey' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['kiryana', 'bakery'] as ShopCategory[],
    },
    '724176560': {
      name: 'Dildar Shopping Centre',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 4,
      plasterTone: 'ochre' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['mobile', 'cloth', 'chai'] as ShopCategory[],
    },
    '724176561': {
      name: 'Shahrah Bazaar Arcade West',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 2,
      plasterTone: 'cream' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: false,
      shopCategories: ['bakery', 'kiryana'] as ShopCategory[],
    },
    '724176562': {
      name: 'Shahrah Bazaar Arcade Mid',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 3,
      plasterTone: 'mint' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['pharmacy', 'mobile'] as ShopCategory[],
    },
    '724176563': {
      name: 'Shahrah Corner Shops',
      role: 'playable_block' as const,
      heroRole: 'playable_shell' as const,
      levels: 3,
      plasterTone: 'terracotta' as KarachiPlasterTone,
      hasGroundShops: true,
      hasBalconies: true,
      shopCategories: ['chai', 'biryani'] as ShopCategory[],
    },
    '354298947': {
      name: 'Rainbow Centre',
      role: 'horizon_massing' as const,
      heroRole: 'horizon_shell' as const,
      levels: 9,
      plasterTone: 'slate_grey' as KarachiPlasterTone,
      hasGroundShops: false,
      hasBalconies: true,
      shopCategories: ['mobile'] as ShopCategory[],
    },
  } as Record<
    string,
    {
      name?: string;
      role?: 'landmark' | 'playable_block' | 'horizon_massing';
      heroRole?: KarachiHeroRole;
      levels?: number;
      plasterTone?: KarachiPlasterTone;
      hasGroundShops?: boolean;
      hasBalconies?: boolean;
      hasExternalStairs?: boolean;
      hasRooftopRoom?: boolean;
      shopCategories?: ShopCategory[];
    }
  >,
} as const;

const PLASTER_CYCLE: KarachiPlasterTone[] = [
  'cream',
  'ochre',
  'mint',
  'sandstone',
  'slate_grey',
  'terracotta',
];
const SHOP_CYCLE: ShopCategory[] = [
  'kiryana',
  'pharmacy',
  'mobile',
  'bakery',
  'chai',
  'biryani',
  'hardware',
  'cloth',
];

function classifyHighway(hw: string): RoadClass {
  if (hw === 'primary' || hw === 'secondary') return 'primary';
  if (hw === 'tertiary') return 'secondary';
  return 'lane';
}

const INCLUDED_HIGHWAY_IDS = new Set([
  '22744943', // Mir Karam Ali Talpur Road (Napier Road)
  '484235178', // Shahrah-e-Liaquat N
  '529602956', // Shahrah-e-Liaquat S
  '909201406', // Shahrah-e-Liaquat W
  '755781927', // Depot Lines
  '756845514', // Empress North St (perimeter closure)
  '757520990', // Dr. Daud Pota Rd
  '529602955', // Dr. Daud Pota connector
  '58704859', // Mansfield St N
  '484235174', // Mansfield intersection link
  '724423720', // Mansfield Rd S
  '176333916', // New M.A. Jinnah Rd NE
  '484235175', // New M.A. Jinnah Rd E
  '678832755', // Jehangir Rd
  '737442851', // Living street
  '1056867760', // Empress NW footway
  '1056867761', // Empress SE footway
]);

export const SADDAR_ROAD_WAYS: readonly SaddarRoadWay[] = OSM_RAW_WAYS.filter(
  (w) => w.tags.highway && INCLUDED_HIGHWAY_IDS.has(w.id),
).map((w) => {
  const pts = projectOsmWayPoints(w);
  const ov = KARACHI_GAMEPLAY_OVERRIDES.roadWidthByOsmWayId[w.id];
  const hw = w.tags.highway ?? 'residential';
  return {
    id: `osm_way_${w.id}`,
    osmWayId: w.id,
    osmNodeIds: w.nodeIds,
    osmTags: w.tags,
    name: w.tags.name ?? `Saddar Street (${hw})`,
    roadClass: classifyHighway(hw),
    widthM: ov?.widthM ?? (hw === 'primary' ? 12 : hw === 'secondary' ? 11 : 7.5),
    sidewalkWidthM: ov?.sidewalkWidthM ?? (ov?.isFootway ? 0.3 : 2.1),
    hasMedian: ov?.hasMedian,
    hasCrosswalk: ov?.hasCrosswalk,
    isFootway: ov?.isFootway ?? hw === 'footway',
    points: pts,
  };
});

// Empress Market inner courtyard ring way/682020799 (member of rel/9463320)
const empressRel = OSM_RAW_RELATIONS.find((r) => r.id === '9463320');
const empressInnerWayId = empressRel?.members.find((m) => m.role === 'inner')?.ref ?? '682020799';
const empressInnerWay = OSM_RAW_WAYS.find((w) => w.id === empressInnerWayId);
export const EMPRESS_INNER_COURTYARD_POLY: readonly LocalXZ[] = empressInnerWay
  ? projectOsmWayPoints(empressInnerWay)
  : [];

export const SADDAR_BUILDINGS: readonly SaddarBuildingFootprint[] = OSM_RAW_WAYS.filter((w) => {
  if (!w.tags.building && w.id !== '682020798') return false;
  if (w.id === '682020799' || w.id === '757521034') return false; // inner rings are voids, not standalone blocks
  const pts = projectOsmWayPoints(w);
  if (pts.length < 4) return false;
  const c = computePolygonCentroid(pts);
  // Keep vertical-slice buildings within +-155m so horizon skyline surrounds the 240m slice cleanly
  return Math.abs(c.x) <= 155 && Math.abs(c.z) <= 155;
}).map((w, idx) => {
  const polygon = projectOsmWayPoints(w);
  const rect = fitOrientedRectToPolygon(polygon);
  const ov = KARACHI_GAMEPLAY_OVERRIDES.buildingStyleByOsmWayId[w.id];
  const parsedLevels = Number(w.tags['building:levels']);
  const levels =
    ov?.levels ??
    (Number.isFinite(parsedLevels) && parsedLevels > 0 ? parsedLevels : 2 + (idx % 3));
  const distFromCenter = Math.hypot(rect.cx, rect.cz);
  const inPlayable =
    Math.abs(rect.cx) <= 112 && Math.abs(rect.cz) <= 112 && distFromCenter <= 135;
  const role: 'landmark' | 'playable_block' | 'horizon_massing' =
    ov?.role ?? (inPlayable ? 'playable_block' : 'horizon_massing');
  const heroRole: KarachiHeroRole =
    ov?.heroRole ?? (role === 'horizon_massing' ? 'horizon_shell' : 'playable_shell');
  const tone: KarachiPlasterTone = ov?.plasterTone ?? PLASTER_CYCLE[idx % PLASTER_CYCLE.length];
  const cats: ShopCategory[] = ov?.shopCategories ?? [
    SHOP_CYCLE[idx % SHOP_CYCLE.length],
    SHOP_CYCLE[(idx + 3) % SHOP_CYCLE.length],
  ];

  return {
    id: w.id === '682020798' ? 'empress_market' : `osm_bld_${w.id}`,
    osmWayId: w.id,
    osmRelationId: w.id === '682020798' ? '9463320' : undefined,
    osmNodeIds: w.nodeIds,
    osmTags: w.tags,
    name: ov?.name ?? w.tags.name ?? `Saddar Block #${w.id}`,
    role,
    heroRole,
    polygon,
    innerPolygons: w.id === '682020798' ? [EMPRESS_INNER_COURTYARD_POLY] : undefined,
    cx: rect.cx,
    cz: rect.cz,
    width: rect.width,
    depth: rect.depth,
    yawRad: rect.yawRad,
    levels,
    plasterTone: tone,
    hasGroundShops: ov?.hasGroundShops ?? role === 'playable_block',
    hasBalconies: ov?.hasBalconies ?? levels >= 2,
    hasExternalStairs: ov?.hasExternalStairs,
    hasRooftopRoom: ov?.hasRooftopRoom,
    shopCategories: cats,
    isLandmarkQuad: w.id === '682020798',
  };
});

export interface SaddarParkSpec {
  id: string;
  osmWayId: string;
  name: string;
  polygon: readonly LocalXZ[];
  cx: number;
  cz: number;
  width: number;
  depth: number;
  yawRad: number;
}

export const SADDAR_PARKS: readonly SaddarParkSpec[] = OSM_RAW_WAYS.filter(
  (w) => w.id === '313212947' || w.id === '1056867759',
).map((w) => {
  const polygon = projectOsmWayPoints(w);
  const rect = fitOrientedRectToPolygon(polygon);
  return {
    id: w.id === '313212947' ? 'jahangir_park' : 'empress_garden',
    osmWayId: w.id,
    name: w.tags.name ?? (w.id === '1056867759' ? 'Empress Market Garden' : 'Saddar Park'),
    polygon,
    cx: rect.cx,
    cz: rect.cz,
    width: rect.width,
    depth: rect.depth,
    yawRad: rect.yawRad,
  };
});

export interface ShopSignDescriptor {
  id: string;
  category: ShopCategory;
  english: string;
  urdu: string;
  bgHex: string;
  accentHex: string;
  textHex: string;
}

export const KARACHI_SHOP_SIGNS: readonly ShopSignDescriptor[] = [
  {
    id: 'al_shifa_pharmacy',
    category: 'pharmacy',
    english: 'AL-SHIFA PHARMACY & MEDICOS',
    urdu: 'الشفا فارمیسی اینڈ میڈیکوز',
    bgHex: '#0b4f4a',
    accentHex: '#2dd4bf',
    textHex: '#f8fafc',
  },
  {
    id: 'saddar_mobile',
    category: 'mobile',
    english: 'SADDAR MOBILE & REPAIR',
    urdu: 'صدر موبائل اینڈ ریپیئرنگ',
    bgHex: '#13294b',
    accentHex: '#38bdf8',
    textHex: '#f8fafc',
  },
  {
    id: 'sindh_bakery',
    category: 'bakery',
    english: 'SINDH BAKERY · EST. 1962',
    urdu: 'سندھ بیکری اینڈ سویٹس',
    bgHex: '#7c2d12',
    accentHex: '#fbbf24',
    textHex: '#fef3c7',
  },
  {
    id: 'quetta_chai',
    category: 'chai',
    english: 'QUETTA AL-MADINA CHAI HOTEL',
    urdu: 'کوئٹہ المدینہ چائے ہوٹل',
    bgHex: '#1e3a2f',
    accentHex: '#f59e0b',
    textHex: '#fef9c3',
  },
  {
    id: 'karachi_biryani',
    category: 'biryani',
    english: 'KARACHI BIRYANI & NIHARI HOUSE',
    urdu: 'کراچی بریانی اینڈ نہاری ہاؤس',
    bgHex: '#881337',
    accentHex: '#fde047',
    textHex: '#fff1f2',
  },
  {
    id: 'madina_kiryana',
    category: 'kiryana',
    english: 'MADINA KIRYANA GENERAL STORE',
    urdu: 'مدینہ کریانہ اینڈ جنرل اسٹور',
    bgHex: '#3f3f46',
    accentHex: '#eab308',
    textHex: '#fafafa',
  },
  {
    id: 'star_hardware',
    category: 'hardware',
    english: 'STAR HARDWARE & PAINTS',
    urdu: 'اسٹار ہارڈویئر اینڈ پینٹس',
    bgHex: '#1e293b',
    accentHex: '#f97316',
    textHex: '#f1f5f9',
  },
  {
    id: 'royal_cloth',
    category: 'cloth',
    english: 'ROYAL CLOTH & TAILORS',
    urdu: 'رائل کلاتھ ہاؤس اینڈ ٹیلرز',
    bgHex: '#4c1d95',
    accentHex: '#f472b6',
    textHex: '#faf5ff',
  },
];

export interface AssetProvenanceRecord {
  id: string;
  assetName: string;
  mapScope: MapId | 'shared';
  source: string;
  license: string;
  attributionNote: string;
}

export const KARACHI_OSM_ATTRIBUTION =
  `Geographic road centerlines, building polygons & landmarks extracted ${OSM_EXTRACT_METADATA.extractedDateIso} from OpenStreetMap API v0.6 (${OSM_EXTRACT_METADATA.license}).`;

export const ASSET_LICENSE_REGISTER: readonly AssetProvenanceRecord[] = [
  {
    id: 'osm_saddar_karachi',
    assetName: 'Saddar / Empress Market & Talpur Rd Extract (635 nodes, 132 ways, 2 relations)',
    mapScope: 'karachi_old_city',
    source: `${OSM_EXTRACT_METADATA.sourceName} (${OSM_EXTRACT_METADATA.extractionQuery})`,
    license: 'ODbL 1.0',
    attributionNote:
      '© OpenStreetMap contributors — 1:1 equirectangular tangent projection centered at Empress Market (24.862503°N, 67.029482°E).',
  },
  {
    id: 'polyhaven_karachi_pbr',
    assetName: 'Karachi Road & Masonry PBR Maps + Warm Afternoon Urban HDR',
    mapScope: 'karachi_old_city',
    source: 'Poly Haven (CC0 1K authored albedo, normal_gl, roughness, AO & equirectangular HDR)',
    license: 'CC0 1.0',
    attributionNote: 'Bundled locally under /public/textures/karachi/ and /public/env/karachi_urban_1k.hdr.',
  },
  {
    id: 'empress_market_arch_kit',
    assetName: 'Empress Market Indo-Gothic Quadrangle, Hero Talpur Street & 2 Enterable Interiors',
    mapScope: 'karachi_old_city',
    source: 'In-engine Three.js BufferGeometry extruded from OSM polygons',
    license: 'Project Original (MIT)',
    attributionNote: 'True recessed apertures, open ground-floor Chai Hotel & Service Gallery interiors.',
  },
  {
    id: 'karachi_vehicles_streetlife',
    assetName: 'Karachi Street Transit (Moving CNG Rickshaw + Ravi Pickup) & Articulated Civilians',
    mapScope: 'karachi_old_city',
    source: 'In-engine procedural Three.js composite assemblies',
    license: 'Project Original (MIT)',
    attributionNote: 'Path-following traffic with obstacle braking & multi-state pedestrian/vendor street life.',
  },
  {
    id: 'polyhaven_props_shared',
    assetName: 'Shared Props & Operator Rigs (crates, barrels, radio, sky HDR)',
    mapScope: 'shared',
    source: 'Poly Haven / Three.js examples (Soldier.glb)',
    license: 'CC0 / MIT',
    attributionNote: 'Shared tactical hardware and PBR surface textures preserved from Sector 09.',
  },
];
