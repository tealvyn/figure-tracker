import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseEdgeProduct, parseEdgeSearch } from '../cloud/parser.mjs';

const samples = JSON.parse(await readFile(new URL('../examples/public-source-samples.json', import.meta.url), 'utf8'));

test('edge product parser decodes entity dates and keeps JSON-LD offers', async () => {
  const { jsonLd, url } = samples['goodsmile-rerelease'];
  const body = `<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
    <main><h1 id="product-name">figma Fluted Armor (PS5)</h1>
    <dl>
      <dt>Series</dt><dd>Demon&#039;s Souls</dd>
      <dt>Related Information</dt><dd>&#91;Available: 10/2023&#93;<br>&#91;Rerelease:07/2027&#93;</dd>
      <dt>Manufacturer</dt><dd><a>Good Smile Company</a></dd>
    </dl></main>`;
  const product = await parseEdgeProduct(new Response(body), url);
  assert.equal(product.figure.franchise, "Demon's Souls");
  assert.equal(product.variants[0].release.value, '2027-07');
  assert.equal(product.variants[0].originalRelease.value, '2023-10');
  assert.equal(product.offers[0].availability, 'preorder');
  assert.ok(product.offers[0].price.amount);
});

test('edge product parser rejects an HTML interstitial and limits response size', async () => {
  const url = samples['figuya-item'].url;
  await assert.rejects(parseEdgeProduct(new Response('<html><title>Just a moment</title></html>'), url), { code: 'shape' });
  await assert.rejects(parseEdgeProduct(new Response('x'.repeat(1_500_001)), url), { code: 'shape' });
});

test('edge search reads next-page query parameters from escaped markup', async () => {
  const html = `<main><div class="products-index-results">
    <a class="product-card-link" href="/products/figure"><div class="corner-ribbon-band">Pre-order</div>
      <img alt="Exclusive badge" src="/wrong.png"><figure class="product-card-photo"><img src="/figure.png"></figure>
      <p class="product-card-maker">Fixture maker</p><span class="product-card-price">€1,249.95</span>
      <h3 class="product-card-title">Miku &amp; Friends</h3></a>
    <a href="/products?q=Miku&amp;page=2" aria-label="Next page">Next</a></div></main>`;
  const data = await parseEdgeSearch(new Response(html), {
    source: 'goodsmile-europe', url: 'https://goodsmile-europe.com/products?q=Miku', page: 1
  });
  assert.equal(data.items[0].title, 'Miku & Friends');
  assert.equal(data.items[0].availability, 'preorder');
  assert.equal(data.items[0].maker, 'Fixture maker');
  assert.equal(data.items[0].price.amount, 1249.95);
  assert.equal(data.items[0].imageUrl, 'https://goodsmile-europe.com/figure.png');
  assert.equal(data.nextPage, 2);
});

test('Figuya extracts only public product rows with their thumbnail, displayed price and stock', async () => {
  const html = `<main><div id="search_results">
    <div class="search-row" data-search-result-key="Article-23"><a class="title" href="/en/blog/figure">News</a></div>
    <div class="search-row js-row" data-search-result-key="Product-12">
      <img src="https://figuya-media.com/figure.png"><a class="title" href="/en/products/figure">Fixture Figure</a>
      <span class="badge-label">In Stock</span><span class="now">€49.99</span>
    </div></div></main>`;
  const result = await parseEdgeSearch(new Response(html), {
    source: 'figuya', url: 'https://figuya.com/en/search?q=fixture', page: 1
  });
  assert.deepEqual(result.items, [{
    id: 'figure', source: 'figuya', title: 'Fixture Figure', maker: null, url: 'https://figuya.com/en/products/figure',
    imageUrl: 'https://figuya-media.com/figure.png', price: { amount: 49.99, currency: 'EUR' }, availability: 'in_stock', gtin: null
  }]);
});
