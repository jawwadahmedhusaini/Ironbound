# IRONBOUND Animation Asset Credits & Provenance

All runtime animation clips in `public/animations/` are retargeted from **Quaternius — Universal Animation Library** (`AnimationLibrary_Godot_Standard.gltf`) onto `public/models/Soldier.glb` (Mixamo 49-bone skeleton, `-Z` forward, `0.01` root scale, `0.132 m` sole-to-ankle height).

## Source Attribution & License

- **Library**: Universal Animation Library (Standard)
- **Author**: Quaternius (`https://quaternius.com` / `https://quaternius.itch.io/universal-animation-library`)
- **Mirror / Distribution**: `J-Ponzo/gltf-universal-animation-library` (`glTF/AnimationLibrary_Godot_Standard.gltf`)
- **License**: **CC0 1.0 Universal (Public Domain Dedication)**
- **Commercial & Modification Rights**: Permitted with no attribution required (credit maintained here for provenance).
- **Retargeting Pipeline**:
  - Rotated UAL source rig (`+Z` forward) by `Math.PI` around Y to match `Soldier.glb` (`-Z` forward).
  - Mapped 49 `DEF-*` / `mixamorig*` bones hierarchically via T-pose (`A_TPose`) world-space quaternion delta retargeting.
  - Scaled hip translation delta by rest hip-to-ankle height ratio (`1.1428x`) and calibrated vertical ground contact to `Soldier.glb` ankle height (`0.132 m`).
  - Stripped horizontal root-motion X/Z drift on locomotion loops and trimmed loop-back tails on one-shot `Jump_Start`, `Jump_Land`, and `Death01` clips.
  - Exported without `.scale` tracks (50 tracks per clip: `mixamorigHips.position` + 49 bone `.quaternion` tracks).

## Clip Inventory

| Asset File | Source Clip | Skeleton Target | Root Motion | Duration | Gameplay Usage |
|---|---|---|---|---|---|
| `public/animations/jog.glb` | `Jog_Fwd_Loop` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place loop) | `0.917s` | Standing tactical jog (`~4.95 m/s`) |
| `public/animations/sprint.glb` | `Sprint_Loop` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place loop) | `0.667s` | Tactical sprint (`Shift`, `5.3+ m/s`) |
| `public/animations/crouch_idle.glb` | `Crouch_Idle_Loop` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place loop) | `2.917s` | Crouched idle stance (`hipY ~0.54 m`) |
| `public/animations/crouch_walk.glb` | `Crouch_Fwd_Loop` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place loop) | `2.000s` | Crouched tactical walk (`hipY ~0.54-0.61 m`) |
| `public/animations/jump_start.glb` | `Jump_Start` (`0.00-0.42s`) | `Soldier.glb` (`mixamorig*`) | Vertical takeoff only | `0.420s` | Jump launch / initial ascent |
| `public/animations/jump_loop.glb` | `Jump_Loop` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place loop) | `2.500s` | Mid-air apex & fall loop |
| `public/animations/jump_land.glb` | `Jump_Land` (`0.04-1.05s`) | `Soldier.glb` (`mixamorig*`) | Vertical absorb & stand | `1.010s` | Landing impact & recovery |
| `public/animations/reload.glb` | `Pistol_Reload` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place) | `1.667s` | Upper-body reload stance motion |
| `public/animations/flinch_front.glb` | `Hit_Chest` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place) | `0.333s` | Enemy frontal hit reaction |
| `public/animations/flinch_back.glb` | `Hit_Head` | `Soldier.glb` (`mixamorig*`) | Stripped (in-place) | `0.417s` | Enemy rear/head hit reaction |
| `public/animations/death_front.glb` | `Death01` (`0.00-2.02s`) | `Soldier.glb` (`mixamorig*`) | Grounded collapse (`LoopOnce`) | `2.020s` | Enemy death collapse fallback |
