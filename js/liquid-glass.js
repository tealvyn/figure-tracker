import {
  cancelMotionFrame, createSpring, getMotionQuality, onMotionChange, scheduleMotionFrame
} from './animations.js';
import { updateOpticsStretch } from './glass-optics.js';

let sidebar;
let indicator;
let activeTab;
let jumpToTarget = true;
const navigation = createSpring(([x, y, width, height], [dx, dy], moving) => {
  const stretchX = moving ? Math.min(Math.abs(dx) * .035, 12) : 0;
  const stretchY = moving ? Math.min(Math.abs(dy) * .045, 14) : 0;
  // Stretch around the center without leaving displaced edges at rest.
  indicator.style.transform = `translate3d(${x - stretchX / 2}px,${y - stretchY / 2}px,0)`;
  indicator.style.width = `${Math.max(0, width + stretchX)}px`;
  indicator.style.height = `${Math.max(0, height + stretchY)}px`;
  updateOpticsStretch(indicator, Math.max(stretchX / 12, stretchY / 14));
});

function measureIndicator() {
  if (!activeTab) return false;
  const { offsetWidth: width, offsetHeight: height } = activeTab;
  if (!width || !height) return false;

  const tabBox = activeTab.getBoundingClientRect();
  const sidebarBox = sidebar.getBoundingClientRect();
  // Use the unscaled dimensions even while the tab is pressed.
  const x = tabBox.left - sidebarBox.left - sidebar.clientLeft + (tabBox.width - width) / 2;
  const y = tabBox.top - sidebarBox.top - sidebar.clientTop + (tabBox.height - height) / 2;
  const target = [x, y, width, height];
  if (jumpToTarget || getMotionQuality() !== 'full') navigation.snap(target);
  else navigation.moveTo(target);

  sidebar.dataset.navIndicator = '';
  jumpToTarget = false;
  return false;
}

export function syncLiquidNavigation({ immediate = false } = {}) {
  if (!sidebar) return;
  activeTab = window.matchMedia('(max-width: 1024px)').matches && sidebar.querySelector('#dockMore.active') ||
    sidebar.querySelector('.nav-tab.active');
  if (!activeTab) {
    cancelMotionFrame(measureIndicator);
    navigation.stop();
    delete sidebar.dataset.navIndicator;
    jumpToTarget = true;
    return;
  }
  if (immediate) jumpToTarget = true;
  scheduleMotionFrame(measureIndicator);
}

export function initLiquidNavigation() {
  sidebar = document.getElementById('appSidebar');
  indicator = document.getElementById('liquidNavIndicator');
  if (!sidebar || !indicator) return;

  const layoutChanged = () => syncLiquidNavigation();
  const nav = sidebar.querySelector('#mainTabs');
  nav?.addEventListener('scroll', layoutChanged, { passive: true });
  window.addEventListener('resize', layoutChanged, { passive: true });
  window.addEventListener('fct:language-change', layoutChanged);
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(layoutChanged);
    observer.observe(sidebar);
    sidebar.querySelectorAll('#mainTabs, .nav-tab, #dockMore').forEach(node => observer.observe(node));
  }
  onMotionChange(() => syncLiquidNavigation({ immediate: true }));
  syncLiquidNavigation({ immediate: true });
}
