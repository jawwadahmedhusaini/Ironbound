import * as THREE from 'three';
import type {
  BarrelModId,
  EnemyArchetype,
  GrenadeType,
  MagazineModId,
  OpticModId,
  WeaponId,
  WeaponModSelection,
} from './types';
import type { MaterialLibrary } from './textures';
import type { InstantiatedSoldier } from './assetLoader';
import {
  animateHumanoidRigCore,
  applyRagdollToRig,
  extractRigHitCapsules,
  extractRigRagdollPose,
  resetCharacterLocomotionFsm,
  solveTwoBoneIK,
  triggerRigDirectionalFlinch,
  type CharacterAnimInput,
  type CharacterAnimatableRig,
} from './characterAnimator';
import { createInitialLocomotionFsmState } from './locomotionAnimFsm';
import { mergeStaticGroupByMaterial } from './perfPipeline';

export {
  applyRagdollToRig,
  extractRigHitCapsules,
  extractRigRagdollPose,
  resetCharacterLocomotionFsm,
  solveTwoBoneIK,
  triggerRigDirectionalFlinch,
};

export interface WeaponModelRig {
  group: THREE.Group;
  muzzleLocalPos: THREE.Vector3;
  baseMuzzleZ: number;
  suppressedMuzzleZ: number;
  compensatorMuzzleZ: number;
  magMesh: THREE.Object3D;
  magRestPos: THREE.Vector3;
  magRestRot: THREE.Euler;
  slideOrBoltMesh: THREE.Object3D | null;
  slideOrBoltRestPos: THREE.Vector3;
  slideOrBoltRestRot: THREE.Euler;
  pumpMesh: THREE.Object3D | null;
  pumpRestPos: THREE.Vector3;
  chargingHandleMesh: THREE.Object3D | null;
  chargingHandleRestPos: THREE.Vector3;
  leftHandTarget: THREE.Vector3;
  rightHandTarget: THREE.Vector3;
  adsOffset: THREE.Vector3;
  modOpticGroups: Record<OpticModId, THREE.Group>;
  modBarrelGroups: Record<BarrelModId, THREE.Group>;
  modMagGroups: Record<MagazineModId, THREE.Group>;
}

export const WEAPON_RIG_PRESETS: Record<
  WeaponId,
  { leftHandTarget: THREE.Vector3; rightHandTarget: THREE.Vector3; adsOffset: THREE.Vector3 }
> = {
  ar: {
    leftHandTarget: new THREE.Vector3(-0.016, -0.014, -0.25),
    rightHandTarget: new THREE.Vector3(0.008, -0.068, 0.086),
    adsOffset: new THREE.Vector3(0, -0.114, -0.35),
  },
  smg: {
    leftHandTarget: new THREE.Vector3(-0.016, -0.006, -0.21),
    rightHandTarget: new THREE.Vector3(0.008, -0.065, 0.055),
    adsOffset: new THREE.Vector3(0, -0.114, -0.34),
  },
  shotgun: {
    leftHandTarget: new THREE.Vector3(-0.014, -0.004, -0.26),
    rightHandTarget: new THREE.Vector3(0.008, -0.058, 0.105),
    adsOffset: new THREE.Vector3(0, -0.078, -0.34),
  },
  sniper: {
    leftHandTarget: new THREE.Vector3(-0.015, -0.018, -0.32),
    rightHandTarget: new THREE.Vector3(0.012, -0.056, 0.045),
    adsOffset: new THREE.Vector3(0, -0.088, -0.42),
  },
  pistol: {
    leftHandTarget: new THREE.Vector3(-0.022, -0.052, 0.005),
    rightHandTarget: new THREE.Vector3(0.01, -0.048, 0.025),
    adsOffset: new THREE.Vector3(0, -0.122, -0.36),
  },
};

export interface FirstPersonArmsRig {
  root: THREE.Group;
  rightWrist: THREE.Group;
  rightHand: THREE.Group;
  rightSleevePivot: THREE.Group;
  leftWrist: THREE.Group;
  leftHand: THREE.Group;
  leftSleevePivot: THREE.Group;
}

export interface HumanoidRig extends CharacterAnimatableRig {
  contactShadow: THREE.Mesh;
}

export type HumanoidAnimInput = CharacterAnimInput & {
  hitDirX?: number;
  hitDirZ?: number;
};

let humanoidRigIdSeq = 0;

const _fpRightShoulder = new THREE.Vector3(0.21, -0.25, 0.36);
const _fpLeftShoulder = new THREE.Vector3(-0.36, -0.26, 0.22);
const _fpDirScratch = new THREE.Vector3();
const _fpUpAxis = new THREE.Vector3(0, 1, 0);


export function applyBoxUVs(
  geo: THREE.BufferGeometry,
  tileSize = 0.5,
): THREE.BufferGeometry {
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const uv = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.01, tileSize);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = Math.abs(norm.getX(i));
    const ny = Math.abs(norm.getY(i));
    const nz = Math.abs(norm.getZ(i));

    if (ny >= nx && ny >= nz) {
      uv[i * 2] = x * inv;
      uv[i * 2 + 1] = z * inv;
    } else if (nx >= ny && nx >= nz) {
      uv[i * 2] = z * inv;
      uv[i * 2 + 1] = y * inv;
    } else {
      uv[i * 2] = x * inv;
      uv[i * 2 + 1] = y * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

function makeExtrudedProfile(
  pts: [number, number][],
  depth: number,
  bevelSize = 0.004,
  bevelSegments = 2,
  uvTileSize = 0.24,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelSize > 0,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments,
  });
  // Center along Z extrusion before rotation
  geo.translate(0, 0, -depth * 0.5);
  geo.computeVertexNormals();
  applyBoxUVs(geo, uvTileSize);
  return geo;
}

export function createMuzzleFlashRig(mats: MaterialLibrary, scale = 0.16): THREE.Group {
  const g = new THREE.Group();
  const planeGeo = new THREE.PlaneGeometry(scale, scale);
  for (let i = 0; i < 3; i++) {
    const p = new THREE.Mesh(planeGeo, mats.muzzleFlashMat);
    p.rotation.z = (i * Math.PI) / 3;
    p.rotation.y = i === 1 ? Math.PI * 0.25 : i === 2 ? -Math.PI * 0.25 : 0;
    g.add(p);
  }
  // Forward fiery cone streak
  const streakGeo = new THREE.PlaneGeometry(scale * 0.7, scale * 1.6);
  const s1 = new THREE.Mesh(streakGeo, mats.muzzleFlashMat);
  s1.rotation.y = Math.PI / 2;
  s1.rotation.x = Math.PI / 2;
  s1.position.z = -scale * 0.55;
  const s2 = new THREE.Mesh(streakGeo, mats.muzzleFlashMat);
  s2.rotation.x = Math.PI / 2;
  s2.position.z = -scale * 0.55;
  g.add(s1, s2);
  g.visible = false;
  return g;
}

function addPicatinnyLugs(
  parent: THREE.Group,
  startZ: number,
  endZ: number,
  y: number,
  width: number,
  mat: THREE.Material,
): void {
  const step = 0.014;
  const count = Math.max(1, Math.floor(Math.abs(endZ - startZ) / step));
  const lugGeo = new THREE.BoxGeometry(width, 0.0055, 0.0085);
  for (let i = 0; i < count; i++) {
    const lug = new THREE.Mesh(lugGeo, mat);
    lug.position.set(0, y, startZ - i * step);
    parent.add(lug);
  }
}

