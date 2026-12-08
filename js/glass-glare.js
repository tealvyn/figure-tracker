import {
  cancelMotionFrame, createSpring, getElasticProfile, getMotionQuality, onElasticChange, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { updateOpticsPress } from './glass-optics.js';

const GLASS = '.liquid-glass-card, .order-grid-card, .wish-card, .figure-card, .nav-tab, .dock-more';
const BUTTON = 'button, summary, select, input[type="checkbox"], input[type="radio"], [role="switch"], .btn, .icon-action-btn';
const CONTROL = BUTTON + ', .nav-tab, .order-grid-card, .wish-card, .figure-card, .gallery-card, ' +
  '.calendar-item, .dashboard-row';

const lights = new Map();
const pressed = new Map();
const scales = new Map();
const elasticSprings = new WeakSet();
const pending = new Set();
const NAV = '.nav-tab, .dock-more, .dock-expand';
const PRESS_DIRECTION_UNIT = .05;
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
let hovered;
let initialized = false;

function flushGlare() {
  for (const light of pending) {
    const { card, point, strength } = light;
    // Enter and leave can be queued before the first frame. In that case a
    // spring snapped to zero has no final callback to release its card.
    if (!card.isConnected || (!light.started && !strength)) {
      clearGlare(card);
      continue;
    }
    if (point) {
      const box = card.getBoundingClientRect();
      if (box.width && box.height) {
        light.x = Math.max(0, Math.min(1, (point.clientX - box.left) / box.width));
        light.y = Math.max(0, Math.min(1, (point.clientY - box.top) / box.height));
      }
    }
    const target = [light.x, light.y, strength];
    if (!light.started) {
      light.spring.snap([light.x, light.y, 0]);
      light.started = true;
    }
    light.spring.moveTo(target);
  }
  pending.clear();
  return false;
}

function aimGlare(card, point, strength) {
  let light = lights.get(card);
  if (!light && !strength) return;
  if (!light) {
    light = { card, x: .5, y: .5, started: false };
    light.spring = createSpring(([x, y, opacity], _velocity, moving) => {
      if (!moving && !opacity && light.started) {
        clearGlare(card);
        return;
      }
      card.style.setProperty('--mouse-x', `${x * 100}%`);
      card.style.setProperty('--mouse-y', `${y * 100}%`);
      card.style.setProperty('--glass-glare-strength', Math.max(0, opacity).toFixed(3));
    }, { positionTolerance: .003, velocityTolerance: .045 });
    lights.set(card, light);
  }
  light.point = point;
  light.strength = strength;
  pending.add(light);
  scheduleMotionFrame(flushGlare);
}

function clearGlare(card) {
  const light = lights.get(card);
  light?.spring.stop();
  pending.delete(light);
  lights.delete(card);
  card.style.removeProperty('--mouse-x');
  card.style.removeProperty('--mouse-y');
  card.style.removeProperty('--glass-glare-strength');
}

function pressScale(element, target) {
  if (!element) return;
  let spring = scales.get(element);
  if (!spring) {
    spring = createSpring(([scale], _velocity, moving) => {
      updateOpticsPress(element, scale, true);
      if (!moving && scale === 1) {
        element.style.removeProperty('--motion-press-scale');
        delete element.dataset.motionPress;
        scales.delete(element);
        return;
      }
      element.dataset.motionPress = '';
      element.style.setProperty('--motion-press-scale', Math.min(1.004, scale).toFixed(4));
    }, { positionTolerance: .0004, velocityTolerance: .009 });
    spring.snap([1]);
    scales.set(element, spring);
  }
  spring.moveTo([target]);
}

function clearElasticPress(element) {
  for (const name of ['axes', 'shift', 'content-scale', 'press-fill', 'native-inset']) {
    element.style.removeProperty(`--elastic-${name}`);
  }
  delete element.dataset.motionPress;
  delete element.dataset.elasticPress;
  delete element.dataset.elasticShell;
  delete element.dataset.elasticAnchor;
  updateOpticsPress(element, 1);
}

function elasticPress(contact, releasing) {
  const { control, profile, vx, vy } = contact;
  let spring = scales.get(control);
  if (!spring) {
    const paint = getComputedStyle(control);
    if (paint.position === 'static') control.dataset.elasticAnchor = '';
    if (control.matches(GLASS)) control.dataset.elasticShell = 'glare';
    else if (control.matches('select, input')) control.dataset.elasticShell = 'native';
    else if (['normal', 'none'].includes(getComputedStyle(control, '::before').content)) {
      control.dataset.elasticShell = 'fill';
      control.style.setProperty('--elastic-press-fill', paint.background);
    }
    spring = createSpring(([pressure, biasX, biasY], _, moving) => {
      if (!scales.has(control)) return;
      if (!control.isConnected || (!moving && !pressure)) {
        scales.get(control)?.stop();
        scales.delete(control);
        clearElasticPress(control);
        return;
      }
      if (!control.hasAttribute('data-elastic-press')) {
        control.dataset.motionPress = '';
        control.dataset.elasticPress = '';
      }
      const depth = pressure < 0 ? profile.rebound * Math.tanh(pressure / profile.rebound) : pressure;
      const dx = biasX / PRESS_DIRECTION_UNIT;
      const dy = biasY / PRESS_DIRECTION_UNIT;
      const x = clamp(1 - depth * (1 + Math.abs(dx) * .32 - Math.abs(dy) * .30), .938, 1 + profile.rebound);
      const y = clamp(1 - depth * (1 + Math.abs(dy) * .32 - Math.abs(dx) * .30), .938, 1 + profile.rebound);
      control.style.setProperty('--elastic-axes', `${x.toFixed(4)} ${y.toFixed(4)}`);
      control.style.setProperty('--elastic-shift', `${(dx * depth * 21).toFixed(2)}px ${(dy * depth * 21).toFixed(2)}px`);
      control.style.setProperty('--elastic-content-scale', (1 - depth * .23).toFixed(4));
      control.style.setProperty('--elastic-native-inset', `${(-2 - depth * 46).toFixed(2)}px`);
      updateOpticsPress(control, 1 - Math.max(0, depth));
    }, { positionTolerance: .0012, velocityTolerance: .032, allowSimple: true });
    spring.snap([0, 0, 0]);
    scales.set(control, spring);
    elasticSprings.add(spring);
  }
  const speed = Math.min(1, Math.hypot(vx, vy) / .95);
  if (releasing) {
    spring.moveTo([0, 0, 0], undefined, [profile.release]);
  } else {
    const { biasX, biasY } = contact;
    const depth = profile.depth * (control.matches(BUTTON) ? 1 : .68);
    spring.moveTo([depth * (1 + .11 * speed), clamp(biasX + vx * .72, -1, 1) * PRESS_DIRECTION_UNIT,
      clamp(biasY + vy * .72, -1, 1) * PRESS_DIRECTION_UNIT], undefined, [profile.press]);
  }
}

function release(event, allowHover = false) {
  const contact = pressed.get(event.pointerId);
  if (!contact) return;
  pressed.delete(event.pointerId);
  if (contact.control && scales.has(contact.control)) {
    if (contact.profile) elasticPress(contact, true);
    else pressScale(contact.control, 1);
  }
  if (!contact.card) return;
  const stays = allowHover && event.pointerType !== 'touch' &&
    event.target?.closest?.(GLASS) === contact.card;
  if (stays) hovered = contact.card;
  aimGlare(contact.card, stays ? event : null, stays ? .66 : 0);
}

function trackPointer(event) {
  if (event.pointerType === 'mouse') document.body.removeAttribute('data-touch-nav');
  if (event.isPrimary === false) return;
  const contact = pressed.get(event.pointerId);
  if (contact && event.pointerType === 'touch' &&
      Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > 12) {
    release(event);
    return;
  }
  if (contact?.profile && contact.control && event.type === 'pointermove') {
    const dt = Math.max(8, event.timeStamp - contact.time);
    contact.vx = clamp((event.clientX - contact.lastX) / dt, -1.4, 1.4);
    contact.vy = clamp((event.clientY - contact.lastY) / dt, -1.4, 1.4);
    contact.lastX = event.clientX;
    contact.lastY = event.clientY;
    contact.time = event.timeStamp;
    elasticPress(contact, false);
  }
  if (contact?.card) {
    aimGlare(contact.card, event, 1.2);
    return;
  }
  if (event.pointerType === 'touch' || getMotionQuality() !== 'full') return;
  const card = event.target?.closest?.(GLASS);
  if (card !== hovered) {
    if (hovered) aimGlare(hovered, null, 0);
    hovered = card;
  }
  if (card) aimGlare(card, event, .66);
}

function clearInteractions() {
  cancelMotionFrame(flushGlare);
  for (const card of lights.keys()) clearGlare(card);
  for (const [element, spring] of scales) {
    if (elasticSprings.has(spring)) {
      spring.stop();
      clearElasticPress(element);
    } else spring.snap([1]);
  }
  scales.clear();
  pressed.clear();
  hovered = null;
}

export function clearDockGlare() {
  if (hovered?.matches(NAV)) hovered = null;
  for (const [pointerId, contact] of pressed) {
    if (contact.control?.matches(NAV)) release({ pointerId });
  }
  for (const card of lights.keys()) {
    if (card.matches(NAV)) clearGlare(card);
  }
}

export function initGlassGlare() {
  if (initialized || typeof document === 'undefined' || !('PointerEvent' in window)) return;
  initialized = true;
  const canScale = window.CSS?.supports?.('scale', '1');
  const passive = { passive: true };
  document.addEventListener('pointerover', trackPointer, passive);
  document.addEventListener('pointermove', trackPointer, passive);
  document.addEventListener('pointerout', event => {
    const staysOnCard = event.relatedTarget instanceof Node && hovered?.contains(event.relatedTarget);
    if (hovered && !staysOnCard && !pressed.has(event.pointerId)) {
      aimGlare(hovered, null, 0);
      hovered = null;
    }
  }, passive);
  document.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') document.body.setAttribute('data-touch-nav', '');
    const profile = getElasticProfile();
    const full = getMotionQuality() === 'full';
    if ((!full && !profile) || event.button !== 0 || event.isPrimary === false) return;
    const card = full ? event.target?.closest?.(GLASS) : null;
    const hit = event.target?.closest?.(CONTROL);
    const control = canScale && hit && !hit.disabled && hit.getAttribute('aria-disabled') !== 'true' ? hit : null;
    if (!card && !control) return;
    const { clientX: x, clientY: y } = event;
    const box = control && profile ? control.getBoundingClientRect() : null;
    const biasX = box?.width ? clamp((x - box.left) / box.width * 2 - 1, -1, 1) * .48 : 0;
    const biasY = box?.height ? clamp((y - box.top) / box.height * 2 - 1, -1, 1) * .48 : 0;
    const contact = { card, control, profile, x, y, biasX, biasY, vx: 0, vy: 0, lastX: x, lastY: y, time: event.timeStamp };
    pressed.set(event.pointerId, contact);
    if (card) aimGlare(card, event, 1.2);
    if (control && profile) elasticPress(contact, false);
    else if (control) pressScale(control, control.matches(BUTTON) ? .97 : .986);
  }, passive);
  window.addEventListener('pointerup', event => release(event, true), passive);
  window.addEventListener('pointercancel', event => release(event), passive);
  window.addEventListener('lostpointercapture', event => release(event), passive);
  window.addEventListener('blur', clearInteractions);
  document.addEventListener('focusout', event => {
    const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    for (const [pointerId, contact] of pressed) {
      if (contact.control?.contains(event.target) && !contact.control.contains(next)) release({ pointerId });
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInteractions();
  });
  onMotionChange(clearInteractions);
  onElasticChange(clearInteractions);
}

if (typeof window !== 'undefined') {
  window.initGlassGlare = initGlassGlare;
}
