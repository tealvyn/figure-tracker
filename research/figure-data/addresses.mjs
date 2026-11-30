export const sources = {
  amiami: { origin: 'https://www.amiami.com', label: 'AmiAmi', detail: /^\/eng\/detail\/$/, access: 'blocked' },
  goodsmile: { origin: 'https://www.goodsmile.com', label: 'Good Smile Company', detail: /^\/(?:en|ja)\/product\/(\d{1,12})(?:\/[^/]{1,300})?\/?$/ },
  'goodsmile-europe': { origin: 'https://goodsmile-europe.com', label: 'Good Smile Europe', detail: /^\/products\/([a-z0-9][a-z0-9-]{0,180})\/?$/ },
  figuya: { origin: 'https://figuya.com', label: 'Figuya', detail: /^\/en\/products\/([a-z0-9][a-z0-9-]{0,180})\/?$/ },
  orzgk: { origin: 'https://www.orzgk.com', label: 'OrzGK', detail: /^\/product\/([a-z0-9][a-z0-9-]{0,180})\/?$/i, access: 'blocked' },
  myfigurecollection: { origin: 'https://myfigurecollection.net', label: 'MyFigureCollection', detail: /^\/item\/(\d{1,12})\/?$/, access: 'blocked' }
};

export class SourceError extends Error {
  constructor(code, message, { status, retryAfterMs } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function productAddress(input) {
  let url;
  try { url = new URL(input); } catch { throw new SourceError('input', 'Expected an absolute product URL'); }
  const source = Object.keys(sources).find(key => sources[key].origin === url.origin);
  const match = sources[source]?.detail.exec(url.pathname);
  const id = source === 'amiami' ? url.searchParams.get('gcode') ?? url.searchParams.get('scode') : match?.[1];
  if (url.username || url.password || !match || !id || (source === 'amiami' && !/^[A-Z][A-Z0-9-]{1,50}$/.test(id))) {
    throw new SourceError('input', 'URL is outside the supported product paths');
  }
  url.hash = '';
  url.search = '';
  if (source === 'amiami') url.searchParams.set('gcode', id);
  return { source, id, url: url.href, locale: url.pathname.startsWith('/ja/') ? 'ja' : 'en' };
}

export function productUrl(source, id) {
  const base = sources[source]?.origin;
  if (!base || (typeof id !== 'string' && !Number.isSafeInteger(id)) || !/^[A-Za-z0-9-]{1,181}$/.test(String(id))) {
    throw new SourceError('input', 'Invalid source or product ID');
  }
  const paths = {
    amiami: '/eng/detail/?gcode=', goodsmile: '/en/product/', 'goodsmile-europe': '/products/',
    figuya: '/en/products/', orzgk: '/product/', myfigurecollection: '/item/'
  };
  const address = productAddress(base + paths[source] + id);
  return address.url;
}

export function absoluteUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, base);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

