import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDamage, severityLabel } from '../src/game/damage.js';

const kmh = (value) => value / 3.6;

// A head-on hit: both front corners touch, so the merged contact sits on the nose centre and the
// wall pushes the car straight back.
const frontal = (speedKmh, kind = 'wall') => ({
  speed: kmh(speedKmh),
  normalX: 0,
  normalZ: -1,
  localX: 0,
  localZ: 2.28,
  heading: 0,
  kind,
});

// The car (heading 0, so its right is world -x) is struck on its left flank at the front wheel:
// the obstacle pushes it towards its right, world -x.
const leftFrontSideHit = (speedKmh) => ({
  speed: kmh(speedKmh),
  normalX: -1,
  normalZ: 0,
  localX: -0.95,
  localZ: 1.23,
  heading: 0,
  kind: 'guardrail',
});

const byZone = (report, zone) => report.filter((entry) => entry.zone === zone);

test('a pristine car has neutral modifiers and an empty report', () => {
  const damage = createDamage();
  const mods = damage.modifiers();
  assert.equal(mods.powerScale, 1);
  assert.deepEqual(mods.gripScale, [1, 1, 1, 1]);
  assert.equal(mods.steerPull, 0);
  assert.equal(mods.maxSpeedScale, 1);
  assert.equal(mods.brakeScale, 1);
  assert.deepEqual(damage.report(), []);
  assert.equal(damage.totalSeverity, 0);
});

test('a low-speed scrape leaves only minor cosmetic damage', () => {
  const damage = createDamage();
  damage.applyImpact({ ...leftFrontSideHit(8), localZ: 0 });
  const report = damage.report();
  assert.ok(report.length > 0, 'the scrape is recorded');
  for (const entry of report) {
    assert.equal(severityLabel(entry.severity), 'Minor');
    assert.match(entry.zone, /^body/, `${entry.zone} should be a cosmetic body panel`);
  }
  const mods = damage.modifiers();
  assert.equal(mods.powerScale, 1);
  assert.deepEqual(mods.gripScale, [1, 1, 1, 1]);
  assert.equal(mods.steerPull, 0);
});

test('a 60 km/h frontal hit damages the front and costs power', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(60));
  const front = byZone(damage.report(), 'front');
  assert.equal(front.length, 1);
  assert.ok(front[0].severity >= 0.5, `front severity ${front[0].severity}`);
  assert.match(front[0].detail, /37 mph/);
  assert.ok(damage.modifiers().powerScale < 0.95);
  // A symmetric hit must not make the car pull to one side.
  assert.ok(Math.abs(damage.modifiers().steerPull) < 1e-9);
});

test('a leaking radiator overheats the engine over time', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(70));
  const before = damage.modifiers().powerScale;
  for (let i = 0; i < 60 * 60; i++) damage.update(1 / 60);
  assert.ok(damage.modifiers().powerScale < before);
  assert.ok(damage.report().some((entry) => /overheat/i.test(entry.detail)));
});

test('a hard side hit on a wheel makes the car pull towards that side', () => {
  const left = createDamage();
  left.applyImpact(leftFrontSideHit(45));
  assert.ok(left.modifiers().steerPull < -0.01, 'pulls left (negative steer)');
  const suspension = byZone(left.report(), 'suspensionFL');
  assert.equal(suspension.length, 1);
  assert.match(suspension[0].title, /Front-left/);
  assert.match(suspension[0].detail, /pulls left/);
  assert.ok(left.modifiers().gripScale[0] < left.modifiers().gripScale[1]);

  const right = createDamage();
  right.applyImpact({ ...leftFrontSideHit(45), normalX: 1, localX: 0.95 });
  assert.ok(right.modifiers().steerPull > 0.01, 'pulls right (positive steer)');
});

test('a big frontal crash damages the engine and sets the misfire flag', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(110));
  assert.ok(byZone(damage.report(), 'engine').length === 1);
  assert.equal(damage.modifiers().misfire, true);
  assert.equal(damage.misfire, true);
});

test('repeated hits accumulate with diminishing returns and never exceed 1', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(50));
  const first = byZone(damage.report(), 'front')[0].severity;
  damage.applyImpact(frontal(50));
  const second = byZone(damage.report(), 'front')[0].severity;
  assert.ok(second > first);
  assert.ok(second - first < first, 'the second identical hit adds less than the first');
  for (let i = 0; i < 50; i++) damage.applyImpact(frontal(200));
  for (const entry of damage.report()) assert.ok(entry.severity <= 1);
});