export function createWeaponModel(
  weaponId: WeaponId,
  mats: MaterialLibrary,
  mergeStaticParts = false,
): WeaponModelRig {
  const g = new THREE.Group();
  let muzzleZ = -0.45;
  let muzzleY = 0.04;
  let magMesh: THREE.Object3D;
  let slideOrBoltMesh: THREE.Object3D | null = null;
  let pumpMesh: THREE.Object3D | null = null;
  let chargingHandleMesh: THREE.Object3D | null = null;

  const preset = WEAPON_RIG_PRESETS[weaponId];

  if (weaponId === 'ar') {
    // MK18 / M416 Tactical Carbine — Sculpted Forged Upper/Lower, Chrome BCG, M-LOK Rail, SureFire Light, EOTech EXPS3
    const receiverGeo = makeExtrudedProfile(
      [
        [-0.135, 0.002],
        [-0.085, -0.016],
        [0.015, -0.018],
        [0.032, -0.034],
        [0.112, -0.034],
        [0.128, 0.002],
        [0.132, 0.064],
        [-0.132, 0.064],
      ],
      0.042,
      0.0045,
      2,
      0.18,
    );
    receiverGeo.rotateY(Math.PI / 2);
    const receiver = new THREE.Mesh(receiverGeo, mats.gunMetal);
    receiver.position.set(0, 0.006, 0);
    g.add(receiver);

    // Upper Receiver Forging Line & Ejection Port Recess + Polished Chrome Bolt Carrier
    const portRecess = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.022, 0.072), mats.polymer);
    portRecess.position.set(0.019, 0.038, -0.018);
    g.add(portRecess);

    const boltCarrier = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.064), mats.boltSteel);
    boltCarrier.position.set(0.018, 0.038, -0.018);
    g.add(boltCarrier);
    slideOrBoltMesh = boltCarrier;

    const dustCover = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.018, 0.074), mats.gunMetalDark);
    dustCover.position.set(0.024, 0.024, -0.018);
    dustCover.rotation.z = -0.35;
    g.add(dustCover);

    // Brass Deflector + Forward Assist Plunger
    const brassDefl = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.022, 0.024), mats.gunMetalDark);
    brassDefl.position.set(0.024, 0.038, 0.035);
    brassDefl.rotation.y = 0.4;
    g.add(brassDefl);

    const fwdAssist = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0095, 0.038, 10), mats.gunMetalDark);
    fwdAssist.rotation.x = Math.PI * 0.44;
    fwdAssist.rotation.z = -0.35;
    fwdAssist.position.set(0.025, 0.032, 0.078);
    g.add(fwdAssist);

    // Ambi Charging Handle (pulls rearward during reload)
    const chGrp = new THREE.Group();
    chGrp.position.set(0, 0.06, 0.145);
    const chShaft = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.008, 0.045), mats.gunMetalDark);
    chShaft.position.z = -0.012;
    const chT = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.018), mats.gunMetal);
    chT.position.z = 0.008;
    chGrp.add(chShaft, chT);
    g.add(chGrp);
    chargingHandleMesh = chGrp;

    // Trigger Guard Bow + Curved Steel Trigger + Fire Selector
    const trigGuard = new THREE.Mesh(new THREE.BoxGeometry(0.013, 0.006, 0.058), mats.gunMetalDark);
    trigGuard.position.set(0, -0.042, 0.022);
    g.add(trigGuard);
    const trigger = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.026, 0.012), mats.boltSteel);
    trigger.position.set(0, -0.022, 0.022);
    trigger.rotation.x = 0.24;
    g.add(trigger);
    const selector = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.008, 0.022), mats.gunMetalDark);
    selector.position.set(0, -0.004, 0.065);
    selector.rotation.x = -0.45;
    g.add(selector);

    // Ergonomic Contoured Pistol Grip with Beaver-Tail & Finger Swell
    const gripGeo = makeExtrudedProfile(
      [
        [-0.032, 0.012],
        [0.024, 0.014],
        [0.008, -0.052],
        [-0.014, -0.105],
        [-0.054, -0.098],
        [-0.048, -0.035],
      ],
      0.031,
      0.0045,
      2,
      0.16,
    );
    gripGeo.rotateY(Math.PI / 2);
    const grip = new THREE.Mesh(gripGeo, mats.polymerKnurled);
    grip.position.set(0, -0.014, 0.072);
    g.add(grip);

    // Top Picatinny Rail Spine + Machined Lugs
    const railBase = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.01, 0.52), mats.gunMetalDark);
    railBase.position.set(0, 0.073, -0.125);
    g.add(railBase);
    addPicatinnyLugs(g, 0.12, -0.37, 0.08, 0.028, mats.gunMetal);

    // Sculpted Free-Float Octagonal M-LOK Handguard with Vented Slots
    const handguardGeo = makeExtrudedProfile(
      [
        [-0.14, -0.026],
        [0.145, -0.022],
        [0.145, 0.028],
        [-0.14, 0.028],
      ],
      0.04,
      0.006,
      2,
      0.18,
    );
    handguardGeo.rotateY(Math.PI / 2);
    const handguard = new THREE.Mesh(handguardGeo, mats.gunMetalDark);
    handguard.position.set(0, 0.034, -0.265);
    g.add(handguard);

    for (let v = 0; v < 5; v++) {
      const slot = new THREE.Mesh(new THREE.BoxGeometry(0.054, 0.011, 0.028), mats.polymerKnurled);
      slot.position.set(0, 0.036, -0.165 - v * 0.046);
      g.add(slot);
    }

    // BCM Angled Tactical Foregrip
    const afgGeo = makeExtrudedProfile(
      [
        [-0.044, 0.014],
        [0.048, 0.014],
        [0.028, -0.026],
        [-0.022, -0.044],
      ],
      0.028,
      0.0035,
      2,
      0.14,
    );
    afgGeo.rotateY(Math.PI / 2);
    const angledGrip = new THREE.Mesh(afgGeo, mats.polymerKnurled);
    angledGrip.position.set(0, -0.014, -0.25);
    g.add(angledGrip);

    // Left PEQ-15 IR Laser Designator + Right SureFire Weapon Light
    const peq = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.024, 0.072), mats.polymer);
    peq.position.set(-0.034, 0.042, -0.31);
    g.add(peq);
    const peqLens = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.008, 8), mats.reticleRed);
    peqLens.rotation.x = Math.PI / 2;
    peqLens.position.set(-0.036, 0.042, -0.348);
    g.add(peqLens);

    const lightBody = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.011, 0.088, 12), mats.gunMetal);
    lightBody.rotation.x = Math.PI / 2;
    lightBody.position.set(0.035, 0.032, -0.325);
    g.add(lightBody);
    const lightBezel = new THREE.Mesh(new THREE.CylinderGeometry(0.0145, 0.0125, 0.022, 12), mats.gunMetalDark);
    lightBezel.rotation.x = Math.PI / 2;
    lightBezel.position.set(0.035, 0.032, -0.378);
    g.add(lightBezel);
    const lightLens = new THREE.Mesh(new THREE.CircleGeometry(0.011, 10), mats.opticGlass);
    lightLens.rotation.y = Math.PI;
    lightLens.position.set(0.035, 0.032, -0.39);
    g.add(lightLens);

    // Lathed Stepped Heavy Barrel + Gas Block + SOCOM Fluted Suppressor
    const barrelPts = [
      new THREE.Vector2(0.0125, 0.0),
      new THREE.Vector2(0.0125, 0.12),
      new THREE.Vector2(0.016, 0.125),
      new THREE.Vector2(0.016, 0.145),
      new THREE.Vector2(0.011, 0.15),
      new THREE.Vector2(0.011, 0.24),
    ];
    const barrelGeo = new THREE.LatheGeometry(barrelPts, 14);
    barrelGeo.rotateX(-Math.PI / 2);
    const barrel = new THREE.Mesh(barrelGeo, mats.gunMetalDark);
    barrel.position.set(0, 0.036, -0.36);
    g.add(barrel);

    const suppPts = [
      new THREE.Vector2(0.023, 0.0),
      new THREE.Vector2(0.023, 0.022),
      new THREE.Vector2(0.0195, 0.026),
      new THREE.Vector2(0.0208, 0.035),
      new THREE.Vector2(0.0208, 0.142),
      new THREE.Vector2(0.0192, 0.152),
      new THREE.Vector2(0.0105, 0.155),
    ];
    const suppGeo = new THREE.LatheGeometry(suppPts, 16);
    suppGeo.rotateX(-Math.PI / 2);
    const suppressor = new THREE.Mesh(suppGeo, mats.gunMetal);
    suppressor.position.set(0, 0.036, -0.50);
    g.add(suppressor);

    // Quick-detach suppressor ratchet collar, cooling flutes & front muzzle flash prongs
    const qdCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.0245, 0.0245, 0.014, 12), mats.gunMetalDark);
    qdCollar.rotation.x = Math.PI / 2;
    qdCollar.position.set(0, 0.036, -0.511);
    g.add(qdCollar);
    const qdLatch = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.012, 0.018), mats.brass);
    qdLatch.position.set(-0.024, 0.036, -0.511);
    g.add(qdLatch);
    for (let fl = 0; fl < 4; fl++) {
      const fluteAngle = (fl * Math.PI) / 2 + Math.PI / 4;
      const flute = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 0.095), mats.gunMetalDark);
      flute.position.set(Math.cos(fluteAngle) * 0.0205, 0.036 + Math.sin(fluteAngle) * 0.0205, -0.588);
      flute.rotation.z = fluteAngle;
      g.add(flute);
    }

    // Folded low-profile Magpul MBUS backup iron sights (rear & front rail) + PEQ tape switch
    const rearBuis = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.011, 0.032), mats.polymerKnurled);
    rearBuis.position.set(0, 0.082, 0.072);
    const frontBuis = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.011, 0.028), mats.polymerKnurled);
    frontBuis.position.set(0, 0.082, -0.352);
    const tapeSwitch = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.006, 0.046), mats.polymerKnurled);
    tapeSwitch.position.set(-0.006, 0.081, -0.255);
    const boltCatch = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.024, 0.014), mats.gunMetalDark);
    boltCatch.position.set(-0.024, 0.022, -0.022);
    const slingMount = new THREE.Mesh(new THREE.TorusGeometry(0.008, 0.0022, 6, 10), mats.gunMetalDark);
    slingMount.rotation.y = Math.PI / 2;
    slingMount.position.set(-0.024, 0.034, 0.135);
    g.add(rearBuis, frontBuis, tapeSwitch, boltCatch, slingMount);

    // Buffer Tube + Castle Nut + Sculpted Crane Cheek-Weld Stock
    const castleNut = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.018, 10), mats.gunMetalDark);
    castleNut.rotation.x = Math.PI / 2;
    castleNut.position.set(0, 0.034, 0.14);
    g.add(castleNut);

    const stockTube = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.21, 12), mats.gunMetalDark);
    stockTube.rotation.x = Math.PI / 2;
    stockTube.position.set(0, 0.034, 0.24);
    g.add(stockTube);

    const stockGeo = makeExtrudedProfile(
      [
        [-0.082, -0.008],
        [0.092, -0.095],
        [0.098, 0.048],
        [-0.075, 0.052],
      ],
      0.04,
      0.005,
      2,
      0.18,
    );
    stockGeo.rotateY(Math.PI / 2);
    const stockPad = new THREE.Mesh(stockGeo, mats.polymer);
    stockPad.position.set(0, 0.01, 0.295);
    g.add(stockPad);

    // Curved 30-rd PMAG with Ribbing + Ammo Witness Window
    const magGrp = new THREE.Group();
    magGrp.position.set(0, -0.024, -0.068);
    const magGeo = makeExtrudedProfile(
      [
        [-0.029, 0.012],
        [0.029, 0.012],
        [0.048, -0.148],
        [-0.014, -0.156],
      ],
      0.026,
      0.003,
      2,
      0.14,
    );
    magGeo.rotateY(Math.PI / 2);
    const magBody = new THREE.Mesh(magGeo, mats.polymerKnurled);
    magGrp.add(magBody);
    const magFloor = new THREE.Mesh(new THREE.BoxGeometry(0.031, 0.012, 0.068), mats.polymer);
    magFloor.position.set(0, -0.154, -0.018);
    magFloor.rotation.x = 0.12;
    magGrp.add(magFloor);
    const witnessStrip = new THREE.Mesh(new THREE.BoxGeometry(0.029, 0.048, 0.011), mats.brass);
    witnessStrip.position.set(0, -0.072, -0.016);
    witnessStrip.rotation.x = -0.12;
    magGrp.add(witnessStrip);
    g.add(magGrp);
    magMesh = magGrp;

    // EOTech EXPS3 Holographic Sight (Sculpted Arched Hood + Adjustment Drums + Tinted Glass + 65-MOA Glowing Reticle)
    const opticMount = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.016, 0.078), mats.gunMetalDark);
    opticMount.position.set(0, 0.088, -0.018);
    g.add(opticMount);
    const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.043, 0.0065, 0.056), mats.gunMetal);
    hoodTop.position.set(0, 0.135, -0.018);
    const hoodL = new THREE.Mesh(new THREE.BoxGeometry(0.0065, 0.042, 0.056), mats.gunMetal);
    hoodL.position.set(-0.0185, 0.114, -0.018);
    const hoodR = new THREE.Mesh(new THREE.BoxGeometry(0.0065, 0.042, 0.056), mats.gunMetal);
    hoodR.position.set(0.0185, 0.114, -0.018);
    const hoodEmitter = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.014, 0.032), mats.polymer);
    hoodEmitter.position.set(0, 0.096, -0.052);
    const nvButton = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.012, 0.018), mats.polymerKnurled);
    nvButton.position.set(-0.023, 0.105, -0.018);
    const windDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.0055, 0.0055, 0.007, 8), mats.gunMetalDark);
    windDrum.rotation.z = Math.PI / 2;
    windDrum.position.set(0.023, 0.106, -0.016);
    const qdThrowLever = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.01, 0.024), mats.gunMetalDark);
    qdThrowLever.position.set(-0.022, 0.088, -0.02);
    g.add(hoodTop, hoodL, hoodR, hoodEmitter, nvButton, windDrum, qdThrowLever);

    const opticLens = new THREE.Mesh(new THREE.PlaneGeometry(0.031, 0.029), mats.opticGlass);
    opticLens.position.set(0, 0.114, -0.02);
    g.add(opticLens);

    const holoPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.022), mats.holoReticleMat);
    holoPlane.position.set(0, 0.114, -0.017);
    g.add(holoPlane);

    muzzleZ = -0.66;
    muzzleY = 0.036;
  } else if (weaponId === 'smg') {
    // MP5SD Tactical Submachine Gun — Tubular Upper, Navy Lower, Integral Ribbed Suppressor, Curved Mag & T-2 Dot
    const upperTube = new THREE.Mesh(new THREE.CylinderGeometry(0.021, 0.021, 0.27, 14), mats.gunMetal);
    upperTube.rotation.x = Math.PI / 2;
    upperTube.position.set(0, 0.046, -0.015);
    g.add(upperTube);

    const cockingTube = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.21, 10), mats.gunMetalDark);
    cockingTube.rotation.x = Math.PI / 2;
    cockingTube.position.set(0, 0.068, -0.17);
    g.add(cockingTube);

    // Iconic MP5 Angled Charging Handle (slaps back during reload)
    const chGrp = new THREE.Group();
    chGrp.position.set(-0.014, 0.068, -0.22);
    const chKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.007, 0.032, 8), mats.gunMetal);
    chKnob.rotation.z = Math.PI * 0.35;
    chKnob.position.set(-0.014, 0.008, 0);
    chGrp.add(chKnob);
    g.add(chGrp);
    chargingHandleMesh = chGrp;

    // Recessed Ejection Port + Chrome Bolt
    const portRecess = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.018, 0.056), mats.polymer);
    portRecess.position.set(0.017, 0.046, -0.028);
    g.add(portRecess);
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.015, 0.048), mats.boltSteel);
    bolt.position.set(0.016, 0.046, -0.028);
    g.add(bolt);
    slideOrBoltMesh = bolt;

    // Sculpted Navy Polymer Lower + Magwell + Trigger Bow
    const lowerGeo = makeExtrudedProfile(
      [
        [-0.12, 0.005],
        [0.115, -0.006],
        [0.125, 0.036],
        [-0.12, 0.036],
      ],
      0.038,
      0.004,
      2,
      0.16,
    );
    lowerGeo.rotateY(Math.PI / 2);
    const lower = new THREE.Mesh(lowerGeo, mats.polymerKnurled);
    lower.position.set(0, 0.008, -0.01);
    g.add(lower);

    const gripGeo = makeExtrudedProfile(
      [
        [-0.028, 0.012],
        [0.02, 0.012],
        [0.004, -0.05],
        [-0.018, -0.098],
        [-0.052, -0.092],
        [-0.044, -0.032],
      ],
      0.03,
      0.004,
      2,
      0.15,
    );
    gripGeo.rotateY(Math.PI / 2);
    const grip = new THREE.Mesh(gripGeo, mats.polymerKnurled);
    grip.position.set(0, -0.008, 0.048);
    g.add(grip);

    const trig = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.024, 0.011), mats.boltSteel);
    trig.position.set(0, -0.012, 0.008);
    trig.rotation.x = 0.25;
    g.add(trig);

    // Integral MP5SD Suppressor + Ribbed Rubber Shroud
    const suppPts = [
      new THREE.Vector2(0.026, 0.0),
      new THREE.Vector2(0.026, 0.145),
      new THREE.Vector2(0.022, 0.155),
      new THREE.Vector2(0.021, 0.275),
      new THREE.Vector2(0.018, 0.285),
      new THREE.Vector2(0.010, 0.285),
    ];
    const suppGeo = new THREE.LatheGeometry(suppPts, 16);
    suppGeo.rotateX(-Math.PI / 2);
    const suppressor = new THREE.Mesh(suppGeo, mats.gunMetalDark);
    suppressor.position.set(0, 0.038, -0.125);
    g.add(suppressor);

    // Ribbed Polymer Forend Shroud around rear of suppressor
    for (let r = 0; r < 5; r++) {
      const rib = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.029, 0.018, 12), mats.polymerKnurled);
      rib.rotation.x = Math.PI / 2;
      rib.position.set(0, 0.036, -0.145 - r * 0.026);
      g.add(rib);
    }

    // Curved 30-rd Steel MP5 Magazine
    const magGeo = makeExtrudedProfile(
      [
        [-0.018, 0.01],
        [0.018, 0.01],
        [0.042, -0.165],
        [0.006, -0.172],
      ],
      0.024,
      0.0025,
      2,
      0.14,
    );
    magGeo.rotateY(Math.PI / 2);
    magMesh = new THREE.Mesh(magGeo, mats.gunMetalDark);
    magMesh.position.set(0, -0.018, -0.088);
    g.add(magMesh);

    // Receiver end-cap buffer plug + collapsible steel PDW stock rails + rubber buttpad
    const endCapPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.0225, 0.0225, 0.018, 14), mats.polymerKnurled);
    endCapPlug.rotation.x = Math.PI / 2;
    endCapPlug.position.set(0, 0.045, 0.126);
    g.add(endCapPlug);

    for (const sx of [-0.021, 0.021]) {
      const rod = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.011, 0.16), mats.gunMetalDark);
      rod.position.set(sx, 0.034, 0.18);
      g.add(rod);
    }
    const butt = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.094, 0.024), mats.polymerKnurled);
    butt.position.set(0, 0.014, 0.26);
    g.add(butt);

    // Top Claw Mount Rail + Skeletonized Aimpoint Micro T-2 Red Dot
    const railBase = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.01, 0.17), mats.gunMetalDark);
    railBase.position.set(0, 0.073, -0.015);
    g.add(railBase);
    addPicatinnyLugs(g, 0.06, -0.09, 0.08, 0.026, mats.gunMetal);

    const riser = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.02, 0.04), mats.gunMetalDark);
    riser.position.set(0, 0.089, -0.02);
    g.add(riser);

    const sightTube = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.019, 0.056, 14, 1, true), mats.gunMetal);
    sightTube.rotation.x = Math.PI / 2;
    sightTube.position.set(0, 0.114, -0.02);
    g.add(sightTube);
    const t2CapTop = new THREE.Mesh(new THREE.CylinderGeometry(0.0065, 0.0065, 0.008, 8), mats.gunMetalDark);
    t2CapTop.position.set(0, 0.135, -0.02);
    const t2CapSide = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.008, 8), mats.gunMetalDark);
    t2CapSide.rotation.z = Math.PI / 2;
    t2CapSide.position.set(0.021, 0.114, -0.02);
    const t2Dial = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.01, 10), mats.polymerKnurled);
    t2Dial.rotation.z = Math.PI / 2;
    t2Dial.position.set(0.021, 0.114, -0.006);
    g.add(t2CapTop, t2CapSide, t2Dial);

    // Signature H&K Drum Rear Sight & Hooded Front Sight below optic line + Paddle Mag Release + Ambi Selector
    const hkDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.012, 8), mats.gunMetalDark);
    hkDrum.rotation.x = Math.PI / 2;
    hkDrum.position.set(0, 0.072, 0.068);
    const hkHood = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.014, 10, 1, true), mats.gunMetalDark);
    hkHood.rotation.x = Math.PI / 2;
    hkHood.position.set(0, 0.082, -0.265);
    const paddleRelease = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.022, 0.014), mats.gunMetalDark);
    paddleRelease.position.set(0, -0.012, -0.062);
    const navySel = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.008, 0.022), mats.gunMetalDark);
    navySel.position.set(0, 0.008, 0.044);
    navySel.rotation.x = -0.38;
    const suppCapRing = new THREE.Mesh(new THREE.CylinderGeometry(0.023, 0.023, 0.016, 12), mats.gunMetal);
    suppCapRing.rotation.x = Math.PI / 2;
    suppCapRing.position.set(0, 0.038, -0.34);
    g.add(hkDrum, hkHood, paddleRelease, navySel, suppCapRing);

    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.017, 14), mats.opticGlass);
    lens.position.set(0, 0.114, -0.022);
    g.add(lens);
    const dot = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.014), mats.dotReticleMat);
    dot.position.set(0, 0.114, -0.019);
    g.add(dot);

    muzzleZ = -0.42;
    muzzleY = 0.038;
  } else if (weaponId === 'shotgun') {
    // M870 Tactical Breacher — Forged Steel Receiver, Chrome Bolt, Ribbed Pump Action, Side-Saddle Shells, Ghost-Ring Sight
    const recGeo = makeExtrudedProfile(
      [
        [-0.125, -0.018],
        [0.125, -0.018],
        [0.125, 0.054],
        [-0.105, 0.058],
      ],
      0.044,
      0.005,
      2,
      0.18,
    );
    recGeo.rotateY(Math.PI / 2);
    const receiver = new THREE.Mesh(recGeo, mats.gunMetal);
    receiver.position.set(0, 0.012, 0.01);
    g.add(receiver);

    // Chrome Bolt Face inside Ejection Port (slides rearward during pump rack)
    const portRecess = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.022, 0.072), mats.polymer);
    portRecess.position.set(0.021, 0.038, -0.012);
    g.add(portRecess);
    const boltFace = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.018, 0.062), mats.boltSteel);
    boltFace.position.set(0.020, 0.038, -0.012);
    g.add(boltFace);
    slideOrBoltMesh = boltFace;

    // Top Picatinny Rail + Ghost-Ring Rear Sight + Fiber-Optic Front Sight
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.009, 0.19), mats.gunMetalDark);
    rail.position.set(0, 0.068, 0.01);
    g.add(rail);
    const rearRing = new THREE.Mesh(new THREE.TorusGeometry(0.011, 0.0028, 8, 16), mats.gunMetalDark);
    rearRing.position.set(0, 0.082, 0.085);
    g.add(rearRing);
    const frontRamp = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.018, 0.026), mats.gunMetalDark);
    frontRamp.position.set(0, 0.064, -0.56);
    g.add(frontRamp);
    const frontFiber = new THREE.Mesh(new THREE.CylinderGeometry(0.0024, 0.0024, 0.022, 6), mats.reticleRed);
    frontFiber.rotation.x = Math.PI / 2;
    frontFiber.position.set(0, 0.074, -0.56);
    g.add(frontFiber);

    // Lathed Heavy Barrel + Serrated Breacher Standoff Muzzle
    const barrelPts = [
      new THREE.Vector2(0.018, 0.0),
      new THREE.Vector2(0.017, 0.44),
      new THREE.Vector2(0.021, 0.448),
      new THREE.Vector2(0.021, 0.485),
      new THREE.Vector2(0.015, 0.49),
    ];
    const barrelGeo = new THREE.LatheGeometry(barrelPts, 14);
    barrelGeo.rotateX(-Math.PI / 2);
    const barrel = new THREE.Mesh(barrelGeo, mats.gunMetalDark);
    barrel.position.set(0, 0.044, -0.11);
    g.add(barrel);

    // Serrated door-breacher standoff choke teeth + ventilated barrel rib
    for (let tooth = 0; tooth < 6; tooth++) {
      const a = (tooth * Math.PI) / 3;
      const prong = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.005, 0.016), mats.boltSteel);
      prong.position.set(Math.cos(a) * 0.019, 0.044 + Math.sin(a) * 0.019, -0.598);
      g.add(prong);
    }
    const ventRib = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.007, 0.41), mats.gunMetal);
    ventRib.position.set(0, 0.066, -0.34);
    g.add(ventRib);

    // Full-Length Magazine Tube + Action Bars + Clamp + Steel Trigger Bow
    const magTube = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.45, 12), mats.gunMetal);
    magTube.rotation.x = Math.PI / 2;
    magTube.position.set(0, 0.008, -0.32);
    g.add(magTube);
    const clamp = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.056, 0.022), mats.gunMetalDark);
    clamp.position.set(0, 0.026, -0.50);
    g.add(clamp);
    const sgGuard = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.006, 0.052), mats.gunMetalDark);
    sgGuard.position.set(0, -0.034, 0.045);
    const sgTrig = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.024, 0.011), mats.boltSteel);
    sgTrig.position.set(0, -0.018, 0.045);
    sgTrig.rotation.x = 0.25;
    g.add(sgGuard, sgTrig);

    // Articulated Ribbed Tactical Forend Pump (slides backward/forward with left hand!)
    const pumpGrp = new THREE.Group();
    pumpGrp.position.set(0, 0.006, -0.26);
    const pumpCore = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.027, 0.175, 12), mats.polymerKnurled);
    pumpCore.rotation.x = Math.PI / 2;
    pumpGrp.add(pumpCore);
    for (let r = -3; r <= 3; r++) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.027, 0.0032, 6, 14), mats.polymer);
      ring.position.z = r * 0.022;
      pumpGrp.add(ring);
    }
    for (const ax of [-0.018, 0.018]) {
      const actionBar = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.008, 0.18), mats.boltSteel);
      actionBar.position.set(ax, 0.014, 0.14);
      pumpGrp.add(actionBar);
    }
    g.add(pumpGrp);
    pumpMesh = pumpGrp;

    // Mesa Tactical Stock + Sculpted Pistol Grip + Recoil Buttpad
    const stockGeo = makeExtrudedProfile(
      [
        [-0.095, 0.012],
        [0.125, -0.068],
        [0.125, 0.048],
        [-0.095, 0.044],
      ],
      0.038,
      0.005,
      2,
      0.18,
    );
    stockGeo.rotateY(Math.PI / 2);
    const stock = new THREE.Mesh(stockGeo, mats.polymer);
    stock.position.set(0, -0.004, 0.245);
    g.add(stock);

    const gripGeo = makeExtrudedProfile(
      [
        [-0.028, 0.012],
        [0.02, 0.012],
        [0.004, -0.048],
        [-0.02, -0.092],
        [-0.052, -0.086],
        [-0.044, -0.03],
      ],
      0.032,
      0.004,
      2,
      0.15,
    );
    gripGeo.rotateY(Math.PI / 2);
    const grip = new THREE.Mesh(gripGeo, mats.polymerKnurled);
    grip.position.set(0, -0.012, 0.10);
    g.add(grip);

    // Loading Gate / Shell Lifter at bottom of receiver (used as shell insertion anim target)
    magMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.056, 8), mats.shotgunShellRed);
    magMesh.rotation.x = Math.PI / 2;
    magMesh.position.set(0, -0.012, -0.02);
    g.add(magMesh);

    // Side-Saddle Shell Holder with 5 Crimson 12-ga Shells + Brass Rims
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.042, 0.145), mats.polymer);
    saddle.position.set(-0.028, 0.018, -0.005);
    g.add(saddle);
    for (let s = 0; s < 5; s++) {
      const sz = -0.065 + s * 0.03;
      const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.044, 8), mats.shotgunShellRed);
      hull.position.set(-0.036, 0.016, sz);
      g.add(hull);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.0096, 0.0096, 0.014, 8), mats.brass);
      rim.position.set(-0.036, 0.042, sz);
      g.add(rim);
    }

    muzzleZ = -0.61;
    muzzleY = 0.044;
  } else if (weaponId === 'sniper') {
    // M24 / M40A5 Marksman Precision Rifle (upgraded to PolyHaven bolt_action_rifle_7_62 when streamed)
    const chassisGeo = makeExtrudedProfile(
      [
        [-0.31, -0.026],
        [0.16, -0.028],
        [0.16, 0.046],
        [-0.31, 0.036],
      ],
      0.048,
      0.005,
      2,
      0.2,
    );
    chassisGeo.rotateY(Math.PI / 2);
    const chassis = new THREE.Mesh(chassisGeo, mats.polymerKnurled);
    chassis.position.set(0, 0.01, -0.09);
    g.add(chassis);

    const gripGeo = makeExtrudedProfile(
      [
        [-0.028, 0.012],
        [0.02, 0.012],
        [0.004, -0.048],
        [-0.018, -0.092],
        [-0.05, -0.086],
      ],
      0.034,
      0.004,
      2,
      0.16,
    );
    gripGeo.rotateY(Math.PI / 2);
    const sGrip = new THREE.Mesh(gripGeo, mats.polymerKnurled);
    sGrip.position.set(0, -0.012, 0.085);
    g.add(sGrip);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0135, 0.019, 0.64, 14), mats.gunMetal);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.042, -0.49);
    g.add(barrel);

    // Heavy Tank-Style Baffled Muzzle Brake
    const brake = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.032, 0.084), mats.gunMetalDark);
    brake.position.set(0, 0.042, -0.82);
    g.add(brake);
    for (const bz of [-0.795, -0.82, -0.845]) {
      const baffleSlot = new THREE.Mesh(new THREE.BoxGeometry(0.041, 0.016, 0.011), mats.polymer);
      baffleSlot.position.set(0, 0.042, bz);
      g.add(baffleSlot);
    }

    // Adjustable Cheek Riser Stock + Rubber Buttpad + Folding Harris Bipod Legs
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.115, 0.28), mats.polymer);
    stock.position.set(0, -0.012, 0.25);
    const cheekRiser = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.032, 0.16), mats.polymerKnurled);
    cheekRiser.position.set(0, 0.055, 0.23);
    const buttPad = new THREE.Mesh(new THREE.BoxGeometry(0.046, 0.12, 0.022), mats.tireRubber);
    buttPad.position.set(0, -0.012, 0.39);
    g.add(stock, cheekRiser, buttPad);

    for (const bx of [-0.028, 0.028]) {
      const bipodLeg = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.008, 0.21, 8), mats.gunMetalDark);
      bipodLeg.rotation.x = Math.PI / 2;
      bipodLeg.position.set(bx, -0.022, -0.48);
      g.add(bipodLeg);
    }

    // Rotating Tactical Bolt Handle Assembly
    const boltGrp = new THREE.Group();
    boltGrp.position.set(0.024, 0.042, 0.05);
    const boltShaft = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.009, 0.009), mats.boltSteel);
    boltShaft.position.set(0.01, -0.004, 0);
    const boltKnob = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), mats.boltSteel);
    boltKnob.position.set(0.022, -0.008, 0);
    boltGrp.add(boltShaft, boltKnob);
    g.add(boltGrp);
    slideOrBoltMesh = boltGrp;

    magMesh = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.105, 0.084), mats.gunMetalDark);
    magMesh.position.set(0, -0.06, -0.06);
    g.add(magMesh);

    // Picatinny Rail + Twin Machined Scope Rings + Precision Scope Turrets + Sunshade
    const sRail = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.01, 0.22), mats.gunMetalDark);
    sRail.position.set(0, 0.062, -0.01);
    g.add(sRail);
    for (const rz of [-0.08, 0.05]) {
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.0245, 0.0245, 0.024, 14), mats.gunMetalDark);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, 0.098, rz);
      const ringBase = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.026, 0.024), mats.gunMetalDark);
      ringBase.position.set(0, 0.076, rz);
      g.add(ring, ringBase);
    }

    const scopeTube = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 14), mats.gunMetalDark);
    scopeTube.rotation.x = Math.PI / 2;
    scopeTube.position.set(0, 0.098, -0.02);
    const elevTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.022, 12), mats.gunMetal);
    elevTurret.position.set(0, 0.122, -0.015);
    const windTurret = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.02, 12), mats.gunMetal);
    windTurret.rotation.z = Math.PI / 2;
    windTurret.position.set(0.024, 0.098, -0.015);
    g.add(scopeTube, elevTurret, windTurret);

    const scopeBell = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.021, 0.09, 14), mats.gunMetal);
    scopeBell.rotation.x = Math.PI / 2;
    scopeBell.position.set(0, 0.098, -0.18);
    g.add(scopeBell);

    const scopeOcular = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.022, 0.06, 12), mats.gunMetal);
    scopeOcular.rotation.x = Math.PI / 2;
    scopeOcular.position.set(0, 0.098, 0.12);
    g.add(scopeOcular);

    const scopeGlass = new THREE.Mesh(new THREE.CircleGeometry(0.021, 12), mats.opticGlass);
    scopeGlass.position.set(0, 0.098, 0.151);
    g.add(scopeGlass);

    muzzleZ = -0.87;
    muzzleY = 0.042;
  } else {
    // SIG P226 MK25 Tactical Service Pistol (upgraded to PolyHaven service_pistol when streamed)
    const slideGrp = new THREE.Group();
    slideGrp.position.set(0, 0.042, -0.04);
    const slideProf = makeExtrudedProfile(
      [
        [-0.016, -0.016],
        [0.016, -0.016],
        [0.016, 0.011],
        [0.011, 0.019],
        [-0.011, 0.019],
        [-0.016, 0.011],
      ],
      0.205,
      0.002,
      2,
      0.14,
    );
    const slideBody = new THREE.Mesh(slideProf, mats.gunMetal);
    slideGrp.add(slideBody);
    // Machined rear & front cocking serrations + tritium 3-dot sights
    for (let s = 0; s < 5; s++) {
      const ser = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.022, 0.004), mats.gunMetalDark);
      ser.position.set(0, 0.0, 0.056 + s * 0.0085);
      slideGrp.add(ser);
    }
    const ejectionPort = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.012, 0.044), mats.boltSteel);
    ejectionPort.position.set(0.01, 0.012, -0.018);
    const rearSight = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.011, 0.014), mats.gunMetalDark);
    rearSight.position.set(0, 0.023, 0.088);
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.011, 0.012), mats.gunMetalDark);
    frontSight.position.set(0, 0.023, -0.092);
    const frontDot = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.004, 0.004), mats.reticleRed);
    frontDot.position.set(0, 0.026, -0.086);
    slideGrp.add(ejectionPort, rearSight, frontSight, frontDot);
    g.add(slideGrp);
    slideOrBoltMesh = slideGrp;

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.026, 0.175), mats.gunMetalDark);
    frame.position.set(0, 0.012, -0.03);
    const hammer = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.014, 0.014), mats.boltSteel);
    hammer.position.set(0, 0.024, 0.068);
    hammer.rotation.x = -0.35;
    const pTrigGuard = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.005, 0.046), mats.gunMetalDark);
    pTrigGuard.position.set(0, -0.014, -0.015);
    const pTrig = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.018, 0.009), mats.boltSteel);
    pTrig.position.set(0, -0.003, -0.015);
    pTrig.rotation.x = 0.28;
    // Underbarrel X300 weapon light
    const pLight = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.024, 0.068), mats.gunMetalDark);
    pLight.position.set(0, -0.008, -0.098);
    const pLightLens = new THREE.Mesh(new THREE.CircleGeometry(0.0095, 10), mats.opticGlass);
    pLightLens.rotation.y = Math.PI;
    pLightLens.position.set(0, -0.008, -0.133);
    g.add(frame, hammer, pTrigGuard, pTrig, pLight, pLightLens);

    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.0085, 0.0085, 0.068, 10), mats.boltSteel);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.044, -0.155);
    g.add(barrel);

    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.031, 0.11, 0.046), mats.polymerKnurled);
    grip.position.set(0, -0.046, 0.028);
    grip.rotation.x = 0.24;
    g.add(grip);

    const pMagGrp = new THREE.Group();
    pMagGrp.position.set(0, -0.052, 0.028);
    pMagGrp.rotation.x = 0.24;
    const pMagBody = new THREE.Mesh(new THREE.BoxGeometry(0.023, 0.096, 0.035), mats.gunMetalDark);
    const pMagPad = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.014, 0.042), mats.polymer);
    pMagPad.position.set(0, -0.05, 0);
    pMagGrp.add(pMagBody, pMagPad);
    g.add(pMagGrp);
    magMesh = pMagGrp;

    muzzleZ = -0.19;
    muzzleY = 0.044;
  }

  g.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  if (mergeStaticParts) {
    g.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      if (
        m.material === mats.polymer ||
        m.material === mats.polymerKnurled ||
        m.material === mats.woodCrate ||
        m.material === mats.tireRubber ||
        m.material === mats.gloveFabric ||
        m.material === mats.camoPlayer
      ) {
        m.material = mats.polymer;
      } else {
        m.material = mats.gunMetalDark;
      }
    });
    mergeStaticGroupByMaterial(g, true);
  }

  // Attach modular Optic / Barrel / Magazine subgroups (kept separate so live mod toggles work)
  const opticIron = new THREE.Group();
  const opticHolo = new THREE.Group();
  const opticAcog = new THREE.Group();
  const barrelStd = new THREE.Group();
  const barrelComp = new THREE.Group();
  const barrelSupp = new THREE.Group();
  const magStd = new THREE.Group();
  const magExt = new THREE.Group();
  const magFast = new THREE.Group();

  const opticMountY =
    weaponId === 'ar'
      ? 0.088
      : weaponId === 'smg'
        ? 0.088
        : weaponId === 'shotgun'
          ? 0.074
          : weaponId === 'sniper'
            ? 0.072
            : 0.064;
  const opticMountZ = weaponId === 'pistol' ? 0.015 : -0.02;

  // Iron sights (compact flip-up / notch)
  const ironRear = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.014, 0.018), mats.gunMetalDark);
  ironRear.position.set(0, opticMountY + 0.008, opticMountZ + 0.065);
  const ironFront = new THREE.Mesh(new THREE.BoxGeometry(0.007, 0.016, 0.012), mats.boltSteel);
  ironFront.position.set(0, opticMountY + 0.009, weaponId === 'pistol' ? -0.11 : -0.22);
  opticIron.add(ironRear, ironFront);

  // Holo / Reflex housing
  const holoBase = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.012, 0.056), mats.gunMetalDark);
  holoBase.position.set(0, opticMountY + 0.004, opticMountZ);
  const holoHoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.006, 0.044), mats.gunMetal);
  holoHoodTop.position.set(0, opticMountY + 0.038, opticMountZ);
  const holoHoodL = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.032, 0.044), mats.gunMetal);
  holoHoodL.position.set(-0.0155, opticMountY + 0.022, opticMountZ);
  const holoHoodR = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.032, 0.044), mats.gunMetal);
  holoHoodR.position.set(0.0155, opticMountY + 0.022, opticMountZ);
  const holoGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.025, 0.024), mats.opticGlass);
  holoGlass.position.set(0, opticMountY + 0.022, opticMountZ);
  const holoDot = new THREE.Mesh(new THREE.PlaneGeometry(0.014, 0.014), mats.dotReticleMat);
  holoDot.position.set(0, opticMountY + 0.022, opticMountZ + 0.003);
  opticHolo.add(holoBase, holoHoodTop, holoHoodL, holoHoodR, holoGlass, holoDot);

  // 2.4x ACOG / Magnified Prism Optic with crimson fiber collector
  const acogBase = new THREE.Mesh(new THREE.BoxGeometry(0.034, 0.016, 0.095), mats.gunMetalDark);
  acogBase.position.set(0, opticMountY + 0.006, opticMountZ);
  const acogTube = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.016, 0.135, 12), mats.gunMetal);
  acogTube.rotation.x = Math.PI / 2;
  acogTube.position.set(0, opticMountY + 0.028, opticMountZ - 0.008);
  const acogBell = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.02, 0.048, 12), mats.gunMetalDark);
  acogBell.rotation.x = Math.PI / 2;
  acogBell.position.set(0, opticMountY + 0.028, opticMountZ - 0.088);
  const acogFiber = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.068, 8), mats.reticleRed);
  acogFiber.rotation.x = Math.PI / 2;
  acogFiber.position.set(0, opticMountY + 0.05, opticMountZ - 0.025);
  const acogGlass = new THREE.Mesh(new THREE.CircleGeometry(0.018, 10), mats.opticGlass);
  acogGlass.position.set(0, opticMountY + 0.028, opticMountZ + 0.061);
  opticAcog.add(acogBase, acogTube, acogBell, acogFiber, acogGlass);

  g.add(opticIron, opticHolo, opticAcog);

  // Barrel attachment tips positioned relative to chassis muzzle
  const compRadius = weaponId === 'shotgun' ? 0.022 : weaponId === 'pistol' ? 0.012 : 0.018;
  const compBrake = new THREE.Mesh(
    new THREE.BoxGeometry(compRadius * 1.9, compRadius * 1.4, 0.062),
    mats.boltSteel,
  );
  compBrake.position.set(0, muzzleY, muzzleZ - 0.022);
  const compPort = new THREE.Mesh(
    new THREE.BoxGeometry(compRadius * 2.05, compRadius * 0.65, 0.016),
    mats.polymer,
  );
  compPort.position.set(0, muzzleY, muzzleZ - 0.022);
  barrelComp.add(compBrake, compPort);

  const suppRad = weaponId === 'pistol' ? 0.0155 : weaponId === 'shotgun' ? 0.025 : 0.0215;
  const suppLen = weaponId === 'pistol' ? 0.135 : weaponId === 'sniper' ? 0.22 : 0.175;
  const suppZ = weaponId === 'ar' ? -0.58 : muzzleZ - suppLen * 0.45;
  const suppBody = new THREE.Mesh(
    new THREE.CylinderGeometry(suppRad, suppRad, suppLen, 14),
    mats.gunMetalDark,
  );
  suppBody.rotation.x = Math.PI / 2;
  suppBody.position.set(0, muzzleY, suppZ);
  const suppCollar = new THREE.Mesh(
    new THREE.CylinderGeometry(suppRad * 1.12, suppRad * 1.12, 0.018, 12),
    mats.gunMetal,
  );
  suppCollar.rotation.x = Math.PI / 2;
  suppCollar.position.set(0, muzzleY, suppZ + suppLen * 0.48);
  barrelSupp.add(suppBody, suppCollar);

  const flashProng = new THREE.Mesh(
    new THREE.CylinderGeometry(compRadius * 0.72, compRadius * 0.68, 0.032, 8),
    mats.gunMetalDark,
  );
  flashProng.rotation.x = Math.PI / 2;
  flashProng.position.set(0, muzzleY, muzzleZ - 0.008);
  barrelStd.add(flashProng);

  g.add(barrelStd, barrelComp, barrelSupp);

  // Magazine attachments (attached to magMesh if not merged, else root)
  const magParent = mergeStaticParts ? g : magMesh;
  const extPad = new THREE.Mesh(
    new THREE.BoxGeometry(0.032, 0.048, 0.062),
    mats.polymerKnurled,
  );
  extPad.position.set(0, mergeStaticParts ? -0.18 : -0.175, mergeStaticParts ? -0.07 : 0);
  magExt.add(extPad);

  const fastLoop = new THREE.Mesh(
    new THREE.TorusGeometry(0.016, 0.0045, 6, 12),
    mats.brass,
  );
  fastLoop.rotation.y = Math.PI / 2;
  fastLoop.position.set(0, mergeStaticParts ? -0.17 : -0.165, mergeStaticParts ? -0.07 : 0);
  magFast.add(fastLoop);

  magParent.add(magStd, magExt, magFast);

  const baseMuzzleZ = muzzleZ - 0.02;
  const compensatorMuzzleZ = muzzleZ - 0.055;
  const suppressedMuzzleZ = suppZ - suppLen * 0.52;

  const rig: WeaponModelRig = {
    group: g,
    muzzleLocalPos: new THREE.Vector3(0, muzzleY, baseMuzzleZ),
    baseMuzzleZ,
    suppressedMuzzleZ,
    compensatorMuzzleZ,
    magMesh,
    magRestPos: magMesh.position.clone(),
    magRestRot: magMesh.rotation.clone(),
    slideOrBoltMesh,
    slideOrBoltRestPos: slideOrBoltMesh ? slideOrBoltMesh.position.clone() : new THREE.Vector3(),
    slideOrBoltRestRot: slideOrBoltMesh ? slideOrBoltMesh.rotation.clone() : new THREE.Euler(),
    pumpMesh,
    pumpRestPos: pumpMesh ? pumpMesh.position.clone() : new THREE.Vector3(),
    chargingHandleMesh,
    chargingHandleRestPos: chargingHandleMesh ? chargingHandleMesh.position.clone() : new THREE.Vector3(),
    leftHandTarget: preset.leftHandTarget.clone(),
    rightHandTarget: preset.rightHandTarget.clone(),
    adsOffset: preset.adsOffset.clone(),
    modOpticGroups: { iron: opticIron, holo: opticHolo, acog: opticAcog },
    modBarrelGroups: { standard: barrelStd, compensator: barrelComp, suppressor: barrelSupp },
    modMagGroups: { standard: magStd, extended: magExt, fast_mag: magFast },
  };

  applyWeaponModsToRig(weaponId, rig);

  return rig;
}

