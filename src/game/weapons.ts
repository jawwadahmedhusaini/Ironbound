import type {
  BarrelModId,
  FireMode,
  HitZone,
  MagazineModId,
  OpticModId,
  WeaponId,
  WeaponLoadoutMap,
  WeaponModSelection,
  WeaponSlotState,
  WeaponSpec,
} from './types';

export const WEAPON_SPECS: Record<WeaponId, WeaponSpec> = {
  ar: {
    id: 'ar',
    slot: 1,
    name: 'M416 Tactical',
    category: 'Assault Rifle',
    role: '5.56mm Mid-Range Modular Carbine',
    damage: 28,
    headshotMultiplier: 2.1,
    limbMultiplier: 0.78,
    armorPenetration: 0.35,
    fireRateRpm: 680,
    magSize: 30,
    reserveMax: 150,
    reloadTime: 1.95,
    pelletCount: 1,
    baseSpread: 0.0045,
    moveSpreadPenalty: 0.014,
    adsSpreadFactor: 0.25,
    adsFov: 56,
    adsSpeed: 12,
    recoilPitch: 0.022,
    recoilYaw: 0.011,
    recoilRecovery: 0.14,
    bulletSpeed: 195,
    maxRange: 140,
    falloffStart: 42,
    falloffMinFactor: 0.62,
    fireModes: ['auto', 'semi'],
    defaultFireMode: 'auto',
    muzzleColor: 0xffb347,
    penetrationPower: 1,
  },
  smg: {
    id: 'smg',
    slot: 2,
    name: 'MP7-S PDW',
    category: 'Submachine Gun',
    role: '4.6mm High-ROF Close-Quarters',
    damage: 20,
    headshotMultiplier: 1.85,
    limbMultiplier: 0.82,
    armorPenetration: 0.25,
    fireRateRpm: 920,
    magSize: 40,
    reserveMax: 200,
    reloadTime: 1.65,
    pelletCount: 1,
    baseSpread: 0.0085,
    moveSpreadPenalty: 0.011,
    adsSpreadFactor: 0.38,
    adsFov: 60,
    adsSpeed: 15,
    recoilPitch: 0.015,
    recoilYaw: 0.013,
    recoilRecovery: 0.16,
    bulletSpeed: 165,
    maxRange: 95,
    falloffStart: 24,
    falloffMinFactor: 0.48,
    fireModes: ['auto', 'semi'],
    defaultFireMode: 'auto',
    muzzleColor: 0xffa030,
    penetrationPower: 0.5,
  },
  shotgun: {
    id: 'shotgun',
    slot: 3,
    name: 'M870 Breacher',
    category: 'Combat Shotgun',
    role: '12-Gauge 8-Pellet Buckshot',
    damage: 17, // x8 pellets = 136 point-blank
    headshotMultiplier: 1.55,
    limbMultiplier: 0.85,
    armorPenetration: 0.18,
    fireRateRpm: 78,
    magSize: 8,
    reserveMax: 40,
    reloadTime: 2.35,
    pelletCount: 8,
    baseSpread: 0.048,
    moveSpreadPenalty: 0.012,
    adsSpreadFactor: 0.72,
    adsFov: 62,
    adsSpeed: 11,
    recoilPitch: 0.068,
    recoilYaw: 0.022,
    recoilRecovery: 0.19,
    bulletSpeed: 145,
    maxRange: 48,
    falloffStart: 11,
    falloffMinFactor: 0.28,
    fireModes: ['semi'],
    defaultFireMode: 'semi',
    muzzleColor: 0xff922b,
    penetrationPower: 0.4,
  },
  sniper: {
    id: 'sniper',
    slot: 4,
    name: 'M24 SWS',
    category: 'Marksman Rifle',
    role: '7.62mm High-Velocity Precision',
    damage: 96,
    headshotMultiplier: 2.5,
    limbMultiplier: 0.72,
    armorPenetration: 0.72,
    fireRateRpm: 46,
    magSize: 5,
    reserveMax: 30,
    reloadTime: 2.6,
    pelletCount: 1,
    baseSpread: 0.018, // hipfire penalty, pinpoint in ADS
    moveSpreadPenalty: 0.032,
    adsSpreadFactor: 0.03,
    adsFov: 28,
    adsSpeed: 9,
    recoilPitch: 0.088,
    recoilYaw: 0.014,
    recoilRecovery: 0.15,
    bulletSpeed: 280,
    maxRange: 220,
    falloffStart: 95,
    falloffMinFactor: 0.82,
    fireModes: ['semi'],
    defaultFireMode: 'semi',
    muzzleColor: 0xffcc66,
    penetrationPower: 2,
  },
  pistol: {
    id: 'pistol',
    slot: 5,
    name: 'P226 MK25',
    category: 'Tactical Sidearm',
    role: '9mm Quick-Draw Backup',
    damage: 30,
    headshotMultiplier: 2.0,
    limbMultiplier: 0.8,
    armorPenetration: 0.22,
    fireRateRpm: 360,
    magSize: 15,
    reserveMax: 75,
    reloadTime: 1.3,
    pelletCount: 1,
    baseSpread: 0.006,
    moveSpreadPenalty: 0.009,
    adsSpreadFactor: 0.3,
    adsFov: 64,
    adsSpeed: 16,
    recoilPitch: 0.025,
    recoilYaw: 0.008,
    recoilRecovery: 0.2,
    bulletSpeed: 155,
    maxRange: 80,
    falloffStart: 22,
    falloffMinFactor: 0.55,
    fireModes: ['semi'],
    defaultFireMode: 'semi',
    muzzleColor: 0xffb84d,
    penetrationPower: 0.4,
  },
};

