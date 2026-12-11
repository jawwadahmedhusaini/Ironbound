import React, { useRef, useState } from 'react';

import type { GrenadeType, WeaponId } from '../game/types';

interface MobileControlsProps {
  isAds: boolean;
  isHoldingBreath: boolean;
  activeWeaponId: WeaponId;
  isCrouching: boolean;
  isProne: boolean;
  isSprinting: boolean;
  isReloading: boolean;
  leanAmount: number;
  canVault: boolean;
  fragCount: number;
  smokeCount: number;
  flashCount: number;
  activeGrenadeType: GrenadeType;
  interactionPrompt: string | null;
  onMove: (nx: number, ny: number, sprint: boolean) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onFireChange: (held: boolean) => void;
  onToggleAds: () => void;
  onToggleHoldBreath: () => void;
  onToggleCrouch: () => void;
  onToggleProne: () => void;
  onJump: () => void;
  onReload: () => void;
  onInteract: () => void;
  onSetLean: (dir: -1 | 0 | 1) => void;
  onThrowGrenade: () => void;
  onCycleGrenade: () => void;
  onMeleeStrike: () => void;
}

const STICK_RADIUS = 48;

export const MobileControls: React.FC<MobileControlsProps> = ({
  isAds,
  isHoldingBreath,
  activeWeaponId,
  isCrouching,
  isProne,
  isSprinting,
  isReloading,
  leanAmount,
  canVault,
  fragCount,
  smokeCount,
  flashCount,
  activeGrenadeType,
  interactionPrompt,
  onMove,
  onLookDelta,
  onFireChange,
  onToggleAds,
  onToggleHoldBreath,
  onToggleCrouch,
  onToggleProne,
  onJump,
  onReload,
  onInteract,
  onSetLean,
  onThrowGrenade,
  onCycleGrenade,
  onMeleeStrike,
}) => {
  const [knobPos, setKnobPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [stickActive, setStickActive] = useState(false);
  const [fireActive, setFireActive] = useState(false);

  const stickTouchId = useRef<number | null>(null);
  const stickCenter = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lookTouchId = useRef<number | null>(null);
  const lookLast = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const fireTouchId = useRef<number | null>(null);
  const fireLast = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const lastTouchActionMs = useRef<number>(0);

  const handleTapTouch = (fn: () => void) => (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    lastTouchActionMs.current = performance.now();
    fn();
  };

  const handleTapClick = (fn: () => void) => () => {
    if (performance.now() - lastTouchActionMs.current < 500) return;
    fn();
  };

  // Left Virtual Thumbstick Handlers
  const updateStickFromPoint = (clientX: number, clientY: number) => {
    const dx = clientX - stickCenter.current.x;
    const dy = clientY - stickCenter.current.y;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(STICK_RADIUS, dist);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.5 ? Math.cos(angle) * clampedDist : 0;
    const ky = dist > 0.5 ? Math.sin(angle) * clampedDist : 0;
    setKnobPos({ x: kx, y: ky });

    const nx = kx / STICK_RADIUS;
    const ny = -ky / STICK_RADIUS; // screen up -> +1 forward
    const sprint = !isProne && !isCrouching && !isAds && ny > 0.78 && dist >= STICK_RADIUS * 0.84;
    onMove(nx, ny, sprint);
  };

  const handleStickStart = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (stickTouchId.current !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    const rect = e.currentTarget.getBoundingClientRect();
    stickCenter.current = {
      x: rect.left + rect.width * 0.5,
      y: rect.top + rect.height * 0.5,
    };
    stickTouchId.current = touch.identifier;
    setStickActive(true);
    updateStickFromPoint(touch.clientX, touch.clientY);
  };

  const handleStickMove = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (stickTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === stickTouchId.current) {
        updateStickFromPoint(t.clientX, t.clientY);
        break;
      }
    }
  };

  const handleStickEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (stickTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === stickTouchId.current) {
        stickTouchId.current = null;
        setStickActive(false);
        setKnobPos({ x: 0, y: 0 });
        onMove(0, 0, false);
        break;
      }
    }
  };

  // Full Right-Area Camera Look Drag Handlers
  const handleLookStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (lookTouchId.current !== null) return;
    const touch = e.changedTouches[0];
    if (!touch) return;
    lookTouchId.current = touch.identifier;
    lookLast.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleLookMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (lookTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === lookTouchId.current) {
        const dx = t.clientX - lookLast.current.x;
        const dy = t.clientY - lookLast.current.y;
        lookLast.current = { x: t.clientX, y: t.clientY };
        onLookDelta(dx, dy);
        break;
      }
    }
  };

  const handleLookEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (lookTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === lookTouchId.current) {
        lookTouchId.current = null;
        break;
      }
    }
  };

  // PUBG-Mobile style floating Fire button: fires AND lets thumb drag aim while holding fire
  const handleFireStart = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    const touch = e.changedTouches[0];
    if (!touch) return;
    fireTouchId.current = touch.identifier;
    fireLast.current = { x: touch.clientX, y: touch.clientY };
    setFireActive(true);
    onFireChange(true);
  };

  const handleFireMove = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (fireTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      const t = e.changedTouches[i];
      if (t.identifier === fireTouchId.current) {
        const dx = t.clientX - fireLast.current.x;
        const dy = t.clientY - fireLast.current.y;
        fireLast.current = { x: t.clientX, y: t.clientY };
        onLookDelta(dx, dy);
        break;
      }
    }
  };

  const handleFireEnd = (e: React.TouchEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (fireTouchId.current === null) return;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === fireTouchId.current) {
        fireTouchId.current = null;
        setFireActive(false);
        onFireChange(false);
        break;
      }
    }
  };

  return (
    <div className="fixed inset-0 z-15 pointer-events-none select-none touch-none">
      {/* Right-side transparent touch-look surface */}
      <div
        data-testid="touch-look-zone"
        className="fixed top-14 bottom-16 right-0 left-[38%] pointer-events-auto touch-none"
        onTouchStart={handleLookStart}
        onTouchMove={handleLookMove}
        onTouchEnd={handleLookEnd}
        onTouchCancel={handleLookEnd}
      />

      {/* Contextual Interact Action Button when near Bunker Door / Comms Relay */}
      {interactionPrompt && (
        <button
          type="button"
          onTouchStart={handleTapTouch(onInteract)}
          onClick={handleTapClick(onInteract)}
          aria-label={interactionPrompt}
          className="chamfer-sm fixed bottom-44 left-1/2 -translate-x-1/2 px-4 py-2.5 border border-[#e08a2e] bg-[#e08a2e]/95 text-[#0c1016] font-display font-bold text-xs tracking-wide uppercase shadow-lg pointer-events-auto active:scale-95"
        >
          {interactionPrompt.replace(/^\[[^\]]+\]\s*/, '')}
        </button>
      )}

      {/* Left Virtual Movement Joystick */}
      <div
        data-testid="touch-move-joystick"
        aria-label="Movement joystick"
        onTouchStart={handleStickStart}
        onTouchMove={handleStickMove}
        onTouchEnd={handleStickEnd}
        onTouchCancel={handleStickEnd}
        className="fixed left-4 bottom-16 w-24 h-24 sm:w-28 sm:h-28 rounded-full flex items-center justify-center pointer-events-auto touch-none"
        style={{
          backgroundColor: stickActive ? 'rgba(15, 21, 30, 0.56)' : 'rgba(15, 21, 30, 0.36)',
          border: stickActive
            ? '1.5px solid rgba(245, 158, 11, 0.68)'
            : '1.5px solid rgba(255, 255, 255, 0.22)',
        }}
      >
        {/* Auto-Sprint Lock Cue */}
        <div
          className={`absolute -top-5 text-[9px] font-mono-num font-bold tracking-wider px-1.5 py-0.5 ${
            isSprinting && !isProne && !isCrouching && !isAds
              ? 'bg-[#e08a2e] text-[#0c1016]'
              : 'text-slate-300/75 bg-black/45'
          }`}
        >
          SPRINT
        </div>

        {/* Thumb Knob */}
        <div
          className="w-10 h-10 sm:w-11 sm:h-11 rounded-full transition-transform duration-75"
          style={{
            transform: `translate(${knobPos.x}px, ${knobPos.y}px)`,
            backgroundColor: stickActive ? 'rgba(224, 138, 46, 0.85)' : 'rgba(226, 232, 240, 0.45)',
            border: '2px solid rgba(255, 255, 255, 0.72)',
          }}
        />
      </div>

      {/* Left Lean L / R Tactical Peek Buttons (above joystick on narrow portrait, beside on landscape) */}
      <div className="fixed left-4 bottom-[11.75rem] sm:left-[7.75rem] sm:bottom-[5.25rem] flex items-center gap-1.5 pointer-events-auto">
        <button
          type="button"
          data-testid="touch-lean-left-btn"
          aria-label="Lean left"
          onTouchStart={handleTapTouch(() => onSetLean(-1))}
          onClick={handleTapClick(() => onSetLean(-1))}
          className={`chamfer-sm w-11 h-10 sm:h-11 border text-[10px] font-mono-num font-bold touch-none ${
            leanAmount < -0.25
              ? 'bg-[#e08a2e] text-[#0c1016] border-white'
              : 'bg-[#0c1016]/80 text-[#eef2f6] border-white/25'
          }`}
        >
          L ↰
        </button>
        <button
          type="button"
          data-testid="touch-lean-right-btn"
          aria-label="Lean right"
          onTouchStart={handleTapTouch(() => onSetLean(1))}
          onClick={handleTapClick(() => onSetLean(1))}
          className={`chamfer-sm w-11 h-10 sm:h-11 border text-[10px] font-mono-num font-bold touch-none ${
            leanAmount > 0.25
              ? 'bg-[#e08a2e] text-[#0c1016] border-white'
              : 'bg-[#0c1016]/80 text-[#eef2f6] border-white/25'
          }`}
        >
          ↱ R
        </button>
      </div>

      {/* Right-Thumb Tactical Action Cluster */}
      <div className="fixed right-3 sm:right-4 bottom-16 w-44 h-48 pointer-events-none">
        {/* Grenade Throw + Swap Buttons above Reload */}
        <div className="absolute right-0 bottom-[8.2rem] flex items-center gap-1 pointer-events-auto">
          <button
            type="button"
            data-testid="touch-grenade-swap-btn"
            aria-label="Switch grenade type"
            onTouchStart={handleTapTouch(onCycleGrenade)}
            onClick={handleTapClick(onCycleGrenade)}
            className={`chamfer-sm px-2.5 h-9 border text-[10px] font-mono-num font-bold touch-none ${
              activeGrenadeType === 'smoke'
                ? 'bg-[#38bdf8]/90 text-[#0c1016] border-white'
                : activeGrenadeType === 'flash'
                  ? 'bg-white text-[#0c1016] border-[#e08a2e]'
                  : 'bg-[#0c1016]/80 text-[#e08a2e] border-white/25'
            }`}
          >
            {activeGrenadeType === 'frag'
              ? `FRG ${fragCount}`
              : activeGrenadeType === 'smoke'
                ? `SMK ${smokeCount}`
                : `FLS ${flashCount}`}
          </button>
          <button
            type="button"
            data-testid="touch-grenade-throw-btn"
            aria-label="Throw grenade"
            onTouchStart={handleTapTouch(onThrowGrenade)}
            onClick={handleTapClick(onThrowGrenade)}
            className="chamfer-sm w-11 h-9 border border-[#e08a2e]/65 bg-[#0c1016]/85 text-[#e08a2e] text-[10px] font-mono-num font-bold touch-none active:scale-95"
          >
            THR
          </button>
        </div>

        {/* Primary Fire + Aim-Drag Trigger */}
        <button
          type="button"
          data-testid="touch-fire-btn"
          aria-label="Fire weapon"
          onTouchStart={handleFireStart}
          onTouchMove={handleFireMove}
          onTouchEnd={handleFireEnd}
          onTouchCancel={handleFireEnd}
          className="absolute right-0 bottom-1 w-16 h-16 rounded-full flex items-center justify-center pointer-events-auto touch-none shadow-lg active:scale-95"
          style={{
            backgroundColor: fireActive ? 'rgba(239, 68, 68, 0.88)' : 'rgba(217, 130, 43, 0.84)',
            border: '2px solid rgba(255, 255, 255, 0.7)',
          }}
        >
          <svg viewBox="0 0 24 24" className="w-7 h-7 text-[#0c1015]" fill="none" stroke="currentColor" strokeWidth="2.4">
            <circle cx="12" cy="12" r="7" />
            <line x1="12" y1="2" x2="12" y2="7" />
            <line x1="12" y1="17" x2="12" y2="22" />
            <line x1="2" y1="12" x2="7" y2="12" />
            <line x1="17" y1="12" x2="22" y2="12" />
          </svg>
        </button>

        {/* ADS / Scope Toggle */}
        <button
          type="button"
          data-testid="touch-ads-btn"
          aria-label="Toggle aim down sights"
          onTouchStart={handleTapTouch(onToggleAds)}
          onClick={handleTapClick(onToggleAds)}
          className={`absolute right-[4.6rem] bottom-1 w-12 h-12 rounded-full flex flex-col items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
            isAds
              ? 'bg-amber-400 text-[#0c1015] border-white'
              : 'bg-[#0f1620]/75 text-slate-100 border-white/25'
          }`}
        >
          ADS
        </button>

        {/* Contextual Sniper Scope Breath Hold */}
        {isAds && activeWeaponId === 'sniper' && (
          <button
            type="button"
            data-testid="touch-breath-btn"
            aria-label="Hold scope breath"
            onTouchStart={handleTapTouch(onToggleHoldBreath)}
            onClick={handleTapClick(onToggleHoldBreath)}
            className={`absolute right-[8.1rem] bottom-1 w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
              isHoldingBreath
                ? 'bg-sky-400 text-[#0c1015] border-white'
                : 'bg-[#0f1620]/75 text-sky-200 border-sky-400/45'
            }`}
          >
            BRTH
          </button>
        )}

        {/* Reload */}
        <button
          type="button"
          data-testid="touch-reload-btn"
          aria-label="Reload weapon"
          onTouchStart={handleTapTouch(onReload)}
          onClick={handleTapClick(onReload)}
          className={`absolute right-1 bottom-[4.7rem] w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
            isReloading
              ? 'bg-amber-500/80 text-[#0c1015] border-amber-200'
              : 'bg-[#0f1620]/75 text-slate-100 border-white/25'
          }`}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.2">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>

        {/* Jump / Contextual Vault */}
        <button
          type="button"
          data-testid="touch-jump-btn"
          aria-label={canVault ? 'Vault obstacle' : 'Jump'}
          onTouchStart={handleTapTouch(onJump)}
          onClick={handleTapClick(onJump)}
          className={`absolute right-[3.4rem] bottom-[3.7rem] w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
            canVault
              ? 'bg-sky-400 text-[#0c1015] border-white'
              : 'bg-[#0f1620]/75 text-slate-100 border-white/25'
          }`}
        >
          {canVault ? 'VLT' : 'JMP'}
        </button>

        {/* Crouch Toggle */}
        <button
          type="button"
          data-testid="touch-crouch-btn"
          aria-label="Toggle crouch"
          onTouchStart={handleTapTouch(onToggleCrouch)}
          onClick={handleTapClick(onToggleCrouch)}
          className={`absolute right-[6.6rem] bottom-[3.2rem] w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
            isCrouching
              ? 'bg-sky-400 text-[#0c1015] border-white'
              : 'bg-[#0f1620]/75 text-slate-100 border-white/25'
          }`}
        >
          CRH
        </button>

        {/* Prone Toggle */}
        <button
          type="button"
          data-testid="touch-prone-btn"
          aria-label="Toggle prone"
          onTouchStart={handleTapTouch(onToggleProne)}
          onClick={handleTapClick(onToggleProne)}
          className={`absolute right-[9.9rem] bottom-[3.2rem] w-11 h-11 rounded-full flex items-center justify-center pointer-events-auto touch-none border text-[10px] font-mono-num font-bold ${
            isProne
              ? 'bg-[#e08a2e] text-[#0c1015] border-white'
              : 'bg-[#0f1620]/75 text-slate-100 border-white/25'
          }`}
        >
          PRN
        </button>

        {/* Tactical Melee Strike */}
        <button
          type="button"
          data-testid="touch-melee-btn"
          aria-label="Melee strike"
          onTouchStart={handleTapTouch(onMeleeStrike)}
          onClick={handleTapClick(onMeleeStrike)}
          className="chamfer-sm absolute right-[7.2rem] bottom-[6.4rem] w-11 h-9 border border-white/25 bg-[#0c1016]/85 text-[#eef2f6] text-[10px] font-mono-num font-bold touch-none active:scale-95 pointer-events-auto"
        >
          MLE
        </button>
      </div>
    </div>
  );
};
