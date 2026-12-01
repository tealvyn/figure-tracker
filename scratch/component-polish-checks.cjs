const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { startServer } = require('./performance-stress.cjs');
const probe = require('./performance-probe.cjs');

const sources = {
  goodsmile: 'https://www.goodsmile.com/en/product/123',
  'goodsmile-europe': 'https://goodsmile-europe.com/products/miku-stage',
  figuya: 'https://figuya.com/en/products/miku-stage',
  orzgk: 'https://www.orzgk.com/product/miku-stage/',
  amiami: 'https://www.amiami.com/eng/detail/?gcode=FIGURE-123',
  myfigurecollection: 'https://myfigurecollection.net/item/123'
};
const rawName = 'Hatsune Miku &amp; Magical Stage — Limited Color Edition';
const cleanName = 'Hatsune Miku & Magical Stage — Limited Color Edition';
const picture = 'https://fixtures.invalid/media/icon-192.png';
const stock = ['in_stock', 'preorder', 'sold_out'];
const item = {
  id: 'component-item', name: 'Hatsune Miku · Magical Stage', orderNumber: 'QA-ORDER', orderName: 'Magical Stage',
  status: 'Депозит оплачен', priceOriginal: 85, deposit: 22, currency: 'EUR', tracking: 'RR123456789JP',
  store: 'Good Smile Europe', manufacturer: 'Good Smile Company', imageUrls: ['/icons/icon-192.png'],
  releaseDate: 'Март 2027', comments: [
    { id: 'system', type: 'system', text: 'Посылка изменена: undefined → Март 2027' },
    { id: 'user', type: 'note', text: 'Ручная заметка: Посылка изменена: undefined → Март 2027' }
  ], tasks: [{ id: 'task', title: 'Проверить отправку', done: false }]
};
const wish = {
  ...item, id: 'component-wish', priority: 'high', jan: '4902505528925', sku: 'GS-MIKU-QA-809121',
  sourceProductId: 'MARKET-209550', releaseStatus: 'preorder',
  tags: ['Vocaloid', 'Festival', '1/8 Scale', 'Limited Edition']
};
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function checkText() {
  const { buildChangeHistoryComments, displaySystemHistory } = await import('../js/state.js');
  const { normalizeCatalogSearchPage } = await import('../js/catalog-search.js');
  for (const [source, url] of Object.entries(sources)) {
    const { items } = normalizeCatalogSearchPage({ page: 1, items: [{ url, title: 'A &amp; B &#33; &lt;img&gt; &amp;amp;', maker: 'M &#x26; Co' }] }, source, 1);
    assert.equal(items[0].title, 'A & B ! <img> &amp;');
    assert.equal(items[0].maker, 'M & Co');
  }
  assert.deepEqual(buildChangeHistoryComments({ orderName: 'Parcel', deposit: 'NaN', releaseDate: '2027-03' },
    { deposit: null, releaseDate: 'Март 2027' }), []);
  assert.equal(buildChangeHistoryComments({ releaseDate: 'undefined' }, { releaseDate: 'Март 2027' })[0].text,
    'Дата релиза изменена: Не указано → Март 2027');
  assert.equal(displaySystemHistory('Посылка изменена: undefined → Март 2027'),
    'Дата релиза изменена: Не указано → Март 2027');
  console.log('PASS entity normalization for six store shapes and automatic history');
}

