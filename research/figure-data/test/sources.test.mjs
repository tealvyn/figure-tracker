import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import { createFigureSources, importMfcObservation, importOrzGkObservation, parseAmiAmiCapture, parseProductHtml } from '../index.mjs';
import { findByJan, groupOffers, matchVariants, recordObservation, toClipboard } from '../catalog.mjs';
import { gtin, partialDate } from '../model.mjs';
import { createHandler } from '../http.mjs';
import { normalizeClipboardPayload } from '../../../js/clipboard-import.js';

const data = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const raw = await data('../examples/public-source-samples.json');
const normalized = await data('../examples/normalized-samples.json');
const validate = new Ajv2020().compile(await data('../schema/catalog.schema.json'));

function fixtureHtml(sample) {
  const escape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const specs = Object.entries(sample.definitions).map(([k, v]) => `<dt>${escape(k)}</dt><dd>${escape(v)}</dd>`).join('');
  const media = sample.gallery.map(src => `<img src="${escape(src)}">`).join('');
  return `<script type="application/ld+json">${JSON.stringify(sample.jsonLd).replaceAll('<', '\\u003c')}</script>
    <main><h1 id="product-name">${escape(sample.visibleTitle)}</h1>
    <ul id="tags-list"><li class="c-label--code">${escape(sample.modelNumber)}</li></ul>
    <dl class="products-show-specs">${specs}</dl>
    ${media}
    ${sample.bonusImage ? `<h2>Good Smile Company Bonus</h2><div><p>${escape(sample.bonus)}</p><img src="${escape(sample.bonusImage)}"></div>` : ''}
    <div id="buy"><p class="price-note">${sample.inclVat ? 'incl. VAT' : ''}</p></div>
    <div class="products-show-cta-dates"><p class="products-show-cta-ship" data-soon><time datetime="${escape(sample.deadline)}"></time></p>
      <p class="products-show-cta-ship">Expected to ship ${escape(sample.arrival)}</p></div></main>`;
}

function parsed(name) {
  const sample = raw[name];
  return parseProductHtml(sample.url, fixtureHtml(sample), sample.observedAt);
}

function valid(record) {
  assert.equal(validate(record), true, JSON.stringify(validate.errors));
}

test('source records and examples satisfy the catalog schema and cite value provenance', () => {
  for (const record of [...Object.values(normalized), ...Object.keys(raw).filter(key => raw[key].jsonLd).map(parsed)]) {
    valid(record);
    assert.equal(record.provenance['/figure/title'].url, record.url);
    for (const [index, offer] of record.offers.entries()) {
      if (offer.price) assert.ok(record.provenance[`/offers/${index}/price`]);
    }
  }
});

test('AmiAmi public capture preserves Japanese title, month precision, availability and gallery', () => {
  const sample = raw['amiami-item'];
  const record = parseAmiAmiCapture(sample.json, sample.observedAt);
  assert.equal(record.variants[0].jan, '4580416941044');
  assert.equal(record.variants[0].release.value, '2019-06');
  assert.equal(record.variants[0].releaseStatus, 'released');
  assert.equal(record.offers[0].availability, 'sold_out');
  assert.equal(record.offers[0].price.amount, 3230);
  assert.ok(record.figure.japaneseTitle.includes('初音ミク'));
  assert.equal(record.images[1].role, 'gallery');
  assert.throws(() => parseAmiAmiCapture({ RSuccess: false, item: sample.json.item }), { code: 'shape' });
});

test('Good Smile preserves bonus photography, display price, and distinct original and rerelease months', () => {
  const original = parsed('goodsmile-item');
  const next = parsed('goodsmile-rerelease');
  assert.equal(original.offers[0].price.currency, 'JPY');
  assert.equal(original.offers[0].price.amount, 7800);
  assert.equal(original.offers[0].orderBonus, 'Silver Crown');
  assert.equal(original.variants[0].bonus, null);
  assert.ok(original.images.some(image => image.role === 'bonus'));
  assert.equal(next.variants[0].originalRelease.value, '2023-10');
  assert.equal(next.variants[0].rereleaseOn.value, '2027-07');
  assert.equal(parsed('goodsmile-jp').offers[0].market, 'JP');
});

