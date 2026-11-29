import { cancelMotion, isMotionVisible, setMotionVisible } from './animations.js';
import { syncLiquidNavigation } from './liquid-glass.js';
import { t } from './i18n.js';

const PIN_KEY = 'fctDockPinned';
const PRIMARY_TABS = ['collection', 'wishlist', 'gallery'];
let dock;
let more;
let extra;
let expand;
let narrow;
let pinned = false;
let temporary = false;
let section = 'collection';
let orderOpen = false;
let keyboard = false;
let restingHeight = 0;

function updateDock() {
  const expanded = pinned || temporary;
  dock.toggleAttribute('data-expanded', expanded);
  expand.setAttribute('aria-pressed', String(expanded));
  expand.disabled = pinned;
  dock.inert = narrow.matches && (orderOpen || keyboard);
}

export function closeDockMore() {
  if (!narrow?.matches || !isMotionVisible(extra)) return false;
  more.setAttribute('aria-expanded', 'false');
  setMotionVisible(extra, false, { hide: 'hidden', preset: 'menu', focus: '.nav-tab' });
  return true;
}

export function syncWorkspaceNavigation(tab, selectedOrder) {
  if (!dock) return;
  section = tab;
  document.body.dataset.workspaceTab = tab;
  orderOpen = tab === 'collection' && Boolean(selectedOrder);
  document.body.toggleAttribute('data-order-workspace', orderOpen);
  const moreActive = !PRIMARY_TABS.includes(tab);
  more.classList.toggle('active', moreActive);
  if (moreActive) more.setAttribute('aria-current', 'page');
  else more.removeAttribute('aria-current');
  const label = document.getElementById('workspaceAddLabel');
  const action = tab === 'wishlist' ? 'spatial.addWish' : orderOpen ? 'spatial.addFigure' : 'spatial.addOrder';
  label.dataset.i18n = action;
  label.textContent = t(action).replace(/^\+\s*/, '');
  document.getElementById('filterToggle').hidden = tab !== 'collection' || orderOpen;
  if (orderOpen) closeDockMore();
  updateDock();
}

export function initSpatialNavigation() {
  dock = document.getElementById('appSidebar');
  if (!dock) return;
  more = document.getElementById('dockMore');
  extra = document.getElementById('dockExtra');
  expand = document.getElementById('dockExpand');
  narrow = window.matchMedia('(max-width: 1024px)');
  const setting = document.getElementById('sDockPinned');
  try { pinned = localStorage.getItem(PIN_KEY) === 'true'; } catch {}
  setting.checked = pinned;
  setting.addEventListener('change', () => {
    temporary = false;
    pinned = setting.checked;
    try { localStorage.setItem(PIN_KEY, String(pinned)); } catch {}
    updateDock();
  });
  expand.addEventListener('click', () => { temporary = !temporary; updateDock(); });
  more.addEventListener('click', () => {
    if (closeDockMore()) return;
    more.setAttribute('aria-expanded', 'true');
    setMotionVisible(extra, true, { hide: 'hidden', preset: 'menu', focus: '.nav-tab' });
  });
  document.addEventListener('click', event => {
    if (dock.contains(event.target)) return;
    closeDockMore();
    if (temporary) { temporary = false; updateDock(); }
  });
  function layoutChanged() {
    cancelMotion(extra);
    delete extra.dataset.motionPhase;
    extra.hidden = narrow.matches;
    extra.inert = false;
    extra.toggleAttribute('data-mobile-popover', narrow.matches);
    extra.removeAttribute('aria-hidden');
    extra.style.display = '';
    more.setAttribute('aria-expanded', 'false');
    restingHeight = innerHeight;
    syncWorkspaceNavigation(section, orderOpen);
    syncLiquidNavigation({ immediate: true });
  }
  function fitKeyboard() {
    const viewport = window.visualViewport;
    const editing = document.activeElement?.matches('input:not([type="checkbox"]):not([type="range"]), textarea, [contenteditable="true"]');
    if (!editing) restingHeight = innerHeight;
    keyboard = narrow.matches && Boolean(editing && viewport && Math.max(restingHeight, innerHeight) - viewport.height > 120);
    document.body.toggleAttribute('data-workspace-keyboard', keyboard);
    if (keyboard) {
      document.body.style.setProperty('--keyboard-viewport', `${viewport.height}px`);
      closeDockMore();
    } else document.body.style.removeProperty('--keyboard-viewport');
    updateDock();
  }
  narrow.addEventListener('change', layoutChanged);
  window.visualViewport?.addEventListener('resize', fitKeyboard, { passive: true });
  document.addEventListener('focusin', fitKeyboard);
  document.addEventListener('focusout', () => queueMicrotask(fitKeyboard));
  window.addEventListener('fct:language-change', () => syncWorkspaceNavigation(section, orderOpen));
  layoutChanged();
}
