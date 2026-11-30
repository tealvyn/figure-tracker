import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import Ajv2020 from 'ajv/dist/2020.js';

const [, , base, ...flags] = process.argv;
if (!base) throw new Error('Usage: node test/cloud-smoke.mjs <Worker origin> [--probes]');
const validate = new Ajv2020().compile(JSON.parse(await readFile(new URL('../schema/catalog.schema.json', import.meta.url), 'utf8')));
const appOrigin = 'https://tealvyn.github.io';

async function check(path, parameters, verify, label) {
  const url = new URL(path, base);
  url.search = new URLSearchParams(parameters).toString();
  const started = performance.now();
  let response, json;
  try {
    response = await fetch(url, { headers: { Origin: appOrigin }, signal: AbortSignal.timeout(15_000) });
    json = await response.json();
    assert.ok(response.ok && json.ok, `HTTP ${response.status} / ${json.code ?? 'unavailable'}`);
    assert.equal(response.headers.get('access-control-allow-origin'), appOrigin);
    const details = verify(json.data, response);
    console.log(JSON.stringify({
      label, status: response.status, ms: Math.round(performance.now() - started),
      cache: response.headers.get('x-catalog-cache'), upstream: Number(response.headers.get('x-catalog-upstream-requests')),
      workerTiming: response.headers.get('server-timing')?.match(/catalog;dur=\d+/)?.[0] ?? null,
      ...details
    }));
  } catch (error) {
    console.error(JSON.stringify({
      label, status: response?.status, upstreamStatus: json?.upstreamStatus, code: json?.code,
      ms: Math.round(performance.now() - started), error: error.message
    }));
    process.exitCode = 1;
  }
}

const figures = [
  { source: 'goodsmile', id: '11268', gtin: '4570232599116', currency: 'JPY', release: '2027-07' },
  { source: 'goodsmile-europe', id: 'nendoroid-3146-ivan', gtin: '4570232594500', currency: 'EUR', release: '2027-06' },
  { source: 'figuya', id: '107080', gtin: '4573646273702', currency: 'EUR', release: '2026-09' }
];

await Promise.all(figures.map(async ({ source, id, gtin, currency, release }) => {
  await check('/v1/product', { source, id }, product => {
    assert.equal(validate(product), true, JSON.stringify(validate.errors));
    const [variant] = product.variants;
    const [offer] = product.offers;
    assert.ok([variant.jan, variant.ean].includes(gtin));
    assert.ok(product.images.some(image => image.role === 'main'));
    assert.equal(offer.price.currency, currency);
    assert.notEqual(offer.availability, 'unknown');
    assert.ok(variant.release?.value?.startsWith(release), 'Expected a release month');
    return { price: offer.price, availability: offer.availability, images: product.images.length, release: variant.release.value };
  }, `${source}:product`);
  await wait(1750);
  await check('/v1/product', { source, id, format: 'clipboard' }, (data, response) => {
    assert.equal(data.app, 'FigureTracker');
    assert.equal(data.items[0].jan, gtin);
    const cache = response.headers.get('x-catalog-cache');
    if (cache === 'HIT') assert.equal(response.headers.get('x-catalog-upstream-requests'), '0');
    return { imageCount: data.items[0].images?.length, warm: cache === 'HIT' };
  }, `${source}:clipboard`);
  if (source !== 'goodsmile') {
    await wait(1750);
    const search = page => check('/v1/search', { source, q: 'Hatsune Miku', page }, data => {
      assert.ok(data.items.length && data.items.some(item => /Hatsune Miku/i.test(item.title)));
      assert.ok(data.items.some(item => /^https:\/\//.test(item.imageUrl ?? '') &&
        item.price?.currency === 'EUR' && Number.isFinite(item.price.amount) && item.availability !== 'unknown'));
      if (source === 'goodsmile-europe') assert.ok(data.items.some(item => item.maker));
      assert.equal(data.page, page);
      return { items: data.items.length, nextPage: data.nextPage };
    }, `${source}:search-${page}`);
    await search(1);
    if (source === 'goodsmile-europe') {
      await wait(1750);
      await search(2);
    }
  }
}));

if (flags.includes('--probes')) {
  await Promise.all(['amiami', 'orzgk', 'myfigurecollection'].map(source =>
    check('/v1/probe', { source }, data => {
      assert.ok(Number.isInteger(data.status) && typeof data.verified === 'boolean');
      return { storeStatus: data.status, contentType: data.contentType, challenged: data.challenged, verified: data.verified };
    }, `${source}:probe`)));
}
