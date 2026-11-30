const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startServer } = require('./performance-stress.cjs');
const probe = require('./performance-probe.cjs');

const photo = '/icons/icon-192.png';
const secondPhoto = '/icons/icon-512.png';
const note = { id: 'note', type: 'note', text: 'Invoice and payment reference' };
const task = { id: 'task', title: 'Save invoice', done: false };
const row = (id, orderNumber, status, extra = {}) => ({
  id, orderNumber, orderName: `Order ${orderNumber}`, store: 'Good Smile', name: `Figure ${id}`,
  status, priceOriginal: 100, currency: 'EUR', imageUrls: [photo, secondPhoto], ...extra
});

async function checkRules() {
  const { completionDate, groupOrders, orderLifecycle, receiptProgress, receiveItems, undoReceipt } = await import('../js/order-lifecycle.js');
  const { cancelOrderItems, restoreOrderItems } = await import('../js/order-cancellation.js');
  const { getCollectionTotals } = await import('../js/collection-view.js');
  const { itemCoverMedia, itemMediaEntries } = await import('../js/item-media.js');
  const { exportStateToJson, migrateData } = await import('../js/data-portability.js');
  const legacy = row('legacy', 'LEGACY', 'received', { hidden: true, shippingEur: 21 });
  const mixed = [row('delivered', 'MIXED', 'received'), row('pending', 'MIXED', 'В пути')];
  assert.equal(cancelOrderItems(mixed, 'MIXED', 'cancelled'), 1);
  assert.equal(mixed[0].status, 'received');
  assert.equal(orderLifecycle(mixed), 'received');
  assert.equal(restoreOrderItems(mixed, 'MIXED', 'restored'), 1);
  assert.equal(orderLifecycle(mixed), 'active');
  const order = [row('one', 'PART', 'В пути', { deposit: 18, comments: [note], tasks: [task] }),
    row('two', 'PART', 'Депозит оплачен', { deposit: 25 }), row('three', 'PART', 'Отменено', { priceOriginal: 9000 })];
  assert.equal(orderLifecycle([legacy]), 'received');
  assert.equal(completionDate([legacy], 'received'), 0);
  assert.equal(orderLifecycle([row('hidden', 'HIDDEN', 'В пути', { hidden: true })]), 'active');
  assert.equal(orderLifecycle([order[2]]), 'cancelled');
  assert.equal(receiveItems([order[0]], 'received', 100), 1);
  assert.deepEqual(receiptProgress(order), { received: 1, total: 2 });
  assert.equal(orderLifecycle(order), 'active');
  assert.equal(getCollectionTotals(groupOrders([legacy, ...order])).remainingGoods, 75);
  assert.equal(getCollectionTotals(groupOrders([legacy, ...order])).remaining, 75);
  assert.equal(receiveItems(order, 'received', 200), 1);
  assert.equal(orderLifecycle(order), 'received');
  assert.equal(completionDate(order, 'received'), 200);
  const totals = getCollectionTotals(groupOrders([legacy, ...order]));
  assert.deepEqual([totals.goodsTotal, totals.total, totals.remaining, totals.remainingGoods], [300, 321, 0, 0]);
  const roundTrip = migrateData(exportStateToJson({ items: order }), {}).items;
  assert.equal(completionDate(roundTrip, 'received'), 200);
  assert.equal(undoReceipt(roundTrip, 'Не оплачено', 'corrected'), 2);
  assert.deepEqual(roundTrip.map(item => item.status), ['В пути', 'Депозит оплачен', 'Отменено']);
  assert.equal(roundTrip[0].deposit, 18);
  assert.equal(roundTrip[0].comments[0].text, note.text);
  assert.equal(roundTrip[0].tasks[0].id, task.id);
  assert.deepEqual(roundTrip[0].imageUrls, order[0].imageUrls);
  undoReceipt([legacy], 'В пути', 'corrected');
  assert.equal(legacy.status, 'В пути');
  assert.equal(itemCoverMedia({ imageUrls: [photo] }), photo);
  assert.equal(itemCoverMedia({ imageUrl: secondPhoto, imageUrls: [photo, secondPhoto] }), secondPhoto);
  assert.equal(itemCoverMedia({ mediaOrdered: true, media: [photo, secondPhoto], imageUrl: secondPhoto }), photo);
  assert.equal(itemMediaEntries({ mediaOrdered: true, media: [], imageUrl: photo }).length, 0);
  assert.equal(itemMediaEntries({ media: [{ url: photo, thumbUrl: secondPhoto }] })[0].url, photo);
  assert.equal(itemCoverMedia({ mediaOrdered: true, media: [{ url: '/clip.webm', thumbUrl: photo }] }).url, photo);
  console.log('PASS lifecycle, legacy records, receipt correction, backup compatibility, totals and cover selection');
}

