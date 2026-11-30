import { SourceError } from '../addresses.mjs';
import { toClipboard } from '../catalog.mjs';
import { catalogStores } from '../../../js/catalog-sources.js';
import { retryAfter, upstream } from './upstream.mjs';
import { forwardSource } from './source-object.mjs';
import { publicRoute } from './routes.mjs';
export { CatalogBudget } from './budget.mjs';

export { CatalogSource } from './source-object.mjs';
const statuses = { input: 400, not_found: 404, unsupported: 422, rate: 429, temporary: 503, misconfigured: 503 };
const liveSources = Object.keys(catalogStores).filter(store => store !== 'orzgk' && catalogStores[store].live);

async function reserveBudget(env, source, stats) {
  if (!env.CATALOG_BUDGET) throw new SourceError('misconfigured', 'Catalog budget is unavailable');
  stats.budget++;
  const budget = env.CATALOG_BUDGET.get(env.CATALOG_BUDGET.idFromName('catalog-egress-v1'));
  const result = await budget.fetch(`https://budget.internal/reserve?store=${source}`, { method: 'POST' });
  if (result.status === 429) throw new SourceError('rate', 'Catalog budget or store interval exceeded', { retryAfterMs: retryAfter(result, 2) * 1000 });
  if (result.status !== 204) throw new SourceError('temporary', 'Catalog budget check failed');
}

function cacheAddress(url, key) {
  // These keys contain enum values and canonical product IDs, never search text, origin or client headers.
  return new Request(new URL(`/__figure_catalog_cache/v4/${key}`, url.origin));
}

function clipboardChoices(product) {
  return product.variants.flatMap(variant => {
    const offers = product.offers.filter(offer => offer.variantId === variant.id);
    return (offers.length ? offers : [null]).map(offer => ({
      variantId: variant.id, name: variant.name, offerId: offer?.id ?? null, sku: offer?.sku ?? null,
      paymentLabel: offer?.paymentLabel ?? null, price: offer?.fullPrice ?? offer?.price ?? offer?.deposit ?? offer?.balance ?? null,
      availability: offer?.availability ?? 'unknown'
    }));
  });
}

export function createCatalogWorker({ fetchImpl, cache } = {}) {
  return {
    async fetch(request, env, ctx) {
      const now = Date.now();
      const stats = { upstream: 0, budget: 0, cacheRead: 0, cacheWrite: 0, sourceObject: 0 };
      const origin = request.headers.get('origin');
      const allowed = typeof env.FIGURE_RESEARCH_ORIGIN === 'string' && env.FIGURE_RESEARCH_ORIGIN.split(',').map(s => s.trim()).includes(origin);
      const headers = new Headers({
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Vary': 'Origin'
      });
      if (allowed) {
        headers.set('Access-Control-Allow-Origin', origin);
        headers.set('Access-Control-Expose-Headers', 'Retry-After, X-Catalog-Cache, X-Catalog-Upstream-Requests');
      }
      let route, code;
      const respond = (body, status = 200) => {
        headers.set('X-Catalog-Upstream-Requests', String(stats.upstream));
        headers.set('X-Catalog-Cache', stats.cacheRead ? (stats.budget ? 'MISS' : 'HIT') : 'BYPASS');
        headers.set('Server-Timing', `catalog;dur=${Date.now() - now}`);
        if (route) console.log(JSON.stringify({ event: 'catalog', route: route.kind, store: route.source, status, code, ...stats, wallMs: Date.now() - now }));
        if (body instanceof Response) {
          headers.set('Content-Type', 'application/json');
          return new Response(body.body, { status, headers });
        }
        return Response.json(body, { status, headers });
      };
      try {
        if (!env.CLIENT_RATE || !env.EDGE_RATE) throw new SourceError('misconfigured', 'Rate limit bindings are unavailable');
        const client = request.headers.get('CF-Connecting-IP') || 'unknown';
        const [clientLimit, edgeLimit] = await Promise.all([
          env.CLIENT_RATE.limit({ key: client }), env.EDGE_RATE.limit({ key: 'catalog' })
        ]);
        if (!clientLimit.success || !edgeLimit.success) throw new SourceError('rate', 'Too many requests', { retryAfterMs: 60_000 });
        if (origin !== null && !allowed) return respond({ ok: false, code: 'origin' }, 403);
        if (request.method === 'OPTIONS') {
          if (!allowed || request.headers.get('access-control-request-method') !== 'GET' ||
              request.headers.has('access-control-request-headers')) return respond({ ok: false, code: 'method' }, 405);
          headers.set('Access-Control-Allow-Methods', 'GET');
          return new Response(null, { status: 204, headers });
        }
        if (request.method !== 'GET') {
          headers.set('Allow', 'GET, OPTIONS');
          return respond({ ok: false, code: 'method' }, 405);
        }
        if (request.url.length > 1600) return respond({ ok: false, code: 'input' }, 414);
        const url = new URL(request.url);
        if (url.pathname === '/v1/health' && !url.search) return respond({ ok: true });
        const orzgkEnabled = env.CATALOG_ORZGK === 'enabled';
        if (url.pathname === '/v1/sources' && !url.search) {
          return respond({ ok: true, data: { product: orzgkEnabled ? [...liveSources, 'orzgk'] : liveSources,
            search: ['goodsmile-europe', 'figuya'] } });
        }
        route = publicRoute(url, env.CATALOG_PROBES === 'enabled', orzgkEnabled);
        const store = cache ?? globalThis.caches?.default;
        const key = route.cacheKey && store ? cacheAddress(url, route.cacheKey) : null;
        let payload;
        if (key) {
          stats.cacheRead++;
          const cached = await store.match(key);
          if (cached?.ok) payload = cached;
        }
        if (!payload) {
          await reserveBudget(env, route.source, stats);
          payload = fetchImpl ? Response.json({ ok: true, data: await upstream(route, stats, fetchImpl) })
            : await forwardSource(env, request, route, stats);
          if (key) {
            stats.cacheWrite++;
            const ttl = route.kind === 'probe' ? 1800 : 900;
            ctx.waitUntil(store.put(key, new Response(payload.clone().body, {
              headers: { 'Cache-Control': `public, max-age=${ttl}`, 'Content-Type': 'application/json' }
            }))
              .catch(() => console.warn('catalog cache write failed')));
          }
        }
        if (route.format !== 'clipboard') return respond(payload);
        const { data } = await payload.json();
        if (route.source === 'orzgk' && !route.variant && (data.variants.length > 1 || data.offers.length > 1)) {
          return respond({ ok: false, code: 'selection', choices: clipboardChoices(data) }, 409);
        }
        return respond({ ok: true, data: toClipboard(data, { variantId: route.variant, offerId: route.offer }) });
      } catch (error) {
        code = error instanceof SourceError ? error.code : 'temporary';
        if (error.retryAfterMs) headers.set('Retry-After', String(Math.ceil(error.retryAfterMs / 1000)));
        return respond({ ok: false, code, upstreamStatus: error.status ?? null }, statuses[code] ?? 502);
      }
    }
  };
}

export default createCatalogWorker();
