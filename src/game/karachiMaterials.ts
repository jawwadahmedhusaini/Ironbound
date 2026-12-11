import * as THREE from 'three';
import {
  KARACHI_SHOP_SIGNS,
  type KarachiPlasterTone,
  type ShopCategory,
} from './karachiOsmData';

export interface NightHookEntry {
  material: THREE.MeshStandardMaterial;
  dayIntensity: number;
  nightIntensity: number;
  dayColorHex?: number;
  nightColorHex?: number;
}

export class NightHookRegistry {
  private entries: NightHookEntry[] = [];
  private lights: { light: THREE.PointLight; dayIntensity: number; nightIntensity: number }[] = [];
  private nightFactor = 0;

  public registerEmissive(entry: NightHookEntry): void {
    this.entries.push(entry);
    this.applyEntry(entry, this.nightFactor);
  }

  public registerPointLight(
    light: THREE.PointLight,
    dayIntensity: number,
    nightIntensity: number,
  ): void {
    this.lights.push({ light, dayIntensity, nightIntensity });
    light.intensity = dayIntensity + (nightIntensity - dayIntensity) * this.nightFactor;
  }

  public setNightFactor(factor: number): void {
    const clamped = Math.max(0, Math.min(1, factor));
    this.nightFactor = clamped;
    for (let i = 0; i < this.entries.length; i++) {
      this.applyEntry(this.entries[i], clamped);
    }
    for (let i = 0; i < this.lights.length; i++) {
      const l = this.lights[i];
      l.light.intensity = l.dayIntensity + (l.nightIntensity - l.dayIntensity) * clamped;
    }
  }

  public getNightFactor(): number {
    return this.nightFactor;
  }

  public getRegisteredCount(): number {
    return this.entries.length + this.lights.length;
  }

  private applyEntry(entry: NightHookEntry, t: number): void {
    entry.material.emissiveIntensity =
      entry.dayIntensity + (entry.nightIntensity - entry.dayIntensity) * t;
    if (entry.dayColorHex !== undefined && entry.nightColorHex !== undefined) {
      const a = new THREE.Color(entry.dayColorHex);
      const b = new THREE.Color(entry.nightColorHex);
      entry.material.emissive.copy(a.lerp(b, t));
    }
  }
}

export interface KarachiMaterialSet {
  sandstoneRed: THREE.MeshStandardMaterial;
  limestoneGizri: THREE.MeshStandardMaterial;
  courtyardStone: THREE.MeshStandardMaterial;
  terracottaRoofMat: THREE.MeshStandardMaterial;
  karachiAsphalt: THREE.MeshStandardMaterial;
  karachiSidewalk: THREE.MeshStandardMaterial;
  karachiCurbMat: THREE.MeshStandardMaterial;
  karachiDustApMat: THREE.MeshStandardMaterial;
  shutterCorrugated: THREE.MeshStandardMaterial;
  shutterRust: THREE.MeshStandardMaterial;
  wroughtIron: THREE.MeshStandardMaterial;
  karachiWood: THREE.MeshStandardMaterial;
  sandbagMat: THREE.MeshStandardMaterial;
  acBodyMat: THREE.MeshStandardMaterial;
  chromeTrimMat: THREE.MeshPhysicalMaterial;
  darkRubberMat: THREE.MeshStandardMaterial;
  licensePlateMat: THREE.MeshStandardMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  windowGlassDark: THREE.MeshPhysicalMaterial;
  windowFacadeMat: THREE.MeshStandardMaterial;
  awningGreen: THREE.MeshStandardMaterial;
  awningCrimson: THREE.MeshStandardMaterial;
  awningBlue: THREE.MeshStandardMaterial;
  waterTankBlue: THREE.MeshStandardMaterial;
  waterTankBlack: THREE.MeshStandardMaterial;
  parkFoliageMat: THREE.MeshStandardMaterial;
  palmBarkMat: THREE.MeshStandardMaterial;
  palmFrondMat: THREE.MeshStandardMaterial;
  parkGrassMat: THREE.MeshStandardMaterial;
  clockFaceMat: THREE.MeshStandardMaterial;
  streetLampGlowMat: THREE.MeshStandardMaterial;
  shopInteriorGlowMat: THREE.MeshStandardMaterial;
  truckArtTrimMat: THREE.MeshStandardMaterial;
  rickshawGreenMat: THREE.MeshPhysicalMaterial;
  rickshawYellowMat: THREE.MeshPhysicalMaterial;
  vehicleWhiteMat: THREE.MeshPhysicalMaterial;
  vehicleSilverMat: THREE.MeshPhysicalMaterial;
  vehicleBlueMat: THREE.MeshPhysicalMaterial;
  vehicleMaroonMat: THREE.MeshPhysicalMaterial;
  vehicleTireMat: THREE.MeshStandardMaterial;
  vehicleHeadlightMat: THREE.MeshStandardMaterial;
  vehicleTaillightMat: THREE.MeshStandardMaterial;
  chaiTileMat: THREE.MeshStandardMaterial;
  interiorPlasterMat: THREE.MeshStandardMaterial;
  interiorCeilingMat: THREE.MeshStandardMaterial;
  interiorCounterStoneMat: THREE.MeshStandardMaterial;
  glassTranslucentMat: THREE.MeshPhysicalMaterial;
  neemCanopyMat: THREE.MeshStandardMaterial;
  plasterMats: Record<KarachiPlasterTone, THREE.MeshStandardMaterial>;
  signMatsByCategory: Record<ShopCategory, THREE.MeshStandardMaterial>;
  getScaledAsphaltMat: (widthM: number, lengthM: number) => THREE.MeshStandardMaterial;
  getScaledSidewalkMat: (widthM: number, lengthM: number) => THREE.MeshStandardMaterial;
  getScaledCurbMat: (lengthM: number) => THREE.MeshStandardMaterial;
  nightHooks: NightHookRegistry;
  readyPromise: Promise<void>;
  dispose: () => void;
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function configureTex(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
  isColor = true,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAniso);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function cloneTexWithRepeat(
  base: THREE.Texture,
  repeatX: number,
  repeatY: number,
  ownedTextures: THREE.Texture[],
  maxAniso: number,
  isColor = true,
  channel = 0,
): THREE.Texture {
  const tex = base.clone();
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, maxAniso);
  tex.channel = channel;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  ownedTextures.push(tex);
  return tex;
}

/**
 * Generates tangent-space Normal Map + calibrated Roughness Map via 3x3 Sobel filter
 * from a photographic source texture so Karachi stone, plaster, tuff tiles, and tarmac catch raking sun.
 */
