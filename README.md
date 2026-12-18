# Golden Hour

A browser driving game built with Three.js on WebGL2. You drive one long closed circuit through a valley, a forest, mountain hairpins, a tunnel, a bridge over a river gorge, a lakeside and a small town, all in low morning light.

The world is generated procedurally. The renderer is custom: shader materials, TAA upscaling, volumetric light shafts, an amortised shadow atlas and planar reflections on the wet road. The game also includes:
- driving physics with an automatic 7-speed gearbox and suspension
- engine sound synthesised with the Web Audio API
- collision damage with reports on what broke
- a livery editor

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

Gamepads are supported.

## Credits

- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer.
- [three.js](https://threejs.org/) (MIT).
