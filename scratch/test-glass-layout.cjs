const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const motionChecks = require('./liquid-motion-checks.cjs');
const opticsChecks = require('./glass-optics-checks.cjs');
const sharedTransitionChecks = require('./shared-transition-checks.cjs');
const gestureChecks = require('./interactive-gesture-checks.cjs');
const orderTransitionChecks = require('./order-transition-checks.cjs');

const root = path.resolve(__dirname, '..');
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };

function displayedBackground() {
  const frame = [...document.querySelectorAll('.background-frame')]
    .find(layer => getComputedStyle(layer).opacity === '1' && layer.style.backgroundImage.startsWith('url('));
  return frame?.style.backgroundImage || '';
}
const server = http.createServer((request, response) => {
  try {
    let file = path.resolve(root, '.' + decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
    if (file !== root && !file.startsWith(root + path.sep)) throw Error('Invalid path');
    if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
    response.end(fs.readFileSync(file));
  } catch {
    response.statusCode = 404;
    response.end('Not found');
  }
});

async function main() {
  const serving = process.argv.includes('--serve');
  await new Promise((resolve, reject) => {
    server.once('error', error => {
      if (error.code === 'EADDRINUSE' && serving) server.listen(0, '127.0.0.1', resolve);
      else reject(error);
    });
    server.listen(serving ? 8765 : 0, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  if (serving) {
    console.log(`Preview: ${url}`);
    return;
  }
  const playwright = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const gesturesOnly = process.argv.includes('--gestures');
  const ordersOnly = process.argv.includes('--orders');
  const engine = gesturesOnly && process.argv.includes('--firefox') ? 'firefox' : 'chromium';
  let browser;
  let failed = 0;
  const check = async (name, fn) => {
    try {
      await fn();
      console.log(`PASS ${name}`);
    } catch (error) {
      failed++;
      console.error(`FAIL ${name}: ${error.message}`);
    }
  };
  try {
    browser = await playwright[engine].launch({ headless: true, ...(process.env.QA_BROWSER ? { executablePath: process.env.QA_BROWSER } : {}) });
    if (gesturesOnly) {
      await gestureChecks({ check, browser, url, engine });
      process.exitCode = failed ? 1 : 0;
      return;
    }
    if (ordersOnly) {
      await orderTransitionChecks({ check, browser, url });
      process.exitCode = failed ? 1 : 0;
      return;
    }
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const errors = [];
    const consoleErrors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const url = message.location().url;
      consoleErrors.push(url ? `${message.text()} (${url})` : message.text());
    });
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => typeof window.openEntityDetail === 'function' && window.tailwind);
    await page.evaluate(() => {
      const photos = ['icon-192.png', 'icon-512.png', 'icon-180.png', 'maskable-192.png', 'maskable-512.png', 'icon-48.png', 'icon-32.png'].map(p => `${location.origin}/icons/${p}`);
      state.items = Array.from({ length: 12 }, (_, index) => ({
        id: `qa-${index}`, name: `Figure ${index + 1} - Collector Edition`,
        orderNumber: `ORDER-${index}`, orderName: `November collection ${index + 1}`,
        store: index % 2 ? 'Good Smile' : 'AmiAmi', region: 'Япония', priceOriginal: 180, currency: 'EUR',
        status: index % 2 ? 'Получено' : 'Депозит оплачен', deposit: 20, releaseDate: '2026-11',
        imageUrls: photos, imageUrl: photos[0], createdAt: index,
        tasks: [{ id: 'task', title: 'Review payment', type: 'payment', dueDate: '2026-11-30', done: false }],
        comments: [{ id: 'comment', type: 'note', text: 'A note with a long reference: ' + 'x'.repeat(160), createdAt: Date.now() }]
      }));
      state.wishlist = [{ ...state.items[0], id: 'qa-wish', priority: 'high' }];
      state.rates = { EUR: 1, USD: .9, JPY: .006, UAH: .025 };
      state.ratesAt = Date.now();
      renderAll();
      showRatesBadge();
      switchTab('collection');
    });

    await check('New and edited forms preserve status keys', async () => {
      await page.evaluate(() => clearForm());
      assert.equal(await page.locator('#fStatus').inputValue(), 'Не оплачено');
      await page.evaluate(() => editItem('qa-0'));
      assert.equal(await page.locator('#fStatus').inputValue(), 'Депозит оплачен');
      assert.equal(await page.locator('#fDateMonth').inputValue(), 'Ноябрь');
      await page.evaluate(() => saveItem());
      assert.equal(await page.evaluate(() => state.items.find(i => i.id === 'qa-0').status), 'Депозит оплачен');
      assert.equal(await page.evaluate(() => state.items.find(i => i.id === 'qa-0').releaseDate), 'Ноябрь 2026');
      await page.evaluate(() => backToOrders());
    });
    for (const density of ['compact', 'comfortable']) {
      for (const lang of ['ru', 'en']) {
        await check(`1230px ${density}/${lang} header stays on one row`, async () => {
          await page.setViewportSize({ width: 1230, height: 955 });
          await page.evaluate(async ({ density, lang }) => {
            applyUiDensity(density);
            const { setLang } = await import('/js/i18n.js');
            setLang(lang);
          }, { density, lang });
          const boxes = await page.evaluate(() => ['#globalSearchInput', '#addItemBtn', '.spatial-brand', '.workspace-more summary'].map(selector => document.querySelector(selector).getBoundingClientRect().toJSON()));
          assert(boxes[0].width >= 320, JSON.stringify(boxes));
          const centers = boxes.map(r => r.y + r.height / 2);
          assert(Math.max(...centers) - Math.min(...centers) < 2, JSON.stringify(boxes));
          assert(boxes[3].right < 1230, JSON.stringify(boxes));
        });
      }
    }
    await page.evaluate(async () => { applyUiDensity('compact'); const { setLang } = await import('/js/i18n.js'); setLang('ru'); });
    await check('Data menu opens and closes on an outside click', async () => {
      await page.locator('#headerDataMenu summary').click();
      assert(await page.locator('#importBtn').isVisible());
      assert(await page.locator('#exportBtn').isVisible());
      assert(await page.locator('#backupBtn').isVisible());
      await page.locator('#globalSearchInput').click();
      await page.locator('#exportBtn').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#exportBtn').isVisible(), false);
    });
    await check('Tags scroll in the filter popover and the background action is in the header menu', async () => {
      await page.evaluate(() => {
        state.items[0].tags = Array.from({ length: 60 }, (_, i) => `Collection tag ${i + 1}`);
        renderSidebarTags();
      });
      await page.locator('#filterToggle').click();
      const sizes = await page.evaluate(() => {
        const cloud = document.querySelector('#sidebarTagCloud');
        const widget = document.querySelector('.sidebar-widget');
        return { height: cloud.clientHeight, scroll: cloud.scrollHeight, gap: widget.getBoundingClientRect().bottom - cloud.getBoundingClientRect().bottom };
      });
      assert(sizes.height > 144 && sizes.scroll > sizes.height, JSON.stringify(sizes));
      assert(sizes.gap <= 16, JSON.stringify(sizes));
      await page.keyboard.press('Escape');
      await page.locator('#workspaceFilters').waitFor({ state: 'hidden' });
      assert.equal(await page.locator('#glassToggleBtn').count(), 0);
      await page.waitForFunction(displayedBackground);
      const before = await page.evaluate(displayedBackground);
      await page.locator('#headerDataMenu summary').click();
      await page.locator('#changeBackgroundBtn').click();
      await page.waitForFunction(old => [...document.querySelectorAll('.background-frame')].some(layer =>
        getComputedStyle(layer).opacity === '1' &&
        layer.style.backgroundImage.startsWith('url(') && layer.style.backgroundImage !== old
      ), before);
      assert.equal(await page.locator('#headerDataMenu').evaluate(e => e.open), false);
    });
    await check('Background candidates use product photos, including wishlist, and skip videos', async () => {
      const urls = await page.evaluate(async () => {
        const { getProductBackgroundUrls } = await import('/js/app-background.js');
        return getProductBackgroundUrls({
          items: [{ imageUrl: 'https://example.com/cover.jpg', imageUrls: ['https://example.com/detail.jpg'], media: [{ url: 'https://example.com/clip.mp4', mediaType: 'video' }] }],
          wishlist: [{ media: [{ url: 'https://example.com/wish.png', mediaType: 'photo' }] }]
        });
      });
      assert.deepEqual(urls, ['https://example.com/cover.jpg', 'https://example.com/detail.jpg', 'https://example.com/wish.png']);
      assert((await page.evaluate(displayedBackground)).includes('/icons/'));
    });
    await check('Startup selects a product photo from the saved fctV2 state', async () => {
      const storedContext = await browser.newContext({ serviceWorkers: 'block' });
      try {
        await storedContext.addInitScript(origin => {
          localStorage.setItem('fctV2', JSON.stringify({ items: [{ id: 'stored', name: 'Stored figure', orderNumber: 'stored', status: 'Получено', imageUrl: origin + '/icons/icon-192.png' }], wishlist: [], rates: { EUR: 1, JPY: .006, UAH: .025 }, ratesAt: Date.now() }));
        }, url);
        const storedPage = await storedContext.newPage();
        await storedPage.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
        await storedPage.waitForFunction(() => [...document.querySelectorAll('.background-frame')].some(layer =>
          getComputedStyle(layer).opacity === '1' && layer.style.backgroundImage.includes('/icons/icon-192.png')
        ));
      } finally {
        await storedContext.close();
      }
    });
    for (const width of [1440, 1230, 1100, 1024, 768, 430, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => { closeFilters(); switchTab('collection'); });
      await check(`${width}px workspace fits the viewport`, async () => {
        const sizes = await page.evaluate(() => {
          const main = document.querySelector('main');
          const r = main.getBoundingClientRect();
          return { left: r.left, right: r.right, width: r.width, inner: innerWidth, scroll: main.scrollWidth, client: main.clientWidth, searchWidth: document.querySelector('#globalSearchInput').getBoundingClientRect().width };
        });
        assert(sizes.left >= 0 && sizes.right <= width + 1, JSON.stringify(sizes));
        assert(sizes.width >= (width <= 1024 ? width - 56 : width - 300), JSON.stringify(sizes));
        assert(sizes.scroll <= sizes.client + 1, JSON.stringify(sizes));
        assert(sizes.searchWidth >= (width > 1024 ? 320 : 250), JSON.stringify(sizes));
      });
      if (width <= 1024) {
        await check(`${width}px More navigation closes after choosing a section`, async () => {
          await page.locator('#dockMore').click();
          await page.locator('#dockExtra [data-tab="settings"]').click();
          assert.equal(await page.evaluate(() => appState.currentTab), 'settings');
          assert.equal(await page.locator('#dockMore').getAttribute('aria-expanded'), 'false');
          await page.locator('#dockExtra').waitFor({ state: 'hidden' });
          await page.evaluate(() => switchTab('collection'));
        });
      }
      await check(`${width}px search is visible and opens the selected entity`, async () => {
        await page.locator('#globalSearchInput').fill('Figure');
        await page.waitForFunction(() => !document.querySelector('#globalSearchResults').hidden);
        const box = page.locator('#globalSearchResults');
        assert(await box.isVisible());
        const r = await box.boundingBox();
        assert(r.x >= 0 && r.x + r.width <= width + 1, JSON.stringify(r));
        await box.locator('button').first().click();
        assert(await page.locator('#modalOverlay').isVisible());
        await page.evaluate(() => { closeModal(); setGlobalSearch(''); });
      });
    }
    for (const width of [1440, 430, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const tab of ['collection', 'wishlist', 'gallery', 'calendar', 'analytics', 'shelf', 'cancelled', 'settings']) {
        await check(`${width}px ${tab} pane has no horizontal overflow`, async () => {
          await page.evaluate(t => { setGlobalSearch(''); switchTab(t); }, tab);
          const size = await page.locator(tab === 'collection' ? '#detailPane' : `#${tab}Pane`).evaluate(e => ({ scroll: e.scrollWidth, width: e.clientWidth }));
          assert(size.width > 0 && size.scroll <= size.width + 1, JSON.stringify(size));
        });
      }
    }
    await page.evaluate(() => switchTab('collection'));
    await check('Loaded exchange rates survive subsequent UI renders', async () => {
      await page.evaluate(() => { showRatesBadge(); render(); });
      assert((await page.locator('#ratesBadge').textContent()).includes('1 USD'));
    });
    await check('Gallery filters and column count fit mobile', async () => {
      await page.evaluate(() => switchTab('gallery'));
      assert((await page.locator('#gallerySearch').boundingBox()).width > 250);
      assert.equal(await page.locator('#colLabel').textContent(), '2');
      await page.evaluate(() => switchTab('collection'));
    });
    await page.setViewportSize({ width: 390, height: 844 });
    for (const type of ['collection', 'wishlist']) {
      await page.evaluate(t => openEntityDetail(t, t === 'wishlist' ? 'qa-wish' : 'qa-0'), type);
      await check(`${type}: mobile actions and thumbnails are reachable`, async () => {
        const metrics = await page.evaluate(() => {
          const modal = document.querySelector('.entity-detail-modal');
          const actions = document.querySelector('.modal-side-actions').getBoundingClientRect();
          return { actions: actions.toJSON(), width: modal.clientWidth, scroll: modal.scrollWidth, thumbs: document.querySelector('.entity-detail-thumbs').getBoundingClientRect().height };
        });
        assert(metrics.actions.bottom <= 844 && metrics.actions.left >= 0, JSON.stringify(metrics));
        assert(metrics.scroll <= metrics.width + 1, JSON.stringify(metrics));
        assert(metrics.thumbs >= 52, JSON.stringify(metrics));
      });
      await check(`${type}: media collapses while scrolling`, async () => {
        const before = await page.locator('.entity-detail-media-shell').evaluate(e => e.getBoundingClientRect().height);
        await page.locator('.entity-detail-modal').evaluate(e => { e.scrollTop = 240; });
        await page.waitForTimeout(250);
        const after = await page.locator('.entity-detail-media-shell').evaluate(e => e.getBoundingClientRect().height);
        assert(after < before - 40, `${before} -> ${after}`);
        assert.equal(await page.locator('.entity-detail-thumbs').isVisible(), false);
      });
      await page.evaluate(() => closeModal());
    }
    await check('Detail thumbnails and lightbox follow media indices', async () => {
      await page.evaluate(() => openEntityDetail('collection', 'qa-0'));
      await page.waitForTimeout(250);
      assert.equal(await page.locator('.entity-detail-modal').evaluate(e => e.scrollTop), 0);
      await page.locator('[data-media-index="4"]').click();
      assert.equal(await page.evaluate(() => appState.entityDetail.mediaIndex), 4);
      await page.locator('#modalImgNext').click();
      assert.equal(await page.evaluate(() => appState.entityDetail.mediaIndex), 5);
      await page.evaluate(() => openLightboxFromDetail());
      assert(await page.locator('#lightboxOverlay').isVisible());
      await page.locator('.lightbox-next').click();
      assert.equal(await page.evaluate(() => appState.lightboxIndex), 6);
      await page.waitForTimeout(160);
      await page.locator('.lightbox-prev').click();
      assert.equal(await page.evaluate(() => appState.lightboxIndex), 5);
      await page.locator('.lightbox-close').click();
      assert(await page.locator('#modalOverlay').isVisible());
      await page.locator('#modalClose').click();
    });
    await page.evaluate(() => { closeLightbox(); closeModal(); });
    await check('Only long release messages animate', async () => {
      await page.evaluate(() => {
        const banner = document.querySelector('#releaseBanner');
        banner.style.display = 'flex';
        banner.innerHTML = '<div class="release-ticker"><div class="release-ticker-track"><span class="release-ticker-text">Short</span></div></div>';
        updateReleaseTickerState();
      });
      assert.equal(await page.locator('.release-ticker').evaluate(e => e.classList.contains('is-marquee')), false);
      await page.locator('.release-ticker-text').evaluate(e => { e.textContent = 'Next release in November - '.repeat(20); });
      await page.evaluate(() => updateReleaseTickerState());
      assert.equal(await page.locator('.release-ticker-track').evaluate(e => getComputedStyle(e).animationName), 'releaseTickerScroll');
    });
    const originalState = await page.evaluate(() => JSON.parse(JSON.stringify(state)));
    await page.setViewportSize({ width: 1230, height: 955 });
    await page.evaluate(() => {
      const peer = { ...structuredClone(state.items[0]), id: 'cancel-peer', name: 'Cancelled figure with a long name '.repeat(5), status: 'Полностью оплачено', tracking: 'CANCEL-TRACK', tasks: [{ id: 'cancel-task', title: 'Cancelled only reminder', done: false }], comments: [] };
      state.items.push(peer);
      appState.selectedOrder = 'ORDER-0';
      switchTab('collection');
    });
    await check('Dismissed cancellation confirmation leaves order unchanged', async () => {
      page.once('dialog', dialog => dialog.dismiss());
      await page.locator('[data-cancel-order="ORDER-0"]').click();
      assert.equal(await page.evaluate(() => state.items[0].status), 'Депозит оплачен');
    });
    await check('Cancelling an order archives all its items without deleting data', async () => {
      page.once('dialog', dialog => dialog.accept());
      await page.locator('[data-cancel-order="ORDER-0"]').click();
      const result = await page.evaluate(() => ({
        tab: appState.currentTab, count: state.items.length, active: getOrders().some(o => o.orderNumber === 'ORDER-0'),
        items: state.items.filter(i => i.orderNumber === 'ORDER-0').map(i => ({ status: i.status, previous: i.statusBeforeCancellation, cancelledAt: i.cancelledAt, photos: i.imageUrls.length, tasks: i.tasks.length, deposit: i.deposit, history: i.comments.some(c => c.type === 'system' && c.text.includes('Заказ отменён')) })),
        dashboard: document.querySelector('#detailPane').textContent,
        gallery: document.querySelector('#galleryGrid').textContent,
        reminders: state.bannerData.unpaidItems.map(i => i.id)
      }));
      assert.equal(result.tab, 'cancelled');
      assert.equal(result.count, 13);
      assert.equal(result.active, false);
      assert.deepEqual(result.items.map(i => i.previous), ['Депозит оплачен', 'Полностью оплачено']);
      assert(result.items.every(i => i.status === 'Отменено' && i.cancelledAt > 0 && i.photos === 7 && i.tasks === 1 && i.deposit === 20 && i.history));
      assert(!result.dashboard.includes('Cancelled only reminder'));
      assert(!result.gallery.includes('Cancelled figure with a long name'));
      assert(!result.reminders.includes('cancel-peer') && !result.reminders.includes('qa-0'));
      assert.equal(await page.locator('.archive-order').count(), 1);
      assert.equal(await page.locator('[data-archive-kind="cancelled"] [data-archive-count]').textContent(), '1');
    });
    await check('Cancelled order search and mobile archive fit within 390px', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('#cancelledSearch').fill('no-such-order');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.archive-order').count(), 0);
      await page.locator('#cancelledSearch').fill('ORDER-0');
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.archive-order').count(), 1);
      const size = await page.locator('#cancelledPane').evaluate(e => ({ scroll: e.scrollWidth, width: e.clientWidth }));
      assert(size.scroll <= size.width + 1, JSON.stringify(size));
      if (process.env.QA_ARTIFACT_DIR) await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, 'cancelled-390.png') });
    });
    await check('Cancellation persists across reload and retains editable notes/media', async () => {
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForFunction(() => typeof window.openEntityDetail === 'function');
      assert.equal(await page.evaluate(() => appState.currentTab), 'cancelled');
      await page.locator('[data-archive-kind="cancelled"]').click();
      await page.locator('#cancelledOrdersGrid [data-shared-id="ORDER-0"]').click();
      await page.locator('#orderDetailPane [data-shared-id="cancel-peer"]').click();
      assert.equal(await page.locator('.entity-detail-thumb').count(), 7);
      assert.equal(await page.locator('#modalReceive').isVisible(), false);
      await page.evaluate(() => { closeModal(); editItem('cancel-peer'); });
      assert.equal(await page.locator('#fStatus').inputValue(), 'Отменено');
      await page.evaluate(() => saveItem());
      const item = await page.evaluate(() => state.items.find(i => i.id === 'cancel-peer'));
      assert.equal(item.status, 'Отменено');
      assert.equal(item.statusBeforeCancellation, 'Полностью оплачено');
      assert(item.cancelledAt > 0);
      assert.equal(item.imageUrls.length, 7);
      assert.equal(item.tasks[0].title, 'Cancelled only reminder');
    });
    await check('Restoring from detail returns previous statuses and active reminders', async () => {
      await page.locator('#orderDetailPane [data-restore-order="ORDER-0"]').click();
      const result = await page.evaluate(() => ({
        statuses: state.items.filter(i => i.orderNumber === 'ORDER-0').map(i => i.status),
        count: state.items.length, active: getOrders().some(o => o.orderNumber === 'ORDER-0'),
        reminders: state.bannerData.unpaidItems.map(i => i.id)
      }));
      assert.deepEqual(result.statuses, ['Депозит оплачен', 'Полностью оплачено']);
      assert.equal(result.count, 13);
      assert(result.active && result.reminders.includes('qa-0'));
      assert.equal(await page.locator('.archive-order').count(), 0);
    });
    await check('Cancelling one item leaves an order with pending items active', async () => {
      await page.evaluate(() => { switchTab('collection'); editItem('cancel-peer'); });
      await page.locator('#fStatus').selectOption('Отменено');
      await page.evaluate(() => saveItem());
      assert.equal(await page.locator('[data-archive-kind="cancelled"] [data-archive-count]').textContent(), '0');
      assert.equal(await page.locator('#ordersGrid [data-shared-id="ORDER-0"]').count(), 1);
      await page.evaluate(() => openEntityDetail('collection', 'cancel-peer'));
      await page.locator('#entityOrderActions button').click();
      assert.equal(await page.evaluate(() => state.items.find(i => i.id === 'cancel-peer').status), 'Полностью оплачено');
    });
    await page.evaluate(async saved => {
      Object.assign(state, saved);
      appState.selectedOrder = null;
      const { persist } = await import('/js/state.js');
      persist();
      renderAll();
    }, originalState);
    await motionChecks({ check, page, browser, url });
    await opticsChecks({ check, page, browser, url });
    await sharedTransitionChecks({ check, page, browser, url });
    await gestureChecks({ check, browser, url, engine });
    await orderTransitionChecks({ check, browser, url });
    if (process.env.QA_ARTIFACT_DIR) {
      fs.mkdirSync(process.env.QA_ARTIFACT_DIR, { recursive: true });
      for (const [width, theme] of [[1440, 'dark'], [1440, 'light'], [1230, 'light'], [390, 'dark'], [430, 'light']]) {
        await page.setViewportSize({ width, height: width > 768 ? 1000 : 900 });
        await page.evaluate(t => { applyUiTheme(t); setGlobalSearch(''); switchTab('collection'); }, theme);
        await page.waitForTimeout(250);
        await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, `glass-${width}-${theme}.png`) });
      }
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => { applyUiTheme('dark'); openEntityDetail('collection', 'qa-0'); });
      await page.waitForFunction(() => !document.getElementById('modalOverlay').dataset.motionPhase);
      await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, 'glass-390-detail.png') });
      await page.evaluate(() => { closeModal(); switchTab('gallery'); });
      await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
      await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, 'glass-390-gallery.png') });
      await page.setViewportSize({ width: 1440, height: 1000 });
      await page.evaluate(() => openEntityDetail('collection', 'qa-0'));
      await page.waitForFunction(() => !document.getElementById('modalOverlay').dataset.motionPhase);
      await page.screenshot({ path: path.join(process.env.QA_ARTIFACT_DIR, 'glass-1440-detail.png') });
    }
    await check('No runtime JavaScript or console errors', async () => assert.deepEqual([...errors, ...consoleErrors], []));
    process.exitCode = failed ? 1 : 0;
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
