import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices, webkit } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const app = 'http://127.0.0.1:4173';
const api = 'http://127.0.0.1:4174';
const primary = 'https://goodsmile-europe.com/products/test-figure';
const alternative = 'https://figuya.com/en/products/test-figure';
const scriptUrl = 'https://script.google.com/macros/s/fixture-market/exec';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, app).pathname;
    const file = resolve(root, pathname === '/' ? 'index.html' : '.' + pathname);
    if (!file.startsWith(resolve(root) + sep)) throw new Error('Invalid path');
    res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }).end(await readFile(file));
  } catch { res.writeHead(404).end(); }
});

function snapshot(url, phase) {
  const source = url === primary ? 'goodsmile-europe' : 'figuya';
  const observedAt = phase === 1 ? '2026-11-24T12:00:00.000Z' : '2026-11-25T12:00:00.000Z';
  const money = amount => ({ amount, currency: 'EUR' });
  const date = value => ({ value, precision: 'month', qualifier: null, raw: value });
  const variants = [{ id: `${source}:fixture:variant`, jan: '4570232594500', release: date(phase === 1 ? '2027-01' : '2027-03') }];
  const offers = [{ source, id: `${source}:fixture:offer`, variantId: variants[0].id,
    price: money(url === alternative ? 92 : phase === 1 ? 100 : 80),
    originalPrice: phase === 1 ? null : money(100), availability: phase === 1 ? 'out_of_stock' : 'in_stock',
    deposit: money(phase === 1 ? 23 : 21), balance: money(phase === 1 ? 77 : 59),
    shippingFinland: url === primary ? { country: 'FI', available: true, rate: money(14) } : null,
    vatIncluded: url === primary ? true : null }];
  const provenance = {};
  for (const [collection, records] of Object.entries({ offers, variants })) {
    records.forEach((record, index) => Object.keys(record).forEach(field => {
      provenance[`/${collection}/${index}/${field}`] = { source, url, locale: 'en', method: 'json', observedAt, evidence: field };
    }));
  }
  return { source, url, sourceProductId: 'fixture', observedAt, variants, offers, provenance };
}

