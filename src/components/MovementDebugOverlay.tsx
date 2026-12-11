import React from 'react';
import type { MapId, MovementDebugSnapshot } from '../game/types';
import { MOVEMENT_LAB_STATIONS } from '../game/movementLab';

interface MovementDebugOverlayProps {
  snapshot: MovementDebugSnapshot;
  onTeleportStation?: (x: number, y: number, z: number, yaw: number) => void;
  onSwitchMap?: (mapId: MapId) => void;
  onClose: () => void;
}

export const MovementDebugOverlay: React.FC<MovementDebugOverlayProps> = ({
  snapshot,
  onTeleportStation,
  onSwitchMap,
  onClose,
}) => {
  return (
    <aside
      data-testid="movement-debug-overlay"
      className="fixed top-28 left-3 z-40 w-[330px] max-w-[92vw] max-h-[74vh] overflow-y-auto bg-[#0c1016]/94 border border-[#38bdf8]/45 text-[#eef2f6] p-3 text-[11px] font-mono-num shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-white/15 pb-1.5 mb-2">
        <div>
          <div className="text-[10px] tracking-widest uppercase text-[#38bdf8] font-bold">
            PHASE 2A · MOVEMENT DIAGNOSTICS [F6]
          </div>
          <div className="text-[10px] text-slate-400">
            Map: <span className="text-white font-semibold">{snapshot.mapId}</span> · State:{' '}
            <span className="text-[#e08a2e] font-bold uppercase">{snapshot.state}</span> (
            {snapshot.stance})
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="px-2 py-0.5 border border-white/20 hover:border-[#38bdf8] text-[10px] text-slate-300 hover:text-white cursor-pointer"
        >
          CLOSE
        </button>
      </div>

      {/* Kinematics Grid */}
      <div className="grid grid-cols-2 gap-x-3 gap-y-1 mb-2 text-[10px]">
        <div className="text-slate-400">
          POS (m):{' '}
          <span className="text-white">
            {snapshot.posX.toFixed(2)}, {snapshot.posY.toFixed(2)}, {snapshot.posZ.toFixed(2)}
          </span>
        </div>
        <div className="text-slate-400">
          GROUNDED:{' '}
          <span className={snapshot.grounded ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
            {snapshot.grounded ? 'YES' : 'AIR'}
          </span>{' '}
          ({snapshot.groundMaterial})
        </div>
        <div className="text-slate-400">
          VEL XYZ:{' '}
          <span className="text-white">
            {snapshot.velX.toFixed(2)}, {snapshot.velY.toFixed(2)}, {snapshot.velZ.toFixed(2)}
          </span>
        </div>
        <div className="text-slate-400">
          SLOPE:{' '}
          <span className="text-white">{snapshot.slopeAngleDeg.toFixed(1)}°</span> · ACCEL:{' '}
          <span className="text-white">{snapshot.accelMps2.toFixed(1)}</span>
        </div>
        <div className="text-slate-400">
          ACTUAL / TARGET:{' '}
          <span className="text-emerald-300 font-bold">
            {snapshot.actualHorizSpeed.toFixed(2)}
          </span>{' '}
          / <span className="text-amber-300">{snapshot.targetHorizSpeed.toFixed(2)}</span> m/s
        </div>
        <div className="text-slate-400">
          CONTACTS: <span className="text-white font-bold">{snapshot.contactCount}</span>{' '}
          {snapshot.steppedUpThisTick ? (
            <span className="text-emerald-400">[STEP+]</span>
          ) : snapshot.steppedDownThisTick ? (
            <span className="text-sky-400">[STEP-]</span>
          ) : null}
        </div>
      </div>

      {/* Timing & Fixed-Step Telemetry */}
      <div className="border-t border-white/10 pt-1.5 mb-2 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[10px]">
        <div className="text-slate-400">
          STEP DT: <span className="text-white">16.67 ms ({snapshot.fixedHz} Hz)</span>
        </div>
        <div className="text-slate-400">
          SUBSTEPS: <span className="text-white">{snapshot.substeps}</span> · ALPHA:{' '}
          <span className="text-white">{snapshot.interpolationAlpha.toFixed(2)}</span>
        </div>
        <div className="text-slate-400">
          PHYS CPU: <span className="text-white">{snapshot.physicsStepMs.toFixed(3)} ms</span>
        </div>
        <div className="text-slate-400">
          BACKLOG: <span className="text-white">{snapshot.accumulatorBacklogMs.toFixed(2)} ms</span>
        </div>
        <div className="text-slate-400">
          ACTIVE RENDER: <span className="text-emerald-300">{snapshot.activeRenderMs.toFixed(2)} ms</span>
        </div>
        <div className="text-slate-400">
          ROLLING AVG: <span className="text-white">{snapshot.rollingFrameMs.toFixed(1)} ms</span>
        </div>
        <div className="col-span-2 text-slate-400">
          RAW GAP:{' '}
          <span className={!snapshot.pageVisible || snapshot.rawFrameGapMs >= 250 ? 'text-amber-400' : 'text-slate-200'}>
            {snapshot.rawFrameGapMs.toFixed(1)} ms
            {!snapshot.pageVisible ? ' [HIDDEN]' : snapshot.rawFrameGapMs >= 250 ? ' [STALL/WAIT]' : ''}
          </span>
        </div>
      </div>

      {/* Active Contacts List */}
      {snapshot.contactCount > 0 && (
        <div className="border-t border-white/10 pt-1.5 mb-2">
          <div className="text-[9px] uppercase tracking-wider text-slate-400 mb-1">
            Active Contacts ({snapshot.contactCount})
          </div>
          <div className="space-y-0.5 max-h-24 overflow-y-auto text-[9px]">
            {snapshot.contacts.slice(0, snapshot.contactCount).map((c, idx) => (
              <div key={`${c.colliderId}_${idx}`} className="flex justify-between gap-2 text-slate-300">
                <span>
                  [{c.kind}] {c.material}
                </span>
                <span>
                  N=({c.normalX.toFixed(2)},{c.normalY.toFixed(2)},{c.normalZ.toFixed(2)})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Map Switch & Station Teleport (Developer QA Only) */}
      {(onSwitchMap || onTeleportStation) && (
        <div className="border-t border-white/10 pt-2">
          {onSwitchMap && (
            <div className="flex gap-1.5 mb-2">
              <button
                type="button"
                onClick={() => onSwitchMap('movement_lab')}
                className={`flex-1 py-1 px-1.5 text-[10px] border cursor-pointer ${
                  snapshot.mapId === 'movement_lab'
                    ? 'border-[#e08a2e] bg-[#e08a2e]/20 text-[#e08a2e]'
                    : 'border-white/15 text-slate-300 hover:border-white/40'
                }`}
              >
                Movement Lab
              </button>
              <button
                type="button"
                onClick={() => onSwitchMap('sector_09')}
                className={`flex-1 py-1 px-1.5 text-[10px] border cursor-pointer ${
                  snapshot.mapId === 'sector_09'
                    ? 'border-[#e08a2e] bg-[#e08a2e]/20 text-[#e08a2e]'
                    : 'border-white/15 text-slate-300 hover:border-white/40'
                }`}
              >
                Sector 09
              </button>
              <button
                type="button"
                onClick={() => onSwitchMap('karachi_old_city')}
                className={`flex-1 py-1 px-1.5 text-[10px] border cursor-pointer ${
                  snapshot.mapId === 'karachi_old_city'
                    ? 'border-[#e08a2e] bg-[#e08a2e]/20 text-[#e08a2e]'
                    : 'border-white/15 text-slate-300 hover:border-white/40'
                }`}
              >
                Karachi
              </button>
            </div>
          )}

          {snapshot.mapId === 'movement_lab' && onTeleportStation && (
            <div>
              <div className="text-[9px] uppercase tracking-wider text-slate-400 mb-1">
                Lab Station Warp
              </div>
              <div className="grid grid-cols-2 gap-1">
                {MOVEMENT_LAB_STATIONS.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onTeleportStation(st.x, st.y, st.z, st.yaw)}
                    className="text-left px-1.5 py-0.5 text-[9px] border border-white/15 hover:border-[#38bdf8] text-slate-300 hover:text-white truncate cursor-pointer"
                  >
                    {st.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </aside>
  );
};
