import type {
  AudioActiveSourceInfo,
  AudioAssetAuditEntry,
  AudioBusId,
  AudioBusVolumes,
  AudioDiagnosticSnapshot,
  AudioManifestReport,
  GamePhase,
  MapId,
  SurfaceMaterial,
  WeaponId,
} from './types';
import { resolveOptionalPublicAsset } from './duskAtmosphere';
import {
  AUDIO_BUS_ORDER,
  DEFAULT_AUDIO_BUS_VOLUMES,
  clamp01,
  computeDistanceLowpassHz,
  computeDoorwayPortalState,
  computeDynamicMusicMix,
  computeEffectiveBusGains,
  computeSpeedOfSoundDelaySec,
  computeSuppressionMuffleState,
  softClipAudioSample,
} from './audioMath';

export interface SpatialAudioTarget {
  x: number;
  y?: number;
  z: number;
  lx: number;
  ly?: number;
  lz: number;
  rx: number;
  rz: number;
  occlusionFactor?: number;
  listenerInWarehouse?: boolean;
  sourceInWarehouse?: boolean;
  openDoorRatio?: number;
  courtyardSend?: number;
  warehouseSend?: number;
}

export type AudioBufferKey =
  | 'courtyard_ir'
  | 'warehouse_ir'
  | 'gun_ar'
  | 'gun_smg'
  | 'gun_shotgun'
  | 'gun_sniper'
  | 'gun_pistol'
  | 'gun_tail'
  | 'gun_tail_indoor'
  | 'reload_start'
  | 'reload_finish'
  | 'dry_fire'
  | 'impact_concrete'
  | 'impact_metal'
  | 'impact_wood'
  | 'impact_glass'
  | 'impact_dirt'
  | 'impact_flesh'
  | 'bullet_whizz'
  | 'explosion'
  | 'melee_hit'
  | 'door_toggle'
  | 'step_concrete'
  | 'step_metal'
  | 'step_dirt'
  | 'step_wood'
  | 'land_concrete'
  | 'land_metal'
  | 'land_dirt'
  | 'land_wood'
  | 'ambience_karachi'
  | 'ambience_sector09'
  | 'music_explore'
  | 'music_combat';

export interface AudioManifestSpec {
  path: string;
  bus: AudioBusId;
  category: string;
  required: boolean;
  license: string;
  source: string;
}

export const AUDIO_MANIFEST: Record<AudioBufferKey, AudioManifestSpec> = {
  courtyard_ir: {
    path: '/audio/ir/courtyard_ir.wav',
    bus: 'environment',
    category: 'Impulse Response',
    required: true,
    license: 'Project Original',
    source: 'Deterministic stereo courtyard IR WAV',
  },
  warehouse_ir: {
    path: '/audio/ir/warehouse_ir.wav',
    bus: 'environment',
    category: 'Impulse Response',
    required: true,
    license: 'Project Original',
    source: 'Deterministic stereo warehouse/arcade IR WAV',
  },
  gun_ar: {
    path: '/audio/weapons/ar_shot.ogg',
    bus: 'weapons',
    category: 'Weapons',
    required: true,
    license: 'Public Domain',
    source: 'Wikimedia Commons Gunshots_8.ogg (aradlaw)',
  },
  gun_smg: {
    path: '/audio/weapons/smg_shot.ogg',
    bus: 'weapons',
    category: 'Weapons',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX (shot_01.ogg)',
  },
  gun_shotgun: {
    path: '/audio/weapons/shotgun_shot.ogg',
    bus: 'weapons',
    category: 'Weapons',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Gunshots (Black Powder.wav)',
  },
  gun_sniper: {
    path: '/audio/weapons/sniper_shot.ogg',
    bus: 'weapons',
    category: 'Weapons',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Gunshots (22 Magnum.wav)',
  },
  gun_pistol: {
    path: '/audio/weapons/pistol_shot.ogg',
    bus: 'weapons',
    category: 'Weapons',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Gunshots (22 Pistol.wav)',
  },
  gun_tail: {
    path: '/audio/weapons/tail_outdoor.ogg',
    bus: 'weapons',
    category: 'Weapons Tail',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Muffled Distant Explosion (NenadSimic)',
  },
  gun_tail_indoor: {
    path: '/audio/weapons/tail_indoor.ogg',
    bus: 'weapons',
    category: 'Weapons Tail',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX + NenadSimic interior decay',
  },
  reload_start: {
    path: '/audio/weapons/reload_start.ogg',
    bus: 'weapons',
    category: 'Weapons Handling',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Gun reload sounds (Joaken assaultriflereload1)',
  },
  reload_finish: {
    path: '/audio/weapons/reload_finish.ogg',
    bus: 'weapons',
    category: 'Weapons Handling',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Gun reload sounds (Joaken assaultriflereload1)',
  },
  dry_fire: {
    path: '/audio/weapons/dry_fire.ogg',
    bus: 'weapons',
    category: 'Weapons Handling',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (switch_01.ogg)',
  },
  impact_concrete: {
    path: '/audio/impacts/concrete.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (stones_01.ogg)',
  },
  impact_metal: {
    path: '/audio/impacts/metal.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (metal_hit_01.ogg)',
  },
  impact_wood: {
    path: '/audio/impacts/wood.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (wood_hit_01.ogg)',
  },
  impact_glass: {
    path: '/audio/impacts/glass.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (glass_01.ogg)',
  },
  impact_dirt: {
    path: '/audio/impacts/dirt.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (hit_02.ogg)',
  },
  impact_flesh: {
    path: '/audio/impacts/flesh.ogg',
    bus: 'combatFx',
    category: 'Bullet Impacts',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Metal Impact Sounds (Hazmat Harry thud2)',
  },
  bullet_whizz: {
    path: '/audio/impacts/bullet_whizz.ogg',
    bus: 'combatFx',
    category: 'Combat FX',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (air_01.ogg)',
  },
  explosion: {
    path: '/audio/impacts/explosion.ogg',
    bus: 'combatFx',
    category: 'Ordnance',
    required: true,
    license: 'Public Domain / CC0 1.0',
    source: 'Wikimedia Commons Explosion-LS100155 + OGA explosion.wav',
  },
  melee_hit: {
    path: '/audio/impacts/melee_hit.ogg',
    bus: 'combatFx',
    category: 'Combat FX',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX (hit_01.ogg)',
  },
  door_toggle: {
    path: '/audio/impacts/door_toggle.ogg',
    bus: 'environment',
    category: 'Environment',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt 100 CC0 SFX #2 (door_01.ogg)',
  },
  step_concrete: {
    path: '/audio/foley/step_concrete.ogg',
    bus: 'playerFoley',
    category: 'Footsteps',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Different Steps (kdd stone01.ogg)',
  },
  step_metal: {
    path: '/audio/foley/step_metal.ogg',
    bus: 'playerFoley',
    category: 'Footsteps',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Footsteps Leather/Cloth/Armor (step_metal 3)',
  },
  step_dirt: {
    path: '/audio/foley/step_dirt.ogg',
    bus: 'playerFoley',
    category: 'Footsteps',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Different Steps (kdd gravel.ogg)',
  },
  step_wood: {
    path: '/audio/foley/step_wood.ogg',
    bus: 'playerFoley',
    category: 'Footsteps',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Different Steps (kdd wood01.ogg)',
  },
  land_concrete: {
    path: '/audio/foley/land_concrete.ogg',
    bus: 'playerFoley',
    category: 'Landing Foley',
    required: true,
    license: 'CC0 1.0',
    source: 'OpenGameArt Platformer Sounds (yd landing.ogg)',
  },
  land_metal: {
    path: '/audio/foley/land_metal.ogg',
    bus: 'playerFoley',
    category: 'Landing Foley',
    required: true,
    license: 'CC0 1.0',
    source: 'OGA yd landing.ogg + Hazmat Harry clink1_0.wav',
  },
  land_dirt: {
    path: '/audio/foley/land_dirt.ogg',
    bus: 'playerFoley',
    category: 'Landing Foley',
    required: true,
    license: 'CC0 1.0',
    source: 'OGA yd landing.ogg + kdd gravel.ogg',
  },
  land_wood: {
    path: '/audio/foley/land_wood.ogg',
    bus: 'playerFoley',
    category: 'Landing Foley',
    required: true,
    license: 'CC0 1.0',
    source: 'OGA yd landing.ogg + kdd wood01.ogg',
  },
  ambience_karachi: {
    path: '/audio/ambience/karachi_street.ogg',
    bus: 'environment',
    category: 'Environment Ambience',
    required: true,
    license: 'CC0 1.0',
    source: 'OGA High traffic + highway + distant crowd + mild wind',
  },
  ambience_sector09: {
    path: '/audio/ambience/sector09_wind.ogg',
    bus: 'environment',
    category: 'Environment Ambience',
    required: true,
    license: 'CC0 1.0',
    source: 'OGA Mild Wind Background Noise + 100 CC0 SFX #2 ambient',
  },
  music_explore: {
    path: '/audio/music/dusk_explore.ogg',
    bus: 'music',
    category: 'Music Stem',
    required: false,
    license: 'Procedural Fallback',
    source: 'Optional stem (procedural synth pad active)',
  },
  music_combat: {
    path: '/audio/music/dusk_combat.ogg',
    bus: 'music',
    category: 'Music Stem',
    required: false,
    license: 'Procedural Fallback',
    source: 'Optional stem (procedural pulse stem active)',
  },
};

export const OPTIONAL_AUDIO_MANIFEST: Record<string, string> = Object.fromEntries(
  (Object.entries(AUDIO_MANIFEST) as [AudioBufferKey, AudioManifestSpec][]).map(([k, v]) => [
    k,
    v.path,
  ]),
);

export class TacticalAudioEngine {
  private ctx: AudioContext | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private suppressionFilter: BiquadFilterNode | null = null;

  // 8 independently controllable buses
  private weaponBus: GainNode | null = null;
  private foleyBus: GainNode | null = null;
  private environmentBus: GainNode | null = null;
  private combatFxBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private musicDuckGain: GainNode | null = null;
  private tinnitusBus: GainNode | null = null;

  private reverbNode: ConvolverNode | null = null;
  private reverbSendGain: GainNode | null = null;
  private warehouseReverbNode: ConvolverNode | null = null;
  private warehouseReverbSendGain: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private buffers = new Map<AudioBufferKey, AudioBuffer>();
  private loadedKeys = new Set<AudioBufferKey>();
  private manifestStatus = new Map<AudioBufferKey, AudioAssetAuditEntry>();
  private variantBuffers = new Map<string, AudioBuffer>();
  private variantCursor = new Map<string, number>();
  private manifestStarted = false;
  private missingWarningLogged = false;

  private ambientSource: AudioBufferSourceNode | null = null;
  private ambientGain: GainNode | null = null;
  private ambientLoadedKey: AudioBufferKey | null = null;
  private musicExploreSource: AudioBufferSourceNode | null = null;
  private musicCombatSource: AudioBufferSourceNode | null = null;
  private musicExploreGain: GainNode | null = null;
  private musicCombatGain: GainNode | null = null;

  private earRingOsc: OscillatorNode | null = null;
  private earRingGain: GainNode | null = null;
  private lastEarRingGainValue = 0;
  private lastSuppressionMuffleHz = 18000;

  private chopperTurbineOscA: OscillatorNode | null = null;
  private chopperTurbineOscB: OscillatorNode | null = null;
  private chopperTurbineGain: GainNode | null = null;
  private chopperRotorNoiseSrc: AudioBufferSourceNode | null = null;
  private chopperRotorSubOsc: OscillatorNode | null = null;
  private chopperRotorLfo: OscillatorNode | null = null;
  private chopperRotorShaper: WaveShaperNode | null = null;
  private chopperRotorLfoGain: GainNode | null = null;
  private chopperRotorGain: GainNode | null = null;
  private chopperTailOsc: OscillatorNode | null = null;
  private chopperTailLfo: OscillatorNode | null = null;
  private chopperTailLfoGain: GainNode | null = null;
  private chopperTailGain: GainNode | null = null;
  private chopperMasterGain: GainNode | null = null;
  private chopperActive = false;

  private radioWaveShaper: WaveShaperNode | null = null;
  private listenerCourtyardSend = 1.0;
  private listenerWarehouseSend = 0.0;
  private activeMapId: MapId = 'sector_09';

