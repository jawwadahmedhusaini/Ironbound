import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const CRITICAL_BOOT_BUDGET_BYTES = 15 * 1024 * 1024; // 15 MiB ceiling

export interface AssetBudgetEntry {
  id: string;
  path: string;
  tier: 'critical' | 'deferred_combat' | 'deferred_env';
  bytes: number;
}

/**
 * Audited byte sizes of Sector 09 runtime assets.
 * Critical boot payload stays strictly below 15 MiB; secondary GLTF props stream after ready.
 */
export const ASSET_TIER_MANIFEST: readonly AssetBudgetEntry[] = [
  // Critical Boot Tier (loaded/preloaded prior to Ready state)
  { id: 'soldier_glb', path: '/models/Soldier.glb', tier: 'critical', bytes: 2160468 },
  { id: 'env_hdr_1k', path: '/env/bismarckturm_hillside_1k.hdr', tier: 'critical', bytes: 1586177 },
  { id: 'terrain_grass_rock', path: '/textures/aerial_grass_rock/', tier: 'critical', bytes: 1571691 },
  { id: 'img_sky_dusk', path: '/src/assets/images/env_sky_dusk_1795325468065.jpg', tier: 'critical', bytes: 629314 },
  { id: 'img_asphalt', path: '/src/assets/images/tex_asphalt_ground_1795014698079.jpg', tier: 'critical', bytes: 1118433 },
  { id: 'img_concrete', path: '/src/assets/images/tex_concrete_wall_1795014696790.jpg', tier: 'critical', bytes: 924376 },
  { id: 'img_steel', path: '/src/assets/images/tex_corrugated_steel_1795014697014.jpg', tier: 'critical', bytes: 677328 },
  { id: 'img_gunmetal', path: '/src/assets/images/tex_gunmetal_wear_1795325467910.jpg', tier: 'critical', bytes: 849626 },
  { id: 'img_pine', path: '/src/assets/images/tex_pine_branch_1795335735131.jpg', tier: 'critical', bytes: 816410 },
  { id: 'img_sandbag', path: '/src/assets/images/tex_sandbag_burlap_1795325468113.jpg', tier: 'critical', bytes: 1447845 },
  { id: 'img_camo', path: '/src/assets/images/tex_tactical_camo_1795325467882.jpg', tier: 'critical', bytes: 1212231 },
  { id: 'img_wood', path: '/src/assets/images/tex_wood_crate_1795014697915.jpg', tier: 'critical', bytes: 1047510 },

  // Deferred Tier A: Combat Props & PolyHaven Weapon Upgrades (streamed asynchronously after Deploy-ready)
  { id: 'Barrel_01', path: '/models/Barrel_01/Barrel_01_1k.gltf', tier: 'deferred_combat', bytes: 693147 },
  { id: 'ammo_box', path: '/models/ammo_box/ammo_box_1k.gltf', tier: 'deferred_combat', bytes: 1472875 },
  { id: 'medical_box', path: '/models/medical_box/medical_box_1k.gltf', tier: 'deferred_combat', bytes: 1975584 },
  { id: 'old_military_crate', path: '/models/old_military_crate/old_military_crate_1k.gltf', tier: 'deferred_combat', bytes: 2495623 },
  { id: 'wooden_military_crate', path: '/models/wooden_military_crate/wooden_military_crate_1k.gltf', tier: 'deferred_combat', bytes: 3045719 },
  { id: 'concrete_road_barrier_02', path: '/models/concrete_road_barrier_02/concrete_road_barrier_02_1k.gltf', tier: 'deferred_combat', bytes: 2928300 },
  { id: 'service_pistol', path: '/models/service_pistol/service_pistol_1k.gltf', tier: 'deferred_combat', bytes: 3297884 },
  { id: 'bolt_action_rifle_7_62', path: '/models/bolt_action_rifle_7_62/bolt_action_rifle_7_62_1k.gltf', tier: 'deferred_combat', bytes: 6040875 },

  // Deferred Tier B: Secondary Environment & Dressing Props
  { id: 'covered_car', path: '/models/covered_car/covered_car_1k.gltf', tier: 'deferred_env', bytes: 2349476 },
  { id: 'portable_generator', path: '/models/portable_generator/portable_generator_1k.gltf', tier: 'deferred_env', bytes: 3434660 },
  { id: 'metal_jerrycan_green', path: '/models/metal_jerrycan_green/metal_jerrycan_green_1k.gltf', tier: 'deferred_env', bytes: 2655289 },
  { id: 'vintage_radio_transceiver', path: '/models/vintage_radio_transceiver/vintage_radio_transceiver_1k.gltf', tier: 'deferred_env', bytes: 6301740 },
  { id: 'rock_07', path: '/models/rock_07/rock_07_1k.gltf', tier: 'deferred_env', bytes: 2184288 },
  { id: 'shrub_03', path: '/models/shrub_03/shrub_03_1k.gltf', tier: 'deferred_env', bytes: 1628993 },
  { id: 'fern_02', path: '/models/fern_02/fern_02_1k.gltf', tier: 'deferred_env', bytes: 1146561 },
];

