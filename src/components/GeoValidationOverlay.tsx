import { useEffect, useMemo, useRef } from 'react';
import type { ColliderBox } from '../game/types';
import {
  computeOsmAlignmentReport,
  drawKarachiGeoValidationCanvas,
} from '../game/karachiGeoOverlay';
import { KARACHI_OSM_ATTRIBUTION } from '../game/karachiOsmData';

interface GeoValidationOverlayProps {
  colliders: readonly ColliderBox[];
  playerPos?: { x: number; z: number };
  playerYaw?: number;
  trafficWaypoints?: readonly { x: number; z: number }[];
  onClose: () => void;
}

export function GeoValidationOverlay({
  colliders,
  playerPos,
  playerYaw,
  trafficWaypoints,
  onClose,
}: GeoValidationOverlayProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const report = useMemo(() => computeOsmAlignmentReport(), []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawKarachiGeoValidationCanvas(ctx, canvas.width, canvas.height, {
      extentM: 145,
      colliders,
      playerPos,
      playerYaw,
      trafficWaypoints,
    });
  }, [colliders, playerPos, playerYaw, trafficWaypoints]);

  return (
    <aside
      data-testid="geo-validation-overlay"
      className="fixed inset-4 z-50 flex flex-col border border-amber-500/45 bg-[#090e15] text-slate-100 shadow-2xl pointer-events-auto"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 bg-[#0d141d]">
        <div>
          <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-amber-400">
            OSM Geo-Validation Overlay · Saddar / Empress Market &amp; Talpur Rd [Shift+G]
          </h2>
          <p className="font-mono text-[11px] text-slate-300">{KARACHI_OSM_ATTRIBUTION}</p>
        </div>
        <div className="flex items-center gap-4 font-mono text-[11px]">
          <span className={report.allSourcesVerified ? 'text-emerald-400' : 'text-red-400'}>
            {report.allSourcesVerified ? '1:1 VERIFIED' : 'DRIFT DETECTED'} · Max Dev:{' '}
            {report.maxBuildingCentroidDeviationM}m / {report.maxRoadVertexDeviationM}m
          </span>
          <button
            type="button"
            onClick={onClose}
            className="border border-white/20 bg-[#16202e] px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider hover:bg-[#1f2d40]"
          >
            Close [Shift+G]
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-[1fr_280px] gap-0">
        <div className="relative flex items-center justify-center p-3 bg-[#070b11] min-h-0">
          <canvas
            ref={canvasRef}
            width={760}
            height={760}
            className="max-h-full max-w-full border border-white/10"
          />
        </div>
        <div className="border-t lg:border-t-0 lg:border-l border-white/10 p-3.5 font-mono text-[11px] space-y-3 overflow-y-auto bg-[#0b1119]">
          <div>
            <div className="text-amber-400 font-bold uppercase mb-1">Source Extract</div>
            <div className="text-slate-300">Source: {report.sourceName}</div>
            <div className="text-slate-300">Date: {report.extractedDateIso}</div>
            <div className="text-slate-300">License: {report.license}</div>
            <div className="text-slate-300">
              Entities: {report.rawNodeCount}N / {report.rawWayCount}W / {report.rawRelationCount}R
            </div>
            <div className="text-slate-300">
              Projected: {report.projectedBuildingsCount} bldgs, {report.projectedRoadsCount} roads
            </div>
          </div>

          <div>
            <div className="text-amber-400 font-bold uppercase mb-1">Legend</div>
            <ul className="space-y-1 text-slate-200">
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 border-2 border-amber-500" />
                Raw OSM Building Footprints
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-1 bg-sky-400" />
                Raw OSM Highway Centerlines
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 border border-white/60 bg-white/20" />
                Built 3D Collider Geometry
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full border-2 border-emerald-400 bg-emerald-400/30" />
                Enterable Interiors (Chai &amp; Gallery)
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-1 bg-fuchsia-400" />
                Moving Traffic Loop
              </li>
              <li className="flex items-center gap-2">
                <span className="inline-block w-3 h-3 rounded-full bg-red-500" />
                Operator Position &amp; Heading
              </li>
            </ul>
          </div>
        </div>
      </div>
    </aside>
  );
}