async function checkBrowser(engine, profile) {
  const browser = await engine.launch({ headless: true,
    ...(engine === chromium && process.env.QA_BROWSER ? { executablePath: process.env.QA_BROWSER } : {}) });
  try {
    const context = await browser.newContext({ ...devices[profile], reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.addInitScript(({ api, primary, scriptUrl }) => {
      const fixture = { id: 'legacy', name: 'Private figure name', priceOriginal: 125, currency: 'JPY', deposit: 19,
        status: 'В пути', orderNumber: 'Private order ID', shopUrl: primary + '?tracking=private', releaseDate: 'January 2027' };
      if (!localStorage.getItem('fctV2')) localStorage.setItem('fctV2', JSON.stringify({
        items: [fixture], wishlist: [{ ...fixture, id: 'wish', shopUrl: primary }], settings: { scriptUrl, countryProfile: 'fi' }
      }));
      localStorage.setItem('fctV2Lang', 'en');
      localStorage.setItem('figureTracker.catalogApiUrl', api);
    }, { api, primary, scriptUrl });
    const calls = [];
    let phase = 1;
    let blocked = false;
    await context.route(api + '/v1/product?**', route => {
      const request = route.request();
      const params = new URL(request.url()).searchParams;
      assert.deepEqual([...params.keys()], ['url']);
      assert.equal(request.headers().cookie, undefined);
      assert.equal(request.postData(), null);
      const url = params.get('url');
      assert.ok([primary, alternative].includes(url));
      calls.push(url);
      return route.fulfill({ status: blocked ? 502 : 200,
        json: blocked ? { ok: false, code: 'blocked' } : { ok: true, data: snapshot(url, phase) },
        headers: { 'Access-Control-Allow-Origin': app } });
    });
    let backup;
    await context.route(scriptUrl, route => {
      backup = route.request().postDataJSON();
      return route.fulfill({ json: { ok: true }, headers: { 'Access-Control-Allow-Origin': app } });
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept());
    await page.goto(app, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.openEntityDetail === 'function');
    await page.locator('#headerDataMenu summary').tap();
    await page.locator('#marketCenterOpen').tap();
    await page.locator('#marketCheckAll').tap();
    await page.waitForFunction(() => document.getElementById('marketCenterStatus').textContent.includes('Updates: 2'));
    assert.deepEqual(calls, [primary]);
    assert.equal(await page.locator('#marketBadge').isVisible(), false);
    phase = 2;
    await page.evaluate(() => window.openEntityDetail('collection', 'legacy'));
    await page.locator('#marketDetailSection > summary').tap();
    await page.locator('[data-market-action="check"]').tap();
    await page.locator('.market-chart').waitFor({ timeout: 15000 });
    assert.equal(await page.evaluate(() => window.state.items[0].priceOriginal), 125);
    assert.equal(await page.evaluate(() => window.state.items[0].deposit), 19);
    assert.equal(await page.evaluate(() => window.state.items[0].status), 'В пути');
    await page.locator('#marketOfferUrl').fill(alternative);
    await page.locator('[data-market-action="link"]').tap();
    const choice = page.locator('[data-market-choice]');
    await choice.waitFor({ timeout: 15000 });
    await choice.selectOption('0');
    await page.locator('[data-market-action="choose"]').tap();
    assert.equal(await page.locator('.market-offer').count(), 2);
    assert.match(await page.locator('.market-offer').first().textContent(), /€94\.00/);
    blocked = true;
    await page.locator('[data-market-action="check"]').tap();
    await page.waitForFunction(() => window.state.items[0].marketTracking.issues?.[Object.keys(window.state.items[0].marketTracking.issues)[0]]?.code === 'blocked',
      undefined, { timeout: 15000 });
    await page.evaluate(() => window.closeEntityDetail());
    await page.locator('#marketNotices').getByRole('heading', { name: 'Release postponed' }).waitFor();
    const article = page.locator('.market-notice').filter({ hasText: 'Release postponed' });
    await article.getByRole('button', { name: 'Update spending forecast' }).tap();
    assert.equal(await page.evaluate(() => window.state.items[0].expectedReceipt), '2027-03');
    assert.equal(await page.evaluate(() => window.state.items[0].releaseDate), 'January 2027');
    await page.locator('#view-market summary').tap();
    await page.locator('#marketCategories input[value="priceDown"]').uncheck();
    assert.equal(await page.getByRole('heading', { name: 'Price dropped' }).count(), 0);
    await page.locator('#marketMarkAll').tap();
    assert.equal(await page.locator('#marketBadge').isVisible(), false);
    await page.evaluate(() => window.backupToDrive(true));
    assert.equal(backup.items[0].marketTracking.offers.length, 2);
    assert.equal(backup.items[0].expectedReceipt, '2027-03');
    assert.equal(backup.settings.marketNotifications.priceDown, false);
    assert.equal(backup.settings.scriptUrl, scriptUrl);
    await page.evaluate(async () => { const { setLang, applyI18n } = await import('/js/i18n.js'); setLang('ru'); applyI18n(); });
    assert.equal(await page.locator('#marketTitle').textContent(), 'Уведомления магазинов');
    await page.evaluate(() => {
      window.Chart = class {
        constructor(_context, config) { Object.assign(this, config); }
        destroy() {}
      };
      window.switchTab('analytics');
    });
    await page.locator('#spendingPlanYear').selectOption('2027');
    const planned = await page.evaluate(() => appState.monthChartInstance.data.datasets[1].data);
    assert.ok(Number(planned[2]) > 0);
    assert.equal(Number(planned[0]), 0);
    assert.ok(!errors.some(message => /market|not a function|Cannot read/.test(message)), errors.join('\n'));
    console.log(profile, 'legacy migration, one call for the two saved URLs, price chart, offer link, notices, forecast and Apps Script payload');
  } finally { await browser.close(); }
}

try {
  await new Promise((done, reject) => server.once('error', reject).listen(4173, '127.0.0.1', done));
  await checkBrowser(chromium, 'Pixel 7');
  await checkBrowser(webkit, 'iPhone 15');
} finally { server.close(); }
