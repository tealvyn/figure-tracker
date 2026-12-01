import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium, devices, webkit } from 'playwright';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const appUrl = 'http://127.0.0.1:4173';
const fakeApi = 'http://127.0.0.1:4174';
const scriptUrl = 'https://script.google.com/macros/s/fixture/exec';
const productUrl = 'https://goodsmile-europe.com/products/nendoroid-3146-ivan';
const figuyaUrl = 'https://figuya.com/en/products/fixture-ivan';
const orzUrl = 'https://www.orzgk.com/product/fixture-statue/';
const clipboardData = { app: 'FigureTracker', items: [{
  name: 'Nendoroid 3146 Ivan', shopUrl: productUrl, sourceUrl: productUrl, source: 'goodsmile-europe',
  jan: '4570232594500', sku: '117856', maker: 'Good Smile Company', store: 'Good Smile Europe',
  currency: 'EUR', price: 49.99, releaseDate: '2027-06', preorderEnd: '2026-12-03', scale: 'non-scale',
  images: ['https://example.com/fixture-figure.jpg']
}] };
const liveApi = process.env.FIGURE_TEST_LIVE_API;
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json'
};
const server = createServer(async (request, response) => {
  try {
    const pathname = decodeURIComponent(new URL(request.url, appUrl).pathname);
    const path = resolve(root, pathname === '/' ? './index.html' : '.' + pathname);
    if (!path.startsWith(root.endsWith(sep) ? root : root + sep)) throw new Error('Invalid path');
    const data = await readFile(path);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }).end(data);
  } catch { response.writeHead(404).end(); }
});

