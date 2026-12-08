import {
  cancelMotionFrame, createSpring, getElasticProfile, onElasticChange, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { invalidateOpticsWithin } from './glass-optics.js';

const SCROLLERS = '[data-workspace-scroll], [data-rubber-scroll]';
const EXCLUDED = 'input, textarea, select, [contenteditable], [draggable="true"], video, audio, ' +
  '#detailDragHandle, #entityDetailBack, .detail-action-capsule, .media-drag, .app-video-wrap, #lightboxOverlay';
const TRANSITION = '[hidden], [inert], [data-motion-phase], [data-order-flight], [data-elastic-popover], [data-detail-drag]';
const FIXED = '[hidden], [data-rubber-fixed], .detail-action-capsule, .glass-modal-footer, #entityDetailBack';
const EDGE = 1;
const SLOP = 8;
const PASSIVE_CAPTURE = { capture: true, passive: true };
const claimedEnds = new WeakSet();
let gesture;
let surface;
let surfaceEdge;
let layers = [];
let offset = 0;
let speed = 0;
let returning = false;

export function wasRubberBandTouch(event) {
  return claimedEnds.has(event);
}

function clearRubberLayers() {
  for (const layer of layers) {
    delete layer.dataset.rubberContent;
    layer.style.removeProperty('--rubber-band-offset');
  }
  layers = [];
}

function paint(value) {
  if (!surface) return;
  if (!value) {
    delete surface.dataset.rubberBand;
    clearRubberLayers();
    invalidateOpticsWithin(surface);
    surface = null;
    surfaceEdge = null;
    offset = 0;
    speed = 0;
    returning = false;
    return;
  }
  if (!offset) surface.dataset.rubberBand = '';
  if (!offset || layers.some(layer => layer.parentElement !== surface)) {
    clearRubberLayers();
    layers = [...surface.children].filter(child => !child.matches(FIXED));
    for (const layer of layers) layer.dataset.rubberContent = '';
  }
  offset = value;
  const translation = `${value}px`;
  for (const layer of layers) layer.style.setProperty('--rubber-band-offset', translation);
  invalidateOpticsWithin(surface);
}

const spring = createSpring(([value], [velocity]) => {
  if (surface?.isConnected && !surface.closest(TRANSITION)) {
    speed = velocity;
    paint(value);
  } else {
    spring.stop();
    paint(0);
  }
}, { allowSimple: true, positionTolerance: .15, velocityTolerance: 3 });

export function resetRubberBand() {
  if (gesture) detach();
  spring.stop();
  paint(0);
}

function detach() {
  gesture.scroller.removeEventListener('touchmove', move, true);
  document.removeEventListener('touchend', end, true);
  document.removeEventListener('touchcancel', end, true);
  gesture = null;
  cancelMotionFrame(updatePull);
}

// Each candidate is measured once. An unregistered inner scroller keeps its
// native behavior. A chaining inner scroller also yields to a scrollable parent.
function findScroller(target) {
  const root = document.scrollingElement;
  let scroller;
  let max = 0;
  let isolated = false;
  for (let node = target; node && node !== root; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.touchAction === 'none') return null;
    if (!/^(auto|scroll|overlay|hidden)$/.test(style.overflowY)) continue;
    const range = node.scrollHeight - node.clientHeight;
    if (range > EDGE && style.overflowY !== 'hidden') {
      if (scroller || !node.matches(SCROLLERS)) return null;
      scroller = node;
      max = range;
    }
    if (/^(contain|none)$/.test(style.overscrollBehaviorY)) {
      if (!scroller) return null;
      isolated = true;
      break;
    }
  }
  if (!isolated && root.scrollHeight - root.clientHeight > EDGE) {
    const rootOverflow = getComputedStyle(root).overflowY;
    // When html overflow is visible, the body's overflow controls the viewport.
    const viewportOverflow = rootOverflow === 'visible' ? getComputedStyle(document.body).overflowY : rootOverflow;
    if (!/^(hidden|clip)$/.test(viewportOverflow)) return null;
  }
  return scroller && { scroller, max, isolated };
}

function returnToRest(profile, timestamp) {
  if (!surface || returning) return;
  const direction = Math.sign(offset);
  const age = Math.max(0, timestamp - (gesture?.sampleTime ?? timestamp));
  const velocity = speed * Math.exp(-age / 38);
  // Limit energy in both directions. An outward release also has to fit in the
  // remaining headroom of the exponential curve.
  const inward = Math.min(profile.impulse, Math.abs(offset) * 11);
  const outward = Math.min(profile.impulse, Math.max(0, profile.limit - Math.abs(offset)) * 12);
  const kick = direction * Math.min(outward, Math.max(-inward, direction * velocity));
  spring.snap([offset]);
  if (!surface) return;
  returning = true;
  spring.moveTo([0], [kick], [profile.spring]);
}

