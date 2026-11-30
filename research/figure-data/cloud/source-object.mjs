import { SourceError } from '../addresses.mjs';
import { publicRoute } from './routes.mjs';
import { upstream } from './upstream.mjs';

export async function forwardSource(env, request, route, stats) {
  if (!env.CATALOG_SOURCE) throw new SourceError('misconfigured', 'Source parser is unavailable');
  const colo = /^[A-Z]{3}$/.test(request.cf?.colo ?? '') ? request.cf.colo : 'default';
  const namespace = env.CATALOG_SOURCE;
  const target = namespace.get(namespace.idFromName(`${route.source}:${colo}`));
  const endpoint = new URL(`https://catalog-source.internal/v1/${route.kind}`);
  if (route.kind === 'product') endpoint.searchParams.set('url', route.url);
  else {
    if (route.kind === 'search') endpoint.search = new URL(route.url).search;
    endpoint.searchParams.set('source', route.source);
  }
  stats.sourceObject++;
  const result = await target.fetch(endpoint);
  stats.upstream += Number(result.headers.get('X-Catalog-Upstream-Requests')) || 0;
  if (!result.ok) {
    const payload = await result.json();
    throw new SourceError(payload.code, 'Store request failed', {
      status: payload.upstreamStatus ?? undefined, retryAfterMs: payload.retryAfterMs ?? undefined
    });
  }
  return result;
}

export class CatalogSource {
  constructor(_state, env) {
    this.env = env;
  }

  async fetch(request) {
    const stats = { upstream: 0 };
    const started = Date.now();
    let route;
    try {
      if (request.method !== 'GET' || request.url.length > 1600) throw new SourceError('input', 'Invalid source request');
      route = publicRoute(new URL(request.url), this.env.CATALOG_PROBES === 'enabled', this.env.CATALOG_ORZGK === 'enabled');
      const data = await upstream(route, stats, globalThis.fetch);
      return Response.json({ ok: true, data }, { headers: { 'X-Catalog-Upstream-Requests': String(stats.upstream) } });
    } catch (error) {
      return Response.json({
        ok: false, code: error instanceof SourceError ? error.code : 'temporary',
        upstreamStatus: error.status ?? null, retryAfterMs: error.retryAfterMs ?? null
      }, { status: 502, headers: { 'X-Catalog-Upstream-Requests': String(stats.upstream) } });
    } finally {
      if (route) console.log(JSON.stringify({ event: 'catalog-source', store: route.source, route: route.kind, ...stats, wallMs: Date.now() - started }));
    }
  }
}
