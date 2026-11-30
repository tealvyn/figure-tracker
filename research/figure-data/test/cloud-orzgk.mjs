import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import Ajv from 'ajv/dist/2020.js';
import { parseOrzgkProduct } from '../cloud/orzgk.mjs';

const [base, captureDir] = process.argv.slice(2);
if (!base && !captureDir) throw new Error('Usage: node test/cloud-orzgk.mjs <Worker origin> [raw captures directory]');
const validate = new Ajv({ allowUnionTypes: true }).compile(JSON.parse(await readFile(new URL('../schema/catalog.schema.json', import.meta.url))));
const slugs = [
  'cell', 'model-2-studio', 'dim-studio-dragon-ball-frieza-form-series-full-power-form',
  'ein-studio-original-summer-pre-order', 'md-studio-ken-kaneki-tokyo-ghoul',
  'last-sleep-studio-one-piece-thor-enel-pre-order', 'prime-1-studio-premium-masterline-overlord-albedo-pmovl-01licensed',
  'cheng-studio-demon-series-upper-moon-3-akaza', '27abyss-studio-pure-vessel-hollow-knight',
  'adc-studio-made-in-abyss-reg-pre-order', 'wu-shuang-studio-dragon-ball-yamcha',
  'zuo-ban-studio-one-piece-shogun-seal-7-yamato-pre-order'
];
async function request(slug, params = {}) {
  const endpoint = new URL('/v1/product', base);
  endpoint.search = new URLSearchParams({ source: 'orzgk', id: slug, ...params });
  const started = performance.now();
  const origin = 'https://tealvyn.github.io';
  const response = await fetch(endpoint, { headers: { Origin: origin }, signal: AbortSignal.timeout(16_000) });
  const body = await response.json();
  const timing = { status: response.status, upstreamStatus: body.upstreamStatus, code: body.code,
    ms: Math.round(performance.now() - started), cache: response.headers.get('x-catalog-cache'),
    upstream: Number(response.headers.get('x-catalog-upstream-requests')) };
  console.log(JSON.stringify({ slug, ...params, ...timing }));
  assert.equal(response.headers.get('access-control-allow-origin'), origin);
  assert.ok(response.ok || body.code === 'selection', `HTTP ${response.status} / ${body.code ?? 'unavailable'}`);
  return { body, timing };
}
function verify(slug, product) {
  assert.equal(product.url, `https://www.orzgk.com/product/${slug}/`);
  assert.ok(validate(product), JSON.stringify(validate.errors));
  assert.ok(product.figure.title && product.figure.studio && product.variants.length && product.images.length && product.offers.length);
  const ids = new Set(product.variants.map(variant => variant.id));
  assert.equal(ids.size, product.variants.length);
  assert.ok(product.offers.every(offer => ids.has(offer.variantId)));
  assert.ok(product.images.every(image => image.variantId === null || ids.has(image.variantId)));
  if (slug === 'last-sleep-studio-one-piece-thor-enel-pre-order') {
    assert.equal(product.variants.find(value => value.name === 'S').heightMm, 700);
    assert.equal(product.variants.find(value => value.name === 'S-').heightMm, 480);
  }
  if (slug === '27abyss-studio-pure-vessel-hollow-knight') {
    const [mini, full] = ['A Version', 'B Version'].map(name => product.variants.find(value => value.name === name));
    assert.equal(mini.heightMm, 328);
    assert.equal(full.heightMm, 400);
    assert.ok(product.offers.filter(offer => offer.variantId === full.id).length > 1);
  }
  if (['adc-studio-made-in-abyss-reg-pre-order', 'wu-shuang-studio-dragon-ball-yamcha'].includes(slug)) {
    assert.ok(product.offers.some(offer => offer.deposit && offer.balance && offer.fullPrice &&
      offer.fullPrice.currency === offer.deposit.currency && offer.deposit.currency === offer.balance.currency &&
      Math.abs(offer.fullPrice.amount - offer.deposit.amount - offer.balance.amount) < .01));
  }
}

for (const [i, slug] of slugs.entries()) {
  if (!captureDir && i) await wait(2000);
  const url = `https://www.orzgk.com/product/${slug}/`;
  const product = captureDir ? await parseOrzgkProduct(new Response(await readFile(`${captureDir}/${slug}.html`)), url)
    : (await request(slug)).body.data;
  verify(slug, product);
  console.log(JSON.stringify({ slug, variants: product.variants.length, offers: product.offers.length,
    prices: product.offers.filter(offer => offer.price).length, images: product.images.length,
    release: product.variants[0]?.release?.value ?? null, availability: [...new Set(product.offers.map(offer => offer.availability))] }));
}
if (!captureDir) {
  const slug = 'md-studio-ken-kaneki-tokyo-ghoul';
  const { body: selection, timing: cached } = await request(slug, { format: 'clipboard' });
  assert.equal(selection.code, 'selection');
  const selected = selection.choices.find(choice => choice.name === 'Version B');
  assert.ok(selected);
  assert.equal(cached.upstream, 0);
  const { body: imported, timing: second } = await request(slug, {
    format: 'clipboard', variant: selected.variantId, offer: selected.offerId
  });
  assert.match(imported.data.items[0].name, /Version B$/);
  assert.equal(imported.data.items[0].price, selected.price.amount);
  assert.equal(second.upstream, 0);
}
