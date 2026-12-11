# Changelog — IRONBOUND: Sector 09

All notable architectural, gameplay, visual, audio, performance, and accessibility milestones from Steps 1 through 11.

## [Step 11] — Final QA, Accessibility & Polish
- **Accessibility Suite (`src/game/accessibility.ts`, `PauseModal.tsx`, `GameHUD.tsx`)**:
  - Added **Color-Blind Modes** (`Off`, `Deuteranopia`, `Protanopia`, `Tritanopia`) adapting hitmarker palettes, enemy outline silhouettes, and damage vignette tints alongside **5 distinct geometric hitmarker shapes** (`cross`, `diamond_cross`, `kill_x_ring`, `shield`, `shattered_shield`).
  - Added **High-Contrast Enemy Outlines** toggle applying live color-blind-safe emissive silhouettes to alive hostiles (immediately cleared on death, excluded from TPS player rig).
  - Added **Directional Audio Cue Subtitles** (`[HOSTILE GUNFIRE · FRONT-L 14m]`, `[FRAG DETONATION]`, `[FLASHBANG DETONATION]`, `[RELOADING WEAPON]`, `[WAVE 01 INBOUND]`, `[COMMS RELAY OVERRIDE COMPLETE]`) with 3-line FIFO capping, deduplication, and desktop/mobile safe placement.
  - Added **Blood & Gore Intensity** slider (`0–100%`), scaling flesh impact particles to zero at `0%` and switching warning flashes to neutral amber/teal.
  - Added **Camera Shake & Recoil Motion** slider (`0–100%`) scaling trauma shake, visual recoil kick, and FOV kick.
- **Resource & QA Polish**:
  - Disposed grenade mesh geometries on detonation and mission reset (`OrdnanceSystem.ts`, `MissionController.ts`) to maintain zero WebGL geometry growth across restarts.
  - Expanded unit test suite (`src/game/gameLogic.test.ts`) and verified 10-restart leak stability, desktop (`1440×900`), and mobile (`390×844`) responsive HUD layouts.

## [Step 10] — Performance & Asset Pipeline
- Split static scene geometry merging (`mergeStaticGroupByMaterial`) and built `StaticWorldBVH` (`src/game/bvhRaycast.ts`) accelerating bullet/LOS raycasts across compound colliders with destructible runtime mask parity.
- Added critical boot payload tracking (`<= 15 MiB`) with deferred procedural PBR texture upgrading and dynamic DPR hysteresis scaling (`src/game/perfPipeline.ts`, `F3` `PerfOverlay`).

## [Step 9] — Arena Scale, Sector 09 Compound & Cover Topology
- Expanded compound to 144m × 144m (`COMPOUND_HALF_EXTENT = 72`) across Logistics Yard, East Warehouse, Central Watchtower & Gantry Catwalks, and North Extraction Helipad (`src/game/levelLayout.ts`, `levelGeometry.ts`).
- Added elevation-aware cover scoring (`findBestCoverPoint`), contextual vault/mantle physics, and Sector 09 top-down tactical radar (`GameHUD.tsx`).

## [Step 8] — Tactical Holdout Mode, AI Director & Quartermaster Armory
- Implemented 15-wave Endless/Holdout mode (`src/game/holdoutDirector.ts`) with AI Director intensity pacing (`build_up`, `peak`, `relax`), Daily Seed runs, and local leaderboard persistence.
- Added Quartermaster Armory modal (`QuartermasterModal.tsx`) with weapon tiers (Damage, Reload, Mag), 4 tactical perks (`Juggernaut`, `Sleight of Hand`, `Scavenger`, `Blast Shield`), ammo/armor restocks, and 8 enemy archetypes including Riot Shield frontal blocking, Flash Breachers, Hunter Drones, and Sector Commander bosses.

## [Steps 4–7] — Dusk Look & Feel, Procedural Audio, Viewmodel Rig & Game Feel
- Established unified Dusk atmosphere (`src/game/duskAtmosphere.ts`), procedural PBR concrete/steel/grime maps, ACES Filmic tone mapping, and selective dusk spotlights.
- Built procedural Web Audio synthesizer (`src/game/audio.ts`, `audioMath.ts`) with distance low-pass filtering, speed-of-sound delay, suppression muffle, and dynamic combat music stems.
- Added TPS/FPS weapon viewmodels (`viewmodelRig.ts`), 8-way soldier locomotion & directional flinch (`animationMath.ts`, `characterAnimator.ts`), spring ADS, trauma camera shake, and custom keybind rebinding + gamepad support (`inputConfig.ts`).

## [Steps 1–3] — Ballistics, Movement Physics & Modular Engine Core
- Built deterministic projectile/ballistic penetration, ricochet, armor zones, smoke concealment, capsule movement/crouch/slide/lean collision, and modular headless-ready subsystems under `src/game/engine/`.