function synthesizeNormalAndRoughness(
  img: CanvasImageSource,
  strength: number,
  roughMin: number,
  roughMax: number,
  invertRoughness = false,
): { normalCanvas: HTMLCanvasElement; roughCanvas: HTMLCanvasElement } {
  const size = 512;
  const src = document.createElement('canvas');
  src.width = size;
  src.height = size;
  const sCtx = src.getContext('2d')!;
  sCtx.drawImage(img, 0, 0, size, size);
  const px = sCtx.getImageData(0, 0, size, size).data;

  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const j = i * 4;
    height[i] = (px[j] * 0.299 + px[j + 1] * 0.587 + px[j + 2] * 0.114) / 255;
  }

  const nCanvas = document.createElement('canvas');
  nCanvas.width = size;
  nCanvas.height = size;
  const nCtx = nCanvas.getContext('2d')!;
  const nImg = nCtx.createImageData(size, size);
  const nOut = nImg.data;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;
  const rImg = rCtx.createImageData(size, size);
  const rOut = rImg.data;

  const sample = (x: number, y: number) => {
    const wx = ((x % size) + size) % size;
    const wy = ((y % size) + size) % size;
    return height[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const c = sample(x, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dx = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dy = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const dz = 1.0;
      const invLen = 1 / Math.hypot(dx, dy, dz);

      const idx = (y * size + x) * 4;
      nOut[idx] = Math.round((-dx * invLen * 0.5 + 0.5) * 255);
      nOut[idx + 1] = Math.round((-dy * invLen * 0.5 + 0.5) * 255);
      nOut[idx + 2] = Math.round((dz * invLen * 0.5 + 0.5) * 255);
      nOut[idx + 3] = 255;

      const tVal = invertRoughness ? c : 1 - c;
      const rv = Math.round((roughMin + tVal * (roughMax - roughMin)) * 255);
      rOut[idx] = rv;
      rOut[idx + 1] = rv;
      rOut[idx + 2] = rv;
      rOut[idx + 3] = 255;
    }
  }

  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);
  return { normalCanvas: nCanvas, roughCanvas: rCanvas };
}

/**
 * Injects world-space GLSL macro weathering onto Karachi asphalt carriageways:
 * organic tire-wear darkening, aggregate warmth shift, coastal dust drifts & micro-roughness breakup.
 */
function applyKarachiAsphaltMacroShader(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'karachi_asphalt_macro_v2';
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vKRoadWorld;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvKRoadWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vKRoadWorld;
        float kRoadHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float kRoadNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(kRoadHash(i), kRoadHash(i + vec2(1.0, 0.0)), f.x),
            mix(kRoadHash(i + vec2(0.0, 1.0)), kRoadHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float macroA = kRoadNoise(vKRoadWorld.xz * 0.07);
        float macroB = kRoadNoise(vKRoadWorld.xz * 0.24 + vec2(14.2, 6.7));
        float macroPatch = macroA * 0.6 + macroB * 0.4;
        vec3 dustBlend = mix(vec3(0.68, 0.66, 0.64), vec3(1.16, 1.06, 0.94), macroPatch);
        diffuseColor.rgb *= dustBlend;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rVar = kRoadNoise(vKRoadWorld.xz * 0.11 + vec2(3.1, 8.8));
        roughnessFactor = clamp(roughnessFactor + (rVar - 0.5) * 0.14, 0.80, 0.98);`,
      );
  };
}

/**
 * Injects world-space GLSL vertical architectural weathering onto Karachi buildings & Empress Market:
 * street-level exhaust/damp soot near y=0..2.6m, subtle coastal salt variation & cornice shading.
 */
function applyKarachiFacadeWeatheringShader(
  mat: THREE.MeshStandardMaterial,
  cacheKey: string,
  plinthDarken = 0.26,
  mottleScale = 0.14,
  ashlarMasonry = false,
): void {
  mat.customProgramCacheKey = () => cacheKey;
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vKWallWorld;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvKWallWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vKWallWorld;
        float kWallHash(vec2 p) {
          return fract(sin(dot(p, vec2(93.7, 251.3))) * 43758.5453123);
        }
        float kWallNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(kWallHash(i), kWallHash(i + vec2(1.0, 0.0)), f.x),
            mix(kWallHash(i + vec2(0.0, 1.0)), kWallHash(i + vec2(1.0, 1.0)), f.x),
            f.y
          );
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float plinthMask = 1.0 - smoothstep(0.15, 2.75, max(0.0, vKWallWorld.y));
        float dripX = kWallNoise(vec2(vKWallWorld.x * 0.45 + vKWallWorld.z * 0.45, vKWallWorld.y * 0.08));
        float mottle = kWallNoise(vKWallWorld.xz * ${mottleScale.toFixed(3)} + vec2(vKWallWorld.y * 0.15));
        float grime = mix(1.0 - ${(plinthDarken * 0.55).toFixed(3)}, 1.06, mottle * 0.65 + dripX * 0.35);
        grime *= (1.0 - plinthMask * ${plinthDarken.toFixed(3)});
        ${
          ashlarMasonry
            ? `
        float rowIdx = floor(vKWallWorld.y / 0.46);
        float rowFrac = fract(vKWallWorld.y / 0.46);
        float horizRun = (vKWallWorld.x + vKWallWorld.z) * 0.92 + mod(rowIdx, 2.0) * 0.5;
        float colIdx = floor(horizRun);
        float colFrac = fract(horizRun);
        float mortarH = smoothstep(0.0, 0.045, rowFrac) * smoothstep(1.0, 0.955, rowFrac);
        float mortarV = smoothstep(0.0, 0.032, colFrac) * smoothstep(1.0, 0.968, colFrac);
        float blockTone = mix(0.9, 1.08, kWallHash(vec2(colIdx, rowIdx)));
        grime *= mix(0.76, blockTone, mortarH * mortarV);`
            : ''
        }
        diffuseColor.rgb *= grime;`,
      );
  };
}

function buildFallbackPlasterCanvas(primaryRgb: [number, number, number], seed: number): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(seed);
  ctx.fillStyle = `rgb(${primaryRgb[0]},${primaryRgb[1]},${primaryRgb[2]})`;
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 300; i++) {
    ctx.fillStyle = rng() > 0.5 ? 'rgba(255,250,240,0.08)' : 'rgba(42,36,30,0.08)';
    ctx.fillRect(rng() * size, rng() * size, 3 + rng() * 12, 3 + rng() * 12);
  }
  return c;
}

function buildFallbackAsphaltCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(8087);
  ctx.fillStyle = '#333539';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1200; i++) {
    const shade = 38 + Math.floor(rng() * 52);
    ctx.fillStyle = `rgba(${shade},${shade},${shade},0.42)`;
    ctx.fillRect(rng() * size, rng() * size, 1 + rng() * 2, 1 + rng() * 2);
  }
  return c;
}

function buildFallbackTuffCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#7e7362';
  ctx.fillRect(0, 0, size, size);
  for (let r = 0; r < 12; r++) {
    for (let col = 0; col < 6; col++) {
      ctx.fillStyle = (r + col) % 3 === 0 ? '#91584a' : '#968f83';
      ctx.fillRect(col * 42 + ((r % 2) * 21), r * 21, 39, 18);
    }
  }
  return c;
}

function buildBlackYellowCurbCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(5519);

  // Authentic weathered KMC yellow & charcoal curbstone blocks with chipped asphalt dust
  ctx.fillStyle = '#c58f28';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#25272a';
  ctx.fillRect(128, 0, 128, 128);

  ctx.fillStyle = 'rgba(72,66,58,0.68)';
  ctx.fillRect(125, 0, 6, 128);
  ctx.fillRect(0, 0, 3, 128);
  for (let i = 0; i < 120; i++) {
    ctx.fillStyle = rng() > 0.45 ? 'rgba(162,146,120,0.32)' : 'rgba(24,20,16,0.28)';
    ctx.fillRect(rng() * 256, rng() * 128, 2 + rng() * 8, 2 + rng() * 8);
  }
  const grimeBot = ctx.createLinearGradient(0, 82, 0, 128);
  grimeBot.addColorStop(0, 'rgba(30,28,24,0)');
  grimeBot.addColorStop(1, 'rgba(30,28,24,0.45)');
  ctx.fillStyle = grimeBot;
  ctx.fillRect(0, 82, 256, 46);
  return c;
}

function buildWindowFacadeCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;

  // Dark weathered teak/aluminum frame
  ctx.fillStyle = '#261d17';
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = '#5a493a';
  ctx.lineWidth = 5;
  ctx.strokeRect(5, 5, size - 10, size - 10);

  // Recessed tinted glass panes with sky/street reflection
  for (const paneX of [16, 134]) {
    const g = ctx.createLinearGradient(paneX, 16, paneX + 106, size - 16);
    g.addColorStop(0, '#547084');
    g.addColorStop(0.45, '#253947');
    g.addColorStop(1, '#121b22');
    ctx.fillStyle = g;
    ctx.fillRect(paneX, 16, 106, size - 32);

    ctx.fillStyle = 'rgba(210, 186, 154, 0.14)';
    ctx.fillRect(paneX + 8, 22, 34, size - 44);
    ctx.fillStyle = 'rgba(255, 220, 172, 0.12)';
    ctx.beginPath();
    ctx.moveTo(paneX, 16);
    ctx.lineTo(paneX + 74, 16);
    ctx.lineTo(paneX + 18, 124);
    ctx.lineTo(paneX, 124);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = '#33281e';
  ctx.fillRect(122, 10, 12, size - 20);

  // Karachi wrought-iron burglar security bars
  ctx.fillStyle = '#14171a';
  for (let gx = 44; gx <= 220; gx += 34) {
    ctx.fillRect(gx, 14, 5, size - 28);
  }
  for (const gy of [72, 132, 190]) {
    ctx.fillRect(14, gy, size - 28, 5);
  }
  return c;
}

function buildStripedAwningCanvas(
  mainHex: string,
  stripeHex: string,
  seed: number,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(seed);

  ctx.fillStyle = mainHex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.fillStyle = stripeHex;
  for (let x = 0; x < 256; x += 48) {
    ctx.fillRect(x, 0, 20, 256);
  }

  // Sun fading, soot & monsoon drips across awning cloth
  for (let i = 0; i < 140; i++) {
    ctx.fillStyle = rng() > 0.45 ? 'rgba(176,158,132,0.2)' : 'rgba(20,16,12,0.22)';
    ctx.fillRect(rng() * 256, rng() * 256, 4 + rng() * 18, 4 + rng() * 16);
  }
  return c;
}

function buildTerracottaRoofCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(188902);

  ctx.fillStyle = '#7c3825';
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 22) {
    for (let x = 0; x < size; x += 18) {
      const v = 0.8 + rng() * 0.34;
      ctx.fillStyle = `rgb(${Math.round(142 * v)},${Math.round(66 * v)},${Math.round(44 * v)})`;
      ctx.fillRect(x + 1, y + 1, 16, 20);
      ctx.fillStyle = 'rgba(24,14,10,0.34)';
      ctx.fillRect(x, y + 18, 18, 4);
    }
  }
  return c;
}

function buildPalmFrondCanvas(): HTMLCanvasElement {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(9127);
  ctx.clearRect(0, 0, size, size);

  // Central woody fibrous rachis spine running bottom->top
  const spineGrad = ctx.createLinearGradient(size * 0.5, size, size * 0.5, 0);
  spineGrad.addColorStop(0, '#6e643b');
  spineGrad.addColorStop(1, '#4b6c30');
  ctx.fillStyle = spineGrad;
  ctx.beginPath();
  ctx.moveTo(size * 0.482, size);
  ctx.lineTo(size * 0.518, size);
  ctx.lineTo(size * 0.504, 18);
  ctx.lineTo(size * 0.496, 18);
  ctx.closePath();
  ctx.fill();

  // 34 individual tapered Phoenix dactylifera date palm leaflets per side
  const pairs = 34;
  for (let i = 0; i < pairs; i++) {
    const t = i / (pairs - 1);
    const y = size - 24 - t * (size - 52);
    const span = Math.sin(Math.pow(t, 0.72) * Math.PI * 0.92) * 215 + 24;
    for (const dir of [-1, 1] as const) {
      const tipX = size * 0.5 + dir * span;
      const tipY = y - 28 - t * 34 + (rng() - 0.5) * 14;
      const w = 11 - t * 4;
      const g = Math.round(92 + rng() * 32 - t * 14);
      const r = Math.round(54 + rng() * 22);
      const b = Math.round(36 + rng() * 14);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(size * 0.5, y + w * 0.5);
      ctx.quadraticCurveTo(size * 0.5 + dir * span * 0.5, y - 14, tipX, tipY);
      ctx.quadraticCurveTo(size * 0.5 + dir * span * 0.45, y - 2, size * 0.5, y - w * 0.5);
      ctx.closePath();
      ctx.fill();
    }
  }
  return c;
}

