// The cars of friends in a room, each in full: the model, paint and lamps they drive with. Such a car is
// heavy, so only the nearest few are drawn this way; the fleet draws the others as simple coupes.
import { createExhaust } from '../render/exhaust.js';
import { createCar } from './car.js';

// A friend becomes a full car at this distance (m) and a simple one again a little further away.
const DETAILED_WITHIN = 90;
const SIMPLE_BEYOND = 110;
const MAX_LEAN = 0.05;

/** Numbers that tell whether the paint or the car changed, without comparing them every frame. */
const lookOf = ({ car, livery }) => JSON.stringify([car, livery]);

/** model: the scene of the default car, shared by all. probe: what their paint reflects. */
export function createFriendCars({ model, probe, scene }) {
  const cars = new Map();

  function build(friend) {
    const car = createCar({ model });
    const flames = createExhaust();
    car.group.add(flames.group);
    car.setEnvMap(probe.texture, probe);
    car.group.visible = false;
    const entry = { car, flames, look: '', isReady: false, isNear: false, rolled: 0, age: 0 };
    cars.set(friend.id, entry);
    car.ready.then(() => car.group.getObjectByName('carBodyPivot').add(car.lamps)).catch((error) => console.warn('A friend’s car could not be built', error));
    scene.add(car.group);
    return entry;
  }

  function dress(entry, friend) {
    const look = lookOf(friend);
    if (entry.look === look) return;
    entry.look = look;
    entry.isReady = false;
    entry.car.setLivery(friend.livery);
    entry.car.ready
      .then(() => entry.car.setModel(friend.car))
      .then(() => {
        if (entry.look === look) entry.isReady = true;
      })
      .catch((error) => console.warn('A friend’s car could not load', error));
  }

  function remove(id) {
    const { car } = cars.get(id);
    cars.delete(id);
    scene.remove(car.group);
    // The textures belong to models that other cars share.
    car.group.traverse(({ geometry, material }) => {
      geometry?.dispose();
      material?.dispose();
    });
  }

  function place(entry, friend, dt, headlights) {
    const { car, flames } = entry;
    entry.rolled += friend.speed * dt;
    entry.age += dt;
    car.group.position.set(friend.x, friend.y, friend.z);
    car.group.rotation.set(friend.pitch, friend.heading, friend.bank, 'YXZ');
    // Their springs are not sent: the body leans as a car's does in such a bend.
    const lean = Math.min(MAX_LEAN, Math.max(-MAX_LEAN, (friend.turn * friend.speed) / 250));
    car.setBodyPose({ roll: lean, pitch: friend.braking ? -0.012 : 0 });
    car.setWheels(friend.steer, entry.rolled);
    car.setLights({ brake: Number(friend.braking), reverse: Number(friend.speed < -0.5), headlights });
    flames.update(friend.boosting, entry.age, friend.car);
  }

  return {
    /**
     * Places the cars of `friends` (rooms.js, with their `distance`), at most `limit` of them in full.
     * Returns the ids of those.
     */
    update(friends, { dt, headlights, limit }) {
      const shown = new Set();
      for (const id of cars.keys()) if (!friends.some((friend) => friend.id === id)) cars.get(id).car.group.visible = false;
      for (const friend of [...friends].sort((a, b) => a.distance - b.distance).slice(0, limit)) {
        const known = cars.get(friend.id);
        if (friend.distance > (known?.isNear ? SIMPLE_BEYOND : DETAILED_WITHIN)) continue;
        const entry = known ?? build(friend);
        dress(entry, friend);
        if (!entry.isReady) continue;
        place(entry, friend, dt, headlights);
        shown.add(friend.id);
      }
      for (const [id, entry] of cars) {
        entry.isNear = shown.has(id);
        entry.car.group.visible = entry.isNear;
      }
      return shown;
    },
    updateMatrices() {
      for (const { car } of cars.values()) if (car.group.visible) car.group.updateMatrixWorld();
    },
    /** Frees the cars of everyone who has left: `people` are the ids still in the room. */
    keep(people) {
      for (const id of [...cars.keys()]) if (!people.includes(id)) remove(id);
    },
    setEnvMap(texture, next) {
      for (const { car } of cars.values()) car.setEnvMap(texture, next);
    },
  };
}
