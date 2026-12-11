import type {
  BarrelModId,
  ColorBlindMode,
  CrouchMode,
  DifficultyMode,
  GameSettings,
  MagazineModId,
  MapId,
  OpticModId,
  PerspectiveMode,
  QualityMode,
  WeaponId,
  WeaponLoadoutMap,
} from './types';
import { clampAccessibilityScalar } from './accessibility';
import { DEFAULT_AUDIO_BUS_VOLUMES } from './audioMath';
import { createDefaultWeaponMods, WEAPON_ORDER } from './weapons';

export type BindableAction =
  | 'moveForward'
  | 'moveBack'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'crouch'
  | 'prone'
  | 'jump'
  | 'fire'
  | 'reload'
  | 'interact'
  | 'melee'
  | 'throwGrenade'
  | 'cycleGrenade'
  | 'leanLeft'
  | 'leanRight'
  | 'switchPerspective'
  | 'fireMode'
  | 'inspect'
  | 'pause'
  | 'slot1'
  | 'slot2'
  | 'slot3'
  | 'slot4'
  | 'slot5';

export type KeybindMap = Record<BindableAction, string>;

export const DEFAULT_KEYBINDS: KeybindMap = {
  moveForward: 'KeyW',
  moveBack: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'KeyC',
  prone: 'KeyZ',
  jump: 'Space',
  fire: 'KeyF',
  reload: 'KeyR',
  interact: 'KeyE',
  melee: 'KeyT',
  throwGrenade: 'KeyG',
  cycleGrenade: 'KeyX',
  leanLeft: 'KeyQ',
  leanRight: 'KeyE',
  switchPerspective: 'KeyV',
  fireMode: 'KeyB',
  inspect: 'KeyH',
  pause: 'KeyP',
  slot1: 'Digit1',
  slot2: 'Digit2',
  slot3: 'Digit3',
  slot4: 'Digit4',
  slot5: 'Digit5',
};

export interface KeybindDescriptor {
  action: BindableAction;
  label: string;
  group: 'movement' | 'combat' | 'tactical' | 'loadout';
}

export const KEYBIND_DESCRIPTORS: readonly KeybindDescriptor[] = [
  { action: 'moveForward', label: 'Move Forward', group: 'movement' },
  { action: 'moveBack', label: 'Move Backward', group: 'movement' },
  { action: 'moveLeft', label: 'Strafe Left', group: 'movement' },
  { action: 'moveRight', label: 'Strafe Right', group: 'movement' },
  { action: 'sprint', label: 'Sprint / Hold Breath', group: 'movement' },
  { action: 'crouch', label: 'Crouch / Sprint-Slide', group: 'movement' },
  { action: 'prone', label: 'Prone / Crawl', group: 'movement' },
  { action: 'jump', label: 'Jump / Vault Obstacle', group: 'movement' },
  { action: 'fire', label: 'Keyboard Fire (Alt)', group: 'combat' },
  { action: 'reload', label: 'Reload Weapon', group: 'combat' },
  { action: 'melee', label: 'Tactical Melee Bash', group: 'combat' },
  { action: 'throwGrenade', label: 'Throw Grenade', group: 'combat' },
  { action: 'cycleGrenade', label: 'Swap Frag / Smoke', group: 'combat' },
  { action: 'fireMode', label: 'Cycle Fire Mode', group: 'combat' },
  { action: 'interact', label: 'Interact / Override', group: 'tactical' },
  { action: 'leanLeft', label: 'Peek / Lean Left', group: 'tactical' },
  { action: 'leanRight', label: 'Peek / Lean Right', group: 'tactical' },
  { action: 'switchPerspective', label: 'Switch FPS / TPS', group: 'tactical' },
  { action: 'inspect', label: 'Inspect Weapon (FPS)', group: 'tactical' },
  { action: 'pause', label: 'Pause Menu', group: 'tactical' },
  { action: 'slot1', label: 'Slot 1 · M4 Carbine', group: 'loadout' },
  { action: 'slot2', label: 'Slot 2 · MP5 SMG', group: 'loadout' },
  { action: 'slot3', label: 'Slot 3 · M870 Shotgun', group: 'loadout' },
  { action: 'slot4', label: 'Slot 4 · M24 Sniper', group: 'loadout' },
  { action: 'slot5', label: 'Slot 5 · M9 Sidearm', group: 'loadout' },
];