export function applyWeaponModsToRig(
  weaponId: WeaponId,
  rig: WeaponModelRig,
  selection?: Partial<WeaponModSelection> | null,
): void {
  const optic: OpticModId =
    selection?.optic === 'iron' || selection?.optic === 'holo' || selection?.optic === 'acog'
      ? selection.optic
      : weaponId === 'shotgun' || weaponId === 'pistol'
        ? 'iron'
        : 'holo';
  const barrel: BarrelModId =
    selection?.barrel === 'standard' ||
    selection?.barrel === 'compensator' ||
    selection?.barrel === 'suppressor'
      ? selection.barrel
      : 'standard';
  const magazine: MagazineModId =
    selection?.magazine === 'standard' ||
    selection?.magazine === 'extended' ||
    selection?.magazine === 'fast_mag'
      ? selection.magazine
      : 'standard';

  rig.modOpticGroups.iron.visible = optic === 'iron';
  rig.modOpticGroups.holo.visible = optic === 'holo';
  rig.modOpticGroups.acog.visible = optic === 'acog';

  rig.modBarrelGroups.standard.visible = barrel === 'standard';
  rig.modBarrelGroups.compensator.visible = barrel === 'compensator';
  rig.modBarrelGroups.suppressor.visible = barrel === 'suppressor';

  rig.modMagGroups.standard.visible = magazine === 'standard';
  rig.modMagGroups.extended.visible = magazine === 'extended';
  rig.modMagGroups.fast_mag.visible = magazine === 'fast_mag';

  rig.muzzleLocalPos.z =
    barrel === 'suppressor'
      ? rig.suppressedMuzzleZ
      : barrel === 'compensator'
        ? rig.compensatorMuzzleZ
        : rig.baseMuzzleZ;
}

