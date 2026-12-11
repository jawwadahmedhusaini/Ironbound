# IRONBOUND: Sector 09 — Asset Pipeline & Payload Budget

## 1. Runtime Decoders (Zero CDN Dependencies)
- **KTX2 / Basis Universal**: `KTX2Loader` is configured globally on `PbrAssetLibrary` and `CharacterAnimator` via `/basis/` (`public/basis/basis_transcoder.js` and `public/basis/basis_transcoder.wasm`, copied directly from `three/examples/jsm/libs/basis/`).
- **Meshopt Geometry Compression**: `MeshoptDecoder` (`three/addons/libs/meshopt_decoder.module.js`) is attached to every `GLTFLoader` instance for `EXT_meshopt_compression` quantized/compressed GLBs.

## 2. Two-Tier Payload Staging (`< 15 MiB` Critical Boot)
All runtime assets are audited in `ASSET_TIER_MANIFEST` (`src/game/perfPipeline.ts`):

| Tier | Contents | Payload Size | When Loaded |
| :--- | :--- | ---: | :--- |
| **Critical Boot** | `Soldier.glb`, `bismarckturm_hillside_1k.hdr`, `aerial_grass_rock/`, `src/assets/images/*` | **13.43 MiB** (`14,081,409 B`) | Prior to `ready: true` loading gate release |
| **Deferred Tier A (`streaming`)** | `Barrel_01`, `ammo_box`, `medical_box`, `old_military_crate`, `wooden_military_crate`, `concrete_road_barrier_02`, `service_pistol`, `bolt_action_rifle_7_62` | ~20.9 MiB | Asynchronous background stream right after boot |
| **Deferred Tier B (`complete`)** | `covered_car`, `portable_generator`, `metal_jerrycan_green`, `vintage_radio_transceiver`, `rock_07`, `shrub_03`, `fern_02` | ~18.8 MiB | Asynchronous second wave |

Every compound prop already renders immediately with procedural Three.js geometry and upgrades seamlessly per-tier via `level.upgradePropsWithPbrAssets(assets)`.

## 3. Recommended Offline Compression Commands (When Replacing / Adding GLBs)
For new `.glb` models or `.ktx2` PBR textures dropped into `/public/models/` or `/public/textures/`:

```bash
# Compress GLB geometry with Meshopt & convert embedded textures to BasisU UASTC/ETC1S KTX2
npx @gltf-transform/cli optimize input.glb output.glb \
  --compress meshopt \
  --texture-compress ktx2
```

Or via `gltfpack` + `toktx`:

```bash
# Geometry quantization + Meshopt
gltfpack -i input.gltf -o output.glb -cc -kn

# Normal/ORM maps -> UASTC (high fidelity); Albedo maps -> ETC1S (compact)
toktx --t2 --uastc 2 --zcmp 18 normal_uastc.ktx2 normal.png
toktx --t2 --bcmp albedo_etc1s.ktx2 albedo.png
```

## 4. Milestone 1 Environment & Material Register
All new Milestone 1 assemblies reuse verified in-repo CC0 textures and procedural WebGL materials with zero external CDN fetches and zero boot-budget expansion:

- **East Warehouse Hero (`src/game/warehouseHero.ts` — `buildEastWarehouseHero`)**:
  - Architectural shell: perimeter concrete dado plinths (`warehouseDado`), corrugated steel upper wall cladding (`warehouseCorrugated`), steel I-beam exterior pilasters, coping fascia, downspouts, and switchgear/conduit risers.
  - Loading docks: South (`7.6m`) & North (`6.4m`) rolling shutter hood barrels, guide C-channels, rubber bumpers, safety-orange dock bollards, and exterior concrete apron slabs.
  - Interior structure: built-up H-beam columns with concrete piers & safety-orange hazard collars, 5 pitched Warren steel roof trusses (`z = -14..+14`, hatch-cleared), longitudinal purlins, suspended galvanized HVAC ducting, overhead cable tray, 6 high-bay hooded luminaires + additive volumetric light cones (`lightBeamMat`), glazed Comms Relay Office partitions (`glass`) with server racks, 4 braced multi-tier pallet racks, 12-part industrial forklift carrying strapped pallet cargo, perimeter workbenches, and detailed rooftop HVAC condenser units.
- **Logistics Yard Hero (`src/game/warehouseHero.ts` — `buildLogisticsYardHero`)**:
  - South Gate Security Guardhouse on raised curb island with wraparound glazing, console monitor (`coolSecurityGlow`), overhanging corrugated canopy, amber roof beacon (`beaconGlow`), and raised `56°` striped barrier gate stanchion.
  - Generator & Bulk Diesel Fuel Containment Depot (`x = 18..22, z = 11..18`): concrete bund pad, twin horizontal steel diesel tanks on saddles, fuel manifold piping toward `portable_generator`, and safety bollards.
  - Compound perimeter concrete buttress pilasters every `18m` and curated yard prop clusters (`960` edge pebbles, `240` outer scrub tufts, `180` cargo pallets, `240` supply cartons, `64` safety cones, `56` bollards, `48` flanged cable reels).
