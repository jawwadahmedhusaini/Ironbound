# IRONBOUND — Deep Technical & Visual Audit

**Reviewed build:** `ironbound_-sector-09 (1).zip`  
**Reference gameplay:** `20261207-1620-57.4528640.mp4`  
**Review date:** 7 December 2026  
**Scope:** Source code, project structure, asset inventory, Karachi map implementation, collision/navigation design, rendering/material approach, QA setup, and the supplied gameplay recording.

---

## Executive assessment

IRONBOUND is a real, modular browser shooter with a substantial amount of custom gameplay and rendering code. The new Karachi map is integrated as a second selectable map and has its own map configuration, level builder, visual materials, street dressing, mission setup and map-specific atmosphere. The project is materially beyond a static mock-up.

However, the Karachi level is **not yet an ultra-realistic recreation of a real Karachi neighbourhood**. It currently behaves and looks like a compact, procedurally assembled urban combat arena inspired by Saddar. The largest blockers are not a missing bloom setting or an insufficient number of props. They are the accuracy and density of the underlying city data, the procedural building construction, the gap between visible architecture and actual collision/interior geometry, the lack of believable animated street life, the limited high-quality character/vehicle asset library, and the lack of a reproducible visual/performance QA pipeline.

### Overall status

| Area | Finding | Priority |
|---|---|---:|
| Existing project architecture | Modular and worth preserving | Keep |
| Karachi real-world geography | Anchored to a real coordinate origin, but current roads/buildings are hand-authored approximations | P0 |
| Urban architecture | Procedural box-and-bay construction; repetitive silhouettes and facades | P0 |
| Building interiors/collision | Most playable blocks are solid full-footprint colliders | P0 |
| Materials | Several good photo albedo textures; normal/roughness maps are synthesized from albedo | P1 |
| Lighting/environment | Map-specific late-afternoon look exists; Karachi still uses shared environment lighting texture | P1 |
| Civilians | 11 procedural, mostly stationary figures with limited idle movement | P1 |
| Vehicles | 16 procedural static vehicles; no traffic movement in the map builder | P1 |
| Characters | One bundled Soldier GLB with 2 meshes, 2 materials and 4 animation clips | P1 |
| Audio | No recorded audio files bundled; code contains a Web Audio synthesis system | P1 |
| Physics/gameplay | Custom kinematic and ballistic systems exist; not a full vehicle/crowd rigid-body simulation | P1/P2 |
| Performance approach | Material-based global static merging helps draw calls but may hurt spatial culling; needs measurement | P1 |
| QA | Unit test source and a detailed QA checklist exist; current package has no `npm test` script and build could not be validated here | P0 |

**My recommendation:** do not expand Karachi into a larger district yet. First create one production-quality **Empress Market / Talpur Road vertical slice**: geographically validated, architecturally varied, with two truly enterable interiors, believable collision/navigation, real character and vehicle assets, ambient street life, high-quality materials, and measured browser performance. Once that small area is convincing, expand it block by block.

---

## 1. What the supplied gameplay recording proves — and does not prove

The recording is approximately **21.08 seconds**, **1228 × 738**, **30 fps**, and contains an audio stream. It shows the Karachi level running in third-person perspective with a mission HUD, player movement, a rifle, enemy encounters/projectile or tracer feedback, health/armor changes, and a mission-failed results screen.

The mission HUD reads **“01. Clear Talpur Rd Bazaar”** and describes eliminating bazaar ambushers and an Empress Forecourt sniper before entering the market. The recorded run ends at approximately 19 seconds with 0 eliminations, 13% accuracy and 181 HP damage sustained.

### Visual observations from the recording

