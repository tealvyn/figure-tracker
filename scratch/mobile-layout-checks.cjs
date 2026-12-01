const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const sizes = [[320, 568], [360, 640], [390, 844], [430, 932]];
const targets = {
  collection: ['detailPane', '.dashboard-collapsible > summary'],
  wishlist: ['wishlistPane', '.wish-card'],
  gallery: ['galleryPane', '.gallery-card, .gallery-more button'],
  calendar: ['calendarPane', '.calendar-month:last-child .calendar-item'],
  analytics: ['analyticsPane', ':scope > .chart-card:last-child'],
  shelf: ['shelfPane', '.shelf-grid .gallery-card'],
  cancelled: ['cancelledPane', '[data-restore-order]'],
  settings: ['settingsPane', '.local-backups-list']
};

const images = ['/icons/icon-192.png', '/icons/icon-512.png', '/missing-thumbnail.png', ''];
const longName = 'LimitedCollectorEditionWithAnUnusuallyLongName'.repeat(2);

function fixture() {
  const year = new Date().getFullYear();
  const items = Array.from({ length: 15 }, (_, index) => ({
    id: `figure-${index}`,
    name: index === 0 ? longName : `Figure ${index}`,
    orderNumber: `ORDER-${index}`,
    orderName: index === 0 ? longName : `Parcel ${index}`,
    store: index % 2 ? 'Good Smile' : 'AmiAmi',
    manufacturer: index % 2 ? 'Max Factory' : 'Kotobukiya',
    status: ['Депозит оплачен', 'Получено', 'В пути', 'Получено', 'Не оплачено'][index % 5],
    releaseDate: `Декабрь ${year}`,
    priceOriginal: index === 4 ? 128246812469.12 : 100 + index,
    deposit: index === 0 ? 50 : 0,
    currency: 'EUR',
    imageUrl: images[index % images.length],
    imageUrls: images[index % images.length] ? [images[index % images.length]] : []
  }));
  const cancelled = items.slice(0, 5).map(item => ({
    ...item, id: `archived-${item.id}`, orderNumber: `ARCHIVED-${item.orderNumber}`, status: 'Отменено', cancelledAt: Date.now()
  }));
  const wishlist = items.slice(0, 9).map(item => ({ ...item, id: `wish-${item.id}`, priority: 'mid' }));
  return { items: [...items, ...cancelled], wishlist, ratesAt: Date.now(), settings: {
    theme: 'dark', glassStyle: 'frosted', displayCurrency: 'UAH',
    eventThemes: { mode: 'halloween', decorations: 'full', decorationMotion: false }
  } };
}

function serve() {
  return http.createServer((request, response) => {
    const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end();
    response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    response.end(fs.readFileSync(file));
  });
}