- **Textures Reused (`src/game/textures.ts`)**: `tex_concrete_wall_1795014696790.jpg`, `tex_corrugated_steel_1795014697014.jpg`, `tex_gunmetal_wear_1795325467910.jpg`, `tex_wood_crate_1795325467915.jpg`, `aerial_grass_rock/{diff,nor}.jpg`, plus synthesized Sobel normal/roughness maps and `RoomEnvironment` synchronous IBL fallback (`RenderPipeline.ts`).

## 5. Milestone 2 PBR Material, Lighting & Atmospheric Upgrades
- **Concrete & Floor Weathering (`src/game/textures.ts`)**:
  - Added world-space `onBeforeCompile` macro weathering (`applyConcreteMacroWeathering`) with isolated `customProgramCacheKey` shaders across `warehouseFloor`, `concrete`, `concreteTrim`, `warehouseConcrete`, and `warehouseDado`.
  - `warehouseFloor` now synthesizes `4.0m × 4.0m` saw-cut concrete expansion joints, forklift aisle tire wear, and macro roughness variation (`0.66..0.98`), paired with 4 interior hydraulic oil stains (`src/game/level.ts`) at `y = 0.147`.
  - Calibrated matte concrete `envMapIntensity` (`0.24–0.38`) vs corrugated painted steel (`0.72–0.88`, `metalness: 0.20–0.36`) vs architectural glazing (`envMapIntensity: 1.45`, `specularIntensity: 1.0`, `roughness: 0.06`).
- **Dusk Lighting, Shadow Frustum & Post-FX (`src/game/duskAtmosphere.ts`, `src/game/engine/RenderPipeline.ts`, `src/game/physics.ts`)**:
  - Tuned `DUSK_LOOK_BIBLE` (`sunIntensity: 3.25`, `rimIntensity: 0.90`, `fogColorHex: 0x374350`, `fogDensity: 0.0079`) synced with both procedural and composited sky horizon bands.
  - Tightened directional shadow frustum (`d = 76`, `bias = -0.00032`, `normalBias = 0.021`), tuned `CinematicGradeShader` shadow toe lift + split tone, and refined GTAO (`radius: 0.54`, `blendIntensity: 0.74`) and Bloom thresholds (`0.89` Cinematic / `0.92` Ultra).
  - Fixed `RenderPipeline.getPerfMetrics()` by accumulating `renderer.info.render` across all composer/viewmodel passes per frame (`autoReset = false` + explicit per-frame `reset()`).

## 6. Milestone 3 Character & Weapon Art + Animations Register
- **FPS Weapons & First-Person Hands (`src/game/models.ts`, `src/game/viewmodelMath.ts`, `src/game/engine/CameraRig.ts`)**:
  - Upgraded `ar` (MK18/M416: quick-detach suppressor collar/latch/flutes, folded MBUS BUIS iron sights, PEQ tape switch, bolt catch, sling loop, EOTech EXPS3 rotary controls & QD lever), `smg` (MP5SD: H&K rear drum & hooded front post, paddle release, selector, Aimpoint T-2 capped windage/elevation turrets), `shotgun` (M870: serrated standoff breacher choke teeth, ventilated barrel rib, steel trigger bow), `sniper` (M24 fallback: baffled tank brake, adjustable cheek riser, folded Harris bipod legs, scope rings/turrets, articulated bolt handle), and `pistol` (P226 fallback: beveled slide with machined serrations, 3-dot tritium sight, skeletonized hammer, X300 underbarrel weapon light, bumper mag pad).
  - Upgraded `buildGlovedHand` and `buildArticulatedArmSleeve` with synthetic leather palm patches, segmented knuckle pads, wrist retention buckles, elbow cuffs, and an angled rugged tactical watch bezel/dial (`watchScreen`).
  - Added biological resting breathing sway (`breathPhase` + sniper `holdBreathFactor` damping) in `computeViewmodelSwayAndBob`.
- **Character Archetype Silhouettes & Ballistic Shield (`src/game/characterAnimator.ts`, `src/game/models.ts`)**:
  - Upgraded `createBallisticShieldMesh` with angled flanking wings, bolted viewport bezel frame, rear grab bar/forearm pad, and steel kick-plate.
  - Added modular `Soldier.glb` archetype silhouette attachments inside `CharacterAnimator.attachArchetypeTacticalKit` (using pooled unit primitives & world-scale-compensated `boneUnitsPerMeter` on `headBone` & `spine2Bone`): `player` monocular NVG + shoulder comms antenna, `commander` dual-tube NVGs + brass helmet crest/collar + heavy pauldrons, `heavy` armor collar/pauldrons/pack, `sniper` recon cowl + shoulder scrim + field roll, `breacher` emissive chest stun canisters + breaching pack, `shield` brow armor, `rusher` chest pouch rig, and `rifleman` comms antenna; aligned `telegraphGlint` onto `+Z` face visor (`(0, 10, 14)`).