function updatePull() {
  const current = gesture;
  if (!current) return;
  const { scroller, max, profile, sample, previous } = current;
  if (!scroller.isConnected || scroller.closest(TRANSITION)) {
    resetRubberBand();
    return;
  }
  const dx = sample.clientX - current.start.clientX;
  const dy = sample.clientY - current.start.clientY;
  if (!current.vertical) {
    if (Math.abs(dx) > Math.max(SLOP, Math.abs(dy) * 1.2)) {
      returnToRest(profile, sample.time);
      detach();
      return;
    }
    if (Math.abs(dy) <= Math.max(SLOP, Math.abs(dx) * 1.2)) return;
    current.vertical = true;
  }
  const top = scroller.scrollTop;
  if (top < -EDGE || top > max + EDGE + Math.max(0, offset)) {
    resetRubberBand();
    return;
  }
  const delta = sample.clientY - previous.clientY;
  const side = Math.sign(delta);
  const atEdge = direction => direction > 0 ? top <= EDGE : top >= max - EDGE;
  current.previous = sample;

  if (current.distance && !atEdge(current.edge)) {
    returnToRest(profile, sample.time);
    current.distance = 0;
  } else if (current.distance) {
    const distance = current.distance + delta;
    if (distance * current.edge <= 0 && current.distance * current.edge > 0) {
      current.distance = 0;
      paint(0);
    } else current.distance = distance;
  } else if (side && atEdge(side) && !(side > 0 && current.nativeRefresh)) {
    const consumed = side > 0 ? current.top : max - current.top;
    const overpull = Math.max(0, Math.abs(delta) - Math.max(0, consumed) - current.slop);
    current.edge = side;
    current.distance = side * overpull;
  }
  current.top = top;
  current.slop = 0;

  if (Math.abs(current.distance) > .01) {
    const value = -Math.sign(current.distance) * profile.limit *
      Math.expm1(-Math.abs(current.distance) / profile.resistance);
    const elapsed = Math.max(1, sample.time - previous.time);
    const instantaneous = (value - offset) * 1000 / elapsed;
    speed += (instantaneous - speed) * -Math.expm1(-elapsed / 26);
    current.sampleTime = sample.time;
    current.claimed = true;
    spring.stop();
    returning = false;
    surface = scroller;
    surfaceEdge = current.edge;
    paint(value);
  }
}

function readTouch(touch, time) {
  return { clientX: touch.clientX, clientY: touch.clientY, time };
}

function move(event) {
  const touch = event.touches[0];
  if (event.touches.length !== 1 || touch.identifier !== gesture.id) return;
  gesture.sample = readTouch(touch, event.timeStamp);
  scheduleMotionFrame(updatePull);
}

function end(event) {
  if (![...event.changedTouches].some(touch => touch.identifier === gesture.id)) return;
  if (event.type === 'touchend' && gesture.sample !== gesture.previous) updatePull();
  if (!gesture) return;
  if (gesture.claimed) claimedEnds.add(event);
  if (event.type === 'touchcancel') speed = 0;
  returnToRest(gesture.profile, event.timeStamp);
  detach();
}

export function initRubberBand() {
  // Only install the custom effect on Blink platforms without platform-wide
  // stretch. For WebKit, macOS and Gecko leave the native boundary feedback.
  const ua = navigator.userAgent;
  const android = /Android/.test(ua) || navigator.userAgentData?.platform === 'Android';
  if (!/(?:Chrome|Chromium)\//.test(ua) || !/Android|Windows|Linux|CrOS/.test(ua) ||
      !CSS.supports('translate', '0 1px')) return;

  function start(event) {
    if (gesture) {
      if (event.touches.length > 1) {
        returnToRest(gesture.profile, event.timeStamp);
        detach();
      }
      return;
    }
    const profile = getElasticProfile()?.rubberBand;
    if (!profile || event.touches.length !== 1 || event.target.closest(EXCLUDED) ||
        event.target.closest(TRANSITION) || window.visualViewport?.scale > 1.01) return;
    const touch = event.touches[0];
    if (touch.clientX < 24 || touch.clientX > innerWidth - 24 || !event.target.closest(SCROLLERS)) return;
    const bounds = findScroller(event.target);
    if (!bounds) return;
    const { scroller, isolated } = bounds;
    const nativeRefresh = android && !isolated;
    if (surface && surface !== scroller) resetRubberBand();
    const top = scroller.scrollTop;
    const caught = surface === scroller && (surfaceEdge > 0 ? top <= EDGE : top >= bounds.max - EDGE);
    if (caught) {
      spring.stop();
      returning = false;
    }
    const point = readTouch(touch, event.timeStamp);
    const distance = caught ? -Math.sign(offset) * profile.resistance *
      Math.log1p(-Math.min(.999999, Math.abs(offset) / profile.limit)) : 0;
    gesture = { ...bounds, profile, nativeRefresh, id: touch.identifier, start: point, sample: point,
      previous: point, sampleTime: point.time, top, distance, edge: caught ? surfaceEdge : 0, slop: caught ? 0 : SLOP,
      claimed: false, vertical: false };
    scroller.addEventListener('touchmove', move, PASSIVE_CAPTURE);
    document.addEventListener('touchend', end, PASSIVE_CAPTURE);
    document.addEventListener('touchcancel', end, PASSIVE_CAPTURE);
  }

  // Pointer cancellation is normal when the browser takes over vertical pan.
  // Its paired Touch stream is authoritative, including actual touchcancel.
  document.addEventListener('touchstart', start, PASSIVE_CAPTURE);
  window.addEventListener('resize', resetRubberBand, { passive: true });
  window.addEventListener('blur', resetRubberBand);
  document.addEventListener('visibilitychange', () => { if (document.hidden) resetRubberBand(); });
  onMotionChange(resetRubberBand);
  onElasticChange(resetRubberBand);
}