const fixtures = [
  row('single', 'SINGLE', 'В пути', { deposit: 12, comments: [note], tasks: [task] }),
  row('partial-a', 'PART', 'В пути'), row('partial-b', 'PART', 'Депозит оплачен', { deposit: 25 }),
  row('partial-c', 'PART', 'Отменено', { cancelledAt: 200, cancellationReason: 'No stock' }),
  row('old', 'OLD', 'Получено', { hidden: true, shippingEur: 21 }),
  row('hidden', 'HIDDEN', 'В пути', { hidden: true }),
  row('cancel', 'CANCEL', 'В пути', { deposit: 42, comments: [note], tasks: [task] }),
  ...Array.from({ length: 16 }, (_, i) => row(`archive-${i}`, `ARCHIVE-${i}`, 'Получено', { receivedAt: 1750000000000 + i * 10 }))
];

async function openFixture(browser, url, width, instrument = false) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 920 },
    serviceWorkers: 'block', hasTouch: width < 500, isMobile: width < 500 });
  if (instrument) await context.addInitScript(probe);
  await context.addInitScript(items => {
    if (localStorage.getItem('fctV2')) return;
    localStorage.setItem('fctV2', JSON.stringify({ items, wishlist: [], ratesAt: Date.now(),
      settings: { theme: 'dark', glassStyle: 'frosted', eventThemes: { mode: 'standard' } } }));
  }, fixtures);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('#ordersGrid') && window.Chart);
  return { context, page, errors };
}

const card = (page, kind, number) => page.locator(`[data-shared-source="order-${kind}"][data-shared-id="${number}"]`);
const segment = (page, kind) => page.locator(`[data-archive-kind="${kind}"]`);
const waitFlight = page => page.waitForFunction(() => !document.querySelector('.shared-stage, [data-motion-phase]'));

async function archiveChain(page, number) {
  const source = card(page, 'archive', number);
  await source.scrollIntoViewIfNeeded();
  await source.locator('img').first().evaluate(image => image.decode());
  await source.evaluate(node => {
    window.archiveOrigin = node;
    node.addEventListener('click', () => {
      window.archiveOpeningScroll = document.getElementById('cancelledPane').scrollTop;
    }, { capture: true, once: true });
  });
  await source.click();
  const scroll = await page.evaluate(() => window.archiveOpeningScroll);
  assert(scroll > 0);
  await page.locator('.shared-stage-order').waitFor({ state: 'attached' });
  await waitFlight(page);
  const panel = page.locator('#view-cancelled #orderDetailPane');
  await panel.locator('.figure-card').first().click();
  await page.locator('.shared-stage-detail').waitFor({ state: 'attached' });
  await waitFlight(page);
  await page.locator('#modalImg').click();
  await page.locator('#lightboxOverlay').waitFor({ state: 'visible' });
  await waitFlight(page);
  await page.evaluate(() => history.back());
  await page.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
  await page.evaluate(() => history.back());
  await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
  await page.evaluate(() => history.back());
  await page.locator('#orderDetailPane').waitFor({ state: 'hidden' });
  assert.equal(await source.evaluate(node => node === window.archiveOrigin), true);
  assert.equal(await page.locator('#cancelledPane').evaluate(pane => pane.scrollTop), scroll);
  assert.equal(await page.evaluate(() => appState.currentTab), 'cancelled');
}