function buildGlovedHand(mats: MaterialLibrary, mirrorSide: 1 | -1): THREE.Group {
  const hand = new THREE.Group();

  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.052, 0.066), mats.gloveFabric);
  hand.add(palm);

  // Textured synthetic leather palm patch + molded carbon-polymer knuckle armor shell
  const palmPatch = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.044, 0.01), mats.polymerKnurled);
  palmPatch.position.set(-0.005 * mirrorSide, -0.006, 0.028);
  hand.add(palmPatch);

  const knuckleGuard = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.018, 0.034), mats.polymerKnurled);
  knuckleGuard.position.set(0, 0.022, -0.014);
  hand.add(knuckleGuard);

  const wristStrap = new THREE.Mesh(new THREE.BoxGeometry(0.047, 0.026, 0.024), mats.kevlarGear);
  wristStrap.position.set(0, -0.006, 0.036);
  const wristHeel = new THREE.Mesh(new THREE.CylinderGeometry(0.029, 0.033, 0.036, 12), mats.gloveFabric);
  wristHeel.rotation.x = Math.PI / 2;
  wristHeel.position.set(0, -0.004, 0.042);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.018, 0.006), mats.gunMetalDark);
  buckle.position.set(0.023 * mirrorSide, -0.006, 0.038);
  hand.add(wristStrap, wristHeel, buckle);

  // 4 articulated curled finger wraps with protective knuckle pads
  for (let f = 0; f < 4; f++) {
    const zOff = -0.024 + f * 0.013;
    const yOff = -0.006 - f * 0.004;
    const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0078, 0.032, 4, 6), mats.gloveFabric);
    finger.rotation.z = Math.PI * 0.45 * mirrorSide;
    finger.position.set(-0.019 * mirrorSide, yOff, zOff);
    hand.add(finger);

    const kPad = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.009, 0.009), mats.polymer);
    kPad.position.set(-0.018 * mirrorSide, yOff + 0.006, zOff);
    hand.add(kPad);
  }

  // Opposing thumb with web gusset
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0088, 0.034, 4, 6), mats.gloveFabric);
  thumb.rotation.x = Math.PI * 0.35;
  thumb.position.set(0.021 * mirrorSide, 0.018, -0.017);
  hand.add(thumb);

  return hand;
}

function buildArticulatedArmSleeve(
  mats: MaterialLibrary,
  withWatch: boolean,
): THREE.Group {
  const sleeveLen = 0.62;
  const sleevePivot = new THREE.Group();

  // Tapered ripstop camo sleeve extending from wrist (y=0) back toward shoulder (y=-sleeveLen)
  const sleeveGeo = new THREE.CylinderGeometry(0.045, 0.072, sleeveLen, 16);
  const uvAttr = sleeveGeo.attributes.uv;
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setXY(i, uvAttr.getX(i) * 1.6, uvAttr.getY(i) * 2.2);
  }
  const sleeve = new THREE.Mesh(sleeveGeo, mats.camoPlayer);
  sleeve.position.y = -sleeveLen * 0.5 - 0.02;
  sleevePivot.add(sleeve);

  // Velcro wrist retention cuff overlapping glove base + tactical elbow guard cuff
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.047, 0.051, 0.052, 14), mats.kevlarGear);
  cuff.position.y = -0.038;
  sleevePivot.add(cuff);

  const wristBand = new THREE.Mesh(new THREE.CylinderGeometry(0.0485, 0.0485, 0.018, 14), mats.polymerKnurled);
  wristBand.position.y = -0.034;
  sleevePivot.add(wristBand);

  const sleeveFold = new THREE.Mesh(new THREE.CylinderGeometry(0.059, 0.054, 0.054, 14), mats.kevlarGear);
  sleeveFold.position.y = -0.22;
  sleevePivot.add(sleeveFold);

  const shoulderVelcro = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.08, 0.016), mats.polymerKnurled);
  shoulderVelcro.position.set(0, -0.34, 0.056);
  sleevePivot.add(shoulderVelcro);

  if (withWatch) {
    // Angled rugged tactical GPS/bio-monitor watch flush on wrist cuff + machined bezel & crown
    const watchStrap = new THREE.Mesh(new THREE.CylinderGeometry(0.0485, 0.0495, 0.022, 16), mats.polymer);
    watchStrap.position.set(0, -0.068, 0);

    const watchGrp = new THREE.Group();
    watchGrp.position.set(0.043, -0.068, 0.016);
    watchGrp.rotation.set(-0.14, 0.36, 0.08);
    const watchBody = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.034, 0.015), mats.gunMetalDark);
    const watchBezel = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.031, 0.005), mats.gunMetal);
    watchBezel.position.z = 0.007;
    const watchDial = new THREE.Mesh(new THREE.PlaneGeometry(0.017, 0.022), mats.watchScreen);
    watchDial.position.z = 0.0102;
    const watchCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, 0.006, 8), mats.gunMetal);
    watchCrown.rotation.z = Math.PI / 2;
    watchCrown.position.set(0.015, 0.004, 0.002);
    watchGrp.add(watchBody, watchBezel, watchDial, watchCrown);
    sleevePivot.add(watchStrap, watchGrp);
  }

  return sleevePivot;
}

