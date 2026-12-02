// js/notifications.js
import { animateMotion, getMotionQuality } from './animations.js';

export function toast(message, options = {}) {
  const el = document.createElement('div');
  el.className = 'toast glass-floating';
  if (options.type) el.dataset.type = options.type;
  el.setAttribute?.('role', 'status');
  el.textContent = message;
  document.body.appendChild(el);
  const shown = { opacity: 1, transform: 'none' };
  const concealed = () => ({
    opacity: 0,
    transform: getMotionQuality() === 'full' ? 'translateY(10px) scale(.98)' : 'none'
  });
  animateMotion(el, shown, { from: concealed() });
  setTimeout(() => {
    animateMotion(el, concealed(), { from: shown, speed: 'fast', onFinish: () => el.remove() });
  }, options.duration || options.timeout || 2200);
}

export function showToast(message, options = {}) {
  return toast(message, options);
}

export function showError(message, options = {}) {
  return toast(message, { ...options, type: 'error' });
}

export function showSuccess(message, options = {}) {
  return toast(message, { ...options, type: 'success' });
}