async function browserLifecycle(browser, url, width) {
  const { context, page, errors } = await openFixture(browser, url, width);
  try {
    await card(page, 'grid', 'SINGLE').click();
    await page.locator('.order-secondary-actions button[onclick^="receiveWholeOrder"]').click();
    assert.equal(await card(page, 'grid', 'SINGLE').count(), 0);
    await card(page, 'grid', 'PART').click();
    await waitFlight(page);
    await page.locator('#orderDetailPane [data-shared-id="partial-a"]').click();
    await page.locator('#modalReceive').click();
    await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
    assert.match(await page.locator('#orderDetailPane .order-receipt-progress').innerText(), /1.*2/);
    await page.evaluate(() => switchTab('shelf', { animate: false }));
    assert.equal(await page.locator('#shelfGrid [data-shared-id="partial-a"]').count(), 1);
    await page.evaluate(() => switchTab('collection', { animate: false }));
    await page.locator('.order-secondary-actions button[onclick^="receiveWholeOrder"]').click();
    assert.equal(await card(page, 'grid', 'PART').count(), 0);
    await card(page, 'grid', 'CANCEL').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#orderDetailPane [data-cancel-order="CANCEL"]').click();
    assert.equal(await segment(page, 'cancelled').getAttribute('aria-pressed'), 'true');
    assert.equal(await segment(page, 'cancelled').locator('[data-archive-count]').textContent(), '1');
    await card(page, 'archive', 'CANCEL').click();
    await page.locator('#orderDetailPane [data-restore-order="CANCEL"]').click();
    assert.equal(await page.evaluate(() => state.items.find(item => item.id === 'cancel').status), 'В пути');
    await segment(page, 'received').click();
    assert.equal(await segment(page, 'received').locator('[data-archive-count]').textContent(), '19');
    assert.equal(await card(page, 'archive', 'HIDDEN').count(), 0);
    assert.match(await card(page, 'archive', 'OLD').innerText(), /Дата неизвестна|Unknown date/);
    await page.locator('#cancelledSearch').fill('Figure partial-c');
    await page.waitForFunction(() => document.querySelectorAll('#cancelledOrdersGrid .archive-order').length === 1);
    await card(page, 'archive', 'PART').waitFor({ state: 'attached' });
    await page.locator('#cancelledSearch').fill('');
    await page.waitForFunction(() => document.querySelectorAll('#cancelledOrdersGrid .archive-order').length === 19);
    await page.locator('#archiveStore').selectOption('Good Smile');
    assert.equal(await card(page, 'archive', 'PART').count(), 1);
    await page.locator('#archiveStore').selectOption('');
    await page.locator('#archiveSort').selectOption('oldest');
    assert.equal(await page.locator('#cancelledOrdersGrid [data-shared-type="order"]').first().getAttribute('data-shared-id'), 'ARCHIVE-0');
    await page.locator('#archiveSort').selectOption('latest');
    await archiveChain(page, 'ARCHIVE-2');
    await card(page, 'archive', 'SINGLE').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#orderDetailPane [data-correct-receipt="SINGLE"]').click();
    const corrected = await page.evaluate(() => state.items.find(item => item.id === 'single'));
    assert.deepEqual([corrected.status, corrected.deposit, corrected.comments[0].text, corrected.tasks[0].id],
      ['В пути', 12, note.text, task.id]);
    assert.equal(await card(page, 'archive', 'SINGLE').count(), 0);
    await card(page, 'archive', 'OLD').click();
    await page.locator('#receiptCorrectionStatus').selectOption('Полностью оплачено');
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#orderDetailPane [data-correct-receipt="OLD"]').click();
    assert.equal(await page.evaluate(() => state.items.find(item => item.id === 'old').status), 'Полностью оплачено');
    await page.reload({ waitUntil: 'load' });
    await page.evaluate(() => switchTab('cancelled', { animate: false }));
    await card(page, 'archive', 'PART').waitFor({ state: 'attached' });
    await card(page, 'archive', 'ARCHIVE-15').click();
    const remove = page.locator('#orderDetailPane [data-delete-archived-order="ARCHIVE-15"]');
    page.once('dialog', dialog => dialog.dismiss());
    await remove.click();
    assert.equal(await card(page, 'archive', 'ARCHIVE-15').count(), 1);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    const backupCreated = await page.evaluate(async () => {
      const { getLocalBackups } = await import('/js/ui.js');
      return getLocalBackups().some(backup => backup.state?.items?.some(item => item.orderNumber === 'ARCHIVE-15'));
    });
    assert.equal(await card(page, 'archive', 'ARCHIVE-15').count(), 0);
    assert.equal(backupCreated, true);
    await page.evaluate(items => {
      state.items.push(...items);
      switchTab('collection', { animate: false });
    }, [row('mixed-received', 'MIXED', 'Получено', { receivedAt: 1750000000000 }), row('mixed-pending', 'MIXED', 'В пути')]);
    await card(page, 'grid', 'MIXED').click();
    page.once('dialog', dialog => dialog.accept());
    await page.locator('#orderDetailPane [data-cancel-order="MIXED"]').click();
    assert.equal(await segment(page, 'received').getAttribute('aria-pressed'), 'true');
    await card(page, 'archive', 'MIXED').waitFor({ state: 'attached' });
    assert.deepEqual(await page.evaluate(() => state.items.filter(item => item.orderNumber === 'MIXED').map(item => item.status)), ['Получено', 'Отменено']);
    assert.deepEqual(errors, []);
    console.log(`PASS archive UI, receipt/cancellation, history, persistence and shared transitions at ${width}px`);
  } finally { await context.close(); }
}

