import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCatalogWorker } from '../cloud/worker.mjs';
import { CatalogBudget } from '../cloud/budget.mjs';
import { catalogProductAddress } from '../../../js/catalog-sources.js';
import { publicRoute, verifiedRedirect } from '../cloud/routes.mjs';

const base = 'https://api.example';
const origin = 'https://tealvyn.github.io';
const routeFor = (path, enable = false) => publicRoute(new URL(path, base), enable);
const request = (path, options) => new Request(new URL(path, base), options);

function setup({ status = 204, allowClient = true, allowEdge = true, cacheHit, outbound } = {}) {
  const sources = [], budgets = [], clients = [], edges = [], writes = [];
  const cache = {
    async match(key) { return cacheHit && Response.json({ ok: true, data: { shop: 'test' } }, { headers: { 'X-Private': 'never' } }); },
    async put(key, response) { writes.push([key, response]); }
  };
  const worker = createCatalogWorker({
    cache,
    fetchImpl: async (url, options) => {
      sources.push([url, options]);
      return outbound?.(url, options) ?? new Response('<html>blocked</html>', { status: 403, headers: { 'CF-Mitigated': 'challenge', 'Content-Type': 'text/html', 'Set-Cookie': 'upstream=private' } });
    }
  });
  const env = {
    FIGURE_RESEARCH_ORIGIN: `${origin},http://localhost:4173`, CATALOG_PROBES: 'enabled',
    CLIENT_RATE: { async limit({ key }) { clients.push(key); return { success: allowClient }; } },
    EDGE_RATE: { async limit({ key }) { edges.push(key); return { success: allowEdge }; } },
    CATALOG_BUDGET: {
      idFromName: () => 'budget',
      get: () => ({ fetch: async url => {
        budgets.push(url);
        return new Response(null, { status, headers: { 'Retry-After': '3' } });
      } })
    }
  };
  return { send: req => worker.fetch(req, env, { waitUntil: promise => promise }), env, sources, budgets, clients, edges, writes };
}

test('URLs are resolved to fixed stores and canonical product paths, with no tracking query or fragments', () => {
  assert.deepEqual(catalogProductAddress('https://goodsmile.com/en/product/1144443/miku?email=private#note'), {
    source: 'goodsmile', id: '1144443', locale: 'en', url: 'https://www.goodsmile.com/en/product/1144443'
  });
  for (const value of [
    'http://www.goodsmile.com/en/product/1144443',
    'https://www.goodsmile.com.evil.example/en/product/1144443',
    'https://localhost/en/product/1',
    'https://169.254.169.254/en/product/1',
    'https://admin:secret@www.goodsmile.com/en/product/1',
    'https://www.goodsmile.com:444/en/product/1',
    'https://www.goodsmile.com/ja/product/1/%2e%2e',
    'https://www.goodsmile.com/en/product/1/%2Fcheckout',
    'https://www.goodsmile.com/en/checkout',
    'https://www.orzgk.com/wp-admin/',
    'https://figuya.com/en/products/a.pdf',
    'https://www.amiami.com/eng/detail/?gcode=FIGURE-100&gcode=FIGURE-101'
  ]) assert.equal(catalogProductAddress(value), null, value);
});

test('upstream redirects must stay on the expected public product route', () => {
  const route = routeFor('/v1/product?source=goodsmile&id=1144443');
  assert.equal(verifiedRedirect(route, route.url, '/en/product/1144443/Miku'), 'https://www.goodsmile.com/en/product/1144443/Miku');
  for (const value of [
    'https://127.0.0.1/internal', '//figuya.com/en/products/107080', '/en/product/144444/Miku',
    '/ja/product/1144443', '/en/product/1144443/Miku?private=true', '/en/account', route.url
  ]) assert.equal(verifiedRedirect(route, route.url, value), null, value);
  const figuya = routeFor('/v1/product?source=figuya&id=107080');
  assert.ok(verifiedRedirect(figuya, figuya.url, '/en/products/a-figure'));
  assert.equal(verifiedRedirect(figuya, figuya.url, '/en/cart'), null);
});

test('duplicate, secret-like, ambiguous and unsupported arguments fail before external traffic', async () => {
  const { send, sources, budgets } = setup();
  for (const url of [
    '/v1/product?source=figuya&id=107080&id=107081',
    '/v1/product?source=figuya&id=107080&token=private',
    '/v1/product?url=https%3A%2F%2Ffiguya.com%2Fen%2Fproducts%2F107080&source=figuya&id=107080',
    '/v1/product?source=__proto__&id=107080',
    '/v1/search?source=figuya&q=Miku&page=2',
    '/v1/search?source=figuya&q=Miku&brand=test'
  ]) assert.equal((await send(request(url))).status, 400, url);
  assert.equal((await send(request('/v1/product?source=orzgk&id=cell'))).status, 422);
  assert.equal(sources.length, 0);
  assert.equal(budgets.length, 0);
});

test('CORS is exact, credentials are omitted, and clients without Origin are rate limited', async () => {
  const { send, clients, edges, sources } = setup();
  assert.equal((await send(request('/v1/health', { headers: { Origin: origin + '.evil.example' } }))).status, 403);
  const allowed = await send(request('/v1/health', { headers: { Origin: origin } }));
  assert.equal(allowed.headers.get('access-control-allow-origin'), origin);
  assert.equal(allowed.headers.get('access-control-allow-credentials'), null);
  const preflight = await send(request('/v1/health', { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } }));
  assert.equal(preflight.status, 204);
  assert.equal((await send(request('/v1/health', { method: 'POST' }))).status, 405);
  await send(request('/v1/health', { headers: { 'X-Forwarded-For': '1.2.3.4', 'CF-Connecting-IP': '203.0.113.1' } }));
  assert.equal(clients.at(-1), '203.0.113.1');
  assert.equal(edges.length, 5);
  assert.equal(sources.length, 0);
});

