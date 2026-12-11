import React, { useEffect, useRef } from 'react';
import { resolveDamageFlashTint, resolveHitmarkerStyle } from '../game/accessibility';
import { formatKeyCodeLabel, type KeybindMap } from '../game/inputConfig';
import { getEffectiveMagScale } from '../game/holdoutDirector';
import { RADAR_HALF_EXTENT, mapWorldToRadar } from '../game/levelLayout';
import { SADDAR_ROAD_WAYS, empressLocalToWorld } from '../game/karachiOsmData';
import type { FastHudTelemetry, HudSnapshot, PerkId, WeaponId } from '../game/types';
import {
  BARREL_MODS,
  MAGAZINE_MODS,
  OPTIC_MODS,
  WEAPON_SPECS,
  resolveModifiedWeaponSpec,
} from '../game/weapons';

interface GameHUDProps {
  hud: HudSnapshot;
  registerFastHudListener?: (cb: ((fast: FastHudTelemetry) => void) | null) => void;
  isMuted: boolean;
  isTouchLayout: boolean;
  keybinds?: KeybindMap;
  onToggleMute: () => void;
  onTogglePerspective: () => void;
  onPause: () => void;
  onRestart: () => void;
  onSelectWeapon: (slotIdx: number) => void;
  onCycleFireMode: () => void;
  onThrowGrenade: () => void;
  onCycleGrenade: () => void;
  onSkipIntermission?: () => void;
}

const PERK_SHORT_LABELS: Record<PerkId, string> = {
  juggernaut: 'JUGG',
  sleight_of_hand: 'SLEIGHT',
  scavenger: 'SCAV',
  blast_shield: 'BLAST',
};