test('Good Smile Europe identifies Finland shipping, preorder deadline and arrival precision', () => {
  const record = parsed('europe-item');
  const [offer] = record.offers;
  assert.deepEqual(offer.shippingFinland, { country: 'FI', available: true, rate: { amount: 17.9, currency: 'EUR' } });
  assert.equal(offer.vatIncluded, true);
  assert.equal(offer.preorderEnd.value, '2026-12-03');
  assert.deepEqual(offer.expectedArrival, { value: '2027-06', precision: 'month', qualifier: 'late', raw: 'Late June 2027' });
  assert.equal(parsed('europe-instock').offers[0].availability, 'in_stock');
  assert.equal(parsed('europe-scale').variants[0].scale, '1/7');
});

test('Figuya uses visible month precision and recognizes stocked, sold out, rerelease and scale', () => {
  const sold = parsed('figuya-item');
  const inStock = parsed('figuya-miku');
  assert.equal(raw['figuya-item'].jsonLd.releaseDate, '2026-09-30');
  assert.equal(sold.variants[0].release.value, '2026-09');
  assert.equal(sold.offers[0].availability, 'sold_out');
  assert.equal(sold.variants[0].heightMm, 140);
  assert.equal(inStock.variants[0].release, null);
  assert.equal(inStock.variants[0].releaseStatus, 'released');
  assert.equal(inStock.offers[0].availability, 'in_stock');
  assert.equal(parsed('figuya-scale').variants[0].scale, '1/8');
  assert.equal(parsed('figuya-rerelease').variants[0].originalRelease.value, '2024-08');
});

test('a verified cross-store GTIN groups offers and version conflicts remain distinct', () => {
  const company = parsed('goodsmile-item');
  const europe = parsed('europe-same');
  const [a] = company.variants;
  const [b] = europe.variants;
  assert.deepEqual(matchVariants(company, a, europe, b), { status: 'match', reason: 'barcode' });
  assert.deepEqual(groupOffers(company, a.id, [europe]).offers.map(offer => offer.price.currency), ['JPY', 'EUR']);
  assert.equal(findByJan([company, europe], a.jan).length, 2);
  assert.equal(matchVariants(company, a, europe, { ...b, edition: 'DX' }).status, 'review');
  assert.equal(matchVariants(company, { ...a, scale: '1/7' }, europe, { ...b, scale: '1/8' }).status, 'distinct');
  assert.equal(matchVariants(company, a, europe, { ...b, reissue: true }).status, 'review');
  assert.equal(matchVariants(company, a, europe, parsed('europe-instock').variants[0]).status, 'distinct');
});

test('manual imports separate payments and MFC rerelease entries even when the barcode is reused', () => {
  const orz = importOrzGkObservation('https://www.orzgk.com/product/cell/', {
    title: 'X Studio - Dragon Ball Cell', versions: [
      { id: 'test-deposit', name: 'Test deposit option', phase: 'Released', deposit: { amount: 50, currency: 'USD' } },
      { id: 'test-full', name: 'Test full option', phase: 'Pre-Order Close', availability: 'preorder_closed', fullPrice: { amount: 250, currency: 'USD' } }
    ]
  });
  valid(orz);
  assert.equal(orz.offers[0].fullPrice, null);
  assert.equal(orz.offers[0].availability, 'unknown');
  assert.equal(orz.offers[1].availability, 'preorder_closed');
  assert.equal(toClipboard(orz, { variantId: orz.variants[0].id }).items[0].price, undefined);
  const mfc = importMfcObservation('https://myfigurecollection.net/item/187', {
    title: 'Hatsune Miku', scale: '1/8', releases: [
      { date: '2008-09', jan: '4582191965062', reissue: false },
      { date: '2009-05', jan: '4582191965062', reissue: true },
      { date: '2011-07-14', jan: '4582191965062', reissue: true }
    ]
  });
  valid(mfc);
  assert.equal(mfc.offers.length, 0);
  assert.equal(findByJan([mfc], '4582191965062').length, 3);
  assert.equal(matchVariants(mfc, mfc.variants[1], mfc, mfc.variants[2]).status, 'distinct');
});

