// Camera poses for the menus: a slow orbit around the parked car behind the title menu, and a
// close three-quarter "studio" view in the garage that the player turns by dragging. Pure maths
// so main.js only copies the result onto its camera.

// frameShift (metres, + = car further left on screen) keeps the car clear of the menus on the left.
const TITLE = { radius: 7.4, height: 1.7, lookHeight: 0.55, startAngle: 2.64, speed: 0.043, frameShift: -1.7 };
const GARAGE = { radius: 7.1, height: 1.35, lookHeight: 0.5, startAngle: 0.75, frameShift: -1.5 };
const MIN_CLEARANCE = 0.6;
// Metres around the car that other vehicles leave free: the widest circle of either camera and the length of a truck.
const FREE_RADIUS = 16;

/** The `vehicles` that do not stand between a menu camera and the car. */
export function outsideShowcase(vehicles, car) {
  return vehicles.filter(({ x, z }) => Math.hypot(x - car.x, z - car.z) > FREE_RADIUS);
}

/**
 * @param {object} p
 * @param {'title'|'garage'} p.screen
 * @param {number} p.time seconds, drives the title orbit
 * @param {{x:number,y:number,z:number,heading:number}} p.car ground position and heading
 * @param {{yaw:number,pitch:number,zoom:number}} [p.view] garage drag offsets
 * @param {(x:number,z:number)=>number} [p.groundAt] keeps the camera above the terrain
 * @returns {{position:{x,y,z}, target:{x,y,z}}}
 */
export function showcaseCameraPose({ screen, time, car, view = { yaw: 0, pitch: 0, zoom: 1 }, groundAt }) {
  const garage = screen === 'garage';
  const spec = garage ? GARAGE : TITLE;
  const radius = spec.radius * (garage ? view.zoom : 1);
  // Angle measured from the car's nose, so 0 looks at the front of the car.
  const angle = spec.startAngle + (garage ? view.yaw : time * spec.speed);
  const around = car.heading + angle;
  const x = car.x + Math.sin(around) * radius;
  const z = car.z + Math.cos(around) * radius;
  let y = car.y + spec.height + (garage ? Math.sin(view.pitch) * radius : 0);
  if (groundAt) y = Math.max(y, groundAt(x, z) + MIN_CLEARANCE);

  const target = { x: car.x, y: car.y + spec.lookHeight, z: car.z };
  // Shift the aim point sideways along the camera's right vector (forward x up, with forward
  // pointing from the camera to the car).
  const forwardX = car.x - x;
  const forwardZ = car.z - z;
  const length = Math.hypot(forwardX, forwardZ) || 1;
  const shift = spec.frameShift * (garage ? view.zoom : 1);
  target.x += (-forwardZ / length) * shift;
  target.z += (forwardX / length) * shift;
  return { position: { x, y, z }, target };
}
