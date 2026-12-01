import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogSearchSources, combineCatalogResults, confirmedGtin, filterCatalogResults,
  normalizeCatalogSearchPage } from '../../../js/catalog-search.js';

test('catalog search groups canonical GTINs across stores while keeping variant conflicts independent', () => {
  const gtin = '4570232594500';
  const europe = { source: 'goodsmile-europe', sku: gtin, gtin };
  const figuya = { source: 'figuya', sku: gtin, gtin };
  assert.equal(confirmedGtin(gtin), '04570232594500');
  assert.equal(confirmedGtin('00000000'), null);
  assert.equal(confirmedGtin('4570232594501'), null);
  assert.equal(combineCatalogResults([europe, figuya]).length, 1);
  assert.equal(combineCatalogResults([europe, { ...figuya, gtin: null }]).length, 2);
  const product = edition => ({ variants: [{ jan: gtin, edition }] });
  assert.equal(combineCatalogResults([
    { ...europe, product: product('A') }, { ...figuya, product: product('B') }
  ]).length, 2);
  assert.equal(combineCatalogResults([europe, { ...figuya, product: { variants: [{}, {}] } }]).length, 2);
  assert.equal(combineCatalogResults([europe, { ...europe }]).length, 2);
});

test('only search capabilities choose store adapters, independent of imports and unknown IDs', () => {
  const product = ['goodsmile', 'goodsmile-europe', 'figuya', 'orzgk'];
  assert.deepEqual(catalogSearchSources({ product, search: ['figuya', 'figuya', 'not-installed'] }), ['figuya']);
  assert.deepEqual(catalogSearchSources({ product, search: [] }), []);
  assert.throws(() => catalogSearchSources({ product }), { code: 'shape' });
});

test('invalid success payloads cannot masquerade as an empty search', () => {
  const source = 'goodsmile-europe';
  const url = 'https://goodsmile-europe.com/products/miku';
  const row = { title: ' Miku ', url, price: { amount: 25, currency: 'EUR' }, availability: 'preorder', maker: 'Good Smile Company' };
  assert.throws(() => normalizeCatalogSearchPage({ variants: [], offers: [], url }, source, 1), { code: 'shape' });
  assert.throws(() => normalizeCatalogSearchPage({ items: [{ url, name: 'Miku' }], page: 1 }, source, 1), { code: 'shape' });
  assert.throws(() => normalizeCatalogSearchPage({ items: [], page: 2 }, source, 1), { code: 'shape' });
  assert.deepEqual(normalizeCatalogSearchPage({ items: [], page: 1 }, source, 1).items, []);
  const page = normalizeCatalogSearchPage({ items: [null, row, { ...row, url: url + '?ref=test' }], page: 1, nextPage: 2 }, source, 1);
  assert.equal(page.received, 3);
  assert.equal(page.normalized, 2);
  assert.deepEqual(page.items, [{ ...row, title: 'Miku', source }]);
  assert.equal(page.nextPage, 2);
  assert.equal(filterCatalogResults(page.items, { stock: 'preorder', min: '20' }).length, 1);
  assert.equal(filterCatalogResults(page.items, { max: '20' }).length, 0);
  const grouped = combineCatalogResults(filterCatalogResults(page.items));
  assert.equal(grouped.flat().length, page.items.length);
});
