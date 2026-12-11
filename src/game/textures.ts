import * as THREE from 'three';
import { resolveOptionalPublicAsset } from './duskAtmosphere';

export interface MaterialLibrary {
  asphalt: THREE.MeshStandardMaterial;
  concrete: THREE.MeshStandardMaterial;
  concreteTrim: THREE.MeshStandardMaterial;
  warehouseConcrete: THREE.MeshStandardMaterial;
  warehouseFloor: THREE.MeshStandardMaterial;
  warehouseCorrugated: THREE.MeshStandardMaterial;
  warehouseDado: THREE.MeshStandardMaterial;
  hazardConcrete: THREE.MeshStandardMaterial;
  safetyOrangeBeam: THREE.MeshStandardMaterial;
  steelContainerSlate: THREE.MeshStandardMaterial;
  steelContainerRust: THREE.MeshStandardMaterial;
  steelContainerOlive: THREE.MeshStandardMaterial;
  steelStructural: THREE.MeshStandardMaterial;
  steelGrate: THREE.MeshStandardMaterial;
  gunMetal: THREE.MeshPhysicalMaterial;
  gunMetalDark: THREE.MeshPhysicalMaterial;
  boltSteel: THREE.MeshPhysicalMaterial;
  polymer: THREE.MeshStandardMaterial;
  polymerKnurled: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  shotgunShellRed: THREE.MeshStandardMaterial;
  woodCrate: THREE.MeshStandardMaterial;
  glass: THREE.MeshPhysicalMaterial;
  opticGlass: THREE.MeshPhysicalMaterial;
  hazardDrum: THREE.MeshStandardMaterial;
  sandbag: THREE.MeshStandardMaterial;
  terrainDirt: THREE.MeshStandardMaterial;
  tireRubber: THREE.MeshStandardMaterial;
  vehicleArmor: THREE.MeshStandardMaterial;
  headlightGlow: THREE.MeshStandardMaterial;
  beaconGlow: THREE.MeshStandardMaterial;
  amberLampGlow: THREE.MeshStandardMaterial;
  coolSecurityGlow: THREE.MeshStandardMaterial;
  reticleRed: THREE.MeshBasicMaterial;
  holoReticleMat: THREE.MeshBasicMaterial;
  dotReticleMat: THREE.MeshBasicMaterial;
  camoPlayer: THREE.MeshPhysicalMaterial;
  camoRifleman: THREE.MeshPhysicalMaterial;
  camoRusher: THREE.MeshPhysicalMaterial;
  camoHeavy: THREE.MeshPhysicalMaterial;
  pantsPlayer: THREE.MeshPhysicalMaterial;
  pantsEnemy: THREE.MeshPhysicalMaterial;
  kevlarGear: THREE.MeshPhysicalMaterial;
  gloveFabric: THREE.MeshPhysicalMaterial;
  watchScreen: THREE.MeshStandardMaterial;
  foliageTuft: THREE.MeshStandardMaterial;
  treeBark: THREE.MeshStandardMaterial;
  pineFoliage: THREE.MeshStandardMaterial;
  lightBeamMat: THREE.MeshBasicMaterial;
  skylightShaftMat: THREE.MeshBasicMaterial;
  muzzleFlashMat: THREE.MeshBasicMaterial;
  contactShadow: THREE.MeshBasicMaterial;
  smokeSprite: THREE.Texture;
  particleSprite: THREE.Texture;
  bulletHoleMat: THREE.MeshBasicMaterial;
  bloodDecalMat: THREE.MeshBasicMaterial;
  puddleMat: THREE.MeshPhysicalMaterial;
  oilStainMat: THREE.MeshStandardMaterial;
  asphaltCrackMat: THREE.MeshStandardMaterial;
  signageAtlasMat: THREE.MeshStandardMaterial;
  cliffRock: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function makeNoiseCanvas(size: number, contrast = 32, base = 128, streaks = false): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let y = 0; y < size; y++) {
    const rowJitter = streaks ? (rand() - 0.5) * contrast * 0.85 : 0;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const v = Math.max(0, Math.min(255, base + (rand() - 0.5) * contrast + rowJitter));
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Generates tangent-space Normal Map + Roughness Map via 3x3 Sobel filter from a loaded photo texture.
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

function makeAsphaltRoughnessMap(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  // Damp weathered aggregate asphalt base (~0.84 roughness = 214)
  ctx.fillStyle = 'rgb(214,214,214)';
  ctx.fillRect(0, 0, size, size);

  let seed = 4099;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 176 + Math.floor(rand() * 68);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Broad, organic damp patches & longitudinal tire-track sheen bands (no polka-dot circles)
  for (let p = 0; p < 14; p++) {
    const px = rand() * size;
    const py = rand() * size;
    const rx = 55 + rand() * 110;
    const ry = 28 + rand() * 65;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate((rand() - 0.5) * 0.9);
    ctx.scale(1, ry / rx);
    const grad = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    grad.addColorStop(0, 'rgba(54,54,54,0.82)');
    grad.addColorStop(0.55, 'rgba(110,110,110,0.45)');
    grad.addColorStop(1, 'rgba(214,214,214,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2.5, 2.5);
  return tex;
}

function makeDiamondPlateTexture(): { color: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const cColor = document.createElement('canvas');
  cColor.width = size;
  cColor.height = size;
  const ctxC = cColor.getContext('2d')!;

  const cBump = document.createElement('canvas');
  cBump.width = size;
  cBump.height = size;
  const ctxB = cBump.getContext('2d')!;

  ctxC.fillStyle = '#2d333c';
  ctxC.fillRect(0, 0, size, size);
  ctxB.fillStyle = '#555555';
  ctxB.fillRect(0, 0, size, size);

  const step = 32;
  for (let y = 0; y < size; y += step) {
    for (let x = 0; x < size; x += step) {
      const flip = ((x / step + y / step) % 2) === 0;
      const cx = x + step * 0.5;
      const cy = y + step * 0.5;
      for (const [ctx, col] of [
        [ctxC, '#4e5866'],
        [ctxB, '#e6e6e6'],
      ] as [CanvasRenderingContext2D, string][]) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(flip ? Math.PI * 0.25 : -Math.PI * 0.25);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(0, 0, 10, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  const color = new THREE.CanvasTexture(cColor);
  color.colorSpace = THREE.SRGBColorSpace;
  color.wrapS = THREE.RepeatWrapping;
  color.wrapT = THREE.RepeatWrapping;
  color.repeat.set(3, 3);

  const bump = new THREE.CanvasTexture(cBump);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(3, 3);

  return { color, bump };
}

function makeHazardConcreteTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4f555e';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#b87f16';
  ctx.fillRect(0, size - 78, size, 78);
  ctx.fillStyle = '#16181c';
  for (let x = -size; x < size * 2; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, size - 78);
    ctx.lineTo(x + 20, size - 78);
    ctx.lineTo(x - 16, size);
    ctx.lineTo(x - 36, size);
    ctx.closePath();
    ctx.fill();
  }

  let seed = 771;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1800; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(10,12,15,0.2)';
    ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 3, 2 + rand() * 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeKnurlBumpTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#686868';
  ctx.fillRect(0, 0, size, size);

  // Fine tactical polymer micro-stippling + subtle grip ribbing
  let seed = 8821;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.8 + rand() * 1.4;
    const v = 55 + Math.floor(rand() * 145);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = 'rgba(210,210,210,0.22)';
  ctx.lineWidth = 1;
  for (let y = 0; y < size; y += 8) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  return tex;
}

function makeHoloReticleTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;

  // Soft outer emitter glow
  const glow = ctx.createRadialGradient(c, c, 2, c, c, 44);
  glow.addColorStop(0, 'rgba(255, 70, 50, 0.35)');
  glow.addColorStop(0.55, 'rgba(255, 50, 35, 0.14)');
  glow.addColorStop(1, 'rgba(255, 40, 20, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  // EOTech 65-MOA segmented ring + 4 cardinal ticks
  ctx.strokeStyle = 'rgba(255, 68, 52, 0.96)';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(c, c, 32, 0, Math.PI * 2);
  ctx.stroke();

  for (const ang of [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5]) {
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(ang) * 24, c + Math.sin(ang) * 24);
    ctx.lineTo(c + Math.cos(ang) * 40, c + Math.sin(ang) * 40);
    ctx.stroke();
  }

  // Crisp 1-MOA center dot
  ctx.fillStyle = 'rgba(255, 220, 200, 1)';
  ctx.beginPath();
  ctx.arc(c, c, 3.2, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeDotReticleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  const grad = ctx.createRadialGradient(c, c, 1, c, c, 24);
  grad.addColorStop(0, 'rgba(255, 235, 220, 1)');
  grad.addColorStop(0.22, 'rgba(255, 65, 45, 0.96)');
  grad.addColorStop(0.55, 'rgba(255, 45, 30, 0.28)');
  grad.addColorStop(1, 'rgba(255, 30, 20, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeHazardDrumTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#7c1c17';
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#c48615';
  ctx.fillRect(0, 96, size, 52);
  ctx.fillStyle = '#15171a';
  for (let x = -size; x < size * 2; x += 36) {
    ctx.beginPath();
    ctx.moveTo(x, 96);
    ctx.lineTo(x + 18, 96);
    ctx.lineTo(x - 10, 148);
    ctx.lineTo(x - 28, 148);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(12, 10, 9, 0.38)';
  ctx.fillRect(0, 0, size, 34);
  ctx.fillRect(0, size - 36, size, 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeMuzzleFlashTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const cx = size / 2;
  const cy = size / 2;

  const core = ctx.createRadialGradient(cx, cy, 2, cx, cy, 96);
  core.addColorStop(0, 'rgba(255,255,245,1)');
  core.addColorStop(0.22, 'rgba(255,212,115,0.95)');
  core.addColorStop(0.55, 'rgba(255,120,32,0.45)');
  core.addColorStop(1, 'rgba(255,80,10,0)');
  ctx.fillStyle = core;
  ctx.fillRect(0, 0, size, size);

  for (let a = 0; a < 4; a++) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((a * Math.PI) / 2 + Math.PI * 0.25);
    const spike = ctx.createLinearGradient(-115, 0, 115, 0);
    spike.addColorStop(0, 'rgba(255,140,30,0)');
    spike.addColorStop(0.35, 'rgba(255,195,90,0.85)');
    spike.addColorStop(0.5, 'rgba(255,255,235,1)');
    spike.addColorStop(0.65, 'rgba(255,195,90,0.85)');
    spike.addColorStop(1, 'rgba(255,140,30,0)');
    ctx.fillStyle = spike;
    ctx.beginPath();
    ctx.ellipse(0, 0, 118, 13, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLightBeamTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0, 'rgba(255,216,155,0.28)');
  grad.addColorStop(0.45, 'rgba(255,195,120,0.11)');
  grad.addColorStop(1, 'rgba(255,180,105,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.85)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.42)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(canvas);
}

function makeSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const c = size / 2;
  const lobes: [number, number, number, number][] = [
    [0, 0, 56, 0.72],
    [-14, -10, 42, 0.48],
    [16, -8, 38, 0.44],
    [-10, 15, 40, 0.42],
    [14, 14, 36, 0.38],
  ];
  for (const [ox, oy, rad, alpha] of lobes) {
    const grad = ctx.createRadialGradient(c + ox, c + oy, 3, c + ox, c + oy, rad);
    grad.addColorStop(0, `rgba(235,239,244,${alpha})`);
    grad.addColorStop(0.45, `rgba(195,202,210,${(alpha * 0.54).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(145,150,158,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(c + ox, c + oy, rad, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBulletHoleTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 28);
  grad.addColorStop(0, 'rgba(8,9,11,0.98)');
  grad.addColorStop(0.28, 'rgba(20,21,24,0.86)');
  grad.addColorStop(0.62, 'rgba(40,42,46,0.34)');
  grad.addColorStop(1, 'rgba(40,42,46,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = 'rgba(12,13,15,0.65)';
  ctx.lineWidth = 1.4;
  for (let i = 0; i < 8; i++) {
    const ang = (i / 8) * Math.PI * 2 + (i % 2) * 0.22;
    ctx.beginPath();
    ctx.moveTo(32 + Math.cos(ang) * 5, 32 + Math.sin(ang) * 5);
    ctx.lineTo(32 + Math.cos(ang) * (17 + (i % 3) * 3), 32 + Math.sin(ang) * (17 + (i % 3) * 3));
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeParticleSoftTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const c = size * 0.5;

  const grad = ctx.createRadialGradient(c, c, 2, c, c, 58);
  grad.addColorStop(0.0, 'rgba(255,255,255,1.0)');
  grad.addColorStop(0.28, 'rgba(255,252,248,0.88)');
  grad.addColorStop(0.62, 'rgba(240,242,246,0.34)');
  grad.addColorStop(1.0, 'rgba(220,225,232,0.0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(c, c, 58, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeBloodSplatterTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const c = size * 0.5;

  let seed = 6217;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Central irregular dark crimson impact blotch
  const core = ctx.createRadialGradient(c, c, 4, c, c, 34);
  core.addColorStop(0.0, 'rgba(72, 6, 8, 0.94)');
  core.addColorStop(0.55, 'rgba(98, 10, 12, 0.78)');
  core.addColorStop(1.0, 'rgba(98, 10, 12, 0.0)');
  ctx.fillStyle = core;
  ctx.beginPath();
  ctx.arc(c, c, 34, 0, Math.PI * 2);
  ctx.fill();

  // Radial streaks & satellite mist droplets
  for (let i = 0; i < 22; i++) {
    const ang = (i / 22) * Math.PI * 2 + (rand() - 0.5) * 0.32;
    const dist = 16 + rand() * 34;
    const dx = c + Math.cos(ang) * dist;
    const dy = c + Math.sin(ang) * dist;
    const rx = 5 + rand() * 9;
    const ry = 2.5 + rand() * 4.5;
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(ang);
    const drop = ctx.createRadialGradient(0, 0, 1, 0, 0, rx);
    drop.addColorStop(0.0, 'rgba(78, 8, 10, 0.85)');
    drop.addColorStop(0.6, 'rgba(96, 12, 14, 0.42)');
    drop.addColorStop(1.0, 'rgba(96, 12, 14, 0.0)');
    ctx.fillStyle = drop;
    ctx.scale(1, ry / rx);
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeSignageAtlasTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const panels: {
    col: number;
    row: number;
    bg: string;
    accent: string;
    header: string;
    sub: string;
    textCol: string;
  }[] = [
    {
      col: 0,
      row: 0,
      bg: '#242a31',
      accent: '#d6901c',
      header: 'BAY 01 // RECEIVING',
      sub: 'SECTOR 09 LOGISTICS',
      textCol: '#e4e8ec',
    },
    {
      col: 1,
      row: 0,
      bg: '#232930',
      accent: '#c28218',
      header: 'BAY 02 // NORTH GATE',
      sub: 'HELIPAD ACCESS CORRIDOR',
      textCol: '#dfe5ea',
    },
    {
      col: 0,
      row: 1,
      bg: '#1c242c',
      accent: '#38bdf8',
      header: 'COMMS RELAY',
      sub: 'AUTHORIZED PERSONNEL ONLY',
      textCol: '#dbeafe',
    },
    {
      col: 1,
      row: 1,
      bg: '#b87c16',
      accent: '#181a1f',
      header: 'CAUTION // DIESEL',
      sub: 'HIGH VOLTAGE SWITCHGEAR',
      textCol: '#141619',
    },
  ];

  const half = size / 2;
  for (const p of panels) {
    const x0 = p.col * half;
    const y0 = p.row * half;
    ctx.fillStyle = p.bg;
    ctx.fillRect(x0, y0, half, half);

    // Outer steel plate border & mounting bolts
    ctx.strokeStyle = '#14171c';
    ctx.lineWidth = 6;
    ctx.strokeRect(x0 + 6, y0 + 6, half - 12, half - 12);

    ctx.fillStyle = p.accent;
    ctx.fillRect(x0 + 12, y0 + 18, half - 24, 22);
    ctx.fillRect(x0 + 12, y0 + half - 40, half - 24, 22);

    if (p.col === 1 && p.row === 1) {
      // Diagonal hazard stripes on top bar
      ctx.fillStyle = '#d4901a';
      for (let hx = x0 - 24; hx < x0 + half; hx += 28) {
        ctx.beginPath();
        ctx.moveTo(hx, y0 + 18);
        ctx.lineTo(hx + 14, y0 + 18);
        ctx.lineTo(hx + 4, y0 + 40);
        ctx.lineTo(hx - 10, y0 + 40);
        ctx.closePath();
        ctx.fill();
      }
    }

    ctx.fillStyle = p.textCol;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 21px sans-serif';
    ctx.fillText(p.header, x0 + half * 0.5, y0 + half * 0.44);
    ctx.font = 'bold 14px monospace';
    ctx.fillText(p.sub, x0 + half * 0.5, y0 + half * 0.62);

    ctx.fillStyle = '#5c6672';
    for (const [bx, by] of [
      [x0 + 16, y0 + 16],
      [x0 + half - 16, y0 + 16],
      [x0 + 16, y0 + half - 16],
      [x0 + half - 16, y0 + half - 16],
    ]) {
      ctx.beginPath();
      ctx.arc(bx, by, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

function makeProceduralAsphaltAlbedo(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#3c4047';
  ctx.fillRect(0, 0, size, size);

  let seed = 5511;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 9000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 42 + Math.floor(rand() * 44);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 1 + rand() * 2, 1 + rand() * 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(20, 20);
  return tex;
}

function makePuddleMaskTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, size, size);

  const cx = size * 0.5;
  const cy = size * 0.5;
  const lobes: [number, number, number, number][] = [
    [0, 0, 86, 56],
    [-36, -16, 54, 40],
    [40, 12, 50, 34],
    [-14, 24, 46, 30],
    [22, -22, 38, 26],
  ];
  for (const [ox, oy, rx, ry] of lobes) {
    ctx.save();
    ctx.translate(cx + ox, cy + oy);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0.0, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.45, 'rgba(210,210,210,0.62)');
    g.addColorStop(0.78, 'rgba(110,110,110,0.22)');
    g.addColorStop(1.0, 'rgba(0,0,0,0.0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  return new THREE.CanvasTexture(canvas);
}

function makeOilStainTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;
  for (const [ox, oy, r, col] of [
    [0, 0, 92, 'rgba(14,16,20,0.78)'],
    [-22, 16, 56, 'rgba(22,20,28,0.58)'],
    [28, -14, 48, 'rgba(18,24,30,0.52)'],
  ] as [number, number, number, string][]) {
    const g = ctx.createRadialGradient(cx + ox, cy + oy, 4, cx + ox, cy + oy, r);
    g.addColorStop(0, col);
    g.addColorStop(0.6, 'rgba(14,16,20,0.34)');
    g.addColorStop(1, 'rgba(14,16,20,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx + ox, cy + oy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeAsphaltCrackTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 9941;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  ctx.strokeStyle = 'rgba(12,14,17,0.76)';
  ctx.lineCap = 'round';
  for (let b = 0; b < 5; b++) {
    let x = 36 + rand() * 184;
    let y = 36 + rand() * 184;
    let ang = rand() * Math.PI * 2;
    ctx.lineWidth = 1.6 + rand() * 1.4;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      ang += (rand() - 0.5) * 0.9;
      x += Math.cos(ang) * (12 + rand() * 14);
      y += Math.sin(ang) * (12 + rand() * 14);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createMaterialLibrary(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): MaterialLibrary {
  const maxAniso = isSoftwareGl ? 1 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader();

  const texturesToDispose: THREE.Texture[] = [];
  const materialsToDispose: THREE.Material[] = [];

  const regTex = <T extends THREE.Texture>(tex: T): T => {
    tex.anisotropy = maxAniso;
    texturesToDispose.push(tex);
    return tex;
  };

  const loadPbrScan = (
    url: string,
    repeatX: number,
    repeatY: number,
    opts?: {
      normalStrength?: number;
      roughMin?: number;
      roughMax?: number;
      invertRoughness?: boolean;
      normalizeAlbedoTo?: number;
      targets: { mat: THREE.MeshStandardMaterial; applyRoughness?: boolean }[];
    },
  ): THREE.Texture => {
    const tex = loader.load(url, (loaded) => {
      if (!opts) return;
      const img = loaded.image as CanvasImageSource & { width?: number; height?: number };
      const { normalCanvas, roughCanvas } = synthesizeNormalAndRoughness(
        img,
        opts.normalStrength ?? 2.6,
        opts.roughMin ?? 0.45,
        opts.roughMax ?? 0.92,
        opts.invertRoughness ?? false,
      );
      const nTex = regTex(new THREE.CanvasTexture(normalCanvas));
      nTex.wrapS = THREE.RepeatWrapping;
      nTex.wrapT = THREE.RepeatWrapping;
      nTex.repeat.set(repeatX, repeatY);

      const rTex = regTex(new THREE.CanvasTexture(roughCanvas));
      rTex.wrapS = THREE.RepeatWrapping;
      rTex.wrapT = THREE.RepeatWrapping;
      rTex.repeat.set(repeatX, repeatY);

      let liftedTex: THREE.CanvasTexture | null = null;
      if (opts.normalizeAlbedoTo && opts.normalizeAlbedoTo > 0) {
        const size = 512;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(img, 0, 0, size, size);
        const id = ctx.getImageData(0, 0, size, size);
        const px = id.data;
        let sumLum = 0;
        const count = size * size;
        for (let i = 0; i < px.length; i += 4) {
          sumLum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
        }
        const meanLum = Math.max(24, sumLum / count);
        const gain = (opts.normalizeAlbedoTo * 255) / meanLum;
        for (let i = 0; i < px.length; i += 4) {
          px[i] = Math.min(255, Math.round(px[i] * gain));
          px[i + 1] = Math.min(255, Math.round(px[i + 1] * gain));
          px[i + 2] = Math.min(255, Math.round(px[i + 2] * gain));
        }
        ctx.putImageData(id, 0, 0);
        liftedTex = regTex(new THREE.CanvasTexture(c));
        liftedTex.colorSpace = THREE.SRGBColorSpace;
        liftedTex.wrapS = THREE.RepeatWrapping;
        liftedTex.wrapT = THREE.RepeatWrapping;
        liftedTex.repeat.set(repeatX, repeatY);
      }

      for (const t of opts.targets) {
        if (liftedTex) {
          t.mat.map = liftedTex;
        }
        t.mat.normalMap = nTex;
        if (t.applyRoughness !== false) {
          t.mat.roughnessMap = rTex;
        }
        t.mat.needsUpdate = true;
      }
    });
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    return regTex(tex);
  };

  const loadPbrFolder = (
    folder: string,
    repeatX: number,
    repeatY: number,
    hasRough = true,
  ): { map: THREE.Texture; normalMap: THREE.Texture; roughnessMap?: THREE.Texture } => {
    const setup = (t: THREE.Texture, isColor = false) => {
      if (isColor) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(repeatX, repeatY);
      return regTex(t);
    };
    const map = setup(loader.load(`${folder}/diff.jpg`), true);
    const normalMap = setup(loader.load(`${folder}/nor.jpg`), false);
    const roughnessMap = hasRough ? setup(loader.load(`${folder}/rough.jpg`), false) : undefined;
    return { map, normalMap, roughnessMap };
  };

  const makeChromaPineMaterial = (url: string): THREE.MeshStandardMaterial => {
    const mat = track(
      new THREE.MeshStandardMaterial({
        color: 0xdbe6d0,
        roughness: 0.84,
        metalness: 0.02,
        alphaTest: 0.34,
        side: THREE.DoubleSide,
      }),
    );
    loader.load(url, (loaded) => {
      const img = loaded.image as HTMLImageElement;
      const size = 512;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(img, 0, 0, size, size);
      const id = ctx.getImageData(0, 0, size, size);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const maxCh = Math.max(d[i], d[i + 1], d[i + 2]);
        const sum = d[i] + d[i + 1] + d[i + 2];
        // Cleanly key out pure pitch-black studio backdrop around pine needles
        const alpha = maxCh < 16 ? 0 : sum < 52 ? Math.round(((sum - 16) / 36) * 255) : 255;
        d[i + 3] = alpha;
      }
      ctx.putImageData(id, 0, 0);
      const alphaTex = regTex(new THREE.CanvasTexture(canvas));
      alphaTex.colorSpace = THREE.SRGBColorSpace;
      mat.map = alphaTex;
      mat.needsUpdate = true;
    });
    return mat;
  };

  const track = <T extends THREE.Material>(m: T): T => {
    materialsToDispose.push(m);
    return m;
  };

  // Fallback procedural noise while image decals finish uploading
  const concreteBumpFallback = regTex(new THREE.CanvasTexture(makeNoiseCanvas(256, 52, 128, false)));
  concreteBumpFallback.wrapS = THREE.RepeatWrapping;
  concreteBumpFallback.wrapT = THREE.RepeatWrapping;
  concreteBumpFallback.repeat.set(3, 3);

  const metalBumpFallback = regTex(new THREE.CanvasTexture(makeNoiseCanvas(256, 36, 128, true)));
  metalBumpFallback.wrapS = THREE.RepeatWrapping;
  metalBumpFallback.wrapT = THREE.RepeatWrapping;

  const asphaltRoughness = regTex(makeAsphaltRoughnessMap());
  const diamondPlate = makeDiamondPlateTexture();
  regTex(diamondPlate.color);
  regTex(diamondPlate.bump);

  const hazardConcreteTex = regTex(makeHazardConcreteTexture());
  const knurlBump = regTex(makeKnurlBumpTexture());
  const drumTex = regTex(makeHazardDrumTexture());
  const muzzleFlashTex = regTex(makeMuzzleFlashTexture());
  const lightBeamTex = regTex(makeLightBeamTexture());
  const shadowTex = regTex(makeContactShadowTexture());
  const smokeSprite = regTex(makeSmokeTexture());
  const particleSprite = regTex(makeParticleSoftTexture());
  const bulletHoleTex = regTex(makeBulletHoleTexture());
  const bloodSplatterTex = regTex(makeBloodSplatterTexture());
  const puddleMaskTex = regTex(makePuddleMaskTexture());
  const oilStainTex = regTex(makeOilStainTexture());
  const asphaltCrackTex = regTex(makeAsphaltCrackTexture());
  const signageAtlasTex = regTex(makeSignageAtlasTexture());
  const proceduralAsphaltTex = regTex(makeProceduralAsphaltAlbedo());

  // 1. Worn Dusk Industrial Asphalt (optional /textures/asphalt_worn/* or bundled scan + world-space macro breakup)
  const asphalt = track(
    new THREE.MeshStandardMaterial({
      color: 0x8b929c,
      map: proceduralAsphaltTex,
      roughnessMap: asphaltRoughness,
      roughness: 0.88,
      metalness: 0.04,
      normalScale: new THREE.Vector2(1.25, 1.25),
      envMapIntensity: 0.55,
    }),
  );
  asphalt.customProgramCacheKey = () => 'asphalt_macro_v1';
  asphalt.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMacroWorldPos;')
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvMacroWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vMacroWorldPos;
        float asphaltHash(vec2 p) {
          return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
        }
        float asphaltNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = asphaltHash(i);
          float b = asphaltHash(i + vec2(1.0, 0.0));
          float c = asphaltHash(i + vec2(0.0, 1.0));
          float d = asphaltHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`,
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float macroLow = asphaltNoise(vMacroWorldPos.xz * 0.065);
        float macroMid = asphaltNoise(vMacroWorldPos.xz * 0.22 + vec2(11.3, 4.7));
        float macroVal = macroLow * 0.65 + macroMid * 0.35;
        vec3 grimeTint = mix(vec3(0.74, 0.77, 0.82), vec3(1.14, 1.08, 1.02), macroVal);
        diffuseColor.rgb *= grimeTint;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float macroRough = asphaltNoise(vMacroWorldPos.xz * 0.09 + vec2(5.1, 9.2));
        roughnessFactor = clamp(roughnessFactor + (macroRough - 0.45) * 0.14, 0.80, 0.98);`,
      );
  };

  const dropInAsphaltDiff = resolveOptionalPublicAsset('/textures/asphalt_worn/diff.jpg', '');
  if (dropInAsphaltDiff) {
    try {
      const folderMaps = loadPbrFolder('/textures/asphalt_worn', 20, 20, true);
      asphalt.map = folderMaps.map;
      asphalt.normalMap = folderMaps.normalMap;
      if (folderMaps.roughnessMap) asphalt.roughnessMap = folderMaps.roughnessMap;
    } catch {
      // Keep procedural worn asphalt
    }
  } else {
    asphalt.map = loadPbrScan('/src/assets/images/tex_asphalt_ground_1795014698079.jpg', 20, 20, {
      normalStrength: 2.8,
      roughMin: 0.78,
      roughMax: 0.96,
      targets: [{ mat: asphalt, applyRoughness: false }],
    });
  }

  // 2. Photorealistic Cast Military Concrete & Weathered Structural Trim
  const applyConcreteMacroWeathering = (
    mat: THREE.MeshStandardMaterial,
    cacheKey: string,
    opts: {
      jointGridScale: number;
      jointDarken: number;
      mottlingScale: number;
      stainDarken: number;
      roughShift: number;
    },
  ) => {
    mat.customProgramCacheKey = () => cacheKey;
    mat.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vConcWorldPos;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvConcWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;',
        );
      const jointFrag =
        opts.jointGridScale > 0
          ? `
        vec2 slabUv = abs(fract(vConcWorldPos.xz * ${opts.jointGridScale.toFixed(4)}) - 0.5);
        float seamMask = 1.0 - smoothstep(0.008, 0.024, min(slabUv.x, slabUv.y));
        float isleWear = 1.0 - smoothstep(1.2, 5.2, abs(vConcWorldPos.x - 34.0));
        diffuseColor.rgb *= (1.0 - seamMask * ${opts.jointDarken.toFixed(3)}) * mix(1.0, 0.88, isleWear * (1.0 - concMid));`
          : '';
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
          varying vec3 vConcWorldPos;
          float concHash(vec2 p) {
            return fract(sin(dot(p, vec2(91.7, 263.3))) * 43758.5453123);
          }
          float concNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = fract(p);
            f = f * f * (3.0 - 2.0 * f);
            float a = concHash(i);
            float b = concHash(i + vec2(1.0, 0.0));
            float c = concHash(i + vec2(0.0, 1.0));
            float d = concHash(i + vec2(1.0, 1.0));
            return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
          }`,
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
          float concLow = concNoise(vConcWorldPos.xz * ${opts.mottlingScale.toFixed(3)} + vec2(vConcWorldPos.y * 0.22));
          float concMid = concNoise(vConcWorldPos.xz * ${(opts.mottlingScale * 2.9).toFixed(3)} + vec2(7.4, 3.1));
          float concMottle = concLow * 0.65 + concMid * 0.35;
          float concShade = mix(1.0 - ${opts.stainDarken.toFixed(3)}, 1.06, concMottle);
          diffuseColor.rgb *= concShade;${jointFrag}`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float concRoughVar = concNoise(vConcWorldPos.xz * ${(opts.mottlingScale * 1.6).toFixed(3)} + vec2(2.3, 8.9));
          roughnessFactor = clamp(roughnessFactor + (concRoughVar - 0.48) * ${opts.roughShift.toFixed(3)}, 0.66, 0.98);`,
        );
    };
  };

  const concrete = track(
    new THREE.MeshStandardMaterial({
      color: 0x9da3a8,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.02,
      roughness: 0.92,
      metalness: 0.02,
      normalScale: new THREE.Vector2(1.35, 1.35),
      envMapIntensity: 0.36,
    }),
  );
  applyConcreteMacroWeathering(concrete, 'concrete_macro_v1', {
    jointGridScale: 0,
    jointDarken: 0,
    mottlingScale: 0.12,
    stainDarken: 0.14,
    roughShift: 0.12,
  });

  const concreteTrim = track(
    new THREE.MeshStandardMaterial({
      color: 0x7a8086,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.022,
      roughness: 0.91,
      metalness: 0.03,
      normalScale: new THREE.Vector2(1.25, 1.25),
      envMapIntensity: 0.38,
    }),
  );
  applyConcreteMacroWeathering(concreteTrim, 'concrete_trim_macro_v1', {
    jointGridScale: 0,
    jointDarken: 0,
    mottlingScale: 0.16,
    stainDarken: 0.12,
    roughShift: 0.1,
  });

  const warehouseConcrete = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.02,
      roughness: 0.94,
      metalness: 0.03,
      normalScale: new THREE.Vector2(1.35, 1.35),
      envMapIntensity: 0.24,
    }),
  );
  applyConcreteMacroWeathering(warehouseConcrete, 'wh_concrete_macro_v1', {
    jointGridScale: 0,
    jointDarken: 0,
    mottlingScale: 0.18,
    stainDarken: 0.15,
    roughShift: 0.14,
  });

  const warehouseFloor = track(
    new THREE.MeshStandardMaterial({
      color: 0xf4f6f8,
      vertexColors: true,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.018,
      roughness: 0.86,
      metalness: 0.05,
      normalScale: new THREE.Vector2(1.25, 1.25),
      envMapIntensity: 0.34,
    }),
  );
  applyConcreteMacroWeathering(warehouseFloor, 'wh_floor_slab_v1', {
    jointGridScale: 0.25,
    jointDarken: 0.24,
    mottlingScale: 0.14,
    stainDarken: 0.18,
    roughShift: 0.22,
  });

  const warehouseDado = track(
    new THREE.MeshStandardMaterial({
      color: 0x565c64,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.022,
      roughness: 0.94,
      metalness: 0.03,
      normalScale: new THREE.Vector2(1.35, 1.35),
      envMapIntensity: 0.30,
    }),
  );
  applyConcreteMacroWeathering(warehouseDado, 'wh_dado_macro_v1', {
    jointGridScale: 0,
    jointDarken: 0,
    mottlingScale: 0.22,
    stainDarken: 0.16,
    roughShift: 0.14,
  });

  const concreteTex = loadPbrScan('/src/assets/images/tex_concrete_wall_1795014696790.jpg', 2, 2, {
    normalStrength: 3.1,
    roughMin: 0.78,
    roughMax: 0.97,
    targets: [
      { mat: concrete },
      { mat: concreteTrim },
      { mat: warehouseConcrete },
      { mat: warehouseFloor },
      { mat: warehouseDado },
    ],
  });
  concrete.map = concreteTex;
  concreteTrim.map = concreteTex;
  warehouseConcrete.map = concreteTex;
  warehouseFloor.map = concreteTex;
  warehouseDado.map = concreteTex;

  const hazardConcrete = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: hazardConcreteTex,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.024,
      roughness: 0.84,
      metalness: 0.06,
      envMapIntensity: 0.42,
    }),
  );

  const safetyOrangeBeam = track(
    new THREE.MeshStandardMaterial({
      color: 0xcf6818,
      bumpMap: metalBumpFallback,
      bumpScale: 0.014,
      roughness: 0.56,
      metalness: 0.20,
      envMapIntensity: 0.74,
    }),
  );

  // 3. Photorealistic Corrugated Painted-Steel Shipping Containers (Slate / Rust / Olive)
  const steelContainerSlate = track(
    new THREE.MeshStandardMaterial({
      color: 0x5c758c,
      bumpMap: metalBumpFallback,
      bumpScale: 0.02,
      roughness: 0.69,
      metalness: 0.26,
      normalScale: new THREE.Vector2(1.75, 1.75),
      envMapIntensity: 0.82,
    }),
  );
  const steelContainerRust = track(
    new THREE.MeshStandardMaterial({
      color: 0x9b543b,
      bumpMap: metalBumpFallback,
      bumpScale: 0.022,
      roughness: 0.78,
      metalness: 0.20,
      normalScale: new THREE.Vector2(1.75, 1.75),
      envMapIntensity: 0.72,
    }),
  );
  const steelContainerOlive = track(
    new THREE.MeshStandardMaterial({
      color: 0x5d6e4a,
      bumpMap: metalBumpFallback,
      bumpScale: 0.02,
      roughness: 0.72,
      metalness: 0.24,
      normalScale: new THREE.Vector2(1.7, 1.7),
      envMapIntensity: 0.78,
    }),
  );
  const warehouseCorrugated = track(
    new THREE.MeshStandardMaterial({
      color: 0x5d6a78,
      bumpMap: metalBumpFallback,
      bumpScale: 0.018,
      roughness: 0.8,
      metalness: 0.16,
      normalScale: new THREE.Vector2(1.45, 1.45),
      envMapIntensity: 0.38,
    }),
  );
  const ironTex = loadPbrScan('/src/assets/images/tex_corrugated_steel_1795014697014.jpg', 2, 1, {
    normalStrength: 2.2,
    roughMin: 0.64,
    roughMax: 0.92,
    normalizeAlbedoTo: 0.76,
    targets: [
      { mat: steelContainerSlate },
      { mat: steelContainerRust },
      { mat: steelContainerOlive },
      { mat: warehouseCorrugated },
    ],
  });
  steelContainerSlate.map = ironTex;
  steelContainerRust.map = ironTex;
  steelContainerOlive.map = ironTex;
  warehouseCorrugated.map = ironTex;

  // 4. Photorealistic Parkerized / Brushed Gunmetal & Structural Steel & Vehicle Armor
  const gunMetal = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x8e96a2,
      roughness: 0.68,
      metalness: 0.68,
      clearcoat: 0,
      clearcoatRoughness: 0.6,
      normalScale: new THREE.Vector2(0.85, 0.85),
      envMapIntensity: 0.48,
      anisotropy: 0,
    }),
  );
  const gunMetalDark = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x5c636e,
      roughness: 0.72,
      metalness: 0.65,
      normalScale: new THREE.Vector2(0.8, 0.8),
      envMapIntensity: 0.46,
    }),
  );
  const steelStructural = track(
    new THREE.MeshStandardMaterial({
      color: 0x8d97a4,
      roughness: 0.72,
      metalness: 0.36,
      normalScale: new THREE.Vector2(0.9, 0.9),
      envMapIntensity: 0.46,
    }),
  );
  const vehicleArmor = track(
    new THREE.MeshStandardMaterial({
      color: 0x6f7f5c,
      roughness: 0.8,
      metalness: 0.18,
      normalScale: new THREE.Vector2(1.0, 1.0),
      envMapIntensity: 0.52,
    }),
  );
  const gunMetalTex = loadPbrScan('/src/assets/images/tex_gunmetal_wear_1795325467910.jpg', 2, 2, {
    normalStrength: 2.1,
    roughMin: 0.54,
    roughMax: 0.84,
    normalizeAlbedoTo: 0.64,
    targets: [
      { mat: gunMetal },
      { mat: gunMetalDark },
      { mat: steelStructural },
      { mat: vehicleArmor },
    ],
  });
  gunMetal.map = gunMetalTex;
  gunMetalDark.map = gunMetalTex;
  steelStructural.map = gunMetalTex;
  vehicleArmor.map = gunMetalTex;

  const steelGrate = track(
    new THREE.MeshStandardMaterial({
      color: 0x9fa8b4,
      map: diamondPlate.color,
      bumpMap: diamondPlate.bump,
      bumpScale: 0.028,
      roughness: 0.58,
      metalness: 0.72,
      envMapIntensity: 0.65,
    }),
  );

  const polymer = track(
    new THREE.MeshStandardMaterial({
      color: 0x1e2228,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.008,
      roughness: 0.68,
      metalness: 0.1,
    }),
  );

  const polymerKnurled = track(
    new THREE.MeshStandardMaterial({
      color: 0x171a1f,
      bumpMap: knurlBump,
      bumpScale: 0.014,
      roughness: 0.74,
      metalness: 0.08,
    }),
  );

  const brass = track(
    new THREE.MeshStandardMaterial({
      color: 0xd6a648,
      roughness: 0.42,
      metalness: 0.82,
      envMapIntensity: 0.52,
    }),
  );

  const boltSteel = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xbec6d2,
      roughness: 0.44,
      metalness: 0.82,
      clearcoat: 0,
      clearcoatRoughness: 0.5,
      envMapIntensity: 0.52,
    }),
  );

  const shotgunShellRed = track(
    new THREE.MeshStandardMaterial({
      color: 0x9b1c1c,
      bumpMap: knurlBump,
      bumpScale: 0.008,
      roughness: 0.48,
      metalness: 0.12,
      envMapIntensity: 0.65,
    }),
  );

  // 5. Photorealistic Weathered Wood Crate Planks
  const woodCrate = track(
    new THREE.MeshStandardMaterial({
      color: 0xc2b6a6,
      roughness: 0.92,
      metalness: 0.04,
      normalScale: new THREE.Vector2(1.4, 1.4),
    }),
  );
  woodCrate.map = loadPbrScan('/src/assets/images/tex_wood_crate_1795325467915.jpg', 1, 1, {
    normalStrength: 3.4,
    roughMin: 0.68,
    roughMax: 0.96,
    targets: [{ mat: woodCrate }],
  });

  // 6. PolyHaven Scanned Burlap Sandbags & Erangel Rolling Meadow Grass Terrain
  const sandbag = track(
    new THREE.MeshStandardMaterial({
      color: 0xbcb09e,
      roughness: 0.96,
      metalness: 0.02,
      normalScale: new THREE.Vector2(1.5, 1.5),
    }),
  );
  sandbag.map = loadPbrScan('/src/assets/images/tex_sandbag_burlap_1795325468113.jpg', 2, 2, {
    normalStrength: 3.8,
    roughMin: 0.8,
    roughMax: 0.98,
    targets: [{ mat: sandbag }],
  });

  const grassScan = loadPbrFolder('/textures/aerial_grass_rock', 48, 48, false);
  const terrainDirt = track(
    new THREE.MeshStandardMaterial({
      color: 0x4d5646,
      map: grassScan.map,
      normalMap: grassScan.normalMap,
      roughness: 0.96,
      metalness: 0.0,
      normalScale: new THREE.Vector2(1.15, 1.15),
      envMapIntensity: 0.28,
    }),
  );

  const treeBark = track(
    new THREE.MeshStandardMaterial({
      color: 0x453528,
      roughness: 0.94,
      metalness: 0.01,
      normalScale: new THREE.Vector2(1.4, 1.4),
      envMapIntensity: 0.3,
    }),
  );
  treeBark.map = loadPbrScan('/src/assets/images/tex_wood_crate_1795325467915.jpg', 1, 4, {
    normalStrength: 3.2,
    roughMin: 0.86,
    roughMax: 0.98,
    targets: [{ mat: treeBark }],
  });

  const pineFoliage = makeChromaPineMaterial('/src/assets/images/tex_pine_branch_1795335735131.jpg');
  pineFoliage.color.setHex(0x9fb096);

  // 7. Photorealistic Cordura / Ripstop Tactical Camo Fabrics with Physical Sheen
  const makeFabricMat = (tint: number, sheenCol: number) =>
    track(
      new THREE.MeshPhysicalMaterial({
        color: tint,
        roughness: 0.9,
        metalness: 0.04,
        sheen: 0.55,
        sheenRoughness: 0.72,
        sheenColor: new THREE.Color(sheenCol),
        normalScale: new THREE.Vector2(1.15, 1.15),
      }),
    );

  const camoPlayer = makeFabricMat(0x7c876e, 0x4e5842);
  const camoRifleman = makeFabricMat(0x8b9176, 0x626952);
  const camoRusher = makeFabricMat(0x946c68, 0x6e4744);
  const camoHeavy = makeFabricMat(0x6d747e, 0x4b515a);
  const pantsPlayer = makeFabricMat(0x6c7785, 0x48525e);
  const pantsEnemy = makeFabricMat(0x757265, 0x545146);
  const kevlarGear = makeFabricMat(0x4b515a, 0x353b42);
  const gloveFabric = makeFabricMat(0x3a3e45, 0x2a2d33);

  const camoTex = loadPbrScan('/src/assets/images/tex_tactical_camo_1795325467882.jpg', 3, 3, {
    normalStrength: 2.8,
    roughMin: 0.74,
    roughMax: 0.96,
    targets: [
      { mat: camoPlayer },
      { mat: camoRifleman },
      { mat: camoRusher },
      { mat: camoHeavy },
      { mat: pantsPlayer },
      { mat: pantsEnemy },
      { mat: kevlarGear },
      { mat: gloveFabric },
    ],
  });
  camoPlayer.map = camoTex;
  camoRifleman.map = camoTex;
  camoRusher.map = camoTex;
  camoHeavy.map = camoTex;
  pantsPlayer.map = camoTex;
  pantsEnemy.map = camoTex;
  kevlarGear.map = camoTex;
  gloveFabric.map = camoTex;

  const glass = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x8cc8e0,
      roughness: 0.26,
      metalness: 0.08,
      transmission: 0,
      transparent: true,
      opacity: 0.36,
      ior: 1.5,
      thickness: 0.12,
      specularIntensity: 0.32,
      clearcoat: 0,
      clearcoatRoughness: 0.35,
      envMapIntensity: 0.4,
      depthWrite: false,
    }),
  );

  const opticGlass = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x56b6e0,
      emissive: 0x0a2e3e,
      emissiveIntensity: 0.14,
      roughness: 0.28,
      metalness: 0.1,
      transparent: true,
      opacity: 0.44,
      clearcoat: 0,
      clearcoatRoughness: 0.35,
      envMapIntensity: 0.38,
      depthWrite: false,
    }),
  );

  const hazardDrum = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: drumTex,
      bumpMap: metalBumpFallback,
      bumpScale: 0.016,
      roughness: 0.56,
      metalness: 0.48,
      envMapIntensity: 0.62,
    }),
  );

  const tireRubber = track(
    new THREE.MeshStandardMaterial({
      color: 0x181a1d,
      bumpMap: knurlBump,
      bumpScale: 0.02,
      roughness: 0.86,
      metalness: 0.05,
    }),
  );

  const headlightGlow = track(
    new THREE.MeshStandardMaterial({
      color: 0xf7e3c2,
      emissive: 0xe6ad60,
      emissiveIntensity: 0.72,
      roughness: 0.25,
      metalness: 0.08,
    }),
  );

  const beaconGlow = track(
    new THREE.MeshStandardMaterial({
      color: 0xf2a03d,
      emissive: 0xd97316,
      emissiveIntensity: 0.78,
      roughness: 0.25,
    }),
  );

  const amberLampGlow = track(
    new THREE.MeshStandardMaterial({
      color: 0xf5ca8c,
      emissive: 0xd98a32,
      emissiveIntensity: 0.8,
      roughness: 0.26,
      metalness: 0.06,
    }),
  );

  const coolSecurityGlow = track(
    new THREE.MeshStandardMaterial({
      color: 0x82cbe8,
      emissive: 0x2ea0d6,
      emissiveIntensity: 0.72,
      roughness: 0.26,
      metalness: 0.08,
    }),
  );

  const holoTex = regTex(makeHoloReticleTexture());
  const dotTex = regTex(makeDotReticleTexture());

  const reticleRed = track(
    new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );

  const holoReticleMat = track(
    new THREE.MeshBasicMaterial({
      map: holoTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const dotReticleMat = track(
    new THREE.MeshBasicMaterial({
      map: dotTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.98,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const watchScreen = track(
    new THREE.MeshStandardMaterial({
      color: 0x0e2a38,
      emissive: 0x2682ad,
      emissiveIntensity: 0.55,
      roughness: 0.2,
    }),
  );

  const foliageTuft = track(
    new THREE.MeshStandardMaterial({
      color: 0x38432b,
      roughness: 0.94,
      metalness: 0.01,
      side: THREE.DoubleSide,
    }),
  );

  const lightBeamMat = track(
    new THREE.MeshBasicMaterial({
      map: lightBeamTex,
      color: 0xffc77d,
      transparent: true,
      opacity: 0.038,
      blending: THREE.NormalBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const skylightShaftMat = track(
    new THREE.MeshBasicMaterial({
      map: lightBeamTex,
      color: 0xffd29a,
      transparent: true,
      opacity: 0.085,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  skylightShaftMat.customProgramCacheKey = () => 'skylight_fresnel_v1';
  skylightShaftMat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vShaftNormal;\nvarying vec3 vShaftViewPos;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvShaftNormal = normalize(normalMatrix * normal);\nvShaftViewPos = -(modelViewMatrix * vec4(transformed, 1.0)).xyz;',
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying vec3 vShaftNormal;\nvarying vec3 vShaftViewPos;',
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
        float shaftNdV = abs(dot(normalize(vShaftNormal), normalize(vShaftViewPos)));
        float edgeFade = pow(clamp(shaftNdV, 0.0, 1.0), 1.65);
        diffuseColor.a *= edgeFade;`,
      );
  };

  const muzzleFlashMat = track(
    new THREE.MeshBasicMaterial({
      map: muzzleFlashTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const contactShadow = track(
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
    }),
  );

  const bulletHoleMat = track(
    new THREE.MeshBasicMaterial({
      map: bulletHoleTex,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  const bloodDecalMat = track(
    new THREE.MeshBasicMaterial({
      map: bloodSplatterTex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );

  const puddleMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x10151c,
      alphaMap: puddleMaskTex,
      roughness: 0.28,
      metalness: 0.08,
      clearcoat: 0.22,
      clearcoatRoughness: 0.32,
      envMapIntensity: 0.38,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );

  const oilStainMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: oilStainTex,
      roughness: 0.36,
      metalness: 0.14,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const asphaltCrackMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: asphaltCrackTex,
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const signageAtlasMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: signageAtlasTex,
      bumpMap: metalBumpFallback,
      bumpScale: 0.01,
      roughness: 0.52,
      metalness: 0.34,
      envMapIntensity: 0.68,
    }),
  );

  const cliffRock = track(
    new THREE.MeshStandardMaterial({
      color: 0x3b4048,
      bumpMap: concreteBumpFallback,
      bumpScale: 0.08,
      roughness: 0.94,
      metalness: 0.06,
      envMapIntensity: 0.3,
    }),
  );

  return {
    asphalt,
    concrete,
    concreteTrim,
    warehouseConcrete,
    warehouseFloor,
    warehouseCorrugated,
    warehouseDado,
    hazardConcrete,
    safetyOrangeBeam,
    steelContainerSlate,
    steelContainerRust,
    steelContainerOlive,
    steelStructural,
    steelGrate,
    gunMetal,
    gunMetalDark,
    boltSteel,
    polymer,
    polymerKnurled,
    brass,
    shotgunShellRed,
    woodCrate,
    glass,
    opticGlass,
    hazardDrum,
    sandbag,
    terrainDirt,
    tireRubber,
    vehicleArmor,
    headlightGlow,
    beaconGlow,
    amberLampGlow,
    coolSecurityGlow,
    reticleRed,
    holoReticleMat,
    dotReticleMat,
    camoPlayer,
    camoRifleman,
    camoRusher,
    camoHeavy,
    pantsPlayer,
    pantsEnemy,
    kevlarGear,
    gloveFabric,
    watchScreen,
    foliageTuft,
    treeBark,
    pineFoliage,
    lightBeamMat,
    skylightShaftMat,
    muzzleFlashMat,
    contactShadow,
    smokeSprite,
    particleSprite,
    bulletHoleMat,
    bloodDecalMat,
    puddleMat,
    oilStainMat,
    asphaltCrackMat,
    signageAtlasMat,
    cliffRock,
    dispose: () => {
      texturesToDispose.forEach((t) => t.dispose());
      materialsToDispose.forEach((m) => m.dispose());
    },
  };
}