export const WEAPON_ORDER: WeaponId[] = ['ar', 'smg', 'shotgun', 'sniper', 'pistol'];

export interface ModDescriptor<T extends string> {
  id: T;
  label: string;
  shortTag: string;
  summary: string;
}

export const OPTIC_MODS: readonly ModDescriptor<OpticModId>[] = [
  { id: 'iron', label: 'Iron Sights', shortTag: 'IRON', summary: '+35% ADS speed, wide FOV' },
  { id: 'holo', label: 'Holo Reflex', shortTag: 'HOLO', summary: 'Crisp sightline, -8% ADS spread' },
  { id: 'acog', label: 'ACOG 2.4x', shortTag: '2.4X', summary: 'Magnified optic, -18% ADS spread' },
];

export const BARREL_MODS: readonly ModDescriptor<BarrelModId>[] = [
  { id: 'standard', label: 'Flash Hider', shortTag: 'STD', summary: 'Full velocity & range' },
  { id: 'compensator', label: 'Compensator', shortTag: 'COMP', summary: '-24% recoil kick, +alert noise' },
  { id: 'suppressor', label: 'Suppressor', shortTag: 'SUPP', summary: '15m stealth report, -78% flash' },
];

export const MAGAZINE_MODS: readonly ModDescriptor<MagazineModId>[] = [
  { id: 'standard', label: 'Standard Mag', shortTag: 'STD', summary: 'Balanced weight & reload' },
  { id: 'extended', label: 'Extended Mag', shortTag: 'EXT', summary: '+35% capacity, +15% reload time' },
  { id: 'fast_mag', label: 'Fast-Mag Pull', shortTag: 'FAST', summary: '-28% reload time, +10% ADS' },
];

export const DEFAULT_WEAPON_MODS: WeaponLoadoutMap = {
  ar: { optic: 'holo', barrel: 'standard', magazine: 'standard' },
  smg: { optic: 'holo', barrel: 'standard', magazine: 'standard' },
  shotgun: { optic: 'iron', barrel: 'standard', magazine: 'standard' },
  sniper: { optic: 'holo', barrel: 'standard', magazine: 'standard' },
  pistol: { optic: 'iron', barrel: 'standard', magazine: 'standard' },
};

