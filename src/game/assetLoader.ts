import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { AssetLoadProgress, EnemyArchetype, WeaponId } from './types';
import {
  CharacterAnimator,
  type CharacterSkeletonRig,
} from './characterAnimator';
import { resolveOptionalPublicAsset } from './duskAtmosphere';
import { WEAPON_CANONICAL_LENGTH_M } from './viewmodelMath';
import { mergeStaticGroupByMaterial } from './perfPipeline';

export interface WeaponGlbInstance {
  group: THREE.Group;
  muzzleLocalPos: THREE.Vector3;
  magMesh: THREE.Object3D | null;
  slideOrBoltMesh: THREE.Object3D | null;
  pumpMesh: THREE.Object3D | null;
  chargingHandleMesh: THREE.Object3D | null;
}

const WEAPON_GLB_IDS: readonly WeaponId[] = ['ar', 'smg', 'shotgun', 'sniper', 'pistol'];

export type PropModelId =
  | 'bolt_action_rifle_7_62'
  | 'service_pistol'
  | 'concrete_road_barrier_02'
  | 'covered_car'
  | 'Barrel_01'
  | 'old_military_crate'
  | 'wooden_military_crate'
  | 'ammo_box'
  | 'medical_box'
  | 'metal_jerrycan_green'
  | 'portable_generator'
  | 'vintage_radio_transceiver'
  | 'rock_07'
  | 'shrub_03'
  | 'fern_02';

