import {
  cancelMotionFrame, createSpring, getMotionQuality, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { updateOpticsStretch } from './glass-optics.js';

let dockIndicator;
let archiveIndicator;

function createIndicator(root, indicator, findActive) {
  let jumpToTarget = true;
  const spring = createSpring(([x, y, width, height], [dx, dy], moving) => {
    const stretchX = moving ? Math.min(Math.abs(dx) * .035, 12) : 0;
    const stretchY = moving ? Math.min(Math.abs(dy) * .045, 14) : 0;
    indicator.style.transform = `translate3d(${x - stretchX / 2}px,${y - stretchY / 2}px,0)`;
    indicator.style.width = `${Math.max(0, width + stretchX)}px`;
    indicator.style.height = `${Math.max(0, height + stretchY)}px`;
    updateOpticsStretch(indicator, Math.max(stretchX / 12, stretchY / 14));
  });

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
    const target = [x, y, width, height];
    if (jumpToTarget || getMotionQuality() !== 'full') spring.snap(target);
    else spring.moveTo(target);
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
    (narrow.matches && root.querySelector('#dockMore.active')) || root.querySelector('.nav-tab.active'));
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
  layoutChanged();
}