async function fixture(browser, site, width, height, instrument = false) {
  const phone = width <= 430;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone, serviceWorkers: 'block' });
  if (instrument) await context.addInitScript(probe);
  await context.addInitScript(({ item, wish }) => {
    localStorage.setItem('figureTracker.catalogApiUrl', location.origin);
    if (!localStorage.getItem('fctV2')) localStorage.setItem('fctV2', JSON.stringify({
      items: [item], wishlist: [wish, { ...wish, id: 'component-wish-second', name: 'Sakura Miku · Festival Edition',
        priority: 'mid', priceOriginal: 115, imageUrls: ['/icons/icon-512.png'], tags: ['Vocaloid', 'Sakura'] }], ratesAt: Date.now(),
      settings: { theme: 'dark', glassStyle: 'clear', eventThemes: { mode: 'standard' } }
    }));
  }, { item, wish });
  await context.route('https://fixtures.invalid/media/**', route =>
    route.request().url().endsWith('broken.png') ? route.fulfill({ status: 404 }) : route.fulfill({
      contentType: 'image/png', path: path.join(__dirname, '../icons', new URL(route.request().url()).pathname.split('/').at(-1))
    }));
  const calls = [];
  await context.route(`${site.url}/v1/**`, async route => {
    const url = new URL(route.request().url());
    const source = url.searchParams.get('source');
    const term = url.searchParams.get('q');
    const page = Number(url.searchParams.get('page') || 1);
    const fulfill = data => route.fulfill({ json: { ok: true, data } });
    if (url.pathname === '/v1/sources') return fulfill({ search: ['goodsmile-europe', 'figuya', 'orzgk'] });
    if (url.pathname === '/v1/product') {
      const offer = url.searchParams.get('url');
      if (url.searchParams.get('format') === 'clipboard') return fulfill({
        app: 'FigureTracker', items: [{ name: rawName, maker: 'Good Smile &amp; Co', store: 'Good Smile Europe',
          sourceUrl: offer, url: offer, price: 99.95, currency: 'EUR', jan: '4902505528925', sku: 'IMPORTED-QA', imageUrl: picture }]
      });
      return fulfill({ url: offer, figure: { title: rawName, manufacturer: 'Good Smile &amp; Co' },
        variants: [{ scale: '1/8', release: { value: '2027-03', precision: 'month' } }], images: [{ url: picture }] });
    }
    calls.push({ source, term, page });
    if (source === 'orzgk') return route.fulfill({ status: 503, json: { code: 'temporary' } });
    if (term === 'Slow') await delay(350);
    const offers = page === 2 ? 2 : 5;
    const address = sources[source];
    const items = term === 'Empty' ? [] : Array.from({ length: offers }, (_, index) => ({
      url: address + '-' + page + '-' + index,
      title: index ? `${term} · ${['Winter Stage', 'Miku &amp; Friends', 'Festival Edition', 'Night Parade', 'Sakura Concert'][index]}`
        : term === 'Miku' ? rawName : `${term} &lt;img onerror=alert(1)&gt;`,
      maker: index % 2 ? 'Max Factory' : 'Good Smile &amp; Co',
      imageUrl: index === 3 ? null : index === 4 ? picture.replace('icon-192.png', 'broken.png') : picture,
      price: { amount: 99.95 + 20 * index, currency: 'EUR' }, availability: stock[index % stock.length]
    }));
    try { await fulfill({ page, items, nextPage: source === 'goodsmile-europe' && page === 1 ? 2 : null }); }
    catch (error) { if (term !== 'Slow') throw error; }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(site.url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.switchTab && window.Chart);
  return { context, page, errors, calls, phone };
}

const catalog = page => page.locator('#catalogResults .catalog-result');
const visibleStatus = page => page.waitForFunction(() => document.getElementById('catalogResults').getAttribute('aria-busy') === 'false');
async function search(page, query) {
  await page.locator('#catalogQuery').fill(query);
  await page.locator('#catalogQuery').press('Enter');
}
async function settle(page) {
  await page.waitForFunction(() => !document.querySelector('.shared-stage, [data-motion-phase]'));
}

async function geometry(browser, site, width, height, assets) {
  const { context, page, errors, phone } = await fixture(browser, site, width, height);
  try {
    await page.evaluate(() => switchTab('catalog', { animate: false }));
    await page.waitForFunction(() => document.getElementById('catalogSearchStatus').textContent.includes('Введите название'));
    assert.equal(await page.locator('#globalSearchInput').isVisible(), false);
    await page.locator('#compactSearchToggle').click();
    assert.equal(await page.locator('#globalSearchInput').isVisible(), true);
    assert.equal(await page.locator('#catalogQuery').isVisible(), false);
    await page.locator('#compactSearchToggle').click();
    await search(page, 'Miku');
    await visibleStatus(page);
    assert.equal(await catalog(page).count(), 10);
    const columns = await page.locator('#catalogResults').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
    assert(phone ? columns === 2 : columns >= 4, `Incorrect columns at ${width}px: ${columns}`);
    assert.match(await page.locator('#catalogResultCount').textContent(), /10/);
    assert.match(await page.locator('#catalogSearchStatus').textContent(), /Figuya.*первую страницу/s);
    await page.locator('#catalogFiltersToggle').click();
    assert.equal(await page.locator('#catalogFiltersPanel').evaluate(node => node.matches(':modal')), phone);
    if ([390, 1440].includes(width)) {
      for (const [theme, glass] of [['light', 'clear'], ['light', 'frosted'], ['dark', 'frosted'], ['dark', 'clear']]) {
        await page.evaluate(({ theme, glass }) => { applyUiTheme(theme); applyGlassStyle(glass); }, { theme, glass });
        const colors = await page.locator('#catalogFiltersPanel').evaluate(async panel => {
          const query = document.getElementById('catalogQuery');
          const select = panel.querySelector('select');
          await Promise.all([query, select].flatMap(control => control.getAnimations().map(animation =>
            animation.finished.catch(() => {}))));
          const search = getComputedStyle(query);
          return { ink: getComputedStyle(panel).color, query: search.color, select: getComputedStyle(select).color,
            queryFill: search.backgroundColor, cardBlur: getComputedStyle(document.querySelector('.catalog-result')).backdropFilter };
        });
        assert.deepEqual(colors, { ink: colors.ink, query: colors.ink, select: colors.ink,
          queryFill: 'rgba(0, 0, 0, 0)', cardBlur: 'none' }, `Catalog surfaces fail theme ${theme}/${glass}`);
      }
    }
    await page.locator('#catalogFilterMaker').selectOption({ label: 'Max Factory' });
    await page.locator('#catalogFiltersClose').click();
    assert.equal(await catalog(page).count(), 4);
    await page.locator('#catalogFilterChips button').click();
    assert.equal(await catalog(page).count(), 10);
    await page.locator('#catalogQuickStore').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'catalogFilterStore');
    await page.locator('#catalogFilterStore').selectOption('figuya');
    await page.locator('#catalogFiltersClose').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'catalogQuickStore');
    assert.equal(await catalog(page).count(), 5);
    await page.locator('#catalogFilterChips [data-catalog-clear="store"]').click();
    await page.locator('#catalogQuickPrice').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'catalogFilterMax');
    await page.locator('#catalogFilterMax').fill('100');
    await page.locator('#catalogFiltersClose').click();
    assert.equal(await catalog(page).count(), 2);
    assert.match(await page.locator('#catalogQuickPrice').innerText(), /100/);
    await page.locator('#catalogFilterChips [data-catalog-clear="max"]').click();
    await page.locator('#catalogQuickStock').click();
    assert.equal(await catalog(page).count(), 4);
    await page.locator('#catalogQuickStock').click();
    const card = await catalog(page).first().elementHandle();
    const thumb = await card.$('img');
    await page.locator('#catalogViewToggle').click();
    assert.equal(await page.locator('#catalogResults').getAttribute('data-view'), 'list');
    assert.equal(await thumb.evaluate(node => node === document.querySelector('.catalog-result img')), true);
    await page.locator('#catalogViewToggle').click();
    if (assets && width === 390) await page.screenshot({ path: path.join(assets, 'mobile-search.png') });
    const tail = await page.evaluate(() => {
      const pane = document.getElementById('catalogPane');
      pane.scrollTo({ top: pane.scrollHeight, behavior: 'instant' });
      const last = document.getElementById('catalogSearchNext').getBoundingClientRect();
      const dock = document.getElementById('appSidebar').getBoundingClientRect();
      const toolbar = document.querySelector('.catalog-toolbar').getBoundingClientRect();
      return { clear: last.bottom <= (innerWidth <= 430 ? dock.top : pane.getBoundingClientRect().bottom) + 1,
        overflow: pane.scrollWidth - pane.clientWidth, toolbar: toolbar.bottom <= pane.getBoundingClientRect().top + 1 };
    });
    assert(tail.clear && tail.overflow <= 1 && tail.toolbar, JSON.stringify({ width, ...tail }));
    if (phone) {
      await page.locator('#catalogPane').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
      await page.locator('#dockMore').tap();
      await settle(page);
      const more = await page.locator('#dockExtra').evaluate(node => ({
        opacity: getComputedStyle(node).opacity, blur: getComputedStyle(node).backdropFilter,
        height: Math.min(...[...node.querySelectorAll('button')].map(button => button.getBoundingClientRect().height)),
        root: node.parentElement.id,
        layers: [...node.querySelectorAll('button')].every(button => getComputedStyle(button).backdropFilter === 'none')
      }));
      assert.deepEqual(more, { opacity: '1', blur: 'blur(22px) saturate(1.4) brightness(0.66)', height: 44,
        root: 'glassOverlayRoot', layers: true });
      assert.equal(await page.locator('#dockExtra [aria-current="page"]').getAttribute('data-tab'), 'catalog');
      assert.notEqual(await page.locator('#dockExtra [aria-current="page"]').evaluate(node => getComputedStyle(node, '::after').maskImage), 'none');
      if (assets && width === 390) await page.screenshot({ path: path.join(assets, 'mobile-more.png') });
      await page.locator('#dockMore').tap();
      await settle(page);
    }
    await page.evaluate(() => switchTab('wishlist', { animate: false }));
    const wishCard = page.locator('#wishGrid [data-shared-id="component-wish"]');
    let text = await wishCard.innerText();
    assert(!text.includes(wish.sku) && !text.includes(wish.jan) && text.includes('Vocaloid'));
    assert(await wishCard.evaluate(card =>
      card.querySelector('.wish-img').getBoundingClientRect().right <= card.querySelector('.wish-body').getBoundingClientRect().left));
    for (const theme of ['dark', 'light']) {
      for (const glass of ['clear', 'frosted']) {
        await page.evaluate(({ theme, glass }) => { applyUiTheme(theme); applyGlassStyle(glass); }, { theme, glass });
        const colors = await wishCard.evaluate(node => {
          const title = getComputedStyle(node.querySelector('.wish-name')).color;
          const themeText = getComputedStyle(node.querySelector('.tags .tag')).color;
          return { title, themeText, overflow: document.getElementById('wishlistPane').scrollWidth - document.getElementById('wishlistPane').clientWidth };
        });
        assert(colors.title === colors.themeText && colors.overflow <= 1, JSON.stringify(colors));
      }
    }
    await page.evaluate(() => { applyUiTheme('dark'); applyGlassStyle('clear'); });
    if (assets && width === 390) {
      await wishCard.evaluate(node => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForTimeout(500);
      await page.screenshot({ path: path.join(assets, 'mobile-wishlist.png') });
    }
    await wishCard.locator('.wish-card-details').click();
    await settle(page);
    await page.locator('.product-identifiers summary').click();
    text = await page.locator('.product-identifiers').innerText();
    assert(text.includes(wish.sku) && text.includes(wish.jan) && text.includes(wish.sourceProductId));
    await page.locator('#modalClose').click();
    await settle(page);
    await page.evaluate(() => switchTab('collection', { animate: false }));
    await page.locator('#ordersGrid [data-shared-id="QA-ORDER"]').click();
    await settle(page);
    const orderActions = page.locator('#orderDetailPane .order-action-bar');
    assert.equal(await orderActions.locator('svg use').count(), 6);
    const bounds = await orderActions.boundingBox();
    assert(bounds.y >= 0 && bounds.y + bounds.height <= height && bounds.width <= width);
    await page.locator('#orderDetailPane [data-shared-id="component-item"]').click();
    await settle(page);
    assert.equal(await page.locator('#entityOrderActions button').getAttribute('aria-label'), 'Отменить заказ');
    await page.locator('.entity-comment-list').scrollIntoViewIfNeeded();
    const comments = await page.locator('.entity-comment-list').innerText();
    assert(comments.includes('Дата релиза изменена: Не указано → Март 2027'));
    assert(comments.includes('Ручная заметка: Посылка изменена: undefined → Март 2027'));
    const collision = await page.evaluate(() => {
      const modal = document.querySelector('#modalOverlay .modal-box');
      modal.scrollTo({ top: modal.scrollHeight, behavior: 'instant' });
      const actions = document.querySelector('.modal-side-actions').getBoundingClientRect();
      const buttons = [...document.querySelectorAll('.modal-side-actions button')].filter(button => button.offsetWidth);
      return { clear: modal.getBoundingClientRect().bottom <= actions.top + 1 && actions.bottom <= innerHeight,
        targets: buttons.every(button => button.offsetWidth >= 44 && button.offsetHeight >= 44 && button.title && button.querySelector('use') && button.textContent.trim()) };
    });
    assert(collision.clear && collision.targets, JSON.stringify({ width, collision }));
    if (assets && width === 390) {
      await page.locator('#modalOverlay .modal-box').evaluate(node => node.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForTimeout(350);
      await page.screenshot({ path: path.join(assets, 'mobile-detail-actions.png') });
    }
    assert.deepEqual(errors, []);
    console.log(`PASS ${width}px catalog, filters, both views, scroll geometry, wishlist colors and detail capsules`);
  } finally { await context.close(); }
}