  private masterVolume = 0.72;
  private sfxVolume = 0.9;
  private musicVolume = 0.55;
  private subBusVolumes: AudioBusVolumes = { ...DEFAULT_AUDIO_BUS_VOLUMES };
  private muted = false;
  private suppressionTinnitusEnabled = false;
  private flashbangRingEnabled = false;
  private soloBus: AudioBusId | null = null;
  private mutedBuses = new Set<AudioBusId>();
  private disposed = false;

  private nextSourceId = 1;
  private activeSources: AudioActiveSourceInfo[] = [];
  private recentSources: AudioActiveSourceInfo[] = [];

  constructor() {
    this.initManifestAuditEntries();
  }

  private initManifestAuditEntries(): void {
    const entries = Object.entries(AUDIO_MANIFEST) as [AudioBufferKey, AudioManifestSpec][];
    for (const [key, spec] of entries) {
      const resolved = resolveOptionalPublicAsset(spec.path, '');
      const initialStatus = resolved ? 'pending' : 'missing';
      this.manifestStatus.set(key, {
        key,
        path: spec.path,
        bus: spec.bus,
        category: spec.category,
        required: spec.required,
        status: initialStatus,
        fallbackUsed: !resolved,
        license: spec.license,
        source: spec.source,
        durationSec: null,
        error: resolved ? undefined : 'Asset not present in Vite public manifest',
      });
    }
  }

  public setActiveMapId(mapId: MapId): void {
    const changed = this.activeMapId !== mapId;
    this.activeMapId = mapId;
    if (changed && this.ctx && this.environmentBus) {
      this.restartAmbience();
    }
  }