test('worker rate rules and global reservation fail closed, even if Origin is accepted', async () => {
  const path = '/v1/product?source=figuya&id=107080';
  for (const variant of [{ allowClient: false }, { allowEdge: false }, { status: 429 }]) {
    const { send, sources } = setup(variant);
    const result = await send(request(path, { headers: { Origin: origin } }));
    assert.equal(result.status, 429);
    assert.equal(result.headers.get('retry-after'), variant.status === 429 ? '3' : '60');
    assert.equal(sources.length, 0);
  }
  const missing = setup();
  delete missing.env.CATALOG_BUDGET;
  assert.equal((await missing.send(request(path))).status, 503);
  assert.equal(missing.sources.length, 0);
});

test('canonical cache hits bypass the egress budget and cannot return stored headers', async () => {
  const { send, sources, budgets } = setup({ cacheHit: true });
  const response = await send(request('/v1/product?source=figuya&id=107080', { headers: { Origin: origin } }));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-catalog-cache'), 'HIT');
  assert.equal(response.headers.get('x-catalog-upstream-requests'), '0');
  assert.equal(response.headers.get('x-private'), null);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { ok: true, data: { shop: 'test' } });
  assert.equal(sources.length, 0);
  assert.equal(budgets.length, 0);
});

test('the production path delegates only canonical source arguments and strips internal response headers', async () => {
  const { env } = setup();
  let forwarded, stored;
  env.CATALOG_ORZGK = 'enabled';
  env.CATALOG_SOURCE = {
    idFromName(name) { assert.equal(name, 'orzgk:default'); return 'catalog-source'; },
    get() {
      return { fetch: async (url, options) => {
        forwarded = { url, options };
        return Response.json({ ok: true, data: { source: 'orzgk' } }, {
          headers: { 'Set-Cookie': 'internal=private', 'X-Catalog-Upstream-Requests': '1' }
        });
      } };
    }
  };
  const worker = createCatalogWorker({ cache: {
    match: async () => undefined, put: async (_key, payload) => { stored = payload; }
  } });
  const response = await worker.fetch(request(
    '/v1/product?url=' + encodeURIComponent('https://www.orzgk.com/product/cell/?utm_source=private'),
    { headers: { Cookie: 'user=private' } }
  ), env, { waitUntil: () => {} });
  assert.equal(forwarded.url.hostname, 'catalog-source.internal');
  assert.equal(forwarded.url.searchParams.get('url'), 'https://www.orzgk.com/product/cell/');
  assert.equal(forwarded.options, undefined);
  assert.equal(response.headers.get('Set-Cookie'), null);
  assert.equal(stored.headers.get('Set-Cookie'), null);
  assert.equal(response.headers.get('X-Catalog-Upstream-Requests'), '1');
  assert.deepEqual(await response.json(), { ok: true, data: { source: 'orzgk' } });
});

test('search query data and upstream errors are never persisted in shared cache', async () => {
  const { send, sources, writes } = setup();
  await send(request('/v1/search?source=figuya&q=user%40example.org', {
    headers: { Cookie: 'personal=1', Authorization: 'Bearer private' }
  }));
  await send(request('/v1/product?source=figuya&id=107080'));
  assert.equal(writes.length, 0);
  assert.equal(sources[0][1].headers.Cookie, undefined);
  assert.equal(sources[0][1].headers.Authorization, undefined);
  assert.equal(sources[0][1].credentials, 'omit');
  assert.equal(sources[0][1].redirect, 'manual');
});

test('fixed probes report a challenge without following redirects and are disabled by default', async () => {
  const { send, env, writes, sources } = setup();
  const result = await send(request('/v1/probe?source=amiami'));
  assert.equal(sources[0][0], 'https://api.amiami.com/api/v1.0/item?gcode=FIGURE-046295&lang=eng');
  assert.deepEqual((await result.json()).data, { status: 403, contentType: 'text/html', challenged: true, verified: false });
  assert.equal(writes[0][1].headers.get('set-cookie'), null);
  env.CATALOG_PROBES = 'disabled';
  assert.equal((await send(request('/v1/probe?source=amiami'))).status, 404);
});

test('durable budget enforces a shared UTC daily cap and spacing per store', t => {
  const rows = new Map();
  let now = Date.parse('2026-11-30T00:00:01Z');
  t.mock.method(Date, 'now', () => now);
  const instance = new CatalogBudget({ storage: {
    transactionSync: handler => handler(),
    sql: { exec(query, key, value) {
      if (query.startsWith('SELECT')) return { toArray: () => rows.has(key) ? [{ value: rows.get(key) }] : [] };
      if (query.startsWith('INSERT')) rows.set(key, value);
    } }
  } });
  const reserve = source => instance.fetch(new Request(`https://budget.internal/reserve?store=${source}`, { method: 'POST' })).status;
  assert.equal(reserve('figuya'), 204);
  assert.equal(reserve('figuya'), 429);
  assert.equal(reserve('goodsmile'), 204);
  for (let index = 0; index < 598; index++) {
    now += 2000;
    assert.equal(reserve('figuya'), 204);
  }
  assert.equal(reserve('goodsmile-europe'), 429);
  now += 86_400_000;
  assert.equal(reserve('goodsmile-europe'), 204);
  assert.equal(rows.size, 5);
});