async function workflows(browser, site) {
  const { context, page, calls, errors } = await fixture(browser, site, 390, 844, true);
  try {
    await page.evaluate(() => switchTab('catalog', { animate: false }));
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).searchParams.get('q') === 'Slow'),
      search(page, 'Slow')
    ]);
    await search(page, 'Fast');
    await visibleStatus(page);
    await delay(400);
    assert.match(await catalog(page).first().locator('h3').innerText(), /Fast <img onerror=alert\(1\)>/);
    assert.equal(await catalog(page).first().locator('h3 img').count(), 0);
    await search(page, 'Empty');
    await visibleStatus(page);
    assert.equal(await catalog(page).count(), 0);
    const emptyMessage = await page.evaluate(async () => (await import('/js/i18n.js')).t('catalog.empty'));
    assert((await page.locator('#catalogSearchStatus').textContent()).includes(emptyMessage));
    await search(page, 'Miku');
    await visibleStatus(page);
    await page.locator('#catalogSearchNext').click();
    await visibleStatus(page);
    assert.equal(await catalog(page).count(), 12);
    assert(calls.some(call => call.source === 'goodsmile-europe' && call.page === 2));
    assert(!calls.some(call => call.source !== 'goodsmile-europe' && call.page === 2));
    const first = catalog(page).first();
    await first.locator('.catalog-card-actions [data-action="detail"]').click();
    await first.locator('.catalog-detail-name').waitFor();
    assert.equal(await first.locator('.catalog-detail-name').textContent(), cleanName);
    await first.locator('[data-action="wish"]').click();
    await page.waitForFunction(value => document.getElementById('wName').value === value, cleanName);
    assert.equal(await page.locator('#wSku').inputValue(), 'IMPORTED-QA');
    assert.equal(await page.locator('#wMaker').inputValue(), 'Good Smile & Co');
    await page.locator('#wishFormOverlay button[onclick="saveWish()"]').click();
    await page.locator('#wishFormOverlay').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => state.wishlist.some(wish => wish.sku === 'IMPORTED-QA')), true);
    await first.locator('[data-action="main"]').click();
    await page.waitForFunction(value => document.getElementById('fName').value === value, cleanName);
    assert.equal(await page.locator('#fJan').inputValue(), '4902505528925');
    await page.locator('#fOrder').fill('CATALOG-QA');
    await page.locator('#formOverlay button[onclick="saveForm()"]').click();
    await page.locator('#formOverlay').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => state.items.some(item => item.sku === 'IMPORTED-QA')), true);
    await page.evaluate(() => switchTab('catalog', { animate: false }));
    await page.locator('#catalogViewToggle').click();
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => document.getElementById('catalogResults').dataset.view === 'list');
    await search(page, 'Miku');
    await visibleStatus(page);
    const counters = () => page.evaluate(() => __performanceProbe.inspect());
    await delay(1000);
    const before = await counters();
    await page.evaluate(() => {
      const view = document.getElementById('catalogViewToggle');
      const filters = document.getElementById('catalogFiltersToggle');
      const close = document.getElementById('catalogFiltersClose');
      for (let i = 0; i < 32; i++) { view.click(); filters.click(); close.click(); }
    });
    await delay(1000);
    const after = await counters();
    for (const key of ['domElements', 'svg', 'handlers', 'observers']) assert.equal(after[key], before[key], key);
    assert.deepEqual([after.raf, after.flip, after.blobs.live], [0, 0, 0]);
    await Promise.all([
      page.waitForRequest(request => new URL(request.url()).searchParams.get('q') === 'Slow'),
      search(page, 'Slow')
    ]);
    await page.locator('#catalogQueryClear').click();
    await delay(400);
    assert.equal(await page.locator('#catalogQuery').inputValue(), '');
    assert.equal(await catalog(page).count(), 0);
    assert.match(await page.locator('#catalogSearchStatus').textContent(), /Введите название/);
    assert.deepEqual(errors, []);
    console.log(`PASS stale queries, source pagination, detail and both imports, view persistence, no growth after 32 cycles (DOM ${after.domElements})`);
  } finally { await context.close(); }
}

async function main() {
  await checkText();
  if (process.argv.includes('--node-only')) return;
  const assets = process.env.QA_ARTIFACT_DIR;
  if (assets) await fs.mkdir(assets, { recursive: true });
  const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
  const site = await startServer();
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.QA_BROWSER, headless: true });
    for (const [width, height] of [[320, 640], [360, 748], [390, 844], [430, 932], [1440, 930], [2560, 1260]]) {
      await geometry(browser, site, width, height, assets);
    }
    await workflows(browser, site);
  } finally {
    await browser?.close();
    site.server.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
