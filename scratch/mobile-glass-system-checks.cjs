const assert = require('node:assert/strict');
const { startServer } = require('./performance-stress.cjs');
const installProbe = require('./performance-probe.cjs');

const settle = page => page.waitForFunction(() => !document.querySelector('.shared-stage, [data-motion-phase], [data-elastic-popover]'));
const tab = (page, name) => page.evaluate(name => switchTab(name, { animate: false }), name);
const panelClass = /\bglass-(?:panel|section)\b/;
const floatingClass = /\bglass-(?:floating|toolbar|actionbar|menu|modal-footer)\b/;

async function surface(page, selector, role) {
  const target = page.locator(selector).first();
  await target.waitFor({ state: 'visible' });
  const value = await target.evaluate(node => {
    const style = getComputedStyle(node);
    const r = node.getBoundingClientRect();
    return {
      classes: node.getAttribute('class'), left: r.left, right: r.right, viewport: innerWidth,
      fill: style.backgroundColor, image: style.backgroundImage, edge: style.borderTopColor,
      borderWidth: style.borderTopWidth, shape: style.borderTopLeftRadius,
      depth: style.boxShadow, filter: style.backdropFilter, ink: style.color, opacity: style.opacity
    };
  });
  assert.match(value.classes || '', role, selector);
  assert(value.left >= -1 && value.right <= value.viewport + 1, JSON.stringify({ selector, ...value }));
  return value;
}

function floating(actual, reference, { nested = false } = {}) {
  for (const field of ['fill', 'image', 'edge', 'depth', 'ink']) assert.equal(actual[field], reference[field], JSON.stringify(actual));
  assert.equal(actual.borderWidth, '1px');
  assert.equal(actual.opacity, '1');
  assert.equal(actual.filter, nested ? 'none' : reference.filter);
  assert(parseFloat(actual.shape) >= 14);
}

