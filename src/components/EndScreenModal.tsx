import React, { useEffect, useRef } from 'react';
import type { HoldoutLeaderboardEntry, RunSummary } from '../game/types';
import { computeOperatorRank } from '../game/physics';

interface EndScreenModalProps {
  summary: RunSummary;
  isNewBest: boolean;
  holdoutLeaderboard?: HoldoutLeaderboardEntry[];
  onReplay: () => void;
  onTitle: () => void;
}

export const EndScreenModal: React.FC<EndScreenModalProps> = ({
  summary,
  isNewBest,
  holdoutLeaderboard = [],
  onReplay,
  onTitle,
}) => {
  const replayBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    replayBtnRef.current?.focus();
  }, []);

  const mins = Math.floor(summary.elapsedSec / 60);
  const secs = summary.elapsedSec % 60;
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const rank = computeOperatorRank(summary);
  const isHoldout = summary.mode === 'holdout';
  const isKarachi = summary.mapId === 'karachi_old_city';
  const theaterTitle = isKarachi ? 'Karachi' : 'Sector 09';

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4 tactical-scanlines tactical-fade-in"
      style={{ backgroundColor: 'rgba(8, 11, 16, 0.84)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="end-heading"
        className="w-full max-w-md max-h-[92dvh] overflow-y-auto chamfer-panel border border-white/15 p-5 sm:p-7 shadow-2xl tactical-panel-enter"
        style={{ backgroundColor: '#131922' }}
      >
        <div className="h-1.5 w-full hazard-stripe border border-[#e08a2e]/25 mb-4" />

        <div className="flex items-start justify-between gap-4 mb-2">
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <span
                className={`text-xs font-mono-num font-bold tracking-widest uppercase ${
                  summary.victory ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {isHoldout
                  ? summary.victory
                    ? 'Holdout Completed'
                    : 'Holdout Overrun'
                  : summary.victory
                    ? 'Extraction Successful'
                    : 'Operator Incapacitated'}
              </span>
              {summary.difficulty && (
                <span
                  className={`px-1.5 py-0.5 text-[9px] font-mono-num font-bold uppercase border ${
                    summary.difficulty === 'veteran'
                      ? 'border-red-400/50 bg-red-500/15 text-red-300'
                      : 'border-[#38bdf8]/40 bg-[#38bdf8]/15 text-[#38bdf8]'
                  }`}
                >
                  {summary.difficulty}
                </span>
              )}
              {isHoldout && summary.dailySeed && (
                <span className="px-1.5 py-0.5 text-[9px] font-mono-num font-bold uppercase border border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#38bdf8]">
                  Daily · {summary.dailySeed}
                </span>
              )}
              {isNewBest && (
                <span className="px-1.5 py-0.5 text-[9px] font-mono-num font-bold uppercase border border-[#e08a2e]/60 bg-[#e08a2e]/20 text-[#e08a2e]">
                  New Best
                </span>
              )}
            </div>
            <h2 id="end-heading" className="font-display text-3xl font-bold text-[#eef2f6]">
              {isHoldout
                ? summary.victory
                  ? `${theaterTitle} Held`
                  : 'Defense Terminated'
                : summary.victory
                  ? `${theaterTitle} Secured`
                  : 'Mission Failed'}
            </h2>
          </div>
          <div
            className={`w-12 h-12 chamfer-sm border flex flex-col items-center justify-center shrink-0 ${
              rank === 'S'
                ? 'border-[#e08a2e]/75 bg-[#e08a2e]/15 text-[#e08a2e]'
                : rank === 'A'
                  ? 'border-emerald-400/60 bg-emerald-500/15 text-emerald-300'
                  : rank === 'F'
                    ? 'border-red-500/60 bg-red-500/15 text-red-400'
                    : 'border-[#38bdf8]/50 bg-[#38bdf8]/15 text-[#38bdf8]'
            }`}
          >
            <span className="text-[8px] font-mono-num uppercase tracking-wider opacity-80">RANK</span>
            <span className="font-display text-xl font-bold leading-none">{rank}</span>
          </div>
        </div>
        <p className="text-xs text-slate-400 mb-5">
          {isHoldout
            ? summary.victory
              ? 'All 15 AI Director waves repelled and Sector Commander forces neutralized.'
              : `Held until Wave ${summary.waveReached ?? summary.stageReached} of ${summary.maxWaves ?? 15}. Regroup and redeploy.`
            : summary.victory
              ? isKarachi
                ? 'Empress Market relay overridden, Sector Commander neutralized, and Preedy Street extraction completed.'
                : 'All hostile squads neutralized and comms relay overridden prior to extraction.'
              : `Reached Stage ${summary.stageReached} of ${summary.totalObjectives}. Regroup and redeploy.`}
        </p>

        <div className="grid grid-cols-2 gap-2.5 mb-5">
          <div className="p-3 bg-[#0c1016] border border-white/10">
            <div className="text-[11px] text-slate-400">{isHoldout ? 'Wave Reached' : 'Clear Time'}</div>
            <div className="font-mono-num text-lg font-bold text-[#eef2f6]">
              {isHoldout ? `${summary.waveReached ?? summary.stageReached}/${summary.maxWaves ?? 15}` : timeStr}
            </div>
          </div>
          <div className="p-3 bg-[#0c1016] border border-white/10">
            <div className="text-[11px] text-slate-400">Eliminations</div>
            <div className="font-mono-num text-lg font-bold text-[#e08a2e]">
              {summary.kills} <span className="text-xs text-slate-400">({summary.headshots} HS)</span>
            </div>
          </div>
          <div className="p-3 bg-[#0c1016] border border-white/10">
            <div className="text-[11px] text-slate-400">{isHoldout ? 'Holdout Score' : 'Accuracy'}</div>
            <div className="font-mono-num text-lg font-bold text-[#eef2f6]">
              {isHoldout ? (summary.score ?? 0) : `${summary.accuracyPct}%`}
            </div>
          </div>
          <div className="p-3 bg-[#0c1016] border border-white/10">
            <div className="text-[11px] text-slate-400">{isHoldout ? 'Credits Earned' : 'Objectives'}</div>
            <div className="font-mono-num text-lg font-bold text-[#38bdf8]">
              {isHoldout
                ? `${summary.creditsEarned ?? 0} CR`
                : `${summary.objectivesCompleted}/${summary.totalObjectives}`}
            </div>
          </div>
          <div className="col-span-2 p-2.5 bg-[#0c1016] border border-white/10 flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              {isHoldout ? `Time ${timeStr} · Accuracy ${summary.accuracyPct}%` : 'Damage Sustained'}
            </span>
            <span className="font-mono-num text-sm font-bold text-slate-200">{summary.damageTaken} HP</span>
          </div>
        </div>

        {isHoldout && holdoutLeaderboard.length > 0 && (
          <div className="mb-5 p-3 bg-[#0c1016] border border-white/10">
            <div className="text-[10px] font-mono-num font-bold uppercase tracking-wider text-[#e08a2e] mb-2">
              Top Holdout Standings
            </div>
            <div className="flex flex-col gap-1">
              {holdoutLeaderboard.slice(0, 3).map((entry, idx) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between text-[11px] font-mono-num text-slate-300"
                >
                  <span>
                    #{idx + 1} · Wave {entry.waveReached} ({entry.isDailySeed ? 'Daily' : entry.difficulty})
                  </span>
                  <span className="text-[#38bdf8] font-bold">{entry.score}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2.5">
          <button
            ref={replayBtnRef}
            type="button"
            data-start="true"
            onClick={onReplay}
            className="chamfer-cta w-full py-3 px-4 bg-[#e08a2e] hover:bg-[#ef983b] text-[#0c1016] font-display font-bold text-sm tracking-wider uppercase cursor-pointer"
          >
            {summary.victory ? 'Play Again' : 'Try Again'}
          </button>
          <button
            type="button"
            onClick={onTitle}
            className="chamfer-sm w-full py-2.5 px-4 border border-white/15 bg-[#1b2330] hover:bg-[#242e3f] text-slate-200 text-xs font-semibold cursor-pointer"
          >
            Return to Title
          </button>
        </div>
      </div>
    </div>
  );
};