1. **The city is readable as a deliberately designed game environment**, and local cues are present: Urdu/English shop signage, commercial frontage, a local-looking vehicle set, and a recognizable historic-market-inspired landmark mass.
2. **The street facades repeat too uniformly.** Repeated floor/window/shop rhythms, similar facade depths and box-like building masses make the scene read as modular procedural construction rather than a dense real commercial district.
3. **Shopfronts and windows often read as dark rectangular voids or flat inserts.** They do not yet communicate believable depth, glass, interior lighting, merchandise, reflections, grime, shutters, shop furniture and visual clutter at close range.
4. **The road surface is visually broad and comparatively simple.** It needs local variation: asphalt repairs, patchwork, drainage, curb wear, manholes, utility cuts, tire marks, dust, shop spillover and more nuanced roughness.
5. **The scene has insufficient visible urban activity.** There are parked vehicles and a few human figures, but no convincing flow of pedestrians, vendors or traffic in the clip.
6. **The building skyline and distant masses lack variation and detail.** Close streets and distant views need different levels of geometric and material detail, rather than the same repeated box language.
7. **A bright white full-character silhouette appears briefly in the recording.** The source contains a white emissive hit-flash (`characterAnimator.ts` around lines 1402–1414); the high-contrast enemy outline toggle is off by default (`PauseModal.tsx` around lines 529–541). The white silhouette may therefore be an intentional hit flash, not necessarily a broken model. It should nevertheless be reviewed at gameplay scale: a full-body white flash can read like a model/material failure. Consider a shorter, lower-intensity or localized hit response, while retaining accessibility outlines as a separate feature.
8. **The HUD works but is visually dense.** The large objective panel, radar/compass, weapon/ammo panel, status bars and multiple action indicators compete with the narrow street view. This is not the main visual blocker, but it should be refined after the environment work.

### What the clip cannot establish

The recording is too short to validate the full mission loop, enemy tactical intelligence, the complete weapon roster, jump/vault behaviour, indoor movement, destruction, restart stability or long-session performance. It is only one short gameplay sample. The failed run does not prove the mission is unfair, but it is a reason to test the first encounter's spawn placement, enemy visibility, reaction time, player onboarding and time-to-kill with repeatable playtests.

---

## 2. Project structure and what is already worth keeping

The Karachi map is not a separate mock-up. It is wired into the existing game:

- `src/game/types.ts` declares `karachi_old_city` as a map ID.
- `src/game/levelLayout.ts` contains a dedicated Karachi map configuration and bounds.
- `src/components/TitleOverlay.tsx` presents map selection.
- `src/game/engine/TacticalShooterEngine.ts` selects and builds the Karachi map and creates a navigation grid.
- `src/game/karachiLevel.ts` assembles the map, street dressing, vehicles/civilians, colliders, destructibles, static BVH and mission support.
- `src/game/karachiArchitecture.ts` creates Empress Market and the commercial/residential building language.
- `src/game/karachiOsmData.ts` contains the geographic origin, landmark anchors, roads, building descriptors and attribution register.
- `src/game/karachiMaterials.ts` creates the Karachi material library.
- `src/game/karachiStreetDressing.ts` builds roads, pavements, electrical infrastructure, props and destructibles.
- `src/game/karachiVehicles.ts` builds the local vehicle set and civilians.
- `src/game/navGrid.ts`, `src/game/physics.ts`, `src/game/ai.ts` and the engine modules provide custom movement, navigation, AI and combat systems.

### Preserve these systems

The project already contains useful custom work:

- Map registry and map-specific level creation.
- Custom capsule-vs-collider movement resolution.
- Ground/elevation queries.
- Vault/mantle target detection.
- Slide movement calculations.
- Ray-based hit detection and ballistic projectile stepping with gravity.
- Material penetration and ricochet systems.
- Enemy anatomical hit capsules.
- A custom grid and A* navigation implementation.
- Static world BVH acceleration.
- Destructible props and debris stepping.
- Quality profiles, dynamic resolution and Three.js post-processing.
- A map-specific lighting/look configuration.

This is a strong base for a browser shooter. I would not rewrite it or introduce a new physics engine just to make the architecture sound more impressive. Add a specialist rigid-body library only if the desired feature set genuinely requires dynamic vehicle simulation, robust jointed objects or more complex physical interactions.

---

## 3. Critical blocker: the Karachi geography is not yet a verified real-world map import

### What the code actually contains

`src/game/karachiOsmData.ts` does include a real-world coordinate origin around Empress Market (`24.8621, 67.0295`) and a latitude/longitude-to-local-metre projection helper (`latLonToLocalXZ`, around lines 17–53). It also includes six named landmark anchors.

However, the current road network is an array of **eight hand-authored local-coordinate polylines** in `SADDAR_ROAD_WAYS` (around lines 133–245). Their points are directly written as local X/Z metre values. The building dataset contains **21 descriptors** with `cx`, `cz`, `width`, `depth`, `yawRad` and `levels` (around lines 258–300 onwards):

- 1 landmark record.
- 11 playable-block records.
- 9 horizon-massing records.

