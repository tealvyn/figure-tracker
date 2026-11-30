import { catalogProductAddress, catalogStores } from '../../../js/catalog-sources.js';
import { SourceError } from '../addresses.mjs';

const probes = {
  amiami: 'https://api.amiami.com/api/v1.0/item?gcode=FIGURE-046295&lang=eng',
  orzgk: 'https://www.orzgk.com/product/cell/',
  myfigurecollection: 'https://myfigurecollection.net/item/740152'
};

function argsOf(url, allowed) {
  const args = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (!allowed.includes(key) || Object.hasOwn(args, key)) throw new SourceError('input', 'Unexpected or repeated parameter');
    args[key] = value;
  }
  return args;
}

export function publicRoute(url, probesEnabled, orzgkEnabled) {
  if (url.pathname === '/v1/product') {
    const args = argsOf(url, ['url', 'source', 'id', 'format', 'variant', 'offer']);
    if ((args.url && (args.source !== undefined || args.id !== undefined)) ||
        (args.format !== undefined && args.format !== 'clipboard')) throw new SourceError('input', 'Invalid product arguments');
    let product = catalogProductAddress(args.url);
    if (!args.url && Object.hasOwn(catalogStores, args.source) && /^[a-zA-Z0-9-]{1,180}$/.test(args.id ?? '')) {
      const prefix = { goodsmile: '/en/product/', 'goodsmile-europe': '/products/', figuya: '/en/products/',
        amiami: '/eng/detail/?gcode=', orzgk: '/product/', myfigurecollection: '/item/' }[args.source];
      product = catalogProductAddress(catalogStores[args.source].origin + prefix + args.id);
    }
    if (!product) throw new SourceError('input', 'Expected a supported HTTPS product URL or source and ID');
    if (product.source === 'orzgk' ? !orzgkEnabled : !catalogStores[product.source].live) {
      throw new SourceError('unsupported', 'Automatic import is unavailable for this store');
    }
    if ((args.variant !== undefined || args.offer !== undefined) &&
        (args.format !== 'clipboard' || product.source !== 'orzgk' || !/^[\w:-]{1,200}$/.test(args.variant ?? '') ||
         (args.offer !== undefined && !/^[\w:-]{1,200}$/.test(args.offer)))) throw new SourceError('input', 'Invalid variant selection');
    return { ...product, kind: 'product', format: args.format, variant: args.variant, offer: args.offer,
      cacheKey: `product/${product.source}/${product.locale}/${product.id}` };
  }
  if (url.pathname === '/v1/search') {
    const args = argsOf(url, ['source', 'q', 'page', 'stock_state', 'sort', 'brand', 'manufacturer']);
    const { source, page: rawPage = '1' } = args;
    if (!['figuya', 'goodsmile-europe'].includes(source)) throw new SourceError('unsupported', 'This store has no public search adapter');
    const q = args.q?.trim() ?? '';
    const page = Number(rawPage);
    if (!/^(?:[1-9]|1\d|20)$/.test(rawPage) || q.length > 100 || /[\u0000-\u001f\u007f]/.test(q)) {
      throw new SourceError('input', 'Invalid search query or page number');
    }
    const european = source === 'goodsmile-europe';
    const upstream = new URL(european ? '/products' : '/en/search', catalogStores[source].origin);
    if (q) upstream.searchParams.set('q', q);
    if (page > 1) upstream.searchParams.set('page', rawPage);
    const filters = {
      stock_state: /^(preorder|stocked)$/, sort: /^(newest|price_asc|price_desc|name_asc)$/,
      brand: /^[a-z0-9][a-z0-9-]{0,80}$/, manufacturer: /^[a-z0-9][a-z0-9-]{0,80}$/
    };
    for (const [name, regex] of Object.entries(filters)) {
      if (args[name] === undefined) continue;
      if (!european || !regex.test(args[name])) throw new SourceError('input', 'Unsupported search filter');
      upstream.searchParams.set(name, args[name]);
    }
    if (!european && (!q || page !== 1)) throw new SourceError('input', 'Figuya requires a query and supports page 1');
    return { source, kind: 'search', url: upstream.href, page };
  }
  if (url.pathname === '/v1/probe' && probesEnabled) {
    const { source } = argsOf(url, ['source']);
    if (!Object.hasOwn(probes, source)) throw new SourceError('input', 'Unknown probe');
    return { source, kind: 'probe', url: probes[source], cacheKey: `probe/${source}` };
  }
  throw new SourceError('not_found', 'Unknown API route');
}

export function verifiedRedirect(route, current, location) {
  if (!location || route.kind !== 'product') return null;
  try {
    const url = new URL(location, current);
    if (url.origin !== new URL(route.url).origin || url.search || url.hash) return null;
    const next = catalogProductAddress(url.href);
    if (next?.source !== route.source || next.locale !== route.locale || url.href === current) return null;
    if (route.source === 'figuya' && /^\d+$/.test(route.id)) {
      if (!/^\/en\/products\/[a-z0-9-]+\/?$/.test(url.pathname)) return null;
      return url.href;
    }
    return next.id === route.id ? url.href : null;
  } catch { return null; }
}
