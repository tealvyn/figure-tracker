import {
  cancelMotionFrame, createSpring, getMotionQuality, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { updateOpticsPress } from './glass-optics.js';

const GLASS = '.liquid-glass-card, .order-grid-card, .wish-card, .figure-card, .nav-tab, .dock-more';
const BUTTON = 'button, summary, select, input[type="checkbox"], [role="switch"], .btn, .icon-action-btn';
const CONTROL = BUTTON + ', .nav-tab, .order-grid-card, .wish-card, .figure-card, .gallery-card, ' +
  '.calendar-item, .dashboard-row';

const lights = new Map();
const pressed = new Map();
const scales = new Map();
const pending = new Set();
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
      updateOpticsPress(element, scale);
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

function release(event, allowHover = false) {
  const contact = pressed.get(event.pointerId);
  if (!contact) return;
  pressed.delete(event.pointerId);
  if (contact.control && scales.has(contact.control)) pressScale(contact.control, 1);
  if (!contact.card) return;
  const stays = allowHover && event.pointerType !== 'touch' &&
    event.target?.closest?.(GLASS) === contact.card;
  if (stays) hovered = contact.card;
  aimGlare(contact.card, stays ? event : null, stays ? .66 : 0);
}

function trackPointer(event) {
  if (getMotionQuality() !== 'full' || event.isPrimary === false) return;
  const contact = pressed.get(event.pointerId);
  if (contact && event.pointerType === 'touch' &&
      Math.hypot(event.clientX - contact.x, event.clientY - contact.y) > 12) {
    release(event);
    return;
  }
  if (contact?.card) {
    aimGlare(contact.card, event, 1.2);
    return;
  }
  if (event.pointerType === 'touch') return;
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
  for (const [element, spring] of scales) spring.snap([1]);
  pressed.clear();
  hovered = null;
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
    if (getMotionQuality() !== 'full' || event.button !== 0 || event.isPrimary === false) return;
    const card = event.target?.closest?.(GLASS);
    const hit = event.target?.closest?.(CONTROL);
    const control = canScale && hit && !hit.disabled && hit.getAttribute('aria-disabled') !== 'true' ? hit : null;
    if (!card && !control) return;
    pressed.set(event.pointerId, { card, control, x: event.clientX, y: event.clientY });
    if (card) aimGlare(card, event, 1.2);
    if (control) pressScale(control, control.matches(BUTTON) ? .97 : .986);
  }, passive);
  window.addEventListener('pointerup', event => release(event, true), passive);
  window.addEventListener('pointercancel', event => release(event), passive);
  window.addEventListener('blur', clearInteractions);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) clearInteractions();
  });
  onMotionChange(clearInteractions);
}

if (typeof window !== 'undefined') {
  window.initGlassGlare = initGlassGlare;
}