export const SETTINGS_STORAGE_KEY = 'ironbound_settings_v2';

export function formatKeyCodeLabel(code: string): string {
  if (!code) return '---';
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3).toUpperCase();
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad') && code.length > 6) {
    return `NUM ${code.slice(6).toUpperCase()}`;
  }
  switch (code) {
    case 'Space':
      return 'SPACE';
    case 'ShiftLeft':
    case 'ShiftRight':
      return 'SHIFT';
    case 'ControlLeft':
    case 'ControlRight':
      return 'CTRL';
    case 'AltLeft':
    case 'AltRight':
      return 'ALT';
    case 'ArrowUp':
      return 'UP';
    case 'ArrowDown':
      return 'DOWN';
    case 'ArrowLeft':
      return 'LEFT';
    case 'ArrowRight':
      return 'RIGHT';
    case 'Escape':
      return 'ESC';
    case 'Enter':
      return 'ENTER';
    case 'Tab':
      return 'TAB';
    case 'Backquote':
      return '~';
    case 'BracketLeft':
      return '[';
    case 'BracketRight':
      return ']';
    case 'Semicolon':
      return ';';
    case 'Quote':
      return "'";
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    case 'Backslash':
      return '\\';
    case 'Minus':
      return '-';
    case 'Equal':
      return '=';
    default:
      return code.toUpperCase();
  }
}

function isContextualPair(a: BindableAction, b: BindableAction): boolean {
  return (a === 'interact' && b === 'leanRight') || (a === 'leanRight' && b === 'interact');
}

export function rebindActionKey(
  current: KeybindMap,
  action: BindableAction,
  newCode: string,
): KeybindMap {
  if (!newCode || newCode === 'Escape') return current;
  const previousCode = current[action];
  if (previousCode === newCode) return current;

  const next: KeybindMap = { ...current };
  for (const key of Object.keys(next) as BindableAction[]) {
    if (key === action) continue;
    if (next[key] === newCode && !isContextualPair(action, key)) {
      next[key] = previousCode;
    }
  }
  next[action] = newCode;
  return next;
}

export function isActionKeyHeld(
  keys: ReadonlySet<string>,
  keybinds: KeybindMap | undefined,
  action: BindableAction,
): boolean {
  const map = keybinds ?? DEFAULT_KEYBINDS;
  const code = map[action] || DEFAULT_KEYBINDS[action];
  if (keys.has(code)) return true;

  // Preserve intuitive secondary convenience keys when using defaults
  if (action === 'moveForward' && code === 'KeyW' && keys.has('ArrowUp')) return true;
  if (action === 'moveBack' && code === 'KeyS' && keys.has('ArrowDown')) return true;
  if (action === 'moveLeft' && code === 'KeyA' && keys.has('ArrowLeft')) return true;
  if (action === 'moveRight' && code === 'KeyD' && keys.has('ArrowRight')) return true;
  if (action === 'sprint' && code === 'ShiftLeft' && keys.has('ShiftRight')) return true;
  if (action === 'crouch' && code === 'KeyC' && keys.has('ControlLeft')) return true;
  return false;
}

export function matchesActionKeyCode(
  code: string,
  keybinds: KeybindMap | undefined,
  action: BindableAction,
): boolean {
  const map = keybinds ?? DEFAULT_KEYBINDS;
  const target = map[action] || DEFAULT_KEYBINDS[action];
  if (code === target) return true;
  if (action === 'cycleGrenade' && target === 'KeyX' && code === 'Digit6') return true;
  return false;
}

