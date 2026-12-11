import React, { useEffect, useState } from 'react';
import { resolveHitmarkerStyle } from '../game/accessibility';
import {
  DEFAULT_KEYBINDS,
  KEYBIND_DESCRIPTORS,
  formatKeyCodeLabel,
  rebindActionKey,
  type BindableAction,
} from '../game/inputConfig';
import { DEFAULT_AUDIO_BUS_VOLUMES } from '../game/audioMath';
import { ASSET_LICENSE_REGISTER, KARACHI_OSM_ATTRIBUTION } from '../game/karachiOsmData';
import type { AudioBusVolumes, ColorBlindMode, GameSettings } from '../game/types';

interface PauseModalProps {
  mode?: 'paused' | 'title';
  settings: GameSettings;
  isTouchLayout: boolean;
  gamepadConnected: boolean;
  onToggleTouchLayout: (enabled: boolean) => void;
  onUpdateSettings: (partial: Partial<GameSettings>) => void;
  onRebindingChange?: (active: boolean) => void;
  onResume: () => void;
  onRestart: () => void;
  onTitle: () => void;
}

type ModalTab = 'deployment' | 'audio' | 'accessibility' | 'controls';

const COLOR_BLIND_OPTIONS: { id: ColorBlindMode; label: string }[] = [
  { id: 'off', label: 'Off' },
  { id: 'deuteranopia', label: 'Deuteranopia' },
  { id: 'protanopia', label: 'Protanopia' },
  { id: 'tritanopia', label: 'Tritanopia' },
];

