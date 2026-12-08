const QUALITY_KEY = 'fctMotionQuality';
const ELASTIC_KEY = 'fctElasticMotion';
const QUALITIES = ['off', 'simple', 'full'];
const ELASTIC_MODES = ['off', 'soft', 'expressive'];
const ELASTIC_PROFILES = {
  soft: { press: [300, 31], release: [320, 32], depth: .033, rebound: .006,
    lead: [340, 33], trail: [280, 31], stretch: 9, popover: [280, 30], closePopover: [330, 34],
    morph: { spring: [250, 27], stretch: 6, rebound: 3, leadTime: .013, drag: 4 },
    rubberBand: { limit: 48, resistance: 95, impulse: 230, spring: [245, 31] } },
  expressive: { press: [345, 32], release: [365, 26], depth: .047, rebound: .012,
    lead: [365, 32], trail: [305, 30], stretch: 13, popover: [315, 30], closePopover: [360, 34],
    morph: { spring: [285, 27], stretch: 10, rebound: 6, leadTime: .018, drag: 7 },
    rubberBand: { limit: 78, resistance: 114, impulse: 340, spring: [245, 23] } }
};
const EASING = 'cubic-bezier(.22, 1, .36, 1)';
const DURATIONS = { fast: 140, normal: 240, slow: 700 };

let quality = 'full';
let effectiveQuality = 'off';
let elasticity = 'soft';
let preference;
let initialized = false;
const changeListeners = new Set();
const elasticityListeners = new Set();
const effects = new Map();
const frameJobs = new Map();
let frameId = 0;
let frameTime = null;

export function getMotionQuality() {
  return effectiveQuality;
}

export function onMotionChange(listener) {
  changeListeners.add(listener);
}

export function getElasticProfile() {
  return effectiveQuality === 'off' ? undefined : ELASTIC_PROFILES[elasticity];
}

export function onElasticChange(listener) {
  elasticityListeners.add(listener);
}

function syncElasticMode() {
  document.body.dataset.elastic = getElasticProfile() ? elasticity : 'off';
}

function updateMotionQuality() {
  const next = preference?.matches ? 'off' : quality;
  document.body.dataset.motion = next;
  const select = document.getElementById('sMotionQuality');
  if (select) select.value = quality;
  const note = document.getElementById('motionReducedNote');
  if (note) {
    note.hidden = !preference?.matches || quality === 'off';
    if (note.hidden) select?.removeAttribute('aria-describedby');
    else select?.setAttribute('aria-describedby', note.id);
  }
  if (effectiveQuality === next) return;

  effectiveQuality = next;
  syncElasticMode();
  for (const effect of [...effects.values()]) effect.finish();
  document.querySelectorAll('[data-motion-reveal]').forEach(card => { delete card.dataset.motionReveal; });
  for (const listener of changeListeners) listener(next);
}

export function initMotion() {
  if (initialized) return;
  initialized = true;
  try {
    const saved = localStorage.getItem(QUALITY_KEY);
    if (QUALITIES.includes(saved)) quality = saved;
    const savedElastic = localStorage.getItem(ELASTIC_KEY);
    if (ELASTIC_MODES.includes(savedElastic)) elasticity = savedElastic;
  } catch {}
  preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (preference.addEventListener) preference.addEventListener('change', updateMotionQuality);
  else preference.addListener?.(updateMotionQuality);
  window.addEventListener('blur', finishPopovers);
  document.addEventListener('visibilitychange', () => { if (document.hidden) finishPopovers(); });
  document.getElementById('sMotionQuality')?.addEventListener('change', event => {
    const next = event.currentTarget.value;
    if (!QUALITIES.includes(next)) return;
    quality = next;
    try { localStorage.setItem(QUALITY_KEY, quality); } catch {}
    updateMotionQuality();
  });
  const control = document.getElementById('sElasticMotion');
  if (control) {
    control.value = elasticity;
    control.addEventListener('change', () => {
      if (!ELASTIC_MODES.includes(control.value) || control.value === elasticity) return;
      elasticity = control.value;
      try { localStorage.setItem(ELASTIC_KEY, elasticity); } catch {}
      syncElasticMode();
      finishPopovers();
      for (const listener of elasticityListeners) listener();
    });
  }
  updateMotionQuality();
  syncElasticMode();
}

function motionTokens() {
  return getComputedStyle(document.body);
}

function durationOf(tokens, speed) {
  const value = tokens.getPropertyValue(`--motion-duration-${speed}`).trim();
  const amount = Number.parseFloat(value);
  if (!Number.isFinite(amount)) return DURATIONS[speed];
  return value.endsWith('ms') ? amount : amount * 1000;
}