The 21 building records do not carry OSM way/relation IDs or original footprint polygons. The code has an attribution statement and one provenance-register entry, but the source tree does not contain a raw OSM PBF/GeoJSON snapshot or an import/conversion tool that can reproduce these exact road and building features from OSM.

### What that means

The current map is **OSM-referenced / coordinate-anchored**, but the code does not substantiate a complete, verified 1:1 import of Saddar's roads and building footprints. A single correct origin point is not enough to establish accurate street geometry, road widths, block proportions or building locations.

This is likely the most important issue to solve before adding more visual detail. If the underlying street layout is approximate, beautiful buildings will still form a fictionalized layout that only resembles Saddar.

### Required correction

1. Capture a dated, reproducible OpenStreetMap extract for a precisely defined Saddar boundary.
2. Retain the source URL/date, query or extract parameters, attribution and ODbL notes.
3. Preserve original OSM element type and ID for each imported way/relation/node.
4. Convert actual road centerlines and building polygons to the local world coordinate system.
5. Use real polygon footprints instead of replacing every building with an axis-aligned or rotated rectangle.
6. Add a validation view that overlays imported roads/buildings against a reference map or orthographic 2D export.
7. Keep gameplay edits in a separate override layer so the authentic source geometry is never silently altered.

**Do not call the map geographically accurate until the road and footprint alignment has been compared against the source dataset.**

---

## 4. Critical blocker: buildings look like buildings, but do not behave like urban buildings

In `src/game/karachiArchitecture.ts`, the playable block builder creates a solid core using `BoxGeometry` (`addBoxMesh`, around line 702). It also adds a full-footprint OBB collider (`pushObbCollider`, around line 698) that blocks movement and bullets.

Facade details such as shop shutters, open-shop visual inserts, windows, balconies and awnings are added as additional meshes around this solid core.

### Why this is a serious problem

A shopfront may visually suggest an open store, but the core behind the facade and the full building collider can still block the player and bullets. The building's visible openings and its actual physical/navigation representation do not necessarily match.

That prevents the map from delivering the most important features of a tactical urban environment:

- Entering shops and buildings.
- Moving through doorways and corridors.
- Shooting through genuinely open windows or doors.
- Using interiors as cover and flanking routes.
- AI entering and clearing rooms.
- Vertical movement between floors and rooftops.

### Required building architecture

Separate every building into three systems:

**Visual mesh:** high-detail architecture and materials.  
**Collision mesh:** accurate wall, floor, stair, door and window collision.  
**Navigation mesh/graph:** the spaces that the player and AI can actually traverse.

Do not use one full solid box collider for a building that visually contains accessible openings.

For the first vertical slice, select only two buildings to enter. Build them properly, with one ground-floor shop and one multi-room interior. Keep the rest as visually detailed but explicitly non-enterable until their interiors are ready.

---

## 5. Architecture and environment quality

### Current approach

`buildSaddarBlockArchitecture` uses procedural geometry. The horizon-massing path creates a large box and simple top/floor bands. Playable blocks use repeated facade bays, box geometry, shutters, window inserts, awnings, balconies and other procedural pieces.

This is useful for a fast greybox and for background structures, but the same construction vocabulary across many buildings creates the repetition seen in the recording.

### Specific visual weaknesses

- Building widths, depths and storey rhythms need more variation based on real footprints and reference photographs.
- Facades need greater depth: recessed windows, projecting sills, lintels, layered cornices, pipes, balconies, rails and varied rooflines.
- Shops need actual interior silhouettes: shelves, counters, lighting, products, fans, signage, shutters and glass.
- Historic architecture should not be reduced to the same kit as ordinary commercial blocks.
- Rooftops need locally recognizable, varied water tanks, satellite dishes, service rooms, parapets, AC condensers and clotheslines.
- Streets need irregularities and accumulated use, not a clean continuous flat plane.
- Distant buildings should have authored silhouette variation and controlled LOD rather than mostly simple rectangular masses.

### Better art-production method

Create a modular kit with deliberately varied pieces, not one repeated procedural facade recipe:

- 8–12 distinct ground-floor shop modules.
- 8–12 upper-floor facade modules.
- Several corner-building modules.
- Balcony and chajja variations.
- Window/door assemblies with real depth.
- Rooftop room, parapet, water tank and utility clusters.
- Historic masonry/arch elements reserved for landmark buildings.

Procedural generation should combine curated modules with measured variation. It should not invent every building from one width/depth/levels rectangle.

---

## 6. Character quality and animation

