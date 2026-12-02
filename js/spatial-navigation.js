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
let restingWidth = 0;
let searchRow;
let searchToggle;
let activeScroller;
let previousScroll = 0;
let scrollTravel = 0;
let headerLevel = 0;
let trackerSearch = false;

function syncSearchVisibility() {
  const catalog = section === 'catalog';
  document.body.toggleAttribute('data-catalog-tracker-search', catalog && trackerSearch);
  searchRow.inert = catalog ? !trackerSearch : headerLevel === 2;
  searchToggle.hidden = !catalog && headerLevel !== 2;
  if (catalog) searchToggle.setAttribute('aria-expanded', String(trackerSearch));
  else searchToggle.removeAttribute('aria-expanded');
}

function setHeaderLevel(level) {
  if (headerLevel === level) return;
  headerLevel = level;
  if (level) document.body.dataset.workspaceHeader = level === 2 ? 'compact' : 'quiet';
  else delete document.body.dataset.workspaceHeader;
  syncSearchVisibility();
}

function syncHeaderScroller(reset = false) {
  const paneId = orderOpen ? 'orderDetailPane' : section === 'collection' ? 'detailPane' : `${section}Pane`;
  const next = document.getElementById(paneId);
  if (reset || activeScroller !== next) {
    activeScroller = next;
    previousScroll = next?.scrollTop || 0;
    scrollTravel = 0;
  }
  if (reset) setHeaderLevel(0);
}

function onWorkspaceScroll(event) {
  if (event.target !== activeScroller || !narrow.matches || section === 'catalog') return;
  const max = Math.max(0, activeScroller.scrollHeight - activeScroller.clientHeight);
  const top = Math.max(0, Math.min(max, activeScroller.scrollTop));
  // During collapse the scrollport grows. Clamping the previous position prevents
  // the resulting adjustment at the bottom from being read as a reverse gesture.
  const delta = top - Math.min(previousScroll, max);
  previousScroll = top;
  if (orderOpen || keyboard || searchRow.contains(document.activeElement) || Math.abs(delta) < 1) return;
  if (delta < 0 && top === 0) {
    scrollTravel = 0;
    setHeaderLevel(0);
    return;
  }
  if (Math.sign(delta) !== Math.sign(scrollTravel)) scrollTravel = 0;
  scrollTravel += delta;
  if (delta > 0 && max > 80) {
    if (scrollTravel >= 48) setHeaderLevel(2);
    else if (scrollTravel >= 16 && headerLevel === 0) setHeaderLevel(1);
  } else if (delta < 0) {
    if (scrollTravel <= -38) setHeaderLevel(0);
    else if (scrollTravel <= -14 && headerLevel === 2) setHeaderLevel(1);
  }
}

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
  setMotionVisible(extra, false, { hide: 'hidden', preset: 'menu', anchor: more, focus: '.nav-tab' });
  return true;
}

export function syncWorkspaceNavigation(tab, selectedOrder) {
  if (!dock) return;
  const changedSection = section !== tab;
  section = tab;
  if (changedSection) trackerSearch = false;
  document.body.dataset.workspaceTab = tab;
  orderOpen = ['collection', 'cancelled'].includes(tab) && Boolean(selectedOrder);
  document.body.toggleAttribute('data-order-workspace', orderOpen);
  syncHeaderScroller(changedSection);
  syncSearchVisibility();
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
  const overlayRoot = document.getElementById('glassOverlayRoot');
  expand = document.getElementById('dockExpand');
  searchRow = document.getElementById('workspaceSearchRow');
  searchToggle = document.getElementById('compactSearchToggle');
  narrow = window.matchMedia('(max-width: 1024px)');
  const measureDock = () => {
    const height = dock.getBoundingClientRect().height;
    const value = `${height}px`;
    if (narrow.matches && height && document.body.style.getPropertyValue('--bottom-nav-height') !== value) {
      document.body.style.setProperty('--bottom-nav-height', value);
    }
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(measureDock).observe(dock, { box: 'border-box' });
  document.querySelector('.spatial-workspace').addEventListener('scroll', onWorkspaceScroll, { capture: true, passive: true });
  searchToggle.addEventListener('click', () => {
    if (section === 'catalog') {
      trackerSearch = !trackerSearch;
      syncSearchVisibility();
      if (!trackerSearch) return;
    }
    setHeaderLevel(0);
    scrollTravel = 0;
    document.getElementById('globalSearchInput').focus({ preventScroll: true });
  });
  const closeTrackerSearchOutside = event => {
    if (section !== 'catalog' || !trackerSearch || searchToggle.contains(event.target) ||
        searchRow.contains(event.target) || document.getElementById('globalSearchResults')?.contains(event.target)) return;
    trackerSearch = false;
    syncSearchVisibility();
  };
  document.addEventListener('focusin', closeTrackerSearchOutside);
  document.addEventListener('click', closeTrackerSearchOutside);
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
    setMotionVisible(extra, true, { hide: 'hidden', preset: 'menu', anchor: more, focus: '.nav-tab' });
  });
  document.addEventListener('click', event => {
    if (dock.contains(event.target) || extra.contains(event.target)) return;
    closeDockMore();
    if (temporary) { temporary = false; updateDock(); }
  });
  function layoutChanged() {
    cancelMotion(extra);
    delete extra.dataset.motionPhase;
    extra.hidden = narrow.matches;
    extra.inert = false;
    extra.toggleAttribute('data-mobile-popover', narrow.matches);
    if (narrow.matches) overlayRoot.append(extra);
    else more.before(extra);
    extra.removeAttribute('aria-hidden');
    extra.style.display = '';
    more.setAttribute('aria-expanded', 'false');
    restingHeight = innerHeight;
    restingWidth = innerWidth;
    syncHeaderScroller(true);
    syncWorkspaceNavigation(section, orderOpen);
    measureDock();
    syncLiquidNavigation({ immediate: true });
  }
  function fitKeyboard() {
    const viewport = window.visualViewport;
    const editing = document.activeElement?.matches('input:not([type="checkbox"], [type="radio"], [type="range"], [type="file"], [type="color"]), textarea, [contenteditable="true"]');
    if (!editing || restingWidth !== innerWidth) {
      restingHeight = innerHeight;
      restingWidth = innerWidth;
    }
    const wasKeyboard = keyboard;
    keyboard = narrow.matches && Boolean(editing && viewport && viewport.scale <= 1.05 &&
      Math.max(restingHeight, innerHeight) - viewport.height > 120);
    document.body.toggleAttribute('data-workspace-keyboard', keyboard);
    if (keyboard) {
      document.body.style.setProperty('--keyboard-viewport', `${viewport.height}px`);
      closeDockMore();
      const input = document.activeElement;
      if (!wasKeyboard && input.closest('[data-workspace-scroll], .form-panel, .entity-detail-modal')) {
        const bounds = input.getBoundingClientRect();
        if (bounds.bottom > viewport.height || bounds.top < 0) {
          input.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        }
      }
    } else document.body.style.removeProperty('--keyboard-viewport');
    updateDock();
  }
  narrow.addEventListener('change', layoutChanged);
  window.addEventListener('resize', fitKeyboard, { passive: true });
  window.visualViewport?.addEventListener('resize', fitKeyboard, { passive: true });
  document.addEventListener('focusin', fitKeyboard);
  document.addEventListener('focusout', () => queueMicrotask(fitKeyboard));
  window.addEventListener('fct:language-change', () => syncWorkspaceNavigation(section, orderOpen));
  layoutChanged();
}
