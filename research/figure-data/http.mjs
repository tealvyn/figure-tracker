import { capabilities, createFigureSources, SourceError } from './index.mjs';
import { toClipboard } from './catalog.mjs';

export function createHandler({ api = createFigureSources(), allowedOrigin } = {}) {
  return async request => {
    const origin = request.headers.get('origin');
    if (origin && origin !== allowedOrigin) return Response.json({ ok: false, code: 'origin' }, { status: 403 });
    const headers = origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    const answer = (body, status = 200, extra = {}) => Response.json(body, { status, headers: { ...headers, ...extra } });
    if (request.method !== 'GET') return answer({ ok: false, code: 'method' }, 405, { Allow: 'GET' });
    if (request.url.length > 1600) return answer({ ok: false, code: 'input' }, 414);
    const { pathname, searchParams: args } = new URL(request.url);
    const source = args.get('source');
    const page = args.get('page') ?? 1;
    try {
      let data;
      switch (pathname) {
        case '/v1/sources': data = capabilities; break;
        case '/v1/product': {
          data = args.has('url') ? await api.getProductByUrl(args.get('url')) : await api.getProductById(source, args.get('id'));
          if (args.get('format') === 'clipboard') data = toClipboard(data, { offerId: args.get('offer') ?? undefined });
          break;
        }
        case '/v1/search': {
          const filters = Object.fromEntries(['stock_state', 'sort', 'brand', 'manufacturer']
            .filter(key => args.has(key)).map(key => [key, args.get(key)]));
          data = await api.searchProducts(source, args.get('q') ?? '', filters, page);
          break;
        }
        case '/v1/preorders': data = await api.getPreorders(source, page); break;
        case '/v1/new': data = await api.getNewProducts(source, page); break;
        case '/v1/categories': data = await api.getCategories(source); break;
        default: return answer({ ok: false, code: 'not_found' }, 404);
      }
      return answer({ ok: true, data });
    } catch (error) {
      if (!(error instanceof SourceError)) return answer({ ok: false, code: 'internal' }, 500);
      const status = ({ input: 400, not_found: 404, unsupported: 422, rate: 429, busy: 503, temporary: 503 })[error.code] ?? 502;
      const extra = error.retryAfterMs == null ? {} : { 'Retry-After': String(Math.ceil(error.retryAfterMs / 1000)) };
      return answer({ ok: false, code: error.code, message: error.message, upstreamStatus: error.status ?? null }, status, extra);
    }
  };
}