## 7. Milestone 4 VFX & Environmental Storytelling Register
- **Combat & Atmospheric Particle VFX (`src/game/vfx.ts`, `src/game/textures.ts`, `src/game/gameFeelMath.ts`, `src/game/engine/CombatSystem.ts`, `src/game/engine/OrdnanceSystem.ts`)**:
  - Replaced uniform cubic particle bursts with quaternion velocity-aligned elongated metallic spark streaks (`computeImpactSparkStretch`), tumbling oblong wood splinters, jagged glass shards, and crisp multi-lobe volumetric smoke plumes (`makeSmokeTexture`) with per-instance color tinting (`0xffffff` base + `setColorAt`) distinguishing gunsmoke, sandstone impact dust, M18 smoke screens, and blast soot.
  - Upgraded `makeBulletHoleTexture()` with scorched impact craters and 8 radial fracture lines (`ClampToEdgeWrapping`), added idle-slot metallic impact flash bursts (`triggerIdleSparkLight`), dual shockwave rings + heavy scorch floor/roof decals on frag and fuel-drum explosions (`stampBlastScorch`, `computeBlastScorchScale`), plus caliber-specific brass/red-12G ejected shell casings.
  - Added two-stratum ambient floating dust motes (courtyard dusk ash vs illuminated East Warehouse aisle dust) and guard-capped localized exhaust/dust vent emission (`stepLocalizedVentEmission`) at the diesel generator stack and warehouse high-bay skylight zones.
- **Environmental Storytelling (`src/game/warehouseHero.ts`, `src/game/level.ts`, `src/game/textures.ts`)**:
  - Added a `512×512` `2×2` shared `signageAtlasMat` (`BAY 01 // RECEIVING`, `BAY 02 // NORTH GATE`, `COMMS RELAY`, `CAUTION // DIESEL`) UV-cropped across `addAtlasSign` quads so all exterior and interior facility plates merge into 1 static batch.
  - Added articulated surveillance CCTV camera pods (`addSecurityCameraPod`) overlooking South Gate Guardhouse, East Warehouse West bays, Comms Relay aisle, and Watchtower NW corner, plus a forklift hydraulic floor jack & cantilevered toolbox cluster, workbench vises/diagnostic meters & welding gas cylinder, sandbag field ammo tins, vehicle braking skid marks, concrete wheel-stops, and North Helipad corner apron stencils & wind-sock mast.

## 8. Milestone 5 Performance, Adaptive Quality & Final Polish Register
- **Render Loop & Duplicate-Frame Fix (`src/game/engine/RenderPipeline.ts`, `src/game/engine/TacticalShooterEngine.ts`)**:
  - Eliminated a duplicate full-frame render whenever dynamic DPR scaling changed (`onResize(renderImmediately = true)` now skips the extra render inside `updateDynamicResolution` so `loop()` renders once per frame at the updated pixel ratio).
  - Guarded `updateDynamicResolution` and `smoothedFrameMs` against `rawDt >= 0.25s`, pause modals, and the Quartermaster shop so tab focus returns or modal pauses cannot cause false DPR downscaling.
  - Cached the `?qaView=` URL query lookup once on `CameraRig` construction instead of allocating `URLSearchParams` each frame.
- **Adaptive Post-FX Tiering (`src/game/perfPipeline.ts`, `src/game/engine/RenderPipeline.ts`, `src/components/PerfOverlay.tsx`)**:
  - Added `stepAdaptivePostFxTier` with hysteresis cooldowns: when hardware `Ultra` or `Cinematic` presets sustain high frame times even at reduced DPR (`<= 0.80`), GTAO samples step smoothly from full (`16`/`12`) -> half (`8`/`6`) -> off while preserving shadows, bloom, ACES grading, and the player's saved `QualityMode`, then automatically recover when frame headroom returns.
  - Exposed live `POST-FX` tier telemetry (`FULL`, `AO 50%`, `AO OFF`) in the `[F3]` telemetry overlay.
- **Menu, Graphics Preset & HUD Transitions (`src/index.css`, `src/components/PauseModal.tsx`, `src/components/TitleOverlay.tsx`, `src/components/GameHUD.tsx`, `src/components/QuartermasterModal.tsx`, `src/components/EndScreenModal.tsx`)**:
  - Added hardware-accelerated fade/panel/banner CSS entry transitions (`prefers-reduced-motion` compliant, zero `backdrop-filter` over WebGL) and descriptive quality-tier summaries beneath `Balanced` / `Ultra` / `Cinematic`.