The public model inventory contains 16 GLB/GLTF files overall, but most are props or weapons. The bundled `public/models/Soldier.glb` has:

- 2 meshes.
- 2 materials.
- 4 animation clips: `Idle`, `Run`, `TPose`, `Walk`.

There are no separate high-quality character GLBs for all enemy archetypes. Different enemy roles can be represented through the existing procedural rigs, gear and material variation, but that does not provide genuinely different body silhouettes or professional character fidelity.

### Upgrade priorities

1. Acquire or author one high-quality player/operator character with a complete rig.
2. Add at least three distinct enemy models: standard rifleman, heavy and commander.
3. Add locally appropriate civilian models for the Karachi map, with varied dress, age silhouettes and accessories.
4. Expand the animation library: idle variants, walk/run, strafe, crouch, turn-in-place, aim, reload, recoil, hit reactions, death, interaction and context-specific civilian work loops.
5. Implement consistent foot planting, weapon IK and animation blending.
6. Ensure the same character is not visibly repeated in adjacent street areas.

Do not spend time making eight enemy types if they still all look like the same base character.

---

## 7. Karachi street life and vehicles

### Civilians

`buildSafeZoneCivilians` in `src/game/karachiVehicles.ts` creates **11** figures from simple cylinders and spheres. The update method primarily rotates each head, one arm and the body slightly. There is no walking route, shopkeeper routine, vendor task, conversation, crossing behaviour or meaningful avoidance system in this builder.

This is an obvious reason why the city looks staged rather than inhabited.

**Next step:** create a small number of high-quality civilian rigs and give them authored behaviour loops: stand and talk, walk along a sidewalk, cross at a designated point, sit/stand at a tea stall, serve a shop counter, inspect goods or move a cart. A dozen believable characters with varied loops are better than 100 static mannequins.

### Vehicles

The builder places **16 vehicles** in fixed positions: four rickshaws, two Suzuki-style pickups, two minibuses, four sedans/hatchbacks and four motorcycles. These are procedurally assembled and static in this map builder.

They provide local identity but not a convincing traffic system. Vehicle models need better proportions, separate glass/trim/tyre materials, believable wheel details, interiors where visible, and local variants.

**Next step:** first create high-quality parked hero vehicles. Then introduce a controlled traffic loop on the verified road graph, with low-speed movement, wheel rotation, turn paths, braking, avoidance and simple collision response. Do not start with full city traffic simulation.

---

## 8. Materials, textures and surface realism

The project includes 12 JPEG texture maps, including Karachi-specific stone masonry, weathered plaster and tuff paving albedo textures. This is a useful start.

However, `karachiMaterials.ts` synthesizes normal and roughness maps from the albedo image using a 512 × 512 Sobel-derived process. This can create a quick approximation, but a photograph's brightness variation is not necessarily surface height or physically meaningful roughness. It can produce false bumps and inaccurate material response.

### Required material pipeline

For hero materials, use actual matching PBR sets:

- Base color/albedo.
- Normal.
- Roughness.
- Ambient occlusion.
- Height/displacement where needed.
- Metalness where physically appropriate.

Use independent authored/scanned maps for concrete, plaster, sandstone, tuff pavers, asphalt, painted metal, steel shutters, glass, wood and fabric.

Use high resolution only where the player can get close. Keep tiling scale realistic and avoid obvious texture repetition. Add geometry and decals for large cracks, missing plaster, deep ledges and chipped corners; normal maps should not be asked to fake major shape.

The current source contains no KTX2 textures and no Meshopt-compressed GLTF assets. The loader/decoder infrastructure is not a substitute for actually shipping optimized assets. Add these only as a tested end-to-end asset pipeline, not as a checkbox.

---

## 9. Lighting, reflections and atmosphere

The project has a Karachi-specific `KARACHI_LOOK_BIBLE` with late-afternoon warm sun, sky/ground fill, rim and fog settings. `RenderPipeline.applyMapAtmosphere` creates a Karachi procedural sky.

However, Karachi's `scene.environment` is assigned the shared environment texture (`envTex` or fallback), which is also used by the other environment. It is not a specifically authored urban Karachi environment map. This affects reflections and image-based lighting on glass, metal, vehicle paint and wet/rough surfaces.

### Recommended work