function runFrame(time) {
  frameId = 0;
  frameTime = time;
  const run = afterGeometry => {
    for (const [job, entry] of [...frameJobs]) {
      if (entry.afterGeometry !== afterGeometry || frameJobs.get(job) !== entry) continue;
      const elapsed = Math.max(0, time - entry.time);
      entry.time = Math.max(time, entry.time);
      // Spend the normal interval in full, then ease towards a 27 ms step after stalls.
      const dt = (elapsed <= 20 ? elapsed : 20 - 7 * Math.expm1(-(elapsed - 20) / 7)) / 1000;
      if (!job(dt, time) && frameJobs.get(job) === entry) frameJobs.delete(job);
    }
  };
  try {
    run(false);
    run(true);
  } finally {
    frameTime = null;
    if (frameJobs.size && !frameId) frameId = requestAnimationFrame(runFrame);
  }
}

export function scheduleMotionFrame(job, afterGeometry = false) {
  if (!frameJobs.has(job)) frameJobs.set(job, { time: frameTime ?? performance.now(), afterGeometry });
  if (!frameId && frameTime === null) frameId = requestAnimationFrame(runFrame);
}

export function cancelMotionFrame(job) {
  frameJobs.delete(job);
  if (frameJobs.size) return;
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
}

// Exact damped spring step for mass 1. The coefficients map displacement and
// velocity at any frame interval without changing how much damping is applied.
function springStep(stiffness, damping, dt) {
  const half = damping / 2;
  const discriminant = half * half - stiffness;
  const decay = Math.exp(-half * dt);
  let c;
  let s;
  if (Math.abs(discriminant) < 1e-8) {
    c = decay;
    s = decay * dt;
  } else {
    const root = Math.sqrt(Math.abs(discriminant));
    if (discriminant < 0) {
      c = decay * Math.cos(root * dt);
      s = decay * Math.sin(root * dt) / root;
    } else {
      const slow = Math.exp((root - half) * dt);
      const fast = Math.exp((-root - half) * dt);
      c = (slow + fast) / 2;
      s = (slow - fast) / (2 * root);
    }
  }
  return [c + half * s, s, -stiffness * s, c - half * s];
}

export function createSpring(update, { positionTolerance = .25, velocityTolerance = 4, allowSimple = false } = {}) {
  let value;
  let goal;
  let velocity;
  let defaultPhysics;
  let tuning;

  function step(dt, time) {
    let previousPhysics;
    let matrix;
    for (let i = 0; i < value.length; i++) {
      const physics = tuning?.[i] || tuning?.[0] || defaultPhysics;
      if (physics !== previousPhysics) matrix = springStep(physics[0], physics[1], dt);
      previousPhysics = physics;
      const displacement = value[i] - goal[i];
      const speed = velocity[i];
      value[i] = goal[i] + matrix[0] * displacement + matrix[1] * speed;
      velocity[i] = matrix[2] * displacement + matrix[3] * speed;
    }
    const moving = value.some((n, i) => (
      Math.abs(n - goal[i]) > (positionTolerance[i] ?? positionTolerance) ||
      Math.abs(velocity[i]) > (velocityTolerance[i] ?? velocityTolerance)
    ));
    if (!moving) {
      value = [...goal];
      velocity.fill(0);
    }
    update(value, velocity, moving, dt, time);
    return moving;
  }

  function snap(target) {
    cancelMotionFrame(step);
    goal = [...target];
    value = [...target];
    velocity = target.map(() => 0);
    update(value, velocity, false, 0, frameTime ?? performance.now());
  }

  return {
    snap,
    moveTo(target, initialVelocity, physics, velocityDelta) {
      if (!value || getMotionQuality() === 'off' || (getMotionQuality() === 'simple' && !allowSimple)) {
        snap(target);
        return;
      }
      if (!initialVelocity && !velocityDelta && target.every((n, i) => n === goal[i])) return;
      if (!defaultPhysics && !physics) {
        const tokens = motionTokens();
        defaultPhysics = [Number(tokens.getPropertyValue('--spring-stiffness')) || 365,
          Number(tokens.getPropertyValue('--spring-damping')) || 32];
      }
      goal = [...target];
      tuning = physics;
      if (initialVelocity) velocity = [...initialVelocity];
      if (velocityDelta) velocity = velocity.map((speed, i) => speed + velocityDelta[i]);
      scheduleMotionFrame(step);
    },
    stop() { cancelMotionFrame(step); }
  };
}

export function animateMotion(element, to, { from, speed = 'normal', onFinish } = {}) {
  const previous = effects.get(element);
  let start = from;
  if (previous) {
    const style = getComputedStyle(element);
    start = Object.fromEntries(Object.keys(to).map(property => [property, style[property]]));
    previous.cancel();
  }
  if (getMotionQuality() === 'off' || typeof element.animate !== 'function') {
    onFinish?.();
    return;
  }
  const tokens = motionTokens();
  const duration = durationOf(tokens, getMotionQuality() === 'simple' ? 'fast' : speed);
  const animation = element.animate([start, to], {
    duration,
    easing: tokens.getPropertyValue('--motion-ease').trim() || EASING,
    fill: 'both'
  });
  const cancel = () => {
    animation.onfinish = null;
    effects.delete(element);
    animation.cancel();
  };
  const finish = () => {
    cancel();
    onFinish?.();
  };
  animation.onfinish = finish;
  effects.set(element, { cancel, finish });
}