async function scenario(engine, profile) {
  const browser = await engine.launch({
    headless: true,
    ...(engine === chromium && process.env.QA_BROWSER ? { executablePath: process.env.QA_BROWSER } : {})
  });
  try {
    const context = await browser.newContext({ ...devices[profile], reducedMotion: 'reduce', serviceWorkers: 'block' });
    await context.addInitScript(({ scriptUrl }) => {
      localStorage.setItem('fctV2', JSON.stringify({
        items: [], wishlist: [], settings: { scriptUrl, currency: 'EUR', displayCurrency: 'EUR' }
      }));
      localStorage.setItem('fctV2Lang', 'en');
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true, value: { readText: () => Promise.resolve(JSON.stringify({
          name: 'Legacy clipboard figure', price: '10', currency: 'EUR', manufacturer: 'Legacy Studio'
        })) }
      });
    }, { scriptUrl });
    let backup;
    await context.route('https://script.google.com/**', route => {
      if (route.request().method() === 'POST') backup = route.request().postDataJSON();
      return route.fulfill({
        contentType: 'application/json', body: JSON.stringify({ ok: true }), headers: { 'Access-Control-Allow-Origin': appUrl }
      });
    });
    let requestedLink;
    let responseCode = 200;
    let figuyaUnavailable = false;
    const searchCalls = [];
    const productCalls = [];
    if (!liveApi) {
      await context.route(fakeApi + '/v1/sources', route => route.fulfill({
        json: { ok: true, data: { product: ['goodsmile', 'goodsmile-europe', 'figuya', 'orzgk'], search: ['goodsmile-europe', 'figuya'] } },
        headers: { 'Access-Control-Allow-Origin': appUrl }
      }));
      await context.route(fakeApi + '/v1/search?**', route => {
        const { searchParams } = new URL(route.request().url());
        const source = searchParams.get('source');
        searchCalls.push(source);
        const europe = source === 'goodsmile-europe';
        if (!europe && figuyaUnavailable) {
          return route.fulfill({ status: 503, json: { ok: false, code: 'temporary' },
            headers: { 'Access-Control-Allow-Origin': appUrl } });
        }
        return route.fulfill({
          json: { ok: true, data: { page: Number(searchParams.get('page')), nextPage: null, items: [{
            id: 'ivan', source, url: europe ? productUrl : figuyaUrl, title: 'Nendoroid 3146 Ivan',
            maker: europe ? 'Good Smile Company' : null, price: { amount: europe ? 49.99 : 54.99, currency: 'EUR' },
            imageUrl: clipboardData.items[0].images[0], availability: europe ? 'preorder' : 'in_stock'
          }] } },
          headers: { 'Access-Control-Allow-Origin': appUrl }
        });
      });
      await context.route(fakeApi + '/v1/product?**', async route => {
        const { searchParams } = new URL(route.request().url());
        requestedLink = searchParams.get('url');
        productCalls.push(requestedLink);
        let data = clipboardData;
        if (!searchParams.has('format')) {
          data = { url: requestedLink, figure: { title: 'Nendoroid 3146 Ivan', manufacturer: 'Good Smile Company' },
            variants: [{ jan: '4570232594500', scale: 'non-scale', release: { value: '2027-06' } }], images: [] };
        }
        if (requestedLink === orzUrl) {
          if (!searchParams.has('variant')) {
            return route.fulfill({ status: 409, headers: { 'Access-Control-Allow-Origin': appUrl },
              json: { ok: false, code: 'selection', choices: [{ name: 'Version B', variantId: 'orzgk:1:v-2', offerId: 'orzgk:1:offer:2' }] } });
          }
          assert.equal(searchParams.get('offer'), 'orzgk:1:offer:2');
          data = { app: 'FigureTracker', items: [{ sourceUrl: orzUrl, name: 'Fixture Statue — Version B', price: 59.99,
            currency: 'EUR', deposit: 10, balance: 49.99 }] };
        }
        const status = responseCode;
        await wait(350);
        await route.fulfill({
          status, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': appUrl },
          body: JSON.stringify(status === 200 ? { ok: true, data } : { ok: false, code: 'blocked' })
        });
      });
    }
    const page = await context.newPage();
    let replace = false, confirmations = 0;
    page.on('dialog', dialog => {
      if (dialog.type() === 'confirm') confirmations++;
      return replace ? dialog.accept() : dialog.dismiss();
    });
    await page.goto(appUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.autofillFromLink === 'function');
    await page.evaluate(() => window.switchTab('settings'));
    await page.locator('#sCatalogApiUrl').evaluate(field => {
      field.closest('details').open = true;
    });
    const apiSetting = page.locator('#sCatalogApiUrl');
    if (await apiSetting.inputValue() !== (liveApi || fakeApi)) {
      await apiSetting.fill(liveApi || fakeApi);
      await apiSetting.press('Tab');
      assert.equal(await page.evaluate(() => localStorage.getItem('figureTracker.catalogApiUrl')), liveApi || fakeApi);
    }
    assert.equal(await apiSetting.inputValue(), liveApi || fakeApi);
    assert.equal(await page.locator('#sScriptUrl').inputValue(), scriptUrl);

    await page.evaluate(() => window.openForm({ skipDraft: true }));
    await page.locator('#fName').fill('My title');
    await page.locator('#fShopUrl').fill(productUrl + '?tracking=should-not-leave');
    await page.locator('#btnAutofillMain').click();
    if (!liveApi) await page.waitForFunction(() => document.getElementById('btnAutofillMain').disabled);
    await page.waitForFunction(() => document.getElementById('mainCatalogStatus').textContent.includes('kept'));
    assert.equal(confirmations, 1);
    assert.equal(await page.locator('#fName').inputValue(), 'My title');
    assert.equal(await page.locator('#fJan').inputValue(), '4570232594500');
    assert.equal(await page.locator('#fPrice').inputValue(), '49.99');
    assert.match(await page.locator('#fShopUrl').inputValue(), /tracking=/);
    if (!liveApi) assert.equal(requestedLink, productUrl);

    if (!liveApi) {
      await page.locator('#btnAutofillMain').tap();
      await page.waitForFunction(() => document.getElementById('btnAutofillMain').disabled);
      await page.locator('#fShopUrl').fill('https://goodsmile-europe.com/products/different-product');
      await page.waitForFunction(() => document.getElementById('mainCatalogStatus').textContent.includes('link changed'));
      assert.equal(await page.locator('#fName').inputValue(), 'My title');
      await page.locator('#fShopUrl').fill(productUrl);
    }
    replace = true;
    await page.locator('#btnAutofillMain').tap();
    await page.waitForFunction(() => document.getElementById('fName').value === 'Nendoroid 3146 Ivan');
    assert.equal(confirmations, 2);
    await page.locator('#fOrder').fill('CLOUD-FIXTURE');
    await page.evaluate(() => window.saveItem());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('fctV2')).items.some(item => item.orderNumber === 'CLOUD-FIXTURE'));
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('fctV2')));
    assert.equal(saved.settings.scriptUrl, scriptUrl);
    assert.equal(saved.items.find(item => item.orderNumber === 'CLOUD-FIXTURE').jan, '4570232594500');
    await page.evaluate(() => window.backupToDrive(true));
    assert.equal(backup.settings.scriptUrl, scriptUrl);
    assert.equal(Object.hasOwn(backup.settings, 'catalogApiUrl'), false);

    await page.evaluate(() => window.openWishForm());
    await page.locator('#wShopUrl').fill(productUrl);
    if (!liveApi) {
      responseCode = 502;
      await page.locator('#btnAutofillWish').click();
      await page.waitForFunction(() => document.getElementById('wishCatalogStatus').textContent.includes('denied access'));
      responseCode = 200;
    }
    await page.locator('#btnAutofillWish').click();
    await page.waitForFunction(() => document.getElementById('wName').value === 'Nendoroid 3146 Ivan');
    assert.equal(await page.locator('#wPreorderEnd').inputValue(), '2026-12-03');
    await page.evaluate(() => window.saveWish());
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('fctV2')).wishlist.some(item => item.jan === '4570232594500'));

    await page.evaluate(() => window.openWishForm());
    await page.locator('button[onclick="grabFromTampermonkey(\'wish\')"]').click();
    await page.waitForFunction(() => document.getElementById('wName').value === 'Legacy clipboard figure');
    assert.equal(await page.locator('#wMaker').inputValue(), 'Legacy Studio');
    if (!liveApi) {
      await page.evaluate(() => window.closeWishForm());
      await page.locator('#dockMore').tap();
      await page.locator('[data-tab="catalog"]').tap();
      await page.locator('#catalogQuery').fill('Ivan');
      const before = productCalls.length;
      await page.locator('#catalogSearchForm [type="submit"]').tap();
      await page.waitForFunction(() => document.querySelectorAll('.catalog-result').length === 2);
      assert.deepEqual(searchCalls.sort(), ['figuya', 'goodsmile-europe']);
      assert.equal(productCalls.length, before);
      assert.equal(await page.locator('#view-catalog').evaluate(node => node.scrollWidth <= node.clientWidth + 1), true);
      assert.equal(await page.locator('.catalog-result img').count(), 2);
      await page.locator('#catalogFilterStore').selectOption('figuya');
      assert.equal(await page.locator('.catalog-result').count(), 1);
      await page.locator('#catalogFilterMax').fill('51.00');
      assert.equal(await page.locator('.catalog-result').count(), 0);
      await page.locator('#catalogFilterStore').selectOption('');
      await page.locator('#catalogFilterMaker').selectOption('Good Smile Company');
      assert.equal(await page.locator('.catalog-result').count(), 1);
      await page.locator('#catalogFilterMaker').selectOption('');
      await page.locator('#catalogFilterMax').fill('');
      await page.locator('#catalogFilterStock').selectOption('in_stock');
      assert.equal(await page.locator('.catalog-result').count(), 1);
      await page.locator('#catalogFilterStock').selectOption('');
      await page.locator('[data-action="detail"]').first().tap();
      await page.waitForFunction(() => document.querySelector('.catalog-details')?.textContent.includes('2027-06'));
      await page.locator('[data-action="detail"]').last().tap();
      await page.waitForFunction(() => document.querySelectorAll('.catalog-result').length === 1 &&
        document.querySelectorAll('.catalog-details').length === 2);
      assert.equal(productCalls.length, before + 2);
      await page.locator('[data-action="main"]').first().tap();
      await page.waitForFunction(() => document.getElementById('fName').value === 'Nendoroid 3146 Ivan');
      await page.locator('#fOrder').fill('CATALOG-SEARCH');
      await page.evaluate(() => window.saveItem());
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('fctV2')).items.some(item => item.orderNumber === 'CATALOG-SEARCH'));
      await page.locator('[data-action="wish"]').first().tap();
      await page.waitForFunction(() => document.getElementById('wName').value === 'Nendoroid 3146 Ivan');
      await page.evaluate(() => window.saveWish());
      await page.evaluate(async () => {
        const { setLang, applyI18n } = await import('/js/i18n.js');
        setLang('ru');
        applyI18n();
      });
      assert.equal(await page.locator('#catalogTitle').textContent(), 'Поиск фигурок');
      assert.equal(await page.locator('[data-action="main"]').first().textContent(), 'В коллекцию');
      await page.evaluate(() => { window.clearForm(); window.openForm({ skipDraft: true }); });
      await page.locator('#fShopUrl').fill(orzUrl);
      await page.locator('#btnAutofillMain').tap();
      await page.locator('#mainCatalogChoices select').selectOption('0');
      await page.locator('#mainCatalogChoices button').tap();
      await page.waitForFunction(() => document.getElementById('fName').value === 'Fixture Statue — Version B');
      assert.equal(await page.locator('#fDeposit').inputValue(), '');
      assert.match(await page.locator('#mainCatalogStatus').textContent(), /10 EUR.*49\.99 EUR/);
      await page.evaluate(() => window.closeForm());
      figuyaUnavailable = true;
      await page.locator('#catalogSearchForm [type="submit"]').tap();
      await page.waitForFunction(() => document.getElementById('catalogSearchStatus').textContent.includes('Figuya') &&
        document.querySelectorAll('.catalog-result').length === 1);
      assert.match(await page.locator('.catalog-offer-summary').textContent(), /Good Smile Europe/);
      console.log(profile, 'search, filters, partial failure, lazy details, GTIN grouping, layout, both save forms, translations, OrzGK selection');
    } else {
      await page.evaluate(() => window.closeWishForm());
      await page.locator('#dockMore').tap();
      await page.locator('[data-tab="catalog"]').tap();
      await page.locator('#catalogQuery').fill('Hatsune Miku');
      await page.locator('#catalogSearchForm [type="submit"]').tap();
      for (const shop of ['Good Smile Europe', 'Figuya']) {
        await page.locator('.catalog-offer-summary').getByRole('link', { name: shop, exact: true }).first().waitFor();
      }
      await page.evaluate(() => { window.clearForm(); window.openForm({ skipDraft: true }); });
      await page.locator('#fShopUrl').fill('https://www.orzgk.com/product/md-studio-ken-kaneki-tokyo-ghoul/');
      await page.locator('#btnAutofillMain').tap();
      const select = page.locator('#mainCatalogChoices select');
      await select.waitFor();
      const options = await select.locator('option').allTextContents();
      const chosen = options.findIndex(label => label.includes('Version B'));
      assert.ok(chosen > 0);
      await select.selectOption({ index: chosen });
      await page.locator('#mainCatalogChoices button').tap();
      await page.waitForFunction(() => document.getElementById('fName').value.endsWith('Version B'));
      console.log(profile, 'live search from both stores and explicit OrzGK Version B import');
    }
    console.log(profile, engine.name(), liveApi ? 'real Worker' : 'simulated API', 'collection, wishlist, confirmation, clipboard, Apps Script setting');
  } finally {
    await browser.close();
  }
}

try {
  await new Promise((done, reject) => server.once('error', reject).listen(4173, '127.0.0.1', done));
  await scenario(chromium, 'Pixel 7');
  await scenario(webkit, 'iPhone 15');
} finally {
  server.close();
}