export interface SoldierAssetData {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export type InstantiatedSoldier = CharacterSkeletonRig;

const DEFERRED_TIER_A_PROPS: readonly PropModelId[] = [
  'Barrel_01',
  'ammo_box',
  'medical_box',
  'old_military_crate',
  'wooden_military_crate',
  'concrete_road_barrier_02',
  'service_pistol',
  'bolt_action_rifle_7_62',
];

const DEFERRED_TIER_B_PROPS: readonly PropModelId[] = [
  'covered_car',
  'portable_generator',
  'metal_jerrycan_green',
  'vintage_radio_transceiver',
  'rock_07',
  'shrub_03',
  'fern_02',
];

const PROP_PATHS: Record<PropModelId, string> = {
  bolt_action_rifle_7_62: '/models/bolt_action_rifle_7_62/bolt_action_rifle_7_62_1k.gltf',
  service_pistol: '/models/service_pistol/service_pistol_1k.gltf',
  concrete_road_barrier_02: '/models/concrete_road_barrier_02/concrete_road_barrier_02_1k.gltf',
  covered_car: '/models/covered_car/covered_car_1k.gltf',
  Barrel_01: '/models/Barrel_01/Barrel_01_1k.gltf',
  old_military_crate: '/models/old_military_crate/old_military_crate_1k.gltf',
  wooden_military_crate: '/models/wooden_military_crate/wooden_military_crate_1k.gltf',
  ammo_box: '/models/ammo_box/ammo_box_1k.gltf',
  medical_box: '/models/medical_box/medical_box_1k.gltf',
  metal_jerrycan_green: '/models/metal_jerrycan_green/metal_jerrycan_green_1k.gltf',
  portable_generator: '/models/portable_generator/portable_generator_1k.gltf',
  vintage_radio_transceiver: '/models/vintage_radio_transceiver/vintage_radio_transceiver_1k.gltf',
  rock_07: '/models/rock_07/rock_07_1k.gltf',
  shrub_03: '/models/shrub_03/shrub_03_1k.gltf',
  fern_02: '/models/fern_02/fern_02_1k.gltf',
};

function normalizePropScene(id: PropModelId, root: THREE.Group): THREE.Group {
  let seatedPistolMag: THREE.Object3D | null = null;
  if (id === 'service_pistol') {
    // Remove duplicate 'b' variant, empty showcase mag, and loose bullet before Box3 centering
    const toRemove: THREE.Object3D[] = [];
    root.traverse((obj) => {
      if (obj === root) return;
      const n = obj.name.toLowerCase();
      if (
        n.includes('_b') ||
        n.includes('magazine_empty') ||
        n.endsWith('bullet')
      ) {
        toRemove.push(obj);
      } else if (n.includes('magazine_loaded')) {
        seatedPistolMag = obj;
      }
    });
    for (const obj of toRemove) {
      obj.parent?.remove(obj);
    }
  } else if (id === 'bolt_action_rifle_7_62') {
    // Remove duplicate open bolt_a pose and loose 54mm showcase round before Box3 centering
    const toRemove: THREE.Object3D[] = [];
    root.traverse((obj) => {
      if (obj === root) return;
      const n = obj.name.toLowerCase();
      if (n.endsWith('bolt_a') || n.includes('bullet_54mm')) {
        toRemove.push(obj);
      }
    });
    for (const obj of toRemove) {
      obj.parent?.remove(obj);
    }
  }

  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) {
        const std = mat as (THREE.MeshStandardMaterial & Partial<THREE.MeshPhysicalMaterial>) | undefined;
        if (!std) continue;
        if (typeof std.transmission === 'number' && std.transmission > 0) {
          std.transmission = 0;
          std.transparent = true;
          std.opacity = 0.34;
          std.roughness = Math.max(0.32, std.roughness ?? 0.32);
          std.depthWrite = false;
        } else if (typeof std.roughness === 'number') {
          std.roughness = Math.max(std.roughness, std.transparent ? 0.32 : 0.52);
        }
        if (typeof std.clearcoat === 'number') {
          std.clearcoat = 0;
        }
        if (typeof std.anisotropy === 'number') {
          std.anisotropy = 0;
        }
        if (typeof std.specularIntensity === 'number') {
          std.specularIntensity = Math.min(std.specularIntensity, 0.32);
        }
        if (typeof std.envMapIntensity === 'number') {
          std.envMapIntensity = Math.min(std.envMapIntensity, 0.45);
        }
      }
      if (id === 'fern_02' || id === 'shrub_03') {
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat) {
          mat.alphaTest = 0.35;
          mat.side = THREE.DoubleSide;
        }
      }
    }
  });

  if (id === 'bolt_action_rifle_7_62' || id === 'service_pistol') {
    // Temporarily hide loose showcase magazine so Box3 centers tightly on pistol frame/slide
    if (seatedPistolMag) {
      (seatedPistolMag as THREE.Object3D).visible = false;
    }
    // Align +X barrel axis to -Z camera/weapon forward
    const wrapper = new THREE.Group();
    root.rotation.y = Math.PI * 0.5;
    root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(root);
    const center = box.getCenter(new THREE.Vector3());
    root.position.sub(center);
    if (seatedPistolMag) {
      const mag = seatedPistolMag as THREE.Object3D;
      mag.visible = true;
      // Tuck loaded magazine inside pistol grip (GLTF local space: -X rear, -Y down)
      mag.position.set(0.004, -0.008, 0);
      mag.rotation.set(0, 0, 0.14);
    }
    if (id === 'service_pistol') {
      wrapper.scale.setScalar(1.05);
    } else {
      wrapper.scale.setScalar(0.92);
    }
    wrapper.add(root);
    return wrapper;
  }

  // Ground all environment props cleanly onto y = 0 and center XZ
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const center = box.getCenter(new THREE.Vector3());
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y -= box.min.y;
  const wrapper = new THREE.Group();
  wrapper.add(root);
  mergeStaticGroupByMaterial(wrapper, true);
  return wrapper;
}

interface WeaponGlbTemplate {
  group: THREE.Group;
  muzzleLocalPos: THREE.Vector3;
  magName: string | null;
  slideOrBoltName: string | null;
  pumpName: string | null;
  chargingHandleName: string | null;
}