export function cancelMotion(element) {
  effects.get(element)?.cancel();
  popoverEffects.get(element)?.cancel();
}

const popoverEffects = new Map();
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const smoothStep = value => value * value * (3 - 2 * value);

function finishPopovers() {
  for (const effect of [...popoverEffects.values()]) effect.finish();
}

// Keep the live content in the surface. The rounded aperture travels from
// the trigger without pulling the content far from its normal scale.
export function animatePopover(surface, opener, visible, onFinish) {
  const profile = getElasticProfile();
  if (!profile || !opener?.isConnected || !surface?.isConnected) return false;
  let effect = popoverEffects.get(surface);
  if (!effect) {
    effects.get(surface)?.cancel();
    const box = surface.getBoundingClientRect();
    const anchor = opener.getBoundingClientRect();
    if (!box.width || !box.height || !anchor.width || !anchor.height) return false;
    const x = clamp(anchor.left + anchor.width / 2 - box.left, 0, box.width);
    const y = clamp(anchor.top + anchor.height / 2 - box.top, 0, box.height);
    const pullX = anchor.left + anchor.width / 2 - box.left - x;
    const pullY = anchor.top + anchor.height / 2 - box.top - y;
    const radius = parseFloat(getComputedStyle(surface).borderTopLeftRadius) || 16;
    const spring = createSpring(([value], _, moving) => {
      if (!surface.isConnected || (!moving && effect.ready)) {
        effect.finish();
        return;
      }
      const progress = clamp((value - .10) / .90, 0, 1);
      const remainder = 1 - smoothStep(progress);
      const pull = remainder;
      const bleed = 2 + 28 * smoothStep(1 - clamp(remainder / .22, 0, 1));
      const clip = [y, box.width - x, box.height - y, x].map(edge =>
        `${edge * remainder - bleed}px`).join(' ');
      surface.style.setProperty('--elastic-clip', `inset(${clip} round ${Math.max(8, radius - radius * .4 * remainder)}px)`);
      surface.style.setProperty('--elastic-popover-opacity', smoothStep(clamp(progress / .75, 0, 1)));
      surface.style.setProperty('--elastic-popover-translate', `${pullX * pull}px ${pullY * pull}px`);
      surface.style.setProperty('--elastic-popover-scale',
        1 - remainder * .004 + Math.min(profile.rebound * .35, Math.max(0, value - 1) * .14));
    }, { positionTolerance: .002, velocityTolerance: .035, allowSimple: true });
    const cancel = () => {
      spring.stop();
      popoverEffects.delete(surface);
      delete surface.dataset.elasticPopover;
      for (const name of ['clip', 'popover-opacity', 'popover-translate', 'popover-scale', 'popover-origin']) {
        surface.style.removeProperty(`--elastic-${name}`);
      }
    };
    effect = { ready: false, spring, cancel, finish() { cancel(); effect.onFinish?.(); } };
    popoverEffects.set(surface, effect);
    surface.style.setProperty('--elastic-popover-origin', `${x}px ${y}px`);
    spring.snap([visible ? .12 : 1]);
    effect.ready = true;
  }
  surface.dataset.elasticPopover = visible ? 'opening' : 'closing';
  effect.onFinish = onFinish;
  effect.spring.moveTo([visible ? 1 : .10], undefined, [visible ? profile.popover : profile.closePopover]);
  return true;
}

onMotionChange(finishPopovers);

const focusOrigins = new WeakMap();
const shown = { opacity: 1, transform: 'none' };
const poses = {
  panel: 'translateY(12px) scale(.985)',
  menu: 'translateY(-5px) scale(.99)',
  fade: 'none'
};

export function isMotionVisible(element) {
  return Boolean(element && element.dataset?.motionPhase !== 'closing' &&
    !element.hidden && element.style?.display !== 'none' && !element.classList?.contains('hidden'));
}

