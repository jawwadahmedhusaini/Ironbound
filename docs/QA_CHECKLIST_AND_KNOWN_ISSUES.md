# QA Checklist & Known Issues — IRONBOUND: Sector 09

## 1. Automated Verification Coverage
- **Unit Logic Suite (`npx --yes tsx --test src/game/gameLogic.test.ts`)**:
  - Ballistics: distance damage falloff, armor penetration & break thresholds, material penetration, ricochets, blast attenuation, smoke LOS occlusion.
  - Movement & Navigation: capsule XZ collision, elevation/ground resolution, slide speed curves, vault target detection, elevation-filtered cover lookup.
  - Audio & Game Feel: distance low-pass rolloff, speed-of-sound delay, suppression muffling, dynamic music intensity mix, trauma camera shake, spring ADS, directional flinch.
  - Holdout & Director: deterministic daily seeds, waves 1–15 rosters (boss waves 5/10/15), `build_up -> peak -> relax` pacing, Quartermaster tier pricing/perks, all 8 enemy archetypes.
  - Performance Pipeline: `< 15 MiB` critical boot ceiling, dynamic DPR hysteresis & cooldown, `StaticWorldBVH` raycast parity across 900 colliders, static group material merging.
  - Accessibility: settings clamping/storage roundtrip, 4 color-blind palettes + 5 hitmarker shapes, outline hexes, non-blood flash tints, 8-way directional audio subtitles, 0–100% gore scaling.

---

## 2. Manual & Headless Chromium QA Checklist

### Desktop (`1440×900`)
- [x] Title screen (`data-assets="ready"`) renders cleanly with Extraction & Holdout modes, Daily Seed toggle, Difficulty/Perspective selectors, and `CONTROLS & SYSTEM`.
- [x] `PauseModal` (`Accessibility` tab) updates `Color-Blind Mode`, `High-Contrast Enemy Outlines`, `Audio Cue Subtitles`, `Blood & Gore Intensity`, and `Camera Shake & Recoil Motion` and persists across browser reloads (`localStorage['ironbound_settings_v2']`).
- [x] Keyboard controls (`WASD`, `Space`, `Shift`, `KeyF`, `KeyR`, `KeyB`, `KeyG`, `KeyX`, `KeyQ/KeyE`, `KeyC`, `KeyV`, `KeyP`/`Escape`) and remapped keycaps update `InputController` and `GameHUD` prompts dynamically.
- [x] Directional Audio Cue Subtitles (`[RELOADING WEAPON]`, `[HOSTILE GUNFIRE · ...]`, etc.) stack cleanly at bottom-center without overlapping vitals, ammo cluster, or interaction prompts.
- [x] `F3` Performance Overlay (`[data-testid="perf-overlay"]`) maintains stable `GEO / TEX` resource counts across **10 consecutive mission restarts** with zero WebGL geometry/texture leaks and zero runtime console/page errors.

### Mobile / Touch (`390×844`)
- [x] Touch layout activates automatically on touch viewports or via `On-Screen Touch Controls` toggle (`PauseModal`).
- [x] Virtual left thumbstick, right touch-look surface, ADS/Fire/Reload/Jump/Crouch/Melee/Lean/Grenade controls respond without browser scrolling or unintended zoom.
- [x] Compact vitals, top-right radar, bottom weapon strip, and mobile directional subtitles (`top-[164px]`) remain legible with no overlapping controls or clipped modals.

### Accessibility & Edge Cases
- [x] Color-blind palettes pair hue shifts with distinct SVG shapes (`cross`, `diamond_cross`, `kill_x_ring`, `shield`, `shattered_shield`) so hit type never relies on color alone.
- [x] `Blood & Gore Intensity = 0%` disables red blood impact particles and switches damage vignette flashes to amber/teal.
- [x] `Camera Shake & Recoil Motion = 0%` suppresses FOV kick, visual recoil pitch/yaw, and explosion trauma shake.
- [x] `Enemy Outlines` applies live emissive rim only to active hostiles and clears immediately on elimination without affecting the player TPS rig.
- [x] Quartermaster shop, M84 flashbang optical whiteout, M18 smoke concealment, and Pause/Restart during mid-reload or mid-wave transition cleanly reset timers, projectiles, and grenades.

---

## 3. Known Issues & Operational Notes
1. **Pointer Lock & Embedded Sandboxed Iframes**: Some strict sandboxed browser contexts block `requestPointerLock()` or `requestFullscreen()` unless initiated by direct top-level gesture. **Mitigation**: Full drag-aim fallback on canvas mousedown, dedicated `KeyF` fire keybind, and automatic ignore of fullscreen promise rejections (`PauseModal.tsx`).
2. **Software WebGL Rendering Speed (Headless CI / CPU-only Environments)**: When running under SwiftShader (`isSoftwareGl = true`), high-detail Ultra shadows and full native DPR can reduce FPS. **Mitigation**: Dynamic DPR scaler (`stepDynamicDprScale`) automatically steps pixel ratio down under sustained >18ms frames, and `Balanced` quality preset provides clean readability with reduced shadow cost.
3. **Optional `Soldier.glb` Asset Fallback**: If `/public/assets/models/Soldier.glb` is absent or fails to load offline, enemy/TPS humanoids fall back automatically to articulated procedural rigs with matching bone animations and color-blind outline support.
4. **Audio Autoplay Restriction**: Browsers suspend Web Audio `AudioContext` until the first pointer/key interaction. `AudioController` resumes the context transparently on deploy or first user input; subtitles remain active regardless of mute state.