async function openPage(browser, url, width, height, options = {}) {
  const context = await browser.newContext({
    viewport: { width, height }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
    reducedMotion: 'reduce', serviceWorkers: 'block', ...options
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(data => {
    if (!localStorage.getItem('fctV2')) localStorage.setItem('fctV2', JSON.stringify(data));
  }, fixture());
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.state && window.Chart && document.body.style.getPropertyValue('--bottom-nav-height'));
  return { context, page, errors };
}

async function endOfPane(page, tab, label) {
  const [id, target] = targets[tab];
  await page.evaluate(tab => {
    switchTab(tab, { animate: false });
    if (tab === 'cancelled') document.querySelector('[data-archive-kind="cancelled"]').click();
  }, tab);
  const pane = page.locator(`#${id}`);
  await pane.locator(target).first().waitFor({ state: 'attached' });
  await pane.evaluate(el => el.scrollTo({ top: el.scrollHeight, behavior: 'instant' }));
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const metrics = await pane.evaluate((el, target) => {
    const dock = document.getElementById('appSidebar').getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    const endings = [...el.querySelectorAll(target)].map(node => node.getBoundingClientRect());
    const last = endings.reduce((a, b) => a.bottom >= b.bottom ? a : b);
    const style = getComputedStyle(el);
    return {
      paneTop: rect.top, lastTop: last.top, lastHeight: last.height, lastBottom: last.bottom,
      width: el.scrollWidth - el.clientWidth, pageWidth: document.documentElement.scrollWidth - innerWidth,
      padding: parseFloat(style.paddingBottom), scrollPadding: parseFloat(style.scrollPaddingBottom),
      dockTop: dock.top, shellBottom: document.querySelector('.spatial-shell').getBoundingClientRect().bottom,
      navHeight: dock.height, measured: parseFloat(getComputedStyle(document.body).getPropertyValue('--bottom-nav-height')),
      end: el.scrollHeight - el.clientHeight - el.scrollTop
    };
  }, target);
  const msg = `${label}/${tab} ${JSON.stringify(metrics)}`;
  assert(metrics.width <= 1 && metrics.pageWidth <= 1, msg);
  assert(Math.abs(metrics.navHeight - metrics.measured) <= 1, msg);
  assert(metrics.padding >= metrics.shellBottom - metrics.dockTop + 15.5, msg);
  assert.equal(metrics.padding, metrics.scrollPadding, msg);
  assert(metrics.end <= 1, msg);
  assert(metrics.lastBottom <= metrics.dockTop - 15, msg);
  assert(metrics.lastTop >= metrics.paneTop - 1, msg);
}

async function checkViewportMatrix(browser, url) {
  for (const [width, height] of sizes) {
    const { context, page, errors } = await openPage(browser, url, width, height);
    try {
      for (const [x, y] of [[width, height], [height, width]]) {
        await page.setViewportSize({ width: x, height: y });
        for (const tab of Object.keys(targets)) await endOfPane(page, tab, `${x}×${y}`);
        console.log(`PASS all eight pane endings and widths at ${x}×${y}`);
      }
      assert.deepEqual(errors, []);
    } finally {
      await context.close();
    }
  }
}

async function checkHeaderAndMedia(browser, url) {
  const { context, page, errors } = await openPage(browser, url, 390, 844, { reducedMotion: 'no-preference' });
  try {
    const list = page.locator('#detailPane');
    const header = page.locator('.workspace-header');
    const body = page.locator('body');
    const initial = await header.boundingBox();
    await list.evaluate(el => el.scrollTo({ top: 20, behavior: 'instant' }));
    await page.waitForFunction(() => document.body.dataset.workspaceHeader === 'quiet');
    assert.equal(await page.locator('#compactSearchToggle').isVisible(), false);
    await list.evaluate(el => el.scrollTo({ top: 100, behavior: 'instant' }));
    await page.waitForFunction(() => document.body.dataset.workspaceHeader === 'compact');
    await page.waitForFunction(height => document.querySelector('.workspace-header').getBoundingClientRect().height < height - 30, initial.height);
    assert.equal(Math.round(await list.evaluate(el => el.scrollTop)), 100);
    await list.evaluate(el => el.scrollTo({ top: 65, behavior: 'instant' }));
    await page.waitForFunction(() => document.body.dataset.workspaceHeader === 'quiet');
    await list.evaluate(el => el.scrollTo({ top: 45, behavior: 'instant' }));
    await page.waitForFunction(() => !document.body.hasAttribute('data-workspace-header'));
    await list.evaluate(el => el.scrollTo({ top: 140, behavior: 'instant' }));
    await page.locator('#compactSearchToggle').tap();
    assert.equal(await page.locator('#globalSearchInput').evaluate(el => el === document.activeElement), true);
    await page.evaluate(() => {
      window.fullHeight = innerHeight;
      Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: innerHeight - 265 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.equal(await body.getAttribute('data-workspace-keyboard'), '');
    assert.equal(await page.locator('#appSidebar').evaluate(el => el.inert), true);
    await page.evaluate(() => {
      delete visualViewport.height;
      document.activeElement.blur();
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.equal(await body.getAttribute('data-workspace-keyboard'), null);

    await page.evaluate(() => openForm({ skipDraft: true }));
    const form = page.locator('#formOverlay');
    await form.waitFor({ state: 'visible' });
    await page.waitForFunction(() => !document.getElementById('formOverlay').dataset.motionPhase);
    await form.locator('.product-meta-fields > summary').click();
    await page.locator('#fSourceUrl').focus();
    assert.equal(await page.locator('#fSourceUrl').evaluate(input => document.activeElement === input), true);
    await page.evaluate(() => {
      Object.defineProperty(visualViewport, 'height', { configurable: true, value: innerHeight - 265 });
      visualViewport.dispatchEvent(new Event('resize'));
    });
    assert.equal(await page.locator('#fSourceUrl').evaluate(input =>
      input.getBoundingClientRect().bottom <= visualViewport.height), true);
    assert.equal(await form.evaluate(el => el.getBoundingClientRect().bottom <= visualViewport.height + 1), true);
    await page.evaluate(() => {
      delete visualViewport.height;
      closeForm();
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await form.waitFor({ state: 'hidden' });

    await page.evaluate(() => switchTab('gallery', { animate: false }));
    const missing = page.locator('.gallery-card [data-missing-cover]').first();
    const broken = page.locator('.gallery-card img[src="/missing-thumbnail.png"]').first();
    await broken.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('.gallery-card img[data-thumbnail-error]'));
    assert.equal(await broken.getAttribute('src'), '/missing-thumbnail.png');
    assert.equal(await broken.evaluate(el => getComputedStyle(el).opacity), '0');
    assert.match(await missing.evaluate(el => getComputedStyle(el, '::before').maskImage), /data:image\/svg/);
    await page.route('**/missing-thumbnail.png', route => route.fulfill({
      path: path.join(root, 'icons', 'icon-192.png'), contentType: 'image/png'
    }));
    await broken.evaluate(image => new Promise((resolve, reject) => {
      const source = image.getAttribute('src');
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', reject, { once: true });
      image.removeAttribute('src');
      image.src = source;
    }));
    assert.equal(await broken.getAttribute('data-thumbnail-error'), null);
    assert.equal(await page.evaluate(() => state.items.some(item => item.imageUrl === '/missing-thumbnail.png')), true);
    const valid = page.locator('.gallery-card img[src="/icons/icon-192.png"]').first();
    await valid.scrollIntoViewIfNeeded();
    await valid.evaluate(image => image.decode());
    assert.deepEqual(await valid.evaluate(image => [image.loading, getComputedStyle(image).objectFit]), ['lazy', 'cover']);
    const long = page.locator('.gallery-card-title').filter({ hasText: longName }).first();
    assert.equal(await long.getAttribute('title'), longName);
    assert.equal(await long.evaluate(el => getComputedStyle(el).webkitLineClamp), '2');

    await page.evaluate(() => switchTab('analytics', { animate: false }));
    const colors = async expected => {
      assert.equal(await body.getAttribute('data-theme'), expected);
      assert.equal(await page.evaluate(() => {
        const ink = getComputedStyle(document.body).getPropertyValue('--dock-ink').trim();
        const legend = appState.storeChartInstance.options.plugins.legend.labels.color;
        const ticks = appState.monthChartInstance.options.scales.y.ticks.color;
        const stat = getComputedStyle(document.querySelector('.analytics-kpi strong')).color;
        const contrast = state.settings.theme === 'light' || document.body.dataset.theme === 'light'
          ? stat !== 'rgb(255, 255, 255)'
          : stat !== 'rgb(15, 23, 42)';
        return contrast && ink === legend && ink === ticks;
      }), true);
    };
    for (const mode of ['dark', 'light']) {
      for (const glass of ['clear', 'frosted']) {
        await page.evaluate(({ mode, glass }) => { applyUiTheme(mode); applyGlassStyle(glass); }, { mode, glass });
        await colors(mode);
      }
    }
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.evaluate(() => applyUiTheme('auto'));
    await colors('dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.body.dataset.theme === 'light');
    await colors('light');
    assert.equal(await body.getAttribute('data-event-art'), 'halloween');
    const measures = await page.locator('.analytics-kpi strong, .analytics-forecast em').evaluateAll(nodes =>
      nodes.map(el => ({ amount: el.textContent, overflow: el.scrollWidth - el.clientWidth, clipped: getComputedStyle(el).textOverflow }))
    );
    assert(measures.some(({ amount }) => amount.replace(/[^\d]/g, '').length > 12));
    assert(measures.every(({ overflow, clipped }) => overflow <= 1 && clipped === 'clip'));
    await page.evaluate(() => switchTab('settings', { animate: false }));
    await page.waitForTimeout(750);
    await page.evaluate(() => {
      let queued = 0;
      const raf = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => { queued++; return raf(callback); };
      window.idleFrames = () => queued;
    });
    await page.waitForTimeout(700);
    assert.equal(await page.evaluate(() => idleFrames()), 0);
    assert.deepEqual(errors, []);
    console.log('PASS progressive header, keyboard, thumbnail recovery, live analytics theme tokens and idle frames');
  } finally {
    await context.close();
  }
}

async function checkPwa(chromium, url) {
  const context = await chromium.launchPersistentContext('', {
    executablePath: process.env.QA_BROWSER, headless: true, args: [`--app=${url}`],
    viewport: { width: 360, height: 640 }, reducedMotion: 'reduce'
  });
  try {
    await context.addInitScript(data => localStorage.setItem('fctV2', JSON.stringify(data)), fixture());
    const page = context.pages().find(tab => tab.url().startsWith(url)) || context.pages()[0];
    await page.goto(url, { waitUntil: 'load' });
    assert.equal(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches), true);
    await page.reload({ waitUntil: 'load' });
    assert.equal(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches), true);
    await page.waitForFunction(() => window.state && window.Chart && document.body.style.getPropertyValue('--bottom-nav-height'));
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 });
    assert.equal(await page.evaluate(async () => {
      const cacheName = (await caches.keys()).find(name => name.startsWith('figure-tracker-'));
      if (!cacheName) return false;
      const cache = await caches.open(cacheName);
      const imports = JSON.parse(document.querySelector('script[type="importmap"]')?.textContent || '{}').imports ?? {};
      const moduleUrl = name => imports['./js/' + name] ?? './js/' + name;
      return Boolean(await cache.match(moduleUrl('main.js')) && await cache.match(moduleUrl('catalog-import.js')) &&
        await cache.match(moduleUrl('catalog-sources.js')));
    }), true);
    for (const tab of Object.keys(targets)) await endOfPane(page, tab, 'PWA 360×640');
    const cdp = await context.newCDPSession(page);
    let safeArea = 'native CSS env override';
    try {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: { bottom: 31 } });
    } catch {
      safeArea = 'CSS inset simulation';
      await page.evaluate(() => document.body.style.setProperty('--bottom-nav-inset', '31px'));
    }
    await page.waitForFunction(() => Math.abs(innerHeight - document.getElementById('appSidebar').getBoundingClientRect().bottom - 31) < 1);
    await page.evaluate(() => { document.getElementById('appSidebar').style.paddingBlockEnd = '23px'; });
    await page.waitForFunction(() => parseFloat(document.body.style.getPropertyValue('--bottom-nav-height')) > 75);
    await endOfPane(page, 'settings', 'PWA taller Dock and safe area');
    await page.locator('#settingsPane').evaluate(el => el.scrollTo({ top: 0, behavior: 'instant' }));
    await page.locator('.local-backups-list').evaluate(el => el.scrollIntoView({ block: 'end', behavior: 'instant' }));
    assert.equal(await page.locator('.local-backups-list').evaluate(el => el.getBoundingClientRect().bottom <=
      document.getElementById('appSidebar').getBoundingClientRect().top - 15), true);
    console.log(`PASS standalone-window layout for all eight panes, service worker and automatic scroll with taller Dock (${safeArea})`);
  } finally {
    await context.close();
  }
}

async function main() {
  const server = serve();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    await checkViewportMatrix(browser, url);
    await checkHeaderAndMedia(browser, url);
    await checkPwa(chromium, url);
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
