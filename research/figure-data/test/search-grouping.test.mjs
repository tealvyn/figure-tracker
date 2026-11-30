import assert from 'node:assert/strict';
import { test } from 'node:test';
import { combineCatalogResults, confirmedGtin } from '../../../js/catalog-search.js';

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
