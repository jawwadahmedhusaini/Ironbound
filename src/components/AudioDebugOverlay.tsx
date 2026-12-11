import type { AudioBusId, AudioDiagnosticSnapshot } from '../game/types';

interface AudioDebugOverlayProps {
  snapshot: AudioDiagnosticSnapshot;
  onSoloBus: (busId: AudioBusId | null) => void;
  onToggleBusMute: (busId: AudioBusId, nextMuted: boolean) => void;
  onClearIsolation: () => void;
  onClose: () => void;
}

export function AudioDebugOverlay({
  snapshot,
  onSoloBus,
  onToggleBusMute,
  onClearIsolation,
  onClose,
}: AudioDebugOverlayProps) {
  const { manifestReport } = snapshot;

  return (
    <aside
      data-testid="audio-debug-overlay"
      aria-label="Developer Audio Diagnostics"
      className="fixed inset-4 sm:inset-auto sm:top-14 sm:right-4 sm:bottom-4 sm:w-[580px] z-[25] flex flex-col border border-[#38bdf8]/45 bg-[#090e15]/95 text-slate-100 shadow-2xl pointer-events-auto font-mono text-[11px]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-white/10 px-3.5 py-2.5 bg-[#0d141d] shrink-0">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-[#38bdf8]">
            DEV AUDIO DIAGNOSTICS [F4]
          </h2>
          <p className="text-[10px] text-slate-400">
            Ctx: {snapshot.ctxState.toUpperCase()} ({snapshot.sampleRate || '---'} Hz) · Map:{' '}
            {snapshot.activeMapId} · Master: {snapshot.muted ? 'MUTED' : 'LIVE'}
          </p>
        </div>
        <button
          type="button"
          data-testid="audio-debug-close"
          onClick={onClose}
          className="border border-white/20 bg-[#16202e] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider hover:bg-[#1f2d40] cursor-pointer"
        >
          Close [F4]
        </button>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3.5">
        {/* Suppression & Tinnitus Telemetry */}
        <section className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-2 bg-[#0d141d] border border-white/10">
          <div>
            <div className="text-[9px] text-slate-400 uppercase">Lowpass Filter</div>
            <div className="font-bold text-slate-100 tabular-nums">
              {snapshot.suppressionMuffleHz} Hz
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-400 uppercase">Suppression Tone</div>
            <div
              className={`font-bold ${
                snapshot.suppressionTinnitusEnabled ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {snapshot.suppressionTinnitusEnabled ? 'OPT-IN ON' : 'OFF'}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-400 uppercase">Flashbang Ring</div>
            <div
              className={`font-bold ${
                snapshot.flashbangRingEnabled ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {snapshot.flashbangRingEnabled ? 'OPT-IN ON' : 'OFF'}
            </div>
          </div>
          <div>
            <div className="text-[9px] text-slate-400 uppercase">3.9 kHz Osc</div>
            <div
              data-testid="audio-debug-osc-status"
              className={`font-bold tabular-nums ${
                snapshot.earRingOscActive ? 'text-amber-400' : 'text-emerald-400'
              }`}
            >
              {snapshot.earRingOscActive
                ? `ON (${snapshot.earRingGain.toFixed(4)})`
                : 'DESTROYED / OFF'}
            </div>
          </div>
        </section>

        {/* 8-Bus Isolation Controls */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#e08a2e]">
              8-Bus Routing &amp; Isolation
            </h3>
            <button
              type="button"
              data-testid="audio-debug-clear-iso"
              onClick={onClearIsolation}
              className="border border-white/15 bg-[#131c28] px-2 py-0.5 text-[10px] uppercase text-slate-300 hover:text-white cursor-pointer"
            >
              Clear Isolation
            </button>
          </div>
          <div className="border border-white/10 divide-y divide-white/8 bg-[#0b1119]">
            {snapshot.buses.map((bus) => (
              <div
                key={bus.id}
                data-testid={`audio-bus-row-${bus.id}`}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5"
              >
                <div className="min-w-0 flex items-center gap-2">
                  <span className="font-semibold text-slate-200 truncate">{bus.label}</span>
                  <span className="px-1.5 py-0.5 text-[9px] bg-white/8 text-slate-300 tabular-nums">
                    {bus.activeCount} active
                  </span>
                </div>
                <div className="flex items-center gap-2 shrink-0 tabular-nums">
                  <span className="text-[10px] text-slate-400">
                    U:{Math.round(bus.userGain * 100)}% · E:{Math.round(bus.effectiveGain * 100)}%
                  </span>
                  <button
                    type="button"
                    data-testid={`audio-solo-${bus.id}`}
                    aria-pressed={bus.solo}
                    onClick={() => onSoloBus(bus.id)}
                    className={`px-2 py-0.5 text-[9px] font-bold uppercase border cursor-pointer ${
                      bus.solo
                        ? 'border-amber-400 bg-amber-500 text-slate-950'
                        : 'border-white/15 bg-[#141d29] text-slate-300 hover:border-amber-400/60'
                    }`}
                  >
                    Solo
                  </button>
                  <button
                    type="button"
                    data-testid={`audio-mute-${bus.id}`}
                    aria-pressed={bus.muted}
                    onClick={() => onToggleBusMute(bus.id, !bus.muted)}
                    className={`px-2 py-0.5 text-[9px] font-bold uppercase border cursor-pointer ${
                      bus.muted
                        ? 'border-red-400 bg-red-500/85 text-white'
                        : 'border-white/15 bg-[#141d29] text-slate-300 hover:border-red-400/60'
                    }`}
                  >
                    Mute
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Active & Recent Triggered Audio Sources */}
        <section className="space-y-1.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#e08a2e]">
            Active ({snapshot.activeSources.length}) &amp; Recent Sources
          </h3>
          <div className="border border-white/10 bg-[#0b1119] max-h-44 overflow-y-auto divide-y divide-white/8">
            {snapshot.activeSources.length === 0 && snapshot.recentSources.length === 0 ? (
              <div className="px-2.5 py-2 text-slate-400">No audio events recorded yet.</div>
            ) : (
              <>
                {snapshot.activeSources.map((src) => (
                  <div
                    key={`act_${src.id}_${src.soundKey}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1 bg-emerald-500/10"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-emerald-300 font-bold">LIVE</span>
                        <span className="text-slate-100 font-semibold truncate">{src.soundKey}</span>
                        <span className="text-slate-400">[{src.bus}]</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{src.sourceSystem}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[9px]">
                      <span
                        className={`px-1.5 py-0.5 uppercase font-bold ${
                          src.playbackMode === 'recorded'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {src.playbackMode}
                      </span>
                      <span className="text-slate-300 tabular-nums">
                        {src.spatialDistM !== null ? `${src.spatialDistM}m` : '2D'}
                      </span>
                    </div>
                  </div>
                ))}
                {snapshot.recentSources.slice(0, 12).map((src) => (
                  <div
                    key={`rec_${src.id}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-200 truncate">{src.soundKey}</span>
                        <span className="text-slate-500">[{src.bus}]</span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">{src.sourceSystem}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[9px]">
                      <span
                        className={`px-1.5 py-0.5 uppercase font-bold ${
                          src.playbackMode === 'recorded'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {src.playbackMode}
                      </span>
                      <span className="text-slate-400 tabular-nums">
                        {src.spatialDistM !== null ? `${src.spatialDistM}m` : '2D'}
                      </span>
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>
        </section>

        {/* Asset Manifest Audit */}
        <section className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#e08a2e]">
              Audio Asset Audit
            </h3>
            <span data-testid="audio-manifest-summary" className="text-[10px] text-slate-300">
              Loaded {manifestReport.loaded}/{manifestReport.total} · Missing{' '}
              {manifestReport.missing} · Errors {manifestReport.decodeError} · Fallback{' '}
              {manifestReport.proceduralFallbacks}
            </span>
          </div>
          <div className="border border-white/10 bg-[#0b1119] max-h-52 overflow-y-auto divide-y divide-white/8">
            {manifestReport.entries.map((entry) => (
              <div key={entry.key} className="px-2.5 py-1.5 space-y-0.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-slate-200 truncate">{entry.key}</span>
                    <span className="text-[9px] text-slate-500">{entry.path}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-[9px]">
                    {entry.durationSec !== null && (
                      <span className="text-slate-400 tabular-nums">{entry.durationSec}s</span>
                    )}
                    <span
                      className={`px-1.5 py-0.5 uppercase font-bold ${
                        entry.status === 'loaded'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : entry.status === 'pending'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-red-500/25 text-red-300'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 text-[9px] text-slate-400">
                  <span className="truncate">{entry.source}</span>
                  <span className="text-sky-300 shrink-0">{entry.license}</span>
                </div>
                {entry.error && <div className="text-[9px] text-amber-300">{entry.error}</div>}
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  );
}
