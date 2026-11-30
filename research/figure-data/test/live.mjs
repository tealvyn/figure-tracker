import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import Ajv2020 from 'ajv/dist/2020.js';
import { createFigureSources } from '../index.mjs';
import { groupOffers } from '../catalog.mjs';

const readJson = async file => JSON.parse(await readFile(new URL(file, import.meta.url), 'utf8'));
const raw = await readJson('../examples/public-source-samples.json');
const validate = new Ajv2020().compile(await readJson('../schema/catalog.schema.json'));
const api = createFigureSources();

async function checkGroup(names) {
  const products = {};
  let reachable = true;
  for (const name of names) {
    const sample = raw[name];
    try {
      const product = await api.getProductByUrl(sample.url);
      assert.equal(validate(product), true, JSON.stringify(validate.errors));
      const knownBarcode = sample.jsonLd.gtin ?? sample.jsonLd.gtin13;
      assert.ok(product.variants.some(variant => [variant.jan, variant.ean].includes(knownBarcode)));
      assert.ok(product.images.some(image => image.role === 'main'));
      assert.equal(product.offers[0].price.currency, sample.jsonLd.offers.priceCurrency);
      console.log(name, product.variants[0].release?.value ?? '?', product.offers[0].availability, product.images.length);
      products[name] = product;
    } catch (error) {
      if (!['rate', 'blocked', 'auth'].includes(error.code)) throw error;
      console.error(name, error.code, error.status ?? '', error.retryAfterMs ?? '');
      reachable = false;
      process.exitCode = 1;
      break;
    }
  }
  return { products, reachable };
}

const [company, europe, figuya] = await Promise.all([
  checkGroup(['goodsmile-item', 'goodsmile-jp', 'goodsmile-rerelease', 'goodsmile-budget']),
  checkGroup(['europe-item', 'europe-same', 'europe-instock', 'europe-scale']),
  checkGroup(['figuya-item', 'figuya-miku', 'figuya-rerelease', 'figuya-scale'])
]);

if (company.reachable) {
  const categories = await api.getCategories('goodsmile');
  const preorders = await api.getPreorders('goodsmile');
  const bare = await api.getProductById('goodsmile', '1144443');
  assert.ok(categories.some(item => item.title === 'Nendoroid Series'));
  assert.ok(preorders.items.length);
  assert.equal(bare.sourceProductId, '1144443');
  console.log('goodsmile operations', categories.length, preorders.items.length, bare.sourceProductId);
}

if (europe.reachable) {
  const first = await api.searchProducts('goodsmile-europe', 'Hatsune Miku', { sort: 'newest' });
  assert.ok(first.items.some(item => /Hatsune Miku/i.test(item.title)));
  assert.ok(first.nextPage);
  const second = await api.searchProducts('goodsmile-europe', 'Hatsune Miku', { sort: 'newest' }, first.nextPage);
  assert.ok(second.items.length);
  assert.notEqual(second.items[0].id, first.items[0].id);
  assert.deepEqual((await api.searchProducts('goodsmile-europe', 'figuretrackernomatch000')).items, []);
  const brands = await api.getCategories('goodsmile-europe');
  const preorders = await api.getPreorders('goodsmile-europe');
  const newest = await api.getNewProducts('goodsmile-europe');
  const [prices, statuses, releases, gallery] = await Promise.all([
    api.getProductPrice('goodsmile-europe', 'nendoroid-3146-ivan'),
    api.getProductAvailability('goodsmile-europe', 'nendoroid-3146-ivan'),
    api.getProductReleaseDate('goodsmile-europe', 'nendoroid-3146-ivan'),
    api.getProductImages('goodsmile-europe', 'nendoroid-3146-ivan')
  ]);
  assert.ok(brands.some(item => item.id === 'nendoroid-series'));
  assert.ok(preorders.items.some(item => item.availability === 'preorder'));
  assert.ok(newest.items.length);
  assert.equal(prices[0].price.currency, 'EUR');
  assert.notEqual(statuses[0].availability, 'unknown');
  assert.ok(releases.variants.length && gallery.length);
  console.log('goodsmile-europe operations', first.items.length, second.items.length, brands.length,
    preorders.items.length, newest.items.length, 'exact-empty-query: 0', '4 product projections');
}

if (figuya.reachable) {
  const newProducts = await api.getNewProducts('figuya');
  const categories = await api.getCategories('figuya');
  const numeric = await api.getProductById('figuya', '107080');
  const search = await api.searchProducts('figuya', 'Hatsune Miku');
  const empty = await api.searchProducts('figuya', 'figuretrackernomatch000');
  assert.ok(newProducts.items.length);
  assert.ok(categories.some(item => item.id === '1-8-scale-figures'));
  assert.equal(numeric.variants[0].ean, '4573646273702');
  assert.ok(search.items.some(item => /Hatsune Miku/i.test(item.title)));
  assert.equal(search.nextPage, null);
  assert.deepEqual(empty.items, []);
  console.log('figuya operations', newProducts.items.length, categories.length, numeric.sourceProductId, search.items.length, 'empty-query result: 0');
}

if (company.reachable && europe.reachable) {
  const miku = company.products['goodsmile-item'];
  const offers = groupOffers(miku, miku.variants[0].id, [europe.products['europe-same']]).offers;
  assert.deepEqual(offers.map(offer => offer.price.currency), ['JPY', 'EUR']);
  console.log('cross-store match', miku.variants[0].jan, offers.map(offer => offer.price.currency).join(', '));
}
