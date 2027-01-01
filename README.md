# Golden Hour

[Play in your browser](https://4d1t-codezz.github.io/golden-hour/) or [install the desktop app](#install-the-desktop-app).

Golden Hour is a Three.js freeway driving game for keyboard, controller and touchscreen. Start from rest with **Drive** or enter traffic at 50 mph with **Rolling start**. Drive solo, or cut through the same traffic with up to five friends in a private room.

![Downtown Houston at dusk from the freeway, driving the AMG Project ONE](screenshots/houston-dusk-1.13.jpg)

## Install the desktop app

The app stores the whole game on your computer, so it skips the website's large first download. It uses the same graphics engine as Chrome, so expect about the same frame rate. Solo driving works offline. Playing with friends needs a connection.

| Computer | Download |
| --- | --- |
| Mac with an M-series chip | [Golden-Hour-mac-arm64.dmg](https://github.com/4d1t-Codezz/golden-hour/releases/latest/download/Golden-Hour-mac-arm64.dmg) |
| Mac with an Intel chip | [Golden-Hour-mac-x64.dmg](https://github.com/4d1t-Codezz/golden-hour/releases/latest/download/Golden-Hour-mac-x64.dmg) |
| Windows (64-bit) | [Golden-Hour-win-x64.exe](https://github.com/4d1t-Codezz/golden-hour/releases/latest/download/Golden-Hour-win-x64.exe) |
| Linux (64-bit) | [Golden-Hour-linux-x86_64.AppImage](https://github.com/4d1t-Codezz/golden-hour/releases/latest/download/Golden-Hour-linux-x86_64.AppImage) |

To check which Mac you have, open **Apple menu → About This Mac**. The app has no paid developer certificate, so Mac and Windows show a warning the first time you open it. Only continue if you downloaded it from this repository.

### Mac

1. Open the `.dmg` file and drag **Golden Hour** into **Applications**.
2. Open **Golden Hour** from Applications. When macOS says it cannot verify the app, click **Done**.
3. Open **System Settings → Privacy & Security**, scroll down to the message about Golden Hour and click **Open Anyway**.
4. Confirm with your password or Touch ID. After this, the app opens normally.

### Windows

1. Run the `.exe` file.
2. If you see **Windows protected your PC**, click **More info → Run anyway**.
3. The game installs and opens. Start it later from the Start menu.

### Linux

1. Make the download executable:

   ```bash
   chmod +x Golden-Hour-linux-x86_64.AppImage
   ```

2. Run it:

   ```bash
   ./Golden-Hour-linux-x86_64.AppImage
   ```

If it reports a missing `libfuse.so.2`, install your distribution's FUSE 2 package (`libfuse2` on Ubuntu 22.04, `libfuse2t64` on 24.04).

### Update or remove

The app does not update itself. To update, download the [latest release](https://github.com/4d1t-Codezz/golden-hour/releases/latest) and install it over the old one. Your settings stay. To remove it, drag the app to the Trash on Mac, use **Settings → Apps** on Windows, or delete the AppImage on Linux.

## Houston freeway

The 18.5-mile loop follows mapped sections of I-610 West Loop, I-10 Katy Freeway and I-69 Southwest Freeway around Houston. The drive starts on I-10 with downtown ahead. The main lanes run near grade outside the interchanges. Nine signed exits come down to a frontage road with traffic lights, and an entrance ramp leads back up from each; all of it can be driven. Parallel carriageways, frontage roads and the center median fill out the corridor. Exit locations are simplified, and the side streets are scenery. Road geometry comes from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL, routed with [OSRM](https://project-osrm.org/).

The city meshes use over 5,500 georeferenced [Houston-area LiDAR footprints](https://geohwp.houstontx.gov/arcgis/rest/services/02_BaseData_Boundaries/Other/MapServer/4), [building height records](https://services6.arcgis.com/2yF1BNcZtu43QAOt/ArcGIS/rest/services/BldgDept3D_ExportFeatu_Merge_v2/FeatureServer/0) and [published landmark locations and heights](https://en.wikipedia.org/wiki/List_of_tallest_buildings_in_Houston). The mesh shapes follow the available survey outlines, and the main carriageway follows the mapped Houston alignment. Façades are approximated: each building gets a type that suits its size and place, from glass towers and brick offices to apartment blocks with balconies, parking garages and shops with car parks. Overpasses, trees, signs, the buildings that fill gaps along the freeway and some extra high-rises are placed for the game.

Open **Time, weather, traffic** from the title or pause menu. Every change shows at once behind the menu, and your browser remembers your choices.

| Setting | Options |
| --- | --- |
| Light | Day at 13:00, Sunset at 18:30, Dusk at 19:00 (default), Night at 22:00 |
| Time | Any half hour from 00:00 to 23:30 |
| Weather | Clear, Haze, After rain or Rain |
| Traffic amount | 0–100%. Set it to zero for an empty road. |
| Traffic speed | 60–140% of each lane's normal pace |

Pass close to a slower car to score. Make another pass within six seconds to increase the multiplier up to 10×. Any contact ends the run: the score goes back to zero, and a summary shows points, best combo, average speed, distance and time. The five best runs are saved on your device and listed under **Time, weather, traffic**. Changing density or pace starts a fresh scoring run. Changing the time or weather preserves the score. A near miss earns extra points. For a weave bonus, move at least 1.8 metres across the road and pass on the opposite side within 2.5 seconds. Listen for the passing car on your left or right.

Solo traffic brakes for slower vehicles and signals during lane changes. Room traffic does the same on a shared clock, so everyone in the room sees every car in the same place. Oncoming traffic travels beyond the median. New players start with 70% traffic density.

![The 720S on a wet freeway at night](screenshots/houston-rain-1.13.jpg)

## Play with friends

1. Choose **Play with friends** from the title or pause menu, enter your name and choose **Create room**.
2. Choose **Copy invite link** and share it. Friends can also enter the room code manually.
3. Drive. Guests start behind the host. Press `T`, or choose **Catch up with friends**, to rejoin the nearest friend with a repaired car; this ends your run.

Rooms support six drivers including the host. The host chooses the weather and traffic settings. Friends appear in their own car and paint, with their name above it, and a board shows everyone's running score. Passes count half as much again while a friend drives beside you. Everyone sees the same traffic, including cars that were hit. Friends' cars pass through each other, because the delay of a connection would make contact unfair. Connecting usually takes a few seconds, and up to half a minute when the free service that introduces the players is busy. Everyone needs the same version of the game. Rooms close when the host leaves. Connections use WebRTC and [PeerServer Cloud](https://peerjs.com/server/cloud) for signaling. Some networks can block peer connections.

## Cars and handling

The garage offers the GT3 RS, BMW M4 Competition, Aventador SVJ, 720S, AMG Project ONE, Bugatti Chiron, Pagani Huayra Roadster, Corvette C8, Ferrari 488 GTB, Ford Mustang Shelby GT500, Nissan GT-R, Toyota Supra Turbo (A80), Ferrari SF90 Stradale, Audi R8, the electric Tesla Roadster and two Formula One cars of 2026: Max Verstappen's Red Bull RB22 and Lewis Hamilton's Ferrari SF-26. They share one simulation of drivetrain, tyres and suspension. Each has its own weight, engine, gearing, tyres, aerodynamics and sound, set in `src/game/carSpecs.js` and `src/audio/engineLayouts.js`. `node scripts/roadTest.mjs` compares them with published figures. Each starts in its own factory paint, and the garage saves a livery per car. Besides colours and stripes, a livery can have a see-through crystal body, cherry blossoms, dyed tyres and bumpers and, on the GT3 RS, painted carbon panels and the maker's name on the wing. Choose a car from the garage list. The car and its paint save by themselves; **Undo** brings back the paint the car had when you opened the garage. The chase camera follows the car's heading with limited lateral movement. The cockpit camera looks over a dashboard with live instruments, a steering wheel that turns and a working rear-view mirror; each car's interior is a module of its own in `src/world/cockpits/`, fitted to the car's windscreen. While you sit inside, the car's own screens show the road ahead, the next exit or freeway with its distance, and the song that plays, which otherwise has the music card. The 3D game includes synthesised engine audio and collision damage reports. A crash dents, scratches and breaks the car where it was struck. A hard one wrecks it: it only limps on until you repair it or rejoin the road.

The first launch after an update opens **What’s new**. The same notes are under **Help**. Update the version and notes in `src/ui/release.js` for each release.

## Menus

The title and the pause menu are the same list in the same place, and every screen has Back in its top left corner. Esc or B always goes back one level. A line at the bottom right names the keys of the device you used last. The menus have quiet switch sounds, synthesised in `src/audio/menuSounds.js`; set **Settings → Menu sounds** to Off to silence them.

## Run locally

```bash
npm install
npm run serve   # http://localhost:5173
```

```bash
npm test        # unit tests
npm run build   # static site in dist/ (what GitHub Pages serves)
npm run desktop # desktop app from source
npm run package # installer for this computer, in release/
```

To publish installers, set the same version in `package.json` and `src/ui/release.js`, then push a matching tag such as `v1.7.0`. GitHub Actions builds every platform and creates the release.

## Controls

| Action | Keyboard | Standard controller |
| --- | --- | --- |
| Steer | A / D or left / right | Left stick |
| Throttle / brake | W / S or up / down | RT / LT |
| Handbrake | Space | A |
| Rejoin the track at 20 mph and repair the car | R | B |

| Boost | Shift | RB / R1 |
| Change camera: chase, wide chase, cockpit, passenger seat (Formula One cars: over the helmet), hood, bumper | C | Y |
| Pause / resume | Esc | Start |
| Damage report | Tab | View / Select |
| Menus: move, select, back | Arrows or Tab, Enter, Esc | D-pad or left stick, A, B |
| Menus: drive or resume | | Start |
| Garage: turn the car | Drag with the mouse | Right stick |
| Toggle driving HUD | H | |
| Music: play or pause | M | D-pad up |
| Music: next / previous song | N / B | D-pad right / left |
| Performance stats | F3 | |
| Graphics quality | 1–4 | |

Press a controller button after opening the page so the browser can detect it. Controllers rumble on crashes and scrapes where the pad and browser support it. Touch controls support steering and pedals simultaneously. Hold the brake after stopping to reverse. Speeds are shown in mph. Boost consumes the HUD reserve and recharges when released. In 3D, boost adds exhaust flames and motion lines at the sides of the screen.

![BMW M4 during a boost on I-10](screenshots/m4-boost-1.4.jpg)

## Music

The glass card in the top right corner shows the song, its artist and its cover, with previous, play and next. Click the cover to move around in the song, to set the volume and to choose where the music comes from. The music stays behind the car: at the full slider even a loud song plays quieter than the idling engine.

- **Spotify and Apple Music (Mac app):** the game shows and controls the app that is already on your Mac. There is no login and no account link; only the cover picture is fetched, from Spotify's image server. The first time, macOS asks whether Golden Hour may control Spotify: choose **Allow**. If you refused, turn it on in System Settings › Privacy & Security › Automation. macOS may ask again after an update of the game. The game turns the app down so that you hear the car, and gives it its volume back when you quit or switch the music off. If you change the volume in the app itself while you play, the game leaves it as it is.
- **My songs (everywhere):** choose music files from your computer. They play in random order and stay on your device.

## Rendering and assets

The renderer combines temporal upscaling, volumetric light shafts, a shadow atlas and wet-road reflections. Sunset and night settings adjust the sky, haze, street lamps, headlights and office lighting. The time stays fixed while you drive. [Sol](https://www.overtake.gg/downloads/sol.24914/) for Assetto Corsa was a lighting reference. All weather runs in Three.js.

Traffic mixes fourteen kinds of vehicle: Blender-optimized models of a CR-V and a Model 3, a lighter copy of the garage’s M4, an old coupe, a coach and a semi with its trailer built on downloaded bodies, and sedans, taxis, hatchbacks, pickups, large SUVs, minivans, cargo vans and box trucks modelled in code. `src/game/trafficTypes.js` sets their sizes and shares, `src/world/trafficLooks.js` their paints and extras such as ladder racks. Trucks, coaches and semis keep out of the two fast lanes. Four covered tunnels around the loop have sodium strip lamps, tiled walls and their own echo. Body paint, windows, wheel materials and running lights have separate shading. Traffic uses local reflections and contact shadows, is drawn with fewer triangles from 35 m and again from 120 m away, and fades at the far end of the render range. Houston façades have real window depth, blinds, balconies and rooms that light up from dusk.

The sky starts from Poly Haven’s CC0 [Belfast Sunset panorama](https://polyhaven.com/a/belfast_sunset_puresky). Road, ground and façade surfaces are baked from CC0 [Poly Haven](https://polyhaven.com/textures) photos, listed in `scripts/bake-ground.py`, `scripts/bake-barrier.py` and `scripts/pack-facade-textures.py`. Roadside trees, hedges, weeds and grass are pictures of modelled plants taken from several sides, so they take the light of the scene; `src/world/roadsidePlanting.js` decides what grows where. The eye adapts to each scene through a brightness meter that runs on the graphics chip.

The stone meshes and split wheel spokes are checked in. To regenerate them, run `python scripts/sculpt.py` in a Python environment with Blender's `bpy` module. `src/world/carModels.js` lists the garage cars with their sources. `scripts/prepare-car.py` converts a downloaded car in Blender: it sets the real size, sorts the surfaces by role, removes hidden parts and simplifies the rest. It also takes the steering wheel, or what the driver sees of the interior, out of such a model, for `assets/cockpit`. `scripts/prepare-traffic.py` does the same for the bodies of the semi, the coach and the old coupe in traffic; the other new vehicles there are modelled in code (`src/world/coachwork.js`). The original Honda and Tesla glTFs for `scripts/bake-street-traffic.py` are mirrored in [Open Source Driving Simulator](https://github.com/simcruisegame/osds/tree/main/data/art/traffic). Playing and building require no Blender installation.

## Credits

- Surface photos, the sky panorama and the source models of the broadleaf trees, shrubs and grass (listed in `scripts/bake-trees.py`) are from [Poly Haven](https://polyhaven.com/) under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- Car model: ["Porsche 911 Gt3 Rs"](https://sketchfab.com/3d-models/porsche-911-gt3-rs-73a595bff7d5498fa1891c4a78787d26) by musiss, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Its materials were replaced and its meshes merged for this renderer. The touring setup lowers and narrows the wing and adds a registration plate.
- BMW M4 adapted from [2021 BMW M4 Competition](https://sketchfab.com/3d-models/2021-bmw-m4-competition-d3f07b471d9f4a2c9a2acf79d88a3645) by Ricy, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), for noncommercial use. New materials and wheel rig, rounded body, hidden parts removed; the M4 in traffic is a lighter copy of the same model. The description calls it a free download for educational purposes only; asked on the page about use in a game, the author answered on 2 August 2026: “the use of it as it is can be used for free or educational purposes”. A paid product would need their permission and BMW’s.
- Aventador SVJ adapted from [Aventador SVJ Black-Ghost](https://sketchfab.com/3d-models/aventador-svj-black-ghosttm-412e5ba4c1264a4fab97660ebc0695a4) by SDC Performance via [BlackCube’s revision](https://sketchfab.com/3d-models/lamborghini-aventador-2263b49846d840618046538012720c59). Golden Hour adapts the materials and wheel rig. The original model is [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/) and this asset is for noncommercial use.
- 720S adapted from [McLaren 720S](https://sketchfab.com/3d-models/mclaren-720s-c22330a0fe1b415d878a3b55f64d41c1) by def_someone, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), for noncommercial use. New materials, wheel rig and cabin, simplified.
- AMG Project ONE adapted from [Mercedes AMG Project ONE](https://sketchfab.com/3d-models/mercedes-amg-project-one-287716b5aeb24b0b934452526827eb52) by hashikemu, [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/), for noncommercial use. New materials and wheel rig, hidden parts removed.
- Bugatti Chiron adapted from [Free Bugatti Chiron](https://sketchfab.com/3d-models/free-bugatti-chiron-374890e62c5a44e9a739ca638b6e0a18) by ALIEEEN, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, rounded body. The description says: “You can use this model in your projects, commercial or personal”, but not sell it alone. When a visitor wrote in January 2024 that they put it in their game, the author answered: “You are welcome! Would love to see that”.
- Pagani Huayra adapted from [Pagani Huayra Roadster 2017](https://sketchfab.com/3d-models/pagani-huayra-roadster-2017-29b7b5e907bc41faa8d216e0e779d1fc) by chrisaelus, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, badges removed, simplified.
- Corvette C8 adapted from [Chevrolet Corvette](https://sketchfab.com/3d-models/chevrolet-corvette-1069578531e441fd895f919487eaf4f3) by Waven, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, simplified.
- Ferrari 488 GTB adapted from [Ferrari 488GTB 2015](https://sketchfab.com/3d-models/ferrari-488gtb-2015-f523b51c1c4a4a8d8b04773aa54efde9) by Jayakrishnan Marath, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, simplified.
- Red Bull RB22, with its steering wheel, adapted from [2026 Redbull RB22](https://sketchfab.com/3d-models/2026-redbull-rb22-0a3d24a58e0549d591a5a48c22eec383) by Tyler_Dave, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, simplified. The team's and its sponsors' names and signs belong to their owners; this game has no connection with them.
- Ferrari SF-26, with its steering wheel, adapted from [2026 Ferrari SF-26](https://sketchfab.com/3d-models/2026-ferrari-sf-26-e5ca6cecdc42449283f4bed27360f2a7) by Tyler_Dave, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, simplified. What is said of the Red Bull's names and signs goes for these too.
- Drivers' helmets adapted from [Helmet Redbull - Max Verstappen](https://sketchfab.com/3d-models/helmet-redbull-max-verstappen-87eee96938ae415281a8aa8233eefba8) by Maubian, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Simplified, with shoulders added; repainted for the Ferrari's driver by `scripts/prepare-helmet.py`.
- Mustang Shelby GT500 adapted from [Ford Mustang Shelby GT500](https://sketchfab.com/3d-models/ford-mustang-shelby-gt500-0eaa7a16796540f29461ddae05ecdeb3) by Jiaxing, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, roll cage removed, simplified. The snake on the steering wheel is the outline of the model’s own badge.
- Tesla Roadster adapted from [Tesla Roadster 2020](https://sketchfab.com/3d-models/tesla-roadster-2020-1fbf29e297bd4a17ac39a00a378441d8) by metarex.4d, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials and wheel rig, hidden parts removed, simplified. Tesla has shown only a prototype: its power, weight and size in the game are estimates that meet the published 0–60 mph in 1.9 s, quarter mile in 8.8 s and more than 250 mph.
- Nissan GT-R adapted from [Nissan GTR R35](https://sketchfab.com/3d-models/nissan-gtr-r35-51c912a8310c4e00a82ad7673d84228a) by Ciasny, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, simplified.
- Toyota Supra Turbo adapted from [TOON Japan : Toyota Supra MK4](https://sketchfab.com/3d-models/toon-japan-toyota-supra-mk4-0efd9e771bcc4b78b4065a46c54acb2a) by LePoint_BAT, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, rounded body.
- Audi R8 adapted from [Audi R8 3D MODEL](https://sketchfab.com/3d-models/audi-r8-3d-model-d999506c52cf4313aad5220f4af2da6c) by IPfuentes, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, number plates removed, simplified.
- Ferrari SF90 Stradale adapted from [Detailed SF90 Stradale with accurate interior](https://sketchfab.com/3d-models/detailed-sf90-stradale-with-accurate-interior-78854fdeb93146c4953b0bc095f8330c) by emmanuelgtaa, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). New materials, wheel rig and cabin, simplified.
- [2025 Honda CR-V](https://sketchfab.com/3d-models/2025-honda-cr-v-15-vtec-turbo-cvt-91c6673859444597bf006a0ef8570005) by Palma123 JAAT and [Tesla Model 3](https://sketchfab.com/3d-models/tesla-m3-model-3a602469d7874d1397efa67182198705) by wintrez are [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Geometry, scale or materials were adapted for the fleet.
- The tractor of the semi in traffic is adapted from [Truck Peterbilt 389](https://opengameart.org/content/truck-peterbilt-389) by luke1985, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Simplified, new materials, wheels, windows and grille; the trailer was added.
- The old coupe in traffic is adapted from [Chevrolet Camaro SS](https://opengameart.org/content/chevrolet-camaro-ss) by Lotnik, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). New materials, wheels, tail lamps and number plates.
- The coach in traffic is adapted from [3D Bus](https://opengameart.org/content/3d-bus) by ajanhallinta, [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
- The steering wheels of four cars come from other models, each under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): the Corvette C8’s from [2019 Chevrolet Corvette C8 Stingray](https://sketchfab.com/3d-models/2019-chevrolet-corvette-c8-stingray-790c40ccff6843eab0b7b4bd18421ff8) by Hari; the 911’s from [911 porsche Steering Wheel](https://sketchfab.com/3d-models/911-porsche-steering-wheel-6978746af2c6493abf7d90920dc51d20) by Rom.design; the Aventador SVJ’s from [Lamborghini-Steering wheel](https://sketchfab.com/3d-models/lamborghini-steering-wheel-8ae26f1177f84bf3800e6b588d74b46a) by integrart; the 720S’s from [McLaren Steering Wheel Set](https://sketchfab.com/3d-models/mclaren-steering-wheel-set-ebd2e0bbc690496f8b2e33d52b12c99e) by jsa201077. New materials, simplified or rounded; the paddles of the last three and the 720S’s sign were added. The Corvette C8’s interior comes from the same model as its wheel. The wheels and interiors of the M4, Chiron and Huayra belong to the models named above.
- The makers' signs on the steering wheels are drawn from the outlines of [Simple Icons](https://simpleicons.org/), [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); those of the Tesla and the GT-R follow the badges on their models. The name on the GT3 RS's wing is the wordmark from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Porsche_Wortmarke.svg), in the public domain as a plain text logo. Car names and signs are trademarks of their makers, who have no part in this game and do not endorse it.
- The driver's hands are the generic hand of the [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles), copyright 2019 Amazon, MIT ([text](assets/cockpit/hand.LICENSE.md)). They are bent around the wheel in code and wear gloves and sleeves.
- [three.js](https://threejs.org/) (MIT).

## Graphics startup

3D requires WebGL 2. If the browser cannot open a context after trying different GPU preferences, the game offers an overhead Canvas 2D drive with the same track, vehicle physics, barriers and lap timer. The overhead drive is single-player and omits the 3D garage, audio and damage system. Use Retry 3D to reload after restoring graphics acceleration.