test('history preserves last known facts, appends observed changes, and ignores a repeated observation', () => {
  const first = recordObservation(null, parsed('figuya-item'));
  const next = structuredClone(first);
  next.observedAt = new Date(Date.parse(first.observedAt) + 1000).toISOString();
  next.offers[0].price = { amount: 29.99, currency: 'EUR' };
  next.variants[0].release = null;
  delete next.provenance['/variants/0/release'];
  const final = recordObservation(first, next);
  valid(final);
  assert.equal(final.priceHistory.length, 2);
  assert.equal(final.priceHistory.at(-1).previousValue.amount, 34.99);
  assert.equal(final.releaseHistory.length, 1);
  assert.equal(final.variants[0].release.value, '2026-09');
  assert.equal(final.provenance['/variants/0/release'].observedAt, first.observedAt);
  assert.equal(recordObservation(final, next), final);
});

test('history requires review when a known item code starts referring to a different release edition', () => {
  const first = recordObservation(null, parsed('europe-item'));
  const next = structuredClone(first);
  next.observedAt = new Date(Date.parse(first.observedAt) + 1000).toISOString();
  next.variants[0].ean = '4570232595965';
  assert.throws(() => recordObservation(first, next), { code: 'variant_changed' });
  assert.equal(matchVariants(first, first.variants[0], next, next.variants[0]).reason, 'barcode_conflict');
});

test('partial dates keep precision and invalid calendar values and barcodes are rejected', () => {
  assert.equal(partialDate('Late September 2026').value, '2026-09');
  assert.equal(partialDate('Q4 2026').precision, 'quarter');
  assert.equal(partialDate('2026-02-29'), null);
  assert.equal(partialDate('2024-02-29').precision, 'day');
  assert.equal(gtin('4580416941044'), '4580416941044');
  assert.equal(gtin('4580416941045'), null);
  assert.equal(gtin('0000000000000'), null);
});

test('clipboard export passes through the existing tracker importer', () => {
  const [item] = normalizeClipboardPayload(toClipboard(parsed('figuya-item')));
  assert.equal(item.name, 'Kurisu Makise - Noodle Stopper - Furyu');
  assert.equal(item.price, '34.99');
  assert.equal(item.currency, 'EUR');
  assert.equal(item.year, '2026');
  assert.ok(item.img.startsWith('https://'));
});

const response = (body, status = 200, headers = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });

test('transport deduplicates successful requests and retries transient errors once', async () => {
  let calls = 0;
  const sample = raw['europe-item'];
  const api = createFigureSources({ minIntervalMs: 0, wait: async () => {}, fetchImpl: async () => {
    calls++;
    if (calls === 1) return response('temporary', 503);
    return response(fixtureHtml(sample));
  } });
  const [a, b] = await Promise.all([api.getProductByUrl(sample.url), api.getProductByUrl(sample.url)]);
  assert.equal(calls, 2);
  assert.deepEqual(a, b);
  assert.notEqual(a, b);
  assert.equal((await api.getProductImages('goodsmile-europe', 'nendoroid-3146-ivan')).length, a.images.length);
  assert.equal(calls, 2);
});

test('transport rejects HTTP 200 interstitials, unsafe redirects and private paths', async () => {
  const sample = raw['europe-item'];
  let calls = 0;
  const api = createFigureSources({ minIntervalMs: 0, fetchImpl: async () => {
    calls++;
    return response('<html><title>Checking your browser</title></html>');
  } });
  await assert.rejects(api.getProductByUrl(sample.url), { code: 'shape' });
  await assert.rejects(api.getProductByUrl(sample.url), { code: 'shape' });
  assert.equal(calls, 2);
  const redirect = createFigureSources({ minIntervalMs: 0, fetchImpl: async () =>
    response('', 302, { location: 'https://127.0.0.1/private' }) });
  await assert.rejects(redirect.getProductByUrl(sample.url), { code: 'redirect' });
  assert.throws(() => api.getProductByUrl('https://figuya.com/en/cart'), { code: 'input' });
  assert.throws(() => api.getProductById('myfigurecollection', '187'), { code: 'blocked' });
});