- Create or source a properly licensed urban HDRI/environment map suited to the intended Karachi time of day.
- Use controlled local lights for shop interiors and street fixtures.
- Build convincing glass and storefront materials with actual interior depth.
- Ensure direct sunlight, ambient fill and shadow direction agree.
- Add subtle atmospheric depth without washing out the street.
- Avoid exaggerated bloom or orange grading.
- Add a second lighting state later (blue hour/night) after late afternoon is polished.

The current late-afternoon light profile is a good art-direction starting point. Fix the environment/reflection source and surface response before adding more post-processing.

---

## 10. Performance architecture: a risk to measure, not a confirmed bottleneck

`karachiLevel.ts` calls `mergeStaticGroupByMaterial(staticWorldGroup, true)` for the static world. `perfPipeline.ts` groups meshes by material and merges each material bucket into a combined geometry. This can reduce draw calls dramatically.

The trade-off is that a merged batch can cover a large area. If the map is merged globally rather than by spatial cells, frustum culling becomes less effective because a large batch can remain visible even when only one part of the city is in view.

This is a **performance risk to measure**, not proof that the current frame rate is bad. The supplied video does not include a trustworthy frame-time overlay or device specification.

### Recommended architecture

- Split static world geometry into spatial chunks (for example 20–40 metre cells, tuned by measurement).
- Merge within each cell and material, not necessarily across the full map.
- Add distance LOD for buildings, props and vehicles.
- Keep hero landmarks at a higher LOD longer than ordinary blocks.
- Cull interior objects when the building is not visible/entered.
- Use instancing for repeated poles, signs, AC units, cables, barriers and street props where it makes sense.
- Stream or load block assets by proximity if the district grows.
- Track draw calls, triangles, texture memory, GPU time where available and CPU frame time.

Do not blindly increase shadow resolution or add more post-processing before this baseline is measured.

---

## 11. Physics, collision and gameplay

### What exists today

This project has a custom shooter physics layer, not “no physics.” Evidence in `physics.ts` includes:

- Capsule-vs-AABB/OBB collision resolution.
- Ground and walkable-surface resolution.
- Ray-vs-capsule hit tests.
- Ballistic projectile stepping with gravity.
- Vault/mantle target detection.
- Tactical slide speed calculations.
- Anatomical enemy hit capsules.
- Rigid debris chunk stepping with gravity, wall bounce and floor/platform settling.

The game also has a custom grid-based A* navigation system (`navGrid.ts`) and creates it from the map colliders in `TacticalShooterEngine.ts`.

### What is missing for a realistic urban sandbox

- Enterable interiors and accurate openings.
- A vertically connected navigation model for stairs and rooftops.
- AI room-clearing and multi-room movement.
- Real vehicle traffic simulation.
- Vehicle suspension/wheel motion and dynamic collision.
- Crowd avoidance and sidewalk routing.
- Stronger character-body interaction and grounded animation.
- Consistent projectile/visibility behaviour around windows, shutters and real geometry.

### Do not over-engineer physics prematurely

For a tactical shooter, custom kinematic player movement and ray-based weapons are often appropriate. A full rigid-body engine is not required just to make walking and shooting feel better.

First fix geometry/collision correspondence. Then improve:

- Movement acceleration/deceleration and air control.
- Footstep timing against animation and surface type.
- Jump/vault hand/body alignment.
- Camera inertia and recoil consistency.
- Weapon recoil/recovery and hit feedback.
- Enemy reaction and cover transition.
- Surface-specific bullet impacts.

Only introduce a rigid-body library if a defined feature requires it (moving vehicles, articulated physical objects, robust joint constraints, etc.).

---

## 12. Audio and local authenticity

The current ZIP contains **zero bundled WAV, MP3, OGG, FLAC or M4A files**. `src/game/audio.ts` contains a Web Audio system using `AudioContext`, oscillators and generated buffer sources. This is useful for synthesized effects, but it is not a substitute for a professionally recorded, varied audio library.

For Karachi, audio is a major part of place identity:

- Distant traffic bed.
- Rickshaw and motorcycle engines.
- Local horns.
- Minibus pass-bys.
- Shop fans and generators.
- Market murmur.
- Vendor calls where appropriate and carefully mixed.
- Footsteps on asphalt, concrete, tile and indoor surfaces.
- Interior/exterior gunshot reflections.
- Weapon reload, handling and material-specific impacts.

Use original recordings or properly licensed sound libraries. Store provenance and licence for each recorded asset. Keep the procedural audio layer as fallback and for dynamic layers, not as the only sound source.

---

## 13. QA and reproducibility gaps