test('modifiers stay within sane bounds even for a wrecked car', () => {
  const damage = createDamage();
  const hits = [frontal(250), { ...frontal(250), normalZ: 1, localZ: -2.28 }, leftFrontSideHit(250)];
  for (const corner of [[-0.95, 1.23], [0.95, 1.23], [-0.95, -1.23], [0.95, -1.23]]) {
    hits.push({ ...leftFrontSideHit(250), localX: corner[0], localZ: corner[1], normalX: Math.sign(corner[0]) });
  }
  for (let i = 0; i < 10; i++) for (const hit of hits) damage.applyImpact(hit);
  for (let i = 0; i < 600; i++) damage.update(1);
  const mods = damage.modifiers();
  assert.ok(mods.powerScale >= 0 && mods.powerScale <= 1);
  assert.ok(mods.maxSpeedScale >= 0.2 && mods.maxSpeedScale <= 1);
  assert.ok(mods.brakeScale >= 0.4 && mods.brakeScale <= 1);
  assert.ok(Math.abs(mods.steerPull) <= 0.25);
  for (const grip of mods.gripScale) assert.ok(grip >= 0.3 && grip <= 1);
  assert.ok(damage.totalSeverity > 0.5 && damage.totalSeverity <= 1);
});

test('repair() clears all damage', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(110));
  damage.applyImpact(leftFrontSideHit(60));
  for (let i = 0; i < 60; i++) damage.update(1);
  damage.repair();
  assert.deepEqual(damage.report(), []);
  assert.equal(damage.totalSeverity, 0);
  assert.equal(damage.modifiers().powerScale, 1);
  assert.equal(damage.misfire, false);
});

test('every report entry is complete and labelled', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(90));
  damage.applyImpact(leftFrontSideHit(55));
  const report = damage.report();
  assert.ok(report.length >= 3);
  const ids = new Set();
  for (const entry of report) {
    for (const key of ['id', 'zone', 'title', 'detail', 'fix', 'label']) {
      assert.equal(typeof entry[key], 'string', `${key} on ${entry.zone}`);
      assert.ok(entry[key].length > 0);
    }
    assert.equal(entry.label, severityLabel(entry.severity));
    ids.add(entry.id);
  }
  assert.equal(ids.size, report.length, 'ids are unique');
  // Worst problems first, so a UI can show the top of the list.
  for (let i = 1; i < report.length; i++) assert.ok(report[i - 1].severity >= report[i].severity);
});

test('severity labels follow the four bands', () => {
  assert.equal(severityLabel(0.1), 'Minor');
  assert.equal(severityLabel(0.3), 'Moderate');
  assert.equal(severityLabel(0.6), 'Severe');
  assert.equal(severityLabel(0.9), 'Critical');
});

test('events announce new or worsening damage once, not every scrape', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(60));
  const events = damage.takeEvents();
  assert.ok(events.some((event) => event.type === 'impact'));
  assert.ok(events.some((event) => event.type === 'damage' && event.zone === 'front'));
  assert.deepEqual(damage.takeEvents(), [], 'draining empties the queue');
  // A feather-light touch on the already-damaged nose does not repeat the damage toast.
  damage.applyImpact(frontal(3));
  assert.ok(!damage.takeEvents().some((event) => event.type === 'damage' && event.zone === 'front'));
});

test('a barely touched part never reports a "-0%" effect', () => {
  const damage = createDamage();
  // A 30 km/h side hit on the left front wheel barely reaches the far (right) corner: its
  // suspension is knocked, but by far less than 1% grip.
  damage.applyImpact(leftFrontSideHit(30));
  const report = damage.report();
  assert.ok(report.length > 0);
  for (const entry of report) assert.doesNotMatch(entry.detail, /-0%/, entry.title);
});

test('a medium crash leaves the car drivable, a hard one wrecks it once, until it is repaired', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(50));
  assert.equal(damage.wrecked, false);
  assert.ok(damage.modifiers().powerScale > 0.6);
  damage.takeEvents();
  damage.applyImpact(frontal(95));
  damage.applyImpact(frontal(20));
  assert.equal(damage.wrecked, true);
  assert.equal(damage.takeEvents().filter(({ type }) => type === 'wrecked').length, 1);
  const limping = damage.modifiers();
  assert.ok(limping.powerScale > 0 && limping.powerScale < 0.3);
  assert.ok(limping.maxSpeedScale < 0.45 && limping.brakeScale < 0.75 && limping.misfire);
  damage.repair();
  assert.equal(damage.wrecked, false);
  assert.equal(damage.modifiers().maxSpeedScale, 1);
});

test('a crash at motorway speed into a wall kills the engine', () => {
  const damage = createDamage();
  damage.applyImpact(frontal(140));
  assert.equal(damage.engineDead, true);
  assert.equal(damage.modifiers().powerScale, 0);
  assert.equal(damage.report().find(({ zone }) => zone === 'engine').title, 'Engine dead');
});

test('the report on an electric car speaks of motors, not of an engine and its exhaust', () => {
  const electric = createDamage({ isElectric: () => true });
  const rear = (speedKmh) => ({ ...frontal(speedKmh), normalZ: 1, localZ: -2.1 });
  for (const speed of [50, 70, 90, 110]) {
    electric.applyImpact(frontal(speed));
    electric.applyImpact(rear(speed));
    electric.update(60);
    const text = electric.report().map(({ title, detail }) => `${title} ${detail}`).join(' ');
    assert.match(text, /motor/i);
    assert.doesNotMatch(text, /engine|exhaust|misfir/i);
  }
});