export function createFirstPersonArms(mats: MaterialLibrary): FirstPersonArmsRig {
  const root = new THREE.Group();

  // Right Trigger Wrist + Articulated Sleeve
  const rightWrist = new THREE.Group();
  const rightHand = buildGlovedHand(mats, 1);
  rightHand.rotation.set(0.22, 0, 0);
  const rightSleevePivot = buildArticulatedArmSleeve(mats, false);
  rightWrist.add(rightHand, rightSleevePivot);
  root.add(rightWrist);

  // Left Support Wrist + Articulated Sleeve + Tactical Watch
  const leftWrist = new THREE.Group();
  const leftHand = buildGlovedHand(mats, -1);
  leftHand.rotation.set(-0.1, 0.18, -0.32);
  const leftSleevePivot = buildArticulatedArmSleeve(mats, true);
  leftWrist.add(leftHand, leftSleevePivot);
  root.add(leftWrist);

  updateFirstPersonArmsPose(
    { root, rightWrist, rightHand, rightSleevePivot, leftWrist, leftHand, leftSleevePivot },
    WEAPON_RIG_PRESETS.ar.rightHandTarget,
    WEAPON_RIG_PRESETS.ar.leftHandTarget,
    'ar',
  );

  return {
    root,
    rightWrist,
    rightHand,
    rightSleevePivot,
    leftWrist,
    leftHand,
    leftSleevePivot,
  };
}

export function updateFirstPersonArmsPose(
  arms: FirstPersonArmsRig,
  rightTarget: THREE.Vector3,
  leftTarget: THREE.Vector3,
  weaponId: WeaponId,
): void {
  arms.rightWrist.position.copy(rightTarget);
  _fpDirScratch.subVectors(rightTarget, _fpRightShoulder);
  if (_fpDirScratch.lengthSq() > 0.0001) {
    _fpDirScratch.normalize();
    arms.rightSleevePivot.quaternion.setFromUnitVectors(_fpUpAxis, _fpDirScratch);
  }

  arms.leftWrist.position.copy(leftTarget);
  _fpDirScratch.subVectors(leftTarget, _fpLeftShoulder);
  if (_fpDirScratch.lengthSq() > 0.0001) {
    _fpDirScratch.normalize();
    arms.leftSleevePivot.quaternion.setFromUnitVectors(_fpUpAxis, _fpDirScratch);
  }

  if (weaponId === 'pistol') {
    arms.leftHand.rotation.set(0.24, 0.34, -0.18);
  } else {
    arms.leftHand.rotation.set(-0.1, 0.18, -0.32);
  }
}

export function createHumanoidRig(
  variant: 'player' | EnemyArchetype,
  weaponId: WeaponId,
  mats: MaterialLibrary,
): HumanoidRig {
  const root = new THREE.Group();
  const proceduralGroup = new THREE.Group();
  root.add(proceduralGroup);
  const hitFlashMeshes: THREE.Mesh[] = [];

  const jacketMat =
    variant === 'player'
      ? mats.camoPlayer
      : variant === 'rusher' || variant === 'breacher'
        ? mats.camoRusher
        : variant === 'heavy' || variant === 'commander' || variant === 'shield'
          ? mats.camoHeavy
          : mats.camoRifleman;

  const pantsMat = variant === 'player' ? mats.pantsPlayer : mats.pantsEnemy;

  const armorBaseColor =
    variant === 'player'
      ? 0x222830
      : variant === 'rusher'
        ? 0x2d1f1f
        : variant === 'breacher'
          ? 0x3b2219
          : variant === 'sniper'
            ? 0x2c3626
            : variant === 'shield'
              ? 0x1e2b3a
              : variant === 'commander'
                ? 0x2a1416
                : variant === 'heavy'
                  ? 0x1a1d22
                  : 0x35372d;
  const armorMat = new THREE.MeshStandardMaterial({
    color: armorBaseColor,
    roughness: 0.62,
    metalness: variant === 'commander' || variant === 'shield' ? 0.36 : 0.22,
  });

  const visorColor =
    variant === 'player'
      ? 0x5bb8e8
      : variant === 'rusher'
        ? 0xe84838
        : variant === 'heavy'
          ? 0xf09d2c
          : variant === 'sniper'
            ? 0x4ade80
            : variant === 'shield'
              ? 0x38bdf8
              : variant === 'breacher'
                ? 0xf97316
                : variant === 'commander'
                  ? 0xef4444
                  : 0x2b333b;
  const visorEmissive =
    variant === 'player'
      ? 0x12394f
      : variant === 'rusher'
        ? 0x6e1209
        : variant === 'heavy'
          ? 0x5c3605
          : variant === 'sniper'
            ? 0x166534
            : variant === 'shield'
              ? 0x075985
              : variant === 'breacher'
                ? 0x9a3412
                : variant === 'commander'
                  ? 0x991b1b
                  : 0x0b1116;
  const visorMat = new THREE.MeshStandardMaterial({
    color: visorColor,
    emissive: visorEmissive,
    emissiveIntensity: variant === 'commander' ? 0.85 : 0.72,
    roughness: 0.25,
    metalness: 0.5,
  });

  const skinMat = new THREE.MeshStandardMaterial({
    color: 0xb98c70,
    roughness: 0.72,
    metalness: 0.02,
  });

  const tagZone = (mesh: THREE.Mesh, zone: 'head' | 'torso' | 'limb') => {
    mesh.userData.hitZone = zone;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    hitFlashMeshes.push(mesh);
    return mesh;
  };

  // Contact Shadow grounded at Y = 0.015
  const contactShadow = new THREE.Mesh(new THREE.CircleGeometry(0.58, 22), mats.contactShadow);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.015;
  root.add(contactShadow);

  if (variant === 'drone') {
    // Composite 10-part Quad-Rotor Tactical UAV Rig
    const pelvis = new THREE.Group();
    proceduralGroup.add(pelvis);
    const torso = new THREE.Group();
    torso.position.set(0, 0.36, 0);
    pelvis.add(torso);
    const head = new THREE.Group();
    torso.add(head);

    const chassis = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.14, 0.56), mats.polymer), 'torso');
    torso.add(chassis);
    const topDeck = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.06, 0.4), mats.steelStructural), 'torso');
    topDeck.position.y = 0.09;
    torso.add(topDeck);

    const eyeFrame = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.08), mats.gunMetalDark), 'head');
    eyeFrame.position.set(0, -0.02, -0.29);
    head.add(eyeFrame);
    const eyeSensor = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    }));
    eyeSensor.userData.hitZone = 'head';
    eyeSensor.position.set(0, -0.02, -0.32);
    head.add(eyeSensor);

    const droneRotors: THREE.Object3D[] = [];
    const armOffsets: [number, number][] = [
      [-0.36, -0.34],
      [0.36, -0.34],
      [-0.36, 0.34],
      [0.36, 0.34],
    ];
    for (const [ax, az] of armOffsets) {
      const arm = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.055), mats.gunMetalDark), 'limb');
      arm.position.set(ax * 0.52, 0.03, az * 0.52);
      arm.rotation.y = Math.atan2(ax, az);
      torso.add(arm);

      const motor = tagZone(new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.06, 0.09, 10), mats.steelStructural), 'limb');
      motor.position.set(ax, 0.06, az);
      torso.add(motor);

      const guard = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.012, 6, 16), mats.polymerKnurled);
      guard.rotation.x = Math.PI / 2;
      guard.position.set(ax, 0.09, az);
      torso.add(guard);

      const rotorHub = new THREE.Group();
      rotorHub.position.set(ax, 0.11, az);
      const bladeA = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.008, 0.028), mats.steelGrate);
      const bladeB = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.008, 0.32), mats.steelGrate);
      rotorHub.add(bladeA, bladeB);
      torso.add(rotorHub);
      droneRotors.push(rotorHub);
    }

    const weaponMount = new THREE.Group();
    weaponMount.position.set(0, -0.14, -0.1);
    torso.add(weaponMount);
    const barrel = tagZone(new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.38, 8), mats.gunMetal), 'limb');
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0, -0.18);
    weaponMount.add(barrel);
    const muzzleFlash = createMuzzleFlashRig(mats, 0.16);
    muzzleFlash.position.set(0, 0, -0.38);
    weaponMount.add(muzzleFlash);

    const glintGeo = new THREE.OctahedronGeometry(0.055, 0);
    const telegraphGlint = new THREE.Mesh(
      glintGeo,
      new THREE.MeshBasicMaterial({ color: 0xff453a, transparent: true, opacity: 0.94, blending: THREE.AdditiveBlending }),
    );
    telegraphGlint.position.set(0, -0.02, -0.36);
    telegraphGlint.visible = false;
    head.add(telegraphGlint);

    const beamGeo = new THREE.CylinderGeometry(0.005, 0.009, 10, 6);
    beamGeo.rotateX(Math.PI / 2);
    beamGeo.translate(0, 0, -5);
    const telegraphBeam = new THREE.Mesh(
      beamGeo,
      new THREE.MeshBasicMaterial({ color: 0xff3b30, transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    telegraphBeam.position.set(0, 0, -0.38);
    telegraphBeam.visible = false;
    weaponMount.add(telegraphBeam);

    const dummyGroup = () => new THREE.Group();
    return {
      root,
      proceduralGroup,
      pelvis,
      torso,
      head,
      leftArm: dummyGroup(),
      leftForearm: dummyGroup(),
      rightArm: dummyGroup(),
      rightForearm: dummyGroup(),
      leftLeg: dummyGroup(),
      leftShin: dummyGroup(),
      rightLeg: dummyGroup(),
      rightShin: dummyGroup(),
      weaponMount,
      muzzleFlash,
      telegraphGlint,
      telegraphBeam,
      contactShadow,
      hitFlashMeshes,
      soldier: null,
      soldierWeaponMount: null,
      soldierMuzzleFlash: null,
      walkPhase: Math.random() * Math.PI * 2,
      recoilKick: 0,
      reloadAnim: 0,
      hurtFlinch: 0,
      flinchPitch: 0.24,
      flinchRoll: 0,
      flinchYaw: 0,
      deathProgress: 0,
      deathDir: Math.random() > 0.5 ? 1 : -1,
      deathPitch: Math.PI * 0.46,
      deathRoll: 0.18,
      deathClipTriggered: false,
      crouchBlend: 0,
      proneBlend: 0,
      aimBlend: 0,
      landSquash: 0,
      idleWeight: 1,
      walkWeight: 0,
      runWeight: 0,
      strafeBlend: 0,
      fwdBlend: 0,
      locomotionFsm: createInitialLocomotionFsmState(),
      animatorId: `rig_${++humanoidRigIdSeq}`,
      droneRotors,
      shieldMesh: null,
    };
  }

  // Pelvis (hip height ~0.92m)
  const pelvis = new THREE.Group();
  pelvis.position.set(0, 0.92, 0);
  proceduralGroup.add(pelvis);

  const pelvisMesh = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.16, 0.21), pantsMat),
    'torso',
  );
  pelvis.add(pelvisMesh);

  const belt = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.065, 0.23), mats.kevlarGear),
    'torso',
  );
  belt.position.y = 0.058;
  pelvis.add(belt);

  const hipPouch = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.11, 0.11), armorMat),
    'torso',
  );
  hipPouch.position.set(-0.19, 0.02, 0.02);
  pelvis.add(hipPouch);

  // Left Leg
  const leftLeg = new THREE.Group();
  leftLeg.position.set(-0.105, -0.04, 0);
  pelvis.add(leftLeg);

  const lThigh = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.096, 0.075, 0.44, 12), pantsMat),
    'limb',
  );
  lThigh.position.y = -0.22;
  leftLeg.add(lThigh);

  const lPocket = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.11), mats.kevlarGear), 'limb');
  lPocket.position.set(-0.082, -0.22, 0);
  leftLeg.add(lPocket);

  const leftShin = new THREE.Group();
  leftShin.position.set(0, -0.44, 0);
  leftLeg.add(leftShin);

  const lKnee = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.105, 0.128), mats.polymerKnurled), 'limb');
  lKnee.position.set(0, 0, -0.022);
  leftShin.add(lKnee);

  const lCalf = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.058, 0.41, 12), pantsMat),
    'limb',
  );
  lCalf.position.y = -0.205;
  leftShin.add(lCalf);

  const lBoot = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.114, 0.1, 0.24), mats.polymer),
    'limb',
  );
  lBoot.position.set(0, -0.4, -0.042);
  leftShin.add(lBoot);
  const lSole = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.025, 0.25), mats.tireRubber),
    'limb',
  );
  lSole.position.set(0, -0.445, -0.042);
  leftShin.add(lSole);

  // Right Leg + Drop-leg tactical pistol holster
  const rightLeg = new THREE.Group();
  rightLeg.position.set(0.105, -0.04, 0);
  pelvis.add(rightLeg);

  const rThigh = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.096, 0.075, 0.44, 12), pantsMat),
    'limb',
  );
  rThigh.position.y = -0.22;
  rightLeg.add(rThigh);

  const holster = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.16, 0.11), mats.polymer), 'limb');
  holster.position.set(0.088, -0.2, 0);
  rightLeg.add(holster);

  const rightShin = new THREE.Group();
  rightShin.position.set(0, -0.44, 0);
  rightLeg.add(rightShin);

  const rKnee = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.118, 0.105, 0.128), mats.polymerKnurled), 'limb');
  rKnee.position.set(0, 0, -0.022);
  rightShin.add(rKnee);

  const rCalf = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.074, 0.058, 0.41, 12), pantsMat),
    'limb',
  );
  rCalf.position.y = -0.205;
  rightShin.add(rCalf);

  const rBoot = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.114, 0.1, 0.24), mats.polymer),
    'limb',
  );
  rBoot.position.set(0, -0.4, -0.042);
  rightShin.add(rBoot);
  const rSole = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.122, 0.025, 0.25), mats.tireRubber),
    'limb',
  );
  rSole.position.set(0, -0.445, -0.042);
  rightShin.add(rSole);

  // Torso & Sculpted Plate Carrier
  const torso = new THREE.Group();
  torso.position.set(0, 0.08, 0);
  pelvis.add(torso);

  const scaleBody = variant === 'heavy' ? 1.16 : 1.0;

  const chest = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.36 * scaleBody, 0.48, 0.22 * scaleBody), jacketMat),
    'torso',
  );
  chest.position.y = 0.24;
  torso.add(chest);

  const plateCarrier = tagZone(
    new THREE.Mesh(new THREE.BoxGeometry(0.33 * scaleBody, 0.36, 0.255 * scaleBody), armorMat),
    'torso',
  );
  plateCarrier.position.y = 0.27;
  torso.add(plateCarrier);

  for (const sx of [-0.11 * scaleBody, 0.11 * scaleBody]) {
    const strap = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.04, 0.24), mats.kevlarGear), 'torso');
    strap.position.set(sx, 0.46, 0);
    torso.add(strap);
  }
  const radio = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.11, 0.04), mats.polymer), 'torso');
  radio.position.set(-0.13 * scaleBody, 0.35, -0.14 * scaleBody);
  torso.add(radio);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.006, 0.24, 6), mats.gunMetalDark);
  antenna.position.set(-0.14 * scaleBody, 0.51, -0.14 * scaleBody);
  torso.add(antenna);

  for (let m = -1; m <= 1; m++) {
    const pouch = tagZone(
      new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.125, 0.055), mats.kevlarGear),
      'torso',
    );
    pouch.position.set(m * 0.082, 0.18, -0.142 * scaleBody);
    torso.add(pouch);
  }

  const packGeo = makeExtrudedProfile(
    [
      [-0.12, -0.17],
      [0.12, -0.17],
      [0.1, 0.17],
      [-0.1, 0.17],
    ],
    0.11,
    0.015,
  );
  const backpack = tagZone(new THREE.Mesh(packGeo, armorMat), 'torso');
  backpack.position.set(0, 0.29, 0.165 * scaleBody);
  torso.add(backpack);

  const packPouch = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.12, 0.055), mats.kevlarGear), 'torso');
  packPouch.position.set(0, 0.21, 0.23 * scaleBody);
  torso.add(packPouch);

  const bedroll = tagZone(new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.24, 10), mats.sandbag), 'torso');
  bedroll.rotation.z = Math.PI / 2;
  bedroll.position.set(0, 0.48, 0.17 * scaleBody);
  torso.add(bedroll);

  // Head + FAST Ballistic Helmet
  const head = new THREE.Group();
  head.position.set(0, 0.51, 0);
  torso.add(head);

  const neckGaiter = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.08, 0.12, 10), mats.kevlarGear),
    'head',
  );
  neckGaiter.position.y = 0.04;
  head.add(neckGaiter);

  const skull = tagZone(new THREE.Mesh(new THREE.SphereGeometry(0.112, 14, 12), skinMat), 'head');
  skull.scale.set(0.92, 1.06, 1.0);
  skull.position.y = 0.15;
  head.add(skull);

  const mask = tagZone(
    new THREE.Mesh(new THREE.SphereGeometry(0.116, 12, 10, 0, Math.PI * 2, Math.PI * 0.48, Math.PI * 0.45), mats.kevlarGear),
    'head',
  );
  mask.scale.set(0.94, 1.04, 1.02);
  mask.position.set(0, 0.145, -0.006);
  head.add(mask);

  const helmet = tagZone(
    new THREE.Mesh(new THREE.SphereGeometry(0.134, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), armorMat),
    'head',
  );
  helmet.position.set(0, 0.168, 0.01);
  head.add(helmet);

  const nvgMount = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.055, 0.032), mats.gunMetalDark), 'head');
  nvgMount.position.set(0, 0.225, -0.115);
  nvgMount.rotation.x = -0.25;
  head.add(nvgMount);

  for (const ex of [-0.118, 0.118]) {
    const earCup = tagZone(new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.032, 10), mats.polymer), 'head');
    earCup.rotation.z = Math.PI / 2;
    earCup.position.set(ex, 0.145, 0.01);
    head.add(earCup);
  }

  const goggleFrame = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.188, 0.068, 0.085), mats.polymer), 'head');
  goggleFrame.position.set(0, 0.168, -0.086);
  head.add(goggleFrame);

  const visor = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.05, 0.088), visorMat), 'head');
  visor.position.set(0, 0.168, -0.09);
  head.add(visor);

  if (variant === 'heavy' || variant === 'commander') {
    const collar = tagZone(
      new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.21, 0.1, 12), armorMat),
      'torso',
    );
    collar.position.set(0, 0.49, 0);
    torso.add(collar);
  }

  if (variant === 'commander') {
    const goldBand = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.055, 0.26), mats.brass), 'torso');
    goldBand.position.set(0, 0.42, 0);
    torso.add(goldBand);
    const crest = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.24), mats.brass), 'head');
    crest.position.set(0, 0.29, 0.01);
    head.add(crest);
  } else if (variant === 'sniper') {
    const hood = tagZone(new THREE.Mesh(new THREE.SphereGeometry(0.15, 12, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), jacketMat), 'head');
    hood.position.set(0, 0.175, 0.015);
    head.add(hood);
  } else if (variant === 'breacher') {
    for (const bx of [-0.09, 0.09]) {
      const stunCan = tagZone(new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.11, 8), mats.beaconGlow), 'torso');
      stunCan.position.set(bx, 0.34, -0.145);
      torso.add(stunCan);
    }
  }

  // Arms
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.23 * scaleBody, 0.44, 0);
  torso.add(leftArm);

  const lShoulderPad = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.11, 0.12), armorMat), 'limb');
  lShoulderPad.position.set(-0.02, -0.04, 0);
  leftArm.add(lShoulderPad);

  const lUpper = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.052, 0.28, 10), jacketMat),
    'limb',
  );
  lUpper.position.y = -0.14;
  leftArm.add(lUpper);

  const leftForearm = new THREE.Group();
  leftForearm.position.set(0, -0.28, 0);
  leftArm.add(leftForearm);

  const lLower = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.26, 10), jacketMat),
    'limb',
  );
  lLower.position.y = -0.13;
  leftForearm.add(lLower);

  const lGlove = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.075, 0.075), mats.gloveFabric), 'limb');
  lGlove.position.y = -0.27;
  leftForearm.add(lGlove);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.23 * scaleBody, 0.44, 0);
  torso.add(rightArm);

  const rShoulderPad = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.11, 0.12), armorMat), 'limb');
  rShoulderPad.position.set(0.02, -0.04, 0);
  rightArm.add(rShoulderPad);

  const rUpper = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.052, 0.28, 10), jacketMat),
    'limb',
  );
  rUpper.position.y = -0.14;
  rightArm.add(rUpper);

  const rightForearm = new THREE.Group();
  rightForearm.position.set(0, -0.28, 0);
  rightArm.add(rightForearm);

  const rLower = tagZone(
    new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.042, 0.26, 10), jacketMat),
    'limb',
  );
  rLower.position.y = -0.13;
  rightForearm.add(rLower);

  const rGlove = tagZone(new THREE.Mesh(new THREE.BoxGeometry(0.058, 0.075, 0.075), mats.gloveFabric), 'limb');
  rGlove.position.y = -0.27;
  rightForearm.add(rGlove);

  const weaponMount = new THREE.Group();
  weaponMount.position.set(0.14, 0.34, -0.28);
  torso.add(weaponMount);

  const weaponModel = createWeaponModel(weaponId, mats, true);
  weaponMount.add(weaponModel.group);

  const muzzleFlash = createMuzzleFlashRig(mats, 0.22);
  muzzleFlash.position.copy(weaponModel.muzzleLocalPos);
  weaponMount.add(muzzleFlash);

  const glintGeo = new THREE.OctahedronGeometry(0.068, 0);
  const glintMat = new THREE.MeshBasicMaterial({
    color: 0xff453a,
    transparent: true,
    opacity: 0.94,
    blending: THREE.AdditiveBlending,
  });
  const telegraphGlint = new THREE.Mesh(glintGeo, glintMat);
  telegraphGlint.position.set(0, 0.17, -0.14);
  telegraphGlint.visible = false;
  head.add(telegraphGlint);

  const beamGeo = new THREE.CylinderGeometry(0.0055, 0.011, 14, 6);
  beamGeo.rotateX(Math.PI / 2);
  beamGeo.translate(0, 0, -7);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xff3b30,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const telegraphBeam = new THREE.Mesh(beamGeo, beamMat);
  telegraphBeam.position.copy(weaponModel.muzzleLocalPos);
  telegraphBeam.castShadow = false;
  telegraphBeam.receiveShadow = false;
  telegraphBeam.visible = false;
  weaponMount.add(telegraphBeam);

  let shieldMesh: THREE.Group | null = null;
  if (variant === 'shield') {
    shieldMesh = createBallisticShieldMesh(mats);
    shieldMesh.position.set(-0.06, 0.06, -0.34);
    torso.add(shieldMesh);
  }

  if (variant === 'heavy') {
    root.scale.setScalar(1.08);
  } else if (variant === 'commander') {
    root.scale.setScalar(1.14);
  }

  const headShadowProxy = new THREE.Group();
  const headProxySphere = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), armorMat);
  headProxySphere.position.set(0, 0.66, 0);
  headProxySphere.castShadow = true;
  headProxySphere.receiveShadow = false;
  headProxySphere.layers.set(2);
  const rifleShadowBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.72), armorMat);
  rifleShadowBar.position.set(0.12, 0.38, -0.36);
  rifleShadowBar.castShadow = true;
  rifleShadowBar.receiveShadow = false;
  rifleShadowBar.layers.set(2);
  headShadowProxy.add(headProxySphere, rifleShadowBar);
  headShadowProxy.visible = false;
  torso.add(headShadowProxy);

  return {
    root,
    proceduralGroup,
    pelvis,
    torso,
    head,
    leftArm,
    leftForearm,
    rightArm,
    rightForearm,
    leftLeg,
    leftShin,
    rightLeg,
    rightShin,
    weaponMount,
    muzzleFlash,
    telegraphGlint,
    telegraphBeam,
    contactShadow,
    hitFlashMeshes,
    soldier: null,
    soldierWeaponMount: null,
    soldierMuzzleFlash: null,
    walkPhase: Math.random() * Math.PI * 2,
    recoilKick: 0,
    reloadAnim: 0,
    hurtFlinch: 0,
    flinchPitch: 0.24,
    flinchRoll: 0,
    flinchYaw: 0,
    deathProgress: 0,
    deathDir: Math.random() > 0.5 ? 1 : -1,
    deathPitch: Math.PI * 0.46,
    deathRoll: 0.18,
    deathClipTriggered: false,
    crouchBlend: 0,
    proneBlend: 0,
    aimBlend: 0,
    landSquash: 0,
    idleWeight: 1,
    walkWeight: 0,
    runWeight: 0,
    strafeBlend: 0,
    fwdBlend: 0,
    locomotionFsm: createInitialLocomotionFsmState(),
    animatorId: `rig_${++humanoidRigIdSeq}`,
    shieldMesh,
    headShadowProxy,
  };
}

