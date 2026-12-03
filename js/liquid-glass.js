import {
  cancelMotionFrame, createSpring, getElasticProfile, getMotionQuality, onElasticChange, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { updateOpticsStretch } from './glass-optics.js';

let dockIndicator;
let archiveIndicator;

const clamp = (n, low, high) => Math.min(high, Math.max(low, n));

function createIndicator(root, indicator, findActive, elastic = false) {
  let jumpToTarget = true;
  let destination;
  let horizontal = true;
  let direction = 1;
  let layout;
  const spring = createSpring(([x, y, width, height, leadX, leadY], [dx, dy], moving) => {
    const profile = elastic && getElasticProfile();
    if (profile && layout) {
      const gap = horizontal ? leadX - x : leadY - y;
      const along = horizontal ? width : height;
      const cross = horizontal ? height : width;
      const headDirection = Math.sign(gap) || direction;
      const distance = Math.abs(horizontal ? x - destination[0] : y - destination[1]);
      const returnPhase = clamp(1 - distance / (along * .20), 0, 1);
      const receding = headDirection === direction ? 0 : returnPhase ** 2 * (3 - 2 * returnPhase);
      const stretch = profile.stretch * Math.tanh(Math.abs(gap) / profile.stretch);
      const extension = stretch * (1 - receding) - stretch * .28 * receding;
      const taper = extension / profile.stretch;
      const crossDelta = taper * Math.min(cross * .055, 2.5);
      const start = headDirection < 0 ? -extension : 0;
      const left = horizontal ? x + start : x + crossDelta / 2;
      const top = horizontal ? y + crossDelta / 2 : y + start;
      const w = Math.max(1, horizontal ? width + extension : width - crossDelta);
      const h = Math.max(1, horizontal ? height - crossDelta : height + extension);
      const dome = Math.min(w, h) / 2;
      const head = dome * (1 + Math.max(0, taper) * .16);
      const tail = dome * (1 - Math.max(0, taper) * .14);
      const corners = horizontal
        ? (headDirection > 0 ? [tail, head, head, tail] : [head, tail, tail, head])
        : (headDirection > 0 ? [tail, tail, head, head] : [head, head, tail, tail]);
      const sx = w / layout.width;
      const sy = h / layout.height;
      if (moving) {
        indicator.style.borderRadius = corners.map(radius => `${(radius / sx).toFixed(2)}px`).join(' ') +
          ' / ' + corners.map(radius => `${(radius / sy).toFixed(2)}px`).join(' ');
      } else indicator.style.removeProperty('border-radius');
      indicator.style.transform = `translate3d(${left}px,${top}px,0) scale(${sx},${sy})`;
      updateOpticsStretch(indicator, clamp(Math.abs(taper), 0, 1), {
        x: layout.x + left + layout.borderLeft * sx, y: layout.y + top + layout.borderTop * sy, sx, sy, profile: 'nav'
      });
      return;
    }
    indicator.style.removeProperty('border-radius');
    const stretchX = moving ? Math.min(Math.abs(dx) * .035, 12) : 0;
    const stretchY = moving ? Math.min(Math.abs(dy) * .045, 14) : 0;
    indicator.style.transform = `translate3d(${x - stretchX / 2}px,${y - stretchY / 2}px,0)`;
    indicator.style.width = `${Math.max(0, width + stretchX)}px`;
    indicator.style.height = `${Math.max(0, height + stretchY)}px`;
    updateOpticsStretch(indicator, Math.max(stretchX / 12, stretchY / 14));
  }, { allowSimple: elastic });

  function measure() {
    const active = findActive(root);
    const width = active?.offsetWidth;
    const height = active?.offsetHeight;
    if (!width || !height) {
      spring.stop();
      delete root.dataset.navIndicator;
      jumpToTarget = true;
      return false;
    }
    const tabBox = active.getBoundingClientRect();
    const rootBox = root.getBoundingClientRect();
    const x = tabBox.left - rootBox.left - root.clientLeft + (tabBox.width - width) / 2;
    const y = tabBox.top - rootBox.top - root.clientTop + (tabBox.height - height) / 2;
    if (elastic && destination) {
      const travelX = x - destination[0];
      const travelY = y - destination[1];
      if (Math.max(Math.abs(travelX), Math.abs(travelY)) > 1) {
        horizontal = Math.abs(travelX) >= Math.abs(travelY);
        direction = Math.sign(horizontal ? travelX : travelY);
      }
    }
    const target = elastic ? [x, y, width, height, x, y] : [x, y, width, height];
    const profile = elastic && getElasticProfile();
    if (profile) {
      const style = getComputedStyle(indicator);
      layout = {
        x: rootBox.left + root.clientLeft, y: rootBox.top + root.clientTop, width, height,
        borderLeft: parseFloat(style.borderLeftWidth) || 0, borderTop: parseFloat(style.borderTopWidth) || 0
      };
      indicator.style.transformOrigin = '0 0';
      indicator.style.width = `${width}px`;
      indicator.style.height = `${height}px`;
    } else layout = null;
    destination = target;
    if (jumpToTarget || (!profile && getMotionQuality() !== 'full')) spring.snap(target);
    else spring.moveTo(target, undefined, profile ?
      [profile.trail, profile.trail, profile.lead, profile.lead, profile.lead, profile.lead] : undefined);
    root.dataset.navIndicator = '';
    jumpToTarget = false;
    return false;
  }

  const sync = ({ immediate = false } = {}) => {
    if (!findActive(root)) {
      cancelMotionFrame(measure);
      spring.stop();
      delete root.dataset.navIndicator;
      jumpToTarget = true;
      return;
    }
    if (immediate) jumpToTarget = true;
    scheduleMotionFrame(measure);
  };

  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(() => sync());
    observer.observe(root);
    root.querySelectorAll('button').forEach(node => observer.observe(node));
  }
  return sync;
}

export function syncLiquidNavigation(options) { dockIndicator?.(options); }
export function syncArchiveIndicator(options) { archiveIndicator?.(options); }

export function initLiquidNavigation() {
  const sidebar = document.getElementById('appSidebar');
  const indicator = document.getElementById('liquidNavIndicator');
  if (!sidebar || !indicator) return;
  const narrow = window.matchMedia('(max-width: 1024px)');
  dockIndicator = createIndicator(sidebar, indicator, root =>
    (narrow.matches && root.querySelector('#dockMore.active')) || root.querySelector('.nav-tab.active'), true);
  const archive = document.getElementById('archiveSegments');
  const segment = archive?.querySelector('.archive-indicator');
  if (segment) archiveIndicator = createIndicator(archive, segment, root => root.querySelector('button[aria-pressed="true"]'));
  const layoutChanged = () => { syncLiquidNavigation(); syncArchiveIndicator(); };
  sidebar.querySelector('#mainTabs')?.addEventListener('scroll', layoutChanged, { passive: true });
  window.addEventListener('resize', layoutChanged, { passive: true });
  window.addEventListener('fct:language-change', layoutChanged);
  onMotionChange(() => {
    syncLiquidNavigation({ immediate: true });
    syncArchiveIndicator({ immediate: true });
  });
  onElasticChange(() => syncLiquidNavigation({ immediate: true }));
  layoutChanged();
}