The project contains `src/game/gameLogic.test.ts` and `docs/QA_CHECKLIST_AND_KNOWN_ISSUES.md`. The test source checks many gameplay/math systems and several Karachi-map descriptors.

But the current `package.json` has no `test` script. It has `dev`, `build`, `preview`, `clean` and `lint`. The QA document suggests invoking tests with `npx --yes tsx --test src/game/gameLogic.test.ts`.

The Karachi tests check that there are enough road records, building records, readable local signs, an attribution string, map registry values and a navigation path. They do **not** verify:

- That each road geometry matches real OSM ways.
- That building polygons match real OSM footprints.
- That the Empress Market geometry matches surveyed/photo reference proportions.
- That visually open doors/windows correspond to real collision openings.
- That visible shop interiors are navigable.
- That civilian/traffic behaviour works in a browser.
- That the map meets a specific FPS/frame-time target.
- That a screenshot actually demonstrates the claimed visual quality.

There is also stale QA documentation referring to `/public/assets/models/Soldier.glb`, while the current asset is at `/public/models/Soldier.glb`.

### Validation performed for this audit

- Inspected the supplied ZIP and source tree.
- Inspected the 21-second gameplay video and extracted representative frames.
- Counted model files, textures and audio files.
- Inspected the Soldier GLB metadata.
- Ran `npm test -- --run`: failed immediately because the package has no `test` script.
- Ran global `tsc --noEmit`: failed because project dependencies are not installed and `vite/client` types are unavailable.

`node_modules` is absent. I therefore could not reproduce the production build, browser run, unit test suite or measured FPS in this audit environment. I am not claiming those checks passed or failed in the user's own machine; they remain **unverified here**.

---

## 14. Priority matrix — what to fix first

| Priority | Task | Reason | Acceptance evidence |
|---|---|---|---|
| P0 | Verify and import real Saddar road/building geometry | Geographic fidelity must precede art dressing | Source snapshot, IDs, 2D overlay, measured alignment |
| P0 | Separate visual geometry, collision and navigation | Current building cores/colliders block apparent openings | Walk into two shops, move through doors, AI can route through them |
| P0 | Build one hero Empress/Talpur block | A finished representative slice sets the art target | Before/after captures from identical cameras |
| P0 | Reproduce build/test/browser checks | No current reproducible validation in this audit | Clean install, lint/typecheck, tests, production build, smoke test |
| P1 | Replace hero character and main vehicle assets | Current procedural/static assets limit realism | Real licensed GLB models with tested rigs/materials |
| P1 | Add a real urban PBR/environment pipeline | Current synthesized normal/roughness and shared HDR limit material response | Actual matching PBR maps, Karachi environment, no texture pop |
| P1 | Add small-scale civilians and moving traffic | Empty/static streets do not read as a living city | Walking/vendor loops and one controlled traffic route |
| P1 | Spatial batching and LOD | Global material batching may weaken culling at larger scale | Measured frame times and visibility/chunk stats |
| P1 | Recorded local/weapon ambience | Audio identity is underdeveloped | Licensed audio inventory and in-game A/B recordings |
| P2 | HUD/camera/mission polish | Improve player readability after world quality stabilizes | Playtest feedback and capture comparisons |
| P2 | Expand into more Saddar blocks | Scale should follow the quality bar | New block uses proven geo/asset/collision pipeline |

---

## 15. The recommended next milestone: Empress Market Street Vertical Slice 0.1

**Do not expand the map size yet.** Keep the current combat boundary as a prototype area and concentrate on one connected block surrounding Empress Market / Talpur Road.

### Deliverable scope

1. A verified, geographically aligned street segment from source OSM data.
2. One distinctive Empress Market approach/forecourt view.
3. Four visibly different commercial/residential buildings based on actual local references.
4. Two enterable ground-floor interiors: one shop and one small service/market interior.
5. Correct door/window openings in visual, collision and navigation geometry.
6. One proper local vehicle hero asset and one low-speed traffic route.
7. Three to six rigged civilian characters with two or more believable behaviour loops each.
8. Proper Karachi PBR/environment lighting in the late-afternoon art direction.
9. Existing player, weapon, combat, mission and AI systems still functioning.
10. Repeatable desktop browser validation and frame-time measurements.

### Definition of done