function tagWeaponPartNames(root: THREE.Object3D): {
  magName: string | null;
  slideOrBoltName: string | null;
  pumpName: string | null;
  chargingHandleName: string | null;
  muzzleObj: THREE.Object3D | null;
} {
  let magName: string | null = null;
  let slideOrBoltName: string | null = null;
  let pumpName: string | null = null;
  let chargingHandleName: string | null = null;
  let muzzleObj: THREE.Object3D | null = null;
  let seq = 0;

  root.traverse((obj) => {
    if (obj === root) return;
    const raw = obj.name.toLowerCase();
    if (!raw) return;
    const ensureName = (): string => {
      if (!obj.name) obj.name = `wpn_part_${++seq}`;
      return obj.name;
    };
    if (!muzzleObj && (raw.includes('muzzle') || raw.includes('flash_point') || raw.includes('barrel_tip'))) {
      muzzleObj = obj;
    } else if (!magName && (raw.includes('mag') || raw.includes('clip'))) {
      magName = ensureName();
    } else if (!pumpName && (raw.includes('pump') || raw.includes('forend'))) {
      pumpName = ensureName();
    } else if (!chargingHandleName && (raw.includes('charging') || raw.includes('cocking'))) {
      chargingHandleName = ensureName();
    } else if (!slideOrBoltName && (raw.includes('slide') || raw.includes('bolt'))) {
      slideOrBoltName = ensureName();
    }
  });

  return { magName, slideOrBoltName, pumpName, chargingHandleName, muzzleObj };
}

function normalizeWeaponGlbScene(weaponId: WeaponId, root: THREE.Group): WeaponGlbTemplate {
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });

  // Auto-align dominant horizontal axis along -Z (camera forward)
  root.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(root);
  const rawSize = rawBox.getSize(new THREE.Vector3());
  if (rawSize.x > rawSize.z * 1.15) {
    root.rotation.y = Math.PI * 0.5;
    root.updateMatrixWorld(true);
  }

  // Uniform-scale longest horizontal axis to canonical real-world meter length
  const rotBox = new THREE.Box3().setFromObject(root);
  const rotSize = rotBox.getSize(new THREE.Vector3());
  const currentLen = Math.max(0.01, Math.max(rotSize.x, rotSize.z));
  const targetLen = WEAPON_CANONICAL_LENGTH_M[weaponId];
  const normScale = targetLen / currentLen;

  const wrapper = new THREE.Group();
  root.scale.multiplyScalar(normScale);
  root.updateMatrixWorld(true);
  const scaledBox = new THREE.Box3().setFromObject(root);
  const center = scaledBox.getCenter(new THREE.Vector3());
  // Anchor receiver slightly rear of geometric center so grip/sight aligns naturally
  root.position.set(-center.x, -center.y + 0.02, -center.z - targetLen * 0.12);
  wrapper.add(root);
  wrapper.updateMatrixWorld(true);

  const parts = tagWeaponPartNames(wrapper);
  const finalBox = new THREE.Box3().setFromObject(wrapper);
  const muzzleLocalPos = new THREE.Vector3(0, 0.04, finalBox.min.z - 0.02);
  if (parts.muzzleObj) {
    parts.muzzleObj.getWorldPosition(muzzleLocalPos);
    wrapper.worldToLocal(muzzleLocalPos);
  }

  return {
    group: wrapper,
    muzzleLocalPos,
    magName: parts.magName,
    slideOrBoltName: parts.slideOrBoltName,
    pumpName: parts.pumpName,
    chargingHandleName: parts.chargingHandleName,
  };
}

export class PbrAssetLibrary {
  private loadingManager: THREE.LoadingManager;
  private loader: GLTFLoader;
  private ktx2Loader: KTX2Loader | null = null;
  private props = new Map<PropModelId, THREE.Group>();
  private weapons = new Map<WeaponId, WeaponGlbTemplate>();
  private soldier: SoldierAssetData | null = null;
  public readonly characterAnimator = new CharacterAnimator();
  private disposed = false;
  private onProgressCb: ((progress: AssetLoadProgress) => void) | null = null;

  constructor() {
    this.loadingManager = new THREE.LoadingManager();
    this.loader = new GLTFLoader(this.loadingManager);
    this.characterAnimator.setLoadingManager(this.loadingManager);
    this.configureDecoders();
  }

  public configureDecoders(renderer?: THREE.WebGLRenderer): void {
    if (!this.ktx2Loader) {
      this.ktx2Loader = new KTX2Loader(this.loadingManager).setTranscoderPath('/basis/');
    }
    if (renderer) {
      try {
        this.ktx2Loader.detectSupport(renderer);
      } catch {
        // Ignore headless probe failures; software transcoder handles Basis textures
      }
    }
    this.loader.setKTX2Loader(this.ktx2Loader);
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    this.characterAnimator.setDecoders(this.ktx2Loader, MeshoptDecoder);
  }