export function createBallisticShieldMesh(mats: MaterialLibrary): THREE.Group {
  const sg = new THREE.Group();

  // Main contoured ballistic composite plate + chamfered upper brow guard
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.08, 0.048), mats.gunMetalDark);
  plate.castShadow = true;
  plate.receiveShadow = true;
  sg.add(plate);

  for (const [wx, rotY] of [
    [-0.31, 0.34],
    [0.31, -0.34],
  ] as const) {
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.11, 1.02, 0.042), mats.gunMetalDark);
    wing.position.set(wx, -0.01, 0.018);
    wing.rotation.y = rotY;
    wing.castShadow = true;
    sg.add(wing);
  }

  const border = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.12, 0.032), mats.steelStructural);
  border.position.z = 0.004;
  sg.add(border);

  // Bolted armored viewport bezel & recessed laminated ballistic glass
  const bezelFrame = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.21, 0.062), mats.polymerKnurled);
  bezelFrame.position.set(0, 0.3, 0);
  sg.add(bezelFrame);

  const viewport = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.145, 0.068), mats.opticGlass);
  viewport.position.set(0, 0.3, 0);
  sg.add(viewport);

  for (const bx of [-0.185, 0, 0.185]) {
    for (const by of [0.21, 0.39]) {
      const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.068, 6), mats.boltSteel);
      bolt.rotation.x = Math.PI / 2;
      bolt.position.set(bx, by, 0);
      sg.add(bolt);
    }
  }

  // Front amber hazard stripe + steel kick-plate bottom edge + rear operator grab bar & pad
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.055, 0.056), mats.beaconGlow);
  stripe.position.set(0, -0.06, 0);
  const kickPlate = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.075, 0.058), mats.steelStructural);
  kickPlate.position.set(0, -0.51, 0);
  const grabBar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.26, 8), mats.gunMetal);
  grabBar.position.set(0.14, 0.02, 0.08);
  const armPad = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.28, 0.035), mats.kevlarGear);
  armPad.position.set(-0.08, 0.02, 0.042);
  sg.add(stripe, kickPlate, grabBar, armPad);

  return sg;
}

export function attachSoldierToRig(
  rig: HumanoidRig,
  soldier: InstantiatedSoldier,
  weaponGroup: THREE.Object3D,
  muzzleLocalPos: THREE.Vector3,
  mats: MaterialLibrary,
): void {
  if (rig.soldier) {
    rig.soldier.mixer.stopAllAction();
    rig.root.remove(rig.soldier.modelRoot);
  }
  rig.soldier = soldier;
  rig.fpsRenderLayerCache = undefined;
  rig.proceduralGroup.visible = false;
  rig.root.add(soldier.modelRoot);

  // Attach weapon socket inside Spine2 aligned directly forward (-Z) & level (+Y)
  const socketAnchor = soldier.spine2Bone ?? soldier.modelRoot;
  const socketHolder = new THREE.Group();
  if (soldier.spine2Bone) {
    // Soldier.glb Character node is scaled 0.01; compensate so weapon stays 1.0x world meters
    socketHolder.scale.setScalar(100);
    socketHolder.position.set(-16.5, -6.5, 31.0);
    socketHolder.quaternion.set(-0.0293, -0.9618, 0.2148, 0.1673);
  } else {
    socketHolder.position.set(0.22, 1.24, -0.24);
  }

  const weaponPivot = new THREE.Group();
  weaponPivot.add(weaponGroup);
  const muzzle = createMuzzleFlashRig(mats, 0.22);
  muzzle.position.copy(muzzleLocalPos);
  weaponPivot.add(muzzle);

  socketHolder.add(weaponPivot);
  socketAnchor.add(socketHolder);
  rig.soldierWeaponMount = weaponPivot;
  rig.soldierMuzzleFlash = muzzle;

  rig.telegraphBeam.position.copy(muzzleLocalPos);
  weaponPivot.add(rig.telegraphBeam);

  if (soldier.headBone) {
    const g = rig.telegraphGlint;
    g.scale.setScalar(100);
    g.position.set(0, 10, 14);
    soldier.headBone.add(g);
  }

  if (soldier.spine2Bone) {
    const soldierShadowProxy = new THREE.Group();
    const sHeadBall = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), mats.polymer);
    sHeadBall.position.set(0, 0.24, 0.02);
    sHeadBall.castShadow = true;
    sHeadBall.receiveShadow = false;
    sHeadBall.layers.set(2);
    const sRifleBar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.72), mats.polymer);
    sRifleBar.position.set(0.14, 0.02, 0.34);
    sRifleBar.castShadow = true;
    sRifleBar.receiveShadow = false;
    sRifleBar.layers.set(2);
    soldierShadowProxy.add(sHeadBall, sRifleBar);
    soldierShadowProxy.scale.setScalar(100);
    soldierShadowProxy.visible = false;
    soldier.spine2Bone.add(soldierShadowProxy);
    rig.headShadowProxy = soldierShadowProxy;
  }

  if (rig.shieldMesh) {
    const shieldAttach = new THREE.Group();
    shieldAttach.position.set(-0.08, 1.08, -0.44);
    shieldAttach.add(rig.shieldMesh);
    rig.shieldMesh.position.set(0, 0, 0);
    soldier.modelRoot.add(shieldAttach);
  }
}