async function visualChecks(browser, url) {
  const { context, page, errors } = await openFixture(browser, url, 320);
  try {
    for (const value of ['EUR', 'USD', 'JPY', 'UAH', 'GBP', 'CNY']) {
      const result = await page.evaluate(async currency => {
        const { eur } = await import('/js/utils.js');
        const { getCollectionTotals } = await import('/js/collection-view.js');
        state.items = [{ id: 'long', orderNumber: 'LONG', name: 'Long value', priceOriginal: 128246812469.12,
          currency: 'EUR', status: 'Не оплачено', releaseDate: 'Декабрь 2026' }];
        state.settings.displayCurrency = currency;
        const fits = el => el.scrollWidth <= el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis';
        switchTab('collection', { animate: false });
        const active = document.querySelector('#ordersGrid .order-total');
        const activeFits = fits(active) && active.textContent === eur(state.items[0].priceOriginal);
        state.items[0].status = 'Получено';
        switchTab('cancelled', { animate: false });
        const archived = document.querySelector('#cancelledOrdersGrid .order-total');
        const archiveFits = fits(archived) && archived.textContent === active.textContent;
        state.items[0].status = 'Не оплачено';
        switchTab('analytics', { animate: false });
        return [eur(getCollectionTotals([{ items: state.items }]).total), document.querySelector('.analytics-kpi strong').textContent,
          activeFits && archiveFits && [...document.querySelectorAll('.analytics-kpi strong, .analytics-forecast em')].every(fits)];
      }, value);
      assert.deepEqual(result, [result[0], result[0], true]);
    }
    for (const theme of ['dark', 'light', 'auto']) {
      for (const glass of ['clear', 'frosted']) {
        await page.evaluate(async ({ theme, glass }) => {
          const { refreshEventTheme } = await import('/js/event-themes.js');
          state.settings.eventThemes = { mode: 'halloween', decorations: 'off' };
          refreshEventTheme();
          applyUiTheme(theme);
          applyGlassStyle(glass);
        }, { theme, glass });
        assert.equal(await page.evaluate(() => {
          const tokens = getComputedStyle(document.body);
          const reference = document.createElement('span');
          reference.style.color = 'var(--text)';
          document.body.append(reference);
          const textColor = getComputedStyle(reference).color;
          reference.remove();
          return getComputedStyle(document.querySelector('.analytics-kpi strong')).color === textColor &&
            appState.storeChartInstance.options.plugins.legend.labels.color === tokens.getPropertyValue('--dock-ink').trim() &&
            appState.monthChartInstance.options.plugins.tooltip.titleColor === tokens.getPropertyValue('--text').trim();
        }), true);
      }
    }
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.body.dataset.theme === 'dark');
    await page.evaluate(() => { createLocalBackup('manual', true); switchTab('settings', { animate: false }); });
    assert.equal(await page.locator('.local-backup-title').evaluate(el => {
      const reference = document.createElement('span');
      reference.style.color = 'var(--text)';
      el.append(reference);
      const matches = getComputedStyle(el).color === getComputedStyle(reference).color;
      reference.remove();
      return matches;
    }), true);

    await page.locator('#mainTabs [data-tab="wishlist"]').tap();
    const cdp = await context.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 270, y: 160 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 50, y: 165 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(() => appState.currentTab === 'gallery');
    await waitFlight(page);
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#mainTabs [data-tab="wishlist"]' });
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
    assert.equal(await page.locator('#mainTabs [data-tab="wishlist"]').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.equal(await page.locator('#mainTabs > .nav-tab.active').getAttribute('data-tab'), 'gallery');

    const png = fs.readFileSync(path.join(__dirname, '..', 'icons', 'icon-192.png'));
    await page.route('https://lh3.googleusercontent.com/d/**', route => route.fulfill({ status: 404 }));
    await page.route(/^https:\/\/drive\.google\.com\/thumbnail/, route => route.fulfill({ contentType: 'image/png', body: png }));
    let requests = 0;
    await page.route('https://api.telegram.org/**', route => {
      if (route.request().url().includes('/getFile')) {
        requests++;
        return route.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { ok: true, result: { file_path: 'photo/fixture.png' } } });
      }
      return route.fulfill({ status: 404 });
    });
    const stale = 'tg://photo?id=fixture';
    await page.evaluate(async ({ stale, photo }) => {
      const { cacheMediaBlob } = await import('/js/media-storage.js');
      await cacheMediaBlob('drive:cached-drive', await (await fetch(photo)).blob());
      state.settings.tgBotToken = '0:fixture';
      state.items = [
        { id: 'cache', name: 'Cached drive', orderNumber: 'CACHE', mediaOrdered: true, media: [{ provider: 'drive', fileId: 'cached-drive', mediaType: 'photo' }] },
        { id: 'drive', name: 'Drive', orderNumber: 'DRIVE', media: [{ provider: 'drive', fileId: 'test-drive', mediaType: 'photo' }] },
        { id: 'telegram', name: 'Telegram', orderNumber: 'TG', media: [{ provider: 'telegram', fileId: 'fixture', url: stale, mediaType: 'photo' }] },
        { id: 'missing', name: 'No image', orderNumber: 'EMPTY', mediaOrdered: true, media: [], imageUrl: photo },
        { id: 'gif', name: 'Animation', orderNumber: 'GIF', media: ['data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'] },
        { id: 'video-error', name: 'Missing video', orderNumber: 'VIDEO', status: 'Получено', media: ['/missing-test-video.mp4'] }
      ];
      window.originalPhotoState = JSON.stringify(state.items.map(item => item.media));
      switchTab('gallery', { animate: false });
    }, { stale, photo });
    for (const id of ['cache', 'drive']) {
      const image = page.locator(`#galleryGrid [data-shared-id="${id}"] img`);
      await image.scrollIntoViewIfNeeded();
      await page.waitForFunction(id => document.querySelector(`#galleryGrid [data-shared-id="${id}"] img[data-thumbnail-ready]`), id);
      assert.equal(await image.evaluate(el => getComputedStyle(el).objectFit), 'cover');
    }
    await page.locator('#galleryGrid [data-shared-id="telegram"] img').scrollIntoViewIfNeeded();
    await page.waitForFunction(() => document.querySelector('#galleryGrid [data-shared-id="telegram"] img[data-thumbnail-error]')?.src.includes('api.telegram.org'));
    const before = requests;
    await page.evaluate(() => hydrateTelegramMedia(document.getElementById('galleryGrid')));
    assert.equal(requests, before);
    assert.equal(await page.evaluate(() => JSON.stringify(state.items.map(item => item.media)) === originalPhotoState), true);
    assert.equal(await page.locator('#galleryGrid [data-shared-id="missing"] [data-missing-cover]').count(), 1);
    await page.locator('#galleryGrid [data-shared-id="gif"] img.media-gif-img').scrollIntoViewIfNeeded();
    await page.locator('#galleryGrid [data-shared-id="gif"] img[data-thumbnail-ready]').waitFor();
    await page.locator('#galleryGrid [data-shared-id="video-error"] [data-thumbnail-error]').waitFor();
    await page.evaluate(() => switchTab('shelf', { animate: false }));
    await page.locator('#shelfGrid [data-shared-id="video-error"] [data-thumbnail-error]').waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS six currencies, theme tokens, mobile tap/swipe and bounded Telegram, Drive and IndexedDB fallbacks');
  } finally { await context.close(); }
}

