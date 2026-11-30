import { load } from 'cheerio/slim';
import { absoluteUrl, parseProductHtml, productAddress, productUrl, SourceError, sources } from './adapters.mjs';
import { availability, clean } from './model.mjs';
import { createTransport } from './transport.mjs';

export { parseAmiAmiCapture, parseProductHtml, SourceError, sources } from './adapters.mjs';
export { importMfcObservation, importOrzGkObservation } from './manual.mjs';

const common = ['getProductByUrl', 'getProductById', 'getProductImages', 'getProductPrice', 'getProductAvailability', 'getProductReleaseDate'];
export const capabilities = {
  amiami: [],
  goodsmile: [...common, 'getPreorders', 'getCategories'],
  'goodsmile-europe': [...common, 'searchProducts', 'getNewProducts', 'getPreorders', 'getCategories'],
  figuya: [...common, 'searchProducts', 'getNewProducts', 'getCategories'],
  orzgk: [],
  myfigurecollection: []
};

function supported(source, operation) {
  if (!Object.hasOwn(sources, source)) throw new SourceError('input', 'Unknown source');
  if (sources[source].access === 'blocked') throw new SourceError('blocked', `Direct access was denied for ${source}`);
  if (!capabilities[source].includes(operation)) throw new SourceError('unsupported', `${operation} is unavailable for ${source}`);
}

function pageNumber(value) {
  const page = Number(value);
  if (!Number.isSafeInteger(page) || page < 1 || page > 100) throw new SourceError('input', 'page must be between 1 and 100');
  return page;
}

function distinctLinks($, nodes, source, url, name) {
  const entries = new Map();
  nodes.each((_, element) => {
    const link = $(element);
    const href = absoluteUrl(link.attr('href'), url);
    let address;
    try { address = productAddress(href); } catch { return; }
    if (address.source !== source) return;
    const title = clean(name(link));
    if (title && !entries.has(address.id)) {
      entries.set(address.id, {
        id: address.id, url: address.url, title,
        availability: availability(link.find('.corner-ribbon-band, .badge').first().text())
      });
    }
  });
  return [...entries.values()];
}

function europeList(body, url) {
  const $ = load(body);
  if (!$('main .products-index-results').length) throw new SourceError('shape', 'Expected the Good Smile Europe product catalog');
  const items = distinctLinks($, $('main a.product-card-link'), 'goodsmile-europe', url, link => link.find('.product-card-title').text());
  if (!items.length && !clean($('main .products-index-results').text())?.includes('No items match your filters')) {
    throw new SourceError('shape', 'Expected product cards or an explicit empty result');
  }
  const next = $('main a[aria-label="Next page"]').attr('href');
  return {
    items, nextPage: next ? Number(new URL(next, url).searchParams.get('page')) || null : null
  };
}

function shopSection($, heading) {
  return $('main h2').filter((_, element) => clean($(element).text()) === heading)
    .first().closest('.c-section-headline').parent();
}

