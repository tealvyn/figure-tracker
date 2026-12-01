import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright';

const workspace = fileURLToPath(new URL('../../../', import.meta.url));
const staleRoot = process.argv[2] && resolve(process.argv[2]);
assert.ok(staleRoot, 'Usage: node test/browser-search-release.mjs <v49 checkout> [checkout under test]');
const release = resolve(process.argv[3] ?? workspace);
const origin = 'http://127.0.0.1:4173';
const app = origin + '/figure-tracker/';
const api = 'https://figure-tracker-catalog.figure-tracker-source-research.workers.dev';
const stores = ['goodsmile-europe', 'figuya'];
const stalePaths = new Set(['js/catalog-import.js', 'js/catalog-search.js']);
const servedStale = [];
const servedRevision = [];
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, app);
    if (!url.pathname.startsWith('/figure-tracker/')) throw new Error('Invalid scope');
    const name = decodeURIComponent(url.pathname.slice('/figure-tracker/'.length)) || 'index.html';
    const stale = stalePaths.has(name) && !url.searchParams.has('v');
    const root = stale ? staleRoot : release;
    const file = resolve(root, name);
    if (!file.startsWith(root + sep)) throw new Error('Invalid path');
    if (stale) servedStale.push(name);
    if (!stale && stalePaths.has(name)) servedRevision.push(name);
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});

await new Promise((done, reject) => server.once('error', reject).listen(4173, '127.0.0.1', done));
const browser = await chromium.launch({ executablePath: process.env.QA_BROWSER });
try {
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(() => {
    localStorage.setItem('fctV2Lang', 'en');
    localStorage.setItem('fctV2', JSON.stringify({ items: [], wishlist: [], settings: { currency: 'EUR' } }));
  });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const errors = [];
  const searchResponses = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => {
    const url = new URL(response.url());
    if (url.origin === api && url.pathname === '/v1/search') searchResponses.push(response);
  });
  page.on('dialog', dialog => dialog.accept());
  await page.goto(app, { waitUntil: 'domcontentloaded', timeout: 20000 });
  assert.deepEqual(errors, [], 'A stale ES module prevented the release booting');
  await page.waitForFunction(() => typeof window.switchTab === 'function', undefined, { timeout: 8000 });
  assert.deepEqual(new Set(servedRevision), stalePaths);
  assert.deepEqual(servedStale, []);
  console.log('Release booted with versioned modules while v49 assets are available at bare URLs');
  await page.locator('#headerDataMenu summary').click();
  await page.locator('#catalogDesktopOpen').click();

  async function checkResponses(sources, term, pageNumber, run) {
    const pending = sources.map(source => page.waitForResponse(response => {
      const url = new URL(response.url());
      return url.origin === api && url.pathname === '/v1/search' && url.searchParams.get('source') === source &&
        url.searchParams.get('q') === term && Number(url.searchParams.get('page') ?? 1) === pageNumber;
    }, { timeout: 18000 }).then(async reply => {
      assert.equal(reply.status(), 200, `${source} ${term}, HTTP ${reply.status()}, Retry-After ${reply.headers()['retry-after'] ?? '—'}`);
      assert.equal(reply.headers()['access-control-allow-origin'], origin);
      assert.match(reply.headers()['content-type'], /^application\/json/);
      const body = await reply.json();
      assert.equal(body.ok, true);
      assert.equal(body.data.page, pageNumber);
      assert.ok(Array.isArray(body.data.items));
      return body.data;
    }));
    const [, ...data] = await Promise.all([run(), ...pending]);
    console.log(term, 'page', pageNumber, ...sources.map((source, i) => `${source} HTTP 200 (${data[i].items.length})`));
    await wait(1800);
    return data;
  }

  for (const source of stores) {
    const { status, body } = await page.evaluate(async ({ api, source }) => {
      const params = new URLSearchParams({ source, q: 'Hatsune Miku', page: '1' });
      const response = await fetch(api + '/v1/search?' + params, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(14000) });
      return { status: response.status, body: await response.json() };
    }, { api, source });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.ok(body.data.items.some(item => /Hatsune Miku/i.test(item.title)));
    console.log('Hatsune Miku separately', source, 'HTTP 200', body.data.items.length);
    await wait(1800);
  }

  const find = term => checkResponses(stores, term, 1, async () => {
    await page.locator('#catalogQuery').fill(term);
    await page.locator('#catalogQuery').press('Enter');
  });
  const firstPage = await find('Hatsune Miku');
  const results = page.locator('.catalog-result');
  await page.waitForFunction(() => document.getElementById('catalogResults').getAttribute('aria-busy') === 'false');
  assert.ok(await results.count() >= 2);
  for (const [source, name] of [[stores[0], 'Good Smile Europe'], [stores[1], 'Figuya']]) {
    await page.locator('#catalogFilterStore').selectOption(source);
    assert.ok(await results.count());
    const labels = await page.locator('.catalog-offer-summary a').allTextContents();
    assert.deepEqual([...new Set(labels)], [name]);
  }
  await page.locator('#catalogFilterStore').selectOption(stores[0]);
  const fullCount = await results.count();
  const manufacturer = await page.locator('#catalogFilterMaker option').nth(1).getAttribute('value');
  assert.ok(manufacturer);
  await page.locator('#catalogFilterMaker').selectOption(manufacturer);
  assert.ok(await results.count() && await results.count() <= fullCount);
  await page.locator('#catalogFilterMaker').selectOption('');
  await page.locator('#catalogFilterStock').selectOption('preorder');
  assert.ok(await results.count());
  await page.locator('#catalogFilterStock').selectOption('');
  await page.locator('#catalogFilterMax').fill('0.01');
  assert.equal(await results.count(), 0);
  await page.locator('#catalogFilterMax').fill('');
  assert.equal(firstPage[0].nextPage, 2);
  await checkResponses([stores[0]], 'Hatsune Miku', 2, () => page.locator('#catalogSearchNext').click());
  assert.ok(await results.count() > fullCount);

  const offer = results.first();
  await offer.locator('button[data-action="detail"]').click();
  await offer.locator('.catalog-details').waitFor();
  await offer.locator('button[data-action="main"]').click();
  await page.waitForFunction(() => document.getElementById('fName').value.length > 0);
  await page.locator('#fOrder').fill('SEARCH-REAL');
  await page.evaluate(() => saveItem());
  await page.waitForFunction(() => state.items.some(item => item.orderNumber === 'SEARCH-REAL'));
  await offer.locator('button[data-action="wish"]').click();
  await page.waitForFunction(() => document.getElementById('wName').value.length > 0);
  await page.evaluate(() => saveWish());
  await page.waitForFunction(() => state.wishlist.length === 1);
  // The product detail may have consumed the same store's egress slot.
  await wait(1800);
  await page.locator('#catalogFilterStore').selectOption('');
  const [europe, figuya] = await find('Sandrone');
  assert.ok(europe.items.concat(figuya.items).some(item => /Sandrone/i.test(item.title)));
  assert.match(await results.first().textContent(), /Sandrone/i);
  const more = await find('Nendoroid');
  assert.ok(more.every(store => store.items.length));
  assert.equal(searchResponses.length, 9);
  assert.deepEqual(errors, []);
  console.log('Mixed cache regression, CORS, both stores, filters, pagination, details and saved collection/wishlist passed');
} finally {
  await browser.close();
  server.close();
}
