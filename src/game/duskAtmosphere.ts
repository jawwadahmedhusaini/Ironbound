import * as THREE from 'three';
import type { MapId } from './types';
import { computeDoorwayPortalState } from './audioMath';

export const DUSK_LOOK_BIBLE = {
  sunElevationDeg: 20,
  sunAzimuthDeg: -136,
  sunColorHex: 0xffae66,
  sunIntensity: 2.85,
  hemiSkyHex: 0x688bb8,
  hemiGroundHex: 0x382f28,
  hemiIntensity: 0.76,
  rimColorHex: 0x529eb8,
  rimIntensity: 0.76,
  fogColorHex: 0x374350,
  fogDensity: 0.0079,
  exposure: 1.0,
} as const;

export const KARACHI_LOOK_BIBLE = {
  sunElevationDeg: 20.5,
  sunAzimuthDeg: -124,
  sunColorHex: 0xffc680,
  sunIntensity: 3.12,
  hemiSkyHex: 0x7aa4cf,
  hemiGroundHex: 0x524436,
  hemiIntensity: 0.65,
  rimColorHex: 0x6ea6c6,
  rimIntensity: 0.56,
  fogColorHex: 0xa69b8d,
  fogDensity: 0.0052,
  exposure: 0.99,
} as const;

export function softClampHdrChannel(v: number, knee = 2.4): number {
  if (!Number.isFinite(v) || v <= 0) return 0;
  if (v <= knee) return v;
  return knee + (v - knee) / (1.0 + (v - knee) * 1.25);
}

export function computeSunDirection(
  elevationDeg: number,
  azimuthDeg: number,
): { x: number; y: number; z: number } {
  const el = (elevationDeg * Math.PI) / 180;
  const az = (azimuthDeg * Math.PI) / 180;
  const cosEl = Math.cos(el);
  const x = cosEl * Math.cos(az);
  const y = Math.sin(el);
  const z = cosEl * Math.sin(az);
  const len = Math.hypot(x, y, z) || 1;
  return { x: x / len, y: y / len, z: z / len };
}

export function resolveOptionalPublicAsset(
  publicPath: string,
  fallbackUrl: string,
  availablePaths?: readonly string[],
): string {
  const manifest =
    availablePaths ??
    (typeof __PUBLIC_ASSET_PATHS__ !== 'undefined' ? __PUBLIC_ASSET_PATHS__ : undefined);
  if (manifest && manifest.includes(publicPath)) {
    return publicPath;
  }
  return fallbackUrl;
}

/**
 * Generates an immediate 2048x1024 seamless equirectangular dusk industrial sky
 * matching the 20° warm sun azimuth, cool slate-teal zenith, and horizon fog.
 */