export const PauseModal: React.FC<PauseModalProps> = ({
  mode = 'paused',
  settings,
  isTouchLayout,
  gamepadConnected,
  onToggleTouchLayout,
  onUpdateSettings,
  onRebindingChange,
  onResume,
  onRestart,
  onTitle,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>(mode === 'title' ? 'controls' : 'deployment');
  const [capturingAction, setCapturingAction] = useState<BindableAction | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false,
  );

  const keybinds = settings.keybinds ?? DEFAULT_KEYBINDS;

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    onRebindingChange?.(capturingAction !== null);
    return () => {
      onRebindingChange?.(false);
    };
  }, [capturingAction, onRebindingChange]);

  useEffect(() => {
    if (!capturingAction) return;
    const handleCapture = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        setCapturingAction(null);
        return;
      }
      const nextBinds = rebindActionKey(keybinds, capturingAction, e.code);
      onUpdateSettings({ keybinds: nextBinds });
      setCapturingAction(null);
    };
    window.addEventListener('keydown', handleCapture, { capture: true });
    return () => window.removeEventListener('keydown', handleCapture, { capture: true });
  }, [capturingAction, keybinds, onUpdateSettings]);

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen denial inside sandboxed iframes
    }
  };

  const handleResetKeybinds = () => {
    setCapturingAction(null);
    onUpdateSettings({ keybinds: { ...DEFAULT_KEYBINDS } });
  };

  return (
    <div
      className="fixed inset-0 z-30 flex items-center justify-center p-4 tactical-scanlines tactical-fade-in"
      style={{ backgroundColor: 'rgba(8, 11, 16, 0.82)' }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-heading"
        className="w-full max-w-xl max-h-[92dvh] flex flex-col chamfer-panel border border-white/15 p-4 sm:p-6 shadow-2xl tactical-panel-enter"
        style={{ backgroundColor: '#131922' }}
      >
        <div className="h-1.5 w-full hazard-stripe border border-[#e08a2e]/25 mb-3 shrink-0" />

        <div className="flex items-start justify-between gap-4 mb-3 shrink-0">
          <div>
            <div className="text-[10px] font-mono-num tracking-[0.2em] text-[#e08a2e] uppercase">
              {mode === 'title' ? 'Pre-Deployment Configuration' : 'Tactical Command Hold'}
            </div>
            <h2
              id="pause-heading"
              className="font-display text-xl sm:text-2xl font-bold text-[#eef2f6] tracking-wide uppercase"
            >
              {mode === 'title' ? 'System & Keybinds' : 'Mission Paused'}
            </h2>
          </div>
          <span
            className={`chamfer-sm px-2 py-1 text-[10px] font-mono-num font-bold uppercase border ${
              gamepadConnected
                ? 'border-[#38bdf8]/60 bg-[#38bdf8]/15 text-[#38bdf8]'
                : 'border-white/15 bg-[#0c1016] text-slate-400'
            }`}
          >
            {gamepadConnected ? 'Gamepad Ready' : 'KB / Mouse'}
          </span>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-[#0c1016] border border-white/12 mb-4 shrink-0">
          <button
            type="button"
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('deployment');
            }}
            className={`py-1.5 px-2 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'deployment'
                ? 'bg-[#e08a2e] text-[#0c1016]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Deployment
          </button>
          <button
            type="button"
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('audio');
            }}
            className={`py-1.5 px-2 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'audio'
                ? 'bg-[#e08a2e] text-[#0c1016]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Audio &amp; Optics
          </button>
          <button
            type="button"
            data-testid="tab-accessibility"
            onClick={() => {
              setCapturingAction(null);
              setActiveTab('accessibility');
            }}
            className={`py-1.5 px-2 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'accessibility'
                ? 'bg-[#e08a2e] text-[#0c1016]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Accessibility
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('controls')}
            className={`py-1.5 px-2 text-[11px] font-mono-num font-bold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap ${
              activeTab === 'controls'
                ? 'bg-[#e08a2e] text-[#0c1016]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            Controls
          </button>
        </div>

        {/* Scrollable Tab Body */}
        <div className="flex-1 overflow-y-auto pr-1 space-y-3.5 mb-4">
          {activeTab === 'deployment' && (
            <>
              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-200">Camera Perspective</span>
                <div className="inline-flex p-0.5 bg-[#0c1016] border border-white/12">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ perspective: 'fps' })}
                    className={`px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      settings.perspective === 'fps'
                        ? 'bg-[#e08a2e] text-[#0c1016]'
                        : 'text-slate-300'
                    }`}
                  >
                    FPS
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ perspective: 'tps' })}
                    className={`px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      settings.perspective === 'tps'
                        ? 'bg-[#e08a2e] text-[#0c1016]'
                        : 'text-slate-300'
                    }`}
                  >
                    TPS
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4">
                <span className="text-sm text-slate-200">Mission Difficulty</span>
                <div className="inline-flex p-0.5 bg-[#0c1016] border border-white/12">
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ difficulty: 'standard' })}
                    className={`px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      settings.difficulty === 'standard'
                        ? 'bg-[#38bdf8] text-[#0c1016]'
                        : 'text-slate-300'
                    }`}
                  >
                    Standard
                  </button>
                  <button
                    type="button"
                    onClick={() => onUpdateSettings({ difficulty: 'veteran' })}
                    className={`px-3 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                      settings.difficulty === 'veteran'
                        ? 'bg-red-500 text-[#eef2f6]'
                        : 'text-slate-300'
                    }`}
                  >
                    Veteran
                  </button>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-4">
                  <span className="text-sm text-slate-200">Graphics Quality</span>
                  <div className="inline-flex p-0.5 bg-[#0c1016] border border-white/12">
                    <button
                      type="button"
                      data-testid="quality-balanced-btn"
                      onClick={() => onUpdateSettings({ quality: 'balanced' })}
                      className={`px-2.5 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        settings.quality === 'balanced'
                          ? 'bg-[#e08a2e] text-[#0c1016]'
                          : 'text-slate-300'
                      }`}
                    >
                      Balanced
                    </button>
                    <button
                      type="button"
                      data-testid="quality-ultra-btn"
                      onClick={() => onUpdateSettings({ quality: 'ultra' })}
                      className={`px-2.5 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        settings.quality === 'ultra'
                          ? 'bg-[#e08a2e] text-[#0c1016]'
                          : 'text-slate-300'
                      }`}
                    >
                      Ultra
                    </button>
                    <button
                      type="button"
                      data-testid="quality-cinematic-btn"
                      onClick={() => onUpdateSettings({ quality: 'cinematic' })}
                      className={`px-2.5 py-1 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                        settings.quality === 'cinematic'
                          ? 'bg-[#e08a2e] text-[#0c1016]'
                          : 'text-slate-300'
                      }`}
                    >
                      Cinematic
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-[11px] font-mono-num text-slate-400">
                  {settings.quality === 'cinematic'
                    ? 'Full 16-sample GTAO, warm dusk bloom, soft PCF shadows & peak IBL'
                    : settings.quality === 'ultra'
                      ? 'Real-time shadows, HDR bloom, 12-sample GTAO & adaptive DPR scaling'
                      : 'Fast DPR-scaled frame pacing tuned for high FPS & integrated GPUs'}
                </p>
              </div>

              <div className="flex items-center justify-between gap-4 pt-1 border-t border-white/10">
                <span className="text-sm text-slate-200">Display Mode</span>
                <button
                  type="button"
                  onClick={handleToggleFullscreen}
                  className="chamfer-sm px-3 py-1.5 border border-white/18 bg-[#0c1016] hover:border-[#38bdf8]/65 text-xs font-mono-num font-semibold text-slate-200 cursor-pointer"
                >
                  {isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
                </button>
              </div>

              <label className="flex items-center justify-between text-sm text-slate-200 cursor-pointer">
                <span>On-Screen Touch Controls</span>
                <input
                  type="checkbox"
                  checked={isTouchLayout}
                  onChange={(e) => onToggleTouchLayout(e.target.checked)}
                  className="w-4 h-4 accent-[#e08a2e] cursor-pointer"
                />
              </label>

              <div
                data-testid="map-attribution-panel"
                className="pt-2.5 border-t border-white/10 space-y-2"
              >
                <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-[#e08a2e]">
                  Map Data &amp; Asset Provenance
                </div>
                <p className="text-[11px] text-slate-400 leading-snug">{KARACHI_OSM_ATTRIBUTION}</p>
                <div role="list" className="space-y-1.5">
                  {ASSET_LICENSE_REGISTER.map((rec) => (
                    <div
                      key={rec.id}
                      role="listitem"
                      className="px-2.5 py-1.5 bg-[#0c1016] border border-white/10 text-[10px] font-mono-num"
                    >
                      <div className="flex items-center justify-between gap-2 text-slate-200 font-semibold">
                        <span className="truncate">{rec.assetName}</span>
                        <span className="text-[#38bdf8] shrink-0">{rec.license}</span>
                      </div>
                      <div className="text-slate-400 truncate">{rec.source}</div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          {activeTab === 'audio' && (
            <>
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="sens-slider" className="text-slate-300">
                    Aim Sensitivity
                  </label>
                  <span className="font-mono-num text-[#e08a2e]">
                    {settings.sensitivity.toFixed(2)}x
                  </span>
                </div>
                <input
                  id="sens-slider"
                  type="range"
                  min="0.3"
                  max="2.5"
                  step="0.05"
                  value={settings.sensitivity}
                  onChange={(e) => onUpdateSettings({ sensitivity: parseFloat(e.target.value) })}
                  className="w-full tactical-range cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="fov-slider" className="text-slate-300">
                    Field of View (FOV)
                  </label>
                  <span className="font-mono-num text-[#e08a2e]">{Math.round(settings.fov)}°</span>
                </div>
                <input
                  id="fov-slider"
                  type="range"
                  min="65"
                  max="105"
                  step="1"
                  value={settings.fov}
                  onChange={(e) => onUpdateSettings({ fov: parseFloat(e.target.value) })}
                  className="w-full tactical-range cursor-pointer"
                />
              </div>

              <div className="flex items-center justify-between gap-4 pt-1 border-t border-white/10">
                <div>
                  <div className="text-sm text-slate-200">Mute All Audio</div>
                  <div className="text-[11px] text-slate-400">
                    Silences master output across all combat, ambient, UI, and music buses
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="toggle-audio-mute"
                  aria-label="Mute All Audio"
                  checked={Boolean(settings.muted)}
                  onChange={(e) => onUpdateSettings({ muted: e.target.checked })}
                  className="w-4 h-4 accent-[#e08a2e] cursor-pointer shrink-0"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="vol-slider" className="text-slate-300">
                    Master Audio Volume
                  </label>
                  <span className="font-mono-num text-[#e08a2e]">
                    {Math.round(settings.volume * 100)}%
                  </span>
                </div>
                <input
                  id="vol-slider"
                  data-testid="master-vol-slider"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.volume}
                  onChange={(e) => onUpdateSettings({ volume: parseFloat(e.target.value) })}
                  className="w-full tactical-range cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <label htmlFor="sfx-vol-slider" className="text-slate-300">
                      SFX Volume
                    </label>
                    <span className="font-mono-num text-[#e08a2e]">
                      {Math.round(settings.sfxVolume * 100)}%
                    </span>
                  </div>
                  <input
                    id="sfx-vol-slider"
                    data-testid="sfx-vol-slider"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={settings.sfxVolume}
                    onChange={(e) => onUpdateSettings({ sfxVolume: parseFloat(e.target.value) })}
                    className="w-full tactical-range cursor-pointer"
                  />
                </div>
                <div>
                  <div className="flex justify-between text-xs mb-1">
                    <label htmlFor="music-vol-slider" className="text-slate-300">
                      Music Volume
                    </label>
                    <span className="font-mono-num text-[#e08a2e]">
                      {Math.round(settings.musicVolume * 100)}%
                    </span>
                  </div>
                  <input
                    id="music-vol-slider"
                    data-testid="music-vol-slider"
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={settings.musicVolume}
                    onChange={(e) => onUpdateSettings({ musicVolume: parseFloat(e.target.value) })}
                    className="w-full tactical-range cursor-pointer"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-white/10 space-y-2.5">
                <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-[#e08a2e]">
                  Audio Bus Mixer
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3 gap-y-2">
                  {(
                    [
                      ['weapons', 'Weapons'],
                      ['playerFoley', 'Player Foley'],
                      ['environment', 'Environment'],
                      ['combatFx', 'Combat FX'],
                      ['ui', 'UI Feedback'],
                    ] as [keyof AudioBusVolumes, string][]
                  ).map(([busKey, label]) => {
                    const busVal =
                      settings.audioBusVolumes?.[busKey] ?? DEFAULT_AUDIO_BUS_VOLUMES[busKey];
                    return (
                      <div key={busKey}>
                        <div className="flex justify-between text-[11px] mb-0.5">
                          <label htmlFor={`bus-slider-${busKey}`} className="text-slate-300">
                            {label}
                          </label>
                          <span className="font-mono-num text-[#e08a2e]">
                            {Math.round(busVal * 100)}%
                          </span>
                        </div>
                        <input
                          id={`bus-slider-${busKey}`}
                          data-testid={`bus-slider-${busKey}`}
                          type="range"
                          min="0"
                          max="1"
                          step="0.05"
                          value={busVal}
                          onChange={(e) =>
                            onUpdateSettings({
                              audioBusVolumes: {
                                ...DEFAULT_AUDIO_BUS_VOLUMES,
                                ...settings.audioBusVolumes,
                                [busKey]: parseFloat(e.target.value),
                              },
                            })
                          }
                          className="w-full tactical-range cursor-pointer"
                        />
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-white/10 space-y-2">
                <div className="text-[10px] font-mono-num font-bold tracking-widest uppercase text-[#e08a2e]">
                  Optional Comfort Effects (Off by Default)
                </div>
                <label className="flex items-center justify-between gap-4 text-sm text-slate-200 cursor-pointer">
                  <div>
                    <div>Suppression Ear-Ringing (3.9 kHz)</div>
                    <div className="text-[11px] text-slate-400">
                      Adds optional high-frequency tone during heavy suppression (low-pass muffling remains active)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-suppression-tinnitus"
                    checked={Boolean(settings.suppressionTinnitusEnabled)}
                    onChange={(e) =>
                      onUpdateSettings({ suppressionTinnitusEnabled: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#e08a2e] cursor-pointer shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 text-sm text-slate-200 cursor-pointer">
                  <div>
                    <div>Flashbang High-Pitch Ringing</div>
                    <div className="text-[11px] text-slate-400">
                      Adds optional post-detonation ringing tone on close M84 stun blasts
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    data-testid="toggle-flashbang-ring"
                    checked={Boolean(settings.flashbangRingEnabled)}
                    onChange={(e) => onUpdateSettings({ flashbangRingEnabled: e.target.checked })}
                    className="w-4 h-4 accent-[#e08a2e] cursor-pointer shrink-0"
                  />
                </label>

                {(settings.suppressionTinnitusEnabled || settings.flashbangRingEnabled) && (
                  <div>
                    <div className="flex justify-between text-xs mb-1">
                      <label htmlFor="tinnitus-vol-slider" className="text-slate-300">
                        Optional Tinnitus Tone Level
                      </label>
                      <span className="font-mono-num text-[#e08a2e]">
                        {Math.round(
                          (settings.audioBusVolumes?.tinnitus ??
                            DEFAULT_AUDIO_BUS_VOLUMES.tinnitus) * 100,
                        )}
                        %
                      </span>
                    </div>
                    <input
                      id="tinnitus-vol-slider"
                      data-testid="tinnitus-vol-slider"
                      type="range"
                      min="0"
                      max="1"
                      step="0.05"
                      value={
                        settings.audioBusVolumes?.tinnitus ?? DEFAULT_AUDIO_BUS_VOLUMES.tinnitus
                      }
                      onChange={(e) =>
                        onUpdateSettings({
                          audioBusVolumes: {
                            ...DEFAULT_AUDIO_BUS_VOLUMES,
                            ...settings.audioBusVolumes,
                            tinnitus: parseFloat(e.target.value),
                          },
                        })
                      }
                      className="w-full tactical-range cursor-pointer"
                    />
                  </div>
                )}
              </div>

              <label className="flex items-center justify-between text-sm text-slate-200 cursor-pointer pt-1 border-t border-white/10">
                <span>Invert Vertical Aim</span>
                <input
                  type="checkbox"
                  checked={settings.invertY}
                  onChange={(e) => onUpdateSettings({ invertY: e.target.checked })}
                  className="w-4 h-4 accent-[#e08a2e] cursor-pointer"
                />
              </label>
            </>
          )}

          {activeTab === 'accessibility' && (
            <div className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-200 font-semibold">Color-Blind Mode</span>
                  <span className="font-mono-num text-[#e08a2e] uppercase">
                    {settings.colorBlindMode ?? 'off'}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 bg-[#0c1016] border border-white/12">
                  {COLOR_BLIND_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`cb-mode-${opt.id}`}
                      onClick={() => onUpdateSettings({ colorBlindMode: opt.id })}
                      className={`py-1.5 px-2 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        (settings.colorBlindMode ?? 'off') === opt.id
                          ? 'bg-[#e08a2e] text-[#0c1016]'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                {/* Shape + Palette Preview Swatches */}
                <div className="mt-2 grid grid-cols-4 gap-1.5 text-[10px] font-mono-num">
                  {(
                    [
                      ['body', 'BODY'],
                      ['head', 'HEAD'],
                      ['kill', 'KILL'],
                      ['armor_break', 'BREAK'],
                    ] as const
                  ).map(([kind, label]) => {
                    const style = resolveHitmarkerStyle(kind, settings.colorBlindMode ?? 'off');
                    return (
                      <div
                        key={kind}
                        className="flex items-center justify-center gap-1.5 py-1 px-1.5 bg-[#0c1016] border border-white/10"
                      >
                        <span
                          className="inline-block w-2.5 h-2.5 border border-white/25"
                          style={{ backgroundColor: style.color }}
                        />
                        <span className="text-slate-300">{label}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center justify-between gap-4 text-sm text-slate-200 cursor-pointer pt-1 border-t border-white/10">
                <div>
                  <div>High-Contrast Enemy Outlines</div>
                  <div className="text-[11px] text-slate-400">
                    Adds color-blind-safe emissive silhouettes on active hostiles
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="toggle-enemy-outlines"
                  checked={settings.enemyOutlines ?? false}
                  onChange={(e) => onUpdateSettings({ enemyOutlines: e.target.checked })}
                  className="w-4 h-4 accent-[#e08a2e] cursor-pointer shrink-0"
                />
              </label>

              <label className="flex items-center justify-between gap-4 text-sm text-slate-200 cursor-pointer">
                <div>
                  <div>Audio Cue Subtitles</div>
                  <div className="text-[11px] text-slate-400">
                    Directional captions for gunfire, grenades, reloads &amp; comms
                  </div>
                </div>
                <input
                  type="checkbox"
                  data-testid="toggle-subtitles"
                  checked={settings.subtitlesEnabled ?? true}
                  onChange={(e) => onUpdateSettings({ subtitlesEnabled: e.target.checked })}
                  className="w-4 h-4 accent-[#e08a2e] cursor-pointer shrink-0"
                />
              </label>

              <div className="pt-1 border-t border-white/10">
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="blood-slider" className="text-slate-300">
                    Blood &amp; Gore Intensity
                  </label>
                  <span className="font-mono-num text-[#e08a2e]">
                    {Math.round((settings.bloodIntensity ?? 1) * 100)}%
                  </span>
                </div>
                <input
                  id="blood-slider"
                  data-testid="blood-slider"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.bloodIntensity ?? 1}
                  onChange={(e) => onUpdateSettings({ bloodIntensity: parseFloat(e.target.value) })}
                  className="w-full tactical-range cursor-pointer"
                />
              </div>

              <div>
                <div className="flex justify-between text-xs mb-1">
                  <label htmlFor="shake-slider" className="text-slate-300">
                    Camera Shake &amp; Recoil Motion
                  </label>
                  <span className="font-mono-num text-[#e08a2e]">
                    {Math.round((settings.screenShakeScale ?? 1) * 100)}%
                  </span>
                </div>
                <input
                  id="shake-slider"
                  data-testid="shake-slider"
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={settings.screenShakeScale ?? 1}
                  onChange={(e) =>
                    onUpdateSettings({ screenShakeScale: parseFloat(e.target.value) })
                  }
                  className="w-full tactical-range cursor-pointer"
                />
              </div>
            </div>
          )}

          {activeTab === 'controls' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-4 px-2.5 py-2 bg-[#0c1016] border border-white/12">
                <div>
                  <div className="text-xs font-semibold text-slate-200">Crouch Behavior</div>
                  <div className="text-[10px] text-slate-400">
                    Sprint-sliding still triggers automatically when moving fast
                  </div>
                </div>
                <div className="inline-flex p-0.5 bg-[#131922] border border-white/15 shrink-0">
                  <button
                    type="button"
                    data-testid="crouch-mode-hold"
                    onClick={() => onUpdateSettings({ crouchMode: 'hold' })}
                    className={`px-3 py-1 text-xs font-mono-num font-bold uppercase cursor-pointer ${
                      (settings.crouchMode ?? 'hold') === 'hold'
                        ? 'bg-[#e08a2e] text-[#0c1016]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Hold
                  </button>
                  <button
                    type="button"
                    data-testid="crouch-mode-toggle"
                    onClick={() => onUpdateSettings({ crouchMode: 'toggle' })}
                    className={`px-3 py-1 text-xs font-mono-num font-bold uppercase cursor-pointer ${
                      settings.crouchMode === 'toggle'
                        ? 'bg-[#e08a2e] text-[#0c1016]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Toggle
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 p-2.5 bg-[#0c1016] border border-white/10">
                <div className="text-[11px] font-mono-num text-slate-300">
                  {capturingAction
                    ? 'PRESS ANY KEY TO BIND · ESC TO CANCEL'
                    : 'CLICK A KEYCAP TO REBIND · GAMEPAD TRIGGERS & STICKS SUPPORTED'}
                </div>
                <button
                  type="button"
                  onClick={handleResetKeybinds}
                  className="chamfer-sm px-2.5 py-1 border border-white/18 bg-[#1b2330] hover:border-[#e08a2e]/70 text-[10px] font-mono-num font-bold uppercase text-slate-200 cursor-pointer shrink-0"
                >
                  Reset
                </button>
              </div>

              <div className="space-y-1.5">
                {KEYBIND_DESCRIPTORS.map((desc) => {
                  const isCapturing = capturingAction === desc.action;
                  const keyLabel = formatKeyCodeLabel(keybinds[desc.action]);
                  return (
                    <div
                      key={desc.action}
                      className="flex items-center justify-between gap-3 px-2.5 py-1.5 bg-[#0c1016]/85 border border-white/8"
                    >
                      <span className="text-xs text-slate-200">{desc.label}</span>
                      <button
                        type="button"
                        data-testid={`rebind-${desc.action}`}
                        onClick={() => setCapturingAction(isCapturing ? null : desc.action)}
                        className={`chamfer-sm min-w-[78px] px-2.5 py-1 border text-[11px] font-mono-num font-bold uppercase tracking-wider cursor-pointer transition-colors ${
                          isCapturing
                            ? 'border-[#e08a2e] bg-[#e08a2e] text-[#0c1016] ring-2 ring-[#e08a2e]/45'
                            : 'border-white/20 bg-[#18202c] hover:border-[#38bdf8] text-[#eef2f6]'
                        }`}
                      >
                        {isCapturing ? 'PRESS KEY' : keyLabel}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        {mode === 'title' ? (
          <button
            type="button"
            onClick={onResume}
            className="chamfer-cta w-full py-2.5 px-4 bg-[#e08a2e] hover:bg-[#ef983b] text-[#0c1016] font-display font-bold text-sm tracking-wider uppercase cursor-pointer shrink-0"
          >
            Save &amp; Return to Hub
          </button>
        ) : (
          <div className="flex flex-col gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onResume}
              className="chamfer-cta w-full py-2.5 px-4 bg-[#e08a2e] hover:bg-[#ef983b] text-[#0c1016] font-display font-bold text-sm tracking-wider uppercase cursor-pointer"
            >
              Resume Mission
            </button>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onRestart}
                className="chamfer-sm py-2.5 px-4 border border-white/15 bg-[#1b2330] hover:bg-[#242e3f] text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Restart Mission
              </button>
              <button
                type="button"
                onClick={onTitle}
                className="chamfer-sm py-2.5 px-4 border border-white/15 bg-[#1b2330] hover:bg-[#242e3f] text-slate-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Exit to Title
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
