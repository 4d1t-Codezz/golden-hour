import { createExhaust } from './render/exhaust.js';
import { createSpray } from './render/spray.js';
import { createRooms } from './game/rooms.js';
import { DEFAULT_NAME } from './game/roomProtocol.js';
import { createFriendCars } from './world/friendCars.js';
import { HOUSTON_START } from './world/houstonTrack.js';
import {loadSession,saveSession,sessionSettings} from './game/session.js';
import {houstonLight} from './render/weather.js';
import { openGraphics } from './render/context.js';
import * as THREE from 'three';
import { sharedUniforms } from './render/sharedLighting.js';
import { jitterSequence } from './core/halton.js';
import { QUALITY_TIERS, PixelBudget, largestBudget, shownPixels } from './core/quality.js';
import { upcomingBend } from './game/bends.js';
import { createVehicle, resetVehicle, setVehicleSpec, stepVehicle, RECOVERY_SPEED } from './game/vehicle.js';
import { carSpec } from './game/carSpecs.js';
import { createInput } from './game/input.js';
import { createChaseCamera } from './game/chaseCamera.js';
import { createCollision } from './game/collision.js';
import { createDamage } from './game/damage.js';
import { MOUNTS, createDriverHead, powerShare } from './game/driverView.js';
import {createTraffic} from './game/traffic.js';
import {createFleet, TRAFFIC_RANGE} from './world/fleet.js';
import { createParkedCars } from './world/parkedCars.js';
import {createHouston} from './world/houston.js';
import { FREEWAY_TUNNELS } from './world/freewayTunnels.js';
import { BODY_PIVOT_HEIGHT, CAR_MODEL_URL, TRACK_HALF, WHEELBASE_HALF, createCar, loadCarModel } from './world/car.js';
import { CAR_MODELS } from './world/carModels.js';
import { createNavigation } from './game/navigation.js';
import { createCockpit } from './world/cockpit.js';
import { createWindscreen } from './world/windscreen.js';
import { createShadowAtlas } from './render/shadows.js';
import { PROBE_SIZE_BY_TIER, createReflectionProbe } from './render/probe.js';
import { nearestLamps, rateLamps } from './render/nightLights.js';
import { createRun, loadRuns, rankRuns, saveRuns } from './game/run.js';
import { DRY_WETNESS, createPlanarMirror, mirrorScale } from './render/mirror.js';
import { createRearView } from './render/rearView.js';
import { createFullscreen } from './render/fullscreen.js';
import { createTAA } from './render/taa.js';
import { createPost } from './render/post.js';
import { createBoostEnvelope } from './render/boostEdges.js';
import { createGlassLayer } from './render/glassLayer.js';
import { createMusicPlayer } from './music/musicPlayer.js';
import { createGpuTimer } from './render/gpuTimer.js';
import { createSparks } from './render/sparks.js';
import { createWreck } from './world/wreck.js';
import { createSectionExposure } from './render/exposure.js';
import { createCanvasSizeTracker, shrinkToPixels } from './render/canvasSize.js';
import { createUI } from './ui/menu.js';
import { createLapTimer } from './ui/lapTimer.js';
import { outsideShowcase, showcaseCameraPose } from './ui/showcaseCamera.js';
import { createCarAudio } from './audio/carAudio.js';
import { createAudioStateTracker } from './audio/audioState.js';

const CAMERA_NEAR = 0.25;
// The roof lining, the pillar and the mirror are closer than that to the eyes in the car.
const CABIN_NEAR = 0.1;
const CAMERA_FAR = 8000;
// The views of chaseCamera.js: what the player reads, and which of them show the inside of the car.
const VIEW_NAMES = Object.freeze({ chase: 'Chase', far: 'Wide chase', cockpit: 'Cockpit', cabin: 'Cabin', onboard: 'Onboard', hood: 'Hood', bumper: 'Bumper' });
const VIEWS_FROM_INSIDE = new Set(['cockpit', 'cabin', 'onboard']);
// From the seat, most of the falling rain that is seen is the rain on the glass.
const RAIN_PAST_GLASS = 0.5;
const MAX_PIXEL_RATIO = 2;
// The probe floats at roughly the car's mid-height so the bonnet reflects the horizon level.
const PROBE_HEIGHT = 0.9;
// The shadow window is centred ahead of the car, where the driver is looking.
const SHADOW_FOCUS_AHEAD = 25;

const JITTER_DRIVING = jitterSequence(8);
// Accumulation while parked sees every sample once, so a longer sequence upsamples better.
const JITTER_PARKED = jitterSequence(64);

const PARKED_SPEED = 0.05;
const PARK_SETTLE_SECONDS = 0.3;
const ACCUMULATION_TARGET = 64;
// At parking time the history already blends roughly this many frames, so starting the count
// here avoids a visible step back to a single aliased sample.
const ACCUMULATION_START = 4;

const GRAIN_AMOUNT = 0.35;
// Puddles on a dry road mirror as finely as a road that is damp all over.
const PUDDLE_WETNESS = 0.4;
const TIER_KEYS = ['low', 'auto', 'high', 'ultra'];

const CAR_WORLD_LIMIT = 20;
// The damage text promises a "small time penalty" for a full repair.
const REPAIR_PENALTY_SECONDS = 5;
// Closing speed (m/s) that plays the heaviest crash sound.
const IMPACT_FULL_SPEED = 20;
// Daytime running lights; the headlights come up fully inside a tunnel.
const DRL_LEVEL = 0.3;
// Camera shudder from a near miss, as a share of a full crash's shake.
const NEAR_MISS_JOLT = 0.3;

// A timeout rather than requestAnimationFrame: background tabs never fire rAF, and start-up
// must still complete there.
const yieldToPaint = () => new Promise((resolve) => setTimeout(resolve, 50));

function createSceneTarget(width, height) {
  const depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  const target = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    // TAA samples the current frame bilinearly at display resolution: this is the upscale.
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: true,
    depthTexture,
  });
  target.texture.colorSpace = THREE.NoColorSpace;
  return target;
}

// Friends drawn with their full car at once; the others are simple coupes (friendCars.js).
const FULL_FRIENDS = { low: 1, medium: 2 };
const MAX_FULL_FRIENDS = 3;
// A friend this close (m), at about the same speed (m/s), drives together with the player.
const TOGETHER_WITHIN = 60;
const TOGETHER_SPEED = 20;
// Where catching up puts the player: this far (m) behind the friend.
const CATCH_UP_GAP = 30;
const LIVERY_SEND_MS = 400;

