import * as THREE from 'three';
import { createDebris } from '../render/debris.js';
import { createSmoke } from '../render/smoke.js';
import { CAR_MODELS } from './carModels.js';
import { reachesCabin } from './cockpitFits.js';
import { LAYER, sharedUniforms } from '../render/sharedLighting.js';
import { PART, TRACK_HALF, WHEELBASE_HALF } from './car.js';
import { createBodyDamage, strikeFrom, DENT_SPEED } from './bodyDamage.js';

/**
 * What the player sees of a crash: bent and scratched bodywork, cracked glass, parts that hang off or
 * fly away, burst tyres, and the steam, smoke and splinters that go with them. How badly the car
 * drives afterwards is damage.js's business.
 */

// Closing speeds (m/s) from which a hit breaks things off. Slower than the first pair of numbers a
// part comes loose and drags along, faster it is gone at once.
const MIRROR_SPEED = 3.5;
const BUMPER_SPEED = 6.5;
const TORN_OFF_SPEED = 11;
const SECOND_PIECE_SPEED = 13;
const BONNET_SPEED = 13;
const WING_SPEED = 13;
const GLASS_SPEED = 7;
const WINDOW_SPEED = 9;
// Two contacts closer together than this (seconds) are one blow.
const BLOW_SECONDS = 0.14;
const SCRATCH_SECONDS = 0.18;
// A tyre this badly damaged (damage.js) has burst.
const BURST_SEVERITY = 0.6;
// Glass and lamp covers never come off in one piece.
const SHATTERS = new Set(['glass', 'lens']);
// What a car with both headlamps smashed still throws ahead, or the player could not drive on at night.
const MIN_BEAM = 0.2;
const HEADLAMPS = new Set([PART.LAMP, PART.HEADLIGHT_HOUSING, PART.DRL]);
const TAIL_LAMPS = new Set([PART.TAIL_LIGHT, PART.BRAKE_LIGHT, PART.TAIL_BRAKE_LIGHT]);
// How long a part drags along before it falls off, and the speed below which it holds on.
const HANG_SECONDS = 5;
const HANG_SPEED = 9;
const CABIN_PARTS = new Set([PART.INTERIOR, PART.SEAT, PART.CAGE]);
const MATERIAL_KIND = { carPaint: 'paint', carPrint: 'paint', carGlass: 'glass', carLens: 'lens' };

const scratch = { at: new THREE.Vector3(), velocity: new THREE.Vector3(), quaternion: new THREE.Quaternion(), matrix: new THREE.Matrix4() };

/** How loose a front, rear or side part gets in a hit: 'off', 'hanging' or null for still in place. */
export function partFate(speed) {
  if (speed >= TORN_OFF_SPEED) return 'off';
  return speed >= BUMPER_SPEED ? 'hanging' : null;
}