export function createDefaultWeaponMods(): WeaponLoadoutMap {
  return {
    ar: { ...DEFAULT_WEAPON_MODS.ar },
    smg: { ...DEFAULT_WEAPON_MODS.smg },
    shotgun: { ...DEFAULT_WEAPON_MODS.shotgun },
    sniper: { ...DEFAULT_WEAPON_MODS.sniper },
    pistol: { ...DEFAULT_WEAPON_MODS.pistol },
  };
}

export interface EffectiveWeaponSpec extends WeaponSpec {
  mods: WeaponModSelection;
  suppressed: boolean;
  muzzleFlashScale: number;
  aiAlertRadius: number;
}

export function resolveModifiedWeaponSpec(
  weaponId: WeaponId,
  modsMap?: Partial<WeaponLoadoutMap> | null,
): EffectiveWeaponSpec {
  const base = WEAPON_SPECS[weaponId];
  const rawSel = modsMap?.[weaponId];
  const sel: WeaponModSelection = {
    optic:
      rawSel?.optic === 'iron' || rawSel?.optic === 'holo' || rawSel?.optic === 'acog'
        ? rawSel.optic
        : DEFAULT_WEAPON_MODS[weaponId].optic,
    barrel:
      rawSel?.barrel === 'standard' ||
      rawSel?.barrel === 'compensator' ||
      rawSel?.barrel === 'suppressor'
        ? rawSel.barrel
        : DEFAULT_WEAPON_MODS[weaponId].barrel,
    magazine:
      rawSel?.magazine === 'standard' ||
      rawSel?.magazine === 'extended' ||
      rawSel?.magazine === 'fast_mag'
        ? rawSel.magazine
        : DEFAULT_WEAPON_MODS[weaponId].magazine,
  };

  let adsFov = base.adsFov;
  let adsSpeed = base.adsSpeed;
  let adsSpreadFactor = base.adsSpreadFactor;
  let recoilPitch = base.recoilPitch;
  let recoilYaw = base.recoilYaw;
  let recoilRecovery = base.recoilRecovery;
  let bulletSpeed = base.bulletSpeed;
  let maxRange = base.maxRange;
  let falloffStart = base.falloffStart;
  let magSize = base.magSize;
  let reserveMax = base.reserveMax;
  let reloadTime = base.reloadTime;
  let suppressed = false;
  let muzzleFlashScale = 1.0;
  let aiAlertRadius = weaponId === 'sniper' ? 54 : weaponId === 'pistol' ? 38 : 44;

  // Optic modifier
  if (sel.optic === 'iron') {
    adsFov = Math.min(72, base.adsFov + 4);
    adsSpeed *= 1.35;
  } else if (sel.optic === 'holo') {
    adsSpeed *= 1.05;
    adsSpreadFactor *= 0.92;
  } else if (sel.optic === 'acog') {
    adsFov = weaponId === 'sniper' ? 22 : Math.max(24, Math.round(base.adsFov * 0.68));
    adsSpreadFactor *= 0.82;
    adsSpeed *= 0.86;
  }

  // Barrel modifier
  if (sel.barrel === 'compensator') {
    recoilPitch *= 0.76;
    recoilYaw *= 0.76;
    recoilRecovery *= 1.12;
    aiAlertRadius = Math.max(aiAlertRadius, 48);
  } else if (sel.barrel === 'suppressor') {
    suppressed = true;
    muzzleFlashScale = 0.22;
    aiAlertRadius = 15;
    bulletSpeed *= 0.94;
    maxRange *= 0.94;
    falloffStart *= 0.94;
    recoilPitch *= 0.9;
    recoilYaw *= 0.9;
    adsSpeed *= 0.92;
  }

  // Magazine modifier
  if (sel.magazine === 'extended') {
    magSize = Math.max(base.magSize + 2, Math.round(base.magSize * 1.35));
    reserveMax = Math.round(base.reserveMax * 1.35);
    reloadTime *= 1.15;
    adsSpeed *= 0.92;
  } else if (sel.magazine === 'fast_mag') {
    reloadTime *= 0.72;
    adsSpeed *= 1.1;
  }

  return {
    ...base,
    adsFov,
    adsSpeed: Number(adsSpeed.toFixed(2)),
    adsSpreadFactor: Number(adsSpreadFactor.toFixed(4)),
    recoilPitch: Number(recoilPitch.toFixed(5)),
    recoilYaw: Number(recoilYaw.toFixed(5)),
    recoilRecovery: Number(recoilRecovery.toFixed(4)),
    bulletSpeed: Math.round(bulletSpeed),
    maxRange: Math.round(maxRange),
    falloffStart: Math.round(falloffStart),
    magSize,
    reserveMax,
    reloadTime: Number(reloadTime.toFixed(2)),
    mods: sel,
    suppressed,
    muzzleFlashScale,
    aiAlertRadius,
  };
}

