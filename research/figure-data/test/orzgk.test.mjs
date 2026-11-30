import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseOrzgkProduct } from '../cloud/orzgk.mjs';
import { createCatalogWorker } from '../cloud/worker.mjs';
import { toClipboard } from '../catalog.mjs';

const url = 'https://www.orzgk.com/product/fixture-statue/';
const variation = (id, model, payment, price, inStock) => ({
  variation_id: id, sku: 'shared-sku', attributes: { attribute_model: model, attribute_pa_payment: payment },
  price_html: `<bdi><span>&euro;</span>${price}</bdi>`, is_in_stock: inStock, is_purchasable: true,
  image: { full_src: `https://www.orzgk.com/images/${model}.jpg` }
});
const rows = [
  variation(11, 'S', 'full-payment', '250.00', false), variation(12, 'S', 'deposit', '40.00', false),
  variation(13, 'S-', 'full-payment-week-special-offer', '275.00', true),
  variation(14, 'S-', 'full-payment', '300.00', false), variation(15, 'S-', 'full-payment-tbd', '1.00', true)
];
const markup = (options = rows) => `<!doctype html><main>
<form data-product_id="123" data-product_variations="${JSON.stringify(options).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}">
<select name="attribute_model"><option value="S">S</option><option value="S-">S-</option></select></form>
<div class="product_meta_r"><span>Product Phase:</span> Released</div>
<div class="product_meta_r"><span>Product State:</span> In Stock</div>
<div class="product_meta_r"><span>Scale:</span> 1/6</div>
<div class="product_meta_r"><span>Est Released Time:</span> 2026/11</div>
<div class="woocommerce-Tabs-panel--description"><p>Studio: Fixture Studio<br>
Size: S: 70cm (H) x 64cm (W) x 57cm (D)<br>S- :48cm (H) x 41cm (W) x 38cm (D)<br>Material: Resin, PU</p></div>
<img data-large_image="https://www.orzgk.com/images/shared.jpg"></main>
<script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'Product', url, name: 'Fixture Statue',
  offers: { '@type': 'AggregateOffer', priceCurrency: 'USD', lowPrice: '1' } }] })}</script>`;

test('OrzGK keeps variant images, dimensions, price, stock and payment plans separate', async () => {
  const result = await parseOrzgkProduct(new Response(markup()), url);
  const [s, mini] = result.variants;
  const [regular, special, second] = result.offers;
  assert.equal(result.figure.studio, 'Fixture Studio');
  assert.equal(s.release.value, '2026-11');
  assert.equal(s.scale, '1/6');
  assert.equal(s.dimensions.heightMm, 700);
  assert.equal(mini.dimensions.heightMm, 480);
  assert.deepEqual(s.materials, ['Resin', 'PU']);
  assert.equal(result.offers.length, 3);
  assert.equal(regular.variantId, s.id);
  assert.equal(regular.fullPrice.amount, 250);
  assert.equal(regular.deposit.amount, 40);
  assert.equal(regular.balance.amount, 210);
  assert.equal(regular.availability, 'out_of_stock');
  assert.equal(special.variantId, mini.id);
  assert.equal(special.availability, 'in_stock');
  assert.equal(special.fullPrice.amount, 275);
  assert.equal(second.fullPrice.amount, 300);
  assert.equal(second.deposit, null);
  assert.equal(second.availability, 'out_of_stock');
  assert.ok(result.images.some(image => image.variantId === null));
  assert.deepEqual(toClipboard(result, { variantId: s.id }).items[0].images, ['https://www.orzgk.com/images/S.jpg']);
  assert.equal(toClipboard(result, { variantId: mini.id, offerId: special.id }).items[0].price, 275);
  assert.throws(() => toClipboard(result, { variantId: mini.id, offerId: regular.id }), { code: 'input' });
});

test('OrzGK rejects mismatching products, duplicate variants and blocked pages', async () => {
  await assert.rejects(parseOrzgkProduct(new Response(markup()), url.replace('fixture-statue', 'another')), { code: 'shape' });
  await assert.rejects(parseOrzgkProduct(new Response(markup([rows[0], rows[0]])), url), { code: 'shape' });
  await assert.rejects(parseOrzgkProduct(new Response('<html>Checking your browser</html>'), url), { code: 'shape' });
});

test('OrzGK clipboard requires a valid variant and offer, bound to one canonical product cache entry', async () => {
  const worker = createCatalogWorker({ cache: {
    match: async () => undefined, put: async () => {}
  }, fetchImpl: async () => new Response(markup(), { headers: { 'Content-Type': 'text/html' } }) });
  const rate = { limit: async () => ({ success: true }) };
  const env = { CLIENT_RATE: rate, EDGE_RATE: rate, CATALOG_ORZGK: 'enabled',
    CATALOG_BUDGET: { idFromName: () => 'id', get: () => ({fetch: async () => new Response(null, { status: 204 })}) } };
  const send = (variant = '', offer = '') => worker.fetch(new Request(
    'https://api.example/v1/product?source=orzgk&id=fixture-statue&format=clipboard' +
    (variant ? '&variant=' + variant : '') + (offer ? '&offer=' + offer : '')
  ), env, { waitUntil: () => {} });
  const requested = await send();
  assert.equal(requested.status, 409);
  const { choices } = await requested.json();
  assert.equal(choices.length, 3);
  const [a, b] = choices;
  assert.equal((await send(a.variantId, b.offerId)).status, 400);
  assert.equal((await send('invalid%2Fvariant')).status, 400);
  const exact = await send(b.variantId, b.offerId);
  assert.equal((await exact.json()).data.items[0].price, 275);
});
