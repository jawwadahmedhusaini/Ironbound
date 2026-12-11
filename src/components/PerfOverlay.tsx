import type { PerfStatsSnapshot } from '../game/types';

interface PerfOverlayProps {
  perf: PerfStatsSnapshot;
}

export function PerfOverlay({ perf }: PerfOverlayProps) {
  const fpsColor =
    perf.fps >= 55 ? 'text-emerald-400' : perf.fps >= 35 ? 'text-[#e08a2e]' : 'text-red-400';

  return (
    <aside
      data-testid="perf-overlay"
      data-draw-calls={perf.drawCalls}
      data-bvh={String(perf.bvhAccelerated)}
      className="fixed top-16 right-4 z-[60] pointer-events-none select-none w-64 border border-[#e08a2e]/40 bg-[#0c1016]/90 px-3 py-2.5 text-[11px] font-mono text-[#eef2f6] shadow-lg"
    >
      <div className="flex items-center justify-between border-b border-white/10 pb-1.5 mb-1.5">
        <span className="tracking-wider uppercase text-[10px] text-[#e08a2e] font-semibold">
          SYS TELEMETRY [F3]
        </span>
        <span className={`font-bold tabular-nums ${fpsColor}`}>
          {perf.fps} FPS
        </span>
      </div>

      <div className="grid grid-cols-2 gap-y-1 gap-x-2 tabular-nums">
        <span className="text-slate-400">FRAME / CPU</span>
        <span className="text-right">
          {perf.frameMs.toFixed(1)} / {(perf.cpuFrameMs ?? 0).toFixed(1)} ms
        </span>

        <span className="text-slate-400">DPR SCALE</span>
        <span className="text-right">
          {Math.round(perf.dprScale * 100)}% ({perf.effectiveDpr.toFixed(2)}x)
        </span>

        <span className="text-slate-400">DRAW CALLS</span>
        <span
          className={`text-right font-semibold ${
            perf.drawCalls < 250 ? 'text-emerald-400' : 'text-red-400'
          }`}
        >
          {perf.drawCalls}
        </span>

        <span className="text-slate-400">TRIANGLES</span>
        <span className="text-right">{perf.triangles.toLocaleString()}</span>

        <span className="text-slate-400">GEO / TEX</span>
        <span className="text-right">
          {perf.geometries} / {perf.textures}
        </span>

        <span className="text-slate-400">BVH RAYCAST</span>
        <span className="text-right">
          <span className={perf.bvhAccelerated ? 'text-emerald-400' : 'text-red-400'}>
            {perf.bvhAccelerated ? 'ACTIVE' : 'OFF'}
          </span>{' '}
          ({perf.bvhTriangles.toLocaleString()})
        </span>

        <span className="text-slate-400">STATIC BATCHES</span>
        <span className="text-right">
          {perf.staticMergedBatches} / {perf.originalStaticMeshes}
        </span>

        {perf.totalChunks !== undefined && perf.totalChunks > 0 && (
          <>
            <span className="text-slate-400">ACTIVE CHUNKS</span>
            <span className="text-right text-emerald-300">
              {perf.activeChunks ?? perf.totalChunks} / {perf.totalChunks}
            </span>
          </>
        )}

        <span className="text-slate-400">ASSET TIER</span>
        <span className="text-right uppercase text-sky-300">{perf.assetTier}</span>

        <span className="text-slate-400">POST-FX</span>
        <span
          className={`text-right uppercase font-semibold ${
            (perf.adaptiveTier ?? 0) === 0
              ? 'text-emerald-400'
              : perf.adaptiveTier === 1
                ? 'text-[#e08a2e]'
                : 'text-sky-300'
          }`}
        >
          {(perf.adaptiveTier ?? 0) === 0
            ? 'FULL'
            : perf.adaptiveTier === 1
              ? 'AO 50%'
              : 'AO OFF'}
        </span>
      </div>
    </aside>
  );
}
