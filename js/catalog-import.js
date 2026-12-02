import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { fillImportedForm, normalizeClipboardPayload } from './clipboard-import.js';
import { isMotionVisible } from './animations.js';
import { t } from './i18n.js';
import { decodeCatalogText } from './product-meta.js';

const preferenceKey = 'figureTracker.catalogApiUrl';
const defaultCatalogApiUrl = 'https://figure-tracker-catalog.figure-tracker-source-research.workers.dev';
const requests = new Map();
const pickedOffers = new Map();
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

export function configuredCatalogApi() {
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
  pickedOffers.delete(target);
  if (fields[target]) display(target, '');
  document.getElementById(`${target}CatalogChoices`)?.remove();
}

export function catalogOfferHint(target, url) {
  const choice = pickedOffers.get(target);
  return choice?.url === catalogProductAddress(url)?.url ? choice : undefined;
}

function failure(code, details) {
  return Object.assign(new Error(code), { code, ...details });
}

export async function requestCatalog(path, params, signal, base = configuredCatalogApi()) {
  const url = new URL(path, base);
  url.search = new URLSearchParams(params).toString();
  const response = await fetch(url, {
    method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer', signal
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw failure(response.status === 429 ? 'rate' : payload?.code || 'temporary', {
      retryAfter: Number(response.headers.get('retry-after')),
      choices: payload?.choices
    });
  }
  if (payload?.ok !== true || !payload.data) throw failure('shape');
  return payload.data;
}

async function fetchItem(base, address, signal, choice) {
  const params = { url: address.url, format: 'clipboard' };
  if (choice) {
    params.variant = choice.variantId;
    if (choice.offerId) params.offer = choice.offerId;
  }
  const payload = await requestCatalog('/v1/product', params, signal, base);
  if (payload.app !== 'FigureTracker') throw failure('shape');
  let item;
  try { [item] = normalizeClipboardPayload(payload); }
  catch { throw failure('shape'); }
  for (const field of ['name', 'maker', 'brand', 'store']) item[field] = decodeCatalogText(item[field]);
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
  const raw = payload.items[0];
  const quote = address.source === 'orzgk' && Number.isFinite(raw.deposit) && /^[A-Z]{3}$/.test(raw.currency)
    ? { deposit: raw.deposit, balance: Number.isFinite(raw.balance) ? raw.balance : null, currency: raw.currency } : null;
  return { ...item, images: [...new Set(imageUrls)].slice(0, 32), imageUrl: '', img: '', sourceUrl: canonical.url, quote };
}

function renderChoices(target, choices, choose) {
  if (!Array.isArray(choices) || !choices.length || choices.length > 100) return false;
  const status = document.getElementById(fields[target].status);
  if (!status) return false;
  const box = document.createElement('div');
  box.id = `${target}CatalogChoices`;
  box.className = 'catalog-choices glass-section';
  const select = document.createElement('select');
  select.setAttribute('aria-label', t('catalog.selection'));
  select.add(new Option(t('catalog.selection'), '', true, true));
  select.options[0].disabled = true;
  choices.forEach((choice, i) => {
    if (!/^[\w:-]{1,200}$/.test(choice?.variantId ?? '') ||
        (choice.offerId && !/^[\w:-]{1,200}$/.test(choice.offerId))) return;
    const label = [choice.name, choice.paymentLabel, choice.sku,
      choice.price && `${choice.price.amount} ${choice.price.currency}`,
      choice.availability && t('catalog.stock.' + (['in_stock', 'preorder', 'unknown'].includes(choice.availability)
        ? choice.availability : 'out_of_stock'))].filter(Boolean).join(' · ');
    select.add(new Option(label || t('catalog.variantNumber', { number: i + 1 }), String(i)));
  });
  if (select.options.length < 2) return false;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn catalog-action';
  button.textContent = t('common.autofill');
  button.disabled = true;
  select.addEventListener('change', () => { button.disabled = !select.value; });
  button.addEventListener('click', () => choose(choices[Number(select.value)]));
  box.append(select, button);
  status.parentElement.after(box);
  select.focus();
  return true;
}

const messages = {
  blocked: 'catalog.storeBlocked', unsupported: 'catalog.unsupported', not_found: 'catalog.notFound',
  rate: 'catalog.rate', shape: 'catalog.badResponse', input: 'catalog.unsupportedLink'
};

export async function importCatalogLink(target, { clipboard, updateEurPreview } = {}, selection) {
  const config = fields[target];
  if (!config || requests.has(target)) return null;
  const input = document.getElementById(config.input);
  const pasted = input?.value.trim();
  document.getElementById(`${target}CatalogChoices`)?.remove();
  if (selection && pasted !== selection.pasted) {
    display(target, t('catalog.changedLink'));
    return null;
  }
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
    const item = await fetchItem(base, address, controller.signal, selection?.choice);
    if (requests.get(target) !== controller || controller.signal.aborted || !isMotionVisible(overlay)) return null;
    if (input.value.trim() !== pasted) {
      message = t('catalog.changedLink');
      return null;
    }
    const result = fillImportedForm(item, target, { keepShopUrl: true });
    if (selection?.choice) pickedOffers.set(target, { url: address.url,
      variantId: selection.choice.variantId, offerId: selection.choice.offerId });
    else pickedOffers.delete(target);
    if (target === 'main' && result.changed) updateEurPreview?.();
    message = t(result.kept ? 'catalog.kept' : result.changed ? 'catalog.loaded' : 'catalog.noChanges');
    if (item.quote) {
      const { deposit, balance, currency } = item.quote;
      message += ' ' + t('catalog.depositQuote', { deposit: `${deposit} ${currency}` });
      if (balance !== null) message += ' ' + t('catalog.balanceQuote', { balance: `${balance} ${currency}` });
    }
    return item;
  } catch (error) {
    const key = Object.hasOwn(messages, error?.code) ? messages[error.code] : null;
    if (timedOut) message = t('catalog.timeout');
    else if (!controller.signal.aborted && address.source === 'orzgk' && error?.code === 'selection' &&
      input.value.trim() === pasted && isMotionVisible(overlay) &&
      renderChoices(target, error.choices, choice => importCatalogLink(target, { clipboard, updateEurPreview }, { pasted, choice }))) {
      message = t('catalog.selection');
    }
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
