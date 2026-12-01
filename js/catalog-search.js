import { configuredCatalogApi, requestCatalog } from './catalog-import.js';
import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { getLang, t } from './i18n.js';
import { H } from './utils.js';

const stockBucket = value => ['preorder', 'in_stock'].includes(value) ? value
  : ['out_of_stock', 'sold_out', 'preorder_closed', 'discontinued', 'backorder'].includes(value) ? 'out_of_stock' : 'unknown';
const invalidResponse = () => Object.assign(new Error('Invalid catalog search response'), { code: 'shape' });
let prepareSearchSources;

export function prepareCatalogSearch() {
  prepareSearchSources?.();
}

export function catalogSearchSources(data) {
  if (!Array.isArray(data?.search) || data.search.some(source => typeof source !== 'string')) throw invalidResponse();
  return [...new Set(data.search.filter(source => Object.hasOwn(catalogStores, source)))];
}

function httpsImage(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function confirmedGtin(value) {
  if (typeof value !== 'string' || !/^(?:\d{8}|\d{12,14})$/.test(value) || /^0+$/.test(value)) return null;
  const sum = [...value].reverse().reduce((total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1), 0);
  return sum % 10 === 0 ? value.padStart(14, '0') : null;
}

function readyDate(variant) {
  const release = variant?.release;
  return ['month', 'day'].includes(release?.precision) && typeof release.value === 'string' ? release.value.slice(0, 7) : null;
}

export function compatibleCatalogVariants(a, b, { refresh = false } = {}) {
  if (a?.gtin && b?.gtin && a.gtin !== b.gtin) return false;
  for (const field of ['scale', 'edition', 'bonus', 'reissue']) {
    if (a?.[field] != null && b?.[field] != null && a[field] !== b[field]) return false;
  }
  const releaseConflict = readyDate(a) && readyDate(b) && readyDate(a) !== readyDate(b);
  if (!refresh && a?.rereleaseOn?.value && b?.rereleaseOn?.value && a.rereleaseOn.value !== b.rereleaseOn.value) return false;
  return !releaseConflict || (refresh && !(a?.reissue !== true && b?.reissue === true));
}

export function combineCatalogResults(rows) {
  const groups = [];
  const byBarcode = new Map();
  for (const row of rows) {
    const variant = row.product?.variants?.length === 1 ? row.product.variants[0] : null;
    const barcode = row.product && !variant ? null : confirmedGtin(variant?.jan ?? variant?.ean ?? variant?.upc ?? row.gtin);
    const candidates = barcode ? byBarcode.get(barcode) ?? [] : [];
    const matched = candidates.find(group => group.every(other => other.source !== row.source &&
      compatibleCatalogVariants(other.product?.variants?.[0], variant)));
    if (matched) matched.push(row);
    else {
      const group = [row];
      groups.push(group);
      if (barcode) byBarcode.set(barcode, [...candidates, group]);
    }
  }
  return groups;
}

function priceLabel(price) {
  const { amount, currency } = price ?? {};
  if (!Number.isFinite(amount) || !/^[A-Z]{3}$/.test(currency ?? '')) return t('catalog.priceUnknown');
  return new Intl.NumberFormat(getLang(), { style: 'currency', currency }).format(amount);
}

export function normalizeCatalogSearchPage(data, source, page) {
  if (!Array.isArray(data?.items) || data.items.length > 100 || data.page !== page) throw invalidResponse();
  const rows = new Map();
  let normalized = 0;
  for (const row of data.items) {
    const address = catalogProductAddress(row?.url);
    if (address?.source !== source || typeof row.title !== 'string' || !row.title.trim()) continue;
    normalized++;
    rows.set(address.url, { ...row, url: address.url, title: row.title.trim(), source });
  }
  if (data.items.length && !normalized) throw invalidResponse();
  return { items: [...rows.values()], received: data.items.length, normalized,
    nextPage: data.nextPage === page + 1 && data.nextPage <= 20 ? data.nextPage : null };
}

export function filterCatalogResults(rows, { store, maker, stock, min, max } = {}) {
  return rows.filter(row => {
    if ((store && row.source !== store) || (maker && row.maker !== maker) ||
        (stock && stockBucket(row.availability) !== stock)) return false;
    if (!min && !max) return true;
    return row.price?.currency === 'EUR' && Number.isFinite(row.price.amount) &&
      (!min || row.price.amount >= Number(min)) && (!max || row.price.amount <= Number(max));
  });
}

function failureNotice(error, source) {
  const params = { store: source && catalogStores[source].label, seconds: error?.retryAfter };
  if (error?.code === 'unsupported') return t(source ? 'catalog.searchUnsupported' : 'catalog.searchUnsupportedAll', params);
  if (error?.code === 'rate') {
    const withDelay = Number.isFinite(params.seconds) && params.seconds > 0;
    return t(source ? withDelay ? 'catalog.searchRateSeconds' : 'catalog.searchRate'
      : withDelay ? 'catalog.rateSeconds' : 'catalog.rate', params);
  }
  return t(source ? 'catalog.searchUnavailable' : 'catalog.searchSourcesUnavailable', params);
}

function renderDetails(product) {
  const figure = product.figure ?? {};
  const variant = product.variants?.length === 1 ? product.variants[0] : null;
  const cells = [
    ['catalog.manufacturer', figure.manufacturer], ['form.scale', variant?.scale], ['catalog.release', variant?.release?.value]
  ].filter(([, value]) => value).map(([key, value]) => `<div><dt>${H(t(key))}</dt><dd>${H(value)}</dd></div>`);
  const images = [...new Set((product.images ?? []).map(img => httpsImage(img?.url)).filter(Boolean))].slice(0, 5);
  return `<div class="catalog-details">
    ${cells.length ? `<dl>${cells.join('')}</dl>` : ''}
    ${images.length ? `<div class="catalog-detail-photos">${images.map(url =>
      `<a href="${H(url)}" target="_blank" rel="noopener noreferrer"><img src="${H(url)}" alt="${H(figure.title)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"></a>`).join('')}</div>` : ''}
    ${!cells.length && !images.length ? H(t('catalog.stock.unknown')) : ''}
  </div>`;
}

export function bindCatalogSearch(startImport) {
  const form = document.getElementById('catalogSearchForm');
  if (!form) return;
  const query = document.getElementById('catalogQuery');
  const store = document.getElementById('catalogFilterStore');
  const maker = document.getElementById('catalogFilterMaker');
  const stock = document.getElementById('catalogFilterStock');
  const min = document.getElementById('catalogFilterMin');
  const max = document.getElementById('catalogFilterMax');
  const output = document.getElementById('catalogResults');
  const status = document.getElementById('catalogSearchStatus');
  const next = document.getElementById('catalogSearchNext');
  const details = new Map();
  let capability = { base: '', sources: null, request: null, error: null };
  const rejected = new Map();
  let opened = new Set();
  let results = new Map();
  let problems = new Map();
  let pages = new Map();
  let controller;
  let currentQuery = '';
  let busy = false;

  const rows = () => (capability.sources ?? []).flatMap(source => results.get(source) ?? []).map(row => {
    const product = details.get(row.url)?.product;
    return { ...row, product, maker: row.maker ?? product?.figure?.manufacturer };
  });

  function updateStores() {
    const old = store.value;
    const allowed = (capability.sources ?? []).filter(source => !rejected.has(source));
    store.replaceChildren(new Option(t('catalog.all'), ''), ...allowed.map(source => new Option(catalogStores[source].label, source)));
    store.value = allowed.includes(old) ? old : '';
    store.disabled = allowed.length === 0;
  }

  function readCapabilities(base) {
    if (capability.base !== base) {
      controller?.abort();
      controller = null;
      capability = { base, sources: null, request: null, error: null };
      rejected.clear();
      currentQuery = '';
      busy = false;
      results.clear();
      problems.clear();
      pages.clear();
      details.clear();
      opened.clear();
      updateStores();
    }
    const current = capability;
    if (current.sources) return Promise.resolve(current.sources.filter(source => !rejected.has(source)));
    if (current.request) return current.request;
    current.error = null;
    current.request = requestCatalog('/v1/sources', {}, AbortSignal.timeout(12000), base)
      .then(data => {
        current.sources = catalogSearchSources(data);
        if (capability === current) updateStores();
        return current.sources;
      })
      .catch(error => {
        current.error = error;
        throw error;
      })
      .finally(() => { current.request = null; });
    return current.request;
  }

  prepareSearchSources = () => {
    const request = readCapabilities(configuredCatalogApi());
    const current = capability;
    render();
    const refresh = () => { if (capability === current) render(); };
    request.then(refresh, refresh);
  };

  function showOffer(row) {
    const address = H(row.url);
    const entry = details.get(row.url);
    const isOpen = opened.has(row.url);
    return `<div class="catalog-offer">
      <div class="catalog-offer-summary"><a href="${address}" target="_blank" rel="noopener noreferrer">${H(catalogStores[row.source].label)}</a>
      <strong>${H(priceLabel(row.price))}</strong><span>${H(t('catalog.stock.' + stockBucket(row.availability)))}</span></div>
      <div class="catalog-buttons">
        <button class="btn catalog-action" type="button" data-action="detail" data-url="${address}" aria-expanded="${isOpen}">${H(t(isOpen ? 'catalog.hideDetails' : 'catalog.details'))}</button>
        <button class="btn catalog-action" type="button" data-action="main" data-url="${address}">${H(t('catalog.collection'))}</button>
        <button class="btn catalog-action" type="button" data-action="wish" data-url="${address}">${H(t('catalog.wishlist'))}</button>
      </div>
      ${!isOpen ? '' : entry?.product ? renderDetails(entry.product)
        : `<p role="status">${H(t(entry?.error ? entry.error : 'catalog.loading', { store: catalogStores[row.source].label }))}</p>`}
    </div>`;
  }

  function render(focus) {
    const allRows = rows();
    const all = filterCatalogResults(allRows, { store: store.value });
    const selection = maker.value;
    const makers = [...new Set(all.map(row => row.maker).filter(value => typeof value === 'string' && value))].sort();
    maker.replaceChildren(new Option(t('catalog.all'), ''), ...makers.map(value => new Option(value, value)));
    maker.value = makers.includes(selection) ? selection : '';
    const filtered = filterCatalogResults(all, { maker: maker.value, stock: stock.value, min: min.value, max: max.value });
    output.innerHTML = combineCatalogResults(filtered).map(group => {
      const cover = group.map(row => httpsImage(row.imageUrl)).find(Boolean);
      const title = H(group[0].title);
      return `<article class="catalog-result liquid-glass-card">
        ${cover ? `<img class="catalog-thumbnail" src="${H(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<span class="catalog-thumbnail catalog-no-photo" aria-hidden="true"></span>'}
        <div class="catalog-result-body"><h3>${title}</h3>${group[0].maker ? `<p>${H(group[0].maker)}</p>` : ''}
        ${group.map(showOffer).join('')}</div></article>`;
    }).join('');
    const failing = [...new Map([...rejected, ...problems])].filter(([source]) => !store.value || source === store.value);
    const notices = [];
    if (busy) notices.push(t('catalog.searching'));
    for (const [source, error] of failing) notices.push(failureNotice(error, source));
    if (!busy && capability.error) notices.push(failureNotice(capability.error));
    if (!busy && !failing.length && !capability.error && !filtered.length) {
      if (capability.sources?.length === 0) notices.push(t('catalog.searchUnsupportedAll'));
      else if (currentQuery) notices.push(t(allRows.length ? 'catalog.filteredEmpty' : 'catalog.empty'));
    }
    if (!busy && filtered.some(row => row.source === 'figuya')) notices.push(t('catalog.figuyaScope'));
    status.textContent = notices.join(' ');
    status.hidden = !notices.length;
    next.hidden = !pages.get('goodsmile-europe') || (store.value && store.value !== 'goodsmile-europe');
    next.disabled = busy;
    output.setAttribute('aria-busy', String(busy));
    if (focus) [...output.querySelectorAll('[data-action="detail"]')].find(button => button.dataset.url === focus)?.focus();
  }

  async function search(base, available, requested, page = 1) {
    controller?.abort();
    const active = new AbortController();
    controller = active;
    busy = true;
    requested?.forEach(source => problems.delete(source));
    render();
    try {
      const sources = (await available).filter(source => !requested || requested.includes(source));
      if (controller !== active || active.signal.aborted) return;
      const timeout = setTimeout(() => active.abort(), 12000);
      try {
        await Promise.allSettled(sources.map(async source => {
          try {
            const data = await requestCatalog('/v1/search', { source, q: currentQuery, page }, active.signal, base);
            if (controller !== active) return;
            const normalized = normalizeCatalogSearchPage(data, source, page);
            const list = [...(results.get(source) ?? []), ...normalized.items];
            results.set(source, [...new Map(list.map(row => [row.url, row])).values()]);
            pages.set(source, normalized.nextPage);
          } catch (error) {
            if (controller !== active) return;
            problems.set(source, error);
            if (error?.code === 'unsupported') {
              rejected.set(source, error);
              pages.delete(source);
              updateStores();
            }
          }
          if (controller === active) render();
        }));
      } finally { clearTimeout(timeout); }
    } catch (error) {
      if (controller === active) capability.error = error;
    } finally {
      if (controller === active) {
        busy = false;
        render();
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = query.value.trim();
    if (!value) return;
    const base = configuredCatalogApi();
    const available = readCapabilities(base);
    currentQuery = value;
    details.clear();
    results = new Map();
    problems = new Map();
    pages = new Map();
    opened = new Set();
    maker.value = '';
    search(base, available);
  });
  document.getElementById('catalogFilters').addEventListener('input', () => render());
  next.addEventListener('click', () => {
    const page = pages.get('goodsmile-europe');
    const base = configuredCatalogApi();
    if (page && base === capability.base) search(base, readCapabilities(base), ['goodsmile-europe'], page);
  });
  window.addEventListener('fct:language-change', () => { updateStores(); render(); });
  output.addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const { action, url } = button.dataset;
    if (action !== 'detail') {
      startImport(action, url);
      return;
    }
    if (opened.has(url)) {
      opened.delete(url);
      render(url);
      return;
    }
    opened.add(url);
    const previous = details.get(url);
    if (previous && !previous.error) {
      render(url);
      return;
    }
    const entry = {};
    details.set(url, entry);
    render(url);
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 12000);
    try {
      const product = await requestCatalog('/v1/product', { url }, timeout.signal);
      if (catalogProductAddress(product.url)?.url !== url || !Array.isArray(product.variants) ||
          !Array.isArray(product.images)) throw new Error('shape');
      entry.product = product;
    } catch (error) {
      entry.error = error?.code === 'rate' ? 'catalog.rate' : timeout.signal.aborted ? 'catalog.timeout' : 'catalog.network';
    } finally {
      clearTimeout(timer);
      const focused = document.activeElement?.dataset?.url === url ? url : undefined;
      render(focused);
    }
  });
}