async function main() {
  document.body.classList.add('is-houston');
  document.querySelector('#loading .ui-loading-label').textContent = 'Starting graphics';
  const {canvas, context} = await openGraphics(document.getElementById('view'));
  if (!context) {
    const { startLite } = await import('./lite.js');
    return startLite(canvas);
  }
  // Created first so the loading screen reports progress. The callbacks run only after start-up
  // (menus are inert while loading), by which time everything they use exists; see "Session".
  const session = loadSession();
  houstonLight(session);
  let friends = [];
  let wasInRoom = false;
  const rooms = createRooms({
    onStatus(state) {
      announcePeople(state);
      ui.updateRoom(state);
      friendCars?.keep(state.people.map(({ id }) => id));
      if (wasInRoom && !state.active) applyFreeway(loadSession(), false);
      wasInRoom = state.active;
    },
    onConfig(config, hostPose) {
      applyFreeway(sessionSettings(config), false);
      if (hostPose) placeBehind(hostPose);
    },
    onKnock: (knock) => traffic.receiveKnock(knock),
  });

  // ---- Friends ------------------------------------------------------------------------------
  let friendCars = null;
  let companions = [];
  let ownCrashes = 0;
  const friendsSeen = new Map();
  let liverySender;

  const introduce = () => rooms.setProfile({ name: ui.playerName || DEFAULT_NAME, car: ui.model, livery: ui.livery });

  function announcePeople({ active, people }) {
    const others = people.filter(({ isYou }) => !isYou);
    if (active && wasInRoom) {
      for (const { id, name } of others) if (!companions.some((known) => known.id === id)) ui.toast(`${name} joined`);
      for (const { id, name } of companions) if (!others.some((known) => known.id === id)) ui.toast(`${name} left`);
    }
    companions = others;
    for (const id of friendsSeen.keys()) if (!others.some((known) => known.id === id)) friendsSeen.delete(id);
  }

  /** Puts the car on the road behind a friend, at their speed, in the lane with the most room. */
  function placeBehind({ x, z, speed }) {
    const s = track.project(x, z).s - CATCH_UP_GAP;
    traffic.update(0, car, rooms.seconds());
    placeOnRoad(s, traffic.recoveryPose(s), Math.max(0, speed));
  }

  function catchUp() {
    const nearest = friends.reduce((best, friend) => (best && best.distance < friend.distance ? best : friend), null);
    if (!nearest) {
      if (rooms.active) ui.toast('None of your friends are driving right now');
      return;
    }
    placeBehind(nearest);
    repairCar();
    endRun();
    placeWaitingTraffic();
    ui.toast(`Caught up with ${nearest.name}`);
  }

  /** Tells the room where the own car is and finds where the friends are now. */
  function updateFriends(dt, isAway) {
    const { points, chain } = traffic.score();
    const present = rooms.update(dt, {
      x: car.x, y: car.y, z: car.z,
      heading: Math.atan2(Math.sin(car.heading), Math.cos(car.heading)),
      pitch: -carGround.slope, bank: carGround.bank,
      speed: isAway ? 0 : car.speed, turn: isAway ? 0 : -car.yawRate, steer: car.steerAngle,
      points, chain, crashes: ownCrashes,
      braking: car.brake > 0.05, boosting: car.boostActive, away: isAway,
    });
    for (const friend of present) {
      const before = friendsSeen.get(friend.id);
      if (before && friend.crashes > before.crashes && before.points) ui.toast(`${friend.name} crashed and lost ${before.points.toLocaleString()}`);
      friendsSeen.set(friend.id, friend);
    }
    ui.setRoomScores(rooms.active ? [{ id: -1, name: ui.playerName || 'You', points, chain, isYou: true }, ...present] : null);
    // Whoever is in a menu is off the road: their parked car would only stand in everyone's way.
    friends = present
      .filter(({ away }) => !away)
      .map((friend) => ({ ...friend, lane: 0, friend: true, distance: Math.hypot(friend.x - car.x, friend.z - car.z) }));
    const detailed = friendCars.update(friends, { dt, headlights: Math.max(DRL_LEVEL, sharedUniforms.uNight.value), limit: FULL_FRIENDS[tierKey] ?? MAX_FULL_FRIENDS });
    for (const friend of friends) friend.isDetailed = detailed.has(friend.id);
  }

  const isTogether = () =>
    friends.some(({ distance, speed }) => distance < TOGETHER_WITHIN && speed > TOGETHER_SPEED && Math.abs(speed - car.speed) < TOGETHER_SPEED);

  function applyFreeway(next, save) {
    const newTraffic = next.density !== session.density || next.pace !== session.pace;
    const newLight = next.hour !== session.hour || next.sky !== session.sky;
    Object.assign(session, next);
    if (save) saveSession(session);
    if (newTraffic || !save) {
      endRun();
      traffic = createTraffic(track, rooms?.active || !save ? startS : track.project(car.x,car.z).s, true, session);
      fleet.update(traffic.update(0,car));
    }
    if (newLight) {
      houstonLight(session);
      world.sky.rebake();
      probe.renderAll(scene,probePosition());
    }
    taa.reset();
    invalidated = true;
  }
  const music = createMusicPlayer();
  const ui = createUI({
    session,
    music,
    onFreeway(next) {
      if (rooms?.active && !rooms.hosting) {
        ui.toast('The host controls traffic and weather.');
        return;
      }
      if (rooms?.active) rooms.setConfig(next);
      applyFreeway(next, true);
    },
    onRoomConnect: code => {
      introduce();
      rooms.connect(code, {...session});
    },
    onRoomName: () => introduce(),
    onCatchUp: () => catchUp(),
    onRoomLeave: () => rooms.leave(),
    getDamageReport: () => damage.report(),
    onDrive: startDriving,
    onResume: () => audio.resume(),
    onTouch: (code, down) => input.touch(code, down),
    onCamera: () => cycleCamera(),
    onResetCar: () => resetToRoad(),
    onRepairCar: () => repairCar(),
    onQuitToMenu: () => quitToMenu(),
    onSettingsChange: (settings) => applySettings(settings),
    onModel: async model => {
      try {
        await selectCar(model);
        introduce();
        invalidated = true;
      } catch (error) {
        console.warn('Could not load the selected car', error);
        ui.toast('The selected car could not load');
      }
    },
    onLiveryChange: (livery) => {
      carModel.setLivery(livery);
      // A colour slider changes the paint many times a second.
      clearTimeout(liverySender);
      liverySender = setTimeout(introduce, LIVERY_SEND_MS);
      // The parked image is converged and no longer re-rendered: the new paint must restart it.
      invalidated = true;
    },
    onModeChange: (mode) => uiModeChanged(mode),
    onSound: (name) => {
      startAudio();
      audio.menuSound(name);
    },
  });
  ui.setLoadingProgress(0.08, 'Building world');
  // Let the loading screen paint before the synchronous world generation blocks the thread.
  await yieldToPaint();

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    stencil: false,
    context,
  });
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false;
  // The scene target holds gamma-encoded colour, so the clear colour is the encoded fog colour.
  const fog = sharedUniforms.uFogColor.value;
  renderer.setClearColor(new THREE.Color(fog.r ** (1 / 2.2), fog.g ** (1 / 2.2), fog.b ** (1 / 2.2)), 1);

  // Start fetching the car model first so the download overlaps the world generation below.
  let worldBuilt = false;
  const defaultCar = loadCarModel(CAR_MODEL_URL, (fraction) => {
    if (worldBuilt) ui.setLoadingProgress(0.75 + 0.25 * fraction, 'Loading car');
  });
  const carModel = createCar({ model: defaultCar });
  ui.setLoadingProgress(.32,'Building West Loop');
  await yieldToPaint();
  const world = await createHouston(renderer);
  worldBuilt = true;
  const { track, road, terrain, tunnel, vegetation, forest } = world;
  const lamps = rateLamps(world.lamps, terrain.heightAt);
  const bridgeLamps = lamps.filter(({ underBridge }) => underBridge);
  // Eye adaptation multiplies the base exposure while the camera is inside a tunnel.
  const baseExposure = sharedUniforms.uExposure.value;
  // Each stretch of the lap is metered on its own: shaded forest opens up, the open bridge closes down.
  const sectionExposure = createSectionExposure(track);

  const scene = new THREE.Scene();
  const sparks = createSparks({ groundAt: terrain.heightAt });
  const wreck = createWreck({ carModel, sparks, groundAt: terrain.heightAt });
  scene.add(...world.objects, carModel.group, sparks.mesh, wreck.group);
  // Each frame draws the scene up to four times (shadows, reflections, main view) in one and the same
  // pose, and only the vehicles ever move: renderFrame places those once, the rest stays as placed here.
  scene.matrixWorldAutoUpdate = false;
  scene.updateMatrixWorld();

  ui.setLoadingProgress(.61,'Lighting the road');
  await yieldToPaint();
  const probe = createReflectionProbe(renderer, PROBE_SIZE_BY_TIER[ui.settings.quality] ?? PROBE_SIZE_BY_TIER.auto);
  carModel.setEnvMap(probe.texture, probe);
  friendCars = createFriendCars({ model: defaultCar, probe, scene });
  const mirror = createPlanarMirror(renderer);
  road.setMirror(mirror.texture, mirror.textureMatrix);
  const shadows = createShadowAtlas(renderer);
  const fullscreen = createFullscreen();
  const taa = createTAA(renderer, fullscreen);
  const post = createPost(renderer, fullscreen);
  const glassLayer = createGlassLayer(renderer, fullscreen);
  const gpuTimer = createGpuTimer(renderer);

  const camera = new THREE.PerspectiveCamera(ui.settings.fov, 1, CAMERA_NEAR, CAMERA_FAR);
  const chase = createChaseCamera(camera, terrain.heightAt);
  const input = createInput(window);

  // ---- Car audio: browsers only allow an AudioContext to start from a user gesture ----------
  const audio = createCarAudio({ tunnels: FREEWAY_TUNNELS, overpasses: world.crossings, lapLength: track.length });
  const audioState = createAudioStateTracker();
  // The desktop app may play at any time. A controller does not count as a click, so with one alone
  // waiting for a click would leave the game silent there.
  const needsGesture = !navigator.userAgent.includes('Electron');
  const startAudio = () => {
    // Too early, the browser would refuse and say so in the console; Esc, say, does not count.
    if (ui.mode === 'loading' || (needsGesture && navigator.userActivation?.hasBeenActive === false)) return;
    audio.start();
    window.removeEventListener('keydown', startAudio, true);
    window.removeEventListener('pointerdown', startAudio, true);
  };
  // In the capture phase, because the menus keep their keys to themselves.
  window.addEventListener('keydown', startAudio, true);
  window.addEventListener('pointerdown', startAudio, true);

  // Recreated (not resized) on every size change: resizing a target whose depth texture has
  // already been sampled leaves the old depth storage attached and the framebuffer incomplete.
  let sceneTargets = [createSceneTarget(1, 1), createSceneTarget(1, 1)];
  let currentTargetIndex = 0;

  // ---- The car: simulation, collisions, damage ---------------------------------------------
  const startS = HOUSTON_START;
  const start = track.lanePose(startS);
  const car = createVehicle(start.x, start.z, start.heading);
  let drivenModel = null;
  function fitCockpit(model) {
    cockpit.setCar(model, { label: CAR_MODELS[model].label, redline: carSpec(model).redline });
    windscreen.setCar(...cockpit.glass());
  }
  /** Shows a garage car and gives the simulation, and through it the sound and HUD, its machinery. */
  async function selectCar(model) {
    // First, so that a cockpit that fails to load leaves the car on show as it was.
    await cockpit.load(model);
    await carModel.setModel(model);
    // Another car may have been picked while this one loaded.
    if (ui.model !== model) return;
    const spec = carSpec(model);
    setVehicleSpec(car, spec);
    fitCockpit(model);
    if (model === drivenModel) return;
    // The next car out of the garage is a sound one.
    drivenModel = model;
    clearDamage();
    ui.showDamage(damage.report());
  }
  let traffic=createTraffic(track,startS,true,session);
  const fleet = await createFleet(probe, track);
  const exhaust = createExhaust();
  carModel.group.add(exhaust.group);
  const spray = createSpray();
  carModel.group.add(spray.group);
  fleet.update(traffic.update(0,car));
  scene.add(fleet.group);
  const parkedCars = createParkedCars(world.parkedCars, fleet.simplest, probe);
  scene.add(parkedCars.group);

  let rollDistance = 0;
  const collision = createCollision({ track, extraColliders: world.colliders });
  const damage = createDamage({ isElectric: () => Boolean(car.spec.electric) });
  car.modifiers = damage.modifiers();

  // ---- Sizing and quality -------------------------------------------------------------------
  const size = { displayWidth: 0, displayHeight: 0, renderWidth: 0, renderHeight: 0, scale: 1, mirrorScale: 0 };
  // Device-pixel size of the canvas, kept current through resizes and pixel-ratio changes; any
  // change also redraws a converged (no longer rendering) parked image at the new size.
  const canvasSize = createCanvasSizeTracker(canvas, MAX_PIXEL_RATIO, () => {
    invalidated = true;
  });
  let tierKey = ui.settings.quality;
  let motionBlurAmount = 1;
  // Eases the boost screen effect in and out instead of snapping it on.
  const boostEffect = createBoostEnvelope();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  chase.setSteady(reducedMotion.matches);
  reducedMotion.addEventListener('change', () => chase.setSteady(reducedMotion.matches));
  // Rain the camera sees (none under a tunnel roof) and how far it streams at the screen with speed.
  let rainFall = 0;
  let rainRush = 0;
  let pixelBudget = null;
  let smoothedFrameMs = 16.7;

  /** How many pixels of the scene to draw on a screen of that size, with the quality of this moment. */
  function pixelsToDraw(screen) {
    const largest = largestBudget(QUALITY_TIERS[tierKey], screen.width * screen.height);
    if (pixelBudget?.largest !== largest) pixelBudget = new PixelBudget(largest);
    return pixelBudget.pixels;
  }

  /** Returns true when anything was reallocated (the accumulated image is then stale). */
  function applySizes() {
    const screen = canvasSize.size();
    const drawn = pixelsToDraw(screen);
    const { width: displayWidth, height: displayHeight } = shrinkToPixels(screen, shownPixels(QUALITY_TIERS[tierKey], drawn));
    let changed = false;
    if (displayWidth !== size.displayWidth || displayHeight !== size.displayHeight) {
      size.displayWidth = displayWidth;
      size.displayHeight = displayHeight;
      renderer.setSize(displayWidth, displayHeight, false);
      taa.setSize(displayWidth, displayHeight);
      post.setSize(displayWidth, displayHeight);
      camera.aspect = displayWidth / displayHeight;
      changed = true;
    }
    const scale = Math.sqrt(drawn / (displayWidth * displayHeight));
    const renderWidth = Math.max(1, Math.round(displayWidth * scale));
    const renderHeight = Math.max(1, Math.round(displayHeight * scale));
    if (renderWidth !== size.renderWidth || renderHeight !== size.renderHeight) {
      size.renderWidth = renderWidth;
      size.renderHeight = renderHeight;
      for (const target of sceneTargets) {
        target.depthTexture.dispose();
        target.dispose();
      }
      sceneTargets = [createSceneTarget(renderWidth, renderHeight), createSceneTarget(renderWidth, renderHeight)];
      taa.reset();
      changed = true;
    }
    size.scale = scale;
    sharedUniforms.uPixelScale.value = scale;
    // No-op unless the size changed (render size, tier or how wet the road is).
    size.mirrorScale = mirrorScale(tierKey, Math.max(sharedUniforms.uWetness.value, PUDDLE_WETNESS * sharedUniforms.uPuddles.value));
    mirror.setSize(size.renderWidth * size.mirrorScale, size.renderHeight * size.mirrorScale);
    road.showMirror(size.mirrorScale > 0);
    return changed;
  }

  // ---- Car placement ------------------------------------------------------------------------
  const carGround = { slope: 0, bank: 0, height: undefined, tarmacGrip: 1, wetness: 0 };
  // The body hangs from a pivot above the chassis. bodyFrame is the body's own frame with the
  // pivot height taken back out, so offsets in car space (rigid cameras, TAA) stay valid.
  const bodyPivot = carModel.group.getObjectByName('carBodyPivot');
  const unpivot = new THREE.Matrix4().makeTranslation(0, -BODY_PIVOT_HEIGHT, 0);
  const bodyFrame = new THREE.Matrix4();
  const bodyFrameInverse = new THREE.Matrix4();
  const bodyFramePrevious = new THREE.Matrix4();
  const rearView = createRearView(renderer);
  const cockpit = createCockpit({ bodyMatrix: bodyFrame, rearTexture: rearView.texture });
  cockpit.setEnvMap(probe.texture, probe);
  carModel.setRearView(rearView.texture);
  music.subscribe(cockpit.setMusic);
  const windscreen = createWindscreen(renderer, fullscreen, { bodyMatrix: bodyFrame });
  const navigation = createNavigation(track);
  const driverEye = new THREE.Vector3();
  const driverHead = createDriverHead(MOUNTS.helmet);
  let seated = false;

  /** Prepares car and camera for the view from the driver's seat, or from outside. */
  function setSeated(next) {
    if (next === seated) return;
    seated = next;
    ui.setSeated(next);
    cockpit.group.visible = next;
    if (!next) windscreen.leave();
    carModel.setInside(next);
    camera.near = next ? CABIN_NEAR : CAMERA_NEAR;
    taa.reset();
  }

  function placeCar() {
    const forwardX = Math.sin(car.heading);
    const forwardZ = Math.cos(car.heading);
    // The car's left (+x in its own frame) in world space.
    const leftX = forwardZ;
    const leftZ = -forwardX;
    const h = terrain.heightAt;
    const front = h(car.x + forwardX * WHEELBASE_HALF, car.z + forwardZ * WHEELBASE_HALF);
    const back = h(car.x - forwardX * WHEELBASE_HALF, car.z - forwardZ * WHEELBASE_HALF);
    const left = h(car.x + leftX * TRACK_HALF, car.z + leftZ * TRACK_HALF);
    const right = h(car.x - leftX * TRACK_HALF, car.z - leftZ * TRACK_HALF);
    const ground = Math.max((front + back + left + right) * 0.25, h(car.x, car.z));

    // Road attitude under the wheels feeds the next vehicle step (gravity on slopes and banking).
    carGround.slope = Math.atan2(front - back, WHEELBASE_HALF * 2);
    carGround.bank = Math.atan2(left - right, TRACK_HALF * 2);
    // Its change over time loads the tyres in compressions and lightens them over crests.
    carGround.height = ground;
    carGround.wetness = sharedUniforms.uRain.value;
    // Collisions tell a road deck overhead from the one under the car by this height.
    car.y = ground;

    // The chassis follows the ground; the body moves on its springs relative to it.
    const group = carModel.group;
    group.position.set(car.x, ground, car.z);
    // Euler YXZ: yaw first, then pitch about the car's own x axis, then roll about its z axis.
    // A positive x rotation tips the nose down, hence the minus sign for a raised front.
    group.rotation.set(-carGround.slope, car.heading, carGround.bank, 'YXZ');
    carModel.setBodyPose(car.body);
    carModel.setWheelCompression(car.wheelCompression);
    carModel.setWheels(car.steerAngle, rollDistance);
    group.updateMatrixWorld(true);
    // Shaders use the chassis for the car's contact shadow on the road.
    nearestLamps(lamps, car, sharedUniforms.uStreetLamps.value);
    nearestLamps(bridgeLamps, car, sharedUniforms.uBridgeLamps.value, TRAFFIC_RANGE);
    sharedUniforms.uCarMatrixInv.value.copy(group.matrixWorld).invert();
    bodyFrame.multiplyMatrices(bodyPivot.matrixWorld, unpivot);
    bodyFrameInverse.copy(bodyFrame).invert();
  }

  function carPose() {
    return { x: car.x, y: carModel.group.position.y, z: car.z, heading: car.heading, matrix: bodyFrame, eye: cockpit.eye(), open: !windscreen.isThere(), vehicle: car };
  }

  function probePosition() {
    return { x: car.x, y: carModel.group.position.y + PROBE_HEIGHT, z: car.z };
  }

  /** Puts the car at rest in the right-hand lane at arc length s; damage is kept. */
  function placeOnRoad(s, lateral, speed = 0) {
    const pose = track.lanePose(s, lateral);
    resetVehicle(car, pose.x, pose.z, pose.heading, speed);
    input.reset();
    collision.reset();
    sparks.reset();
    wreck.clearRoad();
    placeCar();
    bodyFramePrevious.copy(bodyFrame);
    chase.snap();
    vegetation.forceUpdate();
    forest.forceUpdate();
    probe.renderAll(scene, probePosition());
    taa.reset();
  }

  const run = createRun();
  let bestRuns = loadRuns();
  ui.setBestRuns(bestRuns);

  /** Contact, recovery or leaving for the menu ends the scored run and files it on the board. */
  function endRun() {
    traffic.crash();
    const summary = run.finish();
    if (!summary) return;
    const isBest = summary.points > (bestRuns[0]?.points ?? 0);
    bestRuns = rankRuns(bestRuns, [summary]);
    saveRuns(bestRuns);
    ui.setBestRuns(bestRuns);
    ui.showRun(summary, isBest);
  }

  /** Returns whether there was anything to repair. */
  function repairCar() {
    const wasDamaged = damage.report().length > 0;
    clearDamage();
    ui.showDamage(damage.report());
    return wasDamaged;
  }

  function resetToRoad() {
    const s = track.project(car.x, car.z).s;
    placeOnRoad(s, traffic.recoveryPose(s), RECOVERY_SPEED);
    // Rejoining is the recovery from a wreck, so it also fixes the car (the run already ends).
    ui.toast(repairCar() ? 'Back on the freeway · car repaired' : 'Back on the freeway');
    endRun();
    placeWaitingTraffic();
  }

  // ---- Per-pass statistics for the HUD -----------------------------------------------------
  const passStats = new Map();
  function measurePass(name, targetSize, draw) {
    renderer.info.reset();
    const rendered = draw();
    if (rendered !== false) {
      passStats.set(name, {
        name,
        size: targetSize,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
      });
    }
    return rendered;
  }

  // Anything that invalidates the converged image restarts the parked accumulation.
  let invalidated = true;
  // The dashboard shows the song, so a parked view of it is drawn anew.
  music.subscribe(() => {
    if (seated) invalidated = true;
  });
  let glass = [];
  const glassLight = new THREE.Vector3();

  function setTier(key) {
    if (!QUALITY_TIERS[key]) return;
    tierKey = key;
    pixelBudget = null;
    if (probe.setSize(PROBE_SIZE_BY_TIER[key])) {
      carModel.setEnvMap(probe.texture, probe);
      friendCars.setEnvMap(probe.texture, probe);
      cockpit.setEnvMap(probe.texture, probe);
      fleet.setEnvMap(probe.texture, probe);
      parkedCars.setEnvMap(probe.texture, probe);
      probe.renderAll(scene, probePosition());
    }
    ui.setSetting('quality', key);
    invalidated = true;
  }

  // ---- Session: menus, settings, lap timing, damage read-outs --------------------------------
  const lapTimer = createLapTimer(track.length);
  // Race clock: advances only while driving, so pausing never costs lap time.
  let raceTime = 0;
  let showcaseTime = 0;

  function updateDrivingUi(dt, s) {
    raceTime += dt;
    lapTimer.update((s - startS + track.length) % track.length, raceTime);
    const events = damage.takeEvents();
    if (events.length) {
      const report = damage.report();
      ui.showDamage(report, events);
      carModel.setDamage(report);
      if (events.some(({ type }) => type === 'wrecked')) ui.toast('Car wrecked · R or B puts you back and repairs it');
    }
    ui.updateHud({
      speed: car.speed,
      rpm: car.rpm,
      gear: car.gear,
      gears: car.spec.gears,
      power: car.spec.electric ? powerShare(car) : null,
      shiftEvent: car.shiftEvent,
      idleRpm: car.idleRpm,
      redline: car.redline,
      maxRpm: car.maxRpm,
      score:traffic.score(),
      boost: car.boostCharge,
      section: track.sectionAt(s).kind,
      bend: upcomingBend(track, s, car.speed),
      lap: lapTimer.state(raceTime),
    });
  }

  /** The title and the garage show the car from close by; the other menus keep the view of the road. */
  const isShowcase = () => ui.mode === 'title' || (ui.mode !== 'driving' && ui.screen === 'garage');
  let showcaseShown = false;

  /** Draws the traffic where it stands while time does not pass. */
  function placeWaitingTraffic() {
    const vehicles = [...traffic.update(0, car, rooms.active ? rooms.seconds() : null), ...friends];
    showcaseShown = isShowcase();
    fleet.update(showcaseShown ? outsideShowcase(vehicles, car) : vehicles);
  }

  function applyShowcaseCamera() {
    const pose = showcaseCameraPose({
      screen: ui.screen === 'garage' ? 'garage' : 'title',
      time: showcaseTime,
      car: { x: car.x, y: carModel.group.position.y, z: car.z, heading: car.heading },
      view: ui.garageView,
      groundAt: terrain.heightAt,
    });
    camera.up.set(0, 1, 0);
    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    camera.lookAt(pose.target.x, pose.target.y, pose.target.z);
    const narrow = innerWidth <= 860;
    const garage = ui.screen === 'garage';
    const stacked = narrow && (garage || innerWidth < 620);
    // Keep the parked car inside the free area above the editor on small screens.
    camera.fov = Math.max(42, THREE.MathUtils.radToDeg(2 * Math.atan((stacked ? .41 : .51) / camera.aspect)));
    if (stacked) {
      camera.lookAt(car.x, car.y + .55, car.z);
      camera.setViewOffset(innerWidth, innerHeight, 0, innerHeight * (garage ? .31 : .23), innerWidth, innerHeight);
    } else if (camera.view?.enabled) camera.clearViewOffset();
  }

  function applySettings(settings) {
    if (settings.quality !== tierKey) setTier(settings.quality);
    motionBlurAmount = settings.motionBlur ? 1 : 0;
    chase.setBaseFov(settings.fov);
    // On unless switched off: settings saved before there was a switch do not have it.
    chase.setLean(settings.steerLean !== false);
    audio.setVolume({ master: settings.masterVolume, engine: settings.engineVolume, effects: settings.effectsVolume, menu: settings.menuVolume });
    music.setMasterVolume(settings.masterVolume);
    invalidated = true;
  }

  function startDriving(rolling) {
    startAudio();
    audio.resume();
    if (rolling) {
      const s = track.project(car.x, car.z).s;
      placeOnRoad(s, traffic.recoveryPose(s), 50 * .44704);
      placeWaitingTraffic();
    }
    input.reset();
    chase.snap();
  }

  function clearDamage() {
    damage.repair();
    damage.takeEvents();
    carModel.setDamage(damage.report());
    wreck.repair();
    // The body stands up again on mended tyres, even while the game is paused.
    placeCar();
    invalidated = true;
  }

  function repairCar() {
    if (!damage.report().length) return;
    clearDamage();
    lapTimer.addPenalty(REPAIR_PENALTY_SECONDS);
    ui.showDamage(damage.report());
    ui.toast(`Car repaired · +${REPAIR_PENALTY_SECONDS} s`);
  }

  function quitToMenu() {
    // A fresh start: back to the line with a clean car and no lap history.
    clearDamage();
    endRun();
    car.boostActive = false;
    exhaust.update(false, 0, ui.model);
    boostEffect.update(false, 0, Infinity);
    traffic=createTraffic(track,startS,true,session);
    lapTimer.reset();
    raceTime = 0;
    placeOnRoad(startS);
    placeWaitingTraffic();
  }

  function uiModeChanged(mode) {
    // Silence the game in menus; the render loop keeps running behind them.
    if (mode === 'driving') {
      camera.clearViewOffset();
      input.reset();
      // The B that closed the menu must not rejoin and repair as well.
      input.takePressed();
      chase.snap();
    }
    else {
      audio.suspend();
      // Driving skips cars behind the camera; menu cameras look around, so bring them back.
      placeWaitingTraffic();
    }
    invalidated = true;
  }

  carModel.setLivery(ui.livery);
  applySettings(ui.settings);


  // ---- Matrices kept across frames --------------------------------------------------------
  const viewProj = new THREE.Matrix4();
  const prevViewProj = new THREE.Matrix4();
  const invViewProj = new THREE.Matrix4();
  const invViewProjJittered = new THREE.Matrix4();
  const sunClip = new THREE.Vector4();
  const sunUv = new THREE.Vector2();
  const lastCameraPosition = new THREE.Vector3();
  const lastCameraQuaternion = new THREE.Quaternion();

  // ---- Initial state ------------------------------------------------------------------------
  applySizes();
  placeCar();
  bodyFramePrevious.copy(bodyFrame);
  chase.update(carPose(), 0);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  prevViewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  vegetation.update(car.x, car.z, Math.sin(car.heading), Math.cos(car.heading));
  forest.update(car.x, car.z, Math.sin(car.heading), Math.cos(car.heading));
  probe.renderAll(scene, probePosition());

  let frameIndex = 0;
  let lastNow = performance.now();
  let fps = 60;
  let settledSeconds = 0;
  let parked = false;
  let accumulated = 0;
  // Set only by the ?debug test hook to drive the car from a script.
  let controlsOverride = null;
  // While a test script steps the clock, real animation frames must not move the simulation.
  let scriptedClock = false;

  function cycleCamera() {
    const name = chase.cycleMode();
    ui.toast(VIEW_NAMES[name], { about: 'camera' });
    invalidated = true;
  }

  function handlePressedKeys() {
    for (const code of input.takePressed()) {
      if (code === 'KeyR') resetToRoad();
      else if (code === 'KeyT') catchUp();
      else if (code === 'KeyC') cycleCamera();
      else if (code === 'KeyH') ui.toggleHud();
      else if (code.startsWith('Digit')) setTier(TIER_KEYS[Number(code.slice(5)) - 1]);
      if (code !== 'KeyH') invalidated = true;
    }
  }

  function sunScreenPosition() {
    const sunDir = sharedUniforms.uSunDir.value;
    sunClip.set(
      camera.position.x + sunDir.x * 1000,
      camera.position.y + sunDir.y * 1000,
      camera.position.z + sunDir.z * 1000,
      1,
    ).applyMatrix4(viewProj);
    if (sunClip.w <= 0) return 0;
    const ndcX = sunClip.x / sunClip.w;
    const ndcY = sunClip.y / sunClip.w;
    sunUv.set(ndcX * 0.5 + 0.5, ndcY * 0.5 + 0.5);
    // Shafts fade out as the sun leaves the frame instead of switching off at the edge.
    const outside = Math.max(Math.abs(ndcX), Math.abs(ndcY)) - 1;
    return THREE.MathUtils.clamp(1 - outside / 0.4, 0, 1);
  }

  /** One simulation step while driving: physics, collisions, damage, car visuals, sound, HUD. */
  function simulate(dt) {
    const controls = controlsOverride ? controlsOverride(car) : input.controls(dt, car.speed);
    const grip = terrain.surfaceGripAt(car.x, car.z);
    stepVehicle(car, controls, dt, grip, carGround);
    const limit = terrain.extent - CAR_WORLD_LIMIT;
    if (Math.abs(car.x) > limit || Math.abs(car.z) > limit) {
      car.x = THREE.MathUtils.clamp(car.x, -limit, limit);
      car.z = THREE.MathUtils.clamp(car.z, -limit, limit);
      car.speed *= 0.5;
    }
    let impactSpeed = 0;
    let scrapeSpeed = 0;
    const previousPass = traffic.lastPass;
    const moving = traffic.update(dt, car, rooms.active ? rooms.seconds() : null, isTogether());
    // The rear-view mirror shows the cars behind the camera too.
    fleet.update([...moving, ...friends], seated ? null : camera);
    run.update(dt, car.speed, traffic.score());
    const impacts = collision.step(car, dt, moving.filter(vehicle => vehicle.kind === 'traffic'));
    for (const impact of impacts) {
      if (traffic.score().points) ownCrashes++;
      endRun();
      if (impact.other) {
        traffic.knock(impact.other, impact);
        rooms.sendKnock(impact.other.id, impact.other.knocked);
      }
      damage.applyImpact(impact);
      sparks.emit(impact, car, dt);
      impactSpeed = Math.max(impactSpeed, impact.speed);
      scrapeSpeed = Math.max(scrapeSpeed, impact.slideSpeed ?? 0);
    }
    input.rumble(impactSpeed, scrapeSpeed, Math.max(...car.wheelSlip));
    const pass = traffic.lastPass;
    if (pass && pass !== previousPass) {
      audio.passBy(pass.side, pass.kind, pass.model);
      // A pass at arm's length is felt: the wake rocks the camera and buzzes the pad.
      if (pass.kind === 'Near miss') {
        chase.jolt(NEAR_MISS_JOLT);
        input.pulse(0.45, 120);
      }
    }
    sparks.update(dt, size.renderHeight);
    damage.update(dt);
    car.modifiers = damage.modifiers();
    rollDistance += car.speed * dt;
    placeCar();
    for (const impact of impacts) wreck.hit(impact, car);
    wreck.update(dt, car, damage, size.renderHeight);
    exhaust.update(car.boostActive, raceTime, ui.model);
    audio.setBoost(car.boostActive, Boolean(car.spec.electric));
    boostEffect.update(car.boostActive, car.speed, dt);

    const tunnelFactor = tunnel.tunnelFactorAt(car.x, car.y + 1, car.z);
    rainFall = sharedUniforms.uRain.value * (1 - tunnelFactor);
    rainRush = Math.min(1, Math.max(0, (Math.abs(car.speed) - 6) / 30));
    spray.update(sharedUniforms.uWetness.value, car.speed, raceTime);
    carModel.setLights({
      brake: car.brake,
      reverse: car.gear === -1 ? 1 : 0,
      headlights: Math.max(DRL_LEVEL, tunnelFactor, sharedUniforms.uNight.value),
    });
    const along = track.project(car.x, car.z).s;
    audio.update(
      audioState.update(car, controls, {
        grip,
        along,
        tunnel: tunnelFactor,
        rain: sharedUniforms.uRain.value,
        wipers: Math.abs(windscreen.motion.pace),
        impact: Math.min(1, impactSpeed / IMPACT_FULL_SPEED),
        scrape: scrapeSpeed,
        // Without a windscreen the driver hears the wind and the engine as the camera behind the helmet does.
        view: seated && !windscreen.isThere() ? 'onboard' : chase.modeName(),
      }),
      dt,
    );
    updateDrivingUi(dt, along);
  }

  function frame(now) {
    requestAnimationFrame(frame);
    if (!scriptedClock) tick(now);
  }

  function tick(now) {
    const frameMs = now - lastNow;
    const dt = Math.min(Math.max(frameMs / 1000, 0), 1 / 20);
    lastNow = now;
    if (frameMs > 0) fps += (1000 / frameMs - fps) * 0.1;
    smoothedFrameMs += (frameMs - smoothedFrameMs) * 0.1;

    // Menus freeze the simulation; scripted ?debug steps always simulate.
    const paused = ui.isPaused() && !scriptedClock;
    updateFriends(dt, paused);
    if (paused && rooms.active) {
      placeWaitingTraffic();
      invalidated = true;
    }
    if (paused) input.takePressed();
    else handlePressedKeys();

    if (!paused) {
      simulate(dt);
      chase.update(carPose(), dt);
      setSeated(VIEWS_FROM_INSIDE.has(chase.modeName()));
      carModel.setDriver(chase.modeName() !== 'cockpit', driverHead.update(car, 0, 0, dt, reducedMotion.matches));
      if (seated && windscreen.isThere()) windscreen.update(dt, { rain: rainFall, speed: Math.abs(car.speed) }, tierKey === 'low');
    } else if (isShowcase()) {
      showcaseTime += dt;
      setSeated(false);
      driverHead.reset();
      carModel.setDriver(true, driverHead.update({}, 0, 0, 0));
      applyShowcaseCamera();
    }
    if (paused && isShowcase() !== showcaseShown) {
      placeWaitingTraffic();
      invalidated = true;
    }
    camera.updateMatrixWorld();
    ui.placeFriendTags(friends, camera);
    const handSetExposure = baseExposure * sectionExposure.update(camera.position, dt) * tunnel.update(camera.position, dt);
    // The metered eye adaptation partly evens out what the hand-set exposure leaves too dark or bright.
    const { x, y, z } = camera.position;
    const daylight = 1 - tunnel.tunnelFactorAt(x, y, z);
    sharedUniforms.uExposure.value = handSetExposure * post.autoExposure.update(dt, camera.position, handSetExposure, daylight);

    const nextGlass = ui.updateGlass(dt);
    if (nextGlass !== glass) {
      glass = nextGlass;
      invalidated = true;
    }

    // ---- Parked detection ----
    const cameraMoved =
      camera.position.distanceToSquared(lastCameraPosition) > 1e-8 ||
      1 - Math.abs(camera.quaternion.dot(lastCameraQuaternion)) > 1e-10;
    lastCameraPosition.copy(camera.position);
    lastCameraQuaternion.copy(camera.quaternion);
    if (cameraMoved || invalidated) settledSeconds = 0;
    else settledSeconds += dt;

    const wantParked = paused &&
      Math.abs(car.speed) < PARKED_SPEED && !input.isDriving() && settledSeconds >= PARK_SETTLE_SECONDS;
    if (wantParked && !parked) accumulated = ACCUMULATION_START;
    parked = wantParked;

    if (!parked) pixelBudget?.update(frameMs);
    // Reallocated targets hold nothing worth accumulating: start the parked wait over.
    if (applySizes() && parked) {
      parked = false;
      settledSeconds = 0;
    }
    invalidated = false;

    const converged = parked && accumulated >= ACCUMULATION_TARGET;
    if (!converged) {
      renderFrame(dt);
      frameIndex++;
    }

    const plants = vegetation.instanceCounts();
    ui.updateStats(now, {
      fps,
      cpuMs: smoothedFrameMs,
      gpuMs: gpuTimer.lastMs,
      renderWidth: size.renderWidth,
      renderHeight: size.renderHeight,
      displayWidth: size.displayWidth,
      displayHeight: size.displayHeight,
      scale: size.scale,
      cameraMode: chase.modeName(),
      treesVisible: plants.visible,
      treesTotal: plants.scattered,
      forest: forest.instanceCounts(),
      parked,
      accumulated: Math.min(accumulated, ACCUMULATION_TARGET),
      accumulationTarget: ACCUMULATION_TARGET,
      speed: car.speed,
      passes: [...passStats.values()],
    });
  }

  function renderFrame(dt) {
    gpuTimer.begin();
    // Frozen time while parked keeps animated detail (clouds, ripples, sky dither) identical
    // between accumulated samples.
    if (!parked) sharedUniforms.uTime.value += dt;
    carModel.group.updateMatrixWorld();
    friendCars.updateMatrices();
    fleet.group.updateMatrixWorld();
    world.prepareView(camera.position);

    camera.updateProjectionMatrix();
    viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    invViewProj.copy(viewProj).invert();
    parkedCars.update(camera);

    if (!parked) {
      const forwardX = Math.sin(car.heading);
      const forwardZ = Math.cos(car.heading);
      vegetation.update(car.x, car.z, forwardX, forwardZ);
      forest.update(car.x, car.z, forwardX, forwardZ);
      measurePass('shadow tile', '2048²', () =>
        shadows.update(scene, car.x + forwardX * SHADOW_FOCUS_AHEAD, car.z + forwardZ * SHADOW_FOCUS_AHEAD, dt, car.y),
      );
      measurePass('probe face', `${probe.getSize()}²`, () => probe.update(scene, probePosition()));
      if (seated) {
        driverEye.copy(camera.position).applyMatrix4(bodyFrameInverse);
        cockpit.update(car, driverEye, sharedUniforms.uNight.value, sharedUniforms.uExposure.value, navigation.guide(car), ui.units, dt);
        measurePass('rear mirror', rearView.size, () => rearView.update(scene, bodyFrame));
      }
      if (size.mirrorScale > 0) {
        measurePass('mirror', `${Math.round(size.renderWidth * size.mirrorScale)}x${Math.round(size.renderHeight * size.mirrorScale)}`, () =>
          // Reflect about the road under the car: the track is not flat.
          mirror.render(scene, camera, car.y, sharedUniforms.uWetness.value >= DRY_WETNESS),
        );
      }
    }

    // Sub-pixel jitter at render resolution, applied after the mirror used the clean projection.
    const jitter = parked ? JITTER_PARKED[accumulated % JITTER_PARKED.length] : JITTER_DRIVING[frameIndex % JITTER_DRIVING.length];
    camera.projectionMatrix.elements[8] += (jitter[0] * 2) / size.renderWidth;
    camera.projectionMatrix.elements[9] += (jitter[1] * 2) / size.renderHeight;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    invViewProjJittered.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).invert();

    const sceneTarget = sceneTargets[currentTargetIndex];
    const previousTarget = sceneTargets[1 - currentTargetIndex];
    measurePass('main', `${size.renderWidth}x${size.renderHeight}`, () => {
      renderer.setRenderTarget(sceneTarget);
      renderer.autoClear = true;
      renderer.render(scene, camera);
    });

    const historyWeight = parked ? accumulated / (accumulated + 1) : 0.9;
    let resolved;
    measurePass('taa', `${size.displayWidth}x${size.displayHeight}`, () => {
      resolved = taa.resolve({
        colorTexture: sceneTarget.texture,
        depthTexture: sceneTarget.depthTexture,
        prevDepthTexture: previousTarget.depthTexture,
        renderWidth: size.renderWidth,
        renderHeight: size.renderHeight,
        invViewProjJittered,
        viewProjUnjittered: viewProj,
        prevViewProjUnjittered: prevViewProj,
        // Car pixels are mostly body, which moves on its springs: reproject them with it.
        carMatrixInv: bodyFrameInverse,
        prevCarMatrix: bodyFramePrevious,
        near: camera.near,
        far: camera.far,
        historyWeight,
        clamp: !parked,
        reset: false,
      });
    });

    const sunVisible = sunScreenPosition();
    measurePass('post', `${size.displayWidth}x${size.displayHeight}`, () =>
      post.render({
        scene,
        low: tierKey === 'low',
        colorTexture: resolved,
        depthTexture: sceneTarget.depthTexture,
        camera,
        invViewProj,
        prevViewProj,
        sunUv,
        sunVisible,
        time: sharedUniforms.uTime.value,
        motionBlur: parked ? 0 : motionBlurAmount,
        dt,
        grain: GRAIN_AMOUNT,
        boost: parked ? null : { ...boostEffect, still: reducedMotion.matches, electric: Boolean(car.spec.electric) },
        fromSeat: seated && chase.modeName() !== 'onboard',
        throughGlass: seated && windscreen.isThere() ? ((picture) => windscreen.render({
          ...picture,
          depth: sceneTarget.depthTexture,
          viewProj,
          near: camera.near,
          far: camera.far,
          eye: driverEye,
          screenLight: cockpit.screenLight,
          width: size.displayWidth,
          height: size.displayHeight,
          low: tierKey === 'low',
        })) : null,
        rain: seated && windscreen.isThere() ? rainFall * RAIN_PAST_GLASS : rainFall,
        rainRush: parked ? 0 : rainRush,
        meterSync: scriptedClock,
      }),
    );
    // The sun or moon glints on the rims: they turn a little with the view, but light comes from above.
    glassLight.copy(sharedUniforms.uSunDir.value).transformDirection(camera.matrixWorldInverse).setY(0.9);
    glassLayer.render(glass, size, glassLight, ui.shade);
    gpuTimer.end();

    if (parked) accumulated++;
    prevViewProj.copy(viewProj);
    bodyFramePrevious.copy(bodyFrame);
    currentTargetIndex = 1 - currentTargetIndex;
  }

  // Test hook: advances the simulation and renders without requestAnimationFrame, which a
  // background tab never fires. Only exposed when the page is opened with ?debug.
  const debugMode = new URLSearchParams(location.search).has('debug');
  if (debugMode) {
    window.__drive = {
      step(frames = 1, frameMs = 1000 / 60, controls = null) {
        scriptedClock = true;
        controlsOverride = controls;
        for (let i = 0; i < frames; i++) tick(lastNow + frameMs);
        controlsOverride = null;
      },
      resume() {
        scriptedClock = false;
        lastNow = performance.now();
      },
      setMotionBlur(amount) {
        motionBlurAmount = amount;
      },
      // Draws this share of the screen's width and height (null: as many pixels as the computer manages),
      // so that costs compare at one resolution.
      pinScale(scale) {
        const screen = canvasSize.size();
        pixelsToDraw(screen);
        pixelBudget.update = scale == null ? PixelBudget.prototype.update : () => {};
        if (scale != null) pixelBudget.pixels = Math.min(scale * scale * screen.width * screen.height, pixelBudget.largest);
      },
      // Puts the car in the right lane at arc length s, for checking each section of the lap.
      teleport: placeOnRoad,
      state: () => ({ car: { ...car }, parked, accumulated, size: { ...size }, passes: [...passStats.values()] }),
      ui,
      rooms,
      track,
      world,
      collision,
      damage,
      wreck,
      audio,
      carModel, get traffic(){return traffic;}, fleet,
      renderer,
      scene,
      camera,
      shadows,
      gpuTimer,
      post,
      taa,
      mirror,
      probe,
    };
  }

  ui.setLoadingProgress(0.75, 'Loading car');
  await carModel.ready;
  wreck.prepare();
  carModel.body.add(cockpit.group, windscreen.wipers);
  bodyPivot.add(carModel.lamps);
  await selectCar(ui.model).catch((error) => {
    console.warn('Could not load saved car', error);
    fitCockpit(carModel.shownModel);
  });
  // Prepare every shader now. One that first came into view while driving would freeze that frame:
  // the last line makes three.js do its first-use checks here too, which wait for the GPU.
  renderer.setRenderTarget(sceneTargets[0]);
  await renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(null);
  for (const program of renderer.info.programs) program.getUniforms();
  ui.setLoadingProgress(1, 'Ready');
  // ?debug skips the menus so scripted checks and screenshots start on the road.
  ui.finishLoading(debugMode ? null : 'title');
  requestAnimationFrame(frame);
}

main().catch((error) => {
  console.error(error);
  const label = document.querySelector('#loading .ui-loading-label');
  document.getElementById('loading')?.classList.add('is-error');
  if (label) label.textContent = `Failed to start: ${error.message}`;
});