test('transport respects Retry-After and stops on access denial', async () => {
  let time = Date.parse('2026-11-30T12:00:00Z'), calls = 0;
  const api = createFigureSources({ minIntervalMs: 0, now: () => time, fetchImpl: async () =>
    ++calls === 1 ? response('', 429, { 'retry-after': '30' }) : response('', 403) });
  const url = raw['europe-item'].url;
  await assert.rejects(api.getProductByUrl(url), { code: 'rate', retryAfterMs: 30000 });
  await assert.rejects(api.getProductByUrl(url), { code: 'rate', retryAfterMs: 30000 });
  assert.equal(calls, 1);
  time += 30001;
  await assert.rejects(api.getProductByUrl(url), { code: 'blocked' });
  assert.equal(calls, 2);
});

test('Europe reads listing ribbons and an explicit next page without reporting the current page as next', async () => {
  const api = createFigureSources({ minIntervalMs: 0, fetchImpl: async url => {
    const isSecond = new URL(url).searchParams.get('page') === '2';
    return response(`<main><div class="products-index-results">
      <a href="/products/nendoroid-3146-ivan" class="product-card-link">
        <div class="corner-ribbon-band">Pre-order</div><h3 class="product-card-title">Ivan</h3>
      </a>${isSecond ? '' : '<a aria-label="Next page" href="/products?page=2"></a>'}</div></main>`);
  } });
  const first = await api.getPreorders('goodsmile-europe');
  assert.equal(first.items[0].availability, 'preorder');
  assert.equal(first.nextPage, 2);
  assert.equal((await api.getPreorders('goodsmile-europe', first.nextPage)).nextPage, null);
});

test('Figuya search uses the public first page and admits neither pagination nor filters', async () => {
  let requested;
  const api = createFigureSources({ minIntervalMs: 0, fetchImpl: async url => {
    requested = url;
    return response(`<main><h1>Search</h1><div id="search_results">
      <a class="title" href="/en/products/test-miku">Miku</a>
      <a class="title" href="/en/characters/miku">Miku character</a>
    </div><a href="/en/search?q=Miku&page=2">Next</a></main>`);
  } });
  const result = await api.searchProducts('figuya', 'Miku');
  assert.equal(requested, 'https://figuya.com/en/search?q=Miku');
  assert.deepEqual(result.items.map(item => item.id), ['test-miku']);
  assert.equal(result.nextPage, null);
  assert.throws(() => api.searchProducts('figuya', 'Miku', {}, 2), { code: 'unsupported' });
  assert.throws(() => api.searchProducts('figuya', 'Miku', { order: 'price' }), { code: 'unsupported' });
});

test('REST handler serves JSON with an explicit CORS origin and admits only GET', async () => {
  const sample = raw['europe-item'];
  const api = createFigureSources({ minIntervalMs: 0, fetchImpl: async () => response(fixtureHtml(sample)) });
  const handle = createHandler({ api, allowedOrigin: 'https://tealvyn.github.io' });
  const url = 'https://local.example/v1/product?source=goodsmile-europe&id=nendoroid-3146-ivan';
  const result = await handle(new Request(url, { headers: { origin: 'https://tealvyn.github.io' } }));
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), 'https://tealvyn.github.io');
  assert.equal((await result.json()).data.offers[0].price.amount, 49.99);
  assert.equal((await handle(new Request(url, { headers: { origin: 'https://other.example' } }))).status, 403);
  assert.equal((await handle(new Request(url, { method: 'POST' }))).status, 405);
});