export function createInitialLoadout(modsMap?: Partial<WeaponLoadoutMap> | null): WeaponSlotState[] {
  return WEAPON_ORDER.map((id) => {
    const spec = resolveModifiedWeaponSpec(id, modsMap);
    return {
      id,
      mag: spec.magSize,
      reserve: spec.reserveMax,
      fireMode: spec.defaultFireMode,
    };
  });
}

export function cycleFireMode(spec: WeaponSpec, current: FireMode): FireMode {
  if (spec.fireModes.length <= 1) return spec.fireModes[0];
  const idx = spec.fireModes.indexOf(current);
  return spec.fireModes[(idx + 1) % spec.fireModes.length];
}

export function computeOpticalAdsSensitivityScale(hipFovDeg: number, adsFovDeg: number): number {
  const safeHip = Math.max(30, Math.min(120, Number.isFinite(hipFovDeg) ? hipFovDeg : 78));
  const safeAds = Math.max(12, Math.min(safeHip, Number.isFinite(adsFovDeg) ? adsFovDeg : safeHip));
  const hipHalfRad = ((safeHip * 0.5) * Math.PI) / 180;
  const adsHalfRad = ((safeAds * 0.5) * Math.PI) / 180;
  const ratio = Math.tan(adsHalfRad) / Math.max(1e-4, Math.tan(hipHalfRad));
  return Math.max(0.18, Math.min(1.0, ratio));
}

export function computeEffectiveSpread(
  spec: WeaponSpec,
  options: {
    isAds: boolean;
    isCrouching: boolean;
    isProne?: boolean;
    moveSpeedRatio: number; // 0..1
    recoilBloom: number; // accumulated radians
  },
): number {
  let spread = spec.baseSpread;
  if (options.isAds) {
    spread *= spec.adsSpreadFactor;
  }
  if (options.isProne) {
    spread *= 0.52;
  } else if (options.isCrouching) {
    spread *= 0.72;
  }
  const clampedMove = Math.max(0, Math.min(1.3, options.moveSpeedRatio));
  spread += spec.moveSpreadPenalty * clampedMove * (options.isAds ? 0.35 : 1);
  spread += options.recoilBloom * (options.isAds ? 0.45 : 0.85);
  return spread;
}

export function computeRecoilStep(
  spec: WeaponSpec,
  shotIndex: number,
  isAds: boolean,
  isCrouching: boolean,
  randSigned: number, // -1..1
  isProne = false,
): { pitchKick: number; yawKick: number; bloomAdd: number } {
  const postureScale = isProne ? 0.62 : isCrouching ? 0.78 : 1.0;
  const stanceScale = (isAds ? 0.74 : 1.0) * postureScale;
  // Deterministic slight pattern wave + controlled horizontal jitter
  const patternBias = Math.sin(shotIndex * 0.75) * 0.35;
  const pitchKick = spec.recoilPitch * stanceScale * (0.92 + Math.min(0.35, shotIndex * 0.03));
  const yawKick = spec.recoilYaw * stanceScale * (patternBias + randSigned * 0.65);
  const bloomAdd = spec.baseSpread * 0.65 * stanceScale;
  return { pitchKick, yawKick, bloomAdd };
}