async function archiveStress(browser, url) {
  const { context, page, errors } = await openFixture(browser, url, 1440, true);
  try {
    await page.evaluate(() => switchTab('cancelled', { animate: false }));
    const source = card(page, 'archive', 'ARCHIVE-10');
    await source.scrollIntoViewIfNeeded();
    await source.locator('img').first().evaluate(image => image.decode());
    const runCycles = cycles => source.evaluate(async (node, cycles) => {
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
      for (let cycle = 0; cycle < cycles; cycle++) {
        openOrder(node.dataset.sharedId, node);
        await pause(50);
        const figure = document.querySelector('#orderDetailPane .figure-card');
        openEntityDetail('collection', figure.dataset.sharedId, figure);
        await pause(50);
        openLightboxFromDetail();
        await pause(40);
        closeLightbox();
        closeModal();
        backToOrders();
        await pause(85);
      }
      if (!node.isConnected) throw Error('Archive card was replaced during navigation');
    }, cycles);
    await runCycles(2);
    await waitFlight(page);
    await page.waitForTimeout(1300);
    const baseline = await page.evaluate(() => __performanceProbe.lightweight());
    await runCycles(32);
    await waitFlight(page);
    await page.waitForTimeout(1300);
    const settled = await page.evaluate(() => __performanceProbe.inspect());
    assert.deepEqual([settled.raf, settled.flip, settled.animations, settled.blobs.live, settled.internal['js/glass-glare.js'].detached], [0, 0, 0, 0, 0]);
    assert.equal(settled.svg, baseline.svg);
    assert(settled.domElements <= baseline.domElements + 2, JSON.stringify({ baseline: baseline.domElements, settled: settled.domElements }));
    assert.deepEqual(errors, []);
    console.log(`PASS 32 archive cycles, idle rAF/FLIP/animations/blob URLs/detached glare all zero, DOM ${baseline.domElements} → ${settled.domElements}, SVG filters ${baseline.svg} → ${settled.svg}`);
  } finally { await context.close(); }
}

async function main() {
  await checkRules();
  if (process.argv.includes('--node-only')) return;
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const { server, url } = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    for (const width of [1440, 390]) await browserLifecycle(browser, url, width);
    await visualChecks(browser, url);
    await archiveStress(browser, url);
  } finally {
    await browser?.close();
    server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
