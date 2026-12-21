# Golden Hour

[Drive Houston](https://4d1t-codezz.github.io/golden-hour/)

Golden Hour is a Three.js freeway driving game for keyboard, controller and touchscreen. Start from rest with **Drive** or enter traffic at 50 mph with **Rolling start**. Drive solo or join up to five friends in a private room.

![Houston freeway at dusk in the chase camera](screenshots/houston-dusk-1.5.jpg)

## Houston freeway

The 18.5-mile loop follows mapped sections of I-610 West Loop, I-10 Katy Freeway and I-69 Southwest Freeway around Houston. The drive starts on I-10 with downtown ahead. The main lanes run near grade outside the interchanges. Six signed access lanes peel away on the right and merge back into the freeway. Parallel carriageways, frontage roads and the center median fill out the corridor. Exit locations and the road network beyond each ramp are simplified. Road geometry comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL, routed with [OSRM](https://project-osrm.org/).

The city meshes use over 5,500 georeferenced [Houston-area LiDAR footprints](https://geohwp.houstontx.gov/arcgis/rest/services/02_BaseData_Boundaries/Other/MapServer/4), [building height records](https://services6.arcgis.com/2yF1BNcZtu43QAOt/ArcGIS/rest/services/BldgDept3D_ExportFeatu_Merge_v2/FeatureServer/0) and [published landmark locations and heights](https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Houston). The mesh shapes follow the available survey outlines. The main carriageway follows the mapped Houston alignment. The I-10 approach uses textured building models and an adapted Helsinki photogrammetry tile beside the freeway. The distant Houston skyline uses the surveyed footprints with approximated façades. Overpasses, trees and signs are placed for the game.

Open **Freeway setup** from the title or pause menu and choose **Apply changes**. Your browser remembers your choices.

| Setting | Options |
| --- | --- |
| Lighting | Sunset at 18:30, Dusk at 19:00 (default), Night at 22:00 |
| Time of day | Any half hour from 00:00 to 23:30 |
| Weather | Clear, Haze or After rain |
| Traffic density | 0–100%. Set it to zero for an empty road. |
| Traffic speed | 60–140% of each lane's normal pace |

Pass close to a slower car to score. Make another pass within six seconds to increase the multiplier up to 10×. Contact breaks the streak. Changing density or pace starts a fresh scoring run. Changing the time or weather preserves the score. A near miss earns extra points. For a weave bonus, move at least 1.8 metres across the road and pass on the opposite side within 2.5 seconds. Listen for the passing car on your left or right.

Solo traffic brakes for slower vehicles and signals during lane changes. Room traffic keeps a fixed lane and follows a shared clock. Oncoming traffic travels beyond the median. New players start with 70% traffic density.

![Houston freeway at night](screenshots/houston-night-1.6.jpg)

## Multiplayer

1. Open Houston and choose **Multiplayer → Create room** from the title or pause menu.
2. Choose **Copy invite** and share the link. Friends can also enter the room code manually.
3. Join the room and drive. Guests spawn near the host, and room cars are labeled in the scene.

Rooms support six drivers including the host. The host chooses the weather and traffic settings. Players see the same AI traffic and can pass through each other's cars. Each driver keeps a local score. Rooms close when the host leaves. Connections use WebRTC and [PeerServer Cloud](https://peerjs.com/server/cloud) for signaling. Some networks can block peer connections.

## Cars and handling

The garage offers the GT3 RS, BMW M4 Competition, Aventador SVJ, 720S and two Vela variants. They share the seven-speed automatic drivetrain, tyre and suspension simulation. Choose a car from the garage list. Car selection saves automatically. Use **Save** for paint changes. The chase camera follows the car's heading with limited lateral movement. The 3D game includes synthesised engine audio and collision damage reports.

The first launch of each version opens **What’s new**. The same notes are available from the title menu. Update the version and notes in `src/ui/release.js` for each release.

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
| Rejoin the track at 20 mph | R | B |
| Boost | Shift | RB / R1 |
| Change camera | C | Y |
| Pause / resume | Esc | Start |
| Damage report | Tab | View / Select |
| Menu navigation | Arrows, Enter, Esc | D-pad, A, B |
| Toggle driving HUD | H | |
| Performance stats | F3 | |
| Graphics quality | 1–4 | |

Press a controller button after opening the page so the browser can detect it. Touch controls support steering and pedals simultaneously. Hold the brake after stopping to reverse. Speeds are shown in mph. Boost consumes the HUD reserve and recharges when released. In 3D, boost adds exhaust flames and motion lines at the sides of the screen.

![BMW M4 during a boost on I-10](screenshots/m4-boost-1.4.jpg)

## Rendering and assets

The renderer combines temporal upscaling, volumetric light shafts, a shadow atlas and wet-road reflections. Sunset and night settings adjust the sky, haze, street lamps, headlights and office lighting. The time stays fixed while you drive. [Sol](https://www.overtake.gg/downloads/sol.24914/) for Assetto Corsa was a lighting reference. All weather runs in Three.js.

Traffic uses Blender-optimized models of an Accord, CR-V and Model 3, a double-cab pickup and an M4. Body paint, windows, wheel materials and running lights have separate shading. The Accord retains its scan texture. Traffic uses local reflections and contact shadows, retains the same geometry while in view and fades at the far end of the render range. Houston façades use mapped footprints with procedural masonry, window reveals and interior lighting.

The freeway uses Poly Haven’s CC0 [Belfast Sunset panorama](https://polyhaven.com/a/belfast_sunset_puresky), [Asphalt Track](https://polyhaven.com/a/asphalt_track), [Concrete Wall 009](https://polyhaven.com/a/concrete_wall_009), [Brick Wall 02](https://polyhaven.com/a/brick_wall_02) and [Tree Small 02](https://polyhaven.com/a/tree_small_02). Road segments and groups of trees are culled independently. The environment combines computed sun lighting with a photographic cloud layer, headlight spill, reflective studs and wet-road reflections.

The stone meshes and split wheel spokes are checked in. To regenerate them, run `python scripts/sculpt.py` in a Python environment with Blender's `bpy` module. The 720S body is generated by `scripts/model-720s.py`. The original Honda and Tesla glTFs for `scripts/bake-street-traffic.py` are mirrored in [Open Source Driving Simulator](https://github.com/simcruisegame/osds/tree/main/data/art/traffic). Playing and building require no Blender installation.

## Credits

- The textured [Highway Overpass](https://tevy.dev/models/concrete-overpass), [Office Tower](https://tevy.dev/models/office-tower), [Apartment Block](https://tevy.dev/models/apartment-block), [Mixed Tenant Block](https://tevy.dev/models/mixed-tenant-block), [Plane Tree](https://tevy.dev/models/plane-tree), and [Ginkgo Tree](https://tevy.dev/models/ginkgo-tree) are from tevy under CC0 1.0. The game positions and scales their meshes and shades them for time of day.
- The roadside photogrammetry comes from [City of Helsinki, Helsinki 3D reality mesh (2017)](https://www.hel.fi/en/decision-making/information-on-helsinki/maps-and-geospatial-data/helsinki-3d) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The four L17 patches in tile 672495a1 were recentered, simplified and converted to GLB. Run `scripts/convert-city-tile.py` with the extracted OBJ directory and an output filename to reproduce the conversion.

- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer. The touring setup lowers and narrows the wing and adds a registration plate. Both original Vela bodies reuse the wheel assemblies.
- BMW M4 adapted from [BMW M4 Competition M Package](https://sketchfab.com/3d-models/bmw-m4-competition-m-package-5c0a2dafb1ad408d9fc9eeef9aee531b) by SRT Performance, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Uses the [web-optimized GLB](https://github.com/lukaizj/car-mod-saas/blob/main/public/models/ATTRIBUTION.md) with new materials and wheel rig.
- Aventador SVJ adapted from [Aventador SVJ Black-Ghost](https://sketchfab.com/3d-models/aventador-svj-black-ghosttm-412e5ba4c1264a4fab97660ebc0695a4) by SDC Performance via [BlackCube’s revision](https://sketchfab.com/3d-models/lamborghini-aventador-2263b49846d840618046538012720c59). Golden Hour adapts the materials and wheel rig. The original model is [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) and this asset is for noncommercial use.
- The 720S uses an original Blender body based on [McLaren 720s](https://commons.wikimedia.org/wiki/File:McLaren_720s.jpg) by Iorisrandombses5001 (CC0) as a visual reference. It shares the GT3 wheel assemblies and physics.
- [2018 Honda Accord](https://sketchfab.com/3d-models/2018-honda-accord-54c227442c4b42dfbaa25e474ad9d736) by roflowhale, [2025 Honda CR-V](https://sketchfab.com/3d-models/2025-honda-cr-v-15-vtec-turbo-cvt-91c6673859444597bf006a0ef8570005) by Palma123 JAAT and [Tesla Model 3](https://sketchfab.com/3d-models/tesla-m3-model-3a602469d7874d1397efa67182198705) by wintrez are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Geometry, scale, textures or materials were adapted for the fleet.
- [Double-cab pickup](https://3dassets.dev/assets/car-park-and-road-vehicle-fleet-double-cab-pickup-5198b9ad) from 3DAssets.dev (CC0), with adapted surfaces and geometry.
- [three.js](https://threejs.org/) (MIT).

## Graphics startup

3D requires WebGL 2. If the browser cannot open a context after trying different GPU preferences, the game offers an overhead Canvas 2D drive with the same track, vehicle physics, barriers and lap timer. The overhead drive is single-player and omits the 3D garage, audio and damage system. Use Retry 3D to reload after restoring graphics acceleration.