export function createWreck({ carModel, sparks, groundAt, random = Math.random }) {
  const bodywork = createBodyDamage({ kindOf: (mesh) => MATERIAL_KIND[mesh.material.name] ?? 'trim', isCabin: (part) => CABIN_PARTS.has(part) });
  const debris = createDebris({ groundAt });
  const smoke = createSmoke();
  const group = new THREE.Group();
  group.name = 'wreck';
  group.add(debris.group, smoke.mesh);
  // Loose parts move with the body, on their own hinges.
  const hanging = new THREE.Group();
  hanging.name = 'hangingParts';
  hanging.position.copy(carModel.body.position);
  carModel.body.parent.add(hanging);
  const loose = [];
  // Pieces wear their own version of the car's materials. A hidden speck of each lets the start-up
  // compile them, or the first crash would freeze the picture.
  const specks = new THREE.Group();
  specks.visible = false;
  group.add(specks);
  // Parts that can only come off once.
  const gone = new Set();
  let sinceBlow = Infinity;
  let sinceScratch = Infinity;
  let smokeDue = 0;

  const worldVelocity = (car, at, out) => {
    // The car's own motion at that point, its spin included.
    const spin = car.yawRate ?? 0;
    return out.set(car.vx - spin * (at.z - car.z), 0, car.vz + spin * (at.x - car.x));
  };

  /** Turns what bodyDamage tore off into one object around its own middle. */
  function assemble(pieces, materialOf) {
    const box = new THREE.Box3();
    for (const { geometry } of pieces) {
      geometry.computeBoundingBox();
      box.union(geometry.boundingBox);
    }
    const centre = box.getCenter(new THREE.Vector3());
    const object = new THREE.Group();
    for (const { mesh, geometry } of pieces) {
      // Lamp covers break to splinters.
      if (SHATTERS.has(MATERIAL_KIND[mesh.material.name])) continue;
      const part = new THREE.Mesh(geometry, materialOf(mesh.material));
      part.position.copy(centre).negate();
      object.add(part);
    }
    const half = box.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    // Bounding boxes of curved panels are far thicker than the panels lie.
    const thin = Math.min(half.x, half.y, half.z) === half.x ? 'x' : half.y < half.z ? 'y' : 'z';
    half[thin] = Math.min(half[thin], 0.08);
    return { object, centre, half };
  }

  function throwOff(part, car, strike) {
    const { object, centre, half } = part;
    const position = centre.clone().applyMatrix4(carModel.body.matrixWorld);
    const quaternion = new THREE.Quaternion().setFromRotationMatrix(carModel.body.matrixWorld).multiply(object.quaternion);
    const velocity = worldVelocity(car, position, new THREE.Vector3());
    // Off the face that was hit, up, and out to the side it sat on.
    const out = new THREE.Vector3(centre.x * 1.4 - (strike?.nx ?? 0) * 1.5, 0, strike ? -strike.nz * 1.2 : 0).applyQuaternion(quaternion);
    const force = Math.min(1.6, 0.5 + (strike?.speed ?? 4) / 16);
    velocity.multiplyScalar(0.75 + 0.2 * random()).addScaledVector(out, force);
    velocity.y += (0.8 + 2 * random()) * force;
    for (const mesh of object.children) mesh.material = carModel.looseMaterial(mesh.userData.material);
    debris.throwPiece({
      object,
      half,
      position,
      quaternion,
      velocity,
      spin: new THREE.Vector3((random() - 0.5) * 14, (random() - 0.5) * 9, (random() - 0.5) * 14).multiplyScalar(force),
    });
  }

  /** Tears a region off; `fate` 'hanging' leaves it dangling from its inner end. */
  function breakOff(name, inside, fate, car, strike, options) {
    if (!fate || gone.has(name)) return;
    const pieces = bodywork.tear(carModel.bodyMeshes(), inside, options);
    if (!pieces) return;
    gone.add(name);
    const part = assemble(pieces, (material) => material);
    for (const mesh of part.object.children) {
      mesh.userData.material = mesh.material;
      mesh.layers.enable(LAYER.MIRROR);
    }
    if (fate === 'off') {
      throwOff(part, car, strike);
      return;
    }
    // The hinge: the end nearer the middle of the car, at the top.
    const { centre, half } = part;
    const long = half.x > half.z ? 'x' : 'z';
    const end = (Math.sign(centre[long]) || 1) * -half[long];
    part.hinge = new THREE.Vector3(centre.x + (long === 'x' ? end : 0), centre.y + half.y * 0.6, centre.z + (long === 'z' ? end : 0));
    part.long = long;
    part.side = -Math.sign(end);
    // It hangs until its far end touches the road.
    part.reach = Math.asin(Math.min(0.5, Math.max(0.05, centre.y - half.y - 0.03) / (2 * half[long])));
    part.age = 0;
    part.holds = HANG_SECONDS * (0.7 + 0.8 * random());
    hanging.add(part.object);
    loose.push(part);
  }

  function swing(part, dt, car) {
    part.age += dt;
    const speed = Math.abs(car.speed);
    const flutter = Math.min(1, speed / 25) * 0.05 * (Math.sin(part.age * 31) + Math.sin(part.age * 19.3));
    const angle = part.side * (part.reach * (1 - Math.exp(-part.age * 7) * Math.cos(part.age * 16)) - Math.abs(flutter));
    const { object, hinge, centre } = part;
    if (part.long === 'x') object.rotation.set(0, 0, -angle);
    else object.rotation.set(angle, 0, 0);
    object.position.copy(centre).sub(hinge).applyEuler(object.rotation).add(hinge);
    if (speed > 5) {
      // The end that drags along the road.
      const tip = scratch.at.set(0, -part.half.y, 0);
      tip[part.long] = part.side * part.half[part.long];
      object.localToWorld(tip);
      sparks.emit({ pointX: tip.x, pointZ: tip.z, normalX: 0, normalZ: 0, slideSpeed: speed * 0.35, speed: 0, height: 0.04 }, car, dt);
    }
  }

  const jagged = (a, b) => 0.045 * Math.sin(a * 17) + 0.03 * Math.sin(b * 31 + 1);

  /** Which parts a blow takes, by where it landed. */
  function breakParts(strike, car) {
    const { x: atX, z: atZ, nx, nz, speed, side } = strike;
    const entry = CAR_MODELS[carModel.shownModel];
    const fate = partFate(speed);
    if (side !== 'side') {
      const end = side === 'front' ? 1 : -1;
      const reach = extentAlong(end);
      const bumper = (middle, name) =>
        breakOff(
          name,
          (x, y, z) => reach - z * end > 0.8 ? -1 : jagged(x + y, z) + Math.min(0.5 - reach + z * end, 0.6 - y, 0.52 - Math.abs(x - middle)),
          fate,
          car,
          strike,
          { inward: [0, 0, -end * 0.05] },
        );
      const middle = Math.max(-0.55, Math.min(0.55, atX || (random() < 0.5 ? -0.5 : 0.5)));
      bumper(middle, `${side}${middle > 0 ? 'Left' : 'Right'}`);
      if (speed > SECOND_PIECE_SPEED) bumper(-Math.sign(middle) * 0.55, `${side}${middle > 0 ? 'Right' : 'Left'}`);
      if (side === 'front' && speed > BONNET_SPEED) {
        breakOff('bonnet', (x, y, z, up) => Math.min(0.3 * (up - 0.35), y - 0.45, z - 1.05, reach - 0.3 - z, 0.62 + 0.3 * jagged(z, z) - Math.abs(x)), 'off', car, strike, { inward: [0, -0.06, 0] });
      }
      if (side === 'rear' && speed > WING_SPEED && entry.wing) {
        const [bottom, front] = entry.wing;
        breakOff('wing', (x, y, z) => Math.min(y - bottom, front - z), 'off', car, strike, { whole: true });
      }
    } else {
      const flank = -Math.sign(nx);
      breakOff(
        `sill${flank}`,
        (x, y, z) => x * flank < 0.6 ? -1 : 0.5 * jagged(z, y) + Math.min(x * flank - 0.72, 0.36 - y, 0.7 - Math.abs(z - atZ), WHEELBASE_HALF - 0.36 - Math.abs(z)),
        fate,
        car,
        strike,
        { inward: [-flank * 0.04, 0, 0] },
      );
    }
    // A mirror goes with anything that reaches it: a blow to its flank, or a hard one to that corner.
    const flank = Math.sign(atX) || 1;
    const nearMirror = side === 'side' ? Math.abs(atZ) < 2.4 : speed > TORN_OFF_SPEED && Math.abs(atX) > 0.3;
    if (entry.mirror && speed > MIRROR_SPEED && nearMirror) {
      const [out, bottom, back, front] = entry.mirror;
      breakOff(`mirror${flank}`, (x, y, z) => Math.min(x * flank - out, y - bottom, z - back, front - z), 'off', car, strike, { whole: true });
    }
  }

  /** How far the bodywork reaches forward (end 1) or back (end -1). */
  function extentAlong(end) {
    let extent = 0;
    for (const mesh of carModel.bodyMeshes()) {
      if (MATERIAL_KIND[mesh.material.name] !== 'paint') continue;
      const { array } = mesh.geometry.attributes.position;
      for (let i = 0; i < array.length; i += 3) extent = Math.max(extent, array[i + 2] * end);
    }
    return extent;
  }

  function scatter(strike, car, depth) {
    const at = scratch.at.set(strike.x, 0.6, strike.z).applyMatrix4(carModel.body.matrixWorld);
    const velocity = worldVelocity(car, at, scratch.velocity);
    const many = Math.min(1, strike.speed / 20);
    if (strike.speed > BUMPER_SPEED) debris.splinter('plastic', Math.round(50 * many), at, velocity, 0.7, random);
    if (strike.speed > GLASS_SPEED) {
      if (strike.side !== 'side') debris.splinter(strike.side === 'front' ? 'lamp' : 'tail', Math.round(45 * many), at, velocity, 0.9, random);
      debris.splinter('glass', Math.round(70 * many), at.setY(at.y + 0.3), velocity, 0.9, random);
    }
    for (let i = 0; i < Math.round(10 * Math.min(1, depth / 0.2)); i++) smoke.puff('dust', at, velocity.clone().multiplyScalar(0.4), 0.7, random);
  }

  /** Lamps shine as far as they survived: the beams on the road, and what shows of the lamps themselves. */
  function breakLamps(meshes) {
    const [front, rear] = [[HEADLAMPS, 1], [TAIL_LAMPS, -1]].map(([parts, end]) =>
      [1, -1].map((side) => bodywork.wholeness(meshes, (part, x, z) => parts.has(part) && z * end > 1 && x * side > 0.2)));
    sharedUniforms.uHeadlamps.value.fromArray(front.map((whole) => MIN_BEAM + (1 - MIN_BEAM) * whole));
    carModel.setLampsWhole({ front, rear });
  }

  /** Shows one contact of collision.step(). */
  function hit(impact, car) {
    const strike = strikeFrom(impact);
    carModel.body.updateWorldMatrix(true, false);
    const meshes = carModel.bodyMeshes();
    if (!meshes.length) return;
    if (strike.speed >= DENT_SPEED && sinceBlow > BLOW_SECONDS) {
      sinceBlow = 0;
      sinceScratch = 0;
      const depth = bodywork.dent(meshes, strike, WHEELBASE_HALF);
      bodywork.scratch(meshes, strike);
      if (strike.speed > GLASS_SPEED) bodywork.crack(meshes, strike, 0.35 + 0.1 * strike.speed, strike.side === 'side' && strike.speed > WINDOW_SPEED ? 0.055 * strike.speed : 0);
      // The next hard blow finishes off what was only hanging on.
      if (strike.speed > BUMPER_SPEED) while (loose.length) letGo(loose.pop(), car, strike);
      breakParts(strike, car);
      breakLamps(meshes);
      scatter(strike, car, depth);
      publish();
    } else if (sinceScratch > SCRATCH_SECONDS && (strike.slide > 1.5 || strike.speed > 0.5)) {
      sinceScratch = 0;
      bodywork.scratch(meshes, strike);
      publish();
    }
  }

  /** From the driver's seat a piece is lost from sight once it flies through the windscreen. */
  function showPieces() {
    const fit = carModel.seatFit;
    if (fit && debris.pieces.length) carModel.body.updateWorldMatrix(true, false);
    for (const { object, half } of debris.pieces) {
      if (fit) {
        scratch.matrix.copy(carModel.body.matrixWorld).invert().multiply(object.matrixWorld).decompose(scratch.at, scratch.quaternion, scratch.velocity);
      }
      object.visible = !(fit && reachesCabin(fit, scratch.at, scratch.quaternion, half));
    }
  }

  /** Shows what the bodywork went through, from outside and from the driver's seat. */
  function publish() {
    bodywork.publish();
    carModel.bodyChanged();
  }

  function letGo(part, car, strike) {
    hanging.remove(part.object);
    // It leaves from where it hung.
    part.centre = part.object.position.clone();
    throwOff(part, car, strike);
  }

  function burst(dt, car, damage) {
    ['FL', 'FR', 'RL', 'RR'].forEach((corner, i) => {
      if (damage.severity(`tyre${corner}`) < BURST_SEVERITY) return;
      const name = `tyre${i}`;
      const side = i % 2 ? -1 : 1;
      const end = i < 2 ? 1 : -1;
      const at = scratch.at.set(side * TRACK_HALF, 0.05, end * WHEELBASE_HALF).applyMatrix4(carModel.group.matrixWorld);
      if (!gone.has(name)) {
        gone.add(name);
        carModel.burstTyre(i);
        debris.splinter('plastic', 40, at, worldVelocity(car, at, scratch.velocity), 0.4, random);
      }
      // The rim runs on the road.
      const speed = Math.abs(car.speed);
      if (speed > 4) sparks.emit({ pointX: at.x, pointZ: at.z, normalX: 0, normalZ: 0, slideSpeed: speed * 0.4, speed: 0, height: 0.03 }, car, dt);
    });
  }

  /** Steam from the radiators behind the nose, dark smoke once the engine has had it. */
  function fume(dt, car, damage) {
    const leak = damage.coolantLeak;
    const smoking = damage.engineDead ? 1 : damage.wrecked ? 0.5 : 0;
    if (!leak && !smoking) return;
    smokeDue += dt * (10 * leak + 8 * smoking);
    while (smokeDue >= 1) {
      smokeDue--;
      const dark = random() * (leak + smoking) < smoking;
      const at = scratch.at.set((random() - 0.5) * 0.9, 0.72, 1.55 + 0.3 * random()).applyMatrix4(carModel.group.matrixWorld);
      const velocity = worldVelocity(car, at, scratch.velocity).multiplyScalar(0.85);
      velocity.y = 1.2 + random();
      smoke.puff(dark ? 'smoke' : 'steam', at, velocity, 0.5 + 0.5 * (dark ? smoking : leak), random);
    }
  }

  return {
    group,
    hit,
    debris,
    bodywork,
    loose,
    /** Once per simulated frame, after the car has been placed. */
    update(dt, car, damage, viewportHeight) {
      sinceBlow += dt;
      sinceScratch += dt;
      for (let i = loose.length - 1; i >= 0; i--) {
        const part = loose[i];
        swing(part, dt, car);
        if (part.age > part.holds && Math.abs(car.speed) > HANG_SPEED) letGo(loose.splice(i, 1)[0], car, null);
      }
      if (bodywork.damaged) {
        carModel.body.updateWorldMatrix(true, false);
        burst(dt, car, damage);
        fume(dt, car, damage);
      }
      debris.update(dt, car, viewportHeight);
      showPieces();
      smoke.update(dt);
    },
    /** Readies the materials of loose pieces; call once the car has loaded, before shaders compile. */
    prepare() {
      const materials = new Set();
      carModel.body.traverse(({ material }) => material && !SHATTERS.has(MATERIAL_KIND[material.name]) && materials.add(material));
      for (const material of materials) {
        const speck = new THREE.Mesh(new THREE.BufferGeometry(), carModel.looseMaterial(material));
        specks.add(speck);
      }
    },
    /** Forgets what lies about, for a car that is put down elsewhere. */
    clearRoad() {
      debris.clear();
      smoke.clear();
    },
    /** The car as it left the garage; what it lost stays on the road. */
    repair() {
      bodywork.repair();
      carModel.bodyChanged();
      carModel.mendTyres();
      for (const part of loose.splice(0)) {
        hanging.remove(part.object);
        for (const mesh of part.object.children) mesh.geometry.dispose();
      }
      gone.clear();
      smoke.clear();
      sharedUniforms.uHeadlamps.value.set(1, 1);
      carModel.setLampsWhole();
      smokeDue = 0;
      sinceBlow = sinceScratch = Infinity;
    },
  };
}