function buildPalmBarkCanvas(): HTMLCanvasElement {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const rng = makeRng(4411);

  ctx.fillStyle = '#4e3c2d';
  ctx.fillRect(0, 0, size, size);

  // Authentic diamond-patterned cut frond-base scales on Karachi date palms
  const rows = 14;
  const cols = 6;
  const rh = size / rows;
  const cw = size / cols;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * (cw * 0.5);
    for (let col = -1; col <= cols; col++) {
      const x = col * cw + off;
      const y = r * rh;
      const v = 0.82 + rng() * 0.34;
      ctx.fillStyle = `rgb(${Math.round(88 * v)},${Math.round(68 * v)},${Math.round(50 * v)})`;
      ctx.beginPath();
      ctx.moveTo(x + cw * 0.5, y);
      ctx.lineTo(x + cw - 2, y + rh * 0.5);
      ctx.lineTo(x + cw * 0.5, y + rh - 1);
      ctx.lineTo(x + 2, y + rh * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = 'rgba(26,18,12,0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  return c;
}

function buildTruckArtTrimCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#0f6a46';
  ctx.fillRect(0, 0, 256, 128);

  ctx.fillStyle = '#f5b71a';
  ctx.fillRect(0, 10, 256, 16);
  ctx.fillRect(0, 102, 256, 16);

  ctx.fillStyle = '#d8293b';
  ctx.fillRect(0, 32, 256, 64);

  for (let x = 16; x < 256; x += 32) {
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.moveTo(x, 40);
    ctx.lineTo(x + 12, 64);
    ctx.lineTo(x, 88);
    ctx.lineTo(x - 12, 64);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#0ea5e9';
    ctx.beginPath();
    ctx.arc(x, 64, 5, 0, Math.PI * 2);
    ctx.fill();
  }
  return c;
}

function buildLicensePlateCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 48;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#f4f4ef';
  ctx.fillRect(0, 0, 128, 48);
  ctx.fillStyle = '#145a32';
  ctx.fillRect(0, 0, 28, 48);
  ctx.strokeStyle = '#1c1d1f';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 124, 44);
  ctx.fillStyle = '#14171a';
  ctx.font = 'bold 20px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('KHI-482', 78, 25);
  return c;
}

function buildContactShadowCanvas(): HTMLCanvasElement {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 62);
  g.addColorStop(0.0, 'rgba(10, 10, 12, 0.85)');
  g.addColorStop(0.55, 'rgba(10, 10, 12, 0.48)');
  g.addColorStop(1.0, 'rgba(10, 10, 12, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return c;
}

function buildClockFaceCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#efe4ce';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = '#29221c';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(128, 128, 114, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(128, 128, 98, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
    ctx.lineWidth = i % 3 === 0 ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * 84, 128 + Math.sin(a) * 84);
    ctx.lineTo(128 + Math.cos(a) * 104, 128 + Math.sin(a) * 104);
    ctx.stroke();
  }
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#181411';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128 + Math.cos(0.75) * 58, 128 + Math.sin(0.75) * 58);
  ctx.stroke();

  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(128, 128);
  ctx.lineTo(128 + Math.cos(2.6) * 84, 128 + Math.sin(2.6) * 84);
  ctx.stroke();

  ctx.fillStyle = '#181411';
  ctx.beginPath();
  ctx.arc(128, 128, 7, 0, Math.PI * 2);
  ctx.fill();
  return c;
}

function buildShopSignCanvas(
  english: string,
  urdu: string,
  bgHex: string,
  accentHex: string,
  textHex: string,
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 512, 128);

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, 504, 120);
  ctx.fillStyle = accentHex;
  ctx.fillRect(10, 10, 14, 108);

  ctx.fillStyle = accentHex;
  ctx.font = 'bold 34px "Noto Nastaliq Urdu", "Noto Sans Arabic", Tahoma, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(urdu, 268, 42);

  ctx.fillStyle = textHex;
  ctx.font = 'bold 21px "Chakra Petch", "Segoe UI", Arial, sans-serif';
  ctx.fillText(english, 268, 92);

  const dust = ctx.createLinearGradient(0, 0, 0, 128);
  dust.addColorStop(0, 'rgba(205, 185, 155, 0.16)');
  dust.addColorStop(0.5, 'rgba(0,0,0,0)');
  dust.addColorStop(1, 'rgba(18, 14, 10, 0.28)');
  ctx.fillStyle = dust;
  ctx.fillRect(0, 0, 512, 128);
  return c;
}