export function createDefaultSettings(defaultQuality: QualityMode = 'ultra'): GameSettings {
  return {
    sensitivity: 1.0,
    fov: 78,
    volume: 0.72,
    sfxVolume: 0.9,
    musicVolume: 0.55,
    muted: false,
    audioBusVolumes: { ...DEFAULT_AUDIO_BUS_VOLUMES },
    suppressionTinnitusEnabled: false,
    flashbangRingEnabled: false,
    perspective: 'tps',
    difficulty: 'standard',
    quality: defaultQuality,
    invertY: false,
    crouchMode: 'hold',
    gameMode: 'mission',
    selectedMapId: 'sector_09',
    dailySeedEnabled: false,
    colorBlindMode: 'off',
    enemyOutlines: false,
    subtitlesEnabled: true,
    bloodIntensity: 1.0,
    screenShakeScale: 1.0,
    keybinds: { ...DEFAULT_KEYBINDS },
    weaponMods: createDefaultWeaponMods(),
  };
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, val));
}

export function resolveSettingsFromStorage(
  rawJson: string | null,
  fallbackQuality: QualityMode = 'ultra',
): GameSettings {
  const defaults = createDefaultSettings(fallbackQuality);
  if (!rawJson) return defaults;

  try {
    const parsed = JSON.parse(rawJson) as Partial<GameSettings> | null;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const perspective: PerspectiveMode =
      parsed.perspective === 'fps' || parsed.perspective === 'tps'
        ? parsed.perspective
        : defaults.perspective;
    const difficulty: DifficultyMode =
      parsed.difficulty === 'standard' || parsed.difficulty === 'veteran'
        ? parsed.difficulty
        : defaults.difficulty;
    const quality: QualityMode =
      parsed.quality === 'balanced' || parsed.quality === 'ultra' || parsed.quality === 'cinematic'
        ? parsed.quality
        : defaults.quality;
    const gameMode =
      parsed.gameMode === 'mission' || parsed.gameMode === 'holdout'
        ? parsed.gameMode
        : defaults.gameMode;
    const selectedMapId: MapId =
      parsed.selectedMapId === 'karachi_old_city' || parsed.selectedMapId === 'sector_09'
        ? parsed.selectedMapId
        : (defaults.selectedMapId ?? 'sector_09');
    const dailySeedEnabled =
      typeof parsed.dailySeedEnabled === 'boolean'
        ? parsed.dailySeedEnabled
        : defaults.dailySeedEnabled;

    const mergedBinds: KeybindMap = { ...DEFAULT_KEYBINDS };
    if (parsed.keybinds && typeof parsed.keybinds === 'object') {
      for (const action of Object.keys(DEFAULT_KEYBINDS) as BindableAction[]) {
        const candidate = (parsed.keybinds as Partial<Record<BindableAction, unknown>>)[action];
        if (typeof candidate === 'string' && candidate.length > 0 && candidate.length <= 24) {
          mergedBinds[action] = candidate;
        }
      }
    }

    const colorBlindMode: ColorBlindMode =
      parsed.colorBlindMode === 'deuteranopia' ||
      parsed.colorBlindMode === 'protanopia' ||
      parsed.colorBlindMode === 'tritanopia' ||
      parsed.colorBlindMode === 'off'
        ? parsed.colorBlindMode
        : (defaults.colorBlindMode ?? 'off');
    const enemyOutlines =
      typeof parsed.enemyOutlines === 'boolean'
        ? parsed.enemyOutlines
        : Boolean(defaults.enemyOutlines);
    const subtitlesEnabled =
      typeof parsed.subtitlesEnabled === 'boolean'
        ? parsed.subtitlesEnabled
        : (defaults.subtitlesEnabled ?? true);
    const bloodIntensity = clampAccessibilityScalar(
      parsed.bloodIntensity,
      defaults.bloodIntensity ?? 1.0,
    );
    const screenShakeScale = clampAccessibilityScalar(
      parsed.screenShakeScale,
      defaults.screenShakeScale ?? 1.0,
    );

    const crouchMode: CrouchMode =
      parsed.crouchMode === 'toggle' || parsed.crouchMode === 'hold'
        ? parsed.crouchMode
        : (defaults.crouchMode ?? 'hold');

    const weaponMods: WeaponLoadoutMap = createDefaultWeaponMods();
    if (parsed.weaponMods && typeof parsed.weaponMods === 'object') {
      const rawMods = parsed.weaponMods as unknown as Partial<
        Record<WeaponId, Record<string, unknown>>
      >;
      for (const wId of WEAPON_ORDER) {
        const cand = rawMods[wId];
        if (!cand || typeof cand !== 'object') continue;
        const optic = cand.optic;
        const barrel = cand.barrel;
        const magazine = cand.magazine;
        weaponMods[wId] = {
          optic:
            optic === 'iron' || optic === 'holo' || optic === 'acog'
              ? (optic as OpticModId)
              : weaponMods[wId].optic,
          barrel:
            barrel === 'standard' || barrel === 'compensator' || barrel === 'suppressor'
              ? (barrel as BarrelModId)
              : weaponMods[wId].barrel,
          magazine:
            magazine === 'standard' || magazine === 'extended' || magazine === 'fast_mag'
              ? (magazine as MagazineModId)
              : weaponMods[wId].magazine,
        };
      }
    }

    const rawBuses = parsed.audioBusVolumes;
    const audioBusVolumes = {
      weapons: clampNumber(rawBuses?.weapons, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.weapons),
      playerFoley: clampNumber(rawBuses?.playerFoley, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.playerFoley),
      environment: clampNumber(rawBuses?.environment, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.environment),
      combatFx: clampNumber(rawBuses?.combatFx, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.combatFx),
      ui: clampNumber(rawBuses?.ui, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.ui),
      tinnitus: clampNumber(rawBuses?.tinnitus, 0, 1, DEFAULT_AUDIO_BUS_VOLUMES.tinnitus),
    };

    return {
      sensitivity: clampNumber(parsed.sensitivity, 0.3, 2.5, defaults.sensitivity),
      fov: Math.round(clampNumber(parsed.fov, 65, 105, defaults.fov)),
      volume: clampNumber(parsed.volume, 0, 1, defaults.volume),
      sfxVolume: clampNumber(parsed.sfxVolume, 0, 1, defaults.sfxVolume),
      musicVolume: clampNumber(parsed.musicVolume, 0, 1, defaults.musicVolume),
      muted: typeof parsed.muted === 'boolean' ? parsed.muted : false,
      audioBusVolumes,
      suppressionTinnitusEnabled:
        typeof parsed.suppressionTinnitusEnabled === 'boolean'
          ? parsed.suppressionTinnitusEnabled
          : false,
      flashbangRingEnabled:
        typeof parsed.flashbangRingEnabled === 'boolean' ? parsed.flashbangRingEnabled : false,
      perspective,
      difficulty,
      quality,
      invertY: typeof parsed.invertY === 'boolean' ? parsed.invertY : defaults.invertY,
      crouchMode,
      gameMode,
      selectedMapId,
      dailySeedEnabled,
      colorBlindMode,
      enemyOutlines,
      subtitlesEnabled,
      bloodIntensity,
      screenShakeScale,
      keybinds: mergedBinds,
      weaponMods,
    };
  } catch {
    return defaults;
  }
}

export interface GamepadAxesOutput {
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
}

function shapeStickPair(
  x: number,
  y: number,
  deadzone: number,
  exponent: number,
): [number, number] {
  const mag = Math.hypot(x, y);
  if (mag <= deadzone) return [0, 0];
  const norm = Math.min(1, (mag - deadzone) / Math.max(0.001, 1 - deadzone));
  const curved = Math.pow(norm, exponent);
  const scale = curved / mag;
  return [x * scale, y * scale];
}

export function normalizeGamepadAxes(
  rawLx: number,
  rawLy: number,
  rawRx: number,
  rawRy: number,
  out: GamepadAxesOutput,
  deadzone = 0.16,
): GamepadAxesOutput {
  const [mx, my] = shapeStickPair(rawLx, -rawLy, deadzone, 1.15);
  const [rx, ry] = shapeStickPair(rawRx, rawRy, deadzone, 1.55);
  out.moveX = mx;
  out.moveY = my;
  out.lookX = rx;
  out.lookY = ry;
  return out;
}