- The street layout has a documented geographic source and visible alignment check.
- The Empress Market silhouette and proportions are reviewed against multiple photographic references.
- The player can enter the two intended interiors and cannot pass through solid walls.
- AI can navigate the street and the intended indoor routes without getting stuck.
- At least one pedestrian loop and one traffic loop operate without obvious clipping or teleporting.
- Facades are not repeated in an obvious grid pattern.
- PBR textures have genuine corresponding map data or are clearly marked as approximation/fallback.
- The title/map load does not show missing textures, black assets or material pop-in.
- A clean browser build and test report is supplied.
- Screenshots are captured from the actual running build at fixed camera positions and identical settings.
- Desktop and mobile performance are measured; no unverified FPS claims.

---

## 16. Ready-to-paste Google AI Studio implementation prompt

Use this after opening the current ZIP in AI Studio. This prompt deliberately limits the first task to one high-quality vertical slice. It is designed to prevent the model from adding hundreds of generic props or claiming that a large city is finished without proving it.

```text
IRONBOUND — KARACHI MAP QUALITY GATE / EMPress MARKET STREET VERTICAL SLICE 0.1

You are continuing the actual IRONBOUND browser game in this repository. The current Karachi map is already integrated. Do not start a new project, change engines, remove Sector 09, or replace existing gameplay systems.

The goal is not to enlarge the city yet. The goal is to turn one connected Empress Market / Talpur Road section into a genuinely convincing, geographically grounded, high-quality browser-game environment.

FIRST: READ THE CURRENT SOURCE. Inspect karachiOsmData.ts, karachiArchitecture.ts, karachiLevel.ts, karachiStreetDressing.ts, karachiVehicles.ts, karachiMaterials.ts, navGrid.ts, physics.ts, RenderPipeline.ts, TacticalShooterEngine.ts, gameLogic.test.ts and the current map selection/mission flow. Do not rely on the README alone.

IMPORTANT AUDIT FINDINGS TO ADDRESS:
- The current map uses a real coordinate origin and projection helper, but its eight road polylines are hand-authored local metre coordinates and its 21 building descriptors are centre/width/depth/yaw rectangles. Do not describe this as a verified full OSM import.
- The current non-landmark building builder creates a solid building core and a full-footprint movement/bullet collider. Visually open shopfronts/windows therefore do not guarantee a real opening or enterable space.
- The horizon buildings are mostly box massing. Playable building fronts use repeated procedural shop/floor bays.
- There are 11 procedural civilians that mostly idle in place; there are 16 procedural parked vehicles, not an active traffic system.
- Karachi has a handful of 1024px albedo textures; its normal/roughness maps are synthesized at 512px from image luminance. Do not call these scanned/authored PBR maps.
- The Karachi scene uses a shared environment texture for reflections, not a dedicated Karachi urban HDR environment.
- The static city is merged by material across a large group. Measure whether this harms spatial frustum culling before increasing geometry count.
- The project has custom movement, ballistics and A* navigation. Preserve these; the first task is to make them agree with real geometry.

MILESTONE A — GEOGRAPHIC DATA TRUTH:
1. Obtain a reproducible, dated OSM extract for the precisely bounded Saddar/Empress Market test area using a legitimate OSM source or user-supplied extract.
2. Keep original node/way/relation IDs, tags, source date/query, attribution and applicable ODbL information.
3. Convert actual road centerlines and actual building polygons into the game's local coordinates.
4. Keep authored gameplay alterations in a separate override layer.
5. Create a 2D validation overlay/export comparing imported roads/buildings to the real geographic source.
6. If reliable OSM geometry cannot be retrieved in the AI Studio environment, do not invent it or claim it is imported. Create the importer/schema and clearly mark the current geometry as provisional until a source extract is supplied.

MILESTONE B — ONE HERO URBAN BLOCK:
1. Select one connected street segment around Empress Market/Talpur Road.
2. Build four visibly different buildings based on real photographic references, not one repeated box recipe.
3. Make one strong Empress Market approach/forecourt composition with proportion, roofline, arches and tower details reviewed against references.
4. Add true facade depth: recessed windows, frames, sills, lintels, chajjas, balconies, railings, shutters, signs, rooftop rooms, AC units, tanks and wiring.
5. Build two genuine ground-floor interiors only: one shop and one service/market space. Do not fake openings with dark textures.
6. Separate visual meshes, collision meshes and navigation data. Walls must block, doors must open, walkable interiors must be navigable, and actual windows/openings must match bullet/visibility collision rules.
7. Keep other buildings as detailed non-enterable shells until interiors are properly built.

MILESTONE C — AUTHENTIC STREET DETAILS:
Add a curated, varied set of Karachi-specific detail: asphalt repair patches, curb wear, pavers, drains, manholes, overhead wires, utility poles, meters, generators, shutters, Urdu/English signage, water tanks, satellite dishes, fans, AC condensers, shop counters, shelves, awnings, parked motorcycles and local vehicles. Do not scatter random props. Avoid duplicated repeated signs and obvious cloned storefronts.

MILESTONE D — MATERIALS AND LIGHTING:
1. Preserve the existing Karachi late-afternoon direction, but improve material response and reflections.
2. Use true matching PBR maps for hero surfaces where possible: base color, normal, roughness, AO, and height only where justified.
3. Do not infer physical height directly from albedo brightness except as a clearly marked fallback.
4. Use a dedicated, properly licensed urban environment map or a measured local lighting setup for Karachi reflections.
5. Ensure sunlight, ambient fill, interior shop lights and shadows are consistent.
6. Avoid excessive orange grade, bloom and fake glossy surfaces.
7. Ensure textures are fully loaded before declaring the scene ready; provide visible fallback/error reporting.

MILESTONE E — SMALL-SCALE STREET LIFE:
1. Replace the primitive civilian figures in the hero block with a small number of rigged, licensed or original local characters.
2. Add believable loops: walking along sidewalk routes, shopkeeper idle/service, vendor task, brief conversation and crossing at controlled points.
3. Build one controlled traffic path on the verified road graph, using one hero local vehicle and one secondary vehicle first. Add wheel rotation, turns, braking and simple collision/avoidance.
4. Do not attempt a full-city crowd/traffic simulation yet.

MILESTONE F — PERFORMANCE:
1. Measure current frame time, draw calls, triangles and texture memory before optimization.
2. Test the current global material merge. If it reduces culling, split static geometry into spatial chunks and merge within chunk + material.
3. Add LOD to background buildings and distant props.
4. Use instancing for repeated poles, cables, signs, AC units and small props where appropriate.
5. Preserve Balanced, Ultra and Cinematic presets. Never make Cinematic the mobile default.

MILESTONE G — REGRESSION TESTING:
- Map selection still works for both maps.
- Sector 09 still works unchanged.
- Karachi player movement, firing, hit detection, doors, vaulting, mission objectives and extraction still work.
- Player can enter the two intended interiors.
- Bullets and line of sight agree with actual openings.
- AI can route through the allowed streets and interiors.
- No missing model/texture or console errors.
- Repeated map loads/restarts do not increase geometry/texture counts unexpectedly.
- Capture before/after screenshots from the same camera positions and same resolution/quality preset.
- Report measured frame times on the tested device; do not invent FPS results.

REQUIRED DELIVERY:
1. List all modified source files and why.
2. List every new model/texture/sound with source, licence and dimensions/format.
3. Provide a 2D geographic overlay and source provenance.
4. Provide actual running-game screenshots from fixed camera positions: street approach, shopfront close-up, interior, Empress Market view, rooftop view and combat view.
5. Provide test/build output and actual performance measurements.
6. List anything not completed or not verified.

Do not write a long completion summary instead of implementation. Do not claim “AAA”, “photorealistic”, “1:1 OSM” or “fully playable interiors” unless the acceptance tests above prove it. Implement the first small slice to a high standard, preserve the rest of the project, and stop only when the work is genuinely integrated and validated.
```

---

## 17. Final recommendation

The next leap for IRONBOUND is **not more shaders, another graphics preset, a larger map or another 1,000 generic props**.

It is a change in production method:

1. Real geographic source and verified building footprints.
2. Curated, unique hero architecture and a small modular asset kit.
3. Separate visual/collision/navigation geometry.
4. Two genuinely playable interiors.
5. Real character/vehicle assets and a small amount of convincing city life.
6. Authored PBR data and a Karachi-specific lighting/reflection environment.
7. Spatially aware rendering and measured performance.
8. Repeatable browser QA with real captures.

A 200-metre section of Saddar that is geographically correct, visually rich, enterable, alive and stable will impress more than a 2-kilometre district built from repetitive procedural blocks.

**My verdict:** preserve the current codebase. Treat the current Karachi map as a playable greybox/visual prototype, not a finished realistic district. Make the Empress Market / Talpur Road vertical slice the quality benchmark, prove it with real browser footage and tests, and only then expand to additional blocks of Saddar.