export function computeAssetManifestStats(): {
  criticalBytes: number;
  deferredBytes: number;
  totalBytes: number;
  withinBudget: boolean;
} {
  let criticalBytes = 0;
  let deferredBytes = 0;
  for (let i = 0; i < ASSET_TIER_MANIFEST.length; i++) {
    const entry = ASSET_TIER_MANIFEST[i];
    if (entry.tier === 'critical') criticalBytes += entry.bytes;
    else deferredBytes += entry.bytes;
  }
  return {
    criticalBytes,
    deferredBytes,
    totalBytes: criticalBytes + deferredBytes,
    withinBudget: criticalBytes <= CRITICAL_BOOT_BUDGET_BYTES,
  };
}

export interface DynamicDprState {
  scale: number;
  quantizedScale: number;
  emaFrameMs: number;
  cooldownTimer: number;
  recoveryHoldTimer: number;
}

export function createDynamicDprState(): DynamicDprState {
  return {
    scale: 1.0,
    quantizedScale: 1.0,
    emaFrameMs: 16.6,
    cooldownTimer: 0,
    recoveryHoldTimer: 0,
  };
}

/**
 * Pure dynamic resolution scaler with hysteresis and 0.05 step quantization
 * so transient frame spikes do not cause render target thrashing.
 */
export function stepDynamicDprScale(
  state: DynamicDprState,
  frameMs: number,
  isSoftwareGl: boolean,
  dt: number,
): { changed: boolean; quantizedScale: number; emaFrameMs: number } {
  const clampedMs = Math.max(4, Math.min(200, frameMs));
  const alpha = 1 - Math.exp(-dt * 4.0);
  state.emaFrameMs = state.emaFrameMs + (clampedMs - state.emaFrameMs) * alpha;
  if (state.cooldownTimer > 0) {
    state.cooldownTimer = Math.max(0, state.cooldownTimer - dt);
  }

  const downThresholdMs = isSoftwareGl ? 58.0 : 21.5;
  const upThresholdMs = isSoftwareGl ? 32.0 : 14.2;
  const minScale = isSoftwareGl ? 0.72 : 0.6;

  if (state.emaFrameMs > downThresholdMs) {
    state.recoveryHoldTimer = 0;
    if (state.cooldownTimer <= 0 && state.scale > minScale) {
      state.scale = Math.max(minScale, state.scale - 0.1);
      state.cooldownTimer = 1.25;
    }
  } else if (state.emaFrameMs < upThresholdMs && state.scale < 1.0) {
    state.recoveryHoldTimer += dt;
    if (state.recoveryHoldTimer >= 2.2 && state.cooldownTimer <= 0) {
      state.scale = Math.min(1.0, state.scale + 0.05);
      state.recoveryHoldTimer = 0;
      state.cooldownTimer = 1.5;
    }
  } else {
    state.recoveryHoldTimer = Math.max(0, state.recoveryHoldTimer - dt * 0.5);
  }

  const nextQuantized = Math.round(state.scale * 20) / 20;
  const changed = Math.abs(nextQuantized - state.quantizedScale) >= 0.049;
  if (changed) {
    state.quantizedScale = nextQuantized;
  }

  return {
    changed,
    quantizedScale: state.quantizedScale,
    emaFrameMs: state.emaFrameMs,
  };
}

