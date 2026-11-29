const assert = require('node:assert/strict');
const { startServer, chromium, floorp, setup } = require('./performance-stress.cjs');

const sizes = [[390, 844], [430, 932], [768, 1024], [1024, 768],
  [1440, 900], [1920, 1080], [2560, 1440]];

async function inspectLayout() {
  const { switchTab } = await import('/js/ui.js');
  const { syncLiquidNavigation } = await import('/js/liquid-glass.js');
  const id = selector => document.getElementById(selector);
  const visible = element => Boolean(element?.getClientRects().length);
  const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
  const bounds = element => element.getBoundingClientRect();
  const require = (condition, message) => { if (!condition) throw Error(message); };
  const dock = id('appSidebar');
  const more = id('dockMore');
  const mobile = innerWidth <= 1024;
  const workspace = document.querySelector('.spatial-workspace');
  for (const theme of ['dark', 'light']) {
    for (const glass of ['clear', 'frosted']) {
      for (const density of ['compact', 'comfortable']) {
        applyUiTheme(theme);
        applyGlassStyle(glass);
        applyUiDensity(density);
        for (const tab of ['collection', 'wishlist', 'gallery', 'calendar', 'analytics', 'shelf', 'cancelled', 'settings']) {
          switchTab(tab, { animate: false });
          const view = id('view-' + tab);
          require(visible(view.querySelector('h1')), [tab, theme, glass, density, 'missing heading'].join('/'));
          require(view.scrollWidth <= view.clientWidth + 2, [tab, theme, glass, density, 'overflows'].join('/'));
          const filterVisible = !id('filterToggle').hidden;
          require(filterVisible === (tab === 'collection'), 'filter placement ' + tab);
          if (tab !== 'collection') continue;
          const card = document.querySelector('#ordersGrid .order-grid-card');
          const badge = card.querySelector('.order-cover-status');
          const metrics = [...view.querySelectorAll('.collection-metric')].filter(visible);
          require(metrics.length === (innerWidth <= 680 ? 1 : 3), 'incorrect number of financial metrics');
          require(bounds(metrics[0]).bottom <= bounds(card).top, 'financial metrics should precede the order grid');
          if (innerWidth <= 680) {
            require(visible(document.querySelector('.collection-top-title')), 'missing mobile collection title');
          }
          require(bounds(card).width >= 140 && bounds(card).height > 150, 'collapsed order card');
          require(getComputedStyle(card).backdropFilter === 'none', 'card has a backdrop filter');
          require(getComputedStyle(badge).backdropFilter === 'none', 'badge has a backdrop filter');
          require(getComputedStyle(card.querySelector('.order-total')).color !== 'rgb(15, 23, 42)' || theme === 'light',
            'dark theme has light theme price');
          require(document.documentElement.scrollWidth <= innerWidth + 2, 'page overflows horizontally');
        }
      }
    }
  }
  switchTab('collection', { animate: false });
  syncLiquidNavigation({ immediate: true });
  await frame();
  const active = dock.querySelector('[data-tab="collection"]');
  let indicator = bounds(id('liquidNavIndicator'));
  require(Math.abs(indicator.left - bounds(active).left) < 2 &&
    Math.abs(indicator.top - bounds(active).top) < 2, 'indicator origin');
  require(Math.min(bounds(active).width, bounds(active).height) >= 44, 'small Dock hit area');
  if (mobile) {
    const list = id('detailPane');
    list.scrollTo({ top: list.scrollHeight, behavior: 'instant' });
    await frame();
    const last = document.querySelector('#ordersGrid .order-grid-card:last-child');
    require(bounds(last).bottom <= bounds(dock).top + 2, 'Dock obscures last order');
    list.scrollTo({ top: 0, behavior: 'instant' });
    more.click();
    require(more.getAttribute('aria-expanded') === 'true', 'More did not open');
    id('dockExtra').querySelector('[data-tab="shelf"]').click();
    syncLiquidNavigation({ immediate: true });
    await frame();
    indicator = bounds(id('liquidNavIndicator'));
    const moreRect = bounds(more);
    require(more.getAttribute('aria-current') === 'page' && Math.abs(indicator.left - moreRect.left) < 2 &&
      Math.abs(indicator.top - moreRect.top) < 2, 'More indicator');
    require(more.getAttribute('aria-expanded') === 'false', 'More did not close');
    const search = id('globalSearchInput');
    const viewport = window.visualViewport;
    search.focus();
    Object.defineProperty(viewport, 'height', { configurable: true, value: innerHeight - 250 });
    viewport.dispatchEvent(new Event('resize'));
    require(dock.inert && document.body.hasAttribute('data-workspace-keyboard'), 'keyboard leaves Dock interactive');
    delete viewport.height;
    search.blur();
    viewport.dispatchEvent(new Event('resize'));
    require(!dock.inert && !document.body.hasAttribute('data-workspace-keyboard'), 'Dock did not recover from keyboard');
  } else {
    await new Promise(resolve => setTimeout(resolve, 360));
    require(bounds(dock).width >= 64 && bounds(dock).width <= 76, 'unexpected compact width');
    const toggle = id('dockExpand');
    const original = bounds(workspace);
    toggle.click();
    await new Promise(resolve => setTimeout(resolve, 360));
    require(bounds(dock).width >= 180, 'unexpected expanded width');
    require(bounds(workspace).width === original.width && bounds(workspace).left === original.left, 'Dock moved the workspace');
    const pin = id('sDockPinned');
    pin.checked = true;
    pin.dispatchEvent(new Event('change'));
    document.body.click();
    require(dock.hasAttribute('data-expanded') && localStorage.getItem('fctDockPinned') === 'true', 'pin did not persist');
    pin.checked = false;
    pin.dispatchEvent(new Event('change'));
    await new Promise(resolve => setTimeout(resolve, 360));
  }
  return [innerWidth, innerHeight];
}

