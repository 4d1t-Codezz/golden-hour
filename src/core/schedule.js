/** Fires once every `step` metres of travel, so work is tied to distance driven rather than to frames. */
export class TravelTrigger {
  constructor(step) {
    this.step = step;
    this.lastX = 0;
    this.lastZ = 0;
    this.pending = true;
  }

  force() {
    this.pending = true;
  }

  update(x, z) {
    const moved = Math.hypot(x - this.lastX, z - this.lastZ) >= this.step;
    if (!this.pending && !moved) return false;
    this.pending = false;
    this.lastX = x;
    this.lastZ = z;
    return true;
  }
}

/** Round-robin over cube map faces: the reflection probe refreshes one face per frame. */
export class CubeFaceCycler {
  constructor() {
    this.face = -1;
  }

  next() {
    this.face = (this.face + 1) % 6;
    return this.face;
  }
}