export type AdaptivePostFxTier = 0 | 1 | 2;

export interface AdaptivePostFxState {
  tier: AdaptivePostFxTier;
  cooldownTimer: number;
  recoveryHoldTimer: number;
}

export function createAdaptivePostFxState(): AdaptivePostFxState {
  return {
    tier: 0,
    cooldownTimer: 0,
    recoveryHoldTimer: 0,
  };
}

export function getAdaptiveGtaoConfig(
  quality: 'balanced' | 'ultra' | 'cinematic',
  tier: AdaptivePostFxTier,
): { enabled: boolean; samples: number } {
  if (quality === 'balanced') {
    return { enabled: false, samples: 0 };
  }
  if (tier >= 2) {
    return { enabled: false, samples: 0 };
  }
  if (tier === 1) {
    return { enabled: true, samples: quality === 'cinematic' ? 8 : 6 };
  }
  return { enabled: true, samples: quality === 'cinematic' ? 16 : 12 };
}

/**
 * Pure adaptive post-FX quality controller: only steps down secondary GTAO cost
 * after DPR scaling is already active, and recovers cleanly under sustained headroom.
 */
export function stepAdaptivePostFxTier(
  state: AdaptivePostFxState,
  emaFrameMs: number,
  dprScale: number,
  quality: 'balanced' | 'ultra' | 'cinematic',
  isSoftwareGl: boolean,
  dt: number,
): { changed: boolean; tier: AdaptivePostFxTier } {
  if (isSoftwareGl || quality === 'balanced') {
    const changed = state.tier !== 0;
    state.tier = 0;
    state.cooldownTimer = 0;
    state.recoveryHoldTimer = 0;
    return { changed, tier: state.tier };
  }

  if (state.cooldownTimer > 0) {
    state.cooldownTimer = Math.max(0, state.cooldownTimer - dt);
  }

  const prevTier = state.tier;

  if (state.tier === 0 && emaFrameMs > 25.5 && dprScale <= 0.8 && state.cooldownTimer <= 0) {
    state.tier = 1;
    state.cooldownTimer = 2.0;
    state.recoveryHoldTimer = 0;
  } else if (state.tier === 1 && emaFrameMs > 30.0 && dprScale <= 0.7 && state.cooldownTimer <= 0) {
    state.tier = 2;
    state.cooldownTimer = 2.5;
    state.recoveryHoldTimer = 0;
  } else if (state.tier > 0 && emaFrameMs < 15.2 && dprScale >= 0.9) {
    state.recoveryHoldTimer += dt;
    if (state.recoveryHoldTimer >= 3.0 && state.cooldownTimer <= 0) {
      state.tier = (state.tier - 1) as AdaptivePostFxTier;
      state.cooldownTimer = 2.5;
      state.recoveryHoldTimer = 0;
    }
  } else {
    state.recoveryHoldTimer = Math.max(0, state.recoveryHoldTimer - dt * 0.5);
  }

  return {
    changed: state.tier !== prevTier,
    tier: state.tier,
  };
}

export interface StaticMergeResult {
  originalStaticMeshes: number;
  staticMergedBatches: number;
  mergedMeshes: THREE.Mesh[];
  mergedGeometries: THREE.BufferGeometry[];
}