export function createFigureSources(options = {}) {
  const get = createTransport(options);

  function getProductByUrl(input) {
    const address = productAddress(input);
    supported(address.source, 'getProductByUrl');
    return get(address.url, 'product', (body, _, observedAt) => parseProductHtml(address.url, body, observedAt), destination => {
      if (destination.search) return false;
      try {
        const target = productAddress(destination.href);
        return target.source === address.source && target.locale === address.locale &&
          (target.id === address.id || (address.source === 'figuya' && /^\d+$/.test(address.id)));
      } catch { return false; }
    });
  }

  function getProductById(source, id) {
    supported(source, 'getProductById');
    return getProductByUrl(productUrl(source, id));
  }

  function searchProducts(source, query = '', filters = {}, page = 1) {
    supported(source, 'searchProducts');
    if (typeof query !== 'string' || query.length > 150 || filters === null || Array.isArray(filters) || typeof filters !== 'object') {
      throw new SourceError('input', 'Invalid query or filters');
    }
    const currentPage = pageNumber(page);
    if (source === 'figuya') {
      if (!query.trim()) throw new SourceError('input', 'Figuya search requires a query');
      if (currentPage !== 1 || Object.keys(filters).length) {
        throw new SourceError('unsupported', 'Figuya search supports only an unfiltered first page');
      }
      const url = new URL('/en/search', sources[source].origin);
      url.searchParams.set('q', query.trim());
      return get(url.href, 'search', (body, final) => {
        const $ = load(body);
        if (clean($('main h1').text()) !== 'Search') throw new SourceError('shape', 'Expected Figuya search results');
        const items = distinctLinks($, $('#search_results a.title[href]'), source, final, link => link.text());
        if (!$('#search_results').length && !clean($('main .page-header .tagline').text())?.startsWith('Nothing found')) {
          throw new SourceError('shape', 'Expected product results, other result groups, or an explicit empty search');
        }
        return { items, page: 1, nextPage: null, scope: 'first-page' };
      });
    }
    const url = new URL('/products', sources[source].origin);
    if (query.trim()) url.searchParams.set('q', query.trim());
    const allowed = {
      stock_state: /^(stocked|preorder)$/,
      sort: /^(newest|price_asc|price_desc|name_asc)$/,
      brand: /^[a-z0-9][a-z0-9-]{0,100}$/,
      manufacturer: /^[a-z0-9][a-z0-9-]{0,100}$/
    };
    for (const [key, value] of Object.entries(filters)) {
      if (!Object.hasOwn(allowed, key) || typeof value !== 'string' || !allowed[key].test(value)) {
        throw new SourceError('input', `Unsupported filter or value: ${key}`);
      }
      url.searchParams.set(key, value);
    }
    if (currentPage > 1) url.searchParams.set('page', currentPage);
    return get(url.href, 'catalog', (body, final) => ({ ...europeList(body, final), page: currentPage }));
  }

  function getPreorders(source, page = 1) {
    supported(source, 'getPreorders');
    if (source === 'goodsmile-europe') return searchProducts(source, '', { stock_state: 'preorder' }, page);
    if (pageNumber(page) !== 1) throw new SourceError('unsupported', 'The home page shows a single selection of open preorders');
    return get(sources[source].origin + '/en', 'preorders', (body, url) => {
      const $ = load(body);
      const section = shopSection($, 'Preorders Open Now');
      const items = distinctLinks($, section.find('a[href]'), source, url,
        link => link.find('[class*="__name"], [class*="__title"]').first().text() || link.text());
      if (!items.length) throw new SourceError('shape', 'Expected the homepage preorder selection');
      return { items: items.map(item => ({ ...item, availability: 'preorder' })), page: 1, nextPage: null, scope: 'homepage' };
    });
  }

  function getNewProducts(source, page = 1) {
    supported(source, 'getNewProducts');
    if (source === 'goodsmile-europe') return searchProducts(source, '', { sort: 'newest' }, page);
    if (pageNumber(page) !== 1) throw new SourceError('unsupported', 'Figuya publishes one new-products sitemap');
    const url = sources[source].origin + '/sitemaps/new-products.xml';
    return get(url, 'new-products', (body, final) => {
      const $ = load(body, { xml: true });
      if (!$('urlset').length) throw new SourceError('shape', 'Expected a new-products sitemap');
      const items = [];
      $('urlset > url').each((_, element) => {
        const href = absoluteUrl($(element).find('loc').text(), final);
        try {
          const address = productAddress(href);
          if (address.source === source) {
            items.push({ id: address.id, url: address.url, title: null, sourceUpdatedAt: clean($(element).find('lastmod').text()) });
          }
        } catch { /* Other languages and non-product pages are outside this adapter. */ }
      });
      return { items, page: 1, nextPage: null, scope: 'new-products-sitemap' };
    });
  }

  function getCategories(source) {
    supported(source, 'getCategories');
    const path = { goodsmile: '/en', 'goodsmile-europe': '/brands', figuya: '/en/figures' }[source];
    return get(sources[source].origin + path, 'categories', (body, url) => {
      const $ = load(body);
      if (source === 'figuya') {
        const title = clean($('main h1').text());
        if (title !== 'Figures') throw new SourceError('shape', 'Expected the Figuya figure directory');
        const tiles = $('main a.explore-tile[href^="/en/"]').toArray().flatMap(element => {
          const link = $(element);
          const href = new URL(link.attr('href'), url);
          const title = clean(link.find('h3').first().text());
          return title && /^\/en\/[a-z0-9-]+$/.test(href.pathname) && !href.search
            ? [{ id: href.pathname.split('/').at(-1), title, url: href.href }]
            : [];
        });
        return [...new Map([{ id: 'figures', url, title }, ...tiles].map(item => [item.id, item])).values()];
      }
      const nodes = source === 'goodsmile'
        ? shopSection($, 'Search by Brand').find('a[href*="search_category="]')
        : $('main a.directory-row[href^="/brands/"]');
      const items = nodes.toArray().map(element => {
        const link = $(element);
        const href = new URL(link.attr('href'), url);
        const id = source === 'goodsmile' ? href.searchParams.get('search_category') : href.pathname.split('/').at(-1);
        return { id, url: href.href, title: clean(source === 'goodsmile' ? link.text() : link.find('.directory-row-name').text()) };
      }).filter(item => item.id && item.title);
      if (!items.length) throw new SourceError('shape', 'Expected a category or brand directory');
      return items;
    });
  }

  return {
    getProductByUrl, getProductById, searchProducts, getNewProducts, getPreorders, getCategories,
    getProductByJan(source) { supported(source, 'getProductByJan'); },
    async getProductImages(source, id) { return (await getProductById(source, id)).images; },
    async getProductPrice(source, id) {
      return (await getProductById(source, id)).offers.map(
        ({ id, price, originalPrice, msrp, discount, deposit, fullPrice, balance, market, vatIncluded }) =>
          ({ id, price, originalPrice, msrp, discount, deposit, fullPrice, balance, market, vatIncluded }));
    },
    async getProductAvailability(source, id) {
      return (await getProductById(source, id)).offers.map(
        ({ id, availability, availabilityRaw, preorderPossible, condition }) =>
          ({ id, availability, availabilityRaw, preorderPossible, condition }));
    },
    async getProductReleaseDate(source, id) {
      const { variants, offers } = await getProductById(source, id);
      return {
        variants: variants.map(({ id, release, originalRelease, rereleaseOn, releaseStatus }) =>
          ({ id, release, originalRelease, rereleaseOn, releaseStatus })),
        offers: offers.map(({ id, preorderStart, preorderEnd, expectedArrival }) =>
          ({ id, preorderStart, preorderEnd, expectedArrival }))
      };
    },
    getRecentlyUpdatedProducts(source) { supported(source, 'getRecentlyUpdatedProducts'); }
  };
}
