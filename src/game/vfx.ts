import * as THREE from 'three';
import type { ColliderBox, SurfaceMaterial, WeaponId } from './types';
import {
  computeBlastScorchScale,
  computeDecalFadeFactor,
  computeImpactSparkStretch,
  computeSmokeBillboardAlpha,
  stepLocalizedVentEmission,
} from './gameFeelMath';
import {
  resolveGroundSupportY,
  stepRigidDebrisChunk,
  type RigidDebrisChunk,
} from './physics';
import { computeTerrainHeight } from './levelLayout';
import { computeAccessibleBloodParticleCount } from './accessibility';

interface ParticleItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  maxLife: number;
  size: number;
  gravity: number;
  colorHex: number;
  rotX: number;
  rotY: number;
  spin: number;
  isStreak: boolean;
  aspectX: number;
  aspectY: number;
  aspectZ: number;
}

interface TracerItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
  speed: number;
  remainingDist: number;
  segmentLen: number;
  segmentTimer: number;
}

interface DecalItem {
  active: boolean;
  x: number;
  y: number;
  z: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  baseScale: number;
  age: number;
  maxLife: number;
  colorHex: number;
}

interface PooledPointLight {
  light: THREE.PointLight;
  timer: number;
  duration: number;
  baseIntensity: number;
}

interface PooledWorldFlash {
  mesh: THREE.Mesh;
  timer: number;
  duration: number;
  baseScale: number;
}

interface PooledShockwave {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  timer: number;
  duration: number;
  maxScale: number;
}

const MAX_PARTICLES = 260;
const MAX_SMOKE = 160;
const MAX_SHELLS = 48;
const MAX_TRACERS = 48;
const MAX_DECALS = 200;
const MAX_BLOOD_DECALS = 96;
const MAX_DEBRIS = 96;
const DECAL_LIFETIME_SEC = 16.0;
const BLOOD_DECAL_LIFETIME_SEC = 24.0;
const MAX_AMBIENT_MOTES = 200;
const MAX_MUZZLE_LIGHTS = 2;
const MAX_WORLD_FLASHES = 4;
const MAX_SHOCKWAVES = 4;

interface DebrisPoolItem extends RigidDebrisChunk {
  active: boolean;
  age: number;
  maxLife: number;
  sx: number;
  sy: number;
  sz: number;
  colorHex: number;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 0, 1);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _norm = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _rollQuat = new THREE.Quaternion();
const _camBack = new THREE.Vector3(0, 0, 1);
const _basisRight = new THREE.Vector3();
const _basisUp = new THREE.Vector3();
const _basisFwd = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();

function applyInstanceAlphaShader(mat: THREE.Material): void {
  mat.customProgramCacheKey = () => 'vfx_inst_alpha_v1';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aAlpha;\nvarying float vInstAlpha;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvInstAlpha = aAlpha;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vInstAlpha;')
      .replace(
        '#include <map_fragment>',
        '#include <map_fragment>\ndiffuseColor.a *= vInstAlpha;\nif (diffuseColor.a < 0.004) discard;',
      );
  };
}

export class TacticalVfxManager {
  private particlesMesh: THREE.InstancedMesh;
  private particleAlphaAttr: THREE.InstancedBufferAttribute;
  private particles: ParticleItem[] = [];
  private particleCursor = 0;

  private smokeMesh: THREE.InstancedMesh;
  private smokeAlphaAttr: THREE.InstancedBufferAttribute;
  private smokeItems: ParticleItem[] = [];
  private smokeCursor = 0;

  private shellsMesh: THREE.InstancedMesh;
  private shells: ParticleItem[] = [];
  private shellCursor = 0;

  private tracersMesh: THREE.InstancedMesh;
  private tracers: TracerItem[] = [];
  private tracerCursor = 0;

  private decalsMesh: THREE.InstancedMesh;
  private decals: DecalItem[] = [];
  private decalCursor = 0;
  private decalsDirty = false;

  private bloodDecalsMesh: THREE.InstancedMesh;
  private bloodAlphaAttr: THREE.InstancedBufferAttribute;
  private bloodDecals: DecalItem[] = [];
  private bloodCursor = 0;
  private bloodDirty = false;
  private ownsBloodMat = false;

  private debrisMesh: THREE.InstancedMesh;
  private debrisItems: DebrisPoolItem[] = [];
  private debrisCursor = 0;

  private muzzleLights: PooledPointLight[] = [];
  private worldFlashes: PooledWorldFlash[] = [];
  private ownsFlashMat = false;
  private shockwaves: PooledShockwave[] = [];

  private ambientPoints: THREE.Points;
  private ambientBasePos: Float32Array;
  private ambientPhase = 0;
  private ventEmitTimer = 0;
  private ventEmitterIdx = 0;
  private worldColliders: readonly ColliderBox[] = [];
  private terrainHeightFn: (x: number, z: number) => number = computeTerrainHeight;

  public setWorldColliders(colliders: readonly ColliderBox[]): void {
    this.worldColliders = colliders;
  }

  public setTerrainHeightFn(fn: (x: number, z: number) => number): void {
    this.terrainHeightFn = fn;
  }