export function animateHumanoidRig(
  rig: HumanoidRig,
  input: HumanoidAnimInput,
  dt: number,
): void {
  const gripPreset = WEAPON_RIG_PRESETS[input.weaponId ?? 'ar'];
  animateHumanoidRigCore(rig, input, dt, gripPreset);
}

/**
 * Configures player rig visibility and shadow-only render layer (layer 2) when in True First-Person
 * view so lower torso/legs remain visible below the camera and full dusk shadows render without
 * head/arm/weapon double-rendering or near-plane prone clipping.
 */
export function setFpsBodyRenderMode(
  rig: HumanoidRig,
  fpsMode: boolean,
  proneBlend = 0,
  eyeHeightM = 1.66,
): void {
  const s = rig.soldier;
  const hideNearBodyToShadowOnly = fpsMode && (proneBlend > 0.04 || eyeHeightM < 0.94);
  const cache = rig.fpsRenderLayerCache;
  const layersDirty =
    !cache || cache.fpsMode !== fpsMode || cache.hideNear !== hideNearBodyToShadowOnly;
  if (layersDirty) {
    rig.fpsRenderLayerCache = { fpsMode, hideNear: hideNearBodyToShadowOnly };
  }

  if (!fpsMode) {
    rig.head.visible = true;
    rig.leftArm.visible = true;
    rig.rightArm.visible = true;
    rig.weaponMount.visible = true;
    if (rig.soldierWeaponMount) rig.soldierWeaponMount.visible = true;
    if (rig.headShadowProxy) rig.headShadowProxy.visible = false;
    if (s) {
      // Ensure TPS transition restores visible scales cleanly after FPS bone hiding
      s.neckBone?.scale.set(1, 1, 1);
      s.headBone?.scale.set(1, 1, 1);
      s.leftShoulderBone?.scale.set(1, 1, 1);
      s.rightShoulderBone?.scale.set(1, 1, 1);
      s.leftArmBone?.scale.set(1, 1, 1);
      s.rightArmBone?.scale.set(1, 1, 1);
      if (layersDirty) {
        s.modelRoot.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.layers.set(0);
          }
        });
      }
    } else if (layersDirty) {
      rig.proceduralGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh && !rig.headShadowProxy?.children.includes(obj)) {
          obj.layers.set(0);
        }
      });
    }
    return;
  }

  rig.weaponMount.visible = false;
  if (rig.soldierWeaponMount) rig.soldierWeaponMount.visible = false;
  if (rig.headShadowProxy) rig.headShadowProxy.visible = true;

  const bodyLayer = hideNearBodyToShadowOnly ? 2 : 0;

  if (s) {
    s.neckBone?.scale.setScalar(0.0001);
    s.headBone?.scale.setScalar(0.0001);
    s.leftShoulderBone?.scale.setScalar(0.0001);
    s.rightShoulderBone?.scale.setScalar(0.0001);
    s.leftArmBone?.scale.setScalar(0.0001);
    s.rightArmBone?.scale.setScalar(0.0001);
    if (layersDirty) {
      s.modelRoot.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          if (rig.headShadowProxy && rig.headShadowProxy.children.includes(obj)) {
            obj.layers.set(2);
          } else {
            obj.layers.set(bodyLayer);
          }
        }
      });
    }
  } else {
    rig.head.visible = false;
    rig.leftArm.visible = false;
    rig.rightArm.visible = false;
    if (layersDirty) {
      rig.proceduralGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          if (rig.headShadowProxy && rig.headShadowProxy.children.includes(obj)) {
            obj.layers.set(2);
          } else {
            obj.layers.set(bodyLayer);
          }
        }
      });
    }
  }
}

export function createShippingContainer(
  colorVariant: 'slate' | 'rust' | 'olive',
  mats: MaterialLibrary,
): THREE.Group {
  const g = new THREE.Group();
  const shellMat =
    colorVariant === 'rust'
      ? mats.steelContainerRust
      : colorVariant === 'olive'
        ? mats.steelContainerOlive
        : mats.steelContainerSlate;

  const hullGeo = new THREE.BoxGeometry(2.44, 2.5, 5.96);
  applyBoxUVs(hullGeo, 0.36);
  const hull = new THREE.Mesh(hullGeo, shellMat);
  hull.position.y = 1.3;
  hull.castShadow = true;
  hull.receiveShadow = true;
  g.add(hull);

  // Corner steel frame posts + ISO twist-lock corner castings
  const postGeo = new THREE.BoxGeometry(0.15, 2.6, 0.15);
  const castingGeo = new THREE.BoxGeometry(0.19, 0.18, 0.19);
  const corners = [
    [-1.18, -2.95],
    [1.18, -2.95],
    [-1.18, 2.95],
    [1.18, 2.95],
  ];
  for (const [cx, cz] of corners) {
    const post = new THREE.Mesh(postGeo, mats.steelStructural);
    post.position.set(cx, 1.3, cz);
    post.castShadow = true;
    post.receiveShadow = true;
    g.add(post);

    for (const cy of [0.09, 2.52]) {
      const casting = new THREE.Mesh(castingGeo, mats.gunMetalDark);
      casting.position.set(cx, cy, cz);
      g.add(casting);
    }
  }

  // Top & bottom longitudinal rails
  const railGeo = new THREE.BoxGeometry(2.5, 0.13, 6.06);
  const topRail = new THREE.Mesh(railGeo, mats.steelStructural);
  topRail.position.y = 2.54;
  g.add(topRail);

  const botRail = new THREE.Mesh(railGeo, mats.steelStructural);
  botRail.position.y = 0.06;
  g.add(botRail);

  // End cargo door locking rods & side hazard placard
  const barGeo = new THREE.CylinderGeometry(0.025, 0.025, 2.32, 6);
  for (const bx of [-0.55, -0.25, 0.25, 0.55]) {
    const bar = new THREE.Mesh(barGeo, mats.gunMetal);
    bar.position.set(bx, 1.3, 3.01);
    g.add(bar);
  }
  const placard = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.36, 0.68), mats.hazardConcrete);
  placard.position.set(1.23, 1.75, -1.8);
  g.add(placard);

  return g;
}

export function createArmoredVehicle(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();

  // Grounded AO contact shadow beneath MRAP footprint
  const aoShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 6.2), mats.contactShadow);
  aoShadow.rotation.x = -Math.PI / 2;
  aoShadow.position.y = 0.013;
  g.add(aoShadow);

  // 1. V-hull Armored Underbody Chassis
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(2.08, 0.55, 4.75), mats.gunMetalDark);
  chassis.position.y = 0.66;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  g.add(chassis);

  // 2. Sculpted Sloped MRAP Upper Hull (ExtrudeGeometry side profile with world-scale box UVs)
  const hullGeo = makeExtrudedProfile(
    [
      [-2.35, 0],     // front bumper line
      [-2.35, 0.44],  // grille top
      [-1.38, 0.58],  // sloped hood end
      [-1.08, 1.18],  // raked windshield top
      [1.05, 1.18],   // roof rear
      [1.22, 0.62],   // rear cab slope
      [2.25, 0.56],   // rear cargo deck
      [2.25, 0],      // rear tail
    ],
    2.02,
    0.04,
    2,
    1.6,
  );
  hullGeo.rotateY(-Math.PI / 2);
  applyBoxUVs(hullGeo, 1.6);
  const mrapBody = new THREE.Mesh(hullGeo, mats.vehicleArmor);
  mrapBody.position.set(0, 0.9, 0);
  mrapBody.castShadow = true;
  mrapBody.receiveShadow = true;
  g.add(mrapBody);

  // Armored hood intake louvers & side armored door armor plates
  const hoodLouver = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.06, 0.42), mats.gunMetalDark);
  hoodLouver.position.set(0, 1.44, -1.78);
  hoodLouver.rotation.x = 0.14;
  g.add(hoodLouver);

  for (const sx of [-1.06, 1.06]) {
    const doorPlate = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.68, 1.65), mats.vehicleArmor);
    doorPlate.position.set(sx, 1.24, -0.02);
    g.add(doorPlate);
  }

  // Roof tactical whip antenna
  const whip = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.014, 1.55, 6), mats.gunMetalDark);
  whip.position.set(-0.78, 2.82, 0.85);
  g.add(whip);

  // 3. Recessed Armored Windshield + Side Bulletproof Glass Ports
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.44, 0.06), mats.opticGlass);
  windshield.position.set(0, 1.79, -1.24);
  windshield.rotation.x = 0.44;
  g.add(windshield);

  for (const sx of [-1.04, 1.04]) {
    for (const wz of [-0.45, 0.45]) {
      const sidePort = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.62), mats.opticGlass);
      sidePort.position.set(sx, 1.78, wz);
      g.add(sidePort);
    }
    // Side running board step
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.08, 2.15), mats.steelGrate);
    step.position.set(sx * 1.06, 0.52, -0.05);
    g.add(step);
  }

  // 4. Front Radiator Grille Slats & Heavy Winch Bullbar
  const grilleFrame = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.36, 0.08), mats.gunMetalDark);
  grilleFrame.position.set(0, 1.14, -2.38);
  g.add(grilleFrame);
  for (let s = -2; s <= 2; s++) {
    const slat = new THREE.Mesh(new THREE.BoxGeometry(1.28, 0.03, 0.1), mats.steelStructural);
    slat.position.set(0, 1.14 + s * 0.062, -2.39);
    g.add(slat);
  }

  const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.32, 0.32), mats.gunMetalDark);
  bumper.position.set(0, 0.72, -2.48);
  g.add(bumper);

  // 5. Roof Gunner Cupola Ring + LED Lightbar
  const cupola = new THREE.Mesh(new THREE.CylinderGeometry(0.48, 0.52, 0.16, 16, 1, true), mats.steelStructural);
  cupola.position.set(0, 2.16, 0.1);
  g.add(cupola);

  const lightBar = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.09, 0.12), mats.headlightGlow);
  lightBar.position.set(0, 2.16, -0.98);
  g.add(lightBar);

  // 6. Dual Headlights
  for (const hx of [-0.78, 0.78]) {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.06), mats.headlightGlow);
    hl.position.set(hx, 1.14, -2.38);
    g.add(hl);
  }

  // 7. 4 Treaded Off-Road Wheels + Beadlock Hubs + Fender Flares
  const wheelGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.36, 20);
  wheelGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.38, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const fenderGeo = new THREE.BoxGeometry(0.26, 0.12, 1.15);

  const wheelPos: [number, number][] = [
    [-1.12, -1.55],
    [1.12, -1.55],
    [-1.12, 1.52],
    [1.12, 1.52],
  ];
  for (const [wx, wz] of wheelPos) {
    const tire = new THREE.Mesh(wheelGeo, mats.tireRubber);
    tire.position.set(wx, 0.52, wz);
    tire.castShadow = true;
    g.add(tire);

    const hub = new THREE.Mesh(hubGeo, mats.steelStructural);
    hub.position.set(wx, 0.52, wz);
    g.add(hub);

    const fender = new THREE.Mesh(fenderGeo, mats.gunMetalDark);
    fender.position.set(wx * 1.01, 1.08, wz);
    g.add(fender);
  }

  // Rear-mounted spare tire
  const spare = new THREE.Mesh(wheelGeo, mats.tireRubber);
  spare.rotation.y = Math.PI / 2;
  spare.position.set(0, 1.18, 2.38);
  g.add(spare);

  return g;
}

export function createWatchtower(
  mats: MaterialLibrary,
  openings?: { north?: boolean; east?: boolean; west?: boolean },
): THREE.Group {
  const g = new THREE.Group();

  // 4 steel support columns + grounded AO pads
  const colGeo = new THREE.BoxGeometry(0.24, 5.2, 0.24);
  const padGeo = new THREE.PlaneGeometry(0.95, 0.95);
  for (const [cx, cz] of [
    [-2.0, -2.0],
    [2.0, -2.0],
    [-2.0, 2.0],
    [2.0, 2.0],
  ]) {
    const col = new THREE.Mesh(colGeo, mats.steelStructural);
    col.position.set(cx, 2.6, cz);
    col.castShadow = true;
    col.receiveShadow = true;
    g.add(col);

    const ao = new THREE.Mesh(padGeo, mats.contactShadow);
    ao.rotation.x = -Math.PI / 2;
    ao.position.set(cx, 0.014, cz);
    g.add(ao);
  }

  // Steel diagonal X-bracing struts on East & West bays
  const braceGeo = new THREE.CylinderGeometry(0.045, 0.045, 5.2, 6);
  for (const bx of [-2.0, 2.0]) {
    const b1 = new THREE.Mesh(braceGeo, mats.gunMetalDark);
    b1.position.set(bx, 1.9, 0);
    b1.rotation.x = 0.72;
    g.add(b1);
    const b2 = new THREE.Mesh(braceGeo, mats.gunMetalDark);
    b2.position.set(bx, 1.9, 0);
    b2.rotation.x = -0.72;
    g.add(b2);
  }

  // Elevated Diamond-Plate Steel Deck at y = 3.8
  const deck = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.24, 4.6), mats.steelGrate);
  deck.position.set(0, 3.8, 0);
  deck.castShadow = true;
  deck.receiveShadow = true;
  g.add(deck);

  // Textured armored concrete parapet walls with optional central walkway openings for gantry bridges
  if (openings?.north) {
    for (const sx of [-1.68, 1.68]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(1.24, 1.05, 0.22), mats.concreteTrim);
      seg.position.set(sx, 4.44, -2.19);
      seg.castShadow = true;
      g.add(seg);
    }
  } else {
    const northParapet = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.05, 0.22), mats.concreteTrim);
    northParapet.position.set(0, 4.44, -2.19);
    northParapet.castShadow = true;
    g.add(northParapet);
  }

  if (openings?.west) {
    for (const sz of [-1.65, 1.65]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, 1.1), mats.concreteTrim);
      seg.position.set(-2.19, 4.44, sz);
      seg.castShadow = true;
      g.add(seg);
    }
  } else {
    const westParapet = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, 4.4), mats.concreteTrim);
    westParapet.position.set(-2.19, 4.44, 0);
    westParapet.castShadow = true;
    g.add(westParapet);
  }

  if (openings?.east) {
    for (const sz of [-1.65, 1.65]) {
      const seg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, 1.1), mats.concreteTrim);
      seg.position.set(2.19, 4.44, sz);
      seg.castShadow = true;
      g.add(seg);
    }
  } else {
    const eastParapet = new THREE.Mesh(new THREE.BoxGeometry(0.22, 1.05, 4.4), mats.concreteTrim);
    eastParapet.position.set(2.19, 4.44, 0);
    eastParapet.castShadow = true;
    g.add(eastParapet);
  }

  // Roof Canopy + Comms Mast + Amber Beacon
  const roof = new THREE.Mesh(new THREE.BoxGeometry(5.1, 0.22, 5.1), mats.steelStructural);
  roof.position.set(0, 6.2, 0);
  roof.castShadow = true;
  g.add(roof);

  for (const [cx, cz] of [
    [-2.0, -2.0],
    [2.0, -2.0],
    [-2.0, 2.0],
    [2.0, 2.0],
  ]) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.4, 0.18), mats.steelStructural);
    post.position.set(cx, 5.0, cz);
    g.add(post);
  }

  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.05, 2.2, 8), mats.gunMetal);
  mast.position.set(1.2, 7.3, -1.2);
  g.add(mast);

  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.3, 12), mats.beaconGlow);
  beacon.position.set(0, 6.46, 0);
  g.add(beacon);

  return g;
}

