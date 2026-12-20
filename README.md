# Golden Hour

[Drive Houston](https://4d1t-codezz.github.io/golden-hour/?mode=houston) · [Drive the Alpine circuit](https://4d1t-codezz.github.io/golden-hour/)

Two single-player drives built with Three.js. Choose a car in the garage, set the conditions and drive with a keyboard, controller or touchscreen.

![West Loop at dusk in the chase camera](screenshots/houston-dusk.jpg)

## Houston freeway

The five-lane, 9.85 km loop connects interpretations of I-610 West Loop, I-10 Katy Freeway and I-69 Southwest Freeway. The [TxDOT Houston map](https://www.txdot.gov/content/dam/docs/division/trv/city-maps/travel-map-houston.pdf) and [West Loop interchange](https://www.txdot.gov/hou610at69.html) informed the route. Distances are compressed, the skyline is procedural and the crossing flyovers are scenery. Stay on the through lanes for a continuous lap.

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

The garage offers the GT3 RS and two Vela variants. All three share the same seven-speed automatic drivetrain, tyre and suspension model. Car selection saves automatically. Use **Save** for paint changes. The chase camera follows the car's heading with limited lateral movement. The 3D game includes synthesised engine audio and collision damage reports.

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

Nearby traffic uses four textured GLBs from [Mint's CC0 catalogue](https://github.com/mintdotgg/free-3d-models) in `assets/traffic/`. The models are Silver Sedan Car, Bronze Sedan Car, Black Crossover SUV and Blue Hatchback Car. The renderer uses [instancing](https://threejs.org/docs/pages/InstancedMesh.html) and switches to simpler geometry at 78 m. Distant cars and nearby cars can differ in detail at that transition.

The stone meshes and split wheel spokes are checked in. To regenerate them, run `python scripts/sculpt.py` in a Python environment with Blender's `bpy` module. Playing and building require no Blender installation.

## Credits

- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer. The touring setup lowers and narrows the wing and adds a registration plate. Both original Vela bodies reuse the wheel assemblies.
- [three.js](https://threejs.org/) (MIT).

## Graphics startup

3D requires WebGL 2. If the browser cannot open a context after trying different GPU preferences, the game offers an overhead Canvas 2D drive with the same track, vehicle physics, barriers and lap timer. This mode omits the 3D garage, audio and damage system. Use Retry 3D to reload after restoring graphics acceleration.