export function createProceduralDuskSkyTexture(sunDir: {
  x: number;
  y: number;
  z: number;
}): THREE.CanvasTexture {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Base vertical dusk sky gradient (zenith -> horizon -> ground nadir)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  skyGrad.addColorStop(0.0, '#0f1722');
  skyGrad.addColorStop(0.24, '#1b2838');
  skyGrad.addColorStop(0.4, '#2d3c4c');
  skyGrad.addColorStop(0.47, '#5a5557');
  skyGrad.addColorStop(0.505, '#7e6353');
  skyGrad.addColorStop(0.54, '#374350');
  skyGrad.addColorStop(0.75, '#252d37');
  skyGrad.addColorStop(1.0, '#181e26');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  // Convert sun direction to equirectangular UV coordinates
  // Three.js EquirectangularReflectionMapping: u = 0.5 + atan2(z, -x)/(2*PI) or atan2(x, -z)
  const sunU = (((Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2)) % 1) + 1) % 1;
  const sunV = 0.5 - Math.asin(Math.max(-1, Math.min(1, sunDir.y))) / Math.PI;

  // Paint directional warm dusk solar glow wrapping seamlessly across horizontal edges
  const paintSunGlow = (cx: number, cy: number) => {
    const outer = ctx.createRadialGradient(cx, cy, 18, cx, cy, 540);
    outer.addColorStop(0.0, 'rgba(255, 212, 162, 0.56)');
    outer.addColorStop(0.12, 'rgba(255, 179, 107, 0.42)');
    outer.addColorStop(0.32, 'rgba(218, 124, 62, 0.24)');
    outer.addColorStop(0.66, 'rgba(118, 86, 76, 0.10)');
    outer.addColorStop(1.0, 'rgba(55, 67, 80, 0.0)');
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, width, height);

    const disc = ctx.createRadialGradient(cx, cy, 6, cx, cy, 78);
    disc.addColorStop(0.0, 'rgba(255, 232, 198, 0.55)');
    disc.addColorStop(0.45, 'rgba(255, 198, 134, 0.32)');
    disc.addColorStop(1.0, 'rgba(255, 170, 95, 0.0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, 78, 0, Math.PI * 2);
    ctx.fill();
  };

  const sx = sunU * width;
  const sy = sunV * height;
  paintSunGlow(sx, sy);
  if (sx < 520) paintSunGlow(sx + width, sy);
  if (sx > width - 520) paintSunGlow(sx - width, sy);

  // Layered wispy dusk cloud bands (wrapped horizontally for seamless 360°)
  let seed = 3107;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 42; i++) {
    const cy = height * (0.14 + rand() * 0.32);
    const cx = rand() * width;
    const rx = 120 + rand() * 260;
    const ry = 14 + rand() * 34;
    const nearHorizon = cy > height * 0.36;
    const drawCloud = (xPos: number) => {
      ctx.save();
      ctx.translate(xPos, cy);
      ctx.scale(1, ry / rx);
      const grad = ctx.createRadialGradient(0, 0, rx * 0.1, 0, 0, rx);
      grad.addColorStop(
        0,
        nearHorizon ? 'rgba(216, 134, 78, 0.16)' : 'rgba(24, 34, 48, 0.30)',
      );
      grad.addColorStop(0.55, 'rgba(32, 44, 60, 0.16)');
      grad.addColorStop(1, 'rgba(32, 44, 60, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawCloud(cx);
    if (cx < rx) drawCloud(cx + width);
    if (cx > width - rx) drawCloud(cx - width);
  }

  // Horizon atmospheric haze band matching scene.fog (#374350)
  const hazeGrad = ctx.createLinearGradient(0, height * 0.47, 0, height * 0.56);
  hazeGrad.addColorStop(0.0, 'rgba(55, 67, 80, 0.0)');
  hazeGrad.addColorStop(0.45, 'rgba(55, 67, 80, 0.55)');
  hazeGrad.addColorStop(1.0, 'rgba(55, 67, 80, 0.96)');
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, height * 0.47, width, height * 0.1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a warm Karachi late-afternoon equirectangular sky:
 * soft coastal-blue zenith descending into dusty golden-amber urban haze (#b0a698).
 */
export function createProceduralKarachiSkyTexture(sunDir: {
  x: number;
  y: number;
  z: number;
}): THREE.CanvasTexture {
  const width = 2048;
  const height = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const skyGrad = ctx.createLinearGradient(0, 0, 0, height);
  skyGrad.addColorStop(0.0, '#2a5680');
  skyGrad.addColorStop(0.22, '#4a7ba8');
  skyGrad.addColorStop(0.38, '#7e9cb8');
  skyGrad.addColorStop(0.47, '#bfa98e');
  skyGrad.addColorStop(0.51, '#d2b287');
  skyGrad.addColorStop(0.56, '#a69b8d');
  skyGrad.addColorStop(0.8, '#786e60');
  skyGrad.addColorStop(1.0, '#463d34');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height);

  const sunU = (((Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2)) % 1) + 1) % 1;
  const sunV = 0.5 - Math.asin(Math.max(-1, Math.min(1, sunDir.y))) / Math.PI;
  const paintSun = (cx: number, cy: number) => {
    const outer = ctx.createRadialGradient(cx, cy, 16, cx, cy, 560);
    outer.addColorStop(0.0, 'rgba(255, 240, 206, 0.82)');
    outer.addColorStop(0.14, 'rgba(255, 204, 134, 0.48)');
    outer.addColorStop(0.42, 'rgba(226, 172, 114, 0.22)');
    outer.addColorStop(1.0, 'rgba(166, 155, 141, 0.0)');
    ctx.fillStyle = outer;
    ctx.fillRect(0, 0, width, height);

    const disc = ctx.createRadialGradient(cx, cy, 6, cx, cy, 58);
    disc.addColorStop(0.0, 'rgba(255, 248, 226, 0.94)');
    disc.addColorStop(0.45, 'rgba(255, 214, 152, 0.46)');
    disc.addColorStop(1.0, 'rgba(255, 198, 128, 0.0)');
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, 58, 0, Math.PI * 2);
    ctx.fill();
  };

  const sx = sunU * width;
  const sy = sunV * height;
  paintSun(sx, sy);
  if (sx < 560) paintSun(sx + width, sy);
  if (sx > width - 560) paintSun(sx - width, sy);

  let seed = 7919;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 48; i++) {
    const cy = height * (0.14 + rand() * 0.31);
    const cx = rand() * width;
    const rx = 110 + rand() * 260;
    const ry = 10 + rand() * 24;
    const warmCloud = cy > height * 0.34;
    const drawCloud = (xPos: number) => {
      ctx.save();
      ctx.translate(xPos, cy);
      ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
      g.addColorStop(0, warmCloud ? 'rgba(255, 224, 182, 0.24)' : 'rgba(232, 238, 246, 0.16)');
      g.addColorStop(0.55, 'rgba(210, 196, 178, 0.10)');
      g.addColorStop(1, 'rgba(210, 196, 178, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    };
    drawCloud(cx);
    if (cx < rx) drawCloud(cx + width);
    if (cx > width - rx) drawCloud(cx - width);
  }

  const hazeGrad = ctx.createLinearGradient(0, height * 0.45, 0, height * 0.56);
  hazeGrad.addColorStop(0.0, 'rgba(166, 155, 141, 0.0)');
  hazeGrad.addColorStop(0.45, 'rgba(166, 155, 141, 0.58)');
  hazeGrad.addColorStop(1.0, 'rgba(166, 155, 141, 0.98)');
  ctx.fillStyle = hazeGrad;
  ctx.fillRect(0, height * 0.45, width, height * 0.12);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Loads optional high-res equirectangular sky (/env/sky_dusk_4k.jpg if placed in /public/env/)
 * or composites the bundled dusk skyline image into a seamless 2:1 equirectangular canvas.
 */
export function loadDuskSkyTexture(
  sunDir: { x: number; y: number; z: number },
  onLoaded: (tex: THREE.Texture) => void,
  isDisposed: () => boolean,
): void {
  try {
    const dropInUrl = resolveOptionalPublicAsset('/env/sky_dusk_4k.jpg', '');
    const loader = new THREE.TextureLoader();

    if (dropInUrl) {
      loader.load(
        dropInUrl,
        (tex) => {
          if (isDisposed()) {
            tex.dispose();
            return;
          }
          tex.colorSpace = THREE.SRGBColorSpace;
          tex.mapping = THREE.EquirectangularReflectionMapping;
          tex.needsUpdate = true;
          onLoaded(tex);
        },
        undefined,
        () => {
          // Fallback already active
        },
      );
      return;
    }

    const fallbackImgUrl = '/src/assets/images/env_sky_dusk_1795325468065.jpg';
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (isDisposed()) return;
      try {
        const w = 2048;
        const h = 1024;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d')!;

        // Fill zenith and nadir with dusk tones
        const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
        bgGrad.addColorStop(0.0, '#121b26');
        bgGrad.addColorStop(0.45, '#2b3949');
        bgGrad.addColorStop(0.55, '#374350');
        bgGrad.addColorStop(1.0, '#1a2029');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Tile mirrored horizontally into upper hemisphere [0..h*0.54] so 360° seam is seamless
        const halfW = w / 2;
        const skyHeight = Math.round(h * 0.54);
        ctx.drawImage(img, 0, 0, halfW, skyHeight);
        ctx.save();
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, 0, halfW, skyHeight);
        ctx.restore();

        // Smooth zenith cap & horizon fog blend so poles and horizon never pinch or show a seam
        const zenithFade = ctx.createLinearGradient(0, 0, 0, h * 0.14);
        zenithFade.addColorStop(0, 'rgba(18, 27, 38, 0.95)');
        zenithFade.addColorStop(1, 'rgba(18, 27, 38, 0)');
        ctx.fillStyle = zenithFade;
        ctx.fillRect(0, 0, w, h * 0.15);

        const horizonBlend = ctx.createLinearGradient(0, h * 0.45, 0, h * 0.57);
        horizonBlend.addColorStop(0, 'rgba(55, 67, 80, 0.0)');
        horizonBlend.addColorStop(0.6, 'rgba(55, 67, 80, 0.68)');
        horizonBlend.addColorStop(1, 'rgba(55, 67, 80, 1.0)');
        ctx.fillStyle = horizonBlend;
        ctx.fillRect(0, h * 0.45, w, h * 0.13);

        // Subtle warm solar scattering aligned with key sun direction
        const sunU = (((Math.atan2(sunDir.z, sunDir.x) / (Math.PI * 2)) % 1) + 1) % 1;
        const sunV = 0.5 - Math.asin(Math.max(-1, Math.min(1, sunDir.y))) / Math.PI;
        const sx = sunU * w;
        const sy = sunV * h;
        const glow = ctx.createRadialGradient(sx, sy, 14, sx, sy, 360);
        glow.addColorStop(0, 'rgba(255, 220, 178, 0.45)');
        glow.addColorStop(0.28, 'rgba(255, 179, 107, 0.22)');
        glow.addColorStop(1, 'rgba(255, 179, 107, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(0, 0, w, h);

        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.mapping = THREE.EquirectangularReflectionMapping;
        tex.needsUpdate = true;
        onLoaded(tex);
      } catch {
        // Keep procedural sky fallback
      }
    };
    img.src = fallbackImgUrl;
  } catch {
    // Keep procedural sky fallback
  }
}

export interface InteriorAtmosphereState {
  interiorBlend: number;
  useWarehouseProbe: boolean;
  envIntensityScale: number;
  hemiIntensityScale: number;
  fogDensityScale: number;
}

/**
 * Computes smooth outdoor-to-warehouse atmosphere transition for IBL probe swapping,
 * sky hemisphere damping under the roof slab, and fog toning without rooftop bleed.
 */
export function computeInteriorAtmosphereState(
  x: number,
  y: number,
  z: number,
  openDoorRatio = 0,
  mapId: MapId = 'sector_09',
): InteriorAtmosphereState {
  if (mapId === 'karachi_old_city') {
    const portal = computeDoorwayPortalState(x, z, x, z, openDoorRatio, 'karachi_old_city');
    const galleryBlend = y >= 4.2 ? 0.12 : portal.listenerBlend * 0.65;
    return {
      interiorBlend: Number(galleryBlend.toFixed(3)),
      useWarehouseProbe: false,
      envIntensityScale: Number((1.0 - galleryBlend * 0.25).toFixed(3)),
      hemiIntensityScale: Number((1.0 - galleryBlend * 0.35).toFixed(3)),
      fogDensityScale: Number((1.0 - galleryBlend * 0.12).toFixed(3)),
    };
  }

  // Above roof slab (y >= 7.1) is always exposed outdoors to dusk sky
  if (y >= 7.1) {
    return {
      interiorBlend: 0,
      useWarehouseProbe: false,
      envIntensityScale: 1.0,
      hemiIntensityScale: 1.0,
      fogDensityScale: 1.0,
    };
  }

  const roofFade = y > 6.3 ? 1 - (y - 6.3) / 0.8 : 1.0;
  const portal = computeDoorwayPortalState(x, z, x, z, openDoorRatio, 'sector_09');
  const rawBlend = Math.max(0, Math.min(1, portal.listenerBlend * roofFade));

  // Continuous intensity bridge dips slightly across the 0.45 portal threshold so probe swap is seamless
  const distFromSwap = Math.abs(rawBlend - 0.45);
  const swapDip = distFromSwap < 0.2 ? (1 - distFromSwap / 0.2) * 0.14 : 0;
  const envIntensityScale =
    rawBlend < 0.45
      ? 1.0 - rawBlend * 0.24 - swapDip
      : 0.78 + (rawBlend - 0.45) * 0.28 - swapDip;

  return {
    interiorBlend: Number(rawBlend.toFixed(3)),
    useWarehouseProbe: rawBlend >= 0.45,
    envIntensityScale: Number(Math.max(0.55, envIntensityScale).toFixed(3)),
    hemiIntensityScale: Number((1.0 - rawBlend * 0.48).toFixed(3)),
    fogDensityScale: Number((1.0 - rawBlend * 0.16).toFixed(3)),
  };
}