  constructor(
    scene: THREE.Scene,
    bulletHoleMat: THREE.MeshBasicMaterial,
    smokeSprite?: THREE.Texture,
    muzzleFlashMat?: THREE.MeshBasicMaterial,
    particleSprite?: THREE.Texture,
    bloodDecalMat?: THREE.MeshBasicMaterial,
  ) {
    // 1. Pooled Soft Billboard Particles (directional sparks, dust, embers, fire, splinters, blood)
    const pGeo = new THREE.PlaneGeometry(0.18, 0.18);
    this.particleAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES), 1);
    this.particleAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    pGeo.setAttribute('aAlpha', this.particleAlphaAttr);
    const pMat = new THREE.MeshBasicMaterial({
      map: particleSprite ?? smokeSprite ?? null,
      color: 0xffffff,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    applyInstanceAlphaShader(pMat);
    this.particlesMesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
    this.particlesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.particlesMesh.frustumCulled = false;
    scene.add(this.particlesMesh);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1,
        size: 1,
        gravity: 9.8,
        colorHex: 0xffffff,
        rotX: 0,
        rotY: 0,
        spin: 0,
        isStreak: false,
        aspectX: 1,
        aspectY: 1,
        aspectZ: 1,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      this.particlesMesh.setColorAt(i, _color.setHex(0xffffff));
      this.particleAlphaAttr.setX(i, 0);
    }
    this.particlesMesh.instanceMatrix.needsUpdate = true;
    this.particleAlphaAttr.needsUpdate = true;
    if (this.particlesMesh.instanceColor) this.particlesMesh.instanceColor.needsUpdate = true;

    // 2. Pooled Gunsmoke / Dust / Soot / Vent Puffs (camera-facing soft billboards with per-instance fade-in/out)
    const smGeo = new THREE.PlaneGeometry(0.46, 0.46);
    this.smokeAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE), 1);
    this.smokeAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    smGeo.setAttribute('aAlpha', this.smokeAlphaAttr);
    const smMat = new THREE.MeshBasicMaterial({
      map: smokeSprite ?? null,
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    applyInstanceAlphaShader(smMat);
    this.smokeMesh = new THREE.InstancedMesh(smGeo, smMat, MAX_SMOKE);
    this.smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.smokeMesh.frustumCulled = false;
    scene.add(this.smokeMesh);

    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokeItems.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 0.9,
        size: 1,
        gravity: -0.6,
        colorHex: 0xc8cfd8,
        rotX: 0,
        rotY: 0,
        spin: 1.5,
        isStreak: false,
        aspectX: 1,
        aspectY: 1,
        aspectZ: 1,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, _dummy.matrix);
      this.smokeMesh.setColorAt(i, _color.setHex(0xc8cfd8));
      this.smokeAlphaAttr.setX(i, 0);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;
    if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;

    // 3. Pooled Brass & Shotgun Hull Shell Casings (with per-instance tint)
    const sGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.044, 6);
    sGeo.rotateZ(Math.PI * 0.5);
    const sMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.36,
      metalness: 0.78,
    });
    this.shellsMesh = new THREE.InstancedMesh(sGeo, sMat, MAX_SHELLS);
    this.shellsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shellsMesh.frustumCulled = false;
    scene.add(this.shellsMesh);

    for (let i = 0; i < MAX_SHELLS; i++) {
      this.shells.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        life: 0,
        maxLife: 1.8,
        size: 1,
        gravity: 11.5,
        colorHex: 0xd9a841,
        rotX: 0,
        rotY: 0,
        spin: 12,
        isStreak: false,
        aspectX: 1,
        aspectY: 1,
        aspectZ: 1,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.shellsMesh.setMatrixAt(i, _dummy.matrix);
      this.shellsMesh.setColorAt(i, _color.setHex(0xd9a841));
    }
    this.shellsMesh.instanceMatrix.needsUpdate = true;
    if (this.shellsMesh.instanceColor) this.shellsMesh.instanceColor.needsUpdate = true;

    // 4. Pooled Tapered Additive Bullet Tracers
    const tGeo = new THREE.CylinderGeometry(0.004, 0.018, 1.85, 6);
    tGeo.rotateX(Math.PI * 0.5);
    const tMat = new THREE.MeshBasicMaterial({
      color: 0xffe48c,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.tracersMesh = new THREE.InstancedMesh(tGeo, tMat, MAX_TRACERS);
    this.tracersMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tracersMesh.frustumCulled = false;
    scene.add(this.tracersMesh);

    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracers.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        dx: 0,
        dy: 0,
        dz: 1,
        speed: 180,
        remainingDist: 0,
        segmentLen: 0,
        segmentTimer: 0,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.scale.setScalar(0.001);
      _dummy.updateMatrix();
      this.tracersMesh.setMatrixAt(i, _dummy.matrix);
    }

    // 5. Pooled Instanced Bullet & Blast Scorch Decals (200 slots, 1 draw call)
    const dGeo = new THREE.PlaneGeometry(0.14, 0.14);
    this.decalsMesh = new THREE.InstancedMesh(dGeo, bulletHoleMat, MAX_DECALS);
    this.decalsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.decalsMesh.frustumCulled = false;
    scene.add(this.decalsMesh);

    for (let i = 0; i < MAX_DECALS; i++) {
      this.decals.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        baseScale: 1,
        age: 0,
        maxLife: DECAL_LIFETIME_SEC,
        colorHex: 0xffffff,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(0.0001);
      _dummy.updateMatrix();
      this.decalsMesh.setMatrixAt(i, _dummy.matrix);
      this.decalsMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.decalsMesh.instanceMatrix.needsUpdate = true;
    if (this.decalsMesh.instanceColor) this.decalsMesh.instanceColor.needsUpdate = true;

    // 5a. Pooled Wall/Floor Blood Splatter Decals (96 slots with smooth alpha fade)
    const bdGeo = new THREE.PlaneGeometry(0.46, 0.46);
    this.bloodAlphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BLOOD_DECALS), 1);
    this.bloodAlphaAttr.setUsage(THREE.DynamicDrawUsage);
    bdGeo.setAttribute('aAlpha', this.bloodAlphaAttr);
    let bdMat = bloodDecalMat;
    if (!bdMat) {
      this.ownsBloodMat = true;
      bdMat = new THREE.MeshBasicMaterial({
        color: 0x7a0f0f,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      });
    }
    applyInstanceAlphaShader(bdMat);
    this.bloodDecalsMesh = new THREE.InstancedMesh(bdGeo, bdMat, MAX_BLOOD_DECALS);
    this.bloodDecalsMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.bloodDecalsMesh.frustumCulled = false;
    scene.add(this.bloodDecalsMesh);

    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      this.bloodDecals.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        qx: 0,
        qy: 0,
        qz: 0,
        qw: 1,
        baseScale: 1,
        age: 0,
        maxLife: BLOOD_DECAL_LIFETIME_SEC,
        colorHex: 0x7d1010,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(0.0001);
      _dummy.updateMatrix();
      this.bloodDecalsMesh.setMatrixAt(i, _dummy.matrix);
      this.bloodDecalsMesh.setColorAt(i, _color.setHex(0x7d1010));
      this.bloodAlphaAttr.setX(i, 0);
    }
    this.bloodDecalsMesh.instanceMatrix.needsUpdate = true;
    this.bloodAlphaAttr.needsUpdate = true;
    if (this.bloodDecalsMesh.instanceColor) this.bloodDecalsMesh.instanceColor.needsUpdate = true;

    // 5b. Pooled Colliding Rigid-Body Destruction Debris (crate planks, drum plates, glass shards)
    const debGeo = new THREE.BoxGeometry(0.18, 0.06, 0.36);
    const debMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.22,
    });
    this.debrisMesh = new THREE.InstancedMesh(debGeo, debMat, MAX_DEBRIS);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.castShadow = true;
    this.debrisMesh.receiveShadow = true;
    this.debrisMesh.frustumCulled = false;
    scene.add(this.debrisMesh);

    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisItems.push({
        active: false,
        x: 0,
        y: -50,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        vrx: 0,
        vry: 0,
        vrz: 0,
        halfRadius: 0.14,
        halfThicknessY: 0.03,
        gravity: 16.5,
        bounce: 0.36,
        friction: 0.68,
        settled: true,
        age: 0,
        maxLife: 5.0,
        sx: 1,
        sy: 1,
        sz: 1,
        colorHex: 0xffffff,
      });
      _dummy.position.set(0, -50, 0);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(0.0001);
      _dummy.updateMatrix();
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
      this.debrisMesh.setColorAt(i, _color.setHex(0xffffff));
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;

    // 6. Pooled Transient Muzzle / Explosion PointLights (max 2 active)
    for (let i = 0; i < MAX_MUZZLE_LIGHTS; i++) {
      const light = new THREE.PointLight(0xffb347, 0, 15, 1.8);
      light.position.set(0, -20, 0);
      scene.add(light);
      this.muzzleLights.push({
        light,
        timer: 0,
        duration: 0.04,
        baseIntensity: 0,
      });
    }

    // 7. Pooled World-Space Rotating Muzzle Flash Sprites (for TPS, enemy gunfire & blasts)
    let flashMat = muzzleFlashMat;
    if (!flashMat) {
      this.ownsFlashMat = true;
      flashMat = new THREE.MeshBasicMaterial({
        color: 0xffc668,
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
    }
    const wfGeo = new THREE.PlaneGeometry(0.42, 0.42);
    for (let i = 0; i < MAX_WORLD_FLASHES; i++) {
      const mesh = new THREE.Mesh(wfGeo, flashMat);
      mesh.visible = false;
      scene.add(mesh);
      this.worldFlashes.push({
        mesh,
        timer: 0,
        duration: 0.045,
        baseScale: 1,
      });
    }

    // 8. Pooled Explosion Shockwave Rings
    const rGeo = new THREE.RingGeometry(0.35, 0.78, 28);
    rGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < MAX_SHOCKWAVES; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff9a3c,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(rGeo, mat);
      mesh.visible = false;
      scene.add(mesh);
      this.shockwaves.push({
        mesh,
        mat,
        timer: 0,
        duration: 0.48,
        maxScale: 10.5,
      });
    }

    // 9. Two-Strata Ambient Dust Motes (Courtyard Dusk Ash + East Warehouse Sunbeam Motes)
    const motePos = new Float32Array(MAX_AMBIENT_MOTES * 3);
    this.ambientBasePos = new Float32Array(MAX_AMBIENT_MOTES * 3);
    for (let i = 0; i < MAX_AMBIENT_MOTES; i++) {
      let mx: number;
      let my: number;
      let mz: number;
      if (i < 120) {
        mx = (Math.random() - 0.5) * 136;
        my = 0.6 + Math.random() * 10.5;
        mz = (Math.random() - 0.5) * 136;
      } else {
        // Concentrated motes inside East Warehouse illuminated aisle & skylights
        mx = 24 + Math.random() * 34;
        my = 0.9 + Math.random() * 5.2;
        mz = -19 + Math.random() * 38;
      }
      motePos[i * 3] = mx;
      motePos[i * 3 + 1] = my;
      motePos[i * 3 + 2] = mz;
      this.ambientBasePos[i * 3] = mx;
      this.ambientBasePos[i * 3 + 1] = my;
      this.ambientBasePos[i * 3 + 2] = mz;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xffd6a6,
      size: 0.095,
      map: smokeSprite ?? null,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.ambientPoints = new THREE.Points(moteGeo, moteMat);
    scene.add(this.ambientPoints);
  }

  public triggerMuzzleFlash(
    x: number,
    y: number,
    z: number,
    color = 0xffb347,
    intensity = 6.5,
    durationSec = 0.04,
    spawnWorldFlash = false,
  ): void {
    let chosen = this.muzzleLights[0];
    for (let i = 1; i < this.muzzleLights.length; i++) {
      if (this.muzzleLights[i].timer < chosen.timer) {
        chosen = this.muzzleLights[i];
      }
    }
    chosen.light.position.set(x, y, z);
    chosen.light.color.setHex(color);
    chosen.light.intensity = intensity;
    chosen.baseIntensity = intensity;
    chosen.duration = Math.max(0.02, durationSec);
    chosen.timer = chosen.duration;

    if (spawnWorldFlash) {
      let flashSlot = this.worldFlashes[0];
      for (let i = 1; i < this.worldFlashes.length; i++) {
        if (this.worldFlashes[i].timer < flashSlot.timer) {
          flashSlot = this.worldFlashes[i];
        }
      }
      flashSlot.mesh.visible = true;
      flashSlot.mesh.position.set(x, y, z);
      flashSlot.mesh.rotation.set(
        (Math.random() - 0.5) * 0.7,
        Math.random() * Math.PI * 2,
        Math.random() * Math.PI * 2,
      );
      flashSlot.duration = Math.max(0.036, Math.min(0.11, durationSec));
      flashSlot.timer = flashSlot.duration;
      flashSlot.baseScale = intensity > 10 ? 2.4 : 0.95;
      flashSlot.mesh.scale.setScalar(flashSlot.baseScale);
    }
  }

  private triggerIdleSparkLight(x: number, y: number, z: number): void {
    for (let i = 0; i < this.muzzleLights.length; i++) {
      if (this.muzzleLights[i].timer <= 0) {
        const chosen = this.muzzleLights[i];
        chosen.light.position.set(x, y, z);
        chosen.light.color.setHex(0xffc864);
        chosen.light.intensity = 0.85;
        chosen.baseIntensity = 0.85;
        chosen.duration = 0.024;
        chosen.timer = 0.024;
        return;
      }
    }
  }

  public spawnMuzzleSmoke(
    x: number,
    y: number,
    z: number,
    dx: number,
    dy: number,
    dz: number,
    puffCount = 2,
  ): void {
    for (let k = 0; k < puffCount; k++) {
      const s = this.smokeItems[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
      s.active = true;
      s.x = x + dx * (0.08 + k * 0.12);
      s.y = y + dy * (0.08 + k * 0.12);
      s.z = z + dz * (0.08 + k * 0.12);
      s.vx = dx * (1.2 + k * 0.6) + (Math.random() - 0.5) * 0.35;
      s.vy = dy * 0.6 + 0.45 + Math.random() * 0.35;
      s.vz = dz * (1.2 + k * 0.6) + (Math.random() - 0.5) * 0.35;
      s.life = 0;
      s.maxLife = 0.68 + k * 0.24;
      s.size = 0.54 + k * 0.32;
      s.gravity = -0.48;
      s.colorHex = k === 0 ? 0xd2d8e0 : 0xb2bac4;
      s.rotX = Math.random() * Math.PI;
      s.rotY = Math.random() * Math.PI;
      s.spin = (Math.random() - 0.5) * 2.2;
    }
  }

  public spawnSmokeCloudPuff(x: number, y: number, z: number, spreadRadius = 2.6): void {
    for (let k = 0; k < 2; k++) {
      const s = this.smokeItems[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
      const angle = Math.random() * Math.PI * 2;
      const rad = Math.random() * spreadRadius * 0.78;
      s.active = true;
      s.x = x + Math.cos(angle) * rad;
      s.y = y + 0.55 + Math.random() * 1.45;
      s.z = z + Math.sin(angle) * rad;
      s.vx = Math.cos(angle) * (0.4 + Math.random() * 0.7);
      s.vy = 0.28 + Math.random() * 0.38;
      s.vz = Math.sin(angle) * (0.4 + Math.random() * 0.7);
      s.life = 0;
      s.maxLife = 2.1 + Math.random() * 1.1;
      s.size = 3.2 + Math.random() * 1.6;
      s.gravity = -0.14;
      s.colorHex = k === 0 ? 0xd8dfe8 : 0xc2cbd6;
      s.rotX = (Math.random() - 0.5) * 0.65;
      s.rotY = Math.random() * Math.PI * 2;
      s.spin = (Math.random() - 0.5) * 0.9;
    }
  }

  public spawnFragTrail(x: number, y: number, z: number): void {
    const p = this.particles[this.particleCursor];
    this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
    p.active = true;
    p.x = x;
    p.y = y;
    p.z = z;
    p.vx = (Math.random() - 0.5) * 0.5;
    p.vy = 0.6 + Math.random() * 0.5;
    p.vz = (Math.random() - 0.5) * 0.5;
    p.life = 0;
    p.maxLife = 0.22;
    p.size = 0.72;
    p.gravity = 1.2;
    p.colorHex = 0xff6a28;
    p.rotX = 0;
    p.rotY = 0;
    p.spin = 4;
    p.isStreak = true;
    p.aspectX = 0.45;
    p.aspectY = 0.45;
    p.aspectZ = 1.0;
  }

  private pushDebrisChunk(params: {
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    sx: number;
    sy: number;
    sz: number;
    colorHex: number;
    bounce: number;
    friction: number;
    maxLife: number;
  }): void {
    const idx = this.debrisCursor;
    this.debrisCursor = (this.debrisCursor + 1) % MAX_DEBRIS;
    const d = this.debrisItems[idx];
    d.active = true;
    d.settled = false;
    d.x = params.x;
    d.y = params.y;
    d.z = params.z;
    d.vx = params.vx;
    d.vy = params.vy;
    d.vz = params.vz;
    d.rx = Math.random() * Math.PI * 2;
    d.ry = Math.random() * Math.PI * 2;
    d.rz = Math.random() * Math.PI * 2;
    d.vrx = (Math.random() - 0.5) * 14;
    d.vry = (Math.random() - 0.5) * 14;
    d.vrz = (Math.random() - 0.5) * 14;
    d.sx = params.sx;
    d.sy = params.sy;
    d.sz = params.sz;
    d.halfRadius = Math.max(0.08, Math.max(params.sx * 0.09, params.sz * 0.16));
    d.halfThicknessY = Math.max(0.015, params.sy * 0.03);
    d.gravity = 17.2;
    d.bounce = params.bounce;
    d.friction = params.friction;
    d.age = 0;
    d.maxLife = params.maxLife;
    d.colorHex = params.colorHex;
    this.debrisMesh.setColorAt(idx, _color.setHex(params.colorHex));
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
  }

  public spawnWoodSplinters(x: number, y: number, z: number): void {
    for (let i = 0; i < 14; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.65;
      p.y = y + 0.35 + Math.random() * 0.65;
      p.z = z + (Math.random() - 0.5) * 0.65;
      const angle = Math.random() * Math.PI * 2;
      const spd = 2.2 + Math.random() * 5.2;
      p.vx = Math.cos(angle) * spd;
      p.vy = 2.4 + Math.random() * 4.4;
      p.vz = Math.sin(angle) * spd;
      p.life = 0;
      p.maxLife = 0.55 + Math.random() * 0.35;
      p.size = 0.85 + Math.random() * 0.55;
      p.gravity = 11.4;
      p.colorHex = i % 3 === 0 ? 0xc49a62 : i % 2 === 0 ? 0x9b7447 : 0x6b4d2a;
      p.rotX = Math.random() * Math.PI;
      p.rotY = Math.random() * Math.PI;
      p.spin = (Math.random() > 0.5 ? 1 : -1) * (8 + Math.random() * 9);
      p.isStreak = false;
      p.aspectX = 0.36;
      p.aspectY = 0.32;
      p.aspectZ = 2.4;
    }
  }

  public spawnCrateBreakDebris(x: number, y: number, z: number, impulseX = 0, impulseZ = 0): void {
    this.spawnWoodSplinters(x, y, z);
    const palette = [0xb38953, 0x8e693b, 0x6b4d2a, 0x52391f];
    for (let i = 0; i < 14; i++) {
      const angle = (i / 14) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const radial = 2.0 + Math.random() * 3.8;
      this.pushDebrisChunk({
        x: x + (Math.random() - 0.5) * 0.72,
        y: y + 0.1 + Math.random() * 0.68,
        z: z + (Math.random() - 0.5) * 0.72,
        vx: Math.cos(angle) * radial + impulseX * 3.2,
        vy: 2.2 + Math.random() * 4.2,
        vz: Math.sin(angle) * radial + impulseZ * 3.2,
        sx: 0.75 + Math.random() * 0.85,
        sy: 0.65 + Math.random() * 0.45,
        sz: 1.05 + Math.random() * 0.9,
        colorHex: palette[i % palette.length],
        bounce: 0.34,
        friction: 0.65,
        maxLife: 5.5 + Math.random() * 1.4,
      });
    }
  }

  public spawnDrumBlastDebris(x: number, y: number, z: number): void {
    const palette = [0x8f1d1d, 0x3b4048, 0x54201a, 0x22262b];
    for (let i = 0; i < 16; i++) {
      const angle = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.38;
      const radial = 3.5 + Math.random() * 6.5;
      this.pushDebrisChunk({
        x: x + Math.cos(angle) * 0.25,
        y: y + 0.3 + Math.random() * 0.7,
        z: z + Math.sin(angle) * 0.25,
        vx: Math.cos(angle) * radial,
        vy: 4.5 + Math.random() * 6.8,
        vz: Math.sin(angle) * radial,
        sx: 1.05 + Math.random() * 0.75,
        sy: 0.5 + Math.random() * 0.35,
        sz: 0.85 + Math.random() * 0.75,
        colorHex: palette[i % palette.length],
        bounce: 0.42,
        friction: 0.72,
        maxLife: 6.0 + Math.random() * 1.6,
      });
    }
  }

  public spawnGlassBreakDebris(
    x: number,
    y: number,
    z: number,
    dirX = 1,
    dirZ = 0,
    spanZ = 5.6,
  ): void {
    const dLen = Math.hypot(dirX, dirZ) || 1;
    const ndx = dirX / dLen;
    const ndz = dirZ / dLen;
    const palette = [0xdbf5ff, 0xa8e0f6, 0x87c8e6];
    for (let i = 0; i < 18; i++) {
      const along = (i / 17 - 0.5) * spanZ + (Math.random() - 0.5) * 0.45;
      const spdFwd = 2.4 + Math.random() * 4.8;
      this.pushDebrisChunk({
        x: x + ndx * 0.14 + (Math.random() - 0.5) * 0.12,
        y: y + (Math.random() - 0.5) * 0.95,
        z: z + along,
        vx: ndx * spdFwd + (Math.random() - 0.5) * 1.4,
        vy: 0.4 + Math.random() * 2.8,
        vz: ndz * spdFwd + (Math.random() - 0.5) * 1.8,
        sx: 0.55 + Math.random() * 0.55,
        sy: 0.24,
        sz: 0.55 + Math.random() * 0.75,
        colorHex: palette[i % palette.length],
        bounce: 0.26,
        friction: 0.6,
        maxLife: 4.8 + Math.random() * 1.2,
      });
    }
  }

  public spawnTracerSegment(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
  ): void {
    const vx = bx - ax;
    const vy = by - ay;
    const vz = bz - az;
    const dist = Math.hypot(vx, vy, vz);
    if (dist < 0.08) return;
    const inv = 1 / dist;
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    t.active = true;
    t.x = (ax + bx) * 0.5;
    t.y = (ay + by) * 0.5;
    t.z = (az + bz) * 0.5;
    t.dx = vx * inv;
    t.dy = vy * inv;
    t.dz = vz * inv;
    t.speed = 0;
    t.remainingDist = dist;
    t.segmentLen = Math.min(4.2, dist);
    t.segmentTimer = 0.055;
  }

  public spawnTracer(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    speed: number,
    distance: number,
  ): void {
    const t = this.tracers[this.tracerCursor];
    this.tracerCursor = (this.tracerCursor + 1) % MAX_TRACERS;
    t.active = true;
    t.x = ox;
    t.y = oy;
    t.z = oz;
    t.dx = dx;
    t.dy = dy;
    t.dz = dz;
    t.speed = speed;
    t.remainingDist = Math.max(1.5, distance);
    t.segmentLen = 0;
    t.segmentTimer = 0;
  }

  public spawnShellCasing(
    x: number,
    y: number,
    z: number,
    rightX: number,
    rightZ: number,
    upY = 1,
    weaponId: WeaponId = 'ar',
  ): void {
    const idx = this.shellCursor;
    const s = this.shells[idx];
    this.shellCursor = (this.shellCursor + 1) % MAX_SHELLS;
    s.active = true;
    s.x = x;
    s.y = y;
    s.z = z;
    const isShotgun = weaponId === 'shotgun';
    const isSniper = weaponId === 'sniper';
    const isCompact = weaponId === 'smg' || weaponId === 'pistol';
    const ejectSpeed = (isShotgun ? 2.1 : isSniper ? 1.95 : 2.55) + Math.random() * 1.1;
    s.vx = rightX * ejectSpeed + (Math.random() - 0.5) * 0.5;
    s.vy = upY * ((isCompact ? 2.4 : 2.0) + Math.random() * 0.8);
    s.vz = rightZ * ejectSpeed + (Math.random() - 0.5) * 0.5;
    s.life = 0;
    s.maxLife = 2.0;
    s.size = isShotgun ? 1.38 : isSniper ? 1.26 : isCompact ? 0.86 : 1.0;
    s.colorHex = isShotgun ? 0xb52424 : isSniper ? 0xe0b252 : 0xd9a841;
    s.rotX = Math.random() * Math.PI;
    s.rotY = Math.random() * Math.PI;
    s.spin = (isShotgun ? 9 : 12) + Math.random() * 14;
    this.shellsMesh.setColorAt(idx, _color.setHex(s.colorHex));
    if (this.shellsMesh.instanceColor) this.shellsMesh.instanceColor.needsUpdate = true;
  }

  public spawnImpact(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    material: SurfaceMaterial,
    placeDecal: boolean,
    bloodIntensity = 1,
  ): void {
    if (placeDecal && material !== 'flesh' && material !== 'glass') {
      const idx = this.decalCursor;
      this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
      const d = this.decals[idx];

      _norm.set(nx, ny, nz).normalize();
      _quat.setFromUnitVectors(_up, _norm);
      _rollQuat.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
      _quat.multiply(_rollQuat);

      d.active = true;
      d.x = x + nx * 0.016;
      d.y = y + ny * 0.016;
      d.z = z + nz * 0.016;
      d.qx = _quat.x;
      d.qy = _quat.y;
      d.qz = _quat.z;
      d.qw = _quat.w;
      d.baseScale = material === 'metal' ? 0.78 : material === 'wood' ? 0.92 : 1.05;
      d.age = 0;
      d.maxLife = DECAL_LIFETIME_SEC;
      d.colorHex =
        material === 'metal'
          ? 0x454b54
          : material === 'wood'
            ? 0x624529
            : material === 'dirt'
              ? 0x564c3e
              : 0xd9dce0;

      _dummy.position.set(d.x, d.y, d.z);
      _dummy.quaternion.set(d.qx, d.qy, d.qz, d.qw);
      _dummy.scale.setScalar(d.baseScale);
      _dummy.updateMatrix();
      this.decalsMesh.setMatrixAt(idx, _dummy.matrix);
      this.decalsMesh.setColorAt(idx, _color.setHex(d.colorHex));
      this.decalsDirty = true;
      if (this.decalsMesh.instanceColor) this.decalsMesh.instanceColor.needsUpdate = true;
    }

    if (material === 'metal' || material === 'armor') {
      this.triggerIdleSparkLight(x + nx * 0.08, y + ny * 0.08, z + nz * 0.08);
    }

    const count =
      material === 'metal' || material === 'armor'
        ? 11
        : material === 'glass'
          ? 12
          : material === 'wood'
            ? 8
            : material === 'flesh'
              ? computeAccessibleBloodParticleCount(8, bloodIntensity)
              : 7;

    for (let i = 0; i < count; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.x = x + nx * 0.04;
      p.y = y + ny * 0.04;
      p.z = z + nz * 0.04;

      const spread = material === 'metal' || material === 'armor' ? 6.4 : 2.7;
      p.vx = nx * (2.0 + Math.random() * 2.8) + (Math.random() - 0.5) * spread;
      p.vy = ny * (1.7 + Math.random() * 2.5) + (Math.random() - 0.2) * spread;
      p.vz = nz * (2.0 + Math.random() * 2.8) + (Math.random() - 0.5) * spread;

      p.life = 0;
      p.rotX = Math.random() * 3;
      p.rotY = Math.random() * 3;
      p.spin = 8;

      if (material === 'metal' || material === 'armor') {
        p.colorHex = i % 3 === 0 ? 0xfff3b8 : i % 2 === 0 ? 0xffd268 : 0xff8a30;
        p.maxLife = 0.24 + Math.random() * 0.16;
        p.size = 0.52 + Math.random() * 0.34;
        p.gravity = 9.2;
        p.isStreak = true;
        p.aspectX = 0.32;
        p.aspectY = 0.32;
        p.aspectZ = 1.0;
      } else if (material === 'wood') {
        p.colorHex = i % 3 === 0 ? 0xc49a62 : i % 2 === 0 ? 0x9b7447 : 0x6b4d2a;
        p.maxLife = 0.42 + Math.random() * 0.22;
        p.size = 0.68 + Math.random() * 0.44;
        p.gravity = 11.2;
        p.isStreak = false;
        p.aspectX = 0.42;
        p.aspectY = 0.42;
        p.aspectZ = 2.05;
      } else if (material === 'glass') {
        p.colorHex = i % 2 === 0 ? 0xe8f9ff : 0xb5e6f8;
        p.maxLife = 0.55 + Math.random() * 0.2;
        p.size = 0.75 + Math.random() * 0.55;
        p.gravity = 12.2;
        p.isStreak = false;
        p.aspectX = 0.8;
        p.aspectY = 0.25;
        p.aspectZ = 1.45;
      } else if (material === 'flesh') {
        p.colorHex = i % 2 === 0 ? 0x9e1818 : 0x6b0d0d;
        p.maxLife = 0.28 + Math.random() * 0.15;
        p.size = 0.72 + Math.random() * 0.42;
        p.gravity = 8.2;
        p.isStreak = false;
        p.aspectX = 1;
        p.aspectY = 1;
        p.aspectZ = 1;
      } else {
        p.colorHex =
          material === 'dirt'
            ? i % 2 === 0
              ? 0x756854
              : 0x574c3b
            : i % 2 === 0
              ? 0xa6abb2
              : 0x7e838a;
        p.maxLife = 0.36 + Math.random() * 0.24;
        p.size = 0.9 + Math.random() * 0.7;
        p.gravity = 3.2;
        p.isStreak = false;
        p.aspectX = 1;
        p.aspectY = 0.78;
        p.aspectZ = 1;
      }
    }

    // Impact dust wisp on concrete/dirt/wood hits
    if (material === 'concrete' || material === 'dirt' || material === 'wood') {
      const s = this.smokeItems[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
      s.active = true;
      s.x = x + nx * 0.08;
      s.y = y + ny * 0.08;
      s.z = z + nz * 0.08;
      s.vx = nx * 0.9 + (Math.random() - 0.5) * 0.45;
      s.vy = ny * 0.7 + 0.35;
      s.vz = nz * 0.9 + (Math.random() - 0.5) * 0.45;
      s.life = 0;
      s.maxLife = 0.52;
      s.size = 0.62;
      s.gravity = -0.35;
      s.colorHex = material === 'dirt' ? 0x8f826c : material === 'wood' ? 0xa38b6d : 0xb4bac2;
      s.rotX = Math.random() * Math.PI;
      s.rotY = Math.random() * Math.PI;
      s.spin = (Math.random() - 0.5) * 2.0;
    }
  }

  public spawnBloodSplatterDecal(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    scale = 1,
    bloodIntensity = 1,
  ): void {
    if (!Number.isFinite(bloodIntensity) || bloodIntensity <= 0.05) return;
    const idx = this.bloodCursor;
    this.bloodCursor = (this.bloodCursor + 1) % MAX_BLOOD_DECALS;
    const b = this.bloodDecals[idx];

    _norm.set(nx, ny, nz).normalize();
    _quat.setFromUnitVectors(_up, _norm);
    _rollQuat.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
    _quat.multiply(_rollQuat);

    const palette = [0x8e1212, 0x6b0d0d, 0x7d1010];
    b.active = true;
    b.x = x + _norm.x * 0.018;
    b.y = y + _norm.y * 0.018;
    b.z = z + _norm.z * 0.018;
    b.qx = _quat.x;
    b.qy = _quat.y;
    b.qz = _quat.z;
    b.qw = _quat.w;
    b.baseScale = Math.max(0.55, scale * (0.85 + Math.random() * 0.42) * (0.6 + 0.4 * bloodIntensity));
    b.age = 0;
    b.maxLife = BLOOD_DECAL_LIFETIME_SEC;
    b.colorHex = palette[idx % palette.length];

    _dummy.position.set(b.x, b.y, b.z);
    _dummy.quaternion.set(b.qx, b.qy, b.qz, b.qw);
    _dummy.scale.setScalar(b.baseScale);
    _dummy.updateMatrix();
    this.bloodDecalsMesh.setMatrixAt(idx, _dummy.matrix);
    this.bloodDecalsMesh.setColorAt(idx, _color.setHex(b.colorHex));
    this.bloodAlphaAttr.setX(idx, 0.88);
    this.bloodDirty = true;
    if (this.bloodDecalsMesh.instanceColor) this.bloodDecalsMesh.instanceColor.needsUpdate = true;
  }

  private stampBlastScorch(x: number, y: number, z: number, isFuelDrum: boolean): void {
    const idx = this.decalCursor;
    this.decalCursor = (this.decalCursor + 1) % MAX_DECALS;
    const d = this.decals[idx];

    // Clamp crater onto nearest horizontal floor/slab/roof elevation cleanly
    const scorchY =
      this.worldColliders.length > 0
        ? resolveGroundSupportY(x, y + 0.45, z, 0.2, this.worldColliders, 0).groundY + 0.018
        : Math.max(0.02, y);

    _norm.set(0, 1, 0);
    _quat.setFromUnitVectors(_up, _norm);
    _rollQuat.setFromAxisAngle(_up, Math.random() * Math.PI * 2);
    _quat.multiply(_rollQuat);

    d.active = true;
    d.x = x;
    d.y = scorchY;
    d.z = z;
    d.qx = _quat.x;
    d.qy = _quat.y;
    d.qz = _quat.z;
    d.qw = _quat.w;
    d.baseScale = computeBlastScorchScale(isFuelDrum ? 7.5 : 8.8, isFuelDrum);
    d.age = 0;
    d.maxLife = 28.0;
    d.colorHex = 0x16181c;

    _dummy.position.set(d.x, d.y, d.z);
    _dummy.quaternion.set(d.qx, d.qy, d.qz, d.qw);
    _dummy.scale.setScalar(d.baseScale);
    _dummy.updateMatrix();
    this.decalsMesh.setMatrixAt(idx, _dummy.matrix);
    this.decalsMesh.setColorAt(idx, _color.setHex(d.colorHex));
    this.decalsDirty = true;
    if (this.decalsMesh.instanceColor) this.decalsMesh.instanceColor.needsUpdate = true;
  }

  public spawnExplosion(x: number, y: number, z: number, isFuelDrum = false): void {
    this.triggerMuzzleFlash(x, y + 0.8, z, 0xff7b29, isFuelDrum ? 24 : 20, 0.15, true);
    this.stampBlastScorch(x, y, z, isFuelDrum);

    // Primary blast shockwave + hot inner flash ring
    for (let ring = 0; ring < 2; ring++) {
      let wave = this.shockwaves[0];
      for (let i = 1; i < this.shockwaves.length; i++) {
        if (this.shockwaves[i].timer < wave.timer) {
          wave = this.shockwaves[i];
        }
      }
      wave.mesh.visible = true;
      wave.mesh.position.set(x, y + 0.08 + ring * 0.06, z);
      wave.mesh.scale.setScalar(0.55);
      wave.duration = ring === 0 ? 0.48 : 0.24;
      wave.timer = wave.duration;
      wave.maxScale = ring === 0 ? (isFuelDrum ? 11.2 : 10.5) : 5.4;
      wave.mat.color.setHex(ring === 0 ? 0xff8a2c : 0xffd078);
      wave.mat.opacity = ring === 0 ? 0.78 : 0.88;
    }

    for (let i = 0; i < 42; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      p.active = true;
      p.x = x + (Math.random() - 0.5) * 0.55;
      p.y = y + 0.38 + Math.random() * 0.5;
      p.z = z + (Math.random() - 0.5) * 0.55;
      const angle = Math.random() * Math.PI * 2;
      const spd = 3.0 + Math.random() * 9.0;
      p.vx = Math.cos(angle) * spd;
      p.vy = 2.6 + Math.random() * 8.2;
      p.vz = Math.sin(angle) * spd;
      p.life = 0;
      const isHotEmber = i >= 14 && i < 28;
      p.maxLife = 0.45 + Math.random() * 0.48;
      p.size = i < 14 ? 2.5 + Math.random() * 1.9 : isHotEmber ? 0.85 + Math.random() * 0.45 : 1.3 + Math.random() * 0.9;
      p.gravity = i < 14 ? -1.5 : 10.5;
      p.colorHex = i < 10 ? 0xffc058 : isHotEmber ? 0xff6e24 : 0x2c2f34;
      p.rotX = Math.random() * 3;
      p.rotY = Math.random() * 3;
      p.spin = 6;
      p.isStreak = isHotEmber;
      p.aspectX = isHotEmber ? 0.36 : 1;
      p.aspectY = isHotEmber ? 0.36 : 1;
      p.aspectZ = 1;
    }

    // Layered dark soot + warm ember-lit blast smoke billows
    for (let k = 0; k < 6; k++) {
      const s = this.smokeItems[this.smokeCursor];
      this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
      const a = (k / 6) * Math.PI * 2 + Math.random() * 0.5;
      s.active = true;
      s.x = x + Math.cos(a) * (k < 4 ? 0.72 : 0.25);
      s.y = y + 0.55 + Math.random() * 0.55;
      s.z = z + Math.sin(a) * (k < 4 ? 0.72 : 0.25);
      s.vx = Math.cos(a) * (k < 4 ? 2.1 : 0.8);
      s.vy = 1.7 + Math.random() * 1.3;
      s.vz = Math.sin(a) * (k < 4 ? 2.1 : 0.8);
      s.life = 0;
      s.maxLife = 1.65 + (k % 2) * 0.35;
      s.size = 2.9 + Math.random() * 1.2;
      s.gravity = -0.38;
      s.colorHex = k < 2 ? 0x52453b : 0x353940;
      s.rotX = Math.random() * Math.PI;
      s.rotY = Math.random() * Math.PI;
      s.spin = (Math.random() - 0.5) * 1.4;
    }
  }

  public spawnFlashbangBurst(x: number, y: number, z: number): void {
    this.triggerMuzzleFlash(x, y + 0.25, z, 0xe0f2fe, 24.0, 0.14, true);

    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (sw.timer <= 0) {
        sw.mesh.position.set(x, y + 0.15, z);
        sw.mesh.scale.setScalar(0.5);
        sw.mesh.visible = true;
        sw.mat.color.setHex(0xbae6fd);
        sw.mat.opacity = 0.9;
        sw.timer = 0.22;
        sw.duration = 0.22;
        sw.maxScale = 5.4;
        break;
      }
    }

    for (let i = 0; i < 18; i++) {
      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      const theta = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 10;
      p.active = true;
      p.x = x;
      p.y = y + 0.2;
      p.z = z;
      p.vx = Math.cos(theta) * spd;
      p.vy = 1.5 + Math.random() * 4.5;
      p.vz = Math.sin(theta) * spd;
      p.life = 0;
      p.maxLife = 0.22 + Math.random() * 0.22;
      p.size = 0.95 + Math.random() * 0.8;
      p.gravity = 4;
      p.colorHex = i % 2 === 0 ? 0xffffff : 0x7dd3fc;
      p.rotX = Math.random() * 3;
      p.rotY = Math.random() * 3;
      p.spin = 10;
      p.isStreak = true;
      p.aspectX = 0.35;
      p.aspectY = 0.35;
      p.aspectZ = 1.0;
    }
  }

  private emitLocalizedAtmosphericVent(): void {
    const slot = this.smokeItems[this.smokeCursor];
    if (slot.active) return; // Never evict live smoke grenades or combat blast puffs

    let activeCount = 0;
    for (let i = 0; i < MAX_SMOKE; i++) {
      if (this.smokeItems[i].active) activeCount++;
    }
    if (activeCount >= MAX_SMOKE - 36) return;

    this.smokeCursor = (this.smokeCursor + 1) % MAX_SMOKE;
    const mode = this.ventEmitterIdx % 3;
    this.ventEmitterIdx++;

    slot.active = true;
    slot.life = 0;
    slot.rotX = Math.random() * Math.PI;
    slot.rotY = Math.random() * Math.PI;
    slot.spin = (Math.random() - 0.5) * 0.45;

    if (mode === 0) {
      // Portable generator subtle diesel exhaust drift
      slot.x = 20.1 + (Math.random() - 0.5) * 0.3;
      slot.y = 1.48;
      slot.z = 11.9 + (Math.random() - 0.5) * 0.3;
      slot.vx = -0.25 + (Math.random() - 0.5) * 0.16;
      slot.vy = 0.42 + Math.random() * 0.18;
      slot.vz = (Math.random() - 0.5) * 0.18;
      slot.maxLife = 1.95;
      slot.size = 0.85;
      slot.gravity = -0.06;
      slot.colorHex = 0x7f8791;
    } else if (mode === 1) {
      // East Warehouse South high-bay luminaire dust shaft drift
      slot.x = 34.0 + (Math.random() - 0.5) * 1.6;
      slot.y = 4.65;
      slot.z = 12.0 + (Math.random() - 0.5) * 1.4;
      slot.vx = (Math.random() - 0.5) * 0.16;
      slot.vy = -0.14;
      slot.vz = (Math.random() - 0.5) * 0.16;
      slot.maxLife = 2.4;
      slot.size = 1.35;
      slot.gravity = 0.02;
      slot.colorHex = 0xcbb79b;
    } else {
      // East Warehouse North bay HVAC/skylight dust drift
      slot.x = 44.0 + (Math.random() - 0.5) * 1.6;
      slot.y = 4.85;
      slot.z = -12.0 + (Math.random() - 0.5) * 1.4;
      slot.vx = (Math.random() - 0.5) * 0.16;
      slot.vy = -0.12;
      slot.vz = (Math.random() - 0.5) * 0.16;
      slot.maxLife = 2.35;
      slot.size = 1.28;
      slot.gravity = 0.02;
      slot.colorHex = 0xbec7d1;
    }
  }

  public update(dt: number, camQuat?: THREE.Quaternion): void {
    const ventStep = stepLocalizedVentEmission(this.ventEmitTimer, dt, 0.38);
    this.ventEmitTimer = ventStep.nextTimer;
    if (ventStep.shouldEmit) {
      this.emitLocalizedAtmosphericVent();
    }

    _camBack.set(0, 0, 1);
    if (camQuat) {
      _camBack.applyQuaternion(camQuat).normalize();
    }

    // Update pooled muzzle / blast PointLights with smooth intensity falloff
    for (let i = 0; i < this.muzzleLights.length; i++) {
      const ml = this.muzzleLights[i];
      if (ml.timer <= 0) continue;
      ml.timer -= dt;
      if (ml.timer <= 0) {
        ml.timer = 0;
        ml.light.intensity = 0;
      } else {
        ml.light.intensity = ml.baseIntensity * (ml.timer / ml.duration);
      }
    }

    // Update pooled world-space rotating muzzle flashes
    for (let i = 0; i < this.worldFlashes.length; i++) {
      const wf = this.worldFlashes[i];
      if (wf.timer <= 0) continue;
      wf.timer -= dt;
      if (wf.timer <= 0) {
        wf.timer = 0;
        wf.mesh.visible = false;
      } else {
        const k = wf.timer / wf.duration;
        wf.mesh.rotation.z += dt * 42;
        wf.mesh.scale.setScalar(wf.baseScale * (0.55 + k * 0.65));
      }
    }

    // Update pooled shockwave rings
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (sw.timer <= 0) continue;
      sw.timer -= dt;
      const progress = 1 - Math.max(0, sw.timer) / sw.duration;
      sw.mesh.scale.setScalar(0.6 + progress * sw.maxScale);
      sw.mat.opacity = (1 - progress) * 0.78;
      if (sw.timer <= 0) {
        sw.timer = 0;
        sw.mesh.visible = false;
      }
    }

    // Update pooled decals (fade/shrink cleanly over last 25% of lifetime)
    let decalDirty = this.decalsDirty;
    this.decalsDirty = false;
    for (let i = 0; i < MAX_DECALS; i++) {
      const d = this.decals[i];
      if (!d.active) continue;
      d.age += dt;
      const fade = computeDecalFadeFactor(d.age, d.maxLife);
      if (fade <= 0) {
        d.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.decalsMesh.setMatrixAt(i, _dummy.matrix);
        decalDirty = true;
      } else if (fade < 1) {
        _dummy.position.set(d.x, d.y, d.z);
        _dummy.quaternion.set(d.qx, d.qy, d.qz, d.qw);
        _dummy.scale.setScalar(Math.max(0.001, d.baseScale * fade));
        _dummy.updateMatrix();
        this.decalsMesh.setMatrixAt(i, _dummy.matrix);
        decalDirty = true;
      }
    }
    if (decalDirty) {
      this.decalsMesh.instanceMatrix.needsUpdate = true;
    }

    // Update pooled blood splatter decals (fade smoothly via per-instance aAlpha)
    let bloodMatrixDirty = this.bloodDirty;
    let bloodAlphaDirty = this.bloodDirty;
    this.bloodDirty = false;
    for (let i = 0; i < MAX_BLOOD_DECALS; i++) {
      const b = this.bloodDecals[i];
      if (!b.active) continue;
      b.age += dt;
      const fade = computeDecalFadeFactor(b.age, b.maxLife);
      if (fade <= 0) {
        b.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.bloodDecalsMesh.setMatrixAt(i, _dummy.matrix);
        this.bloodAlphaAttr.setX(i, 0);
        bloodMatrixDirty = true;
        bloodAlphaDirty = true;
      } else if (fade < 1) {
        this.bloodAlphaAttr.setX(i, 0.88 * fade);
        bloodAlphaDirty = true;
      }
    }
    if (bloodMatrixDirty) {
      this.bloodDecalsMesh.instanceMatrix.needsUpdate = true;
    }
    if (bloodAlphaDirty) {
      this.bloodAlphaAttr.needsUpdate = true;
    }

    // Drift ambient dust motes
    this.ambientPhase += dt * 0.55;
    const posAttr = this.ambientPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < MAX_AMBIENT_MOTES; i++) {
      const idx = i * 3;
      arr[idx] = this.ambientBasePos[idx] + Math.sin(this.ambientPhase + i * 0.7) * 0.85;
      arr[idx + 1] = this.ambientBasePos[idx + 1] + Math.cos(this.ambientPhase * 0.8 + i) * 0.36;
    }
    posAttr.needsUpdate = true;

    // Update soft billboard particles (velocity-aligned camera-facing spark streaks + embers/dust/blood)
    let pDirty = false;
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      pDirty = true;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.particlesMesh.setMatrixAt(i, _dummy.matrix);
        this.particleAlphaAttr.setX(i, 0);
        continue;
      }
      p.vy -= p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const particleFloor =
        this.worldColliders.length > 0 && p.vy <= 0.2
          ? resolveGroundSupportY(p.x, Math.max(0.2, p.y + 0.28), p.z, 0.05, this.worldColliders, 0).groundY +
            0.03
          : 0.04;
      if (p.y < particleFloor) {
        p.y = particleFloor;
        p.vy *= -0.35;
        p.vx *= 0.65;
        p.vz *= 0.65;
      }
      p.rotX += p.spin * dt;
      p.rotY += p.spin * dt;

      const fade = 1 - p.life / p.maxLife;
      const baseS = Math.max(0.05, p.size * (0.45 + 0.55 * fade));
      const alpha = Math.max(0, Math.min(1, fade * (p.isStreak ? 1.15 : 0.95)));
      _dummy.position.set(p.x, p.y, p.z);
      if (p.isStreak) {
        const stretch = computeImpactSparkStretch(p.vx, p.vy, p.vz, true);
        _basisUp.set(p.vx, p.vy, p.vz);
        if (_basisUp.lengthSq() > 0.0001) {
          _basisUp.normalize();
          _basisRight.crossVectors(_basisUp, _camBack);
          if (_basisRight.lengthSq() < 0.0001) {
            _basisRight.crossVectors(_basisUp, Math.abs(_basisUp.y) < 0.9 ? _up : _zAxis);
          }
          _basisRight.normalize();
          _basisFwd.crossVectors(_basisRight, _basisUp).normalize();
          _basisMat.makeBasis(_basisRight, _basisUp, _basisFwd);
          _quat.setFromRotationMatrix(_basisMat);
          _dummy.quaternion.copy(_quat);
        } else {
          if (camQuat) _dummy.quaternion.copy(camQuat);
          else _dummy.quaternion.identity();
        }
        _dummy.scale.set(baseS * Math.max(0.32, p.aspectX), baseS * stretch * 0.72, 1);
      } else {
        if (camQuat) _dummy.quaternion.copy(camQuat);
        else _dummy.quaternion.identity();
        _rollQuat.setFromAxisAngle(_zAxis, p.rotX);
        _dummy.quaternion.multiply(_rollQuat);
        _dummy.scale.set(baseS * Math.max(0.5, p.aspectX), baseS * Math.max(0.5, p.aspectY), 1);
      }
      _dummy.updateMatrix();
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      this.particlesMesh.setColorAt(i, _color.setHex(p.colorHex));
      this.particleAlphaAttr.setX(i, alpha);
    }
    if (pDirty) {
      this.particlesMesh.instanceMatrix.needsUpdate = true;
      this.particleAlphaAttr.needsUpdate = true;
      if (this.particlesMesh.instanceColor) this.particlesMesh.instanceColor.needsUpdate = true;
    }

    // Update muzzle smoke wisps, blast soot & localized vents (camera-facing billboards + smooth alpha)
    let smDirty = false;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const s = this.smokeItems[i];
      if (!s.active) continue;
      smDirty = true;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, _dummy.matrix);
        this.smokeAlphaAttr.setX(i, 0);
        continue;
      }
      s.vy -= s.gravity * dt;
      s.vx *= Math.max(0, 1 - dt * 2.2);
      s.vz *= Math.max(0, 1 - dt * 2.2);
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      s.rotY += s.spin * dt;

      const t = s.life / s.maxLife;
      const scale = s.size * (0.72 + t * 1.45);
      const alpha = computeSmokeBillboardAlpha(s.life, s.maxLife);
      _dummy.position.set(s.x, s.y, s.z);
      if (camQuat) _dummy.quaternion.copy(camQuat);
      else _dummy.quaternion.identity();
      _rollQuat.setFromAxisAngle(_zAxis, s.rotY);
      _dummy.quaternion.multiply(_rollQuat);
      _dummy.scale.setScalar(Math.max(0.01, scale));
      _dummy.updateMatrix();
      this.smokeMesh.setMatrixAt(i, _dummy.matrix);
      this.smokeMesh.setColorAt(i, _color.setHex(s.colorHex));
      this.smokeAlphaAttr.setX(i, alpha);
    }
    if (smDirty) {
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      this.smokeAlphaAttr.needsUpdate = true;
      if (this.smokeMesh.instanceColor) this.smokeMesh.instanceColor.needsUpdate = true;
    }

    // Update bouncing brass & red shotgun shells
    let sDirty = false;
    for (let i = 0; i < MAX_SHELLS; i++) {
      const s = this.shells[i];
      if (!s.active) continue;
      sDirty = true;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.shellsMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      s.vy -= s.gravity * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.z += s.vz * dt;
      const shellFloor =
        this.worldColliders.length > 0
          ? resolveGroundSupportY(s.x, Math.max(0.2, s.y + 0.24), s.z, 0.04, this.worldColliders, 0).groundY +
            0.02
          : 0.02;
      if (s.y < shellFloor) {
        s.y = shellFloor;
        s.vy = -s.vy * 0.42;
        s.vx *= 0.68;
        s.vz *= 0.68;
        s.spin *= 0.45;
      }
      s.rotX += s.spin * dt;
      s.rotY += s.spin * 0.7 * dt;
      const shellFade = s.life > s.maxLife * 0.8 ? Math.max(0.05, (s.maxLife - s.life) / (s.maxLife * 0.2)) : 1;
      _dummy.position.set(s.x, s.y, s.z);
      _dummy.rotation.set(s.rotX, s.rotY, 0);
      _dummy.scale.setScalar(shellFade * s.size);
      _dummy.updateMatrix();
      this.shellsMesh.setMatrixAt(i, _dummy.matrix);
    }
    if (sDirty) {
      this.shellsMesh.instanceMatrix.needsUpdate = true;
    }

    // Update tracers
    let tDirty = false;
    for (let i = 0; i < MAX_TRACERS; i++) {
      const t = this.tracers[i];
      if (!t.active) continue;
      tDirty = true;
      if (t.segmentLen > 0) {
        t.segmentTimer -= dt;
        if (t.segmentTimer <= 0) {
          t.active = false;
          _dummy.position.set(0, -50, 0);
          _dummy.scale.setScalar(0.001);
          _dummy.updateMatrix();
          this.tracersMesh.setMatrixAt(i, _dummy.matrix);
          continue;
        }
        _dummy.position.set(t.x, t.y, t.z);
        _norm.set(t.dx, t.dy, t.dz).normalize();
        _quat.setFromUnitVectors(_up, _norm);
        _dummy.quaternion.copy(_quat);
        _dummy.scale.set(1, 1, t.segmentLen / 1.85);
        _dummy.updateMatrix();
        this.tracersMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      const step = t.speed * dt;
      t.x += t.dx * step;
      t.y += t.dy * step;
      t.z += t.dz * step;
      t.remainingDist -= step;
      if (t.remainingDist <= 0) {
        t.active = false;
        _dummy.position.set(0, -50, 0);
        _dummy.scale.setScalar(0.001);
        _dummy.updateMatrix();
        this.tracersMesh.setMatrixAt(i, _dummy.matrix);
        continue;
      }
      _dummy.position.set(t.x, t.y, t.z);
      _norm.set(t.dx, t.dy, t.dz).normalize();
      _quat.setFromUnitVectors(_up, _norm);
      _dummy.quaternion.copy(_quat);
      _dummy.scale.set(1, 1, Math.min(1, t.remainingDist / 1.65));
      _dummy.updateMatrix();
      this.tracersMesh.setMatrixAt(i, _dummy.matrix);
    }
    if (tDirty) {
      this.tracersMesh.instanceMatrix.needsUpdate = true;
    }

    // Update colliding rigid-body debris chunks (crates, drum armor plates, glass shards)
    let debDirty = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = this.debrisItems[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.maxLife) {
        d.active = false;
        d.settled = true;
        _dummy.position.set(0, -50, 0);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(0.0001);
        _dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, _dummy.matrix);
        debDirty = true;
        continue;
      }

      const wasSettled = d.settled;
      if (!d.settled) {
        const baseY = this.terrainHeightFn(d.x, d.z);
        stepRigidDebrisChunk(d, dt, this.worldColliders, baseY);
      }

      const fadeWindow = d.maxLife - 0.9;
      const fading = d.age >= fadeWindow;
      if (!wasSettled || fading) {
        const fade = fading ? Math.max(0.01, (d.maxLife - d.age) / 0.9) : 1;
        _dummy.position.set(d.x, d.y, d.z);
        _dummy.rotation.set(d.rx, d.ry, d.rz);
        _dummy.scale.set(d.sx * fade, d.sy * fade, d.sz * fade);
        _dummy.updateMatrix();
        this.debrisMesh.setMatrixAt(i, _dummy.matrix);
        debDirty = true;
      }
    }
    if (debDirty) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }
  }

  public clearTransientEffects(): void {
    _dummy.position.set(0, -50, 0);
    _dummy.rotation.set(0, 0, 0);
    _dummy.scale.setScalar(0.001);
    _dummy.updateMatrix();
    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
      this.particlesMesh.setMatrixAt(i, _dummy.matrix);
      this.particleAlphaAttr.setX(i, 0);
    }
    this.particlesMesh.instanceMatrix.needsUpdate = true;
    this.particleAlphaAttr.needsUpdate = true;

    for (let i = 0; i < this.smokeItems.length; i++) {
      this.smokeItems[i].active = false;
      this.smokeMesh.setMatrixAt(i, _dummy.matrix);
      this.smokeAlphaAttr.setX(i, 0);
    }
    this.smokeMesh.instanceMatrix.needsUpdate = true;
    this.smokeAlphaAttr.needsUpdate = true;

    for (let i = 0; i < this.shells.length; i++) {
      this.shells[i].active = false;
      this.shellsMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.shellsMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.tracers.length; i++) {
      this.tracers[i].active = false;
      this.tracersMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.tracersMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.decals.length; i++) {
      this.decals[i].active = false;
      this.decalsMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.decalsMesh.instanceMatrix.needsUpdate = true;
    this.decalsDirty = false;

    for (let i = 0; i < this.bloodDecals.length; i++) {
      this.bloodDecals[i].active = false;
      this.bloodDecalsMesh.setMatrixAt(i, _dummy.matrix);
      this.bloodAlphaAttr.setX(i, 0);
    }
    this.bloodDecalsMesh.instanceMatrix.needsUpdate = true;
    this.bloodAlphaAttr.needsUpdate = true;
    this.bloodDirty = false;

    for (let i = 0; i < this.debrisItems.length; i++) {
      this.debrisItems[i].active = false;
      this.debrisItems[i].settled = true;
      this.debrisMesh.setMatrixAt(i, _dummy.matrix);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  public dispose(): void {
    this.particlesMesh.geometry.dispose();
    (this.particlesMesh.material as THREE.Material).dispose();
    this.smokeMesh.geometry.dispose();
    (this.smokeMesh.material as THREE.Material).dispose();
    this.shellsMesh.geometry.dispose();
    (this.shellsMesh.material as THREE.Material).dispose();
    this.tracersMesh.geometry.dispose();
    (this.tracersMesh.material as THREE.Material).dispose();
    this.decalsMesh.geometry.dispose();
    this.bloodDecalsMesh.geometry.dispose();
    if (this.ownsBloodMat) {
      (this.bloodDecalsMesh.material as THREE.Material).dispose();
    }
    this.debrisMesh.geometry.dispose();
    (this.debrisMesh.material as THREE.Material).dispose();
    if (this.worldFlashes.length > 0) {
      this.worldFlashes[0].mesh.geometry.dispose();
      if (this.ownsFlashMat) {
        (this.worldFlashes[0].mesh.material as THREE.Material).dispose();
      }
    }
    if (this.shockwaves.length > 0) {
      this.shockwaves[0].mesh.geometry.dispose();
      for (const sw of this.shockwaves) sw.mat.dispose();
    }
    this.ambientPoints.geometry.dispose();
    (this.ambientPoints.material as THREE.Material).dispose();
  }
}
