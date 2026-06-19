# Spiaggia di Valle — Patti

A browser-based **3D environmental exploration MVP** set on the Sicilian beach of
*Spiaggia di Valle* (Patti, ME). No quests, no objectives — you simply walk the
shore at golden hour, listen to the landscape, and drift in the sea.

Built with **Three.js + TypeScript + Vite**. Inspired by
[Messenger by Abeto](https://messenger.abeto.co).

---

## What it does

- **Third-person exploration** with an articulated, procedurally **animated**
  low-poly character (walk gait, swimming stroke, arms splayed while floating).
- **Adaptive camera** (the Messenger signature): trails smoothly while you move;
  when you slow or stop it eases in and slowly orbits; when you float it drops
  low to the water and looks toward the sun.
- **Procedural Sicilian beach**: warm evening light, soft (VSM) shadows, baked
  ambient occlusion in the dune valleys, rippled/mottled sand, scattered pebbles
  at the waterline, dry cross-blade grass, agaves, prickly pears (fichi d'India),
  rocks, and white houses with terracotta roofs on the far ridge.
- **Depth-shaded sea**: turquoise shallows that reveal the rippled sand through
  the water, deepening offshore, with foam at the real waterline and a sun-glare
  road — driven by a baked terrain heightmap.
- **Water interaction**: walk into the shallows → **wade** → **swim** in deep
  water → stop and the character settles into a **float on the back**, bobbing on
  the waves under the sun.
- **Layered ambient soundscape**, synthesized live (no audio files): sea, wind,
  cicadas, crickets, birds, rustles. Every layer reacts to your position, speed
  and proximity to the things around you; the whole land mix is muffled when your
  head goes underwater.
- **Polished mood**: ACES tone mapping, bloom (sun glare), warm colour grade and
  vignette.

## How it maps to *Messenger by Abeto*

Messenger's recipe (per its makers): Three.js core, custom shaders/controls, a
hand-tuned **automatic, self-centering camera**, low-poly models, and a calm,
intimate atmosphere — kept tiny and well-optimized. We mirror that structure:

| Messenger trait              | Here                                                            |
| ---------------------------- | -------------------------------------------------------------- |
| Automatic, centering camera  | `AdaptiveCamera.ts` — damped follow, idle zoom + orbit, recenter|
| Custom shaders               | `WaterSystem.ts` (waves/fresnel/glare), grass wind shader      |
| Low-poly placeholder models  | Procedural geometry in `Environment` / `Vegetation` / `Player` |
| Calm, curated mood           | Golden-hour lighting + bloom + warm grade + ambient audio      |
| Small & self-contained       | No asset downloads; ~140 KB gzipped JS (Three.js included)     |

---

## Run it locally

Requires **Node 18+**.

```bash
cd spiaggia-valle
npm install
npm run dev        # live dev server with hot-reload → http://localhost:5173
```

Production build / preview:

```bash
npm run build      # type-checks (tsc --noEmit) then bundles to dist/
npm run preview    # serves the built dist/
```

> **In-app preview panel:** the Claude Code Launch panel entry `spiaggia-valle`
> serves the built `dist/` as static files (run `npm run build` first). For
> day-to-day work use `npm run dev` in a terminal — it has hot-reload.

## Controls

| Input                     | Action                                   |
| ------------------------- | ---------------------------------------- |
| `W A S D` / arrow keys    | Walk (relative to the camera)            |
| Mouse drag                | Orient the camera (auto-recenters)       |
| Mouse wheel               | Zoom                                     |
| Walk into the sea         | Wade → swim → **stop to float**          |
| `M`                       | Mute / unmute                            |

---

## Architecture

Clean, modular files — each system owns one concern and exposes a small surface.

```
src/
  main.ts              Renderer, post-processing, game loop, intro overlay wiring
  config.ts            Shared world constants (water level, depth thresholds…)
  types.ts             HeightSampler, PlayerState, SoundEmitter, PlayerSnapshot
  Environment.ts       Terrain height field, sky, sun + light, fog, rocks, houses
  WaterSystem.ts       Custom water shader; CPU wave height for buoyancy
  VegetationSystem.ts  Instanced grass (wind shader), agaves, fichi d'India, shrubs
  PlayerController.ts  Character, input, locomotion + walk/wade/swim/float states
  AdaptiveCamera.ts    Cinematic follow / idle-orbit / float framing
  AudioManager.ts      Procedural layered ambient soundscape (Web Audio)
  utils/
    math.ts            clamp, lerp, smoothstep, frame-rate-independent damping
    noise.ts           value noise / fbm / seeded RNG (terrain + scattering)
```

**Data flow per frame** (`main.ts` loop): `player.update` → `adaptiveCamera.update`
→ `water.update` → `audio.update` → `composer.render`. The player reads the
camera's facing for movement; the camera and audio read a read-only
`PlayerSnapshot` (position, state, speed, ground height, water depth…).

The terrain is the single source of ground elevation: `Environment.getHeightAt`.
Player, camera collision and vegetation placement all query it.

---

## Replacing the placeholders with your own assets (Blender, audio)

Everything is procedural so it runs out of the box, but every piece is a drop-in
seam:

- **Character** — replace `PlayerController.buildModel()` with a loaded GLTF
  (`GLTFLoader`). Keep the group origin at the feet; the state machine and poses
  drive `this.model`'s rotation/position, so an animated rig can be hooked into
  the same `state` values (`walking / wading / swimming / floating`).
- **Vegetation / rocks / houses** — swap any `make*Geometry()` for an imported
  mesh; the scatter/placement logic (which uses `getHeightAt` + slope + seeded
  RNG) stays the same. Grass is an `InstancedMesh` — point it at your blade GLTF.
- **Audio** — each synth layer feeds a named gain node (`seaGain`, `windGain`,
  `cicGain`, …). To use real recordings, load them into `AudioBuffer`s and feed a
  looping `BufferSource` into the matching gain instead of the synth source; the
  position/proximity mixing in `AudioManager.update()` is unchanged. The world's
  sound sources come from `Environment.getEmitters()` + `VegetationSystem.getEmitters()`.
- **Mood** — tune lighting/sun in `Environment.buildSkyAndLight()`, water colours
  in `WaterSystem`, and bloom/grade in `main.ts`.

Key gameplay knobs live in `src/config.ts` (water level, wade/swim depths, float
delay).

## Notes

- A debug handle `window.__app` (renderer, scene, camera, player…) is exposed to
  make inspection easy; remove the block in `main.ts` for a clean release build.
- Tested on desktop Chrome (WebGL2). ~258k triangles, instanced grass, single
  shadow-casting sun.

## Possible next steps

- Skinned GLTF character from Blender (the current one is procedural capsules
  with rigged-pivot animation — good enough to read, easy to swap).
- Planar reflections on the water (currently a cheap fresnel + sun-spec fake on
  top of the depth shading).
- Footprints in the wet sand; splash particles on water entry.
- Day/night slider; a gentle narrative layer if you ever want more than a mood.
