import React, { useEffect, useRef, useState } from 'react';
import {
  QUARTERMASTER_CATALOG,
  getQuartermasterItemCost,
} from '../game/holdoutDirector';
import type {
  BarrelModId,
  MagazineModId,
  MapId,
  OpticModId,
  PerkId,
  QuartermasterItemId,
  WeaponId,
  WeaponLoadoutMap,
  WeaponUpgradeState,
} from '../game/types';
import { createDefaultWeaponMods } from '../game/weapons';
import { WeaponWorkbench, type WeaponModSlot } from './WeaponWorkbench';

interface QuartermasterModalProps {
  mapId?: MapId;
  credits: number;
  wave: number;
  maxWaves: number;
  waveState: 'combat' | 'intermission';
  waveCountdownSec: number;
  health: number;
  maxHealth: number;
  armor: number;
  maxArmor: number;
  upgrades: WeaponUpgradeState;
  perks: PerkId[];
  weaponMods?: WeaponLoadoutMap;
  onUpdateWeaponMod?: (
    weaponId: WeaponId,
    slot: WeaponModSlot,
    modId: OpticModId | BarrelModId | MagazineModId,
  ) => void;
  onPurchase: (itemId: QuartermasterItemId) => void;
  onClose: () => void;
  onSkipIntermission: () => void;
}

