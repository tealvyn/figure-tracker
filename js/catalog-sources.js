export const catalogStores = {
  goodsmile: { label: 'Good Smile Company', origin: 'https://www.goodsmile.com', live: true },
  'goodsmile-europe': { label: 'Good Smile Europe', origin: 'https://goodsmile-europe.com', live: true },
  figuya: { label: 'Figuya', origin: 'https://figuya.com', live: true },
  amiami: { label: 'AmiAmi', origin: 'https://www.amiami.com' },
  orzgk: { label: 'OrzGK', origin: 'https://www.orzgk.com', live: true },
  myfigurecollection: { label: 'MyFigureCollection', origin: 'https://myfigurecollection.net' }
};

const slug = '[a-z0-9][a-z0-9-]{0,179}';
const routes = {
  goodsmile: /^\/(en|ja)\/product\/(\d{1,12})(?:\/[^/%\\]*(?:%[\da-fA-F]{2}[^/%\\]*)*)?\/?$/,
  'goodsmile-europe': new RegExp(`^/products/(${slug})/?$`),
  figuya: new RegExp(`^/(en)/products/(${slug})/?$`),
  orzgk: new RegExp(`^/product/(${slug})/?$`),
  myfigurecollection: /^\/item\/(\d{1,12})\/?$/
};

export function catalogProductAddress(input) {
  if (typeof input !== 'string' || input.length > 700 || !/^https:\/\//i.test(input) ||
      /[\\\u0000-\u0020\u007f]/.test(input)) return null;
  let url;
  try { url = new URL(input); }
  catch { return null; }
  if (url.username || url.password || url.port ||
      /%(?:2f|5c|00|0d|0a|2e)|(?:^|\/)\.{1,2}(?:\/|$)/i.test(input.split(/[?#]/, 1)[0])) return null;
  const hostname = url.hostname.replace(/^www\./, '');
  const source = Object.keys(catalogStores).find(key =>
    new URL(catalogStores[key].origin).hostname.replace(/^www\./, '') === hostname);
  if (!source) return null;
  const origin = catalogStores[source].origin;
  if (source === 'amiami') {
    const gcode = url.searchParams.getAll('gcode');
    const scode = url.searchParams.getAll('scode');
    const [id] = gcode.length ? gcode : scode;
    if (!/^\/eng\/detail\/?$/.test(url.pathname) || gcode.length + scode.length !== 1 ||
        !/^[A-Z][A-Z0-9-]{1,49}$/.test(id ?? '')) return null;
    return { source, id, locale: 'en', url: `${origin}/eng/detail/?gcode=${id}` };
  }
  const match = routes[source].exec(url.pathname);
  if (!match) return null;
  const localized = source === 'goodsmile' || source === 'figuya';
  const locale = localized ? match[1] : 'en';
  const id = match[localized ? 2 : 1];
  const paths = {
    goodsmile: `/${locale}/product/${id}`,
    'goodsmile-europe': `/products/${id}`,
    figuya: `/en/products/${id}`,
    orzgk: `/product/${id}/`,
    myfigurecollection: `/item/${id}`
  };
  return { source, id, locale: source === 'figuya' ? 'en' : locale, url: origin + paths[source] };
}