export function createFloodlightTower(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();

  // Concrete anchor plinth + grounded AO shadow
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 2.1), mats.contactShadow);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.013;
  g.add(ao);

  const base = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.6, 1.1), mats.hazardConcrete);
  base.position.y = 0.3;
  base.castShadow = true;
  base.receiveShadow = true;
  g.add(base);

  // Steel lattice mast (height 9.2m)
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.18, 9.0, 8), mats.steelStructural);
  mast.position.y = 4.9;
  mast.castShadow = true;
  g.add(mast);

  // Crossarm head
  const crossarm = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.14, 0.16), mats.gunMetalDark);
  crossarm.position.set(0, 9.35, 0);
  g.add(crossarm);

  // Twin High-Output LED Floodlight Pods + Single Soft Volumetric Shaft Cone
  for (const lx of [-0.58, 0.58]) {
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.28, 0.26), mats.gunMetalDark);
    housing.position.set(lx, 9.32, 0.18);
    housing.rotation.x = 0.42;
    g.add(housing);

    const lampFace = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.22), mats.headlightGlow);
    lampFace.position.set(lx, 9.24, 0.29);
    lampFace.rotation.x = 0.42 + Math.PI * 0.5;
    g.add(lampFace);
  }
  const coneGeo = new THREE.ConeGeometry(4.6, 9.2, 18, 1, true);
  const beam = new THREE.Mesh(coneGeo, mats.lightBeamMat);
  beam.position.set(0, 4.9, 1.9);
  beam.rotation.x = -0.36;
  g.add(beam);

  return g;
}

export function createSandbagWall(length: number, mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();

  // Creased, sagged rectangular burlap pillow geometry instead of smooth spheres
  const bagGeo = new THREE.BoxGeometry(0.68, 0.25, 0.38, 6, 3, 4);
  const pos = bagGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let vx = pos.getX(i);
    let vy = pos.getY(i);
    let vz = pos.getZ(i);
    const nx = vx / 0.34;
    const ny = vy / 0.125;
    const nz = vz / 0.19;
    // Softly bulge middle, pinch seams & corners, flatten bottom contact
    const cornerPinch = Math.max(0.55, 1 - 0.22 * (nx * nx + nz * nz));
    const seamDip = 1 - 0.08 * Math.cos(nx * Math.PI * 2);
    vx *= 1 - 0.12 * ny * ny;
    vz *= (1 - 0.18 * ny * ny) * cornerPinch;
    vy *= cornerPinch * seamDip;
    if (vy < -0.08) vy = -0.11;
    pos.setXYZ(i, vx, vy, vz);
  }
  bagGeo.computeVertexNormals();
  applyBoxUVs(bagGeo, 0.45);

  const ao = new THREE.Mesh(new THREE.PlaneGeometry(length + 0.6, 1.15), mats.contactShadow);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.013;
  g.add(ao);

  const courses = 3;
  const cols = Math.max(2, Math.round(length / 0.66));
  for (let row = 0; row < courses; row++) {
    const rowCols = row === 2 ? Math.max(1, cols - 1) : cols;
    const xStart = -((rowCols - 1) * 0.65) * 0.5;
    for (let c = 0; c < rowCols; c++) {
      const bag = new THREE.Mesh(bagGeo, mats.sandbag);
      bag.position.set(xStart + c * 0.65, 0.12 + row * 0.22, ((c + row) % 2) * 0.04 - 0.02);
      bag.rotation.y = ((c * 17 + row * 31) % 7 - 3) * 0.035;
      bag.castShadow = true;
      bag.receiveShadow = true;
      g.add(bag);
    }
  }
  return g;
}

export function createFuelDrum(mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 1.45), mats.contactShadow);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.014;
  g.add(ao);

  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 16), mats.hazardDrum);
  body.position.y = 0.575;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const ringGeo = new THREE.TorusGeometry(0.425, 0.024, 6, 18);
  ringGeo.rotateX(Math.PI / 2);
  const r1 = new THREE.Mesh(ringGeo, mats.gunMetalDark);
  r1.position.y = 0.36;
  const r2 = new THREE.Mesh(ringGeo, mats.gunMetalDark);
  r2.position.y = 0.8;
  g.add(r1, r2);

  const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 8), mats.brass);
  cap.position.set(0.18, 1.17, 0);
  g.add(cap);
  return g;
}

export function createWoodCrate(w: number, h: number, d: number, mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  const ao = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.55, d * 1.55), mats.contactShadow);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.014;
  g.add(ao);

  const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats.woodCrate);
  box.position.y = h / 2;
  box.castShadow = true;
  box.receiveShadow = true;
  g.add(box);

  const trim = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04),
    mats.steelStructural,
  );
  trim.position.y = h - 0.04;
  g.add(trim);
  const botTrim = new THREE.Mesh(
    new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04),
    mats.steelStructural,
  );
  botTrim.position.y = 0.04;
  g.add(botTrim);
  return g;
}

export function createPineTree(mats: MaterialLibrary, heightScale = 1.0): THREE.Group {
  const g = new THREE.Group();

  const ao = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 5.6), mats.contactShadow);
  ao.rotation.x = -Math.PI / 2;
  ao.position.y = 0.03;
  g.add(ao);

  // Lower & upper tapered Scots Pine trunk with slight organic bend
  const lowerTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.34, 6.2, 9), mats.treeBark);
  lowerTrunk.position.y = 3.1;
  lowerTrunk.rotation.z = 0.02;
  lowerTrunk.castShadow = true;
  lowerTrunk.receiveShadow = true;
  g.add(lowerTrunk);

  const upperTrunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.18, 4.8, 8), mats.treeBark);
  upperTrunk.position.set(-0.08, 8.2, 0.04);
  upperTrunk.rotation.z = -0.025;
  upperTrunk.castShadow = true;
  g.add(upperTrunk);

  // Multi-tiered botanical bough clusters (crossed & drooping needle cards, zero primitive cones)
  const cardGeo = new THREE.PlaneGeometry(3.8, 2.5);
  const tiers = [
    { y: 3.3, count: 5, radius: 1.75, scale: 1.24, pitch: 0.44 },
    { y: 4.7, count: 5, radius: 1.55, scale: 1.14, pitch: 0.38 },
    { y: 6.2, count: 5, radius: 1.38, scale: 1.02, pitch: 0.34 },
    { y: 7.7, count: 4, radius: 1.1, scale: 0.88, pitch: 0.28 },
    { y: 9.2, count: 4, radius: 0.8, scale: 0.68, pitch: 0.22 },
  ];

  for (let ti = 0; ti < tiers.length; ti++) {
    const tier = tiers[ti];
    for (let bi = 0; bi < tier.count; bi++) {
      const angle = (bi / tier.count) * Math.PI * 2 + ti * 0.68;
      const bough = new THREE.Group();
      bough.position.set(
        Math.sin(angle) * tier.radius * 0.6,
        tier.y + (bi % 2) * 0.22,
        Math.cos(angle) * tier.radius * 0.6,
      );
      bough.rotation.y = angle;
      bough.scale.setScalar(tier.scale);

      const cardA = new THREE.Mesh(cardGeo, mats.pineFoliage);
      cardA.rotation.x = -Math.PI * 0.24 - tier.pitch;
      cardA.castShadow = true;
      bough.add(cardA);

      const cardB = new THREE.Mesh(cardGeo, mats.pineFoliage);
      cardB.rotation.x = -Math.PI * 0.34 - tier.pitch;
      cardB.rotation.y = 0.52;
      cardB.position.y = 0.14;
      bough.add(cardB);

      g.add(bough);
    }
  }

  // Crown foliage cap
  const crown = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.0), mats.pineFoliage);
  crown.position.set(0, 10.3, 0);
  crown.rotation.x = -Math.PI * 0.35;
  const crownCross = crown.clone();
  crownCross.rotation.y = Math.PI * 0.5;
  g.add(crown, crownCross);

  mergeStaticGroupByMaterial(g, true);
  g.scale.setScalar(heightScale);
  return g;
}

export function createGrenadeMesh(kind: GrenadeType, mats: MaterialLibrary): THREE.Group {
  const g = new THREE.Group();
  if (kind === 'frag') {
    const body = new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 10), mats.camoPlayer);
    body.scale.set(0.95, 1.12, 0.95);
    body.castShadow = true;
    g.add(body);

    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.032, 8), mats.gunMetalDark);
    neck.position.y = 0.068;
    g.add(neck);

    const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.078, 0.018), mats.steelStructural);
    spoon.position.set(0.034, 0.032, 0);
    spoon.rotation.z = -0.25;
    g.add(spoon);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.016, 0.003, 6, 12), mats.brass);
    ring.position.set(-0.02, 0.072, 0);
    g.add(ring);
  } else if (kind === 'flash') {
    const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.135, 12), mats.steelStructural);
    canister.castShadow = true;
    g.add(canister);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.032, 12), mats.opticGlass);
    band.position.y = 0.015;
    g.add(band);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.022, 10), mats.gunMetalDark);
    cap.position.y = 0.078;
    g.add(cap);

    const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.08, 0.016), mats.brass);
    spoon.position.set(0.04, 0.03, 0);
    g.add(spoon);
  } else {
    const canister = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.145, 12), mats.steelContainerOlive);
    canister.castShadow = true;
    g.add(canister);

    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.0435, 0.0435, 0.028, 12), mats.beaconGlow);
    band.position.y = 0.022;
    g.add(band);

    const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.034, 0.024, 10), mats.gunMetalDark);
    cap.position.y = 0.082;
    g.add(cap);

    const spoon = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.085, 0.016), mats.steelStructural);
    spoon.position.set(0.046, 0.035, 0);
    g.add(spoon);
  }
  return g;
}

export interface ExtractionChopperRig {
  group: THREE.Group;
  mainRotor: THREE.Group;
  tailRotor: THREE.Group;
  searchlight: THREE.SpotLight;
  searchTarget: THREE.Object3D;
}

export function createExtractionChopper(mats: MaterialLibrary): ExtractionChopperRig {
  const group = new THREE.Group();

  // Sculpted UH-60 Tactical Fuselage Pod
  const hullGeo = makeExtrudedProfile(
    [
      [-3.8, -0.55],
      [2.8, -0.55],
      [3.9, 0.05],
      [3.1, 1.05],
      [-2.2, 1.15],
      [-4.2, 0.45],
    ],
    2.25,
    0.16,
    2,
    1.2,
  );
  hullGeo.rotateY(Math.PI / 2);
  const hull = new THREE.Mesh(hullGeo, mats.vehicleArmor);
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  // Armored Cockpit Canopy Glass
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.78, 1.45), mats.opticGlass);
  canopy.position.set(0, 0.42, 3.05);
  canopy.rotation.x = 0.36;
  group.add(canopy);

  // Twin Turbine Nacelles & Intakes
  for (const side of [-1, 1]) {
    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.36, 2.35, 10), mats.gunMetalDark);
    engine.rotation.x = Math.PI / 2;
    engine.position.set(side * 0.92, 1.28, 0.15);
    engine.castShadow = true;
    group.add(engine);

    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.15, 1.65), mats.polymerKnurled);
    doorFrame.position.set(side * 1.18, 0.12, 0.55);
    group.add(doorFrame);

    // Landing Gear Struts + Wheels
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.72, 0.18), mats.steelStructural);
    strut.position.set(side * 1.15, -0.82, 1.15);
    strut.rotation.z = side * 0.25;
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.2, 12), mats.tireRubber);
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(side * 1.28, -1.16, 1.15);
    group.add(strut, wheel);
  }

  // Tail Boom + Swept Vertical Stabilizer + Tail Wheel
  const tailBoom = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.52, 6.2, 10), mats.vehicleArmor);
  tailBoom.rotation.x = Math.PI / 2;
  tailBoom.position.set(0, 0.35, -6.2);
  tailBoom.castShadow = true;
  group.add(tailBoom);

  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.85, 1.15), mats.vehicleArmor);
  fin.position.set(0, 1.25, -9.1);
  fin.rotation.x = -0.35;
  group.add(fin);

  const stabilator = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.12, 0.65), mats.gunMetalDark);
  stabilator.position.set(0, 0.48, -9.1);
  group.add(stabilator);

  // Main 4-Blade Rotor Assembly
  const mainRotor = new THREE.Group();
  mainRotor.position.set(0, 1.72, 0.25);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.62, 10), mats.gunMetalDark);
  mast.position.y = -0.18;
  mainRotor.add(mast);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.04, 6.2), mats.polymerKnurled);
    blade.rotation.y = (i * Math.PI) / 2;
    blade.position.set(Math.sin(blade.rotation.y) * 3.15, 0.08, Math.cos(blade.rotation.y) * 3.15);
    mainRotor.add(blade);
  }
  group.add(mainRotor);

  // Anti-Torque Tail Rotor
  const tailRotor = new THREE.Group();
  tailRotor.position.set(0.28, 1.95, -9.35);
  for (let i = 0; i < 4; i++) {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.05, 0.16), mats.polymerKnurled);
    blade.rotation.x = (i * Math.PI) / 2;
    blade.position.set(0, Math.cos(blade.rotation.x) * 0.52, Math.sin(blade.rotation.x) * 0.52);
    tailRotor.add(blade);
  }
  group.add(tailRotor);

  // Nose Searchlight Fixture & Controlled SpotLight
  const lampHousing = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), mats.headlightGlow);
  lampHousing.position.set(0, -0.52, 3.3);
  group.add(lampHousing);

  const searchTarget = new THREE.Object3D();
  searchTarget.position.set(0, -14, 1.5);
  group.add(searchTarget);

  const searchlight = new THREE.SpotLight(0xfff1cc, 0, 48, 0.42, 0.65, 1.3);
  searchlight.position.set(0, -0.58, 3.35);
  searchlight.target = searchTarget;
  group.add(searchlight);

  return { group, mainRotor, tailRotor, searchlight, searchTarget };
}