export function computeRecoilResetStep(params: {
  recoilPitch: number;
  recoilYaw: number;
  recoveryRate: number;
  recoveryDelayRemaining: number;
  manualCompensationPitch: number;
  dt: number;
}): {
  recoilPitch: number;
  recoilYaw: number;
  recoveryDelayRemaining: number;
  manualCompensationPitch: number;
} {
  const dt = Math.max(0, params.dt);
  let delay = Math.max(0, params.recoveryDelayRemaining - dt);
  if (params.recoveryDelayRemaining > 0 && delay > 0) {
    return {
      recoilPitch: params.recoilPitch,
      recoilYaw: params.recoilYaw,
      recoveryDelayRemaining: delay,
      manualCompensationPitch: params.manualCompensationPitch,
    };
  }
  const decayFactor = Math.exp(-Math.max(0.5, params.recoveryRate) * dt);
  let nextPitch = params.recoilPitch * decayFactor;
  const nextYaw = params.recoilYaw * decayFactor;
  let comp = Math.max(0, params.manualCompensationPitch);
  // Clamp downward recovery against player's manual downward mouse compensation so aim never dips below starting horizon
  const drop = Math.max(0, params.recoilPitch - nextPitch);
  if (comp > 0 && drop > 0) {
    const cancelled = Math.min(comp, drop);
    nextPitch += cancelled * 0.65;
    comp = Math.max(0, comp - cancelled);
  }
  if (nextPitch < 0.0002) {
    nextPitch = 0;
    comp = 0;
  }
  return {
    recoilPitch: nextPitch,
    recoilYaw: Math.abs(nextYaw) < 0.0002 ? 0 : nextYaw,
    recoveryDelayRemaining: delay,
    manualCompensationPitch: comp,
  };
}

export function computeDamageWithFalloffAndArmor(params: {
  baseDamage: number;
  headshotMultiplier: number;
  limbMultiplier: number;
  armorPenetration: number;
  zone: HitZone;
  distance: number;
  falloffStart: number;
  maxRange: number;
  falloffMinFactor: number;
  targetArmor: number;
  penetrationScale?: number;
}): {
  healthDamage: number;
  armorDamage: number;
  totalEffectiveDamage: number;
} {
  const {
    baseDamage,
    headshotMultiplier,
    limbMultiplier,
    armorPenetration,
    zone,
    distance,
    falloffStart,
    maxRange,
    falloffMinFactor,
    targetArmor,
    penetrationScale = 1,
  } = params;

  let distFactor = 1;
  if (distance > falloffStart) {
    const span = Math.max(1, maxRange - falloffStart);
    const t = Math.min(1, (distance - falloffStart) / span);
    distFactor = 1 - t * (1 - falloffMinFactor);
  }

  let zoneMult = 1;
  if (zone === 'head') zoneMult = headshotMultiplier;
  else if (zone === 'limb') zoneMult = limbMultiplier;

  const rawDamage = baseDamage * distFactor * zoneMult * penetrationScale;

  if (targetArmor <= 0 || zone === 'head') {
    // Headshots bypass vest armor unless helmeted (handled via higher targetArmor or reduced mult elsewhere)
    const healthDmg = Math.round(rawDamage);
    return {
      healthDamage: healthDmg,
      armorDamage: 0,
      totalEffectiveDamage: healthDmg,
    };
  }

  const bypassDamage = rawDamage * armorPenetration;
  const absorbedPool = rawDamage * (1 - armorPenetration);
  const armorDmg = Math.min(targetArmor, Math.round(absorbedPool * 0.85));
  const overflow = Math.max(0, absorbedPool - targetArmor);
  const healthDmg = Math.max(1, Math.round(bypassDamage + absorbedPool * 0.25 + overflow * 0.75));

  return {
    healthDamage: healthDmg,
    armorDamage: armorDmg,
    totalEffectiveDamage: healthDmg + armorDmg,
  };
}
