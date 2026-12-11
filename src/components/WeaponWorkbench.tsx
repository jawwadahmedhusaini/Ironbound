import React, { useState } from 'react';
import type {
  BarrelModId,
  MagazineModId,
  OpticModId,
  WeaponId,
  WeaponLoadoutMap,
} from '../game/types';
import {
  BARREL_MODS,
  MAGAZINE_MODS,
  OPTIC_MODS,
  WEAPON_ORDER,
  WEAPON_SPECS,
  resolveModifiedWeaponSpec,
} from '../game/weapons';

export type WeaponModSlot = 'optic' | 'barrel' | 'magazine';

interface WeaponWorkbenchProps {
  weaponMods: WeaponLoadoutMap;
  onChangeMod: (
    weaponId: WeaponId,
    slot: WeaponModSlot,
    modId: OpticModId | BarrelModId | MagazineModId,
  ) => void;
  compact?: boolean;
}

export const WeaponWorkbench: React.FC<WeaponWorkbenchProps> = ({
  weaponMods,
  onChangeMod,
  compact = false,
}) => {
  const [selectedWeapon, setSelectedWeapon] = useState<WeaponId>('ar');
  const spec = resolveModifiedWeaponSpec(selectedWeapon, weaponMods);

  return (
    <div data-testid="weapon-workbench" className="space-y-3">
      {/* Weapon Selector Tabs */}
      <div className="grid grid-cols-5 gap-1 p-1 bg-[#0c1016] border border-white/12">
        {WEAPON_ORDER.map((wId, idx) => {
          const isSel = selectedWeapon === wId;
          const base = WEAPON_SPECS[wId];
          return (
            <button
              key={wId}
              type="button"
              data-testid={`workbench-weapon-${wId}`}
              onClick={() => setSelectedWeapon(wId)}
              className={`py-1.5 px-1.5 text-[10px] sm:text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer truncate ${
                isSel ? 'bg-[#e08a2e] text-[#0c1016]' : 'text-slate-300 hover:text-white'
              }`}
            >
              {idx + 1} · {base.id.toUpperCase()}
            </button>
          );
        })}
      </div>

      {/* Selected Weapon Identity & Live Modified Telemetry */}
      <div className="chamfer-sm p-3 bg-[#0c1016] border border-white/12">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
          <div>
            <div className="font-display text-sm sm:text-base font-bold text-[#eef2f6]">
              {spec.name}
            </div>
            <div className="text-[11px] font-mono-num text-slate-400">{spec.role}</div>
          </div>
          <span className="px-2 py-0.5 bg-[#18202c] border border-white/15 text-[10px] font-mono-num font-bold text-[#38bdf8] uppercase">
            {spec.suppressed ? 'SUPPRESSED · 15m REPORT' : `ALERT ${spec.aiAlertRadius}m`}
          </span>
        </div>

        <div className="grid grid-cols-5 gap-1.5 text-center text-[10px] font-mono-num">
          <div className="p-1.5 bg-[#131922] border border-white/8">
            <div className="text-slate-400 text-[9px]">DMG</div>
            <div className="text-[#eef2f6] font-bold">
              {spec.damage}
              {spec.pelletCount > 1 ? `×${spec.pelletCount}` : ''}
            </div>
          </div>
          <div className="p-1.5 bg-[#131922] border border-white/8">
            <div className="text-slate-400 text-[9px]">MAG</div>
            <div className="text-[#e08a2e] font-bold">
              {spec.magSize}/{spec.reserveMax}
            </div>
          </div>
          <div className="p-1.5 bg-[#131922] border border-white/8">
            <div className="text-slate-400 text-[9px]">RELOAD</div>
            <div className="text-[#eef2f6] font-bold">{spec.reloadTime.toFixed(2)}s</div>
          </div>
          <div className="p-1.5 bg-[#131922] border border-white/8">
            <div className="text-slate-400 text-[9px]">ADS FOV</div>
            <div className="text-[#38bdf8] font-bold">{spec.adsFov}°</div>
          </div>
          <div className="p-1.5 bg-[#131922] border border-white/8">
            <div className="text-slate-400 text-[9px]">RECOIL</div>
            <div className="text-[#eef2f6] font-bold">{(spec.recoilPitch * 100).toFixed(1)}</div>
          </div>
        </div>
      </div>

      {/* Attachment Slots Grid */}
      <div className={compact ? 'space-y-2.5' : 'space-y-3'}>
        {/* 1. Optic Slot */}
        <div>
          <div className="text-[10px] font-mono-num font-bold uppercase tracking-widest text-slate-400 mb-1">
            Optic Sight
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {OPTIC_MODS.map((mod) => {
              const active = spec.mods.optic === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`mod-optic-${mod.id}`}
                  onClick={() => onChangeMod(selectedWeapon, 'optic', mod.id)}
                  className={`chamfer-sm p-2 border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1a2433] border-[#e08a2e] text-[#eef2f6]'
                      : 'bg-[#0c1016] border-white/12 text-slate-300 hover:border-white/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] font-mono-num font-bold">
                    <span>{mod.label}</span>
                    {active && <span className="text-[#e08a2e] text-[9px]">ON</span>}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">
                    {mod.summary}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 2. Barrel Slot */}
        <div>
          <div className="text-[10px] font-mono-num font-bold uppercase tracking-widest text-slate-400 mb-1">
            Muzzle &amp; Barrel
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {BARREL_MODS.map((mod) => {
              const active = spec.mods.barrel === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`mod-barrel-${mod.id}`}
                  onClick={() => onChangeMod(selectedWeapon, 'barrel', mod.id)}
                  className={`chamfer-sm p-2 border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1a2433] border-[#e08a2e] text-[#eef2f6]'
                      : 'bg-[#0c1016] border-white/12 text-slate-300 hover:border-white/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] font-mono-num font-bold">
                    <span>{mod.label}</span>
                    {active && <span className="text-[#e08a2e] text-[9px]">ON</span>}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">
                    {mod.summary}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. Magazine Slot */}
        <div>
          <div className="text-[10px] font-mono-num font-bold uppercase tracking-widest text-slate-400 mb-1">
            Magazine Feed
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {MAGAZINE_MODS.map((mod) => {
              const active = spec.mods.magazine === mod.id;
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`mod-magazine-${mod.id}`}
                  onClick={() => onChangeMod(selectedWeapon, 'magazine', mod.id)}
                  className={`chamfer-sm p-2 border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#1a2433] border-[#e08a2e] text-[#eef2f6]'
                      : 'bg-[#0c1016] border-white/12 text-slate-300 hover:border-white/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 text-[11px] font-mono-num font-bold">
                    <span>{mod.label}</span>
                    {active && <span className="text-[#e08a2e] text-[9px]">ON</span>}
                  </div>
                  <div className="text-[10px] text-slate-400 mt-0.5 leading-tight">
                    {mod.summary}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
