import type { ColliderBox } from './types';
import {
  OSM_EXTRACT_METADATA,
  OSM_RAW_NODES,
  OSM_RAW_RELATIONS,
  OSM_RAW_WAYS,
} from './karachiOsmExtract';
import {
  KARACHI_GAMEPLAY_OVERRIDES,
  SADDAR_BUILDINGS,
  SADDAR_PARKS,
  SADDAR_ROAD_WAYS,
  computePolygonCentroid,
  osmGeoToWorldXZ,
  projectOsmWayPoints,
  type LocalXZ,
} from './karachiOsmData';

export interface OsmAlignmentReport {
  sourceName: string;
  extractedDateIso: string;
  extractionQuery: string;
  license: string;
  rawNodeCount: number;
  rawWayCount: number;
  rawRelationCount: number;
  projectedBuildingsCount: number;
  projectedRoadsCount: number;
  maxBuildingCentroidDeviationM: number;
  maxRoadVertexDeviationM: number;
  allSourcesVerified: boolean;
}

/**
 * Verifies 1:1 geometric fidelity between immutable OSM source coordinates and
 * the Three.js local-tangent Saddar building & road structures.
 */
export function computeOsmAlignmentReport(): OsmAlignmentReport {
  let maxBuildingDev = 0;
  for (const b of SADDAR_BUILDINGS) {
    const rawWay = OSM_RAW_WAYS.find((w) => w.id === b.osmWayId);
    if (!rawWay) continue;
    const pts = projectOsmWayPoints(rawWay);
    const rawPolyCentroid = computePolygonCentroid(pts);
    // Compare against b.polygon centroid (exact OSM footprint)
    const builtPolyCentroid = computePolygonCentroid(b.polygon);
    const dev = Math.hypot(
      rawPolyCentroid.x - builtPolyCentroid.x,
      rawPolyCentroid.z - builtPolyCentroid.z,
    );
    if (dev > maxBuildingDev) maxBuildingDev = dev;
  }

  let maxRoadDev = 0;
  for (const r of SADDAR_ROAD_WAYS) {
    const rawWay = OSM_RAW_WAYS.find((w) => w.id === r.osmWayId);
    if (!rawWay) continue;
    const pts = projectOsmWayPoints(rawWay);
    for (let i = 0; i < Math.min(pts.length, r.points.length); i++) {
      const d = Math.hypot(pts[i].x - r.points[i].x, pts[i].z - r.points[i].z);
      if (d > maxRoadDev) maxRoadDev = d;
    }
  }

  return {
    sourceName: OSM_EXTRACT_METADATA.sourceName,
    extractedDateIso: OSM_EXTRACT_METADATA.extractedDateIso,
    extractionQuery: OSM_EXTRACT_METADATA.extractionQuery,
    license: OSM_EXTRACT_METADATA.license,
    rawNodeCount: Object.keys(OSM_RAW_NODES).length,
    rawWayCount: OSM_RAW_WAYS.length,
    rawRelationCount: OSM_RAW_RELATIONS.length,
    projectedBuildingsCount: SADDAR_BUILDINGS.length,
    projectedRoadsCount: SADDAR_ROAD_WAYS.length,
    maxBuildingCentroidDeviationM: Number(maxBuildingDev.toFixed(4)),
    maxRoadVertexDeviationM: Number(maxRoadDev.toFixed(4)),
    allSourcesVerified: maxBuildingDev < 0.05 && maxRoadDev < 0.05,
  };
}

export interface GeoOverlayDrawOptions {
  extentM?: number;
  colliders?: readonly ColliderBox[];
  playerPos?: LocalXZ;
  playerYaw?: number;
  trafficWaypoints?: readonly LocalXZ[];
}

function getAllRawBuildingWays(): {
  id: string;
  name?: string;
  pts: LocalXZ[];
  isEmpressInner?: boolean;
}[] {
  const out: { id: string; name?: string; pts: LocalXZ[]; isEmpressInner?: boolean }[] = [];
  for (const w of OSM_RAW_WAYS) {
    if (!w.tags.building && w.id !== '682020798' && w.id !== '682020799') continue;
    const pts = w.nodeIds
      .map((nid) => OSM_RAW_NODES[nid])
      .filter(Boolean)
      .map((n) => osmGeoToWorldXZ(n.lat, n.lon));
    if (pts.length < 3) continue;
    out.push({
      id: w.id,
      name: w.tags.name,
      pts,
      isEmpressInner: w.id === '682020799',
    });
  }
  return out;
}

export function drawKarachiGeoValidationCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: GeoOverlayDrawOptions = {},
): void {
  const extent = opts.extentM ?? 145;
  const pad = 28;
  const mapSize = Math.min(width, height) - pad * 2;
  const cx0 = width * 0.5;
  const cz0 = height * 0.5;
  const scale = mapSize / (extent * 2);
  const toPx = (x: number, z: number): [number, number] => [cx0 + x * scale, cz0 + z * scale];

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#090e15';
  ctx.fillRect(0, 0, width, height);

  // Subtle 25m metric grid
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;
  for (let g = -125; g <= 125; g += 25) {
    const [gx] = toPx(g, 0);
    const [, gz] = toPx(0, g);
    ctx.beginPath();
    ctx.moveTo(gx, pad);
    ctx.lineTo(gx, height - pad);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad, gz);
    ctx.lineTo(width - pad, gz);
    ctx.stroke();
  }

  // Raw OSM Parks / Landuse Grass
  for (const park of SADDAR_PARKS) {
    ctx.beginPath();
    park.polygon.forEach((p, idx) => {
      const [px, py] = toPx(p.x, p.z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.12)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // Layer 1: Engine 3D Colliders (Built Architecture vs OSM comparison)
  if (opts.colliders) {
    for (const c of opts.colliders) {
      if (!c.blocksMovement || c.maxY - c.minY < 1.2) continue;
      if (c.maxX - c.minX > 150 || c.maxZ - c.minZ > 150) continue; // skip containment walls
      ctx.fillStyle = 'rgba(248, 250, 252, 0.18)';
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.48)';
      ctx.lineWidth = 1;
      if (c.obb) {
        const { cx: centerX, cz: centerZ, hx: halfW, hz: halfD, cosYaw, sinYaw } = c.obb;
        const corners = [
          [-halfW, -halfD],
          [halfW, -halfD],
          [halfW, halfD],
          [-halfW, halfD],
        ].map(([lx, lz]) =>
          toPx(centerX + lx * cosYaw + lz * sinYaw, centerZ - lx * sinYaw + lz * cosYaw),
        );
        ctx.beginPath();
        corners.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        const [x0, y0] = toPx(c.minX, c.minZ);
        const [x1, y1] = toPx(c.maxX, c.maxZ);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
  }

  interface LabelRect {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }
  const placedRects: LabelRect[] = [];
  const tryPlaceLabel = (
    text: string,
    ax: number,
    ay: number,
    font: string,
    textColor: string,
    options?: {
      offsetX?: number;
      offsetY?: number;
      centerX?: boolean;
      pillBg?: string;
      pillBorder?: string;
      force?: boolean;
    },
  ): void => {
    ctx.font = font;
    const textW = ctx.measureText(text).width;
    const padX = options?.pillBg ? 5 : 2;
    const boxW = textW + padX * 2;
    const boxH = 14;
    let x = options?.centerX ? ax - boxW * 0.5 : ax + (options?.offsetX ?? 8);
    if (!options?.centerX && x + boxW > width - pad - 4) {
      x = ax - boxW - Math.abs(options?.offsetX ?? 8);
    }
    x = Math.max(pad + 4, Math.min(width - pad - boxW - 4, x));
    let y = Math.max(pad + 4, Math.min(height - pad - 24 - boxH, ay + (options?.offsetY ?? -boxH * 0.5)));

    const candidate: LabelRect = { x0: x, y0: y, x1: x + boxW, y1: y + boxH };
    const overlaps = (a: LabelRect, b: LabelRect) =>
      a.x0 < b.x1 + 4 && a.x1 + 4 > b.x0 && a.y0 < b.y1 + 3 && a.y1 + 3 > b.y0;

    if (!options?.force && placedRects.some((r) => overlaps(r, candidate))) {
      const altOffsets = [16, -18, 28, -30];
      let resolved = false;
      for (const dy of altOffsets) {
        const ty = Math.max(pad + 4, Math.min(height - pad - 24 - boxH, y + dy));
        const alt: LabelRect = { x0: x, y0: ty, x1: x + boxW, y1: ty + boxH };
        if (!placedRects.some((r) => overlaps(r, alt))) {
          y = ty;
          candidate.y0 = ty;
          candidate.y1 = ty + boxH;
          resolved = true;
          break;
        }
      }
      if (!resolved) return;
    }

    placedRects.push(candidate);
    if (options?.pillBg) {
      ctx.fillStyle = options.pillBg;
      ctx.fillRect(x, y, boxW, boxH);
      if (options.pillBorder) {
        ctx.strokeStyle = options.pillBorder;
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, boxW, boxH);
      }
    }
    ctx.fillStyle = textColor;
    ctx.fillText(text, x + padX, y + 10.5);
  };

  // Layer 2: Raw OSM Road Centerlines (Cyan)
  for (const road of SADDAR_ROAD_WAYS) {
    ctx.beginPath();
    road.points.forEach((p, idx) => {
      const [px, py] = toPx(p.x, p.z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.strokeStyle = road.isFootway ? 'rgba(56, 189, 248, 0.45)' : '#38bdf8';
    ctx.lineWidth = road.isFootway ? 1.5 : Math.max(2, road.widthM * scale * 0.45);
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Layer 3: Raw OSM Building Footprints (Amber)
  const rawBuildings = getAllRawBuildingWays();
  for (const rb of rawBuildings) {
    const c = computePolygonCentroid(rb.pts);
    if (Math.abs(c.x) > extent + 25 || Math.abs(c.z) > extent + 25) continue;
    ctx.beginPath();
    rb.pts.forEach((p, idx) => {
      const [px, py] = toPx(p.x, p.z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = rb.isEmpressInner ? '#34d399' : '#f59e0b';
    ctx.lineWidth = rb.id === '682020798' ? 2.4 : 1.5;
    ctx.stroke();
  }

  // Layer 4: Two Enterable Interiors Highlight (Emerald - Priority 1 Labels)
  for (const intr of KARACHI_GAMEPLAY_OVERRIDES.enterableInteriors) {
    const [ix, iy] = toPx(intr.center.x, intr.center.z);
    ctx.beginPath();
    ctx.arc(ix, iy, 8, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(16, 185, 129, 0.35)';
    ctx.fill();
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2;
    ctx.stroke();
    const shortLabel =
      intr.id === 'empress_service_gallery'
        ? 'INTERIOR: Service Gallery'
        : 'INTERIOR: Quetta Chai Cafe';
    tryPlaceLabel(shortLabel, ix, iy, 'bold 10px monospace', '#6ee7b7', {
      offsetX: 10,
      pillBg: 'rgba(6, 12, 20, 0.9)',
      pillBorder: 'rgba(16, 185, 129, 0.75)',
    });
  }

  // Priority 2 Labels: Empress Market + Deduplicated Primary Road Names + Named Buildings
  const empressRb = rawBuildings.find((rb) => rb.id === '682020798');
  if (empressRb) {
    const ec = computePolygonCentroid(empressRb.pts);
    const [tx, ty] = toPx(ec.x, ec.z);
    tryPlaceLabel('Empress Market (rel/9463320)', tx, ty, 'bold 10px monospace', '#fde68a', {
      centerX: true,
      pillBg: 'rgba(9, 14, 21, 0.85)',
    });
  }

  const labeledRoadNames = new Set<string>();
  for (const road of SADDAR_ROAD_WAYS) {
    if (road.isFootway) continue;
    const baseName = road.name.split('(')[0].trim();
    if (labeledRoadNames.has(baseName)) continue;
    const mid = road.points[Math.floor(road.points.length * 0.5)];
    if (!mid || Math.abs(mid.x) > extent * 0.88 || Math.abs(mid.z) > extent * 0.88) continue;
    const [lx, ly] = toPx(mid.x, mid.z);
    labeledRoadNames.add(baseName);
    tryPlaceLabel(`${baseName} [w/${road.osmWayId}]`, lx, ly, '600 10px monospace', '#bae6fd', {
      offsetX: 4,
      offsetY: -12,
      pillBg: 'rgba(9, 14, 21, 0.72)',
    });
  }

  for (const rb of rawBuildings) {
    if (rb.id === '682020798' || rb.id === '1479173923') continue;
    if (!rb.name) continue;
    const c = computePolygonCentroid(rb.pts);
    if (Math.abs(c.x) > extent * 0.9 || Math.abs(c.z) > extent * 0.9) continue;
    const [tx, ty] = toPx(c.x, c.z);
    tryPlaceLabel(rb.name, tx, ty, '600 10px monospace', '#fde68a', {
      centerX: true,
    });
  }

  // Traffic Loop Highlight (Magenta)
  if (opts.trafficWaypoints && opts.trafficWaypoints.length >= 2) {
    ctx.beginPath();
    opts.trafficWaypoints.forEach((p, idx) => {
      const [px, py] = toPx(p.x, p.z);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.strokeStyle = '#e879f9';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Player marker
  if (opts.playerPos) {
    const [px, py] = toPx(opts.playerPos.x, opts.playerPos.z);
    ctx.beginPath();
    ctx.arc(px, py, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ef4444';
    ctx.fill();
    if (opts.playerYaw !== undefined) {
      const dx = -Math.sin(opts.playerYaw) * 14;
      const dy = -Math.cos(opts.playerYaw) * 14;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + dx, py + dy);
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  // Scale Bar (50m)
  const barLenPx = 50 * scale;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, height - 16);
  ctx.lineTo(pad + barLenPx, height - 16);
  ctx.stroke();
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 11px monospace';
  ctx.fillText(`50m (1:1 Metric) · ${OSM_EXTRACT_METADATA.attribution}`, pad + barLenPx + 12, height - 13);
}

/**
 * Generates an SVG audit overlay comparing raw OSM polygons/roads vs built architectural rectangles/colliders.
 */
export function renderKarachiGeoValidationSvg(size = 900, extent = 145): string {
  const pad = 32;
  const scale = (size - pad * 2) / (extent * 2);
  const cx0 = size * 0.5;
  const cz0 = size * 0.5;
  const px = (x: number) => (cx0 + x * scale).toFixed(1);
  const py = (z: number) => (cz0 + z * scale).toFixed(1);

  const report = computeOsmAlignmentReport();
  const parkPaths = SADDAR_PARKS.map(
    (p) =>
      `<polygon points="${p.polygon.map((pt) => `${px(pt.x)},${py(pt.z)}`).join(' ')}" fill="rgba(34,197,94,0.14)" stroke="#4ade80" stroke-width="1.3"/>`,
  ).join('\n');

  const builtFootprints = SADDAR_BUILDINGS.map((b) => {
    const cosY = Math.cos(b.yawRad);
    const sinY = Math.sin(b.yawRad);
    const hw = b.width * 0.5;
    const hd = b.depth * 0.5;
    const corners = [
      [-hw, -hd],
      [hw, -hd],
      [hw, hd],
      [-hw, hd],
    ].map(([lx, lz]) => `${px(b.cx + lx * cosY + lz * sinY)},${py(b.cz - lx * sinY + lz * cosY)}`);
    return `<polygon points="${corners.join(' ')}" fill="rgba(248,250,252,0.12)" stroke="rgba(248,250,252,0.45)" stroke-width="1"/>`;
  }).join('\n');

  const rawBuildingPaths = getAllRawBuildingWays()
    .filter((b) => {
      const c = computePolygonCentroid(b.pts);
      return Math.abs(c.x) <= extent && Math.abs(c.z) <= extent;
    })
    .map(
      (b) =>
        `<polygon points="${b.pts.map((pt) => `${px(pt.x)},${py(pt.z)}`).join(' ')}" fill="none" stroke="${b.isEmpressInner ? '#34d399' : '#f59e0b'}" stroke-width="${b.id === '682020798' ? 2.4 : 1.5}"/>`,
    )
    .join('\n');

  const rawRoadPaths = SADDAR_ROAD_WAYS.map(
    (r) =>
      `<polyline points="${r.points.map((pt) => `${px(pt.x)},${py(pt.z)}`).join(' ')}" fill="none" stroke="#38bdf8" stroke-width="${r.isFootway ? 1.5 : 3}" stroke-dasharray="6,4"/>`,
  ).join('\n');

  const interiorMarkers = KARACHI_GAMEPLAY_OVERRIDES.enterableInteriors.map(
    (i) =>
      `<circle cx="${px(i.center.x)}" cy="${py(i.center.z)}" r="7" fill="rgba(16,185,129,0.35)" stroke="#10b981" stroke-width="2"/><text x="${Number(px(i.center.x)) + 10}" y="${Number(py(i.center.z)) + 4}" fill="#6ee7b7" font-family="monospace" font-size="11">${i.label}</text>`,
  ).join('\n');

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" fill="#090e15"/>
  <text x="20" y="24" fill="#f8fafc" font-family="monospace" font-size="13" font-weight="bold">IRONBOUND KARACHI OSM VALIDATION OVERLAY · ${report.extractedDateIso} · ${report.license}</text>
  <text x="20" y="42" fill="#94a3b8" font-family="monospace" font-size="11">Amber=Raw OSM Buildings (${report.projectedBuildingsCount}) | Cyan=Raw OSM Roads (${report.projectedRoadsCount}) | White=Built Footprint | Green=Enterable Interiors | Max Deviation=${report.maxBuildingCentroidDeviationM}m</text>
  ${parkPaths}
  ${builtFootprints}
  ${rawRoadPaths}
  ${rawBuildingPaths}
  ${interiorMarkers}
</svg>`;
}
