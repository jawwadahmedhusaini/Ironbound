import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Pass } from 'three/addons/postprocessing/Pass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { CSM } from 'three/addons/csm/CSM.js';
import type { MapId, QualityMode } from '../types';
import { getQualityPresetConfig } from '../physics';
import {
  createAdaptivePostFxState,
  createDynamicDprState,
  getAdaptiveGtaoConfig,
  stepAdaptivePostFxTier,
  stepDynamicDprScale,
} from '../perfPipeline';
import {
  DUSK_LOOK_BIBLE,
  KARACHI_LOOK_BIBLE,
  computeInteriorAtmosphereState,
  computeSunDirection,
  createProceduralDuskSkyTexture,
  createProceduralKarachiSkyTexture,
  loadDuskSkyTexture,
  softClampHdrChannel,
} from '../duskAtmosphere';

const CinematicGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uVignette: { value: 0.24 },
    uContrast: { value: 1.09 },
    uSaturation: { value: 0.91 },
    uLowHealth: { value: 0.0 },
    uSuppression: { value: 0.0 },
    uTime: { value: 0.0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uLowHealth;
    uniform float uSuppression;
    uniform float uTime;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float radialDist = length(centered);

      // Chromatic aberration under suppression or critical health
      float caAmount = (uSuppression * 0.0065 + uLowHealth * 0.0035) * smoothstep(0.12, 0.72, radialDist);
      vec2 caOffset = centered * caAmount;

      float r = texture2D(tDiffuse, clamp(vUv + caOffset, 0.0, 1.0)).r;
      vec4 centerSample = texture2D(tDiffuse, vUv);
      float g = centerSample.g;
      float b = texture2D(tDiffuse, clamp(vUv - caOffset, 0.0, 1.0)).b;
      vec3 col = vec3(
        (r >= 0.0 && r <= 65000.0) ? r : 0.0,
        (g >= 0.0 && g <= 65000.0) ? g : 0.0,
        (b >= 0.0 && b <= 65000.0) ? b : 0.0
      );

      // Suppression peripheral radial blur (keeps center reticle sharp)
      float blurMask = smoothstep(0.24, 0.78, radialDist) * uSuppression;
      if (blurMask > 0.01) {
        vec2 blurDir = normalize(centered + vec2(0.00001)) * (blurMask * 0.0055);
        vec3 blurAcc = vec3(0.0);
        blurAcc += texture2D(tDiffuse, clamp(vUv + blurDir * 0.5, 0.0, 1.0)).rgb;
        blurAcc += texture2D(tDiffuse, clamp(vUv - blurDir * 0.5, 0.0, 1.0)).rgb;
        blurAcc += texture2D(tDiffuse, clamp(vUv + blurDir * 1.15, 0.0, 1.0)).rgb;
        blurAcc += texture2D(tDiffuse, clamp(vUv - blurDir * 1.15, 0.0, 1.0)).rgb;
        col = mix(col, blurAcc * 0.25, clamp(blurMask * 0.82, 0.0, 0.85));
      }

      // Filmic shadow toe lift & contrast with restrained dusk desaturation
      col = max(col, vec3(0.0));
      col = mix(col, smoothstep(vec3(0.0), vec3(1.0), col), 0.14);
      col = clamp((col - 0.5) * (uContrast + uLowHealth * 0.14) + 0.5, 0.0, 1.0);
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float sat = max(0.35, uSaturation - uLowHealth * 0.36);
      col = mix(vec3(lum), col, sat);

      // Subtle cool-slate shadows vs warm amber dusk highlights
      vec3 shadowTint = vec3(-0.014, 0.005, 0.022);
      vec3 highlightTint = vec3(0.021, 0.007, -0.015);
      col += mix(shadowTint, highlightTint, smoothstep(0.16, 0.78, lum));

      // Subtle film grain without temporal pixel flicker
      float grain = (hash12(gl_FragCoord.xy + fract(uTime * 37.0) * 100.0) - 0.5) * 0.007;
      col += grain;

      // Vignette (tightens on low health or heavy suppression)
      float vig = 1.0 - dot(centered, centered) * (uVignette + uLowHealth * 0.34 + uSuppression * 0.22);
      col *= clamp(vig, 0.52, 1.0);
      gl_FragColor = vec4(clamp(col, 0.0, 1.0), centerSample.a);
    }
  `,
};

class ViewmodelRenderPass extends Pass {
  constructor(
    private readonly vmScene: THREE.Scene,
    private readonly vmCamera: THREE.Camera,
  ) {
    super();
    this.needsSwap = false;
    this.clear = false;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!this.vmScene.visible) return;
    const prevAutoClear = renderer.autoClear;
    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderToScreen ? null : readBuffer);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.vmScene, this.vmCamera);
    renderer.autoClear = prevAutoClear;
    renderer.setRenderTarget(prevTarget);
  }
}

const _vmInvCamQuat = new THREE.Quaternion();
const _vmSunLocalDir = new THREE.Vector3();

interface MaterialShadowHook {
  origCompile: THREE.Material['onBeforeCompile'];
  origCacheKey: () => string;
  csmCompile?: THREE.Material['onBeforeCompile'];
}

function isShadowLitMaterial(mat: THREE.Material): boolean {
  const m = mat as THREE.Material & {
    isMeshStandardMaterial?: boolean;
    isMeshPhongMaterial?: boolean;
    isMeshLambertMaterial?: boolean;
    isMeshToonMaterial?: boolean;
  };
  return Boolean(
    m.isMeshStandardMaterial ||
      m.isMeshPhongMaterial ||
      m.isMeshLambertMaterial ||
      m.isMeshToonMaterial,
  );
}

function buildWarehouseInteriorEnvScene(): THREE.Scene {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x1f252d);

  const boxMat = new THREE.MeshStandardMaterial({
    color: 0x2c333c,
    roughness: 0.9,
    metalness: 0.05,
    side: THREE.BackSide,
  });
  const shell = new THREE.Mesh(new THREE.BoxGeometry(24, 9, 24), boxMat);
  shell.position.set(0, 4.5, 0);
  envScene.add(shell);

  const floorMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    roughness: 0.85,
    metalness: 0.08,
  });
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(23, 23), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0.05;
  envScene.add(floor);

  const sodiumStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.65, 0.95) });
  for (const [sx, sz] of [
    [-4.5, -5.0],
    [3.5, 5.0],
    [0.0, 0.0],
  ] as [number, number][]) {
    const bay = new THREE.Mesh(new THREE.PlaneGeometry(3.8, 1.4), sodiumStripMat);
    bay.rotation.x = Math.PI / 2;
    bay.position.set(sx, 8.85, sz);
    envScene.add(bay);
  }

  const commsStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.65, 1.55, 2.2) });
  const commsPanel = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 1.8), commsStripMat);
  commsPanel.rotation.y = -Math.PI / 2;
  commsPanel.position.set(11.8, 3.0, 0);
  envScene.add(commsPanel);

  return envScene;
}

function disposeTempEnvScene(scene: THREE.Scene): void {
  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    if (Array.isArray(mesh.material)) {
      for (const m of mesh.material) m.dispose();
    } else if (mesh.material) {
      mesh.material.dispose();
    }
  });
}

export class RenderPipeline {
  public readonly container: HTMLElement;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly scene: THREE.Scene;
  public readonly camera: THREE.PerspectiveCamera;
  public readonly viewmodelScene: THREE.Scene;
  public readonly viewmodelCamera: THREE.PerspectiveCamera;
  public readonly isSoftwareGl: boolean;

  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private vmKeyLight: THREE.DirectionalLight;
  private vmHemiLight: THREE.HemisphereLight;
  private vmRimLight: THREE.DirectionalLight;
  private readonly worldSunDir = new THREE.Vector3();
  private activeMapId: MapId = 'sector_09';
  private csm: CSM | null = null;
  private csmActive = false;
  private materialHooks = new WeakMap<THREE.Material, MaterialShadowHook>();
  private knownLitMaterials = new Set<THREE.Material>();
  private csmAppliedMaterials = new Set<THREE.Material>();
  private composer: EffectComposer | null = null;
  private composerTarget: THREE.WebGLRenderTarget | null = null;
  private renderPass: RenderPass | null = null;
  private gtaoPass: GTAOPass | null = null;
  private viewmodelPass: ViewmodelRenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private outputPass: OutputPass | null = null;
  private gradePass: ShaderPass | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envTex: THREE.Texture | null = null;
  private karachiEnvTex: THREE.Texture | null = null;
  private karachiEnvResolve: (() => void) | null = null;
  private karachiEnvReadyPromise: Promise<void>;
  private warehouseEnvTex: THREE.Texture | null = null;
  private fallbackEnvTex: THREE.Texture | null = null;
  private duskSkyTex: THREE.Texture | null = null;
  private karachiSkyTex: THREE.Texture | null = null;
  private skyTex: THREE.Texture | null = null;
  private currentInteriorBlend = 0;
  private activeProbeMode: 'outdoor' | 'warehouse' = 'outdoor';
  private baseEnvIntensity = 0.44;
  private baseVmEnvIntensity = 0.46;
  private readonly baseFogColor = new THREE.Color(DUSK_LOOK_BIBLE.fogColorHex);
  private readonly interiorFogColor = new THREE.Color(0x473d34);
  private resizeObserver: ResizeObserver | null = null;
  private basePixelRatio = 1;
  private activeQuality: QualityMode = 'ultra';
  private dprState = createDynamicDprState();
  private adaptiveState = createAdaptivePostFxState();
  private lastResizeW = 0;
  private lastResizeH = 0;
  private lastResizeDpr = 0;
  private lastDrawCalls = 0;
  private lastTriangles = 0;
  private composerReady = false;
  private disposed = false;

  constructor(container: HTMLElement, initialFov: number) {
    this.container = container;

    // Detect software WebGL cleanly from GPU renderer string
    this.isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: this.isSoftwareGl,
    });
    const initW = container.clientWidth || window.innerWidth;
    const initH = Math.max(1, container.clientHeight || window.innerHeight);
    this.renderer.setSize(initW, initH);
    this.basePixelRatio = this.isSoftwareGl ? 0.65 : Math.min(window.devicePixelRatio || 1, 2);
    this.renderer.setPixelRatio(this.basePixelRatio * this.dprState.quantizedScale);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = DUSK_LOOK_BIBLE.exposure;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    const sunDirVec = computeSunDirection(
      DUSK_LOOK_BIBLE.sunElevationDeg,
      DUSK_LOOK_BIBLE.sunAzimuthDeg,
    );

    this.scene = new THREE.Scene();
    this.duskSkyTex = createProceduralDuskSkyTexture(sunDirVec);
    this.skyTex = this.duskSkyTex;
    this.scene.background = this.skyTex;
    this.scene.fog = new THREE.FogExp2(DUSK_LOOK_BIBLE.fogColorHex, DUSK_LOOK_BIBLE.fogDensity);
    this.scene.environmentIntensity = 0.44;

    const aspect = initW / initH;
    this.camera = new THREE.PerspectiveCamera(initialFov, aspect, 0.06, 640);
    this.scene.add(this.camera);

    // Dedicated Viewmodel Scene & Camera (FOV 60° depth-cleared pass avoids clipping & wide-FOV distortion)
    this.viewmodelScene = new THREE.Scene();
    this.viewmodelScene.visible = false;
    this.viewmodelScene.environmentIntensity = 0.46;
    this.viewmodelCamera = new THREE.PerspectiveCamera(60, aspect, 0.02, 8);
    this.viewmodelScene.add(this.viewmodelCamera);

    // Upgrade equirectangular dusk sky (drop-in /env/sky_dusk_4k.jpg or composited dusk skyline)
    loadDuskSkyTexture(
      sunDirVec,
      (loadedSky) => {
        if (this.disposed) {
          loadedSky.dispose();
          return;
        }
        const prev = this.duskSkyTex;
        this.duskSkyTex = loadedSky;
        if (this.activeMapId === 'sector_09') {
          this.skyTex = loadedSky;
          this.scene.background = loadedSky;
        }
        if (prev && prev !== this.karachiSkyTex) {
          prev.dispose();
        }
      },
      () => this.disposed,
    );

    // Immediate outdoor RoomEnvironment + localized East Warehouse interior PMREM probe
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.pmrem.compileEquirectangularShader();
    try {
      const studioEnv = new RoomEnvironment();
      this.fallbackEnvTex = this.pmrem.fromScene(studioEnv, 0.04).texture;
      studioEnv.dispose();
      this.scene.environment = this.fallbackEnvTex;
      this.viewmodelScene.environment = this.fallbackEnvTex;

      const whEnvScene = buildWarehouseInteriorEnvScene();
      this.warehouseEnvTex = this.pmrem.fromScene(whEnvScene, 0.04).texture;
      disposeTempEnvScene(whEnvScene);
    } catch {
      // Proceed cleanly to async HDR load
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.onResize();
      });
      this.resizeObserver.observe(container);
    }

    this.karachiEnvReadyPromise = new Promise((resolve) => {
      this.karachiEnvResolve = resolve;
    });

    // Upgrade to bundled 1k HDRs for map-specific IBL lighting (Sector 09 + Karachi Saddar), soft-clamped so sun texels never spike bloom
    try {
      const hdrLoader = new HDRLoader();
      hdrLoader.setDataType(THREE.FloatType);
      let pendingHdrLoads = 2;
      const finishHdrSlot = () => {
        pendingHdrLoads--;
        if (pendingHdrLoads <= 0) {
          this.fallbackEnvTex?.dispose();
          this.fallbackEnvTex = null;
          this.pmrem?.dispose();
          this.pmrem = null;
        }
      };

      const loadClampedHdr = (url: string, onEnv: (env: THREE.Texture) => void, onAlways?: () => void) => {
        hdrLoader.load(
          url,
          (hdr) => {
            if (this.disposed || !this.pmrem) {
              hdr.dispose();
              onAlways?.();
              finishHdrSlot();
              return;
            }
            const hdrData = hdr.image?.data as Float32Array | undefined;
            if (hdrData && hdrData.length >= 4) {
              for (let i = 0; i < hdrData.length; i += 4) {
                hdrData[i] = softClampHdrChannel(hdrData[i]);
                hdrData[i + 1] = softClampHdrChannel(hdrData[i + 1]);
                hdrData[i + 2] = softClampHdrChannel(hdrData[i + 2]);
              }
            }
            hdr.mapping = THREE.EquirectangularReflectionMapping;
            const env = this.pmrem.fromEquirectangular(hdr).texture;
            hdr.dispose();
            onEnv(env);
            onAlways?.();
            finishHdrSlot();
          },
          undefined,
          () => {
            onAlways?.();
            finishHdrSlot();
          },
        );
      };

      loadClampedHdr('/env/bismarckturm_hillside_1k.hdr', (env) => {
        this.envTex = env;
        if (this.activeMapId !== 'karachi_old_city' && this.activeProbeMode === 'outdoor') {
          this.scene.environment = env;
          this.viewmodelScene.environment = env;
        }
      });

      loadClampedHdr(
        '/env/karachi_urban_1k.hdr',
        (env) => {
          this.karachiEnvTex = env;
          if (this.activeMapId === 'karachi_old_city' && this.activeProbeMode === 'outdoor') {
            this.scene.environment = env;
            this.viewmodelScene.environment = env;
          }
        },
        () => {
          this.karachiEnvResolve?.();
          this.karachiEnvResolve = null;
        },
      );
    } catch {
      this.karachiEnvResolve?.();
      this.karachiEnvResolve = null;
      this.pmrem?.dispose();
      this.pmrem = null;
    }

    // Dusk Industrial 3-Point Rig: Low 20° warm key sun (single-cascade Balanced OR dual-cascade CSM) + cool slate hemi + cool teal rim
    const sunDir = new THREE.Vector3(sunDirVec.x, sunDirVec.y, sunDirVec.z).normalize();
    this.worldSunDir.copy(sunDir);
    const keyLight = new THREE.DirectionalLight(
      DUSK_LOOK_BIBLE.sunColorHex,
      DUSK_LOOK_BIBLE.sunIntensity,
    );
    keyLight.position.copy(sunDir).multiplyScalar(110);
    keyLight.castShadow = !this.isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 8;
    keyLight.shadow.camera.far = 240;
    const d = 54;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.00035;
    keyLight.shadow.normalBias = 0.022;
    keyLight.shadow.camera.layers.enable(2);
    this.keyLight = keyLight;
    this.scene.add(keyLight);
    this.scene.add(keyLight.target);

    if (!this.isSoftwareGl) {
      this.csm = new CSM({
        camera: this.camera,
        parent: this.scene,
        cascades: 2,
        maxFar: 95,
        mode: 'custom',
        customSplitsCallback: (_cascades, _near, _far, target) => {
          target.push(0.28, 1.0);
        },
        shadowMapSize: 2048,
        lightDirection: sunDir.clone().negate(),
        lightIntensity: DUSK_LOOK_BIBLE.sunIntensity,
        lightNear: 1,
        lightFar: 255,
        lightMargin: 80,
        shadowBias: -0.00032,
      });
      this.csm.fade = true;
      for (const l of this.csm.lights) {
        l.color.setHex(DUSK_LOOK_BIBLE.sunColorHex);
        l.shadow.normalBias = 0.022;
        l.shadow.radius = 2.0;
        l.shadow.camera.layers.enable(2);
      }
      this.csm.updateFrustums();
    }

    const hemiLight = new THREE.HemisphereLight(
      DUSK_LOOK_BIBLE.hemiSkyHex,
      DUSK_LOOK_BIBLE.hemiGroundHex,
      DUSK_LOOK_BIBLE.hemiIntensity,
    );
    this.hemiLight = hemiLight;
    this.scene.add(hemiLight);

    const rimLight = new THREE.DirectionalLight(
      DUSK_LOOK_BIBLE.rimColorHex,
      DUSK_LOOK_BIBLE.rimIntensity,
    );
    rimLight.position.set(-sunDir.x * 75, 26, -sunDir.z * 75);
    this.rimLight = rimLight;
    this.scene.add(rimLight);

    // Matching 3-Point Lights inside viewmodelScene (rotated into camera space each frame)
    this.vmKeyLight = new THREE.DirectionalLight(
      DUSK_LOOK_BIBLE.sunColorHex,
      DUSK_LOOK_BIBLE.sunIntensity * 0.92,
    );
    this.vmKeyLight.position.copy(sunDir).multiplyScalar(10);
    this.viewmodelScene.add(this.vmKeyLight);

    const vmHemiLight = new THREE.HemisphereLight(
      DUSK_LOOK_BIBLE.hemiSkyHex,
      DUSK_LOOK_BIBLE.hemiGroundHex,
      DUSK_LOOK_BIBLE.hemiIntensity * 1.15,
    );
    this.vmHemiLight = vmHemiLight;
    this.viewmodelScene.add(vmHemiLight);

    this.vmRimLight = new THREE.DirectionalLight(
      DUSK_LOOK_BIBLE.rimColorHex,
      DUSK_LOOK_BIBLE.rimIntensity * 1.1,
    );
    this.vmRimLight.position.set(-sunDir.x * 10, 4, -sunDir.z * 10);
    this.viewmodelScene.add(this.vmRimLight);
  }

  public applyMapAtmosphere(mapId: MapId): void {
    this.activeMapId = mapId;
    const bible = mapId === 'karachi_old_city' ? KARACHI_LOOK_BIBLE : DUSK_LOOK_BIBLE;
    const sunDirVec = computeSunDirection(bible.sunElevationDeg, bible.sunAzimuthDeg);
    this.worldSunDir.set(sunDirVec.x, sunDirVec.y, sunDirVec.z).normalize();

    this.keyLight.color.setHex(bible.sunColorHex);
    this.keyLight.intensity = bible.sunIntensity;
    this.keyLight.position.copy(this.worldSunDir).multiplyScalar(110);

    if (this.csm) {
      this.csm.lightDirection.copy(this.worldSunDir).negate();
      for (const l of this.csm.lights) {
        l.color.setHex(bible.sunColorHex);
        l.intensity = bible.sunIntensity;
      }
      this.csm.updateFrustums();
    }

    this.hemiLight.color.setHex(bible.hemiSkyHex);
    this.hemiLight.groundColor.setHex(bible.hemiGroundHex);
    this.hemiLight.intensity = bible.hemiIntensity;
    this.rimLight.color.setHex(bible.rimColorHex);
    this.rimLight.intensity = bible.rimIntensity;
    this.rimLight.position.set(-this.worldSunDir.x * 75, 26, -this.worldSunDir.z * 75);

    this.vmKeyLight.color.setHex(bible.sunColorHex);
    this.vmKeyLight.intensity = bible.sunIntensity * 0.92;
    this.vmHemiLight.color.setHex(bible.hemiSkyHex);
    this.vmHemiLight.groundColor.setHex(bible.hemiGroundHex);
    this.vmHemiLight.intensity = bible.hemiIntensity * 1.15;
    this.vmRimLight.color.setHex(bible.rimColorHex);
    this.vmRimLight.intensity = bible.rimIntensity * 1.1;

    this.baseFogColor.setHex(bible.fogColorHex);
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.setHex(bible.fogColorHex);
      this.scene.fog.density = bible.fogDensity;
    }

    const cfg = getQualityPresetConfig(this.activeQuality, this.isSoftwareGl);
    this.renderer.toneMappingExposure = bible.exposure * cfg.exposure;

    if (mapId === 'karachi_old_city') {
      if (!this.karachiSkyTex) {
        this.karachiSkyTex = createProceduralKarachiSkyTexture(sunDirVec);
      }
      this.skyTex = this.karachiSkyTex;
      this.scene.background = this.karachiSkyTex;
      this.activeProbeMode = 'outdoor';
      const outdoorTex = this.karachiEnvTex ?? this.envTex ?? this.fallbackEnvTex;
      if (outdoorTex) {
        this.scene.environment = outdoorTex;
        this.viewmodelScene.environment = outdoorTex;
      }
    } else {
      if (!this.duskSkyTex) {
        this.duskSkyTex = createProceduralDuskSkyTexture(sunDirVec);
      }
      this.skyTex = this.duskSkyTex;
      this.scene.background = this.duskSkyTex;
      this.activeProbeMode = 'outdoor';
      const outdoorTex = this.envTex ?? this.fallbackEnvTex;
      if (outdoorTex) {
        this.scene.environment = outdoorTex;
        this.viewmodelScene.environment = outdoorTex;
      }
    }
    this.currentInteriorBlend = 0;
  }

  public waitForKarachiEnvReady(): Promise<void> {
    return this.karachiEnvReadyPromise;
  }

  public attachViewmodel(fpRoot: THREE.Group): void {
    this.viewmodelScene.add(fpRoot);
  }

  public initPostProcessing(fpRoot: THREE.Group, quality: QualityMode): void {
    const initW = this.container.clientWidth || window.innerWidth;
    const initH = Math.max(1, this.container.clientHeight || window.innerHeight);

    // Hardware GPU clamped MSAA Half-Res GTAO -> Depth-Cleared Viewmodel Pass -> HDR Bloom -> ACES Output -> Grade
    if (!this.isSoftwareGl) {
      const safeSamples = Math.min(4, Math.max(0, this.renderer.capabilities.maxSamples || 0));
      this.composerTarget = new THREE.WebGLRenderTarget(initW, initH, {
        type: THREE.HalfFloatType,
        samples: safeSamples,
      });
      this.composer = new EffectComposer(this.renderer, this.composerTarget);
      this.renderPass = new RenderPass(this.scene, this.camera);
      this.composer.addPass(this.renderPass);

      const aoW = Math.max(256, Math.floor(initW * 0.5));
      const aoH = Math.max(256, Math.floor(initH * 0.5));
      this.gtaoPass = new GTAOPass(this.scene, this.camera, aoW, aoH);
      this.gtaoPass.output = GTAOPass.OUTPUT.Default;
      this.gtaoPass.blendIntensity = 0.65;
      this.gtaoPass.updateGtaoMaterial({
        radius: 0.48,
        distanceExponent: 1.8,
        thickness: 1.1,
        scale: 1.0,
        samples: 12,
        distanceFallOff: 1.0,
      });
      this.composer.addPass(this.gtaoPass);

      this.viewmodelPass = new ViewmodelRenderPass(this.viewmodelScene, this.viewmodelCamera);
      this.composer.addPass(this.viewmodelPass);

      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.1, 0.28, 1.05);
      // Firefly-safe clamped soft-knee high-pass prevents sub-pixel specular needles or NaNs from exploding bloom
      this.bloomPass.materialHighPassFilter.fragmentShader = /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec3 defaultColor;
        uniform float defaultOpacity;
        uniform float luminosityThreshold;
        uniform float smoothWidth;
        varying vec2 vUv;

        void main() {
          vec4 rawTexel = texture2D(tDiffuse, vUv);
          vec3 safeRgb = vec3(
            (rawTexel.r >= 0.0 && rawTexel.r <= 65000.0) ? rawTexel.r : 0.0,
            (rawTexel.g >= 0.0 && rawTexel.g <= 65000.0) ? rawTexel.g : 0.0,
            (rawTexel.b >= 0.0 && rawTexel.b <= 65000.0) ? rawTexel.b : 0.0
          );
          safeRgb = min(safeRgb, vec3(2.4));
          float lum = dot(safeRgb, vec3(0.2126, 0.7152, 0.0722));
          float alpha = smoothstep(luminosityThreshold, luminosityThreshold + max(0.06, smoothWidth), lum);
          float excess = max(0.0, lum - luminosityThreshold);
          float compressed = excess / (1.0 + excess * 0.9);
          float scale = lum > 1e-4 ? min(1.0, (compressed / lum) * 1.35) : 0.0;
          vec3 bloomRgb = min(safeRgb * scale * alpha, vec3(0.95));
          gl_FragColor = mix(vec4(defaultColor, defaultOpacity), vec4(bloomRgb, 1.0), alpha);
        }
      `;
      this.bloomPass.materialHighPassFilter.needsUpdate = true;
      this.composer.addPass(this.bloomPass);
      this.outputPass = new OutputPass();
      this.composer.addPass(this.outputPass);
      this.gradePass = new ShaderPass(CinematicGradeShader);
      this.composer.addPass(this.gradePass);

      this.applyQualitySettings(quality);
      const prevFpVis = fpRoot.visible;
      const prevVmVis = this.viewmodelScene.visible;
      fpRoot.visible = true;
      this.viewmodelScene.visible = true;
      this.renderer.compile(this.scene, this.camera);
      this.renderer.compile(this.viewmodelScene, this.viewmodelCamera);
      fpRoot.visible = prevFpVis;
      this.viewmodelScene.visible = prevVmVis;
    }

    this.composerReady = true;
    this.applyQualitySettings(quality);
  }

  public syncShadowMaterials(root: THREE.Object3D = this.scene): void {
    const collectMat = (mat: THREE.Material) => {
      if (!isShadowLitMaterial(mat)) return;
      this.knownLitMaterials.add(mat);
    };
    root.traverse((obj) => {
      const m = (obj as THREE.Mesh).material;
      if (!m) return;
      if (Array.isArray(m)) {
        for (const item of m) collectMat(item);
      } else {
        collectMat(m);
      }
    });

    const enableCsm = this.csmActive && this.csm !== null && !this.isSoftwareGl;
    for (const mat of this.knownLitMaterials) {
      if (enableCsm) {
        if (this.csmAppliedMaterials.has(mat)) continue;
        let hook = this.materialHooks.get(mat);
        if (!hook) {
          hook = {
            origCompile: mat.onBeforeCompile,
            origCacheKey: mat.customProgramCacheKey,
          };
          this.csm!.setupMaterial(mat);
          hook.csmCompile = mat.onBeforeCompile;
          this.materialHooks.set(mat, hook);
        }
        mat.defines = mat.defines || {};
        mat.defines.USE_CSM = 1;
        mat.defines.CSM_CASCADES = 2;
        mat.defines.CSM_FADE = '';
        const h = hook;
        mat.onBeforeCompile = (shader, renderer) => {
          if (h.origCompile && h.origCompile !== h.csmCompile) {
            h.origCompile.call(mat, shader, renderer);
          }
          h.csmCompile?.call(mat, shader, renderer);
        };
        mat.customProgramCacheKey = () => {
          const base = h.origCacheKey ? h.origCacheKey.call(mat) : '';
          return base ? `${base}|csm2` : 'csm2';
        };
        mat.needsUpdate = true;
        this.csmAppliedMaterials.add(mat);
      } else if (this.csmAppliedMaterials.has(mat)) {
        const hook = this.materialHooks.get(mat);
        if (hook) {
          mat.onBeforeCompile = hook.origCompile;
          mat.customProgramCacheKey = hook.origCacheKey;
        }
        if (mat.defines) {
          delete mat.defines.USE_CSM;
          delete mat.defines.CSM_CASCADES;
          delete mat.defines.CSM_FADE;
        }
        mat.needsUpdate = true;
        this.csmAppliedMaterials.delete(mat);
      }
    }
  }

  public updateAtmosphere(
    camX: number,
    camY: number,
    camZ: number,
    openDoorRatio: number,
    dt: number,
  ): void {
    if (this.disposed) return;

    if (this.csmActive && this.csm && !this.isSoftwareGl) {
      this.camera.updateMatrixWorld();
      this.csm.update();
    } else if (this.keyLight.visible && this.keyLight.castShadow && !this.isSoftwareGl) {
      const snapStep = 108 / 1024;
      const sx = Math.round(camX / snapStep) * snapStep;
      const sz = Math.round(camZ / snapStep) * snapStep;
      this.keyLight.target.position.set(sx, 0, sz);
      this.keyLight.target.updateMatrixWorld();
      this.keyLight.position.set(
        sx + this.worldSunDir.x * 110,
        this.worldSunDir.y * 110,
        sz + this.worldSunDir.z * 110,
      );
    }

    const activeBible =
      this.activeMapId === 'karachi_old_city' ? KARACHI_LOOK_BIBLE : DUSK_LOOK_BIBLE;
    const atmo = computeInteriorAtmosphereState(
      camX,
      camY,
      camZ,
      openDoorRatio,
      this.activeMapId,
    );
    this.currentInteriorBlend = THREE.MathUtils.damp(
      this.currentInteriorBlend,
      atmo.interiorBlend,
      8.5,
      dt,
    );

    const nextProbe: 'outdoor' | 'warehouse' =
      this.activeMapId === 'sector_09' &&
      this.currentInteriorBlend >= 0.45 &&
      this.warehouseEnvTex
        ? 'warehouse'
        : 'outdoor';
    if (nextProbe !== this.activeProbeMode) {
      this.activeProbeMode = nextProbe;
      const targetTex =
        nextProbe === 'warehouse'
          ? this.warehouseEnvTex
          : this.activeMapId === 'karachi_old_city'
            ? (this.karachiEnvTex ?? this.envTex ?? this.fallbackEnvTex)
            : (this.envTex ?? this.fallbackEnvTex);
      if (targetTex) {
        this.scene.environment = targetTex;
        this.viewmodelScene.environment = targetTex;
      }
    }

    this.scene.environmentIntensity = this.baseEnvIntensity * atmo.envIntensityScale;
    this.viewmodelScene.environmentIntensity =
      this.baseVmEnvIntensity * (0.85 + 0.15 * atmo.envIntensityScale);
    this.hemiLight.intensity = activeBible.hemiIntensity * atmo.hemiIntensityScale;
    void this.rimLight;

    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.density = activeBible.fogDensity * atmo.fogDensityScale;
      this.scene.fog.color
        .copy(this.baseFogColor)
        .lerp(this.interiorFogColor, this.currentInteriorBlend * 0.65);
    }
  }

  public applyQualitySettings(quality: QualityMode): void {
    this.activeQuality = quality;
    this.adaptiveState = createAdaptivePostFxState();
    const cfg = getQualityPresetConfig(quality, this.isSoftwareGl);
    const activeBible =
      this.activeMapId === 'karachi_old_city' ? KARACHI_LOOK_BIBLE : DUSK_LOOK_BIBLE;
    this.basePixelRatio = this.isSoftwareGl
      ? cfg.maxPixelRatio
      : Math.min(window.devicePixelRatio || 1, cfg.maxPixelRatio);
    this.renderer.setPixelRatio(this.basePixelRatio * this.dprState.quantizedScale);
    this.renderer.shadowMap.enabled = cfg.shadowsEnabled;
    this.renderer.toneMappingExposure = activeBible.exposure * cfg.exposure;

    const wantCsm = !this.isSoftwareGl && cfg.shadowsEnabled && cfg.shadowCascades === 2 && this.csm !== null;
    this.csmActive = wantCsm;
    if (this.csm) {
      for (const l of this.csm.lights) {
        l.visible = wantCsm;
        l.castShadow = wantCsm;
        l.shadow.radius = cfg.shadowRadius;
      }
    }
    this.keyLight.visible = !wantCsm;
    this.keyLight.castShadow = !wantCsm && cfg.shadowsEnabled;
    this.keyLight.shadow.radius = cfg.shadowRadius;
    this.syncShadowMaterials(this.scene);

    this.applyAdaptiveGtaoState(quality);
    if (this.bloomPass) {
      this.bloomPass.enabled = cfg.bloomEnabled;
      this.bloomPass.strength = cfg.bloomStrength;
      this.bloomPass.radius = quality === 'cinematic' ? 0.3 : 0.24;
      this.bloomPass.threshold = quality === 'cinematic' ? 1.02 : 1.08;
    }
    if (this.gradePass) {
      this.gradePass.uniforms.uContrast.value = quality === 'cinematic' ? 1.09 : 1.07;
      this.gradePass.uniforms.uVignette.value = quality === 'cinematic' ? 0.25 : 0.22;
    }
    this.baseEnvIntensity = cfg.envIntensity * 0.4;
    this.baseVmEnvIntensity = cfg.envIntensity * 0.44;
    this.scene.environmentIntensity = this.baseEnvIntensity;
    this.viewmodelScene.environmentIntensity = this.baseVmEnvIntensity;
    this.onResize();
  }

  private applyAdaptiveGtaoState(quality: QualityMode): void {
    if (!this.gtaoPass) return;
    if (this.isSoftwareGl) {
      this.gtaoPass.enabled = false;
      return;
    }
    const aoCfg = getAdaptiveGtaoConfig(quality, this.adaptiveState.tier);
    this.gtaoPass.enabled = aoCfg.enabled;
    this.gtaoPass.blendIntensity = quality === 'cinematic' ? 0.74 : 0.64;
    if (aoCfg.enabled) {
      this.gtaoPass.updateGtaoMaterial({
        radius: quality === 'cinematic' ? 0.54 : 0.46,
        distanceExponent: 1.8,
        thickness: 1.15,
        scale: 1.0,
        samples: aoCfg.samples,
        distanceFallOff: 1.0,
      });
    }
  }

  public updateDynamicResolution(frameMs: number, dt: number): void {
    if (this.disposed) return;
    const res = stepDynamicDprScale(this.dprState, frameMs, this.isSoftwareGl, dt);
    if (res.changed) {
      this.renderer.setPixelRatio(this.basePixelRatio * res.quantizedScale);
      // Skip immediate render here because loop() invokes renderFrame() right after this call
      this.resizeRenderer(false);
    }
    const adaptiveRes = stepAdaptivePostFxTier(
      this.adaptiveState,
      res.emaFrameMs,
      res.quantizedScale,
      this.activeQuality,
      this.isSoftwareGl,
      dt,
    );
    if (adaptiveRes.changed) {
      this.applyAdaptiveGtaoState(this.activeQuality);
    }
  }

  public getPerfMetrics(): {
    dprScale: number;
    effectiveDpr: number;
    drawCalls: number;
    triangles: number;
    geometries: number;
    textures: number;
    adaptiveTier: 0 | 1 | 2;
  } {
    const info = this.renderer.info;
    return {
      dprScale: this.dprState.quantizedScale,
      effectiveDpr: Number((this.basePixelRatio * this.dprState.quantizedScale).toFixed(2)),
      drawCalls: this.lastDrawCalls || info.render.calls,
      triangles: this.lastTriangles || info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      adaptiveTier: this.adaptiveState.tier,
    };
  }

  public updateLowHealthGrade(health: number, dt: number, suppressionFlash = 0): void {
    if (!this.gradePass) return;
    const lowRatio = health < 35 ? Math.min(1, (35 - health) / 30) : 0;
    this.gradePass.uniforms.uLowHealth.value = THREE.MathUtils.damp(
      this.gradePass.uniforms.uLowHealth.value,
      lowRatio,
      6,
      dt,
    );
    const targetSuppression = Math.min(1, Math.max(0, suppressionFlash));
    this.gradePass.uniforms.uSuppression.value = THREE.MathUtils.damp(
      this.gradePass.uniforms.uSuppression.value,
      targetSuppression,
      10,
      dt,
    );
  }

  public setFov(fov: number): void {
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
  }

  public setViewmodelFov(fov: number): void {
    if (Math.abs(this.viewmodelCamera.fov - fov) > 0.05) {
      this.viewmodelCamera.fov = fov;
      this.viewmodelCamera.updateProjectionMatrix();
    }
  }

  public requestPointerLockSafe(touchActive: boolean): void {
    if (touchActive) return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Headless or sandboxed iframe fallback uses drag look
    }
  }

  public exitPointerLockIfOwned(): void {
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
  }

  public isPointerLockedElement(): boolean {
    return document.pointerLockElement === this.renderer.domElement;
  }

  public renderFrame(): void {
    if (this.viewmodelScene.visible) {
      _vmInvCamQuat.copy(this.camera.quaternion).invert();
      _vmSunLocalDir.copy(this.worldSunDir).applyQuaternion(_vmInvCamQuat);
      this.vmKeyLight.position.copy(_vmSunLocalDir).multiplyScalar(10);
      this.vmRimLight.position.set(-_vmSunLocalDir.x * 10, 4, -_vmSunLocalDir.z * 10);
    }

    if (this.gradePass) {
      this.gradePass.uniforms.uTime.value = performance.now() * 0.001;
    }
    const prevAutoReset = this.renderer.info.autoReset;
    this.renderer.info.autoReset = false;
    this.renderer.info.reset();
    try {
      if (this.composer && !this.isSoftwareGl) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
        if (this.viewmodelScene.visible) {
          const prevAutoClear = this.renderer.autoClear;
          this.renderer.autoClear = false;
          this.renderer.clearDepth();
          this.renderer.render(this.viewmodelScene, this.viewmodelCamera);
          this.renderer.autoClear = prevAutoClear;
        }
      }
      this.lastDrawCalls = this.renderer.info.render.calls;
      this.lastTriangles = this.renderer.info.render.triangles;
    } finally {
      this.renderer.info.autoReset = prevAutoReset;
    }
  }

  public afterSoftwareDraw(onComplete: () => void, scheduleId: (id: number) => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        scheduleId(window.setTimeout(poll, 5));
      } else {
        if (sync) gl.deleteSync(sync);
        scheduleId(window.setTimeout(onComplete, 16));
      }
    };
    scheduleId(window.setTimeout(poll, 5));
  }

  public onResize = (): void => {
    this.resizeRenderer(true);
  };

  private resizeRenderer(renderImmediately: boolean): void {
    if (this.disposed) return;
    const w = this.container.clientWidth || window.innerWidth;
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const dpr = this.renderer.getPixelRatio();
    if (w === this.lastResizeW && h === this.lastResizeH && Math.abs(dpr - this.lastResizeDpr) < 1e-4) {
      return;
    }
    this.lastResizeW = w;
    this.lastResizeH = h;
    this.lastResizeDpr = dpr;
    const aspect = w / h;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.csm?.updateFrustums();
    this.viewmodelCamera.aspect = aspect;
    this.viewmodelCamera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer?.setSize(w, h);
    if (this.gtaoPass) {
      this.gtaoPass.setSize(Math.max(256, Math.floor(w * 0.5)), Math.max(256, Math.floor(h * 0.5)));
    }
    this.bloomPass?.setSize(w, h);
    if (renderImmediately && this.composerReady) {
      this.renderFrame();
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.csm?.remove();
    this.csm?.dispose();
    this.csm = null;
    this.knownLitMaterials.clear();
    this.csmAppliedMaterials.clear();
    this.pmrem?.dispose();
    this.envTex?.dispose();
    this.karachiEnvTex?.dispose();
    this.karachiEnvResolve?.();
    this.karachiEnvResolve = null;
    this.warehouseEnvTex?.dispose();
    this.fallbackEnvTex?.dispose();
    this.duskSkyTex?.dispose();
    this.karachiSkyTex?.dispose();
    this.skyTex = null;
    this.renderPass?.dispose();
    this.gtaoPass?.dispose();
    this.viewmodelPass?.dispose();
    this.bloomPass?.dispose();
    this.outputPass?.dispose();
    this.gradePass?.dispose();
    this.composer?.dispose();
    this.composerTarget?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
