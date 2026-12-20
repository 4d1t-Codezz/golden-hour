# Golden Hour

A browser driving game built with Three.js on WebGL2. You drive one long closed circuit from a forest pass through mountain hairpins, a tunnel, a bridge over a river gorge, a lakeside, a small town and a valley in evening light. The timed lap starts in the forest.

The world is generated procedurally. The renderer is custom: shader materials, TAA upscaling, volumetric light shafts, an amortised shadow atlas and planar reflections on the wet road. The game also includes:
- driving physics with an automatic 7-speed gearbox and suspension
- engine sound synthesised with the Web Audio API
- collision damage with reports on what broke
- a garage with the GT3 RS and two versions of the Vela coupe. All three use the same handling and engine model. The garage remembers the selected car automatically. Save stores the paint scheme.
- bend indicators showing direction and estimated entry speed. A red warning suggests braking. The driver stays in control.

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

| Action | Keys |
| --- | --- |
| Drive | WASD or the arrow keys |
| Handbrake | Space |
| Reset to the track | R |
| Change camera | C |
| Pause | Esc |
| Damage report | Tab |
| Toggle the driving HUD | H |
| Performance stats | F3 |
| Graphics quality | 1–4 |

Gamepads are supported. On a touchscreen, hold an arrow with one thumb and Gas or Brake with the other. The brake engages reverse after a stop. Camera and Pause are available at the top of the screen.

## Credits

- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer. The touring setup lowers and narrows the wing and adds a registration plate. Both original Vela bodies reuse the wheel assemblies.
- [three.js](https://threejs.org/) (MIT).

## Graphics startup

3D requires WebGL 2. If the browser cannot open a context after trying different GPU preferences, the game offers an overhead Canvas 2D drive with the same track, vehicle physics, barriers and lap timer. This mode omits the 3D garage, audio and damage system. Use Retry 3D to reload after restoring graphics acceleration.