export const QuartermasterModal: React.FC<QuartermasterModalProps> = ({
  mapId = 'sector_09',
  credits,
  wave,
  maxWaves,
  waveState,
  waveCountdownSec,
  health,
  maxHealth,
  armor,
  maxArmor,
  upgrades,
  perks,
  weaponMods,
  onUpdateWeaponMod,
  onPurchase,
  onClose,
  onSkipIntermission,
}) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [activeTab, setActiveTab] = useState<'armory' | 'workbench'>('armory');
  const resolvedMods = weaponMods ?? createDefaultWeaponMods();

  useEffect(() => {
    closeBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const supplies = QUARTERMASTER_CATALOG.filter((item) => item.category === 'supply');
  const upgradeItems = QUARTERMASTER_CATALOG.filter((item) => item.category === 'upgrade');
  const perkItems = QUARTERMASTER_CATALOG.filter((item) => item.category === 'perk');

  const getTierForUpgrade = (id: QuartermasterItemId): number => {
    if (id === 'upgrade_damage') return upgrades.damageTier;
    if (id === 'upgrade_reload') return upgrades.reloadTier;
    if (id === 'upgrade_mag') return upgrades.magTier;
    return 0;
  };

  return (
    <div
      data-testid="quartermaster-modal"
      className="fixed inset-0 z-30 flex items-center justify-center p-3 sm:p-4 tactical-fade-in"
      style={{ backgroundColor: 'rgba(8, 11, 16, 0.84)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quartermaster-heading"
        className="w-full max-w-3xl max-h-[92dvh] overflow-y-auto chamfer-panel border border-white/18 p-4 sm:p-5 shadow-2xl tactical-panel-enter"
        style={{ backgroundColor: '#131922' }}
      >
        <div className="h-1 w-full hazard-stripe border border-[#e08a2e]/30 mb-3" />

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 mb-3 pb-2.5 border-b border-white/10">
          <div>
            <div className="text-[10px] font-mono-num font-bold tracking-widest text-[#e08a2e] uppercase">
              {mapId === 'karachi_old_city' ? 'Empress Market Forward Armory' : 'Sector 09 Forward Armory'} · Wave {String(wave).padStart(2, '0')}/{maxWaves}
            </div>
            <h2 id="quartermaster-heading" className="font-display text-xl sm:text-2xl font-bold text-[#eef2f6]">
              Quartermaster Requisition
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            {waveState === 'intermission' && (
              <div className="chamfer-sm px-2.5 py-1 border border-[#38bdf8]/45 bg-[#38bdf8]/12 text-[11px] font-mono-num text-[#38bdf8]">
                NEXT WAVE: {Math.max(1, Math.ceil(waveCountdownSec))}s
              </div>
            )}
            <div className="chamfer-sm px-3 py-1 border border-[#e08a2e]/60 bg-[#e08a2e]/15 text-right">
              <div className="text-[9px] font-mono-num uppercase tracking-wider text-slate-300">
                Available Credits
              </div>
              <div
                data-testid="quartermaster-credits"
                className="font-mono-num text-base sm:text-lg font-bold text-[#e08a2e] leading-tight"
              >
                {credits} CR
              </div>
            </div>
          </div>
        </div>

        {/* Operator Vitals Strip */}
        <div className="grid grid-cols-2 gap-2 mb-3">
          <div className="px-2.5 py-1.5 bg-[#0c1016] border border-white/10 flex items-center justify-between text-[11px] font-mono-num">
            <span className="text-slate-400">OPERATOR HP</span>
            <span className="font-bold text-emerald-400">
              {health} / {maxHealth}
            </span>
          </div>
          <div className="px-2.5 py-1.5 bg-[#0c1016] border border-white/10 flex items-center justify-between text-[11px] font-mono-num">
            <span className="text-slate-400">BALLISTIC ARMOR</span>
            <span className="font-bold text-[#38bdf8]">
              {armor} / {maxArmor}
            </span>
          </div>
        </div>

        {/* Tab Switcher: Armory Requisition vs Weapon Workbench */}
        {onUpdateWeaponMod && (
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-[#0c1016] border border-white/12 mb-3">
            <button
              type="button"
              data-testid="qm-tab-armory"
              onClick={() => setActiveTab('armory')}
              className={`py-1.5 px-3 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === 'armory'
                  ? 'bg-[#e08a2e] text-[#0c1016]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Armory Requisition
            </button>
            <button
              type="button"
              data-testid="qm-tab-workbench"
              onClick={() => setActiveTab('workbench')}
              className={`py-1.5 px-3 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer ${
                activeTab === 'workbench'
                  ? 'bg-[#38bdf8] text-[#0c1016]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Weapon Workbench
            </button>
          </div>
        )}

        {activeTab === 'workbench' && onUpdateWeaponMod ? (
          <div className="mb-3.5">
            <WeaponWorkbench
              weaponMods={resolvedMods}
              onChangeMod={onUpdateWeaponMod}
              compact
            />
          </div>
        ) : (
          <>
            {/* Category 1: Field Resupply */}
            <div className="mb-3">
              <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-slate-400 mb-1.5">
                01 // Field Resupply
              </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {supplies.map((item) => {
              const cost = getQuartermasterItemCost(item.id, upgrades);
              const atCap =
                (item.id === 'armor_plate' && armor >= maxArmor) ||
                (item.id === 'medkit' && health >= maxHealth);
              const canBuy = credits >= cost && !atCap;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`qm-buy-${item.id}`}
                  disabled={!canBuy}
                  onClick={() => onPurchase(item.id)}
                  className={`chamfer-sm p-2.5 border text-left transition-colors flex flex-col justify-between gap-1 ${
                    canBuy
                      ? 'bg-[#0c1016] border-white/15 hover:border-[#e08a2e]/75 cursor-pointer'
                      : 'bg-[#0c1016]/55 border-white/8 opacity-55 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-display text-xs sm:text-sm font-bold text-[#eef2f6]">
                      {item.name}
                    </span>
                    <span
                      className={`font-mono-num text-[11px] font-bold shrink-0 ${
                        atCap ? 'text-emerald-400' : credits >= cost ? 'text-[#e08a2e]' : 'text-red-400'
                      }`}
                    >
                      {atCap ? 'FULL' : `${cost} CR`}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">{item.description}</p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Category 2: Ballistic Upgrades */}
        <div className="mb-3">
          <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-slate-400 mb-1.5">
            02 // Ballistic Weapon Upgrades (T1–T3)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {upgradeItems.map((item) => {
              const tier = getTierForUpgrade(item.id);
              const maxTier = item.maxTier ?? 3;
              const isMaxed = tier >= maxTier;
              const cost = getQuartermasterItemCost(item.id, upgrades);
              const canBuy = !isMaxed && credits >= cost;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`qm-buy-${item.id}`}
                  disabled={!canBuy}
                  onClick={() => onPurchase(item.id)}
                  className={`chamfer-sm p-2.5 border text-left transition-colors flex flex-col justify-between gap-1.5 ${
                    canBuy
                      ? 'bg-[#0c1016] border-white/15 hover:border-[#38bdf8]/75 cursor-pointer'
                      : 'bg-[#0c1016]/55 border-white/8 opacity-65 cursor-not-allowed'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-0.5">
                      <span className="font-display text-xs font-bold text-[#eef2f6] leading-tight">
                        {item.name}
                      </span>
                      <span
                        className={`font-mono-num text-[11px] font-bold shrink-0 ${
                          isMaxed ? 'text-emerald-400' : credits >= cost ? 'text-[#e08a2e]' : 'text-red-400'
                        }`}
                      >
                        {isMaxed ? 'MAX' : `${cost} CR`}
                      </span>
                    </div>
                    <p className="text-[10px] text-slate-400 leading-snug">{item.description}</p>
                  </div>

                  <div className="flex items-center gap-1 pt-0.5">
                    {Array.from({ length: maxTier }, (_, idx) => (
                      <div
                        key={idx}
                        className={`h-1 flex-1 ${
                          idx < tier ? 'bg-[#38bdf8]' : 'bg-slate-800'
                        }`}
                      />
                    ))}
                    <span className="ml-1 text-[9px] font-mono-num text-slate-300">
                      T{tier}/{maxTier}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Category 3: Tactical Perks */}
        <div className="mb-3.5">
          <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-slate-400 mb-1.5">
            03 // Operator Combat Perks
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {perkItems.map((item) => {
              const owned = item.perkId ? perks.includes(item.perkId) : false;
              const cost = getQuartermasterItemCost(item.id, upgrades);
              const canBuy = !owned && credits >= cost;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`qm-buy-${item.id}`}
                  disabled={!canBuy}
                  onClick={() => onPurchase(item.id)}
                  className={`chamfer-sm p-2.5 border text-left transition-colors flex flex-col justify-between gap-1 ${
                    owned
                      ? 'bg-[#0f1d28] border-[#38bdf8]/55 cursor-default'
                      : canBuy
                        ? 'bg-[#0c1016] border-white/15 hover:border-[#e08a2e]/75 cursor-pointer'
                        : 'bg-[#0c1016]/55 border-white/8 opacity-55 cursor-not-allowed'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-display text-xs sm:text-sm font-bold text-[#eef2f6]">
                      {item.name}
                    </span>
                    <span
                      className={`font-mono-num text-[11px] font-bold shrink-0 ${
                        owned ? 'text-[#38bdf8]' : credits >= cost ? 'text-[#e08a2e]' : 'text-red-400'
                      }`}
                    >
                      {owned ? 'EQUIPPED' : `${cost} CR`}
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">{item.description}</p>
                </button>
              );
            })}
            </div>
            </div>
          </>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 border-t border-white/10">
          {waveState === 'intermission' && (
            <button
              type="button"
              data-testid="qm-skip-wave-btn"
              onClick={onSkipIntermission}
              className="chamfer-sm px-3.5 py-2 border border-[#38bdf8]/55 bg-[#38bdf8]/15 hover:bg-[#38bdf8]/25 text-[#38bdf8] text-xs font-mono-num font-bold uppercase tracking-wider cursor-pointer"
            >
              Deploy Wave {wave + 1} Now [N]
            </button>
          )}
          <button
            ref={closeBtnRef}
            type="button"
            data-testid="qm-resume-btn"
            onClick={onClose}
            className="chamfer-cta px-5 py-2 bg-[#e08a2e] hover:bg-[#ef983b] text-[#0c1016] font-display font-bold text-xs sm:text-sm tracking-wider uppercase cursor-pointer"
          >
            Resume Combat [ESC]
          </button>
        </div>
      </div>
    </div>
  );
};
