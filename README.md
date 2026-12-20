# Golden Hour

[Drive Houston](https://4d1t-codezz.github.io/golden-hour/?mode=houston) · [Drive the Alpine circuit](https://4d1t-codezz.github.io/golden-hour/)

Two single-player drives built with Three.js. Choose a car in the garage, set the conditions and drive with a keyboard, controller or touchscreen.

![West Loop at dusk in the chase camera](screenshots/houston-dusk.jpg)

## Houston freeway

The 29.8 km loop follows mapped sections of I-610 West Loop, I-10 Katy Freeway and I-69 Southwest Freeway around Houston. The drive starts on I-10 with downtown ahead. Lane counts, heights, medians, signals and decorative overpasses are adapted for a continuous five-lane drive. Road geometry comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL, routed with [OSRM](https://project-osrm.org/).

The city meshes use over 5,500 georeferenced [Houston-area LiDAR footprints](https://geohwp.houstontx.gov/arcgis/rest/services/02_BaseData_Boundaries/Other/MapServer/4), [building height records](https://services6.arcgis.com/2yF1BNcZtu43QAOt/ArcGIS/rest/services/BldgDept3D_ExportFeatu_Merge_v2/FeatureServer/0) and [published landmark locations and heights](https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Houston). The mesh shapes follow the available survey outlines. Façades, roof details and unrecorded heights are approximated.

Open **Freeway setup** from the title or pause menu and choose **Apply changes**. Your browser remembers your choices.

| Setting | Options |
| --- | --- |
| Lighting | Sunset at 18:30, Dusk at 19:00 (default), Night at 22:00 |
| Time of day | Any half hour from 00:00 to 23:30 |
| Weather | Clear, Haze or After rain |
| Traffic density | 0–100%. Set it to zero for an empty road. |
| Traffic speed | 60–140% of each lane's normal pace |

Pass close to a slower car to score. Make another pass within six seconds to increase the multiplier up to 10×. Contact breaks the streak. Changing density or pace starts a fresh scoring run. Changing the time or weather preserves the score. Traffic follows fixed lanes and brakes for slower vehicles.

![Houston freeway at night](screenshots/houston-night.jpg)

## Alpine circuit

Start a timed lap in the forest and follow the pass through hairpins, a tunnel, a river gorge, a lakeside town and a valley. Watch for oncoming traffic. Bend indicators suggest entry speeds and turn red when you need to slow down. The road alternates between guardrails and exposed rock cuts.

## Cars and handling

The garage offers the GT3 RS, BMW M4 Competition and two Vela variants. They share the same seven-speed automatic drivetrain, tyre and suspension model. Car selection saves automatically. Use **Save** for paint changes. The chase camera follows the car's heading with limited lateral movement. The 3D game includes synthesised engine audio and collision damage reports.

## Run locally

```bash
npm install
npm run serve   # http://localhost:5173
```

```bash
npm test        # unit tests
npm run build   # static site in dist/ (what GitHub Pages serves)
```

## Controls

| Action | Keyboard | Standard controller |
| --- | --- | --- |
| Steer | A / D or left / right | Left stick |
| Throttle / brake | W / S or up / down | RT / LT |
| Handbrake | Space | A |
| Reset to the track | R | B |
| Change camera | C | Y |
| Pause / resume | Esc | Start |
| Damage report | Tab | View / Select |
| Menu navigation | Arrows, Enter, Esc | D-pad, A, B |
| Toggle driving HUD | H | |
| Performance stats | F3 | |
| Graphics quality | 1–4 | |

Press a controller button after opening the page so the browser can detect it. Touch controls support steering and pedals simultaneously. Hold the brake after stopping to reverse.

## Rendering and assets

The renderer combines temporal upscaling, volumetric light shafts, a shadow atlas and wet-road reflections. Sunset and night settings adjust the sky, haze, street lamps, headlights and office lighting. The time stays fixed while you drive. [Sol](https://www.overtake.gg/downloads/sol.24914/) for Assetto Corsa was a lighting reference. All weather runs in Three.js.

Traffic uses four simplified textured GLBs from [Mint's CC0 catalogue](https://github.com/mintdotgg/free-3d-models) in `assets/traffic/`. The cars retain the same mesh throughout their visible range and fade near its edge. Texture detail, body paint, lamp emission and contact shadows are rendered separately.

Both roads use the [Asphalt Track surface from Poly Haven](https://polyhaven.com/a/asphalt_track), by Dimitrios Savva, under CC0. Road geometry is split into sections so the camera can skip off-screen stretches. Alpine uses lighter tree trunks and rock meshes.

The stone meshes and split wheel spokes are checked in. To regenerate them, run `python scripts/sculpt.py` in a Python environment with Blender's `bpy` module. Playing and building require no Blender installation.

## Credits

- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer. The touring setup lowers and narrows the wing and adds a registration plate. Both original Vela bodies reuse the wheel assemblies.
- BMW M4 adapted from [BMW M4 Competition M Package](https://sketchfab.com/3d-models/bmw-m4-competition-m-package-5c0a2dafb1ad408d9fc9eeef9aee531b) by SRT Performance, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Uses the [web-optimized GLB](https://github.com/lukaizj/car-mod-saas/blob/main/public/models/ATTRIBUTION.md) with new materials and wheel rig.
- [three.js](https://threejs.org/) (MIT).

## Graphics startup

3D requires WebGL 2. If the browser cannot open a context after trying different GPU preferences, the game offers an overhead Canvas 2D drive with the same track, vehicle physics, barriers and lap timer. This mode omits the 3D garage, audio and damage system. Use Retry 3D to reload after restoring graphics acceleration.
