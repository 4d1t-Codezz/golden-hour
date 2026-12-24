// The garage's cars for render-thumbnails.py: all of them, or only those named.
import { CAR_MODELS } from '../src/world/carModels.js';
import { factoryLivery } from '../src/game/livery.js';

// The 911 is part of the game's start, so carModels.js does not name its file.
const FIRST_CAR = 'porsche_911_gt3_rs.glb';
const wanted = process.argv.slice(2);
const cars = Object.entries(CAR_MODELS).filter(([model]) => !wanted.length || wanted.includes(model));
console.log(JSON.stringify(Object.fromEntries(cars.map(([model, { file = FIRST_CAR }]) => [model, { file, livery: factoryLivery(model) }]))));