const WeaponSilhouette: React.FC<{ id: WeaponId; active: boolean; compact?: boolean }> = ({
  id,
  active,
  compact = false,
}) => {
  const stroke = active ? '#f59e0b' : '#94a3b8';
  const cls = compact ? 'w-8 h-3 hud-svg-shadow' : 'w-11 h-4 hud-svg-shadow';
  if (id === 'ar') {
    return (
      <svg viewBox="0 0 64 20" className={cls} aria-hidden="true">
        <path
          d="M4 10h12l2-3h18l2 2h18v2H38l-2 2h-7l2 6h-5l-2-6h-6l-2 4h-4l1-4H4z"
          fill={stroke}
        />
      </svg>
    );
  }
  if (id === 'smg') {
    return (
      <svg viewBox="0 0 64 20" className={cls} aria-hidden="true">
        <path d="M12 7h28l4 2h8v2h-8l-4 2h-6l2 6h-5l-2-6h-6l-1 5h-4l1-5h-7z" fill={stroke} />
      </svg>
    );
  }
  if (id === 'shotgun') {
    return (
      <svg viewBox="0 0 64 20" className={cls} aria-hidden="true">
        <path d="M4 12l10-4h44v2H36l-3 3H16l-6 5H5z" fill={stroke} />
      </svg>
    );
  }
  if (id === 'sniper') {
    return (
      <svg viewBox="0 0 64 20" className={cls} aria-hidden="true">
        <path
          d="M2 12l12-4h8l2-3h12l2 3h22v2H38l-3 2h-8l-2 5h-4l1-5h-8l-6 4H2z"
          fill={stroke}
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 20" className={cls} aria-hidden="true">
      <path d="M18 6h24v4H32l-4 8h-6l3-8h-7z" fill={stroke} />
    </svg>
  );
};

export const GameHUD: React.FC<GameHUDProps> = ({
  hud,
  registerFastHudListener,
  isMuted,
  isTouchLayout,
  keybinds,
  onToggleMute,
  onTogglePerspective,
  onPause,
  onRestart,
  onSelectWeapon,
  onCycleFireMode,
  onThrowGrenade,
  onCycleGrenade,
  onSkipIntermission,
}) => {
  const crossTopRef = useRef<HTMLDivElement | null>(null);
  const crossBottomRef = useRef<HTMLDivElement | null>(null);
  const crossLeftRef = useRef<HTMLDivElement | null>(null);
  const crossRightRef = useRef<HTMLDivElement | null>(null);
  const barrelBlockedRef = useRef<HTMLDivElement | null>(null);
  const cookContainerRef = useRef<HTMLDivElement | null>(null);
  const cookFillRef = useRef<HTMLDivElement | null>(null);
  const reloadFillRef = useRef<HTMLDivElement | null>(null);
  const hitMarkerSvgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!registerFastHudListener) return;
    registerFastHudListener((fast) => {
      const sp = fast.crosshairSpreadPx;
      if (crossTopRef.current) crossTopRef.current.style.transform = `translateY(${-sp - 5}px)`;
      if (crossBottomRef.current) crossBottomRef.current.style.transform = `translateY(${sp + 5}px)`;
      if (crossLeftRef.current) crossLeftRef.current.style.transform = `translateX(${-sp - 5}px)`;
      if (crossRightRef.current) crossRightRef.current.style.transform = `translateX(${sp + 5}px)`;

      if (barrelBlockedRef.current) {
        barrelBlockedRef.current.style.display = fast.barrelBlocked ? 'block' : 'none';
      }
      if (cookContainerRef.current && cookFillRef.current) {
        const activeCook = fast.grenadeCookPct > 0.01;
        cookContainerRef.current.style.display = activeCook ? 'block' : 'none';
        if (activeCook) {
          cookFillRef.current.style.width = `${Math.min(100, Math.round(fast.grenadeCookPct * 100))}%`;
        }
      }
      if (reloadFillRef.current && fast.isReloading) {
        reloadFillRef.current.style.width = `${Math.min(100, Math.round(fast.reloadProgress * 100))}%`;
      }
      if (hitMarkerSvgRef.current) {
        hitMarkerSvgRef.current.style.opacity =
          fast.hitMarkerType !== 'none' ? String(Math.min(1, fast.hitMarkerAlpha)) : '0';
      }
    });
    return () => registerFastHudListener(null);
  }, [registerFastHudListener]);

  const activeWeapon = hud.weapons[hud.activeSlot - 1] ?? hud.weapons[0];
  const activeSpec = resolveModifiedWeaponSpec(activeWeapon.id, hud.weaponMods);
  const opticTag =
    OPTIC_MODS.find((m) => m.id === activeSpec.mods.optic)?.shortTag ?? 'OPT';
  const barrelTag =
    BARREL_MODS.find((m) => m.id === activeSpec.mods.barrel)?.shortTag ?? 'STD';
  const magTag =
    MAGAZINE_MODS.find((m) => m.id === activeSpec.mods.magazine)?.shortTag ?? 'STD';
  const scaledMagCap = Math.max(1, Math.round(activeSpec.magSize * getEffectiveMagScale(hud.upgrades)));
  const showSniperScope = hud.isAds && activeWeapon.id === 'sniper';
  const isLowAmmo =
    activeWeapon.mag > 0 && activeWeapon.mag <= Math.max(1, Math.floor(scaledMagCap * 0.25));
  const spread = hud.crosshairSpreadPx;

  const kView = formatKeyCodeLabel(keybinds?.switchPerspective ?? 'KeyV');
  const kPause = formatKeyCodeLabel(keybinds?.pause ?? 'KeyP');
  const kJump = formatKeyCodeLabel(keybinds?.jump ?? 'Space');
  const kFire = formatKeyCodeLabel(keybinds?.fire ?? 'KeyF');
  const kThrow = formatKeyCodeLabel(keybinds?.throwGrenade ?? 'KeyG');
  const kSwapG = formatKeyCodeLabel(keybinds?.cycleGrenade ?? 'KeyX');
  const kMode = formatKeyCodeLabel(keybinds?.fireMode ?? 'KeyB');
  const kReload = formatKeyCodeLabel(keybinds?.reload ?? 'KeyR');
  const kSprint = formatKeyCodeLabel(keybinds?.sprint ?? 'ShiftLeft');
  const slotLabels = [
    formatKeyCodeLabel(keybinds?.slot1 ?? 'Digit1'),
    formatKeyCodeLabel(keybinds?.slot2 ?? 'Digit2'),
    formatKeyCodeLabel(keybinds?.slot3 ?? 'Digit3'),
    formatKeyCodeLabel(keybinds?.slot4 ?? 'Digit4'),
    formatKeyCodeLabel(keybinds?.slot5 ?? 'Digit5'),
  ];

  const hpSegments = 10;
  const hpFilled = Math.ceil((Math.max(0, hud.health) / Math.max(1, hud.maxHealth)) * hpSegments);
  const armorFilled = Math.ceil((Math.max(0, hud.armor) / Math.max(1, hud.maxArmor)) * hpSegments);
  const magPipTotal = Math.min(30, scaledMagCap);
  const magPipsLit = Math.min(
    magPipTotal,
    Math.ceil((activeWeapon.mag / Math.max(1, scaledMagCap)) * magPipTotal),
  );

  const hitStyle = resolveHitmarkerStyle(hud.hitMarkerType, hud.colorBlindMode);
  const hitColor = hitStyle.color;
  const dmgTint = resolveDamageFlashTint(hud.colorBlindMode, hud.bloodIntensity);

  const mins = Math.floor(hud.elapsedSec / 60);
  const secs = hud.elapsedSec % 60;
  const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  const damageDeg = (hud.damageDirectionAngle * 180) / Math.PI;
  const lowHealthIntensity = hud.health > 0 && hud.health <= 32 ? (32 - hud.health) / 32 : 0;

  // Compass ticks within +/- 65 deg of player heading
  const compassTicks: { deg: number; label: string; major: boolean; offsetPct: number }[] = [];
  const cardinals: Record<number, string> = {
    0: 'N',
    45: 'NE',
    90: 'E',
    135: 'SE',
    180: 'S',
    225: 'SW',
    270: 'W',
    315: 'NW',
  };
  for (let d = 0; d < 360; d += 15) {
    let diff = d - hud.headingDeg;
    while (diff > 180) diff -= 360;
    while (diff < -180) diff += 360;
    if (Math.abs(diff) <= 64) {
      const label = cardinals[d] ?? String(d).padStart(3, '0');
      compassTicks.push({
        deg: d,
        label,
        major: d % 45 === 0,
        offsetPct: 50 + (diff / 64) * 46,
      });
    }
  }
  const objClampDeg = Math.max(-60, Math.min(60, hud.objectiveBeacon.relDeg));
  const objLeftPct = 50 + (objClampDeg / 64) * 46;

  // Desktop & Mobile Tactical Radar projection scaled dynamically by active mapBoundsExtent
  const isKarachi = hud.mapId === 'karachi_old_city';
  const radarExtent = hud.mapBoundsExtent ?? RADAR_HALF_EXTENT;
  const pxScale = 100 / (radarExtent * 2);
  const playerRadar = mapWorldToRadar(hud.playerX, hud.playerZ, 112, 6, radarExtent);
  const objRadar = mapWorldToRadar(hud.objectiveBeacon.x, hud.objectiveBeacon.z, 112, 6, radarExtent);
  const evacObstacle = hud.radarObstacles?.find((o) => o.kind === 'helipad');
  const evacFallback = isKarachi ? empressLocalToWorld(3.5, -45.0) : { x: 0, z: -56 };
  const karachiEvacRadar = mapWorldToRadar(
    evacObstacle?.x ?? evacFallback.x,
    evacObstacle?.z ?? evacFallback.z,
    112,
    6,
    radarExtent,
  );

  return (
    <div className="fixed inset-0 z-10 pointer-events-none select-none">
      {/* Low-Health Critical Peripheral Vignette */}
      {lowHealthIntensity > 0 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            opacity: 0.35 + lowHealthIntensity * 0.45,
            background: `radial-gradient(circle at center, rgba(0,0,0,0) 56%, ${dmgTint} 100%)`,
          }}
        />
      )}

      {/* Damage Vignette */}
      {hud.damageFlash > 0.02 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            opacity: Math.min(0.85, hud.damageFlash),
            background: `radial-gradient(circle at center, rgba(0,0,0,0) 48%, ${dmgTint} 100%)`,
          }}
        />
      )}

      {/* Supersonic Near-Miss Suppression Vignette */}
      {hud.suppressionFlash > 0.03 && (
        <div
          className="fixed inset-0 pointer-events-none"
          style={{
            opacity: Math.min(0.7, hud.suppressionFlash * 0.7),
            background:
              'radial-gradient(circle at center, rgba(0,0,0,0) 52%, rgba(217,119,6,0.28) 84%, rgba(15,23,42,0.55) 100%)',
          }}
        />
      )}

      {/* M84 Flashbang Optical Whiteout Overlay */}
      {hud.flashBlindAlpha > 0.01 && (
        <div
          data-testid="flashbang-overlay"
          className="fixed inset-0 pointer-events-none z-20"
          style={{
            backgroundColor: '#f8fafc',
            opacity: Math.min(0.96, hud.flashBlindAlpha),
          }}
        />
      )}

      {/* Top-Center Tactical Bearing Compass Strip (Desktop + Landscape Mobile) */}
      <div className="hidden min-[520px]:flex fixed top-2.5 sm:top-4 left-1/2 -translate-x-1/2 flex-col items-center pointer-events-none">
        <div
          className={`relative h-8 chamfer-sm border border-white/15 overflow-hidden ${
            isTouchLayout ? 'w-48' : 'w-56 sm:w-72 md:w-80'
          }`}
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          {/* Center Lubber Line */}
          <div className="absolute left-1/2 top-0 bottom-0 w-px -translate-x-1/2 bg-[#e08a2e]/90 z-10" />

          {/* Bearing Ticks & Labels */}
          {compassTicks.map((tick) => (
            <div
              key={tick.deg}
              className="absolute top-0 -translate-x-1/2 flex flex-col items-center"
              style={{ left: `${tick.offsetPct}%` }}
            >
              <div className={`w-px ${tick.major ? 'h-2 bg-slate-200/85' : 'h-1.5 bg-slate-400/50'}`} />
              <span
                className={`font-mono-num leading-none mt-0.5 ${
                  tick.major
                    ? 'text-[10px] font-bold text-[#eef2f6]'
                    : 'text-[9px] text-slate-400'
                }`}
              >
                {tick.label}
              </span>
            </div>
          ))}

          {/* Recent Enemy Gunfire Acoustic Threat Markers */}
          {hud.compassThreats.map((th) => {
            const clamped = Math.max(-60, Math.min(60, th.relDeg));
            const leftPct = 50 + (clamped / 64) * 46;
            const alpha = Math.max(0.2, 1 - th.age / 2.4);
            return (
              <div
                key={th.id}
                className="absolute bottom-0.5 w-1.5 h-1.5 bg-red-500 -translate-x-1/2"
                style={{ left: `${leftPct}%`, opacity: alpha }}
              />
            );
          })}

          {/* Objective Diamond Marker on Compass */}
          <div
            className="absolute bottom-0.5 -translate-x-1/2 flex items-center justify-center z-20"
            style={{ left: `${objLeftPct}%` }}
          >
            <div
              className={`w-2 h-2 rotate-45 border ${
                hud.objectiveBeacon.label === 'EVAC'
                  ? 'bg-emerald-400 border-emerald-200'
                  : hud.objectiveBeacon.label === 'ARMORY'
                    ? 'bg-[#38bdf8] border-sky-200'
                    : 'bg-[#e08a2e] border-amber-200'
              }`}
            />
          </div>
        </div>

        {/* Numeric Heading, Active Zone & Objective Distance Tag */}
        <div
          className="flex items-center gap-1.5 mt-1 px-2.5 py-0.5 border border-white/12 text-[10px] font-mono-num"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
        >
          <span className="text-[#eef2f6] font-bold">
            {String(hud.headingDeg).padStart(3, '0')}°
          </span>
          <span className="text-slate-500">//</span>
          <span data-testid="hud-zone-label" className="text-slate-300 uppercase tracking-wider">
            {hud.currentZone.label}
          </span>
          <span className="text-slate-500">//</span>
          <span
            className={
              hud.objectiveBeacon.label === 'EVAC'
                ? 'text-emerald-400 font-semibold'
                : hud.objectiveBeacon.label === 'ARMORY'
                  ? 'text-[#38bdf8] font-semibold'
                  : 'text-[#e08a2e] font-semibold'
            }
          >
            {hud.objectiveBeacon.label} {hud.objectiveBeacon.distM}m
          </span>
        </div>
      </div>

      {/* Sector Commander Boss Health & Armor Banner */}
      {hud.bossHud && (
        <div
          data-testid="boss-hud-banner"
          className={`fixed left-1/2 -translate-x-1/2 pointer-events-none ${
            isTouchLayout ? 'top-[136px] w-60' : 'top-[70px] sm:top-[76px] w-56 sm:w-72'
          }`}
        >
          <div
            className="chamfer-sm px-3 py-1.5 border border-red-500/50 hud-text-shadow"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
          >
            <div className="flex items-center justify-between text-[10px] font-mono-num font-bold uppercase tracking-wider mb-1">
              <span className="text-red-300">{hud.bossHud.name}</span>
              <span className="text-[#e08a2e]">{hud.bossHud.hpPct}%</span>
            </div>
            {hud.bossHud.armorPct > 0 && (
              <div className="h-1 bg-slate-800 overflow-hidden mb-1">
                <div
                  className="h-full bg-[#38bdf8] transition-all duration-100"
                  style={{ width: `${hud.bossHud.armorPct}%` }}
                />
              </div>
            )}
            <div className="h-1.5 bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-red-500 transition-all duration-100"
                style={{ width: `${hud.bossHud.hpPct}%` }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Stage 3 Chopper Extraction Finale Countdown Banner */}
      {hud.extractionFinale?.active && (
        <div
          data-testid="extraction-finale-banner"
          className={`fixed left-1/2 -translate-x-1/2 pointer-events-none ${
            isTouchLayout ? 'top-[86px] w-64' : 'top-[74px] sm:top-[80px] w-72 sm:w-80'
          }`}
        >
          <div
            className={`chamfer-sm px-3.5 py-2 border hud-text-shadow ${
              hud.extractionFinale.inZone ? 'border-emerald-400/70' : 'border-[#e08a2e]/75'
            }`}
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.9)' }}
          >
            <div className="flex items-center justify-between gap-3 mb-1">
              <div className="text-[10px] font-mono-num font-bold tracking-wider uppercase text-slate-300">
                UH-60 INBOUND · ALT {hud.extractionFinale.chopperAltitudeM.toFixed(0)}m
              </div>
              <div className="font-mono-num text-base font-bold text-[#eef2f6] leading-none">
                {String(Math.floor(Math.max(0, hud.extractionFinale.countdownRemaining) / 60)).padStart(2, '0')}:
                {String(Math.ceil(Math.max(0, hud.extractionFinale.countdownRemaining)) % 60).padStart(2, '0')}
              </div>
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num font-bold uppercase">
              <span
                className={
                  hud.extractionFinale.inZone ? 'text-emerald-400' : 'text-[#e08a2e]'
                }
              >
                {hud.extractionFinale.inZone
                  ? 'IN EXTRACTION ZONE · HOLD'
                  : isKarachi
                    ? 'MOVE TO JAHANGIR FORECOURT PAD'
                    : 'MOVE TO NORTH HELIPAD'}
              </span>
              <span className="text-slate-400">
                {Math.round(
                  Math.max(
                    0,
                    Math.min(
                      100,
                      (1 -
                        hud.extractionFinale.countdownRemaining /
                          Math.max(1, hud.extractionFinale.totalDuration)) *
                        100,
                    ),
                  ),
                )}
                %
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Incoming Frag Grenade Proximity Warning */}
      {hud.incomingFragDist !== null && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 pointer-events-none ${
            isTouchLayout ? 'top-[136px]' : 'top-28 sm:top-32'
          }`}
        >
          <div
            className="chamfer-sm px-3.5 py-1.5 border border-red-500/80 text-[11px] sm:text-xs font-mono-num font-bold tracking-wider text-red-100 uppercase hud-text-shadow flex items-center gap-2 whitespace-nowrap"
            style={{ backgroundColor: 'rgba(127, 29, 29, 0.88)' }}
            role="status"
          >
            <span className="inline-block w-2 h-2 bg-red-400" />
            <span>FRAG INCOMING · {hud.incomingFragDist.toFixed(1)}m — MOVE</span>
          </div>
        </div>
      )}

      {/* Stage Transition Tactical Objective Banner */}
      {hud.stageBanner && hud.incomingFragDist === null && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 pointer-events-none ${
            hud.bossHud
              ? isTouchLayout
                ? 'top-[192px]'
                : 'top-36 sm:top-40'
              : isTouchLayout
                ? 'top-[136px]'
                : 'top-28 sm:top-32'
          }`}
        >
          <div
            className={`chamfer-sm border border-[#e08a2e]/55 text-center hud-text-shadow tactical-banner-enter ${
              isTouchLayout ? 'px-3 py-1' : 'px-4 py-2'
            }`}
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
            role="status"
          >
            <div className="font-display text-[11px] sm:text-sm font-bold tracking-wider text-[#e08a2e] uppercase whitespace-nowrap">
              {hud.stageBanner.title}
            </div>
            {!isTouchLayout && (
              <div className="hidden sm:block text-[11px] text-slate-300 mt-0.5 whitespace-nowrap">
                {hud.stageBanner.subtitle}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Directional Threat Indicator Arc */}
      {hud.damageFlash > 0.08 && (
        <div
          className="fixed left-1/2 top-1/2 w-44 h-44 -translate-x-1/2 -translate-y-1/2 pointer-events-none"
          style={{
            opacity: Math.min(0.95, hud.damageFlash),
            transform: `translate(-50%, -50%) rotate(${damageDeg}deg)`,
          }}
        >
          <div
            className="mx-auto w-20 h-3"
            style={{
              background: 'linear-gradient(180deg, rgba(239,68,68,0.95) 0%, rgba(239,68,68,0) 100%)',
            }}
          />
        </div>
      )}

      {/* Sniper Scope Overlay when ADS with M24 */}
      {showSniperScope && (
        <div
          className="fixed inset-0 pointer-events-none flex items-center justify-center"
          style={{
            background:
              'radial-gradient(circle at center, transparent 28%, rgba(8,10,14,0.94) 30%)',
          }}
        >
          <div className="w-[56vmin] h-[56vmin] rounded-full border border-white/25 relative">
            <div className="absolute left-0 right-0 top-1/2 h-px bg-white/45" />
            <div className="absolute top-0 bottom-0 left-1/2 w-px bg-white/45" />
            <div className="absolute left-1/2 top-1/2 w-1.5 h-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-red-500" />
            <div
              className={`absolute left-1/2 bottom-4 -translate-x-1/2 px-2 py-0.5 text-[10px] font-mono-num tracking-wider uppercase whitespace-nowrap ${
                hud.isHoldingBreath
                  ? 'bg-[#38bdf8]/25 text-[#38bdf8] border border-[#38bdf8]/50'
                  : 'bg-black/55 text-slate-300/85 border border-white/15'
              }`}
            >
              {hud.isHoldingBreath
                ? 'BREATH HELD · STEADY'
                : isTouchLayout
                  ? 'BRTH · HOLD BREATH'
                  : `${kSprint} · HOLD BREATH`}
            </div>
          </div>
        </div>
      )}

      {/* Exact Center Crosshair, Target Intel & Hitmarker */}
      <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none">
        {hud.aimedTarget && (
          <div
            className={`absolute left-1/2 -translate-x-1/2 pointer-events-none ${
              showSniperScope ? '-translate-y-24' : '-translate-y-14'
            }`}
          >
            <div
              className="chamfer-sm px-2.5 py-1 border border-white/18 min-w-[144px] hud-text-shadow"
              style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
            >
              <div className="flex items-center justify-between gap-2 text-[10px] font-mono-num leading-tight mb-1">
                <span className="font-bold text-[#eef2f6] uppercase tracking-wide whitespace-nowrap">
                  {hud.aimedTarget.name}
                </span>
                <div className="flex items-center gap-1 shrink-0">
                  {hud.aimedTarget.isTelegraphing && (
                    <span className="px-1 py-0.2 bg-red-500/90 text-white font-bold text-[9px]">
                      FIRING
                    </span>
                  )}
                  <span className="text-[#e08a2e] font-semibold">{hud.aimedTarget.distM}m</span>
                </div>
              </div>
              {hud.aimedTarget.armorPct > 0 && (
                <div className="h-1 bg-slate-800 overflow-hidden mb-0.5">
                  <div
                    className="h-full bg-[#38bdf8] transition-all duration-75"
                    style={{ width: `${hud.aimedTarget.armorPct}%` }}
                  />
                </div>
              )}
              <div className="h-1 bg-slate-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-75 ${
                    hud.aimedTarget.hpPct <= 35 ? 'bg-red-500' : 'bg-[#e08a2e]'
                  }`}
                  style={{ width: `${hud.aimedTarget.hpPct}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {!showSniperScope && (
          <div className="relative w-28 h-28 flex items-center justify-center">
            <div className="w-1 h-1 rounded-full bg-white/95 shadow" />
            <div
              ref={crossTopRef}
              className="absolute w-0.5 h-2.5 bg-white/90 shadow"
              style={{ transform: `translateY(${-spread - 5}px)` }}
            />
            <div
              ref={crossBottomRef}
              className="absolute w-0.5 h-2.5 bg-white/90 shadow"
              style={{ transform: `translateY(${spread + 5}px)` }}
            />
            <div
              ref={crossLeftRef}
              className="absolute h-0.5 w-2.5 bg-white/90 shadow"
              style={{ transform: `translateX(${-spread - 5}px)` }}
            />
            <div
              ref={crossRightRef}
              className="absolute h-0.5 w-2.5 bg-white/90 shadow"
              style={{ transform: `translateX(${spread + 5}px)` }}
            />
          </div>
        )}

        {/* Barrel Obstruction Indicator (TPS Muzzle Clearance) */}
        <div
          ref={barrelBlockedRef}
          data-testid="barrel-blocked-indicator"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-5 px-2 py-0.5 border border-amber-400/75 bg-black/80 text-[9px] font-mono-num font-bold text-amber-300 uppercase tracking-wider whitespace-nowrap"
          style={{ display: hud.barrelBlocked ? 'block' : 'none' }}
        >
          BARREL BLOCKED
        </div>

        {/* Hold-to-Cook Grenade Fuse Timer Meter */}
        <div
          ref={cookContainerRef}
          data-testid="grenade-cook-meter"
          className="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-12 w-24"
          style={{ display: (hud.grenadeCookPct ?? 0) > 0.01 ? 'block' : 'none' }}
        >
          <div className="text-[10px] font-mono-num font-bold text-amber-300 text-center mb-0.5 hud-text-shadow">
            COOKING FUSE
          </div>
          <div className="h-1.5 bg-black/80 overflow-hidden border border-amber-400/45">
            <div
              ref={cookFillRef}
              className="h-full bg-amber-400"
              style={{ width: `${Math.round((hud.grenadeCookPct ?? 0) * 100)}%` }}
            />
          </div>
        </div>

        {/* Hit Confirmation Cross (Shape-Coded + Color-Blind Safe) */}
        {hud.hitMarkerType !== 'none' && (
          <svg
            ref={hitMarkerSvgRef}
            viewBox="0 0 32 32"
            data-shape={hitStyle.shape}
            className="w-8 h-8 absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
            aria-hidden="true"
          >
            <line
              x1="6"
              y1="6"
              x2="12"
              y2="12"
              stroke={hitColor}
              strokeWidth={hitStyle.shape === 'kill_x_ring' ? '2.6' : '2.1'}
            />
            <line
              x1="26"
              y1="6"
              x2="20"
              y2="12"
              stroke={hitColor}
              strokeWidth={hitStyle.shape === 'kill_x_ring' ? '2.6' : '2.1'}
            />
            <line
              x1="6"
              y1="26"
              x2="12"
              y2="20"
              stroke={hitColor}
              strokeWidth={hitStyle.shape === 'kill_x_ring' ? '2.6' : '2.1'}
            />
            <line
              x1="26"
              y1="26"
              x2="20"
              y2="20"
              stroke={hitColor}
              strokeWidth={hitStyle.shape === 'kill_x_ring' ? '2.6' : '2.1'}
            />
            {hitStyle.shape === 'diamond_cross' && (
              <polygon
                points="16,11 21,16 16,21 11,16"
                fill="none"
                stroke={hitColor}
                strokeWidth="1.5"
              />
            )}
            {hitStyle.shape === 'kill_x_ring' && (
              <circle
                cx="16"
                cy="16"
                r="12"
                fill="none"
                stroke={hitColor}
                strokeWidth="1.5"
                strokeDasharray="5 3"
              />
            )}
            {hitStyle.shape === 'shield' && (
              <polygon
                points="16,3 20,5 19,10 16,12 13,10 12,5"
                fill="none"
                stroke={hitColor}
                strokeWidth="1.5"
              />
            )}
            {hitStyle.shape === 'shattered_shield' && (
              <>
                <path
                  d="M15.4 3 L12 5 L13 10 L15.4 11.8"
                  fill="none"
                  stroke={hitColor}
                  strokeWidth="1.5"
                />
                <path
                  d="M17.2 3.5 L20.5 5.2 L19.5 10.2 L16.8 12"
                  fill="none"
                  stroke={hitColor}
                  strokeWidth="1.5"
                />
                <line x1="21" y1="3" x2="23.5" y2="1.5" stroke={hitColor} strokeWidth="1.2" />
                <line x1="10.5" y1="3" x2="8" y2="1.5" stroke={hitColor} strokeWidth="1.2" />
              </>
            )}
          </svg>
        )}

        {/* Center Reload Bar */}
        {hud.isReloading && (
          <div className="absolute left-1/2 top-1/2 -translate-x-1/2 translate-y-8 w-24">
            <div className="text-[11px] font-mono-num text-[#e08a2e] text-center mb-1 hud-text-shadow">
              RELOADING
            </div>
            <div className="h-1.5 bg-black/75 overflow-hidden border border-white/15">
              <div
                ref={reloadFillRef}
                className="h-full bg-[#e08a2e]"
                style={{ width: `${Math.round(hud.reloadProgress * 100)}%` }}
              />
            </div>
          </div>
        )}

        {/* Tactical Elimination / Armor-Break Callout */}
        {hud.combatCallout && (
          <div
            className={`absolute left-1/2 top-1/2 -translate-x-1/2 pointer-events-none whitespace-nowrap ${
              hud.isReloading ? 'translate-y-20' : 'translate-y-11'
            }`}
          >
            <div
              className={`chamfer-sm px-2.5 py-0.5 border text-[10px] sm:text-[11px] font-mono-num font-bold tracking-widest uppercase hud-text-shadow tactical-banner-enter ${
                hud.combatCallout.tone === 'gold'
                  ? 'border-[#e08a2e]/75 text-[#e08a2e]'
                  : hud.combatCallout.tone === 'cyan'
                    ? 'border-[#38bdf8]/75 text-[#38bdf8]'
                    : 'border-red-400/75 text-red-300'
              }`}
              style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
            >
              {hud.combatCallout.label}
            </div>
          </div>
        )}
      </div>

      {/* Top-Left Objective, Holdout Telemetry, Mobile Segmented Vitals & Kill Feed */}
      <div
        className={`fixed top-3 left-3 sm:top-5 sm:left-5 flex flex-col gap-2 ${
          isTouchLayout ? 'max-w-[196px]' : 'max-w-[215px] sm:max-w-xs'
        }`}
      >
        <div
          className="chamfer-sm px-2.5 py-2 sm:px-4 sm:py-3 border border-white/15"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          <div className="flex items-center justify-between gap-2 sm:gap-4 mb-0.5 sm:mb-1">
            <span className="font-display text-xs sm:text-sm font-bold text-[#e08a2e] tracking-wide truncate">
              {hud.objectiveTitle}
            </span>
            <span className="font-mono-num text-[11px] sm:text-xs text-slate-300 shrink-0">
              {timeStr}
            </span>
          </div>
          {!isTouchLayout && (
            <p className="hidden sm:block text-xs text-slate-300 leading-snug mb-1.5">
              {hud.objectiveDetail}
            </p>
          )}
          <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-mono-num text-slate-400">
            <span>{hud.objectiveProgress}</span>
            <span>Kills: {hud.kills}</span>
          </div>

          {hud.mode === 'holdout' && (
            <div className="mt-1.5 pt-1.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono-num">
              <span data-testid="hud-credits" className="text-[#e08a2e] font-bold">
                CR {hud.credits}
              </span>
              <span className="text-[#38bdf8] font-semibold">SCORE {hud.score}</span>
              <span className="text-slate-300 uppercase">
                DIR {hud.directorPhase === 'build_up' ? 'BUILD' : hud.directorPhase}
              </span>
              {hud.dailySeed && (
                <span className="px-1 bg-[#38bdf8]/15 text-[#38bdf8] border border-[#38bdf8]/40">
                  DAILY
                </span>
              )}
              {hud.waveState === 'intermission' && onSkipIntermission && (
                <button
                  type="button"
                  data-testid="skip-intermission-btn"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onSkipIntermission();
                  }}
                  className="pointer-events-auto px-1.5 py-0.5 bg-[#e08a2e]/20 hover:bg-[#e08a2e]/35 text-[#e08a2e] border border-[#e08a2e]/50 font-bold cursor-pointer"
                >
                  Skip Prep [N]
                </button>
              )}
            </div>
          )}
        </div>

        {/* Mobile Compact Segmented Vitals (leaves bottom-left open for virtual stick) */}
        {isTouchLayout && (
          <div
            className="chamfer-sm px-2.5 py-1.5 border border-white/15 flex flex-col gap-1"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
          >
            <div className="flex items-center justify-between text-[11px] font-mono-num">
              <span className="font-bold text-[#eef2f6]">
                {hud.health} <span className="text-[9px] text-slate-400">HP</span>
              </span>
              <span className="font-bold text-[#38bdf8]">
                {hud.armor} <span className="text-[9px] text-slate-400">ARM</span>
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <div className="grid grid-cols-10 gap-0.5" aria-label={`Health ${hud.health}`}>
                {Array.from({ length: hpSegments }, (_, i) => (
                  <div
                    key={i}
                    className={`h-1.5 ${
                      i < hpFilled
                        ? hud.health <= 30
                          ? 'bg-red-500'
                          : 'bg-emerald-400'
                        : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
              <div className="grid grid-cols-10 gap-0.5" aria-label={`Armor ${hud.armor}`}>
                {Array.from({ length: hpSegments }, (_, i) => (
                  <div
                    key={i}
                    className={`h-1.5 ${i < armorFilled ? 'bg-[#38bdf8]' : 'bg-slate-800'}`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Kill Feed */}
        {hud.killFeed.length > 0 && (
          <div className="flex flex-col gap-1">
            {hud.killFeed.slice(0, isTouchLayout ? 2 : 4).map((kf) => (
              <div
                key={kf.id}
                className="px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-mono-num border border-white/12 self-start"
                style={{ backgroundColor: 'rgba(12, 16, 22, 0.76)' }}
              >
                <span className={kf.isHeadshot ? 'text-[#e08a2e]' : 'text-[#eef2f6]'}>
                  {kf.text}
                </span>
                {kf.isHeadshot && <span className="ml-1.5 text-red-400 font-bold">[HS]</span>}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Top-Right Compact Utility Controls */}
      <div className="fixed top-3 right-3 sm:top-5 sm:right-5 flex items-center gap-1.5 sm:gap-2 pointer-events-auto">
        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onTogglePerspective();
          }}
          title={`Switch FPS / TPS Camera [${kView}]`}
          aria-label="Switch perspective"
          className="chamfer-sm h-8 sm:h-9 px-2.5 sm:px-3 border border-white/18 text-[11px] sm:text-xs font-mono-num font-semibold text-slate-200 hover:text-white hover:border-[#e08a2e]/70 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          {isTouchLayout ? hud.perspective.toUpperCase() : `${hud.perspective.toUpperCase()} [${kView}]`}
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onToggleMute();
          }}
          title="Toggle Mute"
          aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
          className="w-8 h-8 sm:w-9 sm:h-9 border border-white/18 flex items-center justify-center text-slate-200 hover:text-white hover:border-[#e08a2e]/70 transition-colors cursor-pointer"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            {isMuted ? (
              <>
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </>
            ) : (
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
            )}
          </svg>
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onRestart();
          }}
          title="Restart Mission"
          aria-label="Restart mission"
          className="w-8 h-8 sm:w-9 sm:h-9 border border-white/18 flex items-center justify-center text-slate-200 hover:text-white hover:border-[#e08a2e]/70 transition-colors cursor-pointer"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2">
            <polyline points="23 4 23 10 17 10" />
            <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
          </svg>
        </button>

        <button
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.currentTarget.blur();
            onPause();
          }}
          title={`Pause [ESC / ${kPause}]`}
          aria-label="Pause game"
          className="w-8 h-8 sm:w-9 sm:h-9 border border-white/18 flex items-center justify-center text-slate-200 hover:text-white hover:border-[#e08a2e]/70 transition-colors cursor-pointer"
          style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
        >
          <svg viewBox="0 0 24 24" className="w-4 h-4" fill="currentColor">
            <rect x="6" y="4" width="4" height="16" />
            <rect x="14" y="4" width="4" height="16" />
          </svg>
        </button>
      </div>

      {/* Supply Restock Toast */}
      {hud.pickupNotice && (
        <div className="fixed bottom-24 sm:bottom-44 left-1/2 -translate-x-1/2 pointer-events-none">
          <div
            className={`chamfer-sm px-3.5 py-1.5 border text-[11px] font-mono-num font-bold tracking-wide hud-text-shadow whitespace-nowrap tactical-banner-enter ${
              hud.pickupNotice.kind === 'armor'
                ? 'border-[#38bdf8]/60 text-[#38bdf8]'
                : hud.pickupNotice.kind === 'medkit'
                  ? 'border-emerald-400/60 text-emerald-300'
                  : 'border-[#e08a2e]/60 text-[#e08a2e]'
            }`}
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
            role="status"
          >
            {hud.pickupNotice.text}
          </div>
        </div>
      )}

      {/* Audio Cue Directional Subtitles */}
      {hud.subtitles.length > 0 && (
        <div
          data-testid="audio-subtitles"
          aria-live="polite"
          className={`fixed left-1/2 -translate-x-1/2 flex flex-col items-center gap-1 pointer-events-none z-20 ${
            isTouchLayout ? 'bottom-[252px] max-w-[300px]' : 'bottom-5 max-w-sm'
          }`}
        >
          {hud.subtitles.slice(0, 3).map((cue) => {
            const toneStyle =
              cue.tone === 'danger'
                ? 'border-red-500/65 text-red-200'
                : cue.tone === 'warning'
                  ? 'border-[#e08a2e]/70 text-[#fde68a]'
                  : cue.tone === 'info'
                    ? 'border-[#38bdf8]/65 text-[#bae6fd]'
                    : 'border-white/20 text-slate-200';
            const suffix =
              cue.direction && cue.distanceM !== null
                ? ` · ${cue.direction} ${cue.distanceM}m`
                : cue.direction
                  ? ` · ${cue.direction}`
                  : '';
            return (
              <div
                key={cue.id}
                className={`chamfer-sm px-2.5 py-0.5 border text-[10px] sm:text-[11px] font-mono-num font-semibold tracking-wider uppercase hud-text-shadow whitespace-nowrap ${toneStyle}`}
                style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
              >
                [{cue.label}
                {suffix}]
              </div>
            );
          })}
        </div>
      )}

      {/* Desktop Interaction & Contextual Vault Prompts */}
      {!isTouchLayout && (hud.interactionPrompt || hud.canVault) && (
        <div className="fixed bottom-32 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5">
          {hud.interactionPrompt && (
            <div
              data-testid="hud-interaction-prompt"
              className="chamfer-sm px-4 py-2 border border-[#e08a2e]/55 text-xs font-mono-num font-semibold text-[#e08a2e] hud-text-shadow"
              style={{ backgroundColor: 'rgba(12, 16, 22, 0.88)' }}
            >
              {hud.interactionPrompt}
            </div>
          )}
          {hud.canVault && (
            <div
              className="chamfer-sm px-3.5 py-1.5 border border-[#38bdf8]/50 text-[11px] font-mono-num font-semibold text-[#38bdf8] hud-text-shadow"
              style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
            >
              [{kJump}] Vault / Mantle Obstacle
            </div>
          )}
        </div>
      )}

      {/* Tactical Arena Radar */}
      <div
        className={`fixed chamfer-sm border border-white/15 pointer-events-none ${
          isTouchLayout ? 'top-[52px] right-3 p-1' : 'hidden lg:block top-16 right-5 p-1.5'
        }`}
        style={{ backgroundColor: 'rgba(12, 16, 22, 0.84)' }}
      >
        <svg
          viewBox="0 0 112 112"
          className={isTouchLayout ? 'w-[64px] h-[64px]' : 'w-28 h-28'}
          role="img"
          aria-label={isKarachi ? 'Karachi Saddar tactical radar' : 'Sector 09 tactical radar'}
        >
          {/* Arena Boundary */}
          <rect
            x="6"
            y="6"
            width="100"
            height="100"
            fill="rgba(22, 30, 40, 0.72)"
            stroke="rgba(148, 163, 184, 0.35)"
            strokeWidth="1"
          />
          {isKarachi ? (
            <>
              {/* Real 1:1 OpenStreetMap Saddar Road Network */}
              {SADDAR_ROAD_WAYS.map((road) => {
                const ptsStr = road.points
                  .map((pt) => {
                    const r = mapWorldToRadar(pt.x, pt.z, 112, 6, radarExtent);
                    return `${r.rx.toFixed(1)},${r.ry.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <polyline
                    key={road.id}
                    points={ptsStr}
                    fill="none"
                    stroke={road.isFootway ? 'rgba(51, 65, 85, 0.36)' : 'rgba(51, 65, 85, 0.58)'}
                    strokeWidth={Math.max(1.2, road.widthM * pxScale * 0.88)}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                );
              })}
            </>
          ) : (
            /* Zone 1: Main North-South Convoy Road */
            <rect x="51" y="8" width="10" height="96" fill="rgba(51, 65, 85, 0.44)" />
          )}
          {/* Dynamic World Colliders, Doors, Cover & Destructibles */}
          {hud.radarObstacles && hud.radarObstacles.length > 0 ? (
            hud.radarObstacles.map((obs, idx) => {
              const center = mapWorldToRadar(obs.x, obs.z, 112, 6, radarExtent);
              const rw = Math.max(1.2, obs.w * pxScale);
              const rd = Math.max(1.2, obs.d * pxScale);
              const fill =
                obs.kind === 'building'
                  ? 'rgba(148, 163, 184, 0.3)'
                  : obs.kind === 'door'
                    ? 'rgba(224, 138, 46, 0.65)'
                    : obs.kind === 'destructible'
                      ? 'rgba(245, 158, 11, 0.35)'
                      : obs.kind === 'helipad'
                        ? 'rgba(56, 189, 248, 0.16)'
                        : 'rgba(148, 163, 184, 0.24)';
              return (
                <rect
                  key={`obs_${idx}`}
                  x={center.rx - rw * 0.5}
                  y={center.ry - rd * 0.5}
                  width={rw}
                  height={rd}
                  transform={
                    obs.rotDeg ? `rotate(${obs.rotDeg} ${center.rx.toFixed(1)} ${center.ry.toFixed(1)})` : undefined
                  }
                  fill={fill}
                  stroke={
                    obs.kind === 'building' ? 'rgba(203, 213, 225, 0.45)' : 'none'
                  }
                  strokeWidth={obs.kind === 'building' ? '0.45' : '0'}
                />
              );
            })
          ) : (
            <>
              <rect x="26" y="64" width="6" height="10" fill="rgba(148, 163, 184, 0.25)" />
              <rect x="33" y="45" width="9" height="5" fill="rgba(148, 163, 184, 0.25)" />
              <rect x="19" y="54" width="6" height="10" fill="rgba(148, 163, 184, 0.25)" />
              <rect
                x="70.8"
                y="41.1"
                width="27.1"
                height="29.8"
                fill="rgba(148, 163, 184, 0.26)"
                stroke="rgba(203, 213, 225, 0.5)"
                strokeWidth="0.7"
              />
            </>
          )}
          {!isKarachi && (
            <>
              {/* Overhead Steel Gantry Bridges */}
              <line x1="25" y1="33" x2="71" y2="33" stroke="rgba(56, 189, 248, 0.42)" strokeWidth="1.6" />
              <line x1="50.6" y1="51.7" x2="71" y2="51.7" stroke="rgba(56, 189, 248, 0.38)" strokeWidth="1.5" />
              <line x1="50.6" y1="33" x2="50.6" y2="51.7" stroke="rgba(56, 189, 248, 0.38)" strokeWidth="1.5" />
            </>
          )}
          {/* Extraction Zone Ring */}
          <circle
            cx={isKarachi ? karachiEvacRadar.rx : 56}
            cy={isKarachi ? karachiEvacRadar.ry : 18.2}
            r={isKarachi ? Math.max(3.8, 6 * pxScale) : 5.5}
            fill="none"
            stroke={hud.objectiveBeacon.label === 'EVAC' ? '#22c55e' : 'rgba(56, 189, 248, 0.45)'}
            strokeWidth="1"
          />

          {/* Supply Cases + Quartermaster Crate + Hostile Pings w/ Vertical Elevation Carets */}
          {hud.radarContacts.map((c, idx) => {
            const p = mapWorldToRadar(c.x, c.z, 112, 6, radarExtent);
            if (c.kind === 'quartermaster') {
              return (
                <rect
                  key={`qm_${idx}`}
                  x={p.rx - 2}
                  y={p.ry - 2}
                  width="4"
                  height="4"
                  fill="#e08a2e"
                  stroke="#eef2f6"
                  strokeWidth="0.6"
                />
              );
            }
            if (c.kind === 'pickup') {
              return <rect key={`pk_${idx}`} x={p.rx - 1} y={p.ry - 1} width="2" height="2" fill="#38bdf8" opacity="0.75" />;
            }
            const op = Math.max(0.35, 1 - c.age / 2.4);
            return (
              <g key={`hs_${idx}`} opacity={op}>
                <circle cx={p.rx} cy={p.ry} r="2.3" fill="#ef4444" />
                {c.elev === 'up' && (
                  <polygon
                    points={`${p.rx},${p.ry - 5.2} ${p.rx - 2},${p.ry - 2.9} ${p.rx + 2},${p.ry - 2.9}`}
                    fill="#fde047"
                  />
                )}
                {c.elev === 'down' && (
                  <polygon
                    points={`${p.rx},${p.ry + 5.2} ${p.rx - 2},${p.ry + 2.9} ${p.rx + 2},${p.ry + 2.9}`}
                    fill="#38bdf8"
                  />
                )}
              </g>
            );
          })}

          {/* Objective Marker */}
          <circle
            cx={objRadar.rx}
            cy={objRadar.ry}
            r="3.4"
            fill="none"
            stroke={
              hud.objectiveBeacon.label === 'EVAC'
                ? '#22c55e'
                : hud.objectiveBeacon.label === 'ARMORY'
                  ? '#38bdf8'
                  : '#f59e0b'
            }
            strokeWidth="1.2"
          />

          {/* Player Arrow + Heading Cone */}
          <g transform={`translate(${playerRadar.rx}, ${playerRadar.ry}) rotate(${hud.headingDeg})`}>
            <polygon points="0,-12 -7,-2 7,-2" fill="rgba(245, 158, 11, 0.16)" />
            <polygon points="0,-4 3,3 0,1.5 -3,3" fill="#f8fafc" />
          </g>
        </svg>
      </div>

      {/* Desktop Pointer Lock Hint when unlocked */}
      {!isTouchLayout && !hud.pointerLocked && !hud.shopOpen && !hud.bossHud && !hud.stageBanner && (
        <div className="fixed top-[74px] left-1/2 -translate-x-1/2 hidden xl:block">
          <div
            className="chamfer-sm px-3.5 py-1.5 border border-white/15 text-[11px] font-mono-num text-slate-300"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.82)' }}
          >
            Click arena to lock mouse aim · Drag or use {kFire} to fire
          </div>
        </div>
      )}

      {/* Desktop Bottom-Left Segmented Health, Armor, Stamina & Active Holdout Perks */}
      {!isTouchLayout && (
        <div className="fixed bottom-5 left-5 flex flex-col gap-1.5">
          {hud.mode === 'holdout' && hud.perks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1">
              {hud.perks.map((perk) => (
                <span
                  key={perk}
                  className="chamfer-sm px-2 py-0.5 border border-[#38bdf8]/50 text-[10px] font-mono-num font-bold text-[#38bdf8]"
                  style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
                >
                  {PERK_SHORT_LABELS[perk]}
                </span>
              ))}
            </div>
          )}

          <div
            className="w-64 chamfer-panel px-4 py-3 border border-white/15"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
          >
            <div className="flex items-baseline justify-between mb-1.5">
              <div className="flex items-baseline gap-2">
                <span className="font-mono-num text-2xl font-bold text-[#eef2f6] leading-none">
                  {hud.health}
                </span>
                <span className="text-[11px] font-mono-num text-slate-400">HP</span>
              </div>
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono-num text-lg font-bold text-[#38bdf8] leading-none">
                  {hud.armor}
                </span>
                <span className="text-[11px] font-mono-num text-slate-400">ARMOR</span>
              </div>
            </div>

            <div
              className="grid grid-cols-10 gap-1 mb-1.5"
              aria-label={`Health ${hud.health} of ${hud.maxHealth}`}
            >
              {Array.from({ length: hpSegments }, (_, i) => (
                <div
                  key={i}
                  className={`h-2 transition-colors duration-100 ${
                    i < hpFilled
                      ? hud.health <= 30
                        ? 'bg-red-500'
                        : 'bg-emerald-400'
                      : 'bg-slate-800/90'
                  }`}
                />
              ))}
            </div>

            <div
              className="grid grid-cols-10 gap-1 mb-2"
              aria-label={`Armor ${hud.armor} of ${hud.maxArmor}`}
            >
              {Array.from({ length: hpSegments }, (_, i) => (
                <div
                  key={i}
                  className={`h-1.5 transition-colors duration-100 ${
                    i < armorFilled ? 'bg-[#38bdf8]' : 'bg-slate-800/90'
                  }`}
                />
              ))}
            </div>

            <div className="flex items-center justify-between gap-3 text-[10px] font-mono-num text-slate-400">
              <span>
                {hud.isProne
                  ? 'PRONE'
                  : hud.isCrouching
                    ? 'CROUCH'
                    : hud.isSprinting
                      ? 'SPRINT'
                      : hud.isAds
                        ? 'AIM'
                        : 'READY'}
                {hud.leanAmount < -0.25 ? ' · LEAN L' : hud.leanAmount > 0.25 ? ' · LEAN R' : ''}
              </span>
              <div className="flex-1 h-1 bg-slate-800 overflow-hidden">
                <div className="h-full bg-[#e08a2e]/85" style={{ width: `${hud.stamina}%` }} />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Bottom-Center Compact Ammo + 5-Weapon Loadout Strip */}
      {isTouchLayout ? (
        <div className="fixed bottom-2 left-2 right-2 flex flex-col items-center gap-1 pointer-events-none">
          <div
            className="chamfer-sm px-3 py-1 border border-white/15 flex items-center gap-3 pointer-events-auto"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
          >
            <span className="font-display text-xs font-bold text-[#eef2f6] tracking-wide">
              {activeSpec.name}
            </span>
            {activeSpec.fireModes.length > 1 && (
              <button
                type="button"
                onClick={onCycleFireMode}
                aria-label="Toggle fire mode"
                className="px-1.5 py-0.5 bg-white/10 text-[10px] font-mono-num text-[#e08a2e] uppercase"
              >
                {activeWeapon.fireMode}
              </button>
            )}
            <div className="font-mono-num text-xs">
              <span
                className={
                  activeWeapon.mag === 0
                    ? 'font-bold text-red-400'
                    : isLowAmmo
                      ? 'font-bold text-[#e08a2e]'
                      : 'font-bold text-[#eef2f6]'
                }
              >
                {activeWeapon.mag}
              </span>
              <span className="text-slate-400 ml-0.5">/{activeWeapon.reserve}</span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-1 pointer-events-auto max-w-full overflow-x-auto">
            {hud.weapons.map((w, idx) => {
              const isSel = idx + 1 === hud.activeSlot;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onSelectWeapon(idx)}
                  aria-label={`Select weapon slot ${idx + 1}: ${WEAPON_SPECS[w.id].name}`}
                  className={`px-2 py-1 border flex items-center gap-1 transition-colors shrink-0 ${
                    isSel ? 'border-[#e08a2e]/85 text-[#eef2f6]' : 'border-white/12 text-slate-400'
                  }`}
                  style={{
                    backgroundColor: isSel ? 'rgba(32, 39, 50, 0.92)' : 'rgba(12, 16, 22, 0.82)',
                  }}
                >
                  <WeaponSilhouette id={w.id} active={isSel} compact />
                  <span className="text-[10px] font-mono-num">{w.mag}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        /* Desktop Bottom-Right Weapon, Ordnance, Magazine Pips & Ammo Cluster */
        <div className="fixed bottom-5 right-5 flex flex-col items-end gap-2">
          {/* Compact Tactical Grenades Strip */}
          <div className="flex items-center gap-1.5 pointer-events-auto">
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                if (hud.activeGrenadeType !== 'frag') onCycleGrenade();
                else onThrowGrenade();
              }}
              title={`M67 Frag Grenade [${kThrow} Throw / ${kSwapG} Swap]`}
              className={`chamfer-sm px-2.5 py-1 border flex items-center gap-1.5 text-[11px] font-mono-num transition-colors cursor-pointer ${
                hud.activeGrenadeType === 'frag'
                  ? 'border-[#e08a2e]/85 text-[#e08a2e]'
                  : 'border-white/12 text-slate-400 hover:text-slate-200'
              }`}
              style={{
                backgroundColor:
                  hud.activeGrenadeType === 'frag' ? 'rgba(32, 39, 50, 0.92)' : 'rgba(12, 16, 22, 0.8)',
              }}
            >
              <span className="font-bold">FRAG</span>
              <span>×{hud.fragCount}</span>
            </button>
            <button
              type="button"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                if (hud.activeGrenadeType !== 'smoke') onCycleGrenade();
                else onThrowGrenade();
              }}
              title={`M18 Smoke Grenade [${kThrow} Throw / ${kSwapG} Swap]`}
              className={`chamfer-sm px-2.5 py-1 border flex items-center gap-1.5 text-[11px] font-mono-num transition-colors cursor-pointer ${
                hud.activeGrenadeType === 'smoke'
                  ? 'border-[#38bdf8]/85 text-[#38bdf8]'
                  : 'border-white/12 text-slate-400 hover:text-slate-200'
              }`}
              style={{
                backgroundColor:
                  hud.activeGrenadeType === 'smoke' ? 'rgba(32, 39, 50, 0.92)' : 'rgba(12, 16, 22, 0.8)',
              }}
            >
              <span className="font-bold">SMOKE</span>
              <span>×{hud.smokeCount}</span>
            </button>
            <button
              type="button"
              data-testid="hud-flash-btn"
              tabIndex={-1}
              onClick={(e) => {
                e.currentTarget.blur();
                if (hud.activeGrenadeType !== 'flash') onCycleGrenade();
                else onThrowGrenade();
              }}
              title={`M84 Flashbang [${kThrow} Throw / ${kSwapG} Swap]`}
              className={`chamfer-sm px-2.5 py-1 border flex items-center gap-1.5 text-[11px] font-mono-num transition-colors cursor-pointer ${
                hud.activeGrenadeType === 'flash'
                  ? 'border-white/85 text-white'
                  : 'border-white/12 text-slate-400 hover:text-slate-200'
              }`}
              style={{
                backgroundColor:
                  hud.activeGrenadeType === 'flash' ? 'rgba(32, 39, 50, 0.92)' : 'rgba(12, 16, 22, 0.8)',
              }}
            >
              <span className="font-bold">FLASH</span>
              <span>×{hud.flashCount}</span>
            </button>
            <span className="text-[10px] font-mono-num text-slate-400 pl-1">
              [{kThrow}] [{kSwapG}]
            </span>
          </div>

          <div
            className="chamfer-panel px-4 py-3 border border-white/15 min-w-[244px]"
            style={{ backgroundColor: 'rgba(12, 16, 22, 0.86)' }}
          >
            <div className="flex items-center justify-between gap-4 mb-1">
              <span className="font-display text-sm font-bold text-[#eef2f6] tracking-wide">
                {activeSpec.name}
              </span>
              <span className="text-[10px] font-mono-num text-[#e08a2e] uppercase">
                {activeWeapon.fireMode} {activeSpec.fireModes.length > 1 ? `[${kMode}]` : ''}
              </span>
            </div>
            <div
              data-testid="hud-weapon-mods"
              className="text-[9px] font-mono-num text-slate-400 tracking-wider uppercase mb-1.5"
            >
              {opticTag} · {barrelTag} · {magTag}
            </div>

            {/* Visual Magazine Bullet Pips */}
            <div
              className="flex items-center gap-[2px] h-2.5 mb-2"
              aria-label={`${activeWeapon.mag} of ${scaledMagCap} rounds loaded`}
            >
              {Array.from({ length: magPipTotal }, (_, idx) => {
                const isLit = idx < magPipsLit;
                return (
                  <div
                    key={idx}
                    className={`flex-1 h-full transition-colors duration-75 ${
                      isLit
                        ? activeWeapon.mag === 0
                          ? 'bg-red-500'
                          : isLowAmmo
                            ? 'bg-red-400'
                            : 'bg-[#e08a2e]'
                        : 'bg-slate-800/90'
                    }`}
                  />
                );
              })}
            </div>

            <div className="flex items-baseline justify-between gap-4">
              <span className="text-[11px] text-slate-400">
                {activeWeapon.mag === 0 && !hud.isReloading && activeWeapon.reserve > 0 ? (
                  <span className="text-red-400 font-mono-num font-bold">
                    RELOAD [{kReload}]
                  </span>
                ) : isLowAmmo && !hud.isReloading ? (
                  <span className="text-[#e08a2e] font-mono-num font-semibold">LOW AMMO</span>
                ) : (
                  activeSpec.category
                )}
              </span>
              <div className="font-mono-num">
                <span
                  className={`text-2xl font-bold ${
                    activeWeapon.mag === 0
                      ? 'text-red-400'
                      : isLowAmmo
                        ? 'text-[#e08a2e]'
                        : 'text-[#eef2f6]'
                  }`}
                >
                  {activeWeapon.mag}
                </span>
                <span className="text-sm text-slate-400 ml-1">/ {activeWeapon.reserve}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 pointer-events-auto">
            {hud.weapons.map((w, idx) => {
              const isSel = idx + 1 === hud.activeSlot;
              return (
                <button
                  key={w.id}
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onSelectWeapon(idx);
                  }}
                  aria-label={`Select weapon slot ${idx + 1}: ${WEAPON_SPECS[w.id].name}`}
                  className={`chamfer-sm px-2 py-1.5 border flex flex-col items-center gap-0.5 transition-colors cursor-pointer ${
                    isSel
                      ? 'border-[#e08a2e]/85 text-[#eef2f6]'
                      : 'border-white/12 text-slate-400 hover:text-slate-200'
                  }`}
                  style={{
                    backgroundColor: isSel ? 'rgba(32, 39, 50, 0.92)' : 'rgba(12, 16, 22, 0.8)',
                  }}
                >
                  <WeaponSilhouette id={w.id} active={isSel} />
                  <span className="text-[10px] font-mono-num">
                    [{slotLabels[idx]}] {w.mag}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