  private describeAssetStage(url: string): string {
    const clean = url.split('/').pop() ?? url;
    if (clean.includes('Soldier') || url.includes('/characters/')) {
      return 'Rigging Tactical Operator & Squad Meshes';
    }
    if (url.includes('/weapons/') || clean.includes('rifle') || clean.includes('pistol')) {
      return 'Calibrating Ballistic Weapon Geometry';
    }
    return `Staging Compound Prop: ${clean.replace(/(_1k)?\.(gltf|glb)$/i, '').replace(/_/g, ' ')}`;
  }

  /**
   * Critical Boot Tier (< 15 MiB): Soldier.glb + optional character/weapon GLBs.
   * Marks the tactical arena ready immediately so deferred 38 MiB environment GLTF props stream after deploy.
   */
  public async preloadCritical(onProgress?: (progress: AssetLoadProgress) => void): Promise<void> {
    this.onProgressCb = onProgress ?? null;
    const minExpected = 2;
    let highestLoaded = 0;

    const emit = (loaded: number, total: number, stageLabel: string, ready: boolean) => {
      if (this.disposed || !this.onProgressCb) return;
      const safeTotal = Math.max(1, total, minExpected);
      highestLoaded = Math.max(highestLoaded, Math.min(safeTotal, loaded));
      const ratio = ready ? 1 : Math.min(0.96, highestLoaded / safeTotal);
      this.onProgressCb({
        loaded: ready ? safeTotal : highestLoaded,
        total: safeTotal,
        progress: ratio,
        stageLabel,
        ready,
      });
    };

    this.loadingManager.onStart = (url, itemsLoaded, itemsTotal) => {
      emit(itemsLoaded, itemsTotal, this.describeAssetStage(url), false);
    };
    this.loadingManager.onProgress = (url, itemsLoaded, itemsTotal) => {
      emit(itemsLoaded, itemsTotal, this.describeAssetStage(url), false);
    };
    this.loadingManager.onError = (url) => {
      emit(highestLoaded, minExpected, `Fallback Active (${url.split('/').pop() ?? 'asset'})`, false);
    };

    emit(0, minExpected, 'Initializing Dusk Scene & Compressed Shaders', false);

    let completedUnits = 0;
    const markUnitDone = (stageLabel: string) => {
      completedUnits++;
      emit(completedUnits, minExpected, stageLabel, false);
    };

    const soldierPromise = new Promise<void>((resolve) => {
      this.loader.load(
        '/models/Soldier.glb',
        (gltf: GLTF) => {
          if (this.disposed) return;
          gltf.scene.traverse((obj) => {
            const m = obj as THREE.Mesh;
            if (m.isMesh) {
              m.castShadow = true;
              m.receiveShadow = true;
              m.frustumCulled = false;
            }
          });
          this.soldier = {
            scene: gltf.scene,
            animations: gltf.animations,
          };
          this.characterAnimator.setFallbackSoldier(this.soldier);
          markUnitDone('Rigging Tactical Operator & Squad Meshes');
          resolve();
        },
        undefined,
        () => {
          markUnitDone('Using Procedural Operator Rig');
          resolve();
        },
      );
    });

    const optionalCharacterPromise = this.characterAnimator
      .preloadOptionalAssets()
      .then(() => markUnitDone('Sector 09 Core Systems Armed'));

    const optionalWeaponPromises = WEAPON_GLB_IDS.map((weaponId) => {
      const glbUrl = resolveOptionalPublicAsset(
        `/models/weapons/${weaponId}.glb`,
        resolveOptionalPublicAsset(`/models/weapons/${weaponId}.gltf`, ''),
      );
      if (!glbUrl) return Promise.resolve();
      return new Promise<void>((resolve) => {
        try {
          this.loader.load(
            glbUrl,
            (gltf: GLTF) => {
              if (this.disposed) return;
              try {
                const normalized = normalizeWeaponGlbScene(weaponId, gltf.scene);
                this.weapons.set(weaponId, normalized);
              } catch {
                // Keep procedural weapon fallback on normalization error
              }
              resolve();
            },
            undefined,
            () => resolve(),
          );
        } catch {
          resolve();
        }
      });
    });

    await Promise.all([soldierPromise, optionalCharacterPromise, ...optionalWeaponPromises]);
    // Clear LoadingManager callbacks before deferred background streaming begins
    this.loadingManager.onStart = () => {};
    this.loadingManager.onProgress = () => {};
    this.loadingManager.onError = () => {};
    emit(minExpected, minExpected, 'Sector 09 Core Combat Ready', true);
  }

