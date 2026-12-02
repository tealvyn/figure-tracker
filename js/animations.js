const QUALITY_KEY = 'fctMotionQuality';
const ELASTIC_KEY = 'fctElasticMotion';
const QUALITIES = ['off', 'simple', 'full'];
const ELASTIC_MODES = ['off', 'soft', 'expressive'];
const ELASTIC_PROFILES = {
  soft: { press: [465, 29], release: [520, 26], depth: .042, rebound: .023, impulse: 1.75,
    lead: [510, 34], trail: [335, 30], stretch: 16, popover: [410, 27],
    morph: { spring: [365, 25], stretch: 11, rebound: 6, leadTime: .020, drag: 7 } },
  expressive: { press: [510, 28], release: [565, 24], depth: .058, rebound: .034, impulse: 2.15,
    lead: [575, 32], trail: [310, 27], stretch: 23, popover: [450, 24],
    morph: { spring: [390, 23], stretch: 19, rebound: 11, leadTime: .029, drag: 12 } }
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
const frameJobs = new Set();
let frameId = 0;
let frameTime = 0;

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
  const dt = frameTime ? Math.min((time - frameTime) / 1000, .032) : 1 / 60;
  frameTime = time;
  for (const job of [...frameJobs]) {
    if (frameJobs.has(job) && !job(dt)) frameJobs.delete(job);
  }
  if (frameJobs.size && !frameId) frameId = requestAnimationFrame(runFrame);
  if (!frameJobs.size) frameTime = 0;
}

export function scheduleMotionFrame(job) {
  frameJobs.add(job);
  if (!frameId) frameId = requestAnimationFrame(runFrame);
}

export function cancelMotionFrame(job) {
  frameJobs.delete(job);
  if (frameJobs.size) return;
  if (frameId) cancelAnimationFrame(frameId);
  frameId = 0;
  frameTime = 0;
}

export function createSpring(update, { positionTolerance = .25, velocityTolerance = 4, allowSimple = false } = {}) {
  let value;
  let goal;
  let velocity;
  let stiffness;
  let damping;
  let tuning;

  function step(dt) {
    const count = Math.max(1, Math.ceil(dt * 120));
    const slice = dt / count;
    const defaultPhysics = tuning?.[0];
    for (let substep = 0; substep < count; substep++) {
      for (let i = 0; i < value.length; i++) {
        const physics = tuning?.[i] || defaultPhysics;
        const k = physics ? physics[0] : stiffness;
        const d = physics ? physics[1] : damping;
        velocity[i] += ((goal[i] - value[i]) * k - velocity[i] * d) * slice;
        value[i] += velocity[i] * slice;
      }
    }
    const moving = value.some((n, i) => (
      Math.abs(n - goal[i]) > positionTolerance || Math.abs(velocity[i]) > velocityTolerance
    ));
    if (!moving) {
      value = [...goal];
      velocity.fill(0);
    }
    update(value, velocity, moving);
    return moving;
  }

  function snap(target) {
    cancelMotionFrame(step);
    goal = [...target];
    value = [...target];
    velocity = target.map(() => 0);
    update(value, velocity, false);
  }

  return {
    snap,
    moveTo(target, initialVelocity, physics, velocityDelta) {
      if (!value || getMotionQuality() === 'off' || (getMotionQuality() === 'simple' && !allowSimple)) {
        snap(target);
        return;
      }
      if (!initialVelocity && !velocityDelta && target.every((n, i) => n === goal[i])) return;
      if (!stiffness) {
        const tokens = motionTokens();
        stiffness = Number(tokens.getPropertyValue('--spring-stiffness')) || 365;
        damping = Number(tokens.getPropertyValue('--spring-damping')) || 32;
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
      const remainder = 1 - clamp(value, 0, 1);
      const pull = Math.min(1, remainder / .88);
      const bleed = 2 + 28 * (1 - clamp(remainder / .22, 0, 1));
      const clip = [y, box.width - x, box.height - y, x].map(edge =>
        `${edge * remainder - bleed}px`).join(' ');
      surface.style.setProperty('--elastic-clip', value >= 1 ? 'none' :
        `inset(${clip} round ${Math.max(8, radius - radius * .4 * remainder)}px)`);
      surface.style.setProperty('--elastic-popover-opacity', clamp(.28 + value * 1.55, .28, 1));
      surface.style.setProperty('--elastic-popover-translate', `${pullX * pull}px ${pullY * pull}px`);
      surface.style.setProperty('--elastic-popover-scale', clamp(.99 + value * .01 + Math.max(0, value - 1) * .19, .99, 1.014));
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
  effect.spring.moveTo([visible ? 1 : .10], undefined, [visible ? profile.popover : [530, 34]]);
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
