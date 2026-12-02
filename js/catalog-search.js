import { configuredCatalogApi, requestCatalog } from './catalog-import.js';
import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { getLang, t } from './i18n.js';
import { H, iconMarkup } from './utils.js';
import { decodeCatalogText } from './product-meta.js';
import { animatePopover, cancelMotion } from './animations.js';

const stockBucket = value => ['preorder', 'in_stock'].includes(value) ? value
  : ['out_of_stock', 'sold_out', 'preorder_closed', 'discontinued', 'backorder'].includes(value) ? 'out_of_stock' : 'unknown';
const invalidResponse = () => Object.assign(new Error('Invalid catalog search response'), { code: 'shape' });
let prepareSearchSources;
const VIEW_KEY = 'fctCatalogView';

export function closeCatalogFilters({ restoreFocus = true, animate = true } = {}) {
  const panel = document.getElementById('catalogFiltersPanel');
  if (!panel?.open) return false;
  const toggle = document.getElementById('catalogFiltersToggle');
  const opener = panel.catalogOpener || toggle;
  const finish = () => {
    panel.close();
    panel.inert = false;
    panel.catalogOpener = null;
    if (restoreFocus && opener.isConnected) opener.focus({ preventScroll: true });
  };
  toggle.setAttribute('aria-expanded', 'false');
  if (animate && panel.dataset.elasticPopover === 'closing') return true;
  if (animate && animatePopover(panel, opener, false, finish)) panel.inert = true;
  else {
    cancelMotion(panel);
    finish();
  }
  return true;
}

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
    const title = decodeCatalogText(row?.title);
    if (address?.source !== source || !title) continue;
    normalized++;
    rows.set(address.url, { ...row, url: address.url, title, source, maker: decodeCatalogText(row.maker) || undefined });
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
  return `<div class="catalog-details glass-section">
    ${figure.title ? `<p class="catalog-detail-name">${H(figure.title)}</p>` : ''}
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
  const clearQuery = document.getElementById('catalogQueryClear');
  const store = document.getElementById('catalogFilterStore');
  const maker = document.getElementById('catalogFilterMaker');
  const stock = document.getElementById('catalogFilterStock');
  const min = document.getElementById('catalogFilterMin');
  const max = document.getElementById('catalogFilterMax');
  const output = document.getElementById('catalogResults');
  const status = document.getElementById('catalogSearchStatus');
  const next = document.getElementById('catalogSearchNext');
  const resultCount = document.getElementById('catalogResultCount');
  const chips = document.getElementById('catalogFilterChips');
  const chipCount = document.getElementById('catalogFilterCount');
  const filtersToggle = document.getElementById('catalogFiltersToggle');
  const filtersPanel = document.getElementById('catalogFiltersPanel');
  const viewToggle = document.getElementById('catalogViewToggle');
  const quickStock = document.getElementById('catalogQuickStock');
  const quickStore = document.getElementById('catalogQuickStore');
  const quickPrice = document.getElementById('catalogQuickPrice');
  const mobile = window.matchMedia('(max-width: 1024px)');
  const filterFields = { store, stock, maker, min, max };
  const filterLabels = { store: 'store', stock: 'availability', maker: 'manufacturer', min: 'priceMin', max: 'priceMax' };
  const resultCards = new Map();
  const details = new Map();
  let capability = { base: '', sources: null, request: null, error: null };
  const rejected = new Map();
  const opened = new Set();
  const results = new Map();
  const problems = new Map();
  const pages = new Map();
  let controller;
  let currentQuery = '';
  let busy = false;

  function applyResultView(view) {
    const list = view === 'list';
    const label = t(list ? 'catalog.grid' : 'catalog.list');
    output.dataset.view = list ? 'list' : 'grid';
    viewToggle.innerHTML ||= iconMarkup('layout-grid') + iconMarkup('list');
    viewToggle.setAttribute('aria-pressed', String(list));
    viewToggle.setAttribute('aria-label', t('catalog.list'));
    viewToggle.title = label;
  }
  applyResultView(localStorage.getItem(VIEW_KEY));

  function resetDetails() {
    for (const entry of details.values()) entry.controller?.abort();
    details.clear();
    opened.clear();
  }

  function resetResults() {
    controller?.abort();
    controller = null;
    busy = false;
    currentQuery = '';
    results.clear();
    problems.clear();
    pages.clear();
    resetDetails();
    maker.value = '';
  }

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
      resetResults();
      capability = { base, sources: null, request: null, error: null };
      rejected.clear();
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
    const action = (name, icon, key, attrs = '') => {
      const label = H(t(key));
      return `<button class="catalog-icon-button" type="button" data-action="${name}" data-url="${address}" aria-label="${label}" title="${label}" ${attrs}>${iconMarkup(icon)}</button>`;
    };
    return `<div class="catalog-offer">
      <div class="catalog-offer-summary"><div class="catalog-offer-meta"><a href="${address}" target="_blank" rel="noopener noreferrer">${H(catalogStores[row.source].label)}</a>
        <span aria-hidden="true"> · </span><span>${H(t('catalog.stock.' + stockBucket(row.availability)))}</span></div>
        <strong>${H(priceLabel(row.price))}</strong></div>
      <div class="catalog-card-actions">
        ${action('detail', 'info', isOpen ? 'catalog.hideDetails' : 'catalog.details', `aria-expanded="${isOpen}"`)}
        ${action('wish', 'heart-plus', 'catalog.wishlist')}
        ${action('main', 'plus', 'catalog.collection')}
      </div>
      ${!isOpen ? '' : entry?.product ? renderDetails(entry.product)
        : `<p role="status">${H(t(entry?.error ? entry.error : 'catalog.loading', { store: catalogStores[row.source].label }))}</p>`}
    </div>`;
  }

  function updateResultCards(groups) {
    let anchor = output.firstElementChild;
    const remaining = new Set(resultCards.keys());
    for (const group of groups) {
      const row = group[0];
      const cover = group.map(offer => httpsImage(offer.imageUrl)).find(Boolean);
      const title = H(row.title);
      const open = opened.has(row.url);
      const markup = `<button type="button" class="catalog-thumbnail" data-card-media${cover ? '' : ' data-missing-cover'} data-action="detail" data-url="${H(row.url)}"
        aria-expanded="${open}" aria-label="${H(t(open ? 'catalog.hideDetails' : 'catalog.details'))} · ${title}">
        ${cover ? `<img src="${H(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ''}
      </button>
      <div class="catalog-result-body"><h3 title="${title}">${title}</h3>${group.map(showOffer).join('')}</div>`;
      let card = resultCards.get(row.url);
      if (!card) {
        card = document.createElement('article');
        card.className = 'catalog-result glass-panel';
        resultCards.set(row.url, card);
      }
      if (card.catalogMarkup !== markup) {
        card.innerHTML = markup;
        card.catalogMarkup = markup;
      }
      if (card !== anchor) output.insertBefore(card, anchor);
      anchor = card.nextElementSibling;
      remaining.delete(row.url);
    }
    for (const key of remaining) {
      resultCards.get(key).remove();
      resultCards.delete(key);
    }
  }

  function updateChips() {
    const active = Object.entries(filterFields).filter(([, field]) => field.value);
    chips.innerHTML = active.filter(([key, field]) => key !== 'stock' || field.value !== 'in_stock').map(([key, field]) => {
      const value = field.selectedOptions ? field.selectedOptions[0].textContent : field.value;
      const label = `${t('catalog.' + filterLabels[key])} · ${value}`;
      return `<button type="button" class="glass-pill glass-active" data-catalog-clear="${key}" aria-label="${H(t('catalog.clearFilter', { filter: label }))}">${H(label)}${iconMarkup('x')}</button>`;
    }).join('');
    chipCount.textContent = String(active.length);
    chipCount.hidden = !active.length;
    quickStock.setAttribute('aria-pressed', String(stock.value === 'in_stock'));
    quickStore.classList.toggle('glass-active', Boolean(store.value));
    quickPrice.classList.toggle('glass-active', Boolean(max.value));
    quickStore.querySelector('span').textContent = store.value ? catalogStores[store.value].label : t('common.allStores');
    quickPrice.querySelector('span').textContent = max.value
      ? t('catalog.priceCeiling', { price: priceLabel({ amount: Number(max.value), currency: 'EUR' }) })
      : t('catalog.quickPrice');
  }

  function render(focus) {
    const allRows = rows();
    const all = filterCatalogResults(allRows, { store: store.value });
    const selection = maker.value;
    const makers = [...new Set(all.map(row => row.maker).filter(value => typeof value === 'string' && value))].sort();
    maker.replaceChildren(new Option(t('catalog.all'), ''), ...makers.map(value => new Option(value, value)));
    maker.value = makers.includes(selection) ? selection : '';
    const filtered = filterCatalogResults(all, { maker: maker.value, stock: stock.value, min: min.value, max: max.value });
    const groups = combineCatalogResults(filtered);
    updateResultCards(groups);
    updateChips();
    resultCount.hidden = !currentQuery || (busy && !groups.length);
    const count = String(groups.length);
    if (resultCount.textContent !== count) resultCount.textContent = count;
    resultCount.setAttribute('aria-label', t('catalog.resultCount', { count: groups.length }));
    const failing = [...new Map([...rejected, ...problems])].filter(([source]) => !store.value || source === store.value);
    const notices = [];
    if (busy) notices.push(t('catalog.searching'));
    if (filtered.length && failing.length) notices.push(t('catalog.partial'));
    for (const [source, error] of failing) notices.push(failureNotice(error, source));
    if (!busy && capability.error) notices.push(failureNotice(capability.error));
    if (!busy && !capability.error && !filtered.length) {
      if (capability.sources?.length === 0) notices.push(t('catalog.searchUnsupportedAll'));
      else if (currentQuery && (results.size || !failing.length)) notices.push(t(allRows.length ? 'catalog.filteredEmpty' : 'catalog.empty'));
      else if (!currentQuery && !failing.length) notices.push(t('catalog.initial'));
    }
    if (!busy && results.has('figuya') && (!store.value || store.value === 'figuya')) notices.push(t('catalog.figuyaScope'));
    const message = notices.map(notice => `<p>${H(notice)}</p>`).join('');
    if (status.catalogNotice !== message) {
      status.innerHTML = message;
      status.catalogNotice = message;
    }
    status.hidden = !notices.length;
    next.hidden = !pages.get('goodsmile-europe') || (store.value && store.value !== 'goodsmile-europe');
    next.disabled = busy;
    output.setAttribute('aria-busy', String(busy));
    if (focus) [...output.querySelectorAll('.catalog-card-actions [data-action="detail"]')]
      .find(button => button.dataset.url === focus)?.focus({ preventScroll: true });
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
    resetResults();
    currentQuery = value;
    search(base, available);
  });
  query.addEventListener('input', () => { clearQuery.hidden = !query.value; });
  clearQuery.addEventListener('click', () => {
    query.value = '';
    clearQuery.hidden = true;
    resetResults();
    render();
    query.focus({ preventScroll: true });
  });
  document.getElementById('catalogFilters').addEventListener('input', () => render());
  quickStock.addEventListener('click', () => {
    stock.value = stock.value === 'in_stock' ? '' : 'in_stock';
    render();
  });
  function openFilters(opener, field) {
    if (filtersPanel.open && filtersPanel.dataset.elasticPopover !== 'closing') {
      closeCatalogFilters();
      return;
    }
    filtersPanel.catalogOpener = opener;
    filtersPanel.inert = false;
    if (!filtersPanel.open) {
      if (mobile.matches) filtersPanel.showModal();
      else filtersPanel.show();
    }
    filtersToggle.setAttribute('aria-expanded', 'true');
    animatePopover(filtersPanel, opener, true);
    field?.focus({ preventScroll: true });
  }
  filtersToggle.addEventListener('click', () => openFilters(filtersToggle));
  quickStore.addEventListener('click', () => openFilters(quickStore, store));
  quickPrice.addEventListener('click', () => openFilters(quickPrice, max));
  document.getElementById('catalogFiltersClose').addEventListener('click', () => closeCatalogFilters());
  filtersPanel.addEventListener('cancel', event => { event.preventDefault(); closeCatalogFilters(); });
  document.addEventListener('click', event => {
    if (!filtersPanel.open || filtersToggle.contains(event.target) || filtersPanel.catalogOpener?.contains(event.target)) return;
    if (event.target === filtersPanel || !filtersPanel.contains(event.target)) closeCatalogFilters({ restoreFocus: mobile.matches });
  });
  mobile.addEventListener('change', () => closeCatalogFilters({ restoreFocus: false, animate: false }));
  chips.addEventListener('click', event => {
    const chip = event.target.closest('[data-catalog-clear]');
    if (!chip) return;
    filterFields[chip.dataset.catalogClear].value = '';
    render();
    (chips.firstElementChild || filtersToggle).focus({ preventScroll: true });
  });
  viewToggle.addEventListener('click', () => {
    const view = output.dataset.view === 'grid' ? 'list' : 'grid';
    localStorage.setItem(VIEW_KEY, view);
    applyResultView(view);
  });
  next.addEventListener('click', () => {
    const page = pages.get('goodsmile-europe');
    const base = configuredCatalogApi();
    if (page && base === capability.base) search(base, readCapabilities(base), ['goodsmile-europe'], page);
  });
  window.addEventListener('fct:language-change', () => { updateStores(); applyResultView(output.dataset.view); render(); });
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
    const timeout = new AbortController();
    const entry = { controller: timeout };
    details.set(url, entry);
    render(url);
    const timer = setTimeout(() => timeout.abort(), 12000);
    try {
      const product = await requestCatalog('/v1/product', { url }, timeout.signal, capability.base);
      if (catalogProductAddress(product.url)?.url !== url || !Array.isArray(product.variants) ||
          !Array.isArray(product.images)) throw new Error('shape');
      entry.product = { ...product, figure: { ...product.figure, title: decodeCatalogText(product.figure?.title),
        manufacturer: decodeCatalogText(product.figure?.manufacturer) } };
    } catch (error) {
      entry.error = error?.code === 'rate' ? 'catalog.rate' : timeout.signal.aborted ? 'catalog.timeout' : 'catalog.network';
    } finally {
      clearTimeout(timer);
      delete entry.controller;
      if (details.get(url) === entry) {
        const focused = document.activeElement?.dataset?.url === url ? url : undefined;
        render(focused);
      }
    }
  });
}
