import { readFile } from 'node:fs/promises';
import { productAddress } from './adapters.mjs';
import { createFigureSources } from './index.mjs';
import { recordObservation } from './catalog.mjs';

async function readJson(path) {
  return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
}

async function run() {
  const [watchFile, previousFile, ...extra] = process.argv.slice(2);
  if (!watchFile || extra.length) throw new Error('Usage: node refresh.mjs watch.json [previous.json]');
  const watch = await readJson(watchFile);
  if (!Array.isArray(watch) || watch.length === 0 || watch.length > 20) throw new Error('Expected between 1 and 20 product URLs');
  const addresses = [...new Map(watch.map(url => {
    const address = productAddress(url);
    return [address.url, address];
  })).values()];
  const previous = previousFile ? await readJson(previousFile) : { products: {} };
  if (!previous.products || typeof previous.products !== 'object' || Array.isArray(previous.products)) throw new Error('Invalid previous refresh output');
  const api = createFigureSources();
  const errors = [];
  const products = {};
  const deniedSources = new Map();
  for (const { url, source } of addresses) {
    const old = Object.hasOwn(previous.products, url) ? previous.products[url] : null;
    try {
      if (deniedSources.has(source)) throw deniedSources.get(source);
      products[url] = recordObservation(old, await api.getProductByUrl(url));
    } catch (error) {
      if (error.code === 'blocked' || error.code === 'auth') deniedSources.set(source, error);
      if (old) products[url] = old;
      errors.push({ url, code: error.code ?? 'internal', retryAfterMs: error.retryAfterMs ?? null });
    }
  }
  console.log(JSON.stringify({ refreshedAt: new Date().toISOString(), products, errors }, null, 2));
  if (errors.length === addresses.length) process.exitCode = 1;
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 2;
});