async function inspectNested() {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until(condition, message) {
    for (let index = 0; index < 80; index++) {
      if (condition()) return;
      await delay(50);
    }
    throw Error(message);
  }
  const id = selector => document.getElementById(selector);
  const shown = element => Boolean(element.getClientRects().length);
  switchTab('collection', { animate: false });
  const list = id('detailPane');
  list.scrollTo({ top: 45, behavior: 'instant' });
  const scroll = list.scrollTop;
  const order = document.querySelector('#ordersGrid [data-shared-id="STRESS"]');
  const grid = order.parentElement;
  const photo = order.querySelector('img');
  const children = [];
  const observer = new MutationObserver(records => children.push(...records));
  observer.observe(list, { childList: true, subtree: true });
  try {
    await Promise.all([...order.querySelectorAll('img')].map(image => image.decode()));
    openOrder('STRESS', order);
    const sourceFace = document.querySelector('.shared-stage-order .shared-card-face');
    if (!sourceFace?.textContent.includes('Stress collection') || !sourceFace.querySelector('.order-total')) {
      throw Error('Missing full order FLIP face');
    }
    await until(() => !document.querySelector('.shared-stage-order'), 'Order FLIP did not settle');
    const panel = id('orderDetailPane');
    const figure = panel.querySelector('.figure-card');
    if (innerWidth <= 680) {
      const bounds = element => element.getBoundingClientRect();
      const cost = panel.querySelector('.order-cost');
      const add = panel.querySelector('.order-primary-add');
      if (bounds(cost).bottom > bounds(figure).top ||
        bounds(figure.querySelector('img')).right > bounds(figure.querySelector('.figure-body')).left ||
        bounds(add).bottom > innerHeight || bounds(add).height < 44 ||
        getComputedStyle(document.querySelector('.workspace-header')).visibility !== 'hidden' ||
        getComputedStyle(id('appSidebar')).opacity !== '0') {
        throw Error('Mobile order layout does not match its template');
      }
    }
    await figure.querySelector('img').decode();
    figure.click();
    const detail = id('modalOverlay');
    await until(() => shown(detail) && !detail.dataset.motionPhase && !document.querySelector('.shared-stage'), 'Figure did not open');
    const detailPhoto = id('modalImg');
    await detailPhoto.decode();
    detailPhoto.click();
    const lightbox = id('lightboxOverlay');
    await until(() => shown(lightbox) && !lightbox.dataset.motionPhase, 'Lightbox did not open');
    for (const target of [lightbox, detail, id('orderDetailPane')]) {
      history.back();
      await until(() => !shown(target), target.id + ' did not close');
    }
    if (children.length || list.scrollTop !== scroll || order.parentElement !== grid ||
      photo !== order.querySelector('img') || order.hasAttribute('data-shared-parked')) {
      throw Error('Order source changed after nested return');
    }
    return 'Full FLIP × 3, original order DOM and scroll restored';
  } finally {
    observer.disconnect();
  }
}

async function main() {
  const engine = process.argv.includes('--engine=floorp') ? 'floorp' : 'edge';
  const site = await startServer();
  let browser;
  try {
    browser = await (engine === 'floorp' ? floorp : chromium)(site.url);
    await browser.evaluate(`(${setup})(false)`);
    for (const [width, height] of sizes) {
      await browser.resize(width, height);
      const measured = await browser.evaluate(`(${inspectLayout})()`);
      assert.deepEqual(measured, [width, height]);
      console.log('PASS', engine, browser.version, width + '×' + height, 'all 8 sections × 8 theme/material/density settings');
      if (width === 390 || width === 1440) {
        console.log('PASS', engine, width, await browser.evaluate(`(${inspectNested})()`));
      }
    }
  } finally {
    await browser?.close();
    await new Promise(resolve => site.server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
