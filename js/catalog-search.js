import { requestCatalog } from './catalog-import.js';
import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { getLang, t } from './i18n.js';
import { H } from './utils.js';

const searchable = ['goodsmile-europe', 'figuya'];
const stockBucket = value => ['preorder', 'in_stock'].includes(value) ? value
  : ['out_of_stock', 'sold_out', 'preorder_closed', 'discontinued', 'backorder'].includes(value) ? 'out_of_stock' : 'unknown';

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
  return ['month', 'day'].includes(release?.precision) ? release.value?.slice(0, 7) : null;
}

function compatible(a, b) {
  for (const field of ['scale', 'edition', 'isReissue']) {
    if (a?.[field] != null && b?.[field] != null && a[field] !== b[field]) return false;
  }
  return !(readyDate(a) && readyDate(b) && readyDate(a) !== readyDate(b));
}

export function combineCatalogResults(rows) {
  const groups = [];
  const byBarcode = new Map();
  for (const row of rows) {
    const variant = row.product?.variants?.length === 1 ? row.product.variants[0] : null;
    const barcode = row.product && !variant ? null : confirmedGtin(variant?.jan ?? variant?.ean ?? variant?.upc ?? row.gtin);
    const candidates = barcode ? byBarcode.get(barcode) ?? [] : [];
    const matched = candidates.find(group => group.every(other => other.source !== row.source &&
      compatible(other.product?.variants?.[0], variant)));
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

function validResult(row, source) {
  const address = catalogProductAddress(row?.url);
  return address?.source === source && typeof row.title === 'string' && !!row.title.trim();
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
  let opened = new Set();
  let results = new Map();
  let problems = new Map();
  let pages = new Map();
  let controller;
  let currentQuery = '';
  let busy = false;

  const rows = () => searchable.flatMap(source => results.get(source) ?? []).map(row => {
    const product = details.get(row.url)?.product;
    return { ...row, product, maker: row.maker ?? product?.figure?.manufacturer };
  });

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
    const all = rows().filter(row => !store.value || row.source === store.value);
    const selection = maker.value;
    const makers = [...new Set(all.map(row => row.maker).filter(value => typeof value === 'string' && value))].sort();
    maker.replaceChildren(new Option(t('catalog.all'), ''), ...makers.map(value => new Option(value, value)));
    maker.value = makers.includes(selection) ? selection : '';
    const filtered = all.filter(row => {
      if (maker.value && row.maker !== maker.value) return false;
      if (stock.value && stockBucket(row.availability) !== stock.value) return false;
      if (!min.value && !max.value) return true;
      return row.price?.currency === 'EUR' && Number.isFinite(row.price.amount) &&
        (!min.value || row.price.amount >= Number(min.value)) && (!max.value || row.price.amount <= Number(max.value));
    });
    output.innerHTML = combineCatalogResults(filtered).map(group => {
      const cover = group.map(row => httpsImage(row.imageUrl)).find(Boolean);
      const title = H(group[0].title);
      return `<article class="catalog-result liquid-glass-card">
        ${cover ? `<img class="catalog-thumbnail" src="${H(cover)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : '<span class="catalog-thumbnail catalog-no-photo" aria-hidden="true"></span>'}
        <div class="catalog-result-body"><h3>${title}</h3>${group[0].maker ? `<p>${H(group[0].maker)}</p>` : ''}
        ${group.map(showOffer).join('')}</div></article>`;
    }).join('');
    const failing = [...problems.keys()].filter(source => !store.value || source === store.value);
    const notices = [];
    if (busy) notices.push(t('catalog.searching'));
    if (failing.length) notices.push(t('catalog.partial', { stores: failing.map(source => catalogStores[source].label).join(', ') }));
    if (failing.some(source => problems.get(source) === 'rate')) notices.push(t('catalog.rate'));
    if (!busy && currentQuery && !filtered.length && !failing.length) notices.push(t('catalog.empty'));
    if (!busy && filtered.some(row => row.source === 'figuya')) notices.push(t('catalog.figuyaScope'));
    status.textContent = notices.join(' ');
    status.hidden = !notices.length;
    next.hidden = !pages.get('goodsmile-europe') || store.value === 'figuya';
    next.disabled = busy;
    output.setAttribute('aria-busy', String(busy));
    if (focus) [...output.querySelectorAll('[data-action="detail"]')].find(button => button.dataset.url === focus)?.focus();
  }

  async function search(sources, page = 1) {
    controller?.abort();
    const active = new AbortController();
    controller = active;
    const timeout = setTimeout(() => active.abort(), 12000);
    busy = true;
    sources.forEach(source => problems.delete(source));
    render();
    await Promise.allSettled(sources.map(async source => {
      try {
        const data = await requestCatalog('/v1/search', { source, q: currentQuery, page }, active.signal);
        if (controller !== active) return;
        if (!Array.isArray(data.items) || data.items.length > 100) throw new Error('shape');
        const list = [...(results.get(source) ?? []), ...data.items.filter(row => validResult(row, source)).map(row => ({
          ...row, url: catalogProductAddress(row.url).url, source
        }))];
        results.set(source, [...new Map(list.map(row => [row.url, row])).values()]);
        pages.set(source, data.nextPage === page + 1 ? data.nextPage : null);
      } catch (error) {
        if (controller === active) problems.set(source, error?.code);
      }
      if (controller === active) render();
    }));
    clearTimeout(timeout);
    if (controller === active) {
      busy = false;
      render();
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = query.value.trim();
    if (!value) return;
    currentQuery = value;
    details.clear();
    results = new Map();
    problems = new Map();
    pages = new Map();
    opened = new Set();
    maker.value = '';
    search(searchable);
  });
  document.getElementById('catalogFilters').addEventListener('input', () => render());
  next.addEventListener('click', () => search(['goodsmile-europe'], pages.get('goodsmile-europe')));
  window.addEventListener('fct:language-change', () => render());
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