export function createKarachiMaterialSet(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): KarachiMaterialSet {
  const maxAniso = isSoftwareGl ? 4 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();
  const ownedTextures: THREE.Texture[] = [];
  const ownedMaterials: THREE.Material[] = [];
  const nightHooks = new NightHookRegistry();

  const regTex = <T extends THREE.Texture>(tex: T): T => {
    tex.anisotropy = Math.min(8, maxAniso);
    ownedTextures.push(tex);
    return tex;
  };
  const regMat = <T extends THREE.Material>(mat: T): T => {
    ownedMaterials.push(mat);
    return mat;
  };

  const pbrReadyPromises: Promise<void>[] = [];

  /**
   * Loads genuine authored CC0 PBR texture sets (Diffuse + OpenGL Normal + Roughness + AO)
   * from /public/textures/karachi/<pack>/ rather than Sobel approximations.
   */
  const loadAuthoredPbrSet = (
    packBaseUrl: string,
    opts: {
      targets: { mat: THREE.MeshStandardMaterial; rx: number; ry: number }[];
      onLoaded?: (
        colorTex: THREE.Texture,
        normalTex: THREE.Texture,
        roughTex: THREE.Texture,
        aoTex: THREE.Texture,
      ) => void;
    },
  ): void => {
    const loadTex = (file: string, isColor: boolean): Promise<THREE.Texture | null> =>
      new Promise((resolve) => {
        const tex = regTex(
          loader.load(
            `${packBaseUrl}/${file}`,
            (loaded) => {
              loaded.wrapS = THREE.RepeatWrapping;
              loaded.wrapT = THREE.RepeatWrapping;
              loaded.anisotropy = Math.min(8, maxAniso);
              loaded.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
              loaded.channel = 0;
              loaded.needsUpdate = true;
              resolve(loaded);
            },
            undefined,
            () => resolve(null),
          ),
        );
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.channel = 0;
      });

    const p = Promise.all([
      loadTex('diff_1k.jpg', true),
      loadTex('nor_gl_1k.jpg', false),
      loadTex('rough_1k.jpg', false),
      loadTex('ao_1k.jpg', false),
    ]).then(([colorTex, normalTex, roughTex, aoTex]) => {
      if (!colorTex) return;
      for (const t of opts.targets) {
        t.mat.map =
          t.rx === 1 && t.ry === 1
            ? colorTex
            : cloneTexWithRepeat(colorTex, t.rx, t.ry, ownedTextures, maxAniso, true, 0);
        if (normalTex) {
          t.mat.normalMap =
            t.rx === 1 && t.ry === 1
              ? normalTex
              : cloneTexWithRepeat(normalTex, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        }
        if (roughTex) {
          t.mat.roughnessMap =
            t.rx === 1 && t.ry === 1
              ? roughTex
              : cloneTexWithRepeat(roughTex, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        }
        if (aoTex) {
          t.mat.aoMap =
            t.rx === 1 && t.ry === 1
              ? aoTex
              : cloneTexWithRepeat(aoTex, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
          t.mat.aoMapIntensity = 0.72;
        }
        t.mat.needsUpdate = true;
      }
      if (normalTex && roughTex && aoTex) {
        opts.onLoaded?.(colorTex, normalTex, roughTex, aoTex);
      }
    });
    pbrReadyPromises.push(p);
  };

  /**
   * Secondary prop material helper (corrugated shutters, wood, burlap, gunmetal wear)
   * using bundled detail sheets with Sobel normal synthesis.
   */
  const loadPhotoPbrSet = (
    url: string,
    opts: {
      normalStrength: number;
      roughMin: number;
      roughMax: number;
      invertRoughness?: boolean;
      applyRoughness?: boolean;
      targets: { mat: THREE.MeshStandardMaterial; rx: number; ry: number }[];
    },
  ): THREE.Texture => {
    const tex = regTex(
      loader.load(url, (loaded) => {
        const img = loaded.image as CanvasImageSource;
        const { normalCanvas, roughCanvas } = synthesizeNormalAndRoughness(
          img,
          opts.normalStrength,
          opts.roughMin,
          opts.roughMax,
          opts.invertRoughness ?? false,
        );
        const baseNormal = regTex(configureTex(normalCanvas, 1, 1, maxAniso, false));
        const baseRough = regTex(configureTex(roughCanvas, 1, 1, maxAniso, false));

        for (const t of opts.targets) {
          t.mat.map =
            t.rx === 1 && t.ry === 1
              ? loaded
              : cloneTexWithRepeat(loaded, t.rx, t.ry, ownedTextures, maxAniso, true);
          t.mat.normalMap =
            t.rx === 1 && t.ry === 1
              ? baseNormal
              : cloneTexWithRepeat(baseNormal, t.rx, t.ry, ownedTextures, maxAniso, false);
          if (opts.applyRoughness !== false) {
            t.mat.roughnessMap =
              t.rx === 1 && t.ry === 1
                ? baseRough
                : cloneTexWithRepeat(baseRough, t.rx, t.ry, ownedTextures, maxAniso, false);
          }
          t.mat.needsUpdate = true;
        }
      }),
    );
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  };

  // Immediate canvas fallbacks (replaced cleanly once CC0 1K PBR sets finish uploading)
  const fallbackAsphalt = regTex(configureTex(buildFallbackAsphaltCanvas(), 2, 2, maxAniso));
  const fallbackTuff = regTex(configureTex(buildFallbackTuffCanvas(), 2, 2, maxAniso));
  const fallbackStone = regTex(configureTex(buildFallbackPlasterCanvas([204, 180, 138], 1884), 2, 2, maxAniso));
  const curbTex = regTex(configureTex(buildBlackYellowCurbCanvas(), 1, 1, maxAniso));
  const terracottaTex = regTex(configureTex(buildTerracottaRoofCanvas(), 6, 3, maxAniso));
  const windowFacadeTex = regTex(configureTex(buildWindowFacadeCanvas(), 1, 1, maxAniso));
  const awningGreenTex = regTex(configureTex(buildStripedAwningCanvas('#194c30', '#c7c1b4', 701), 2, 1, maxAniso));
  const awningCrimsonTex = regTex(configureTex(buildStripedAwningCanvas('#7a2124', '#cfc4b2', 702), 2, 1, maxAniso));
  const awningBlueTex = regTex(configureTex(buildStripedAwningCanvas('#1c4068', '#c3cbd2', 703), 2, 1, maxAniso));
  const truckArtTex = regTex(configureTex(buildTruckArtTrimCanvas(), 1, 1, maxAniso));
  const licensePlateTex = regTex(configureTex(buildLicensePlateCanvas(), 1, 1, maxAniso));
  const contactShadowTex = regTex(configureTex(buildContactShadowCanvas(), 1, 1, maxAniso));
  const clockTex = regTex(configureTex(buildClockFaceCanvas(), 1, 1, maxAniso));
  const palmFrondTex = regTex(configureTex(buildPalmFrondCanvas(), 1, 1, maxAniso));
  const palmBarkTex = regTex(configureTex(buildPalmBarkCanvas(), 1, 3, maxAniso));

  // 1. Heritage Gizri Limestone & Red Agra Sandstone (CC0 PolyHaven large_sandstone_blocks + red_sandstone_wall)
  const limestoneGizri = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf0e5d1,
      map: fallbackStone,
      roughness: 0.92,
      metalness: 0.02,
      normalScale: new THREE.Vector2(1.15, 1.15),
      envMapIntensity: 0.42,
    }),
  );
  applyKarachiFacadeWeatheringShader(limestoneGizri, 'karachi_limestone_macro_v3', 0.24, 0.12, false);

  const sandstoneRed = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb97b64,
      map: fallbackStone,
      roughness: 0.92,
      metalness: 0.02,
      normalScale: new THREE.Vector2(1.2, 1.2),
      envMapIntensity: 0.38,
    }),
  );
  applyKarachiFacadeWeatheringShader(sandstoneRed, 'karachi_sandstone_macro_v3', 0.22, 0.14, false);

  loadAuthoredPbrSet('/textures/karachi/sandstone', {
    targets: [{ mat: limestoneGizri, rx: 3.0, ry: 2.2 }],
  });
  loadAuthoredPbrSet('/textures/karachi/red_sandstone', {
    targets: [{ mat: sandstoneRed, rx: 3.0, ry: 2.2 }],
  });

  // 2. Saddar Weathered Plaster Building Facades (CC0 PolyHaven damaged_plaster + Tint + World-Space Grime)
  const plasterDefs: Record<
    KarachiPlasterTone,
    { tint: number; fallbackRgb: [number, number, number]; seed: number }
  > = {
    cream: { tint: 0xf1e8d6, fallbackRgb: [216, 202, 176], seed: 101 },
    ochre: { tint: 0xd9b37a, fallbackRgb: [204, 160, 96], seed: 202 },
    mint: { tint: 0xa7c4b4, fallbackRgb: [156, 186, 168], seed: 303 },
    sandstone: { tint: 0xd09274, fallbackRgb: [188, 126, 86], seed: 404 },
    slate_grey: { tint: 0xa4acb8, fallbackRgb: [142, 148, 156], seed: 505 },
    terracotta: { tint: 0xc8886e, fallbackRgb: [178, 112, 88], seed: 606 },
  };

  const plasterMats = {} as Record<KarachiPlasterTone, THREE.MeshStandardMaterial>;
  const plasterTargets: { mat: THREE.MeshStandardMaterial; rx: number; ry: number }[] = [];
  for (const tone of Object.keys(plasterDefs) as KarachiPlasterTone[]) {
    const def = plasterDefs[tone];
    const fb = regTex(configureTex(buildFallbackPlasterCanvas(def.fallbackRgb, def.seed), 2, 2, maxAniso));
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        color: def.tint,
        map: fb,
        roughness: 0.94,
        metalness: 0.02,
        normalScale: new THREE.Vector2(1.1, 1.1),
        envMapIntensity: 0.34,
      }),
    );
    applyKarachiFacadeWeatheringShader(mat, `karachi_plaster_${tone}_v2`, 0.28, 0.16);
    plasterMats[tone] = mat;
    plasterTargets.push({ mat, rx: 1.5, ry: 1.5 });
  }
  loadAuthoredPbrSet('/textures/karachi/plaster', {
    targets: plasterTargets,
  });

  // 3. Asphalt Roads & KMC Tuff Sidewalks (CC0 PolyHaven asphalt_02 + brick_pavement_02 + Macro Weathering)
  let loadedAsphaltPhoto: {
    color: THREE.Texture;
    normal: THREE.Texture;
    rough: THREE.Texture;
    ao: THREE.Texture;
  } | null = null;
  const asphaltTargets: { mat: THREE.MeshStandardMaterial; rx: number; ry: number }[] = [];
  loadAuthoredPbrSet('/textures/karachi/asphalt', {
    targets: asphaltTargets,
    onLoaded: (color, normal, rough, ao) => {
      loadedAsphaltPhoto = { color, normal, rough, ao };
      for (const t of asphaltTargets) {
        t.mat.map = cloneTexWithRepeat(color, t.rx, t.ry, ownedTextures, maxAniso, true, 0);
        t.mat.normalMap = cloneTexWithRepeat(normal, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.roughnessMap = cloneTexWithRepeat(rough, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.aoMap = cloneTexWithRepeat(ao, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.aoMapIntensity = 0.72;
        t.mat.needsUpdate = true;
      }
    },
  });

  const asphaltCache = new Map<string, THREE.MeshStandardMaterial>();
  const getScaledAsphaltMat = (widthM: number, lengthM: number): THREE.MeshStandardMaterial => {
    const rx = Math.max(1, Math.round(widthM / 4.2));
    const ry = Math.max(1, Math.round(lengthM / 4.2));
    const key = `${rx}x${ry}`;
    const existing = asphaltCache.get(key);
    if (existing) return existing;
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0x8e9298,
        map: loadedAsphaltPhoto
          ? cloneTexWithRepeat(loadedAsphaltPhoto.color, rx, ry, ownedTextures, maxAniso, true, 0)
          : cloneTexWithRepeat(fallbackAsphalt, rx, ry, ownedTextures, maxAniso, true, 0),
        ...(loadedAsphaltPhoto
          ? {
              normalMap: cloneTexWithRepeat(loadedAsphaltPhoto.normal, rx, ry, ownedTextures, maxAniso, false, 0),
              roughnessMap: cloneTexWithRepeat(loadedAsphaltPhoto.rough, rx, ry, ownedTextures, maxAniso, false, 0),
              aoMap: cloneTexWithRepeat(loadedAsphaltPhoto.ao, rx, ry, ownedTextures, maxAniso, false, 0),
              aoMapIntensity: 0.72,
            }
          : {}),
        normalScale: new THREE.Vector2(1.2, 1.2),
        roughness: 0.94,
        metalness: 0.02,
        envMapIntensity: 0.36,
      }),
    );
    applyKarachiAsphaltMacroShader(mat);
    asphaltTargets.push({ mat, rx, ry });
    asphaltCache.set(key, mat);
    return mat;
  };

  let loadedTuffPhoto: {
    color: THREE.Texture;
    normal: THREE.Texture;
    rough: THREE.Texture;
    ao: THREE.Texture;
  } | null = null;
  const sidewalkTargets: { mat: THREE.MeshStandardMaterial; rx: number; ry: number }[] = [];
  loadAuthoredPbrSet('/textures/karachi/pavers', {
    targets: sidewalkTargets,
    onLoaded: (color, normal, rough, ao) => {
      loadedTuffPhoto = { color, normal, rough, ao };
      for (const t of sidewalkTargets) {
        t.mat.map = cloneTexWithRepeat(color, t.rx, t.ry, ownedTextures, maxAniso, true, 0);
        t.mat.normalMap = cloneTexWithRepeat(normal, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.roughnessMap = cloneTexWithRepeat(rough, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.aoMap = cloneTexWithRepeat(ao, t.rx, t.ry, ownedTextures, maxAniso, false, 0);
        t.mat.aoMapIntensity = 0.75;
        t.mat.needsUpdate = true;
      }
    },
  });

  const sidewalkCache = new Map<string, THREE.MeshStandardMaterial>();
  const getScaledSidewalkMat = (widthM: number, lengthM: number): THREE.MeshStandardMaterial => {
    const rx = Math.max(1, Math.round(widthM / 2.2));
    const ry = Math.max(1, Math.round(lengthM / 2.2));
    const key = `${rx}x${ry}`;
    const existing = sidewalkCache.get(key);
    if (existing) return existing;
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        color: 0xded5c8,
        map: loadedTuffPhoto
          ? cloneTexWithRepeat(loadedTuffPhoto.color, rx, ry, ownedTextures, maxAniso, true, 0)
          : cloneTexWithRepeat(fallbackTuff, rx, ry, ownedTextures, maxAniso, true, 0),
        ...(loadedTuffPhoto
          ? {
              normalMap: cloneTexWithRepeat(loadedTuffPhoto.normal, rx, ry, ownedTextures, maxAniso, false, 0),
              roughnessMap: cloneTexWithRepeat(loadedTuffPhoto.rough, rx, ry, ownedTextures, maxAniso, false, 0),
              aoMap: cloneTexWithRepeat(loadedTuffPhoto.ao, rx, ry, ownedTextures, maxAniso, false, 0),
              aoMapIntensity: 0.75,
            }
          : {}),
        normalScale: new THREE.Vector2(1.15, 1.15),
        roughness: 0.92,
        metalness: 0.02,
        envMapIntensity: 0.36,
      }),
    );
    applyKarachiAsphaltMacroShader(mat);
    sidewalkTargets.push({ mat, rx, ry });
    sidewalkCache.set(key, mat);
    return mat;
  };

  const curbCache = new Map<number, THREE.MeshStandardMaterial>();
  const getScaledCurbMat = (lengthM: number): THREE.MeshStandardMaterial => {
    const rx = Math.max(1, Math.round(lengthM / 2.0));
    const existing = curbCache.get(rx);
    if (existing) return existing;
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        map: cloneTexWithRepeat(curbTex, 1, rx, ownedTextures, maxAniso, true),
        roughness: 0.9,
        metalness: 0.03,
        envMapIntensity: 0.35,
      }),
    );
    curbCache.set(rx, mat);
    return mat;
  };

  const karachiAsphalt = getScaledAsphaltMat(12, 30);
  const karachiSidewalk = getScaledSidewalkMat(6, 20);
  const karachiCurbMat = getScaledCurbMat(12);

  // 4. Photographic Concrete Courtyard, Corrugated Steel Shutters, Wood, Burlap Sandbags & Ironwork
  const courtyardStone = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xc2b6a4,
      map: fallbackStone,
      roughness: 0.9,
      metalness: 0.03,
      normalScale: new THREE.Vector2(1.35, 1.35),
      envMapIntensity: 0.36,
    }),
  );
  const karachiDustApMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9c8e78,
      map: fallbackStone,
      roughness: 0.96,
      metalness: 0.01,
      envMapIntensity: 0.28,
    }),
  );
  loadPhotoPbrSet('/src/assets/images/tex_concrete_wall_1795014696790.jpg', {
    normalStrength: 2.8,
    roughMin: 0.8,
    roughMax: 0.97,
    targets: [
      { mat: courtyardStone, rx: 4, ry: 4 },
      { mat: karachiDustApMat, rx: 28, ry: 28 },
    ],
  });

  const shutterCorrugated = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x7c8a98,
      roughness: 0.56,
      metalness: 0.48,
      normalScale: new THREE.Vector2(1.75, 1.75),
      envMapIntensity: 0.72,
    }),
  );
  const shutterRust = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x8d5e48,
      roughness: 0.72,
      metalness: 0.34,
      normalScale: new THREE.Vector2(1.75, 1.75),
      envMapIntensity: 0.54,
    }),
  );
  loadPhotoPbrSet('/src/assets/images/tex_corrugated_steel_1795014697014.jpg', {
    normalStrength: 2.4,
    roughMin: 0.58,
    roughMax: 0.88,
    targets: [
      { mat: shutterCorrugated, rx: 1, ry: 1 },
      { mat: shutterRust, rx: 1, ry: 1 },
    ],
  });

  const karachiWood = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x9d7350,
      roughness: 0.84,
      metalness: 0.04,
      normalScale: new THREE.Vector2(1.4, 1.4),
      envMapIntensity: 0.36,
    }),
  );
  loadPhotoPbrSet('/src/assets/images/tex_wood_crate_1795325467915.jpg', {
    normalStrength: 2.4,
    roughMin: 0.72,
    roughMax: 0.92,
    targets: [{ mat: karachiWood, rx: 1, ry: 1 }],
  });

  const sandbagMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xcbb692,
      roughness: 0.94,
      metalness: 0.02,
      normalScale: new THREE.Vector2(1.6, 1.6),
      envMapIntensity: 0.28,
    }),
  );
  loadPhotoPbrSet('/src/assets/images/tex_sandbag_burlap_1795325468113.jpg', {
    normalStrength: 2.6,
    roughMin: 0.84,
    roughMax: 0.98,
    targets: [{ mat: sandbagMat, rx: 2, ry: 2 }],
  });

  const wroughtIron = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x35393f,
      roughness: 0.56,
      metalness: 0.68,
      normalScale: new THREE.Vector2(1.1, 1.1),
      envMapIntensity: 0.62,
    }),
  );
  const acBodyMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xb8b2a6,
      roughness: 0.68,
      metalness: 0.22,
      normalScale: new THREE.Vector2(1.0, 1.0),
      envMapIntensity: 0.45,
    }),
  );
  loadPhotoPbrSet('/src/assets/images/tex_gunmetal_wear_1795325467910.jpg', {
    normalStrength: 1.9,
    roughMin: 0.5,
    roughMax: 0.84,
    targets: [
      { mat: wroughtIron, rx: 1, ry: 1 },
      { mat: acBodyMat, rx: 1, ry: 1 },
    ],
  });

  // 5. Bilingual Urdu + English Signage & Night Hooks
  const signMatsByCategory = {} as Record<ShopCategory, THREE.MeshStandardMaterial>;
  for (const sign of KARACHI_SHOP_SIGNS) {
    const tex = regTex(
      configureTex(
        buildShopSignCanvas(sign.english, sign.urdu, sign.bgHex, sign.accentHex, sign.textHex),
        1,
        1,
        maxAniso,
      ),
    );
    const mat = regMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.08,
        roughness: 0.46,
        metalness: 0.14,
      }),
    );
    nightHooks.registerEmissive({
      material: mat,
      dayIntensity: 0.08,
      nightIntensity: 0.78,
    });
    signMatsByCategory[sign.category] = mat;
  }

  const clockFaceMat = regMat(
    new THREE.MeshStandardMaterial({
      map: clockTex,
      emissiveMap: clockTex,
      emissive: new THREE.Color(0xffe6b3),
      emissiveIntensity: 0.15,
      roughness: 0.44,
      metalness: 0.05,
    }),
  );
  nightHooks.registerEmissive({
    material: clockFaceMat,
    dayIntensity: 0.15,
    nightIntensity: 1.05,
  });

  const streetLampGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xffe4b5,
      emissive: 0xffb347,
      emissiveIntensity: 0.14,
      roughness: 0.3,
    }),
  );
  nightHooks.registerEmissive({
    material: streetLampGlowMat,
    dayIntensity: 0.14,
    nightIntensity: 1.8,
  });

  const shopInteriorGlowMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0x2a231c,
      emissive: 0xffc878,
      emissiveIntensity: 0.1,
      roughness: 0.78,
    }),
  );
  nightHooks.registerEmissive({
    material: shopInteriorGlowMat,
    dayIntensity: 0.1,
    nightIntensity: 1.25,
  });

  const vehicleHeadlightMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      emissive: 0xfff0c2,
      emissiveIntensity: 0.1,
      roughness: 0.16,
      metalness: 0.25,
    }),
  );
  nightHooks.registerEmissive({
    material: vehicleHeadlightMat,
    dayIntensity: 0.1,
    nightIntensity: 1.65,
  });

  const vehicleTaillightMat = regMat(
    new THREE.MeshStandardMaterial({
      color: 0xa61c1c,
      emissive: 0xef4444,
      emissiveIntensity: 0.1,
      roughness: 0.22,
    }),
  );
  nightHooks.registerEmissive({
    material: vehicleTaillightMat,
    dayIntensity: 0.1,
    nightIntensity: 1.15,
  });

  // 6. Sculpted Clearcoat Automotive & Botanical Materials
  const makeCarPaint = (colorHex: number, roughness = 0.32, metalness = 0.45, clearcoat = 0.72) =>
    regMat(
      new THREE.MeshPhysicalMaterial({
        color: colorHex,
        roughness,
        metalness,
        clearcoat,
        clearcoatRoughness: 0.24,
        envMapIntensity: 0.85,
      }),
    );

  return {
    sandstoneRed,
    limestoneGizri,
    courtyardStone,
    terracottaRoofMat: regMat(
      new THREE.MeshStandardMaterial({
        map: terracottaTex,
        roughness: 0.86,
        metalness: 0.04,
      }),
    ),
    karachiAsphalt,
    karachiSidewalk,
    karachiCurbMat,
    karachiDustApMat,
    shutterCorrugated,
    shutterRust,
    wroughtIron,
    karachiWood,
    sandbagMat,
    acBodyMat,
    chromeTrimMat: regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd4dae0,
        roughness: 0.18,
        metalness: 0.92,
        clearcoat: 0.35,
        envMapIntensity: 1.15,
      }),
    ),
    darkRubberMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x202226,
        roughness: 0.86,
        metalness: 0.06,
      }),
    ),
    licensePlateMat: regMat(
      new THREE.MeshStandardMaterial({
        map: licensePlateTex,
        roughness: 0.45,
        metalness: 0.12,
      }),
    ),
    contactShadowMat: regMat(
      new THREE.MeshBasicMaterial({
        map: contactShadowTex,
        transparent: true,
        opacity: 0.56,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    ),
    windowGlassDark: regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x162430,
        roughness: 0.1,
        metalness: 0.22,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        envMapIntensity: 1.45,
      }),
    ),
    windowFacadeMat: regMat(
      new THREE.MeshStandardMaterial({
        map: windowFacadeTex,
        roughness: 0.22,
        metalness: 0.3,
        envMapIntensity: 1.25,
      }),
    ),
    awningGreen: regMat(
      new THREE.MeshStandardMaterial({
        map: awningGreenTex,
        roughness: 0.94,
        metalness: 0.02,
      }),
    ),
    awningCrimson: regMat(
      new THREE.MeshStandardMaterial({
        map: awningCrimsonTex,
        roughness: 0.94,
        metalness: 0.02,
      }),
    ),
    awningBlue: regMat(
      new THREE.MeshStandardMaterial({
        map: awningBlueTex,
        roughness: 0.94,
        metalness: 0.02,
      }),
    ),
    waterTankBlue: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x1d588a,
        roughness: 0.48,
        metalness: 0.08,
      }),
    ),
    waterTankBlack: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x212429,
        roughness: 0.58,
        metalness: 0.12,
      }),
    ),
    parkFoliageMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x395c31,
        roughness: 0.88,
        metalness: 0.02,
      }),
    ),
    palmBarkMat: regMat(
      new THREE.MeshStandardMaterial({
        map: palmBarkTex,
        bumpMap: palmBarkTex,
        bumpScale: 0.055,
        roughness: 0.94,
        metalness: 0.02,
      }),
    ),
    palmFrondMat: regMat(
      new THREE.MeshStandardMaterial({
        map: palmFrondTex,
        alphaTest: 0.35,
        roughness: 0.82,
        metalness: 0.03,
        side: THREE.DoubleSide,
      }),
    ),
    parkGrassMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x4b6438,
        roughness: 0.95,
        metalness: 0.01,
      }),
    ),
    clockFaceMat,
    streetLampGlowMat,
    shopInteriorGlowMat,
    truckArtTrimMat: regMat(
      new THREE.MeshStandardMaterial({
        map: truckArtTex,
        roughness: 0.44,
        metalness: 0.18,
      }),
    ),
    rickshawGreenMat: makeCarPaint(0x165e32, 0.3, 0.48, 0.78),
    rickshawYellowMat: makeCarPaint(0xdba522, 0.58, 0.08, 0.15),
    vehicleWhiteMat: makeCarPaint(0xdcd9d0, 0.34, 0.38, 0.7),
    vehicleSilverMat: makeCarPaint(0xa3aab2, 0.28, 0.62, 0.82),
    vehicleBlueMat: makeCarPaint(0x23466c, 0.34, 0.44, 0.75),
    vehicleMaroonMat: makeCarPaint(0x5e1e24, 0.34, 0.42, 0.75),
    vehicleTireMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x1a1c1f,
        roughness: 0.88,
        metalness: 0.05,
      }),
    ),
    vehicleHeadlightMat,
    vehicleTaillightMat,
    chaiTileMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xc2b7a6,
        map: fallbackTuff,
        roughness: 0.62,
        metalness: 0.04,
      }),
    ),
    interiorPlasterMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xdfd4bf,
        map: fallbackStone,
        roughness: 0.9,
        metalness: 0.02,
      }),
    ),
    interiorCeilingMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0xbeb5a6,
        roughness: 0.92,
        metalness: 0.02,
      }),
    ),
    interiorCounterStoneMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x3b444b,
        roughness: 0.38,
        metalness: 0.14,
      }),
    ),
    glassTranslucentMat: regMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x8fb0c4,
        transparent: true,
        opacity: 0.36,
        roughness: 0.08,
        metalness: 0.12,
        reflectivity: 0.85,
        depthWrite: false,
      }),
    ),
    neemCanopyMat: regMat(
      new THREE.MeshStandardMaterial({
        color: 0x36522e,
        roughness: 0.88,
        metalness: 0.02,
      }),
    ),
    plasterMats,
    signMatsByCategory,
    getScaledAsphaltMat,
    getScaledSidewalkMat,
    getScaledCurbMat,
    nightHooks,
    readyPromise: Promise.all(pbrReadyPromises).then(() => undefined),
    dispose: () => {
      for (const tex of ownedTextures) tex.dispose();
      for (const mat of ownedMaterials) mat.dispose();
    },
  };
}
