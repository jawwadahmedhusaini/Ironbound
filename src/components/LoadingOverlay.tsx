import React, { useEffect, useState } from 'react';
import type { AssetLoadProgress } from '../game/types';

interface LoadingOverlayProps {
  loadProgress: AssetLoadProgress;
}

const TACTICAL_TIPS: readonly string[] = [
  'Sprint + Crouch triggers a tactical slide into low cover while preserving weapon readiness.',
  'Lean around hard cover before peeking; exposed headshots deal full bypass damage against armor.',
  'M18 Smoke grenades sever enemy line-of-sight and mask bunker door breaches.',
  'Wooden supply crates and glass panels can be penetrated by 5.56mm rifle and .308 sniper rounds.',
  'Approach waist-high barriers at sprint or walk pace and tap Jump to vault or mantle over cover.',
];

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({ loadProgress }) => {
  const [tipIndex, setTipIndex] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setTipIndex((i) => (i + 1) % TACTICAL_TIPS.length);
    }, 3200);
    return () => window.clearInterval(id);
  }, []);

  const pct = Math.min(100, Math.max(0, Math.round(loadProgress.progress * 100)));
  const totalBlocks = 20;
  const filledBlocks = Math.round((pct / 100) * totalBlocks);

  return (
    <div
      data-testid="loading-overlay"
      className="fixed inset-0 z-40 flex items-center justify-center p-4 bg-[#0c1016]/94 tactical-scanlines"
    >
      <div className="w-full max-w-lg chamfer-panel border border-white/15 bg-[#131922]/96 p-5 sm:p-7 shadow-2xl">
        <div className="h-2 w-full hazard-stripe border border-[#e08a2e]/30 mb-4" />

        <div className="flex items-center justify-between gap-3 mb-2">
          <div>
            <div className="text-[10px] font-mono-num tracking-[0.22em] text-[#e08a2e] uppercase">
              Uplink Initialization // Tactical Theater
            </div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-wider text-[#eef2f6] uppercase">
              IRONBOUND
            </h1>
          </div>
          <div className="text-right font-mono-num">
            <div className="text-2xl font-bold text-[#e08a2e] leading-none">{pct}%</div>
            <div className="text-[10px] text-slate-400 mt-1">
              {loadProgress.loaded}/{loadProgress.total} ASSETS
            </div>
          </div>
        </div>

        {/* Segmented Military-Industrial Progress Track */}
        <div
          className="grid grid-cols-20 gap-1 p-1.5 bg-[#0c1016] border border-white/12 mb-3"
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Asset loading progress"
        >
          {Array.from({ length: totalBlocks }, (_, idx) => (
            <div
              key={idx}
              className={`h-2.5 transition-colors duration-100 ${
                idx < filledBlocks ? 'bg-[#e08a2e]' : 'bg-slate-800/80'
              }`}
            />
          ))}
        </div>

        <div className="flex items-center justify-between text-[11px] font-mono-num text-[#38bdf8] mb-5">
          <span className="truncate pr-2">{loadProgress.stageLabel}</span>
          <span className="shrink-0 text-slate-400">WEBGL PIPELINE</span>
        </div>

        <div className="chamfer-sm border border-white/10 bg-[#0c1016]/90 p-3">
          <div className="text-[10px] font-mono-num font-bold tracking-widest text-[#e08a2e] uppercase mb-1">
            Field Advisory
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">{TACTICAL_TIPS[tipIndex]}</p>
        </div>
      </div>
    </div>
  );
};
