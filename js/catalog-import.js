import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { fillImportedForm, normalizeClipboardPayload } from './clipboard-import.js';
import { isMotionVisible } from './animations.js';
import { t } from './i18n.js';

const preferenceKey = 'figureTracker.catalogApiUrl';
const defaultCatalogApiUrl = 'https://figure-tracker-catalog.figure-tracker-source-research.workers.dev';
const requests = new Map();
const fields = {
  main: { input: 'fShopUrl', overlay: 'formOverlay', button: 'btnAutofillMain', status: 'mainCatalogStatus' },
  wish: { input: 'wShopUrl', overlay: 'wishFormOverlay', button: 'btnAutofillWish', status: 'wishCatalogStatus' }
};

export function catalogApiBase(value) {
  if (typeof value !== 'string' || value.length > 400 || /[\\\u0000-\u001f]/.test(value)) return '';
  try {
    const url = new URL(value.trim());
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return '';
    if (url.username || url.password || url.search || url.hash ||
        !['/', '/v1/product', '/v1/product/'].includes(url.pathname)) return '';
    return url.origin;
  } catch { return ''; }
}

function configuredCatalogApi() {
  return catalogApiBase(localStorage.getItem(preferenceKey)) || defaultCatalogApiUrl;
}

export function loadCatalogApiSetting() {
  const field = document.getElementById('sCatalogApiUrl');
  if (field) {
    field.value = configuredCatalogApi();
    field.setCustomValidity?.('');
  }
}

export function updateCatalogApiSetting(field) {
  const value = field.value.trim();
  const base = catalogApiBase(value);
  if (value && !base) {
    field.setCustomValidity(t('catalog.invalidApiUrl'));
    field.reportValidity();
    return false;
  }
  field.setCustomValidity('');
  if (base) localStorage.setItem(preferenceKey, base);
  else localStorage.removeItem(preferenceKey);
  field.value = configuredCatalogApi();
  return true;
}

function display(target, message, busy = false) {
  const config = fields[target];
  const button = document.getElementById(config.button);
  if (button) {
    button.disabled = busy;
    button.setAttribute?.('aria-busy', String(busy));
  }
  const status = document.getElementById(config.status);
  if (status) {
    status.textContent = message;
    status.hidden = !message;
  }
}

export function cancelCatalogImport(target) {
  requests.get(target)?.abort();
  requests.delete(target);
  if (fields[target]) display(target, '');
}

function failure(code, details) {
  return Object.assign(new Error(code), { code, ...details });
}

async function fetchItem(base, address, signal) {
  const url = new URL('/v1/product', base);
  url.searchParams.set('url', address.url);
  url.searchParams.set('format', 'clipboard');
  const response = await fetch(url, {
    method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw failure(payload?.code || (response.status === 429 ? 'rate' : 'temporary'), {
      retryAfter: Number(response.headers.get('retry-after'))
    });
  }
  if (payload?.ok !== true || payload.data?.app !== 'FigureTracker') throw failure('shape');
  let item;
  try { [item] = normalizeClipboardPayload(payload.data); }
  catch { throw failure('shape'); }
  const canonical = catalogProductAddress(item.sourceUrl);
  if (!item.name || canonical?.source !== address.source || canonical?.locale !== address.locale ||
      (canonical.id !== address.id && !(address.source === 'figuya' && item.sku === address.id))) throw failure('shape');
  const imageUrls = [...item.images, item.imageUrl].flatMap(value => {
    if (typeof value !== 'string') return [];
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? [url.href] : [];
    } catch { return []; }
  });
  return { ...item, images: [...new Set(imageUrls)].slice(0, 32), imageUrl: '', img: '', sourceUrl: canonical.url };
}

const messages = {
  blocked: 'catalog.storeBlocked', unsupported: 'catalog.unsupported', not_found: 'catalog.notFound',
  rate: 'catalog.rate', shape: 'catalog.badResponse', input: 'catalog.unsupportedLink'
};

export async function importCatalogLink(target, { clipboard, updateEurPreview } = {}) {
  const config = fields[target];
  if (!config || requests.has(target)) return null;
  const input = document.getElementById(config.input);
  const pasted = input?.value.trim();
  if (!pasted) return clipboard?.(target);
  const base = configuredCatalogApi();
  const address = catalogProductAddress(pasted);
  if (!address || !catalogStores[address.source].live) {
    display(target, t(!address ? 'catalog.unsupportedLink' : 'catalog.unsupported'));
    return null;
  }
  const overlay = document.getElementById(config.overlay);
  if (!isMotionVisible(overlay)) return null;
  const controller = new AbortController();
  requests.set(target, controller);
  let message = '';
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 12000);
  display(target, t('catalog.loading', { store: catalogStores[address.source].label }), true);
  try {
    const item = await fetchItem(base, address, controller.signal);
    if (requests.get(target) !== controller || controller.signal.aborted || !isMotionVisible(overlay)) return null;
    if (input.value.trim() !== pasted) {
      message = t('catalog.changedLink');
      return null;
    }
    const result = fillImportedForm(item, target, { keepShopUrl: true });
    if (target === 'main' && result.changed) updateEurPreview?.();
    message = t(result.kept ? 'catalog.kept' : result.changed ? 'catalog.loaded' : 'catalog.noChanges');
    return item;
  } catch (error) {
    const key = Object.hasOwn(messages, error?.code) ? messages[error.code] : null;
    if (timedOut) message = t('catalog.timeout');
    else if (!controller.signal.aborted) {
      const retryAfter = error?.retryAfter;
      message = error?.code === 'rate' && retryAfter > 0 && retryAfter <= 600
        ? t('catalog.rateSeconds', { seconds: retryAfter })
        : t(key || 'catalog.network');
    }
    return null;
  } finally {
    clearTimeout(timeout);
    if (requests.get(target) === controller) {
      requests.delete(target);
      display(target, message);
    }
  }
}