  private loadSingleProp(id: PropModelId): Promise<boolean> {
    if (this.disposed || this.props.has(id)) return Promise.resolve(this.props.has(id));
    const url = PROP_PATHS[id];
    return new Promise<boolean>((resolve) => {
      this.loader.load(
        url,
        (gltf: GLTF) => {
          if (this.disposed) {
            resolve(false);
            return;
          }
          try {
            const normalized = normalizePropScene(id, gltf.scene);
            this.props.set(id, normalized);
            resolve(true);
          } catch {
            resolve(false);
          }
        },
        undefined,
        () => resolve(false),
      );
    });
  }

  /**
   * Streams deferred environment/prop GLTF assets in two background batches after boot is ready.
   */
  public async preloadDeferredProps(
    onBatchReady?: (loadedIds: readonly PropModelId[], tier: 'streaming' | 'complete') => void,
  ): Promise<void> {
    if (this.disposed) return;

    await Promise.all(DEFERRED_TIER_A_PROPS.map((id) => this.loadSingleProp(id)));
    if (this.disposed) return;
    onBatchReady?.(DEFERRED_TIER_A_PROPS, 'streaming');

    await Promise.all(DEFERRED_TIER_B_PROPS.map((id) => this.loadSingleProp(id)));
    if (this.disposed) return;
    onBatchReady?.(DEFERRED_TIER_B_PROPS, 'complete');
  }

  public async preloadAll(onProgress?: (progress: AssetLoadProgress) => void): Promise<void> {
    await this.preloadCritical(onProgress);
    await this.preloadDeferredProps();
  }

  public hasSoldier(): boolean {
    return this.characterAnimator.hasAnyCharacterRig();
  }

  public instantiateWeaponModel(weaponId: WeaponId): WeaponGlbInstance | null {
    const tpl = this.weapons.get(weaponId);
    if (!tpl) return null;
    const clone = tpl.group.clone(true);
    return {
      group: clone,
      muzzleLocalPos: tpl.muzzleLocalPos.clone(),
      magMesh: tpl.magName ? (clone.getObjectByName(tpl.magName) ?? null) : null,
      slideOrBoltMesh: tpl.slideOrBoltName ? (clone.getObjectByName(tpl.slideOrBoltName) ?? null) : null,
      pumpMesh: tpl.pumpName ? (clone.getObjectByName(tpl.pumpName) ?? null) : null,
      chargingHandleMesh: tpl.chargingHandleName
        ? (clone.getObjectByName(tpl.chargingHandleName) ?? null)
        : null,
    };
  }

  public getPropPrototype(id: PropModelId): THREE.Group | null {
    return this.props.get(id) ?? null;
  }

  public instantiateProp(id: PropModelId, scale = 1): THREE.Group | null {
    const proto = this.props.get(id);
    if (!proto) return null;
    const clone = proto.clone(true);
    clone.scale.multiplyScalar(scale);
    return clone;
  }

  public instantiateSoldier(variant: 'player' | EnemyArchetype): InstantiatedSoldier | null {
    return this.characterAnimator.instantiateCharacter(variant);
  }

  public dispose(): void {
    this.disposed = true;
    const disposeTree = (grp: THREE.Object3D) => {
      grp.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          const std = mat as THREE.MeshStandardMaterial;
          std.map?.dispose();
          std.normalMap?.dispose();
          std.roughnessMap?.dispose();
          std.metalnessMap?.dispose();
          std.aoMap?.dispose();
          mat.dispose();
        }
      });
    };
    if (this.soldier) disposeTree(this.soldier.scene);
    this.characterAnimator.dispose();
    this.weapons.forEach((tpl) => disposeTree(tpl.group));
    this.weapons.clear();
    this.props.forEach((grp) => disposeTree(grp));
    this.props.clear();
    this.soldier = null;
    this.ktx2Loader?.dispose();
    this.ktx2Loader = null;
  }
}
