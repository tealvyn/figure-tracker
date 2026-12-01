import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] ?? fileURLToPath(new URL('../../../', import.meta.url)));
const app = 'http://127.0.0.1:4173';
const europe = 'goodsmile-europe';
const figuya = 'figuya';
const product = [europe, figuya, 'goodsmile', 'orzgk', 'myfigurecollection', 'amiami'];
const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, app);
    const file = resolve(root, url.pathname === '/' ? 'index.html' : '.' + url.pathname);
    if (!file.startsWith(root + sep)) throw new Error('Invalid path');
    res.writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});

await new Promise((done, reject) => server.once('error', reject).listen(4173, '127.0.0.1', done));
const browser = await chromium.launch({ executablePath: process.env.QA_BROWSER });
try {
  const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
  await context.addInitScript(() => {
    localStorage.setItem('fctV2Lang', 'en');
    localStorage.setItem('figureTracker.catalogApiUrl', 'http://127.0.0.1:4174');
  });
  const calls = [];
  await context.route(/^http:\/\/127\.0\.0\.1:417[4-7]\/v1\//, route => {
    const { port, pathname, searchParams } = new URL(route.request().url());
    const source = searchParams.get('source');
    const query = searchParams.get('q');
    calls.push({ port, pathname, source, query });
    const fulfill = (status, json, headers = {}) => route.fulfill({ status, json,
      headers: { 'Access-Control-Allow-Origin': app, 'Access-Control-Expose-Headers': 'Retry-After', ...headers } });
    if (pathname === '/v1/sources') {
      if (port === '4177') return fulfill(503, { ok: false, code: 'temporary' });
      return fulfill(200, { ok: true, data: { product, search: port === '4174' ? [europe] : port === '4175' ? [europe, figuya] : [] } });
    }
    if (pathname !== '/v1/search') return fulfill(500, { ok: false });
    if (source === figuya) {
      if (query === 'partial') return fulfill(503, { ok: false, code: 'temporary' });
      if (query === 'rate') return fulfill(429, { ok: false }, { 'Retry-After': '4' });
      if (query === 'retired') return fulfill(422, { ok: false, code: 'unsupported' });
    }
    const row = { title: 'Miku', url: source === europe ? 'https://goodsmile-europe.com/products/miku' : 'https://figuya.com/en/products/miku',
      gtin: '4570232594500', price: { currency: 'EUR', amount: 50 }, availability: 'preorder' };
    const items = query === 'none' || (query === 'invalid' && source === europe) ? []
      : query === 'invalid' ? [{ ...row, title: null }] : [row];
    return fulfill(200, { ok: true, data: { items, page: 1, nextPage: null } });
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(app, { waitUntil: 'domcontentloaded' });
  await page.locator('#headerDataMenu summary').click();
  await page.locator('#catalogDesktopOpen').click();
  const stores = () => page.locator('#catalogFilterStore option').evaluateAll(options => options.map(option => option.value));
  const waitOptions = count => page.waitForFunction(count =>
    document.getElementById('catalogFilterStore').options.length === count, count);
  const search = async term => {
    await page.locator('#catalogQuery').fill(term);
    await page.locator('#catalogQuery').press('Enter');
    await page.waitForFunction(() => document.getElementById('catalogResults').getAttribute('aria-busy') === 'false');
  };
  const changeApi = async port => {
    await page.evaluate(port => {
      localStorage.setItem('figureTracker.catalogApiUrl', 'http://127.0.0.1:' + port);
      window.switchTab('collection', { animate: false });
      window.switchTab('catalog', { animate: false });
    }, port);
  };
  const status = page.locator('#catalogSearchStatus');
  const offers = page.locator('.catalog-offer');
  const cards = page.locator('.catalog-result');
  // The old release starts both requests from its hard-coded list.
  await search('first');
  assert.deepEqual(await stores(), ['', europe]);
  assert.deepEqual(calls.filter(call => call.pathname === '/v1/search').map(call => call.source), [europe]);
  assert.equal(await offers.count(), 1);

  await changeApi('4175');
  await waitOptions(3);
  await search('partial');
  assert.equal(await offers.count(), 1);
  assert.match(await status.textContent(), /Figuya is unavailable/);
  await search('rate');
  assert.equal(await offers.count(), 1);
  assert.match(await status.textContent(), /Request limit reached for Figuya.*4 seconds/);
  await search('invalid');
  assert.equal(await offers.count(), 0);
  assert.match(await status.textContent(), /Figuya is unavailable/);
  await search('none');
  assert.match(await status.textContent(), /No matching figures/);
  await search('tight');
  assert.equal(await cards.count(), 1);
  assert.equal(await offers.count(), 2);
  await page.locator('#catalogFilterMax').fill('0.01');
  assert.equal(await offers.count(), 0);
  assert.match(await status.textContent(), /No results match the selected filters/);
  await page.locator('#catalogFilterMax').fill('');
  assert.equal(await offers.count(), 2);
  await search('retired');
  assert.equal(await offers.count(), 1);
  assert.match(await status.textContent(), /Figuya does not support search/);
  assert.deepEqual(await stores(), ['', europe]);
  await search('retired again');
  assert.equal(await offers.count(), 1);
  assert.match(await status.textContent(), /Figuya does not support search/);
  assert.ok(calls.every(call => ['/v1/sources', '/v1/search'].includes(call.pathname)));
  assert.ok(calls.every(call => call.pathname !== '/v1/search' || [europe, figuya].includes(call.source)));
  assert.equal(calls.filter(call => call.port === '4175' && call.pathname === '/v1/sources').length, 1);
  assert.deepEqual(calls.filter(call => call.query === 'retired again').map(call => call.source), [europe]);

  await changeApi('4176');
  await search('no adapters');
  assert.deepEqual(await stores(), ['']);
  assert.match(await status.textContent(), /API does not support search/);
  await changeApi('4177');
  await search('no manifest');
  assert.match(await status.textContent(), /Could not load the list of search sources/);
  assert.ok(calls.every(call => !['4176', '4177'].includes(call.port) || call.pathname === '/v1/sources'));
  assert.deepEqual(errors, []);
  console.log('Search capabilities, independent source failures, malformed/empty responses, filters and GTIN grouping passed');
} finally {
  await browser.close();
  server.close();
}