function normalizeGeometryForMerge(
  source: THREE.BufferGeometry,
  worldMatrix: THREE.Matrix4,
  requireColor: boolean,
): THREE.BufferGeometry {
  let geo = source.index ? source.toNonIndexed() : source.clone();
  geo.applyMatrix4(worldMatrix);

  const posAttr = geo.getAttribute('position');
  const vertCount = posAttr ? posAttr.count : 0;

  if (!geo.getAttribute('normal')) {
    geo.computeVertexNormals();
  }
  if (!geo.getAttribute('uv') && vertCount > 0) {
    geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
  }

  if (requireColor && !geo.getAttribute('color') && vertCount > 0) {
    const colors = new Float32Array(vertCount * 3);
    colors.fill(1);
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  } else if (!requireColor && geo.getAttribute('color')) {
    geo.deleteAttribute('color');
  }

  // Strip auxiliary attributes (e.g. uv1/tangent) that vary across procedural primitives
  for (const attrName of Object.keys(geo.attributes)) {
    if (
      attrName !== 'position' &&
      attrName !== 'normal' &&
      attrName !== 'uv' &&
      attrName !== 'color'
    ) {
      geo.deleteAttribute(attrName);
    }
  }
  return geo;
}

/**
 * Merges static opaque meshes inside `group` grouped by shared material reference.
 * Disposes intermediate source geometries and reduces hundreds of draw calls down to ~12-18 batches.
 */
export function mergeStaticGroupByMaterial(
  group: THREE.Group,
  disposeSourceGeometries = true,
): StaticMergeResult {
  group.updateMatrixWorld(true);

  interface Bucket {
    material: THREE.Material;
    meshes: THREE.Mesh[];
    castShadow: boolean;
    receiveShadow: boolean;
    hasAnyColorAttr: boolean;
  }

  const buckets = new Map<THREE.Material, Bucket>();
  const sourceGeometries = new Set<THREE.BufferGeometry>();
  let originalStaticMeshes = 0;

  group.traverse((obj) => {
    if ((obj as THREE.InstancedMesh).isInstancedMesh) return;
    if ((obj as THREE.LOD).isLOD) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    if (Array.isArray(mesh.material) || !mesh.material) return;

    originalStaticMeshes++;
    const mat = mesh.material;
    sourceGeometries.add(mesh.geometry);

    let bucket = buckets.get(mat);
    if (!bucket) {
      bucket = {
        material: mat,
        meshes: [],
        castShadow: false,
        receiveShadow: false,
        hasAnyColorAttr: false,
      };
      buckets.set(mat, bucket);
    }
    bucket.meshes.push(mesh);
    if (mesh.castShadow) bucket.castShadow = true;
    if (mesh.receiveShadow) bucket.receiveShadow = true;
    if (
      Boolean((mat as THREE.MeshStandardMaterial).vertexColors) ||
      Boolean(mesh.geometry.getAttribute('color'))
    ) {
      bucket.hasAnyColorAttr = true;
    }
  });

  if (originalStaticMeshes === 0) {
    return {
      originalStaticMeshes: 0,
      staticMergedBatches: 0,
      mergedMeshes: [],
      mergedGeometries: [],
    };
  }

  const mergedMeshes: THREE.Mesh[] = [];
  const mergedGeometries: THREE.BufferGeometry[] = [];

  for (const bucket of buckets.values()) {
    const transformedGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < bucket.meshes.length; i++) {
      const m = bucket.meshes[i];
      const normalized = normalizeGeometryForMerge(
        m.geometry,
        m.matrixWorld,
        bucket.hasAnyColorAttr,
      );
      transformedGeos.push(normalized);
      m.removeFromParent();
    }

    const combined = mergeGeometries(transformedGeos, false);
    for (let i = 0; i < transformedGeos.length; i++) {
      transformedGeos[i].dispose();
    }

    if (combined) {
      combined.computeBoundingBox();
      combined.computeBoundingSphere();
      const batchMesh = new THREE.Mesh(combined, bucket.material);
      batchMesh.castShadow = bucket.castShadow;
      batchMesh.receiveShadow = bucket.receiveShadow;
      batchMesh.matrixAutoUpdate = false;
      batchMesh.updateMatrix();
      group.add(batchMesh);
      mergedMeshes.push(batchMesh);
      mergedGeometries.push(combined);
    }
  }

  // Clear empty intermediate child Groups after meshes were extracted & merged
  for (let i = group.children.length - 1; i >= 0; i--) {
    const child = group.children[i];
    if (!mergedMeshes.includes(child as THREE.Mesh)) {
      group.remove(child);
    }
  }

  if (disposeSourceGeometries) {
    sourceGeometries.forEach((g) => g.dispose());
  }

  return {
    originalStaticMeshes,
    staticMergedBatches: mergedMeshes.length,
    mergedMeshes,
    mergedGeometries,
  };
}

