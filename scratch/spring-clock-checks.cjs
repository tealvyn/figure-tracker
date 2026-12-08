const assert = require('node:assert/strict');

let clock = 0;
let sequence = 0;
const frames = new Map();
let changeElasticMode;
const elasticity = { addEventListener(_type, change) { changeElasticMode = change; } };
global.performance = { now: () => clock };
global.requestAnimationFrame = callback => {
  frames.set(++sequence, callback);
  return sequence;
};
global.cancelAnimationFrame = id => frames.delete(id);
global.window = { matchMedia: () => ({ matches: false }), addEventListener() {} };
Object.defineProperty(global, 'localStorage', { value: { getItem: () => null }, configurable: true });
global.document = {
  body: { dataset: {} }, getElementById: id => id === 'sElasticMotion' ? elasticity : null,
  addEventListener() {}, querySelectorAll: () => []
};

function tick(when) {
  clock = when;
  for (const [id, callback] of [...frames]) {
    if (frames.delete(id)) callback(when);
  }
}

async function main() {
  const { createSpring, getElasticProfile, initMotion, scheduleMotionFrame } = await import('../js/animations.js');
  initMotion();
  const rates = [60, 90, 120, 144, 180];
  const soft = getElasticProfile();
  elasticity.value = 'expressive';
  changeElasticMode();
  const expressive = getElasticProfile();
  const physics = [soft, expressive].flatMap(profile =>
    [profile.morph.spring, profile.press, profile.release, profile.lead, profile.trail, profile.popover, profile.rubberBand.spring]);
  const options = { positionTolerance: 1e-10, velocityTolerance: 1e-10 };
  let baseline;
  let error = 0;
  for (const hz of rates) {
    let sample;
    const spring = createSpring((value, velocity) => { sample = [...value, ...velocity]; }, options);
    const start = clock;
    spring.snap(physics.map(() => 0));
    spring.moveTo(physics.map(() => 1), undefined, physics);
    const history = [];
    for (let frame = 1; frame <= hz / 2; frame++) {
      tick(start + frame * 1000 / hz);
      if (frame % (hz / 6) === 0) history.push(...sample);
    }
    if (!baseline) baseline = history;
    else error = Math.max(error, ...history.map((point, index) => Math.abs(point - baseline[index])));
    spring.stop();
    assert.equal(frames.size, 0);
  }
  assert(error < 1e-9, `refresh-rate drift: ${error}`);

  let position, speed, step;
  const spring = createSpring(([p], [v], _, dt) => { position = p; speed = v; step = dt; }, options);
  spring.snap([0]);
  spring.moveTo([1], undefined, [physics[0]]);
  const start = clock;
  tick(start + 1000 / 180);
  assert(Math.abs(step - 1 / 180) < 1e-9);
  assert(position < .005, `first 180 Hz frame moved ${position}`);
  tick(start + 1000 / 90);
  const before = [position, speed];
  spring.moveTo([-1], undefined, [physics[0]]);
  assert.deepEqual([position, speed], before);
  tick(start + 1000 / 90 + 1);
  assert(position > before[0] && speed > 0);
  spring.stop();

  let afterGap;
  for (const milliseconds of [1000 / 60, 90]) {
    const now = clock;
    spring.snap([0]);
    spring.moveTo([1], undefined, [physics[0]]);
    for (let frame = 1; frame <= 7; frame++) tick(now + frame * 1000 / 60);
    const previous = position;
    tick(clock + milliseconds);
    const jump = position - previous;
    if (afterGap == null) afterGap = jump;
    else {
      assert(step <= .027);
      assert(jump > afterGap && jump < afterGap * 1.65);
      console.log(`PASS 90 ms gap: step ${(step * 1000).toFixed(2)} ms, displacement ×${(jump / afterGap).toFixed(2)}`);
    }
    spring.stop();
  }

  const order = [];
  scheduleMotionFrame(() => { order.push('optics'); }, true);
  scheduleMotionFrame(() => { order.push('geometry'); });
  tick(clock + 8);
  assert.deepEqual(order, ['geometry', 'optics']);
  assert.equal(frames.size, 0);
  console.log(`PASS 60/90/120/144/180 Hz, first frame, velocity continuity and shared paint ordering (max drift ${error})`);
}

main().catch(error => { console.error(error); process.exitCode = 1; });