export function setMotionVisible(element, visible, {
  hide = 'display', display = 'flex', panel, preset = 'panel', onHidden, focus, transition, repeat = false, anchor
} = {}) {
  if (!element) return;
  const phase = element.dataset.motionPhase;
  const alreadyVisible = isMotionVisible(element);
  if ((!visible && phase === 'closing') || (visible === alreadyVisible && !(visible && repeat))) return;

  const surface = panel ? element.querySelector(panel) || element : element;
  const pose = getMotionQuality() === 'full' ? poses[preset] : 'none';
  const concealed = { opacity: 0, transform: pose };

  if (visible) {
    if (focus && !alreadyVisible && phase !== 'closing') focusOrigins.set(element, document.activeElement);
    if (hide === 'hidden') element.hidden = false;
    else element.style.display = display;
    element.classList?.remove('hidden');
    if (phase === 'closing' && 'inert' in element) element.inert = false;
    element.removeAttribute?.('aria-hidden');
    element.dataset.motionPhase = 'opening';
    const finish = () => { delete element.dataset.motionPhase; };
    if (transition?.(surface, finish)) cancelMotion(surface);
    else if (alreadyVisible) finish();
    else if (!animatePopover(surface, anchor, true, finish)) animateMotion(surface, shown, { from: concealed, onFinish: finish });
    if (focus && !alreadyVisible) {
      const target = element.querySelector(focus);
      target?.focus?.({ preventScroll: true });
    }
    return;
  }

  if (focus && element.contains?.(document.activeElement)) {
    const origin = focusOrigins.get(element);
    const availableOrigin = origin && origin !== document.body && origin.isConnected &&
      origin.getClientRects().length && !origin.closest('[inert]');
    const target = availableOrigin ? origin : document.getElementById('addItemBtn');
    target?.focus?.({ preventScroll: true });
    if (element.contains(document.activeElement)) document.activeElement.blur?.();
  }
  if ('inert' in element) element.inert = true;
  element.setAttribute?.('aria-hidden', 'true');
  element.dataset.motionPhase = 'closing';
  const finish = () => {
    if (hide === 'hidden') element.hidden = true;
    else element.style.display = 'none';
    if ('inert' in element) element.inert = false;
    delete element.dataset.motionPhase;
    focusOrigins.delete(element);
    onHidden?.();
  };
  if (transition?.(surface, finish)) cancelMotion(surface);
  else if (!animatePopover(surface, anchor, false, finish)) {
    animateMotion(surface, concealed, { from: shown, speed: 'fast', onFinish: finish });
  }
}

export function switchMotionPane(panes, target, previous, animate, direction = 0) {
  const incoming = [...panes].find(pane => pane.id === target);
  const outgoing = [...panes].find(pane => pane.id === previous);
  const canAnimate = animate && incoming && outgoing && incoming !== outgoing &&
    getMotionQuality() !== 'off' && typeof incoming.animate === 'function';
  const distance = getMotionQuality() === 'full' ? Math.sign(direction) * 12 : 0;

  for (const pane of panes) {
    if (pane === incoming || (canAnimate && pane === outgoing)) continue;
    effects.get(pane)?.cancel();
    pane.style.display = 'none';
    pane.inert = false;
    delete pane.dataset.motionPaneExit;
  }

  if (canAnimate && isMotionVisible(outgoing)) {
    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = outgoing;
    outgoing.style.setProperty('--pane-x', `${offsetLeft}px`);
    outgoing.style.setProperty('--pane-y', `${offsetTop}px`);
    outgoing.style.setProperty('--pane-width', `${offsetWidth}px`);
    outgoing.style.setProperty('--pane-height', `${offsetHeight}px`);
    outgoing.dataset.motionPaneExit = '';
    outgoing.inert = true;
    animateMotion(outgoing, { opacity: 0, transform: distance ? `translateX(${-distance}px)` : 'none' }, {
      from: shown,
      speed: 'fast',
      onFinish: () => {
        outgoing.style.display = 'none';
        outgoing.inert = false;
        delete outgoing.dataset.motionPaneExit;
      }
    });
  }

  if (!incoming) return;
  const wasLeaving = 'motionPaneExit' in incoming.dataset;
  incoming.style.display = 'flex';
  incoming.inert = false;
  delete incoming.dataset.motionPaneExit;
  if (canAnimate || wasLeaving) {
    animateMotion(incoming, shown, {
      from: { opacity: 0, transform: distance ? `translateX(${distance}px)` : 'none' }
    });
  }
}

const seenCards = new WeakMap();

export function revealCards(container) {
  if (!container?.getClientRects?.().length || container.closest('[inert]')) return;
  const cards = container.querySelectorAll('.animate-in[data-motion-card]');
  if (!cards.length) return;
  const seen = seenCards.get(container) || new Set();
  let revealed = 0;
  for (const card of cards) {
    const key = card.dataset.motionCard;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    if (revealed >= 12 || getMotionQuality() === 'off') continue;
    card.style.setProperty('--motion-card-delay', `${Math.min(revealed++ * 16, 96)}ms`);
    card.dataset.motionReveal = '';
    card.addEventListener('animationend', () => { delete card.dataset.motionReveal; }, { once: true });
  }
  // Keep keys across filtering and unrelated DOM replacements in the same grid.
  seenCards.set(container, seen);
}