  public unlock(): void {
    if (this.disposed) return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -10;
      this.compressor.knee.value = 14;
      this.compressor.ratio.value = 3.2;
      this.compressor.attack.value = 0.005;
      this.compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      this.suppressionFilter = this.ctx.createBiquadFilter();
      this.suppressionFilter.type = 'lowpass';
      this.suppressionFilter.frequency.value = 18000;
      this.suppressionFilter.Q.value = 0.7;
      this.suppressionFilter.connect(this.masterGain);

      this.weaponBus = this.ctx.createGain();
      this.weaponBus.connect(this.suppressionFilter);

      this.foleyBus = this.ctx.createGain();
      this.foleyBus.connect(this.suppressionFilter);

      this.environmentBus = this.ctx.createGain();
      this.environmentBus.connect(this.suppressionFilter);

      this.combatFxBus = this.ctx.createGain();
      this.combatFxBus.connect(this.suppressionFilter);

      // Zero unintended minimum-gain floor on UI bus
      this.uiBus = this.ctx.createGain();
      this.uiBus.connect(this.masterGain);

      this.musicDuckGain = this.ctx.createGain();
      this.musicDuckGain.gain.value = 1.0;
      this.musicDuckGain.connect(this.masterGain);

      this.musicBus = this.ctx.createGain();
      this.musicBus.connect(this.musicDuckGain);

      // Tinnitus bus is strictly opt-in; disabled and silent by default
      this.tinnitusBus = this.ctx.createGain();
      this.tinnitusBus.connect(this.masterGain);

      this.noiseBuffer = this.createNoiseBuffer(2.0);
      this.buildProceduralFallbacks();
      this.setupConvolver();
      this.applyEffectiveGains(true);
      this.startAmbience();
      this.startMusicStems();
      this.syncEarRingLifecycle();
      this.loadManifestAssets();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private getEffectiveGains(): Record<AudioBusId, number> {
    return computeEffectiveBusGains({
      masterVolume: this.masterVolume,
      sfxVolume: this.sfxVolume,
      musicVolume: this.musicVolume,
      subBuses: this.subBusVolumes,
      globalMuted: this.muted,
      soloBus: this.soloBus,
      mutedBuses: this.mutedBuses,
      tinnitusAnyEnabled: this.suppressionTinnitusEnabled || this.flashbangRingEnabled,
    });
  }

  private applyEffectiveGains(immediate = false): void {
    if (!this.ctx) return;
    const eff = this.getEffectiveGains();
    const t = this.ctx.currentTime;
    const setGain = (node: GainNode | null, value: number, tc = 0.025) => {
      if (!node) return;
      if (immediate) {
        node.gain.setValueAtTime(value, t);
      } else {
        node.gain.setTargetAtTime(value, t, tc);
      }
    };
    setGain(this.masterGain, eff.master);
    setGain(this.weaponBus, eff.weapons);
    setGain(this.foleyBus, eff.playerFoley);
    setGain(this.environmentBus, eff.environment);
    setGain(this.combatFxBus, eff.combatFx);
    setGain(this.uiBus, eff.ui);
    setGain(this.musicBus, eff.music, 0.04);
    setGain(this.tinnitusBus, eff.tinnitus);
  }

  private syncEarRingLifecycle(): void {
    if (!this.ctx || !this.tinnitusBus) return;
    if (!this.suppressionTinnitusEnabled) {
      if (this.earRingOsc) {
        try {
          if (this.earRingGain) {
            this.earRingGain.gain.setValueAtTime(0, this.ctx.currentTime);
          }
          this.earRingOsc.stop();
          this.earRingOsc.disconnect();
          this.earRingGain?.disconnect();
        } catch {
          // ignore stop failures
        }
        this.earRingOsc = null;
        this.earRingGain = null;
      }
      this.lastEarRingGainValue = 0;
      return;
    }

    if (!this.earRingOsc) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 3920;
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain);
      gain.connect(this.tinnitusBus);
      osc.start();
      this.earRingOsc = osc;
      this.earRingGain = gain;
    }
  }

  public setVolume(v: number): void {
    this.masterVolume = clamp01(v);
    this.applyEffectiveGains();
  }

  public setBusVolumes(
    master: number,
    sfx: number,
    music: number,
    subBuses?: Partial<AudioBusVolumes>,
  ): void {
    this.masterVolume = clamp01(master);
    this.sfxVolume = clamp01(sfx);
    this.musicVolume = clamp01(music);
    if (subBuses) {
      this.subBusVolumes = {
        weapons: clamp01(subBuses.weapons ?? this.subBusVolumes.weapons),
        playerFoley: clamp01(subBuses.playerFoley ?? this.subBusVolumes.playerFoley),
        environment: clamp01(subBuses.environment ?? this.subBusVolumes.environment),
        combatFx: clamp01(subBuses.combatFx ?? this.subBusVolumes.combatFx),
        ui: clamp01(subBuses.ui ?? this.subBusVolumes.ui),
        tinnitus: clamp01(subBuses.tinnitus ?? this.subBusVolumes.tinnitus),
      };
    }
    this.applyEffectiveGains();
  }

  public applyBusVolumes(subBuses: Partial<AudioBusVolumes>): void {
    this.setBusVolumes(this.masterVolume, this.sfxVolume, this.musicVolume, subBuses);
  }

  public setAudioPreferences(prefs: {
    suppressionTinnitusEnabled?: boolean;
    flashbangRingEnabled?: boolean;
  }): void {
    if (prefs.suppressionTinnitusEnabled !== undefined) {
      this.suppressionTinnitusEnabled = Boolean(prefs.suppressionTinnitusEnabled);
    }
    if (prefs.flashbangRingEnabled !== undefined) {
      this.flashbangRingEnabled = Boolean(prefs.flashbangRingEnabled);
    }
    this.syncEarRingLifecycle();
    this.applyEffectiveGains();
  }

  public setMuted(muted: boolean): void {
    this.muted = Boolean(muted);
    this.applyEffectiveGains();
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setBusSolo(busId: AudioBusId | null): void {
    this.soloBus = this.soloBus === busId ? null : busId;
    this.applyEffectiveGains(true);
  }

  public setBusMuted(busId: AudioBusId, muted: boolean): void {
    if (muted) {
      this.mutedBuses.add(busId);
    } else {
      this.mutedBuses.delete(busId);
    }
    this.applyEffectiveGains(true);
  }

  public clearBusIsolation(): void {
    this.soloBus = null;
    this.mutedBuses.clear();
    this.applyEffectiveGains(true);
  }

  public suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  public resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public updateListener(
    x: number,
    y: number,
    z: number,
    fx: number,
    fy: number,
    fz: number,
    ux: number,
    uy: number,
    uz: number,
    openDoorRatio = 0,
  ): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const portal = computeDoorwayPortalState(x, z, x, z, openDoorRatio, this.activeMapId);
    this.listenerCourtyardSend = portal.courtyardSend;
    this.listenerWarehouseSend = portal.warehouseSend;
    const listener = this.ctx.listener;
    if ('positionX' in listener && listener.positionX) {
      const t = this.ctx.currentTime;
      listener.positionX.setValueAtTime(x, t);
      listener.positionY.setValueAtTime(y, t);
      listener.positionZ.setValueAtTime(z, t);
      listener.forwardX.setValueAtTime(fx, t);
      listener.forwardY.setValueAtTime(fy, t);
      listener.forwardZ.setValueAtTime(fz, t);
      listener.upX.setValueAtTime(ux, t);
      listener.upY.setValueAtTime(uy, t);
      listener.upZ.setValueAtTime(uz, t);
    } else if (
      typeof (listener as unknown as { setPosition?: (...args: number[]) => void }).setPosition ===
      'function'
    ) {
      const legacy = listener as unknown as {
        setPosition: (px: number, py: number, pz: number) => void;
        setOrientation: (
          fxv: number,
          fyv: number,
          fzv: number,
          uxv: number,
          uyv: number,
          uzv: number,
        ) => void;
      };
      legacy.setPosition(x, y, z);
      legacy.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  public updateDynamicState(
    _dt: number,
    state: {
      phase: GamePhase;
      suppression: number;
      combatIntensity: number;
      health: number;
    },
  ): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;

    if (this.suppressionFilter) {
      const muffle = computeSuppressionMuffleState(
        state.suppression,
        this.suppressionTinnitusEnabled,
      );
      this.lastSuppressionMuffleHz = muffle.lowpassHz;
      this.suppressionFilter.frequency.setTargetAtTime(muffle.lowpassHz, t, 0.08);
      if (this.earRingGain && this.suppressionTinnitusEnabled) {
        this.lastEarRingGainValue = muffle.earRingGain;
        this.earRingGain.gain.setTargetAtTime(muffle.earRingGain, t, 0.12);
      } else {
        this.lastEarRingGainValue = 0;
      }
    }

    if (this.musicExploreGain && this.musicCombatGain) {
      const mix = computeDynamicMusicMix(state.phase, state.combatIntensity, state.health);
      this.musicExploreGain.gain.setTargetAtTime(mix.exploreGain, t, 0.65);
      this.musicCombatGain.gain.setTargetAtTime(mix.combatGain, t, 0.45);
    }

    if (this.ambientGain) {
      const isRecorded =
        this.ambientLoadedKey !== null && this.loadedKeys.has(this.ambientLoadedKey);
      const basePlay = isRecorded ? 0.24 : 0.055;
      const baseMenu = isRecorded ? 0.12 : 0.028;
      const ambLevel = state.phase === 'playing' ? basePlay : baseMenu;
      this.ambientGain.gain.setTargetAtTime(ambLevel, t, 0.4);
    }
  }

  private duckMusic(depth = 0.52, holdSec = 0.25): void {
    if (!this.ctx || !this.musicDuckGain) return;
    const now = this.ctx.currentTime;
    this.musicDuckGain.gain.cancelScheduledValues(now);
    this.musicDuckGain.gain.setValueAtTime(this.musicDuckGain.gain.value, now);
    this.musicDuckGain.gain.linearRampToValueAtTime(depth, now + 0.02);
    this.musicDuckGain.gain.setTargetAtTime(1.0, now + 0.04, holdSec);
  }

  private createNoiseBuffer(seconds: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private setupConvolver(): void {
    if (!this.ctx || !this.environmentBus) return;
    const irBuf = this.buffers.get('courtyard_ir');
    if (irBuf) {
      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = irBuf;
      this.reverbSendGain = this.ctx.createGain();
      this.reverbSendGain.gain.value = 0.16;
      this.reverbNode.connect(this.reverbSendGain);
      this.reverbSendGain.connect(this.environmentBus);
    }
    const whBuf = this.buffers.get('warehouse_ir');
    if (whBuf) {
      this.warehouseReverbNode = this.ctx.createConvolver();
      this.warehouseReverbNode.buffer = whBuf;
      this.warehouseReverbSendGain = this.ctx.createGain();
      this.warehouseReverbSendGain.gain.value = 0.24;
      this.warehouseReverbNode.connect(this.warehouseReverbSendGain);
      this.warehouseReverbSendGain.connect(this.environmentBus);
    }
  }

  private buildProceduralFallbacks(): void {
    if (!this.ctx) return;
    const sr = this.ctx.sampleRate;

    // Diffused Courtyard Impulse Response fallback
    const irLen = Math.floor(sr * 1.45);
    const irBuf = this.ctx.createBuffer(2, irLen, sr);
    const earlyClusters = [
      { ms: 22, widthMs: 7, amp: 0.28 },
      { ms: 49, widthMs: 11, amp: 0.22 },
      { ms: 88, widthMs: 15, amp: 0.17 },
      { ms: 146, widthMs: 22, amp: 0.12 },
      { ms: 215, widthMs: 28, amp: 0.08 },
    ];
    for (let ch = 0; ch < 2; ch++) {
      const data = irBuf.getChannelData(ch);
      let airLp = 0;
      for (let i = 0; i < irLen; i++) {
        const t = i / sr;
        const n = Math.random() * 2 - 1;
        const lpCoeff = Math.max(0.06, 0.42 * Math.exp(-t * 2.1));
        airLp = airLp + lpCoeff * (n - airLp);
        let env = Math.exp(-t * 3.4) * 0.26;
        for (let c = 0; c < earlyClusters.length; c++) {
          const cl = earlyClusters[c];
          const centerSec = (cl.ms + (ch === 1 ? (c % 2 === 0 ? 5 : -4) : 0)) * 0.001;
          const sigmaSec = cl.widthMs * 0.001;
          const dt = (t - centerSec) / sigmaSec;
          if (Math.abs(dt) < 3.2) {
            env += cl.amp * Math.exp(-0.5 * dt * dt);
          }
        }
        data[i] = airLp * env;
      }
    }
    this.buffers.set('courtyard_ir', irBuf);

    // Warehouse/Arcade Impulse Response fallback
    const whLen = Math.floor(sr * 1.12);
    const whBuf = this.ctx.createBuffer(2, whLen, sr);
    const whClusters = [
      { ms: 9, widthMs: 3.5, amp: 0.36 },
      { ms: 21, widthMs: 5.5, amp: 0.28 },
      { ms: 39, widthMs: 8, amp: 0.22 },
      { ms: 67, widthMs: 12, amp: 0.16 },
      { ms: 108, widthMs: 18, amp: 0.1 },
    ];
    for (let ch = 0; ch < 2; ch++) {
      const data = whBuf.getChannelData(ch);
      let airLp = 0;
      for (let i = 0; i < whLen; i++) {
        const t = i / sr;
        const n = Math.random() * 2 - 1;
        const lpCoeff = Math.max(0.14, 0.64 * Math.exp(-t * 1.5));
        airLp = airLp + lpCoeff * (n - airLp);
        let env = Math.exp(-t * 4.4) * 0.28;
        for (let c = 0; c < whClusters.length; c++) {
          const cl = whClusters[c];
          const centerSec = (cl.ms + (ch === 1 ? (c % 2 === 0 ? 3.5 : -2.8) : 0)) * 0.001;
          const sigmaSec = cl.widthMs * 0.001;
          const dt = (t - centerSec) / sigmaSec;
          if (Math.abs(dt) < 3.2) {
            env += cl.amp * Math.exp(-0.5 * dt * dt);
          }
        }
        data[i] = airLp * env;
      }
    }
    this.buffers.set('warehouse_ir', whBuf);

    // Outdoor gunfire tail fallback
    const tailLen = Math.floor(sr * 1.18);
    const tailBuf = this.ctx.createBuffer(1, tailLen, sr);
    const tailData = tailBuf.getChannelData(0);
    let tailLp1 = 0;
    let tailLp2 = 0;
    let tailHpPrev = 0;
    let tailHpOut = 0;
    for (let i = 0; i < tailLen; i++) {
      const t = i / sr;
      const white = Math.random() * 2 - 1;
      const cutoffAlpha = 0.032 + 0.28 * Math.exp(-t * 5.8);
      tailLp1 += cutoffAlpha * (white - tailLp1);
      tailLp2 += cutoffAlpha * 0.62 * (tailLp1 - tailLp2);
      tailHpOut = 0.78 * (tailHpOut + tailLp1 - tailHpPrev);
      tailHpPrev = tailLp1;
      const fadeIn = Math.min(1, t / 0.007);
      const decay = Math.exp(-t * 3.55);
      const slapNear = 0.36 * Math.exp(-0.5 * Math.pow((t - 0.038) / 0.011, 2));
      const slapMid = 0.28 * Math.exp(-0.5 * Math.pow((t - 0.094) / 0.02, 2));
      const slapFar = 0.17 * Math.exp(-0.5 * Math.pow((t - 0.188) / 0.032, 2));
      const airMix = tailLp2 * 0.78 + tailHpOut * (0.28 * Math.exp(-t * 8.5));
      tailData[i] = softClipAudioSample(airMix * fadeIn * (decay + slapNear + slapMid + slapFar) * 1.4, 1.08);
    }
    this.buffers.set('gun_tail', tailBuf);

    // Procedural weapon fallback buffers (used ONLY when recorded weapon assets are absent)
    const buildWeaponBuffer = (params: {
      dur: number;
      crackDecay: number;
      bodyDecay: number;
      punchHzStart: number;
      punchHzEnd: number;
      punchDecay: number;
      punchMix: number;
      crackBright: number;
      snapHz: number;
      receiverHz: number;
      receiverMix: number;
      mechDelay: number;
      mechMix: number;
      drive: number;
    }): AudioBuffer => {
      const len = Math.floor(sr * params.dur);
      const buf = this.ctx!.createBuffer(1, len, sr);
      const d = buf.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let lpBody = 0;
      let hpPrev = 0;
      let hpOut = 0;
      let punchPhase = 0;
      let snapPhase = 0;
      let recPhaseA = 0;
      let recPhaseB = 0;
      let mechPhase = 0;

      for (let i = 0; i < len; i++) {
        const t = i / sr;
        const white = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + white * 0.099046;
        b1 = 0.963 * b1 + white * 0.2965164;
        b2 = 0.57 * b2 + white * 1.0526913;
        const pink = (b0 + b1 + b2 + white * 0.1848) * 0.22;
        const attack = Math.min(1, t / 0.00035);
        hpOut = 0.86 * (hpOut + white - hpPrev);
        hpPrev = white;
        const crack =
          (hpOut * params.crackBright + pink * (1 - params.crackBright)) *
          Math.exp(-t / params.crackDecay) *
          0.96;
        const bodyAlpha = 0.048 + 0.3 * Math.exp(-t * 22);
        lpBody += bodyAlpha * (pink - lpBody);
        const body = lpBody * Math.exp(-t / params.bodyDecay) * 1.32;
        const instPunchHz =
          params.punchHzEnd + (params.punchHzStart - params.punchHzEnd) * Math.exp(-t * 34);
        punchPhase += (Math.PI * 2 * instPunchHz) / sr;
        const punch =
          (Math.sin(punchPhase) * 0.8 + Math.sin(punchPhase * 0.5) * 0.25) *
          Math.exp(-t * params.punchDecay) *
          params.punchMix;
        snapPhase += (Math.PI * 2 * params.snapHz) / sr;
        const snap = t < 0.012 ? Math.sin(snapPhase) * Math.exp(-t / 0.0022) * 0.4 : 0;
        recPhaseA += (Math.PI * 2 * params.receiverHz) / sr;
        recPhaseB += (Math.PI * 2 * (params.receiverHz * 1.78)) / sr;
        const rec =
          (Math.sin(recPhaseA) * 0.65 + Math.sin(recPhaseB) * 0.35) *
          Math.exp(-t / 0.018) *
          params.receiverMix;
        let mech = 0;
        const mt = t - params.mechDelay;
        if (mt >= 0 && mt < 0.036) {
          mechPhase += (Math.PI * 2 * (params.snapHz * 1.08)) / sr;
          const mEnv = Math.min(1, mt / 0.0009) * Math.exp(-mt / 0.0068);
          mech = (Math.sin(mechPhase) * 0.42 + hpOut * 0.58) * mEnv * params.mechMix;
        }
        d[i] = softClipAudioSample(attack * (crack + body + punch + snap + rec + mech), params.drive);
      }
      return buf;
    };

    const weaponPresets: Record<
      WeaponId,
      {
        dur: number;
        crackDecay: number;
        bodyDecay: number;
        punchHzStart: number;
        punchHzEnd: number;
        punchDecay: number;
        punchMix: number;
        crackBright: number;
        snapHz: number;
        receiverHz: number;
        receiverMix: number;
        mechDelay: number;
        mechMix: number;
        drive: number;
      }
    > = {
      ar: {
        dur: 0.36,
        crackDecay: 0.023,
        bodyDecay: 0.115,
        punchHzStart: 196,
        punchHzEnd: 50,
        punchDecay: 23,
        punchMix: 0.66,
        crackBright: 0.66,
        snapHz: 1860,
        receiverHz: 840,
        receiverMix: 0.16,
        mechDelay: 0.021,
        mechMix: 0.34,
        drive: 1.28,
      },
      smg: {
        dur: 0.25,
        crackDecay: 0.016,
        bodyDecay: 0.075,
        punchHzStart: 228,
        punchHzEnd: 66,
        punchDecay: 31,
        punchMix: 0.54,
        crackBright: 0.74,
        snapHz: 2320,
        receiverHz: 1080,
        receiverMix: 0.15,
        mechDelay: 0.014,
        mechMix: 0.32,
        drive: 1.22,
      },
      shotgun: {
        dur: 0.48,
        crackDecay: 0.038,
        bodyDecay: 0.195,
        punchHzStart: 148,
        punchHzEnd: 36,
        punchDecay: 13.5,
        punchMix: 0.9,
        crackBright: 0.54,
        snapHz: 1320,
        receiverHz: 620,
        receiverMix: 0.18,
        mechDelay: 0.027,
        mechMix: 0.3,
        drive: 1.42,
      },
      sniper: {
        dur: 0.56,
        crackDecay: 0.044,
        bodyDecay: 0.22,
        punchHzStart: 172,
        punchHzEnd: 38,
        punchDecay: 12.5,
        punchMix: 0.86,
        crackBright: 0.7,
        snapHz: 1680,
        receiverHz: 740,
        receiverMix: 0.19,
        mechDelay: 0.029,
        mechMix: 0.26,
        drive: 1.38,
      },
      pistol: {
        dur: 0.27,
        crackDecay: 0.017,
        bodyDecay: 0.085,
        punchHzStart: 218,
        punchHzEnd: 60,
        punchDecay: 27,
        punchMix: 0.56,
        crackBright: 0.7,
        snapHz: 2080,
        receiverHz: 980,
        receiverMix: 0.17,
        mechDelay: 0.016,
        mechMix: 0.36,
        drive: 1.2,
      },
    };

    for (const wId of ['ar', 'smg', 'shotgun', 'sniper', 'pistol'] as WeaponId[]) {
      const base = weaponPresets[wId];
      this.buffers.set(`gun_${wId}` as AudioBufferKey, buildWeaponBuffer(base));
      for (let v = 0; v < 4; v++) {
        const shift = 1 + (v - 1.5) * 0.038;
        this.variantBuffers.set(
          `gun_${wId}_v${v}`,
          buildWeaponBuffer({
            ...base,
            punchHzStart: base.punchHzStart * shift,
            snapHz: base.snapHz * (1 + (v % 2 === 0 ? 0.045 : -0.045)),
            receiverHz: base.receiverHz * (1 + (v - 1.5) * 0.03),
            crackDecay: base.crackDecay * (0.94 + v * 0.04),
            mechDelay: base.mechDelay * (0.95 + v * 0.03),
          }),
        );
      }
      for (let s = 0; s < 3; s++) {
        this.variantBuffers.set(
          `gun_${wId}_supp_v${s}`,
          buildWeaponBuffer({
            dur: Math.min(0.19, base.dur * 0.48),
            crackDecay: 0.0085,
            bodyDecay: 0.038,
            punchHzStart: base.punchHzStart * (0.85 + s * 0.04),
            punchHzEnd: base.punchHzEnd * 1.15,
            punchDecay: 42,
            punchMix: 0.4,
            crackBright: 0.24,
            snapHz: base.snapHz * (1.12 + s * 0.03),
            receiverHz: base.receiverHz * (1.08 + s * 0.03),
            receiverMix: base.receiverMix * 1.35,
            mechDelay: base.mechDelay * 0.84,
            mechMix: base.mechMix * 1.42,
            drive: 1.06,
          }),
        );
      }
    }

    // Supersonic Bullet Whizz fallback
    const whizzLen = Math.floor(sr * 0.22);
    const whizzBuf = this.ctx.createBuffer(1, whizzLen, sr);
    const wd = whizzBuf.getChannelData(0);
    let whizzPhase = 0;
    let wLp = 0;
    for (let i = 0; i < whizzLen; i++) {
      const t = i / sr;
      const white = Math.random() * 2 - 1;
      wLp = wLp * 0.72 + white * 0.28;
      const crack = t < 0.016 ? white * Math.min(1, t / 0.0005) * (1 - t / 0.016) * 0.82 : 0;
      const dopplerHz = 2850 * Math.exp(-t * 11.5) + 460;
      whizzPhase += (Math.PI * 2 * dopplerHz) / sr;
      const airZip = Math.sin(whizzPhase) * Math.exp(-t * 14) * 0.28;
      wd[i] = softClipAudioSample(crack + airZip + wLp * Math.exp(-t * 15) * 0.42, 1.1);
    }
    this.buffers.set('bullet_whizz', whizzBuf);

    // Music Stems (intentional procedural synth stems unless external stems bundled)
    const expLen = Math.floor(sr * 8.0);
    const expBuf = this.ctx.createBuffer(2, expLen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = expBuf.getChannelData(ch);
      for (let i = 0; i < expLen; i++) {
        const t = i / sr;
        const phase = (t / 8.0) * Math.PI * 2;
        const sub = Math.sin(t * Math.PI * 2 * 55) * 0.22;
        const fifth = Math.sin(t * Math.PI * 2 * 82.5 + ch * 0.4) * 0.13;
        const minor = Math.sin(t * Math.PI * 2 * 130.8 + Math.sin(phase) * 0.5) * 0.06;
        const windMod = 0.65 + 0.35 * Math.sin(phase * 2 + ch * 0.9);
        d[i] = (sub + fifth + minor) * windMod * 0.52;
      }
    }
    this.buffers.set('music_explore', expBuf);

    const comLen = Math.floor(sr * 4.0);
    const comBuf = this.ctx.createBuffer(2, comLen, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = comBuf.getChannelData(ch);
      for (let i = 0; i < comLen; i++) {
        const t = i / sr;
        const eighth = (t * 4) % 1;
        const beat = (t * 2) % 1;
        const pulseEnv = Math.exp(-eighth * 7.5);
        const kickEnv = Math.exp(-beat * 14);
        const bassNote = Math.floor(t * 2) % 4 === 3 ? 65.41 : 55.0;
        const pulse = Math.sin(t * Math.PI * 2 * bassNote) * pulseEnv * 0.32;
        const subKick =
          Math.sin(beat * Math.PI * 2 * (98 * Math.exp(-beat * 12) + 42)) * kickEnv * 0.28;
        const tension = Math.sin(t * Math.PI * 2 * 165 + ch * 0.5) * 0.08;
        d[i] = softClipAudioSample(pulse + subKick + tension, 1.05) * 0.62;
      }
    }
    this.buffers.set('music_combat', comBuf);
  }

  private loadManifestAssets(): void {
    if (this.manifestStarted || !this.ctx) return;
    this.manifestStarted = true;
    const entries = Object.entries(AUDIO_MANIFEST) as [AudioBufferKey, AudioManifestSpec][];
    const missingRequired: string[] = [];

    for (const [key, spec] of entries) {
      const resolved = resolveOptionalPublicAsset(spec.path, '');
      if (!resolved) {
        this.manifestStatus.set(key, {
          key,
          path: spec.path,
          bus: spec.bus,
          category: spec.category,
          required: spec.required,
          status: 'missing',
          fallbackUsed: true,
          license: spec.license,
          source: spec.source,
          durationSec: null,
          error: 'Missing from public asset manifest',
        });
        if (spec.required) {
          missingRequired.push(`${key} (${spec.path})`);
        }
        continue;
      }

      fetch(resolved)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((ab) => {
          if (!this.ctx || this.disposed) return null;
          return this.ctx.decodeAudioData(ab);
        })
        .then((decoded) => {
          if (!decoded || this.disposed) return;
          this.buffers.set(key, decoded);
          this.loadedKeys.add(key);
          this.manifestStatus.set(key, {
            key,
            path: spec.path,
            bus: spec.bus,
            category: spec.category,
            required: spec.required,
            status: 'loaded',
            fallbackUsed: false,
            license: spec.license,
            source: spec.source,
            durationSec: Number(decoded.duration.toFixed(3)),
          });

          if (key === 'courtyard_ir' && this.reverbNode) {
            this.reverbNode.buffer = decoded;
          } else if (key === 'warehouse_ir' && this.warehouseReverbNode) {
            this.warehouseReverbNode.buffer = decoded;
          } else if (key === 'music_explore' || key === 'music_combat') {
            this.restartMusicStems();
          } else if (
            (key === 'ambience_karachi' && this.activeMapId === 'karachi_old_city') ||
            (key === 'ambience_sector09' && this.activeMapId === 'sector_09')
          ) {
            this.restartAmbience();
          }
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : 'Audio decode failed';
          const isHttp = msg.startsWith('HTTP ');
          this.manifestStatus.set(key, {
            key,
            path: spec.path,
            bus: spec.bus,
            category: spec.category,
            required: spec.required,
            status: isHttp ? 'missing' : 'decode_error',
            fallbackUsed: true,
            license: spec.license,
            source: spec.source,
            durationSec: null,
            error: msg,
          });
          if (spec.required) {
            console.warn(`[AudioAudit] Asset ${key} (${spec.path}) failed: ${msg}. Using fallback.`);
          }
        });
    }

    if (missingRequired.length > 0 && !this.missingWarningLogged) {
      this.missingWarningLogged = true;
      console.warn(
        `[AudioAudit] Missing required audio files (${missingRequired.length}): ${missingRequired.join(', ')}`,
      );
    }
  }

  private getActiveAmbienceKey(): AudioBufferKey {
    return this.activeMapId === 'karachi_old_city' ? 'ambience_karachi' : 'ambience_sector09';
  }

  private startAmbience(): void {
    if (!this.ctx || !this.environmentBus || !this.noiseBuffer || this.ambientSource) return;
    const ambKey = this.getActiveAmbienceKey();
    const recordedAmb = this.loadedKeys.has(ambKey) ? this.buffers.get(ambKey) : undefined;

    const src = this.ctx.createBufferSource();
    src.buffer = recordedAmb ?? this.noiseBuffer;
    src.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = recordedAmb ? 16000 : 175;

    const gain = this.ctx.createGain();
    gain.gain.value = recordedAmb ? 0.2 : 0.04;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.environmentBus);
    src.start();
    this.ambientSource = src;
    this.ambientGain = gain;
    this.ambientLoadedKey = recordedAmb ? ambKey : null;
  }

  private restartAmbience(): void {
    try {
      this.ambientSource?.stop();
      this.ambientSource?.disconnect();
      this.ambientGain?.disconnect();
    } catch {
      // ignore stop failures
    }
    this.ambientSource = null;
    this.ambientGain = null;
    this.ambientLoadedKey = null;
    this.startAmbience();
  }

  private startMusicStems(): void {
    if (!this.ctx || !this.musicBus || this.musicExploreSource) return;
    const expBuf = this.buffers.get('music_explore');
    const comBuf = this.buffers.get('music_combat');
    if (!expBuf || !comBuf) return;

    const expGain = this.ctx.createGain();
    expGain.gain.value = 0.35;
    expGain.connect(this.musicBus);

    const comGain = this.ctx.createGain();
    comGain.gain.value = 0;
    comGain.connect(this.musicBus);

    const expSrc = this.ctx.createBufferSource();
    expSrc.buffer = expBuf;
    expSrc.loop = true;
    expSrc.connect(expGain);
    expSrc.start();

    const comSrc = this.ctx.createBufferSource();
    comSrc.buffer = comBuf;
    comSrc.loop = true;
    comSrc.connect(comGain);
    comSrc.start();

    this.musicExploreSource = expSrc;
    this.musicCombatSource = comSrc;
    this.musicExploreGain = expGain;
    this.musicCombatGain = comGain;
  }

  private restartMusicStems(): void {
    try {
      this.musicExploreSource?.stop();
      this.musicCombatSource?.stop();
    } catch {
      // ignore stop failures
    }
    this.musicExploreSource = null;
    this.musicCombatSource = null;
    this.startMusicStems();
  }

  private recordSourceEvent(info: Omit<AudioActiveSourceInfo, 'id' | 'startedAtMs'>): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const entry: AudioActiveSourceInfo = {
      id: this.nextSourceId++,
      startedAtMs: now,
      ...info,
    };
    this.activeSources.push(entry);
    this.recentSources.unshift(entry);
    if (this.recentSources.length > 28) {
      this.recentSources.length = 28;
    }
    // Prune expired active entries periodically
    if (this.activeSources.length > 48) {
      this.activeSources = this.activeSources.filter((s) => now - s.startedAtMs <= s.durationMs);
    }
  }

  private getBusNode(
    targetBus: Exclude<AudioBusId, 'master'>,
  ): GainNode | null {
    switch (targetBus) {
      case 'weapons':
        return this.weaponBus;
      case 'playerFoley':
        return this.foleyBus;
      case 'environment':
        return this.environmentBus;
      case 'combatFx':
        return this.combatFxBus;
      case 'ui':
        return this.uiBus;
      case 'music':
        return this.musicBus;
      case 'tinnitus':
        return this.tinnitusBus;
    }
  }

  private createSpatialOut(
    spatial?: SpatialAudioTarget,
    maxDist = 70,
    targetBus: Exclude<AudioBusId, 'master'> = 'combatFx',
  ): {
    node: AudioNode;
    attenuation: number;
    delaySec: number;
    lowpassHz: number;
    courtyardSend: number;
    warehouseSend: number;
    distMeters: number | null;
  } | null {
    const bus = this.getBusNode(targetBus);
    if (!this.ctx || !bus) return null;

    if (!spatial) {
      return {
        node: bus,
        attenuation: 1,
        delaySec: 0,
        lowpassHz: 18000,
        courtyardSend: this.listenerCourtyardSend,
        warehouseSend: this.listenerWarehouseSend,
        distMeters: null,
      };
    }

    const dx = spatial.x - spatial.lx;
    const dy = (spatial.y ?? 1.4) - (spatial.ly ?? 1.5);
    const dz = spatial.z - spatial.lz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > maxDist) return null;

    const occlusion = Math.max(0.18, Math.min(1.0, spatial.occlusionFactor ?? 1.0));
    const attenuation = Math.max(0.04, (1 - Math.pow(dist / maxDist, 1.3)) * occlusion);
    const delaySec = computeSpeedOfSoundDelaySec(dist);
    const distLowpass = computeDistanceLowpassHz(dist, maxDist);
    const occlusionLowpass = 580 + 17420 * Math.pow(occlusion, 1.45);
    const lowpassHz = Math.round(Math.min(distLowpass, occlusionLowpass));

    const distFilter = this.ctx.createBiquadFilter();
    distFilter.type = 'lowpass';
    distFilter.frequency.value = lowpassHz;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 3.5;
    panner.maxDistance = maxDist;
    panner.rolloffFactor = 1.15;
    const t = this.ctx.currentTime;
    panner.positionX.setValueAtTime(spatial.x, t);
    panner.positionY.setValueAtTime(spatial.y ?? 1.4, t);
    panner.positionZ.setValueAtTime(spatial.z, t);

    distFilter.connect(panner);
    panner.connect(bus);

    let courtyardSend = spatial.courtyardSend;
    let warehouseSend = spatial.warehouseSend;
    if (courtyardSend === undefined || warehouseSend === undefined) {
      const portal = computeDoorwayPortalState(
        spatial.lx,
        spatial.lz,
        spatial.x,
        spatial.z,
        spatial.openDoorRatio ?? 0,
        this.activeMapId,
      );
      courtyardSend = portal.courtyardSend;
      warehouseSend = portal.warehouseSend;
      if (spatial.sourceInWarehouse || spatial.listenerInWarehouse) {
        warehouseSend = Math.max(warehouseSend, 0.35);
      }
    }

    return {
      node: distFilter,
      attenuation,
      delaySec,
      lowpassHz,
      courtyardSend,
      warehouseSend,
      distMeters: Number(dist.toFixed(1)),
    };
  }

  private connectReverbSends(
    sourceNode: AudioNode,
    courtyardSend: number,
    warehouseSend: number,
    baseWet = 1.0,
  ): void {
    if (!this.ctx) return;
    if (this.reverbNode && courtyardSend > 0.015) {
      const wet = this.ctx.createGain();
      wet.gain.value = 0.25 * courtyardSend * baseWet;
      sourceNode.connect(wet);
      wet.connect(this.reverbNode);
    }
    if (this.warehouseReverbNode && warehouseSend > 0.015) {
      const whWet = this.ctx.createGain();
      whWet.gain.value = 0.34 * warehouseSend * baseWet;
      sourceNode.connect(whWet);
      whWet.connect(this.warehouseReverbNode);
    }
  }

  private playBufferDirect(
    buf: AudioBuffer | undefined,
    dest: AudioNode,
    gainLevel: number,
    startTime: number,
    playbackRate = 1.0,
    sendReverb = false,
    courtyardSend = 1.0,
    warehouseSend = 0.0,
    lowpassCutoffHz?: number,
  ): boolean {
    if (!buf || !this.ctx) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = playbackRate;
    const g = this.ctx.createGain();
    g.gain.value = gainLevel;
    if (lowpassCutoffHz && lowpassCutoffHz < 16000) {
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = lowpassCutoffHz;
      src.connect(lp);
      lp.connect(g);
    } else {
      src.connect(g);
    }
    g.connect(dest);
    if (sendReverb) {
      this.connectReverbSends(g, courtyardSend, warehouseSend, 1.0);
    }
    src.start(startTime);
    return true;
  }

  private playRecordedOrBuffer(
    key: AudioBufferKey,
    dest: AudioNode,
    gainLevel: number,
    startTime: number,
    playbackRate = 1.0,
    sendReverb = false,
    courtyardSend = 1.0,
    warehouseSend = 0.0,
    lowpassCutoffHz?: number,
  ): boolean {
    return this.playBufferDirect(
      this.buffers.get(key),
      dest,
      gainLevel,
      startTime,
      playbackRate,
      sendReverb,
      courtyardSend,
      warehouseSend,
      lowpassCutoffHz,
    );
  }

  private scheduleNoiseBurst(
    dest: AudioNode,
    startTime: number,
    durationSec: number,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    q: number,
    gainStart: number,
    noiseOffsetSec?: number,
  ): void {
    if (!this.ctx || !this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(30, freqEnd),
        startTime + Math.max(0.01, durationSec * 0.9),
      );
    }
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, startTime);
    g.gain.linearRampToValueAtTime(
      Math.max(0.001, gainStart),
      startTime + Math.min(0.003, durationSec * 0.2),
    );
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + durationSec);
    src.connect(filter);
    filter.connect(g);
    g.connect(dest);
    const offset = noiseOffsetSec ?? Math.random() * 1.2;
    src.start(startTime, offset, durationSec + 0.02);
  }

  public playGunshot(
    weaponId: WeaponId,
    spatial?: SpatialAudioTarget,
    options?: { suppressed?: boolean },
  ): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 85, 'weapons');
    if (!out) return;

    const startTime = this.ctx.currentTime + out.delaySec;
    const pitchJitter = 0.96 + Math.random() * 0.08;
    const suppressed = Boolean(options?.suppressed);
    const gainScale = out.attenuation * (spatial ? 0.58 : 0.88) * (suppressed ? 0.62 : 1.0);

    if (!spatial && !suppressed) {
      this.duckMusic(0.68, 0.16);
    }

    const gunKey = `gun_${weaponId}` as AudioBufferKey;
    const hasRecorded = this.loadedKeys.has(gunKey);
    let usedMode: 'recorded' | 'procedural' = 'procedural';
    let durationMs = 380;

    if (hasRecorded) {
      const recordedBuf = this.buffers.get(gunKey)!;
      durationMs = Math.round(recordedBuf.duration * 1000);
      usedMode = 'recorded';
      this.playBufferDirect(
        recordedBuf,
        out.node,
        (suppressed ? 0.44 : 0.88) * gainScale,
        startTime,
        suppressed ? pitchJitter * 1.04 : pitchJitter,
        true,
        out.courtyardSend,
        out.warehouseSend,
        suppressed ? 1450 : undefined,
      );
    } else {
      const bucket = suppressed ? `supp_${weaponId}` : weaponId;
      const count = suppressed ? 3 : 4;
      const curIdx = (this.variantCursor.get(bucket) ?? 0) % count;
      this.variantCursor.set(bucket, (curIdx + 1) % count);
      const variantKey = suppressed ? `gun_${weaponId}_supp_v${curIdx}` : `gun_${weaponId}_v${curIdx}`;
      const shotBuf = this.variantBuffers.get(variantKey) ?? this.buffers.get(gunKey);
      if (shotBuf) durationMs = Math.round(shotBuf.duration * 1000);
      this.playBufferDirect(
        shotBuf,
        out.node,
        0.86 * gainScale,
        startTime,
        pitchJitter,
        true,
        out.courtyardSend,
        out.warehouseSend,
      );
    }

    this.recordSourceEvent({
      soundKey: suppressed ? `${gunKey}_suppressed` : gunKey,
      bus: 'weapons',
      sourceSystem: spatial ? 'EnemySystem.fireWeapon' : 'CombatSystem.fireWeapon',
      playbackMode: usedMode,
      spatialDistM: out.distMeters,
      durationMs,
    });

    if (!suppressed) {
      const tailBase = weaponId === 'sniper' ? 0.56 : weaponId === 'shotgun' ? 0.48 : 0.34;
      const outdoorSend = Math.max(0.18, out.courtyardSend);
      const indoorSend = out.warehouseSend;

      if (outdoorSend > 0.05) {
        this.playRecordedOrBuffer(
          'gun_tail',
          out.node,
          tailBase * outdoorSend * gainScale,
          startTime + 0.012,
          pitchJitter,
          true,
          out.courtyardSend,
          out.warehouseSend,
        );
      }
      if (indoorSend > 0.12 && this.loadedKeys.has('gun_tail_indoor')) {
        this.playRecordedOrBuffer(
          'gun_tail_indoor',
          out.node,
          tailBase * indoorSend * 1.05 * gainScale,
          startTime + 0.008,
          pitchJitter,
          true,
          out.courtyardSend,
          out.warehouseSend,
        );
      }
    }
  }

  public playDryFire(): void {
    if (!this.ctx || !this.weaponBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const recorded = this.loadedKeys.has('dry_fire');
    this.recordSourceEvent({
      soundKey: 'dry_fire',
      bus: 'weapons',
      sourceSystem: 'CombatSystem.dryFire',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: 140,
    });
    if (recorded) {
      this.playRecordedOrBuffer('dry_fire', this.weaponBus, 0.48, now, 0.98 + Math.random() * 0.04);
      return;
    }
    this.scheduleNoiseBurst(this.weaponBus, now, 0.016, 'bandpass', 2950, 1550, 4.2, 0.26);
    this.scheduleNoiseBurst(this.weaponBus, now + 0.005, 0.026, 'lowpass', 680, 240, 1.1, 0.15);
  }

  public playReload(stage: 'start' | 'finish'): void {
    if (!this.ctx || !this.weaponBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const key: AudioBufferKey = stage === 'start' ? 'reload_start' : 'reload_finish';
    const recorded = this.loadedKeys.has(key);
    this.recordSourceEvent({
      soundKey: key,
      bus: 'weapons',
      sourceSystem: 'CombatSystem.reloadWeapon',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: stage === 'start' ? 320 : 480,
    });
    if (recorded) {
      this.playRecordedOrBuffer(key, this.weaponBus, 0.56, now, 0.97 + Math.random() * 0.06, true);
      return;
    }
    if (stage === 'start') {
      this.scheduleNoiseBurst(this.weaponBus, now, 0.018, 'bandpass', 3050, 1650, 3.8, 0.24);
      this.scheduleNoiseBurst(this.weaponBus, now + 0.02, 0.095, 'bandpass', 1320, 620, 1.9, 0.18);
    } else {
      this.scheduleNoiseBurst(this.weaponBus, now, 0.048, 'lowpass', 540, 180, 1.1, 0.3);
      this.scheduleNoiseBurst(this.weaponBus, now + 0.088, 0.034, 'bandpass', 2600, 1620, 2.8, 0.26);
    }
  }

  public playFootstep(material: SurfaceMaterial, isSprint: boolean): void {
    if (!this.ctx || !this.noiseBuffer || !this.foleyBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const matKey: AudioBufferKey =
      material === 'metal'
        ? 'step_metal'
        : material === 'dirt'
          ? 'step_dirt'
          : material === 'wood'
            ? 'step_wood'
            : 'step_concrete';
    const recorded = this.loadedKeys.has(matKey);
    this.recordSourceEvent({
      soundKey: matKey,
      bus: 'playerFoley',
      sourceSystem: isSprint ? 'PlayerController.sprintStep' : 'PlayerController.walkStep',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: 220,
    });
    if (recorded) {
      this.playRecordedOrBuffer(
        matKey,
        this.foleyBus,
        isSprint ? 0.38 : 0.24,
        now,
        0.92 + Math.random() * 0.16,
      );
      return;
    }
    const level = isSprint ? 0.2 : 0.125;
    const jitter = 0.92 + Math.random() * 0.16;
    if (material === 'metal') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.065, 'lowpass', 360 * jitter, 140, 0.9, level * 1.15);
      this.scheduleNoiseBurst(this.foleyBus, now, 0.085, 'bandpass', 720 * jitter, 540 * jitter, 4.5, level * 0.72);
    } else if (material === 'dirt') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.065, 'lowpass', 260 * jitter, 120, 0.8, level * 0.95);
      this.scheduleNoiseBurst(this.foleyBus, now + 0.012, 0.095, 'bandpass', 1350 * jitter, 680, 1.1, level * 0.85);
    } else if (material === 'wood') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.06, 'bandpass', 340 * jitter, 190, 2.2, level * 1.1);
    } else {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.055, 'lowpass', 320 * jitter, 130, 0.9, level * 1.1);
      this.scheduleNoiseBurst(this.foleyBus, now + 0.025, 0.052, 'bandpass', 980 * jitter, 520, 1.2, level * 0.55);
    }
  }

  public playLanding(material: SurfaceMaterial, impactSpeed = 5.5): void {
    if (!this.ctx || !this.noiseBuffer || !this.foleyBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const landKey: AudioBufferKey =
      material === 'metal'
        ? 'land_metal'
        : material === 'dirt'
          ? 'land_dirt'
          : material === 'wood'
            ? 'land_wood'
            : 'land_concrete';
    const intensity = clamp01((Math.abs(impactSpeed) - 2.5) / 8.5);
    const gainLevel = 0.34 + intensity * 0.3;
    const recorded = this.loadedKeys.has(landKey);
    this.recordSourceEvent({
      soundKey: landKey,
      bus: 'playerFoley',
      sourceSystem: 'PlayerController.land',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: 420,
    });
    if (recorded) {
      this.playRecordedOrBuffer(
        landKey,
        this.foleyBus,
        gainLevel,
        now,
        0.95 + Math.random() * 0.1,
        true,
        this.listenerCourtyardSend,
        this.listenerWarehouseSend,
      );
      return;
    }
    this.scheduleNoiseBurst(this.foleyBus, now, 0.12, 'lowpass', 280, 95, 0.9, gainLevel * 0.55);
    this.scheduleNoiseBurst(this.foleyBus, now + 0.015, 0.09, 'bandpass', 850, 320, 1.3, gainLevel * 0.35);
  }

  public playImpact(material: SurfaceMaterial, spatial?: SpatialAudioTarget): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 55, 'combatFx');
    if (!out) return;

    const now = this.ctx.currentTime + out.delaySec;
    const matKey: AudioBufferKey =
      material === 'metal' || material === 'armor'
        ? 'impact_metal'
        : material === 'wood'
          ? 'impact_wood'
          : material === 'glass'
            ? 'impact_glass'
            : material === 'dirt'
              ? 'impact_dirt'
              : material === 'flesh'
                ? 'impact_flesh'
                : 'impact_concrete';

    const recorded = this.loadedKeys.has(matKey);
    this.recordSourceEvent({
      soundKey: matKey,
      bus: 'combatFx',
      sourceSystem: 'ProjectileSystem.surfaceImpact',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 360,
    });

    if (recorded) {
      this.playRecordedOrBuffer(
        matKey,
        out.node,
        0.48 * out.attenuation,
        now,
        0.93 + Math.random() * 0.14,
        true,
        out.courtyardSend,
        out.warehouseSend,
      );
      return;
    }

    if (material === 'metal' || material === 'armor') {
      this.scheduleNoiseBurst(out.node, now, 0.045, 'bandpass', 2800, 1200, 2.2, 0.22 * out.attenuation);
    } else if (material === 'glass') {
      this.scheduleNoiseBurst(out.node, now, 0.14, 'highpass', 2400, 1400, 0.8, 0.24 * out.attenuation);
    } else if (material === 'flesh') {
      this.scheduleNoiseBurst(out.node, now, 0.055, 'lowpass', 620, 210, 0.9, 0.2 * out.attenuation);
    } else {
      const fStart = material === 'wood' ? 920 : material === 'dirt' ? 680 : 1450;
      const fEnd = material === 'wood' ? 320 : material === 'dirt' ? 240 : 480;
      this.scheduleNoiseBurst(out.node, now, 0.075, 'bandpass', fStart, fEnd, 1.1, 0.23 * out.attenuation);
    }
  }

  public playHitmarker(
    isHeadshot: boolean,
    isKill: boolean,
    kind?: 'body' | 'head' | 'kill' | 'armor' | 'armor_break',
  ): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const hitKind = kind ?? (isKill ? 'kill' : isHeadshot ? 'head' : 'body');
    const now = this.ctx.currentTime;

    if (hitKind === 'armor_break') {
      this.playArmorBreak();
      return;
    }

    this.recordSourceEvent({
      soundKey: `hitmarker_${hitKind}`,
      bus: 'ui',
      sourceSystem: 'ProjectileSystem.hitConfirm',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 90,
    });

    if (hitKind === 'armor') {
      this.scheduleNoiseBurst(this.uiBus, now, 0.024, 'bandpass', 2900, 1600, 3.6, 0.2);
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1580, now);
      osc.frequency.exponentialRampToValueAtTime(1040, now + 0.042);
      g.gain.setValueAtTime(0.14, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(now);
      osc.stop(now + 0.055);
      return;
    }

    if (hitKind === 'head') {
      this.scheduleNoiseBurst(this.uiBus, now, 0.042, 'bandpass', 2550, 920, 1.8, 0.26);
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1820, now);
      osc.frequency.exponentialRampToValueAtTime(2260, now + 0.045);
      g.gain.setValueAtTime(0.16, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(now);
      osc.stop(now + 0.068);
      return;
    }

    if (hitKind === 'kill') {
      this.scheduleNoiseBurst(this.uiBus, now, 0.045, 'lowpass', 480, 140, 1.0, 0.28);
      this.scheduleNoiseBurst(this.uiBus, now + 0.006, 0.024, 'bandpass', 2400, 1450, 2.4, 0.2);
      const chime = this.ctx.createOscillator();
      const cg = this.ctx.createGain();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(1180, now + 0.01);
      chime.frequency.exponentialRampToValueAtTime(1540, now + 0.075);
      cg.gain.setValueAtTime(0.15, now + 0.01);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      chime.connect(cg);
      cg.connect(this.uiBus);
      chime.start(now + 0.01);
      chime.stop(now + 0.095);
      return;
    }

    this.scheduleNoiseBurst(this.uiBus, now, 0.032, 'bandpass', 1050, 380, 1.4, 0.22);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.036);
    g.gain.setValueAtTime(0.12, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
    osc.connect(g);
    g.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.048);
  }

  public playExplosion(spatial?: SpatialAudioTarget): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 95, 'combatFx');
    if (!out) return;

    this.duckMusic(0.32, 0.55);
    const now = this.ctx.currentTime + out.delaySec;
    const recorded = this.loadedKeys.has('explosion');
    this.recordSourceEvent({
      soundKey: 'explosion',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.detonate',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 980,
    });

    if (recorded) {
      this.playRecordedOrBuffer(
        'explosion',
        out.node,
        0.92 * out.attenuation,
        now,
        0.95 + Math.random() * 0.1,
        true,
        out.courtyardSend,
        out.warehouseSend,
      );
      return;
    }

    const osc = this.ctx.createOscillator();
    const oscGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(102, now);
    osc.frequency.exponentialRampToValueAtTime(26, now + 0.68);
    oscGain.gain.setValueAtTime(0.75 * out.attenuation, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.74);
    osc.connect(oscGain);
    oscGain.connect(out.node);
    osc.start(now);
    osc.stop(now + 0.76);
    this.scheduleNoiseBurst(out.node, now, 0.11, 'bandpass', 1800, 420, 0.85, 0.55 * out.attenuation);
    this.scheduleNoiseBurst(out.node, now + 0.08, 0.45, 'bandpass', 1100, 320, 0.9, 0.24 * out.attenuation);
  }

  public playUiConfirm(): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'ui_confirm',
      bus: 'ui',
      sourceSystem: 'UI.confirm',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 95,
    });
    this.scheduleNoiseBurst(this.uiBus, now, 0.014, 'bandpass', 3100, 1750, 3.2, 0.11);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2100;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(640, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.065);
    g.gain.setValueAtTime(0.1, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  public playGrenadePinPull(): void {
    if (!this.ctx || !this.noiseBuffer || !this.combatFxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'grenade_pin',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.cookGrenade',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 90,
    });
    this.scheduleNoiseBurst(this.combatFxBus, now, 0.025, 'bandpass', 3200, 1850, 3.8, 0.16);
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2850, now + 0.015);
    osc.frequency.exponentialRampToValueAtTime(1950, now + 0.075);
    g.gain.setValueAtTime(0.09, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    osc.connect(g);
    g.connect(this.combatFxBus);
    osc.start(now + 0.015);
    osc.stop(now + 0.085);
  }

  public playGrenadeThrow(): void {
    if (!this.ctx || !this.noiseBuffer || !this.combatFxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'grenade_throw',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.throwGrenade',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 200,
    });
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1650, now);
    osc.frequency.exponentialRampToValueAtTime(920, now + 0.05);
    og.gain.setValueAtTime(0.14, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(og);
    og.connect(this.combatFxBus);
    osc.start(now);
    osc.stop(now + 0.06);
    this.scheduleNoiseBurst(this.combatFxBus, now + 0.04, 0.15, 'bandpass', 620, 1400, 1.1, 0.18);
  }

  public playGrenadeBounce(spatial?: SpatialAudioTarget): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 42, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    this.recordSourceEvent({
      soundKey: 'grenade_bounce',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.bounce',
      playbackMode: 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 60,
    });
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980 + Math.random() * 240, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.045);
    g.gain.setValueAtTime(0.18 * out.attenuation, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g);
    g.connect(out.node);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playSmokeHiss(spatial?: SpatialAudioTarget): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 55, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    this.recordSourceEvent({
      soundKey: 'smoke_hiss',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.smoke',
      playbackMode: 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 1350,
    });
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1850;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32 * out.attenuation, now);
    g.gain.exponentialRampToValueAtTime(0.02 * out.attenuation, now + 1.3);
    src.connect(filter);
    filter.connect(g);
    g.connect(out.node);
    src.start(now);
    src.stop(now + 1.35);
  }

  public playVault(): void {
    if (!this.ctx || !this.noiseBuffer || !this.foleyBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'vault',
      bus: 'playerFoley',
      sourceSystem: 'PlayerController.vault',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 190,
    });
    this.scheduleNoiseBurst(this.foleyBus, now, 0.16, 'lowpass', 520, 220, 1.0, 0.24);
  }

  public playSupersonicCrack(spatial?: SpatialAudioTarget): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 28, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime;
    const recorded = this.loadedKeys.has('bullet_whizz');
    this.recordSourceEvent({
      soundKey: 'bullet_whizz',
      bus: 'combatFx',
      sourceSystem: 'ProjectileSystem.nearMiss',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 260,
    });
    this.playRecordedOrBuffer(
      'bullet_whizz',
      out.node,
      0.58 * out.attenuation,
      now,
      0.92 + Math.random() * 0.16,
      true,
      out.courtyardSend,
      out.warehouseSend,
    );
  }

  public playShellClink(): void {
    if (!this.ctx || !this.combatFxBus || this.ctx.state !== 'running') return;
    this.recordSourceEvent({
      soundKey: 'shell_clink',
      bus: 'combatFx',
      sourceSystem: 'CombatSystem.shellEject',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 350,
    });
    for (const [delay, amp, freq] of [
      [0.22, 0.032, 3450 + Math.random() * 480],
      [0.31, 0.018, 3750 + Math.random() * 520],
    ]) {
      const t = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, t + 0.028);
      g.gain.setValueAtTime(amp, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      osc.connect(g);
      g.connect(this.combatFxBus);
      osc.start(t);
      osc.stop(t + 0.036);
    }
  }

  public playArmorBreak(): void {
    if (!this.ctx || !this.noiseBuffer || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'armor_break',
      bus: 'ui',
      sourceSystem: 'ProjectileSystem.armorBreak',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 150,
    });
    this.scheduleNoiseBurst(this.uiBus, now, 0.14, 'highpass', 1600, 1600, 0.8, 0.32);
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1480, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.12);
    oGain.gain.setValueAtTime(0.22, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
    osc.connect(oGain);
    oGain.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  public playHeadshotCrunch(): void {
    if (!this.ctx || !this.noiseBuffer || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'headshot_crunch',
      bus: 'ui',
      sourceSystem: 'ProjectileSystem.headshot',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 95,
    });
    this.scheduleNoiseBurst(this.uiBus, now, 0.085, 'bandpass', 2200, 680, 1.4, 0.38);
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1920, now);
    osc.frequency.exponentialRampToValueAtTime(2850, now + 0.045);
    oGain.gain.setValueAtTime(0.18, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(oGain);
    oGain.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  public playPickup(kind: 'armor' | 'medkit' | 'ammo'): void {
    if (!this.ctx || !this.noiseBuffer || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: `pickup_${kind}`,
      bus: 'ui',
      sourceSystem: 'MissionController.pickup',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 140,
    });
    if (kind === 'armor') {
      this.scheduleNoiseBurst(this.uiBus, now, 0.06, 'bandpass', 950, 1450, 1.4, 0.16);
      this.scheduleNoiseBurst(this.uiBus, now + 0.035, 0.045, 'bandpass', 1800, 1100, 2.2, 0.18);
    } else if (kind === 'medkit') {
      this.scheduleNoiseBurst(this.uiBus, now, 0.09, 'bandpass', 1600, 2400, 1.5, 0.14);
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now + 0.03);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.11);
      g.gain.setValueAtTime(0.11, now + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(g);
      g.connect(this.uiBus);
      osc.start(now + 0.03);
      osc.stop(now + 0.15);
    } else {
      this.scheduleNoiseBurst(this.uiBus, now, 0.03, 'bandpass', 2200, 1300, 2.4, 0.18);
      this.scheduleNoiseBurst(this.uiBus, now + 0.035, 0.045, 'lowpass', 720, 280, 1.0, 0.18);
    }
  }

  public playDoorToggle(opening: boolean): void {
    if (!this.ctx || !this.noiseBuffer || !this.environmentBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const recorded = this.loadedKeys.has('door_toggle');
    this.recordSourceEvent({
      soundKey: 'door_toggle',
      bus: 'environment',
      sourceSystem: 'MissionController.doorInteract',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: 420,
    });
    if (recorded) {
      this.playRecordedOrBuffer(
        'door_toggle',
        this.environmentBus,
        0.52,
        now,
        opening ? 1.04 : 0.92,
        true,
        this.listenerCourtyardSend,
        this.listenerWarehouseSend,
      );
      return;
    }
    this.scheduleNoiseBurst(this.environmentBus, now, 0.032, 'bandpass', 1950, 1100, 2.5, 0.2);
    this.scheduleNoiseBurst(
      this.environmentBus,
      now + 0.025,
      0.21,
      'bandpass',
      opening ? 290 : 340,
      opening ? 480 : 180,
      1.6,
      0.22,
    );
  }

  public playSpatialReload(spatial: SpatialAudioTarget): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 34, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    const recorded = this.loadedKeys.has('reload_start');
    this.recordSourceEvent({
      soundKey: 'enemy_reload',
      bus: 'combatFx',
      sourceSystem: 'EnemySystem.reload',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 300,
    });
    if (recorded) {
      this.playRecordedOrBuffer('reload_start', out.node, 0.36 * out.attenuation, now, 0.96, true);
      return;
    }
    this.scheduleNoiseBurst(out.node, now, 0.03, 'bandpass', 2100, 1200, 2.6, 0.18 * out.attenuation);
  }

  public playRicochet(spatial?: SpatialAudioTarget): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 45, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    this.recordSourceEvent({
      soundKey: 'ricochet',
      bus: 'combatFx',
      sourceSystem: 'ProjectileSystem.ricochet',
      playbackMode: 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 160,
    });
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    const startFreq = 2650 + Math.random() * 550;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(980 + Math.random() * 220, now + 0.14);
    g.gain.setValueAtTime(0.18 * out.attenuation, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    osc.connect(g);
    g.connect(out.node);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  public playLowAmmoClick(): void {
    if (!this.ctx || !this.weaponBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + 0.014;
    this.recordSourceEvent({
      soundKey: 'low_ammo_click',
      bus: 'weapons',
      sourceSystem: 'CombatSystem.lowAmmo',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 30,
    });
    this.scheduleNoiseBurst(this.weaponBus, now, 0.015, 'bandpass', 2950, 1900, 4.0, 0.12);
  }

  public playMeleeStrike(connected: boolean): void {
    if (!this.ctx || !this.noiseBuffer || !this.combatFxBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const recordedHit = connected && this.loadedKeys.has('melee_hit');
    this.recordSourceEvent({
      soundKey: connected ? 'melee_hit' : 'melee_swing',
      bus: 'combatFx',
      sourceSystem: 'CombatSystem.meleeStrike',
      playbackMode: recordedHit ? 'recorded' : 'procedural',
      spatialDistM: null,
      durationMs: 180,
    });
    this.scheduleNoiseBurst(this.combatFxBus, now, 0.14, 'bandpass', 520, 220, 1.2, 0.28);
    if (recordedHit) {
      this.playRecordedOrBuffer('melee_hit', this.combatFxBus, 0.62, now + 0.02, 0.96, true);
    } else if (connected) {
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(155, now + 0.02);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.16);
      og.gain.setValueAtTime(0.42, now + 0.02);
      og.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
      osc.connect(og);
      og.connect(this.combatFxBus);
      osc.start(now + 0.02);
      osc.stop(now + 0.18);
    }
  }

  public playFlashbang(spatial: SpatialAudioTarget | undefined, blindStrength: number): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 55, 'combatFx');
    if (!out) return;

    const now = this.ctx.currentTime + out.delaySec;
    this.recordSourceEvent({
      soundKey: 'flashbang_concussion',
      bus: 'combatFx',
      sourceSystem: 'OrdnanceSystem.flashbang',
      playbackMode: 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 250,
    });
    const concSrc = this.ctx.createBufferSource();
    concSrc.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(1400, now);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.75 * out.attenuation, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    concSrc.connect(hp);
    hp.connect(cg);
    cg.connect(out.node);
    concSrc.start(now);
    concSrc.stop(now + 0.25);

    // Optional flashbang high-frequency ear ringing: strictly opt-in, disabled by default
    if (this.flashbangRingEnabled && blindStrength > 0.14 && this.tinnitusBus) {
      this.recordSourceEvent({
        soundKey: 'flashbang_ear_ring',
        bus: 'tinnitus',
        sourceSystem: 'OrdnanceSystem.flashbangRing',
        playbackMode: 'procedural',
        spatialDistM: null,
        durationMs: 2600,
      });
      const ring = this.ctx.createOscillator();
      const rg = this.ctx.createGain();
      ring.type = 'sine';
      ring.frequency.setValueAtTime(3450, now);
      ring.frequency.exponentialRampToValueAtTime(3120, now + 1.9);
      const peak = Math.min(0.16, 0.04 + blindStrength * 0.12);
      rg.gain.setValueAtTime(peak, now + 0.02);
      rg.gain.exponentialRampToValueAtTime(0.0005, now + 1.4 + blindStrength * 1.1);
      ring.connect(rg);
      rg.connect(this.tinnitusBus);
      ring.start(now + 0.02);
      ring.stop(now + 2.6);
    }
  }

  public playShopPurchase(): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: 'shop_purchase',
      bus: 'ui',
      sourceSystem: 'QuartermasterModal.purchase',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: 200,
    });
    this.scheduleNoiseBurst(this.uiBus, now, 0.022, 'bandpass', 2400, 1200, 2.8, 0.16);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2200;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(540, now);
    osc.frequency.setValueAtTime(760, now + 0.048);
    osc.frequency.setValueAtTime(1020, now + 0.095);
    g.gain.setValueAtTime(0.11, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playWaveAlert(isBoss: boolean): void {
    if (!this.ctx || !this.uiBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: isBoss ? 'wave_alert_boss' : 'wave_alert',
      bus: 'ui',
      sourceSystem: 'MissionController.waveAlert',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: isBoss ? 540 : 360,
    });
    const pulses = isBoss ? 3 : 2;
    for (let p = 0; p < pulses; p++) {
      const t = now + p * 0.18;
      this.scheduleNoiseBurst(this.uiBus, t, 0.028, 'bandpass', 2150, 1500, 2.6, 0.12);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isBoss ? 460 : 780;
      bp.Q.value = 1.6;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(isBoss ? 295 : 590, t);
      osc.frequency.exponentialRampToValueAtTime(isBoss ? 205 : 820, t + 0.13);
      g.gain.setValueAtTime(isBoss ? 0.18 : 0.13, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(bp);
      bp.connect(g);
      g.connect(this.uiBus);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  public playEnemyFootstep(
    spatial: SpatialAudioTarget,
    isSprint: boolean,
    isHeavy: boolean,
  ): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 32, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    const recorded = this.loadedKeys.has('step_concrete');
    this.recordSourceEvent({
      soundKey: 'enemy_footstep',
      bus: 'combatFx',
      sourceSystem: 'EnemySystem.footstep',
      playbackMode: recorded ? 'recorded' : 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 220,
    });
    const level = (isSprint ? 0.28 : 0.17) * (isHeavy ? 1.3 : 1.0) * out.attenuation;
    if (recorded) {
      this.playRecordedOrBuffer(
        'step_concrete',
        out.node,
        level * 1.15,
        now,
        isHeavy ? 0.84 : 0.94 + Math.random() * 0.12,
      );
      return;
    }
    this.scheduleNoiseBurst(out.node, now, 0.06, 'lowpass', isHeavy ? 220 : 320, 110, 0.9, level);
  }

  public playGearRustle(kind: 'ads' | 'crouch' | 'prone' | 'slide' | 'switch' | 'vault'): void {
    if (!this.ctx || !this.noiseBuffer || !this.foleyBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    this.recordSourceEvent({
      soundKey: `gear_${kind}`,
      bus: 'playerFoley',
      sourceSystem: 'PlayerController.gearFoley',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: kind === 'slide' ? 340 : 140,
    });
    const jitter = 0.92 + Math.random() * 0.16;
    if (kind === 'ads') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.065, 'bandpass', 1050 * jitter, 640, 1.5, 0.085);
    } else if (kind === 'crouch') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.11, 'bandpass', 880 * jitter, 460, 1.3, 0.095);
    } else if (kind === 'prone') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.18, 'bandpass', 1120 * jitter, 340, 1.1, 0.14);
      this.scheduleNoiseBurst(this.foleyBus, now + 0.025, 0.11, 'lowpass', 240 * jitter, 95, 0.9, 0.14);
    } else if (kind === 'slide') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.34, 'bandpass', 1450 * jitter, 520, 1.0, 0.17);
      this.scheduleNoiseBurst(this.foleyBus, now + 0.03, 0.24, 'lowpass', 380 * jitter, 160, 0.9, 0.14);
    } else if (kind === 'switch') {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.12, 'bandpass', 1180 * jitter, 760, 1.5, 0.11);
      this.scheduleNoiseBurst(this.foleyBus, now + 0.055, 0.022, 'bandpass', 2750 * jitter, 1650, 3.4, 0.085);
    } else {
      this.scheduleNoiseBurst(this.foleyBus, now, 0.14, 'bandpass', 960 * jitter, 420, 1.2, 0.13);
    }
  }

  public playBreathCycle(intensity: number, isGasp: boolean): void {
    if (!this.ctx || !this.noiseBuffer || !this.foleyBus || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const clamped = clamp01(intensity);
    const level = isGasp ? 0.135 : 0.055 + clamped * 0.065;
    const inhaleDur = isGasp ? 0.18 : 0.22;
    const exhaleDur = isGasp ? 0.24 : 0.28;
    this.recordSourceEvent({
      soundKey: isGasp ? 'breath_gasp' : 'breath_cycle',
      bus: 'playerFoley',
      sourceSystem: 'PlayerController.staminaBreath',
      playbackMode: 'procedural',
      spatialDistM: null,
      durationMs: Math.round((inhaleDur + exhaleDur + 0.05) * 1000),
    });
    this.scheduleNoiseBurst(this.foleyBus, now, inhaleDur, 'bandpass', 420, 560, 2.2, level * 0.85);
    const exStart = now + inhaleDur + 0.04;
    this.scheduleNoiseBurst(this.foleyBus, exStart, exhaleDur, 'bandpass', 460, 280, 1.8, level);
  }

  private getOrCreateRadioShaper(): WaveShaperNode {
    if (this.radioWaveShaper) return this.radioWaveShaper;
    const shaper = this.ctx!.createWaveShaper();
    const samples = 256;
    const curve = new Float32Array(samples);
    for (let i = 0; i < samples; i++) {
      const x = (i / (samples - 1)) * 2 - 1;
      curve[i] = Math.tanh(x * 2.4) / Math.tanh(2.4);
    }
    shaper.curve = curve;
    this.radioWaveShaper = shaper;
    return shaper;
  }

  public playEnemyRadioBark(
    kind: 'contact' | 'flank' | 'reload' | 'grenade',
    spatial?: SpatialAudioTarget,
    pitchScale = 1.0,
  ): void {
    if (!this.ctx || !this.noiseBuffer || this.ctx.state !== 'running') return;
    const out = this.createSpatialOut(spatial, 58, 'combatFx');
    if (!out) return;
    const now = this.ctx.currentTime + out.delaySec;
    this.recordSourceEvent({
      soundKey: `enemy_radio_${kind}`,
      bus: 'combatFx',
      sourceSystem: 'EnemySystem.radioComms',
      playbackMode: 'procedural',
      spatialDistM: out.distMeters,
      durationMs: 480,
    });

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 390;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2650;
    const shaper = this.getOrCreateRadioShaper();
    const radioBus = this.ctx.createGain();
    radioBus.gain.value = 0.24 * out.attenuation;

    hp.connect(shaper);
    shaper.connect(lp);
    lp.connect(radioBus);
    radioBus.connect(out.node);
    this.connectReverbSends(radioBus, out.courtyardSend, out.warehouseSend, 0.55);

    const ptt = this.ctx.createOscillator();
    const pttG = this.ctx.createGain();
    ptt.type = 'sine';
    ptt.frequency.setValueAtTime(1760, now);
    ptt.frequency.exponentialRampToValueAtTime(1380, now + 0.02);
    pttG.gain.setValueAtTime(0.22, now);
    pttG.gain.exponentialRampToValueAtTime(0.001, now + 0.024);
    ptt.connect(pttG);
    pttG.connect(hp);
    ptt.start(now);
    ptt.stop(now + 0.026);
    this.scheduleNoiseBurst(hp, now, 0.032, 'bandpass', 2100, 1650, 2.0, 0.24);

    const patterns: Record<
      'contact' | 'flank' | 'reload' | 'grenade',
      { delay: number; dur: number; f0Start: number; f0End: number; f1: number; f2: number }[]
    > = {
      contact: [
        { delay: 0.035, dur: 0.11, f0Start: 138, f0End: 152, f1: 680, f2: 1280 },
        { delay: 0.16, dur: 0.12, f0Start: 154, f0End: 126, f1: 580, f2: 1850 },
        { delay: 0.295, dur: 0.15, f0Start: 146, f0End: 112, f1: 640, f2: 1420 },
      ],
      flank: [
        { delay: 0.035, dur: 0.13, f0Start: 144, f0End: 162, f1: 660, f2: 1740 },
        { delay: 0.18, dur: 0.15, f0Start: 158, f0End: 124, f1: 480, f2: 2050 },
      ],
      reload: [
        { delay: 0.035, dur: 0.09, f0Start: 128, f0End: 142, f1: 460, f2: 1920 },
        { delay: 0.14, dur: 0.12, f0Start: 146, f0End: 134, f1: 560, f2: 1180 },
        { delay: 0.275, dur: 0.13, f0Start: 130, f0End: 108, f1: 440, f2: 1860 },
      ],
      grenade: [
        { delay: 0.03, dur: 0.13, f0Start: 164, f0End: 184, f1: 720, f2: 1340 },
        { delay: 0.175, dur: 0.16, f0Start: 176, f0End: 132, f1: 620, f2: 1160 },
      ],
    };

    const syllables = patterns[kind];
    let lastEnd = 0.28;
    for (let s = 0; s < syllables.length; s++) {
      const syl = syllables[s];
      const st = now + syl.delay;
      const en = st + syl.dur;
      lastEnd = Math.max(lastEnd, syl.delay + syl.dur);
      const glottal = this.ctx.createOscillator();
      glottal.type = 'sawtooth';
      glottal.frequency.setValueAtTime(syl.f0Start * pitchScale, st);
      glottal.frequency.linearRampToValueAtTime(syl.f0End * pitchScale, en);
      const f1 = this.ctx.createBiquadFilter();
      f1.type = 'bandpass';
      f1.frequency.value = syl.f1;
      f1.Q.value = 4.2;
      const f2 = this.ctx.createBiquadFilter();
      f2.type = 'bandpass';
      f2.frequency.value = syl.f2;
      f2.Q.value = 5.0;
      const sylEnv = this.ctx.createGain();
      sylEnv.gain.setValueAtTime(0.001, st);
      sylEnv.gain.linearRampToValueAtTime(0.55, st + 0.018);
      sylEnv.gain.exponentialRampToValueAtTime(0.002, en);
      glottal.connect(f1);
      glottal.connect(f2);
      f1.connect(sylEnv);
      f2.connect(sylEnv);
      sylEnv.connect(hp);
      glottal.start(st);
      glottal.stop(en + 0.01);
      this.scheduleNoiseBurst(hp, st, Math.min(0.04, syl.dur * 0.4), 'bandpass', syl.f2, syl.f1, 2.4, 0.28);
    }
    this.scheduleNoiseBurst(hp, now + lastEnd + 0.015, 0.055, 'bandpass', 2250, 1500, 1.4, 0.26);
  }

  public updateChopperAudio(active: boolean, distMeters: number, altitudeMeters = 18): void {
    this.chopperActive = active;
    if (!this.ctx || !this.combatFxBus) return;
    const t = this.ctx.currentTime;
    if (!active) {
      if (this.chopperMasterGain) {
        this.chopperMasterGain.gain.setTargetAtTime(0, t, 0.16);
      }
      return;
    }
    if (this.ctx.state !== 'running') return;

    if (!this.chopperMasterGain && this.noiseBuffer) {
      const master = this.ctx.createGain();
      master.gain.value = 0;
      master.connect(this.combatFxBus);

      const turbOscA = this.ctx.createOscillator();
      turbOscA.type = 'triangle';
      turbOscA.frequency.value = 415;
      const turbOscB = this.ctx.createOscillator();
      turbOscB.type = 'sine';
      turbOscB.frequency.value = 830;
      const turbBp = this.ctx.createBiquadFilter();
      turbBp.type = 'bandpass';
      turbBp.frequency.value = 680;
      turbBp.Q.value = 1.4;
      const turbGain = this.ctx.createGain();
      turbGain.gain.value = 0.045;
      turbOscA.connect(turbBp);
      turbOscB.connect(turbBp);
      turbBp.connect(turbGain);
      turbGain.connect(master);
      turbOscA.start();
      turbOscB.start();

      const rotorNoise = this.ctx.createBufferSource();
      rotorNoise.buffer = this.noiseBuffer;
      rotorNoise.loop = true;
      const rotorNoiseLp = this.ctx.createBiquadFilter();
      rotorNoiseLp.type = 'lowpass';
      rotorNoiseLp.frequency.value = 260;
      rotorNoiseLp.Q.value = 1.8;

      const rotorSubOsc = this.ctx.createOscillator();
      rotorSubOsc.type = 'triangle';
      rotorSubOsc.frequency.value = 27.5;
      const rotorSubGain = this.ctx.createGain();
      rotorSubGain.gain.value = 0.35;

      const rotorGain = this.ctx.createGain();
      rotorGain.gain.value = 0.06;

      const shaper = this.ctx.createWaveShaper();
      const curve = new Float32Array(256);
      for (let i = 0; i < 256; i++) {
        const x = (i / 255) * 2 - 1;
        const pos = Math.max(0, x);
        curve[i] = Math.pow(pos, 2.2) * 2 - 0.55;
      }
      shaper.curve = curve;

      const rotorLfo = this.ctx.createOscillator();
      rotorLfo.type = 'sine';
      rotorLfo.frequency.value = 11.6;
      const rotorLfoGain = this.ctx.createGain();
      rotorLfoGain.gain.value = 0.36;

      rotorLfo.connect(shaper);
      shaper.connect(rotorLfoGain);
      rotorLfoGain.connect(rotorGain.gain);

      rotorNoise.connect(rotorNoiseLp);
      rotorNoiseLp.connect(rotorGain);
      rotorSubOsc.connect(rotorSubGain);
      rotorSubGain.connect(rotorGain);
      rotorGain.connect(master);

      rotorNoise.start();
      rotorSubOsc.start();
      rotorLfo.start();

      const tailOsc = this.ctx.createOscillator();
      tailOsc.type = 'sawtooth';
      tailOsc.frequency.value = 96;
      const tailBp = this.ctx.createBiquadFilter();
      tailBp.type = 'bandpass';
      tailBp.frequency.value = 240;
      tailBp.Q.value = 2.0;
      const tailGain = this.ctx.createGain();
      tailGain.gain.value = 0.04;
      const tailLfo = this.ctx.createOscillator();
      tailLfo.type = 'sine';
      tailLfo.frequency.value = 24;
      const tailLfoGain = this.ctx.createGain();
      tailLfoGain.gain.value = 0.025;
      tailLfo.connect(tailLfoGain);
      tailLfoGain.connect(tailGain.gain);
      tailOsc.connect(tailBp);
      tailBp.connect(tailGain);
      tailGain.connect(master);
      tailOsc.start();
      tailLfo.start();

      this.chopperMasterGain = master;
      this.chopperTurbineOscA = turbOscA;
      this.chopperTurbineOscB = turbOscB;
      this.chopperTurbineGain = turbGain;
      this.chopperRotorNoiseSrc = rotorNoise;
      this.chopperRotorSubOsc = rotorSubOsc;
      this.chopperRotorLfo = rotorLfo;
      this.chopperRotorShaper = shaper;
      this.chopperRotorLfoGain = rotorLfoGain;
      this.chopperRotorGain = rotorGain;
      this.chopperTailOsc = tailOsc;
      this.chopperTailLfo = tailLfo;
      this.chopperTailLfoGain = tailLfoGain;
      this.chopperTailGain = tailGain;
    }

    const prox = clamp01(1 - distMeters / 96);
    const lowAltBoost = clamp01(1 - altitudeMeters / 52);
    this.chopperMasterGain?.gain.setTargetAtTime(prox * (0.28 + lowAltBoost * 0.24), t, 0.22);
    if (this.chopperTurbineOscA && this.chopperTurbineOscB) {
      const spoolHz = 395 + lowAltBoost * 38;
      this.chopperTurbineOscA.frequency.setTargetAtTime(spoolHz, t, 0.25);
      this.chopperTurbineOscB.frequency.setTargetAtTime(spoolHz * 2.0, t, 0.25);
    }
    if (this.chopperRotorLfoGain) {
      this.chopperRotorLfoGain.gain.setTargetAtTime(0.24 + lowAltBoost * 0.26, t, 0.22);
    }
  }

  public getAssetAuditReport(): AudioManifestReport {
    const entries = Array.from(this.manifestStatus.values());
    let loaded = 0;
    let missing = 0;
    let decodeError = 0;
    let proceduralFallbacks = 0;
    for (const e of entries) {
      if (e.status === 'loaded') loaded++;
      else if (e.status === 'missing') missing++;
      else if (e.status === 'decode_error') decodeError++;
      if (e.fallbackUsed) proceduralFallbacks++;
    }
    return {
      total: entries.length,
      loaded,
      missing,
      decodeError,
      proceduralFallbacks,
      entries,
    };
  }

  public getDiagnosticSnapshot(): AudioDiagnosticSnapshot {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.activeSources = this.activeSources.filter((s) => now - s.startedAtMs <= s.durationMs);

    const persistentLoops: AudioActiveSourceInfo[] = [];
    if (this.ambientSource) {
      const ambKey = this.getActiveAmbienceKey();
      persistentLoops.push({
        id: -1,
        soundKey: ambKey,
        bus: 'environment',
        sourceSystem: `Environment.ambience (${this.activeMapId})`,
        playbackMode: this.ambientLoadedKey ? 'recorded' : 'procedural',
        spatialDistM: null,
        startedAtMs: now,
        durationMs: 20000,
      });
    }
    if (this.musicExploreSource) {
      persistentLoops.push({
        id: -2,
        soundKey: 'music_stems',
        bus: 'music',
        sourceSystem: 'MusicDirector.adaptiveMix',
        playbackMode:
          this.loadedKeys.has('music_explore') || this.loadedKeys.has('music_combat')
            ? 'recorded'
            : 'procedural',
        spatialDistM: null,
        startedAtMs: now,
        durationMs: 8000,
      });
    }
    if (this.chopperActive) {
      persistentLoops.push({
        id: -3,
        soundKey: 'extraction_chopper',
        bus: 'combatFx',
        sourceSystem: 'ExtractionFinale.helicopter',
        playbackMode: 'procedural',
        spatialDistM: null,
        startedAtMs: now,
        durationMs: 1000,
      });
    }
    if (this.earRingOsc && this.lastEarRingGainValue > 0.0005) {
      persistentLoops.push({
        id: -4,
        soundKey: 'suppression_tinnitus_3920hz',
        bus: 'tinnitus',
        sourceSystem: 'SuppressionSystem.optionalEarRing',
        playbackMode: 'procedural',
        spatialDistM: null,
        startedAtMs: now,
        durationMs: 1000,
      });
    }

    const combinedActive = [...persistentLoops, ...this.activeSources];
    const eff = this.getEffectiveGains();

    const userGains: Record<AudioBusId, number> = {
      master: this.masterVolume,
      weapons: this.sfxVolume * this.subBusVolumes.weapons,
      playerFoley: this.sfxVolume * this.subBusVolumes.playerFoley,
      environment: this.sfxVolume * this.subBusVolumes.environment,
      combatFx: this.sfxVolume * this.subBusVolumes.combatFx,
      ui: this.sfxVolume * this.subBusVolumes.ui,
      music: this.musicVolume,
      tinnitus:
        this.suppressionTinnitusEnabled || this.flashbangRingEnabled
          ? this.sfxVolume * this.subBusVolumes.tinnitus
          : 0,
    };

    const buses = AUDIO_BUS_ORDER.map((desc) => ({
      id: desc.id,
      label: desc.label,
      userGain: Number(userGains[desc.id].toFixed(3)),
      effectiveGain: Number(eff[desc.id].toFixed(3)),
      solo: this.soloBus === desc.id,
      muted: this.mutedBuses.has(desc.id) || (desc.id === 'master' && this.muted),
      activeCount:
        desc.id === 'master'
          ? combinedActive.length
          : combinedActive.filter((s) => s.bus === desc.id).length,
    }));

    return {
      ctxState: this.ctx ? this.ctx.state : 'uninitialized',
      sampleRate: this.ctx ? this.ctx.sampleRate : 0,
      activeMapId: this.activeMapId,
      muted: this.muted,
      suppressionTinnitusEnabled: this.suppressionTinnitusEnabled,
      flashbangRingEnabled: this.flashbangRingEnabled,
      suppressionMuffleHz: this.lastSuppressionMuffleHz,
      earRingGain: this.lastEarRingGainValue,
      earRingOscActive: Boolean(this.earRingOsc),
      soloBus: this.soloBus,
      buses,
      activeSources: combinedActive,
      recentSources: [...this.recentSources],
      manifestReport: this.getAssetAuditReport(),
    };
  }

  public dispose(): void {
    this.disposed = true;
    try {
      this.ambientSource?.stop();
      this.musicExploreSource?.stop();
      this.musicCombatSource?.stop();
      this.earRingOsc?.stop();
      this.chopperTurbineOscA?.stop();
      this.chopperTurbineOscB?.stop();
      this.chopperRotorNoiseSrc?.stop();
      this.chopperRotorSubOsc?.stop();
      this.chopperRotorLfo?.stop();
      this.chopperTailOsc?.stop();
      this.chopperTailLfo?.stop();
      this.ctx?.close();
    } catch {
      // ignore close errors
    }
    this.earRingOsc = null;
    this.earRingGain = null;
    this.ambientSource = null;
    this.musicExploreSource = null;
    this.musicCombatSource = null;
    this.ctx = null;
  }
}