export interface SpatialChunkEntry {
  key: string;
  cx: number;
  cz: number;
  isGlobal: boolean;
  box: THREE.Box3;
  sphere: THREE.Sphere;
  meshes: THREE.Mesh[];
}

export interface SpatialChunkMergeResult extends StaticMergeResult {
  chunks: SpatialChunkEntry[];
}

/**
 * Partitions static opaque geometry into `chunkSizeM x chunkSizeM` spatial grid cells
 * and merges meshes within each (chunk, material) bucket so view-frustum culling drops off-screen city sectors
 * while keeping draw calls compact.
 */
export function mergeStaticGroupByChunkAndMaterial(
  group: THREE.Group,
  chunkSizeM = 40,
  disposeSourceGeometries = true,
): SpatialChunkMergeResult {
  group.updateMatrixWorld(true);

  interface ChunkBucket {
    chunkKey: string;
    cx: number;
    cz: number;
    isGlobal: boolean;
    material: THREE.Material;
    meshes: THREE.Mesh[];
    castShadow: boolean;
    receiveShadow: boolean;
    hasAnyColorAttr: boolean;
  }

  const buckets = new Map<string, ChunkBucket>();
  const matIds = new Map<THREE.Material, number>();
  let nextMatId = 1;
  const sourceGeometries = new Set<THREE.BufferGeometry>();
  const meshBox = new THREE.Box3();
  const meshCenter = new THREE.Vector3();
  const meshSize = new THREE.Vector3();
  let originalStaticMeshes = 0;

  group.traverse((obj) => {
    if ((obj as THREE.InstancedMesh).isInstancedMesh) return;
    if ((obj as THREE.LOD).isLOD) return;
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible) return;
    if (Array.isArray(mesh.material) || !mesh.material) return;

    originalStaticMeshes++;
    const mat = mesh.material;
    let matId = matIds.get(mat);
    if (matId === undefined) {
      matId = nextMatId++;
      matIds.set(mat, matId);
    }
    sourceGeometries.add(mesh.geometry);

    mesh.geometry.computeBoundingBox();
    if (mesh.geometry.boundingBox) {
      meshBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
    } else {
      meshBox.setFromObject(mesh);
    }
    meshBox.getCenter(meshCenter);
    meshBox.getSize(meshSize);

    const isGlobal =
      meshSize.x > chunkSizeM * 1.65 ||
      meshSize.z > chunkSizeM * 1.65 ||
      Math.abs(meshCenter.x) > 135 ||
      Math.abs(meshCenter.z) > 135;
    const cx = isGlobal ? 0 : Math.floor(meshCenter.x / chunkSizeM);
    const cz = isGlobal ? 0 : Math.floor(meshCenter.z / chunkSizeM);
    const chunkKey = isGlobal ? 'global' : `${cx},${cz}`;
    const bucketKey = `${chunkKey}:${matId}`;

    let bucket = buckets.get(bucketKey);
    if (!bucket) {
      bucket = {
        chunkKey,
        cx,
        cz,
        isGlobal,
        material: mat,
        meshes: [],
        castShadow: false,
        receiveShadow: false,
        hasAnyColorAttr: false,
      };
      buckets.set(bucketKey, bucket);
    }
    bucket.meshes.push(mesh);
    if (mesh.castShadow) bucket.castShadow = true;
    if (mesh.receiveShadow) bucket.receiveShadow = true;
    if (
      Boolean((mat as THREE.MeshStandardMaterial).vertexColors) ||
      Boolean(mesh.geometry.getAttribute('color'))
    ) {
      bucket.hasAnyColorAttr = true;
    }
  });

  if (originalStaticMeshes === 0) {
    return {
      originalStaticMeshes: 0,
      staticMergedBatches: 0,
      mergedMeshes: [],
      mergedGeometries: [],
      chunks: [],
    };
  }

  const mergedMeshes: THREE.Mesh[] = [];
  const mergedGeometries: THREE.BufferGeometry[] = [];
  const chunkMap = new Map<string, SpatialChunkEntry>();

  for (const bucket of buckets.values()) {
    const transformedGeos: THREE.BufferGeometry[] = [];
    for (let i = 0; i < bucket.meshes.length; i++) {
      const m = bucket.meshes[i];
      const normalized = normalizeGeometryForMerge(
        m.geometry,
        m.matrixWorld,
        bucket.hasAnyColorAttr,
      );
      transformedGeos.push(normalized);
      m.removeFromParent();
    }

    const combined = mergeGeometries(transformedGeos, false);
    for (let i = 0; i < transformedGeos.length; i++) {
      transformedGeos[i].dispose();
    }

    if (combined) {
      combined.computeBoundingBox();
      combined.computeBoundingSphere();
      const batchMesh = new THREE.Mesh(combined, bucket.material);
      batchMesh.castShadow = bucket.castShadow;
      batchMesh.receiveShadow = bucket.receiveShadow;
      batchMesh.matrixAutoUpdate = false;
      batchMesh.updateMatrix();
      group.add(batchMesh);
      mergedMeshes.push(batchMesh);
      mergedGeometries.push(combined);

      let entry = chunkMap.get(bucket.chunkKey);
      if (!entry) {
        entry = {
          key: bucket.chunkKey,
          cx: bucket.cx,
          cz: bucket.cz,
          isGlobal: bucket.isGlobal,
          box: new THREE.Box3(),
          sphere: new THREE.Sphere(),
          meshes: [],
        };
        chunkMap.set(bucket.chunkKey, entry);
      }
      if (combined.boundingBox) {
        entry.box.union(combined.boundingBox);
      }
      entry.meshes.push(batchMesh);
    }
  }

  const chunks = Array.from(chunkMap.values());
  for (let i = 0; i < chunks.length; i++) {
    chunks[i].box.getBoundingSphere(chunks[i].sphere);
  }

  for (let i = group.children.length - 1; i >= 0; i--) {
    const child = group.children[i];
    if (!mergedMeshes.includes(child as THREE.Mesh)) {
      group.remove(child);
    }
  }

  if (disposeSourceGeometries) {
    sourceGeometries.forEach((g) => g.dispose());
  }

  return {
    originalStaticMeshes,
    staticMergedBatches: mergedMeshes.length,
    mergedMeshes,
    mergedGeometries,
    chunks,
  };
}

export function createChunkVisibilityUpdater(
  chunks: readonly SpatialChunkEntry[],
  maxDistM = 280,
): {
  updateVisibleChunks: (camera: THREE.Camera) => void;
  getStats: () => { activeChunks: number; totalChunks: number };
} {
  const projScreenMatrix = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const camPos = new THREE.Vector3();
  let activeChunks = chunks.length;
  const totalChunks = chunks.length;

  const updateVisibleChunks = (camera: THREE.Camera) => {
    camera.updateMatrixWorld();
    camera.getWorldPosition(camPos);
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    let active = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      let visible = true;
      if (!ch.isGlobal) {
        const dist = camPos.distanceTo(ch.sphere.center);
        const nearShadowSafe = dist <= 38 + ch.sphere.radius;
        const inRange = dist <= maxDistM + ch.sphere.radius;
        visible = inRange && (nearShadowSafe || frustum.intersectsBox(ch.box));
      }
      if (visible) active++;
      for (let m = 0; m < ch.meshes.length; m++) {
        ch.meshes[m].visible = visible;
      }
    }
    activeChunks = active;
  };

  return {
    updateVisibleChunks,
    getStats: () => ({ activeChunks, totalChunks }),
  };
}