async function actionContrast(page, selector) {
  await page.locator(selector).evaluate(node => Promise.all(node.getAnimations({ subtree: true })
    .map(animation => animation.finished.catch(() => {}))));
  const screenshot = (await page.screenshot({ scale: 'css' })).toString('base64');
  const values = await page.locator(selector).evaluate(async (bar, png) => {
    const image = new Image();
    image.src = 'data:image/png;base64,' + png;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const pixels = canvas.getContext('2d', { willReadFrequently: true });
    pixels.drawImage(image, 0, 0);
    const colour = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    const write = node => {
      colour.clearRect(0, 0, 1, 1);
      colour.fillStyle = getComputedStyle(node).color;
      colour.fillRect(0, 0, 1, 1);
      return [...colour.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const luma = rgb => rgb.map(n => n / 255).map(n =>
      n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4)
      .reduce((sum, n, channel) => sum + n * [.2126, .7152, .0722][channel], 0);
    const ratio = (a, b) => {
      const sorted = [luma(a) + .05, luma(b) + .05].sort((x, y) => y - x);
      return sorted[0] / sorted[1];
    };
    return [...bar.querySelectorAll('.detail-action')].filter(action => action.offsetWidth).map(action => {
      const r = action.getBoundingClientRect();
      const x = Math.floor(r.left + r.width / 2);
      const y = Math.floor(r.bottom - 5);
      const bg = [...pixels.getImageData(x, y, 1, 1).data].slice(0, 3);
      const label = action.querySelector('span');
      const icon = action.querySelector('svg');
      return { label: label.textContent, text: ratio(write(label), bg), icon: ratio(write(icon), bg),
        iconInk: getComputedStyle(icon).color, bg };
    });
  }, screenshot);
  assert(values.every(({ text, icon }) => text >= 4.5 && icon >= 3), JSON.stringify(values));
  return Math.min(...values.map(value => value.text)).toFixed(2);
}

async function themeAndWidth(page, width) {
  await tab(page, 'collection');
  const cards = '#ordersGrid .order-grid-card';
  for (const [theme, mode] of [['dark', 'clear'], ['dark', 'frosted'], ['light', 'clear'], ['light', 'frosted']]) {
    await page.evaluate(([theme, mode]) => { applyUiTheme(theme); applyGlassStyle(mode); }, [theme, mode]);
    await page.locator('#dockMore').tap();
    await settle(page);
    const dock = await surface(page, '#appSidebar', floatingClass);
    const more = await surface(page, '#dockExtra', floatingClass);
    const panel = await surface(page, cards, panelClass);
    const active = await surface(page, '#liquidNavIndicator', /\bglass-active\b/);
    assert.match(dock.filter, /blur\([1-9]\d*px\)/);
    assert.notEqual(panel.fill, dock.fill);
    assert.notEqual(active.image, dock.image);
    assert.equal(active.filter, 'none');
    assert.equal(panel.filter, 'none');
    floating(more, dock);
    assert.equal(await page.locator('#dockExtra').evaluate(node => node.parentElement.id), 'glassOverlayRoot');
    assert.equal(await page.locator('#mainTabs > button[aria-current="page"]').count(), 1);
    assert.equal(await page.locator('#dockExtra button').evaluateAll(nodes => nodes.every(node =>
      getComputedStyle(node).backdropFilter === 'none' && node.getBoundingClientRect().height >= 44)), true);
    await page.keyboard.press('Escape');
    await settle(page);
    assert.equal(await page.locator('#dockMore').getAttribute('aria-expanded'), 'false');
  }
  console.log(`PASS ${width}px Dock, More, Panel and Active in Light/Dark and Clear/Frosted`);
}

async function detailActions(page) {
  const panel = '#modalOverlay .modal-box';
  await tab(page, 'collection');
  await page.evaluate(() => { applyUiTheme('dark'); applyGlassStyle('clear'); });
  const dock = await surface(page, '#appSidebar', floatingClass);
  await page.locator('#ordersGrid [data-shared-id="ACTIVE"]').tap();
  await settle(page);
  assert.equal(await page.locator('#appSidebar').isVisible(), false);
  await surface(page, '#orderDetailPane .order-breakdown', panelClass);
  const orderActions = '#orderDetailPane .order-action-bar';
  floating(await surface(page, orderActions, floatingClass), dock);
  for (const name of ['Оплата', 'Получено', 'Скрыть', 'Отмена', 'Добавить']) {
    assert(await page.locator(orderActions).getByText(name, { exact: true }).isVisible(), name);
  }
  const orderContrast = await actionContrast(page, orderActions);
  await page.locator('#orderDetailPane [data-shared-id="active"]').tap();
  await settle(page);
  assert.match((await surface(page, panel, panelClass)).filter, /blur\(/);
  const info = await surface(page, '#modalRows > .entity-detail-row', panelClass);
  assert.equal(info.filter, 'none');
  await surface(page, '#entityNotesPanel', panelClass);
  const figureActions = '#modalOverlay .modal-side-actions';
  floating(await surface(page, figureActions, floatingClass), dock);
  for (const name of ['Закрыть', 'Изменить', 'Получено', 'Отмена', 'Удалить']) {
    assert(await page.locator(figureActions).getByText(name, { exact: true }).isVisible(), name);
  }
  await page.evaluate(() => { applyUiTheme('light'); applyGlassStyle('frosted'); });
  const figureContrast = await actionContrast(page, figureActions);
  await page.locator('#modalImg').tap();
  await page.locator('#lightboxOverlay').waitFor({ state: 'visible' });
  await page.keyboard.press('Escape');
  await settle(page);
  await page.locator('#modalClose').tap();
  await settle(page);
  await page.locator('#orderDetailPane .mobile-back').tap();
  await settle(page);
  await page.locator('#appSidebar').waitFor({ state: 'visible' });
  console.log(`PASS action rails, sections and return from Lightbox. Caption contrasts ${orderContrast}:1 and ${figureContrast}:1`);
}

async function menusAndForms(page) {
  const dock = await surface(page, '#appSidebar', floatingClass);
  await tab(page, 'analytics');
  await surface(page, '#analyticsPane .chart-card', panelClass);
  await tab(page, 'settings');
  await surface(page, '#settingsPane .breakdown', panelClass);
  await tab(page, 'cancelled');
  await surface(page, '#archiveSegments', floatingClass);
  await surface(page, '#archiveSegments .archive-indicator', /\bglass-active\b/);
  await page.locator('[data-archive-kind="cancelled"]').tap();
  await settle(page);
  assert.equal(await page.locator('[data-archive-kind="cancelled"]').getAttribute('aria-pressed'), 'true');
  await surface(page, '#cancelledOrdersGrid .order-grid-card', panelClass);
  await page.locator('#cancelledOrdersGrid .order-grid-card').tap();
  await settle(page);
  floating(await surface(page, '#orderDetailPane .archive-actions', floatingClass), dock);
  await page.locator('#orderDetailPane .mobile-back').tap();
  await settle(page);
  await tab(page, 'catalog');
  const stockButton = page.locator('#catalogQuickStock');
  const stockRest = await surface(page, '#catalogQuickStock', /\bglass-pill\b/);
  await page.locator('#catalogFiltersToggle').tap();
  const filters = page.locator('#catalogFiltersPanel');
  await settle(page);
  floating(await surface(page, '#catalogFiltersPanel', floatingClass), dock);
  assert.equal(await filters.evaluate(node => node.matches(':modal')), true);
  await page.locator('#catalogFilterStock').selectOption('in_stock');
  await page.locator('#catalogFiltersClose').tap();
  await settle(page);
  assert.equal(await stockButton.getAttribute('aria-pressed'), 'true');
  const stockSelected = await surface(page, '#catalogQuickStock', /\bglass-pill\b/);
  assert.notDeepEqual([stockSelected.fill, stockSelected.image], [stockRest.fill, stockRest.image]);
  assert.equal(stockSelected.filter, 'none');
  await page.locator('#catalogQuery').fill('glass');
  await page.locator('#catalogQuery').press('Enter');
  assert.equal((await surface(page, '#catalogResults .catalog-result', panelClass)).filter, 'none');
  await tab(page, 'collection');
  await page.evaluate(() => openForm({ skipDraft: true }));
  await settle(page);
  const footer = '#formOverlay .glass-modal-footer';
  floating(await surface(page, footer, floatingClass), dock, { nested: true });
  assert.match((await surface(page, '#formOverlay .form-panel', panelClass)).filter, /blur\(/);
  await page.evaluate(async () => {
    const { addImportedMedia } = await import('/js/media-manager.js');
    addImportedMedia('figureMedia', '/icons/icon-192.png');
  });
  await page.locator('#figureMedia [data-media-action="menu"][aria-expanded]').tap();
  const mediaMenu = '#figureMediaActions';
  await settle(page);
  floating(await surface(page, mediaMenu, floatingClass), dock);
  assert.equal(await page.locator(mediaMenu).evaluate(node => node.matches(':popover-open')), true);
  await page.locator(`${mediaMenu} [data-media-action="closeMenu"]`).tap();
  await page.locator(`${footer} [onclick="closeForm()"]`).tap();
  await settle(page);
  console.log('PASS analytics, settings, archive, catalog, form footer and photo action menu');
}

async function eventTheme(page) {
  const setEvent = mode => page.evaluate(async mode => {
    state.settings.eventThemes = { mode, decorations: 'off' };
    (await import('/js/event-themes.js')).refreshEventTheme();
  }, mode);
  const tabBubble = () => surface(page, '#liquidNavIndicator', /\bglass-active\b/);
  const dock = await surface(page, '#appSidebar', floatingClass);
  const before = await tabBubble();
  await setEvent('halloween');
  await page.waitForFunction(() => document.body.dataset.eventTheme === 'halloween');
  const themed = await tabBubble();
  floating(await surface(page, '#appSidebar', floatingClass), dock);
  assert.notDeepEqual([themed.fill, themed.image], [before.fill, before.image]);
  await setEvent('standard');
  console.log('PASS event accent changes the selected material while floating glass stays neutral');
}

async function checkResources(page) {
  const result = await page.evaluate(async () => {
    const more = document.getElementById('dockMore');
    const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
    const inspect = () => {
      const { svg, domElements, observers, handlers, flip, raf, blobs } = __performanceProbe.inspect();
      return { svg, domElements, observers, handlers, flip, raf, blobs: blobs.live };
    };
    for (let i = 0; i < 2; i++) more.click();
    await pause(900);
    const before = inspect();
    for (let i = 0; i < 32; i++) {
      more.click();
      await pause(26);
    }
    await pause(1000);
    return { before, after: inspect() };
  });
  assert.deepEqual(result.after, result.before);
  assert.deepEqual([result.after.flip, result.after.raf, result.after.blobs], [0, 0, 0]);
  console.log('PASS 16 rapid More open/close cycles without accumulating surfaces, animation frames or Blob URLs');
}

async function main() {
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const json = data => ({ type: 'application/json', body: JSON.stringify({ ok: true, data }) });
  const site = await startServer(new Map([
    ['/v1/sources', json({ search: ['figuya'] })],
    ['/v1/search', json({ page: 1, items: [{ url: 'https://figuya.com/en/products/glass-qa',
      title: 'Glass QA', imageUrl: '/icons/icon-192.png', price: { amount: 80, currency: 'EUR' }, availability: 'in_stock' }] })]
  ]));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    for (const [width, height] of [[320, 568], [390, 844], [430, 932]]) {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
      try {
        await context.addInitScript(installProbe);
        await context.addInitScript(() => {
          const item = (id, number, status) => ({
            id, name: `Figure ${id}`, orderName: `Order ${number}`, orderNumber: number, status,
            store: 'Glass QA', priceOriginal: 80, currency: 'EUR', imageUrls: ['/icons/icon-512.png'], createdAt: Date.now()
          });
          localStorage.setItem('figureTracker.catalogApiUrl', location.origin);
          localStorage.setItem('fctV2', JSON.stringify({
            items: [item('active', 'ACTIVE', 'Не оплачено'), item('cancelled', 'ARCHIVED', 'Отменено')],
            ratesAt: Date.now(), settings: { theme: 'dark', glassStyle: 'clear', eventThemes: { mode: 'standard' } }
          }));
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(site.url, { waitUntil: 'load' });
        await page.waitForFunction(() => window.switchTab && window.Chart && document.getElementById('dockExtra').parentElement.id === 'glassOverlayRoot');
        await themeAndWidth(page, width);
        if (width === 390) {
          await detailActions(page);
          await menusAndForms(page);
          await eventTheme(page);
          await checkResources(page);
        }
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    site.server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
