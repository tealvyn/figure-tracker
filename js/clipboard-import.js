// js/clipboard-import.js
import { formatReleaseDate, mergeTags, parseReleaseDateParts } from './product-meta.js';
import { isMotionVisible } from './animations.js';
import { addImportedMedia } from './media-manager.js';
import { t } from './i18n.js';

const FIGURE_TRACKER_APP = 'FigureTracker';

const MESSAGES = {
  emptyClipboard: '\u0411\u0443\u0444\u0435\u0440 \u043E\u0431\u043C\u0435\u043D\u0430 \u043F\u0443\u0441\u0442',
  noClipboardAccess: '\u0411\u0440\u0430\u0443\u0437\u0435\u0440 \u043D\u0435 \u0434\u0430\u043B \u0434\u043E\u0441\u0442\u0443\u043F \u043A \u0431\u0443\u0444\u0435\u0440\u0443 \u043E\u0431\u043C\u0435\u043D\u0430',
  notJson: '\u0412 \u0431\u0443\u0444\u0435\u0440\u0435 \u043D\u0435\u0442 JSON \u0434\u0430\u043D\u043D\u044B\u0445 \u0442\u043E\u0432\u0430\u0440\u0430',
  unknownFormat: '\u0424\u043E\u0440\u043C\u0430\u0442 \u0434\u0430\u043D\u043D\u044B\u0445 \u0442\u043E\u0432\u0430\u0440\u0430 \u043D\u0435 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u043D',
  success: '\u2705 \u0414\u0430\u043D\u043D\u044B\u0435 \u0442\u043E\u0432\u0430\u0440\u0430 \u0432\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u044B \u0432 \u0444\u043E\u0440\u043C\u0443',
  severalItems: '\u041D\u0430\u0439\u0434\u0435\u043D\u043E \u043D\u0435\u0441\u043A\u043E\u043B\u044C\u043A\u043E \u0442\u043E\u0432\u0430\u0440\u043E\u0432; \u0438\u0441\u043F\u043E\u043B\u044C\u0437\u043E\u0432\u0430\u043D \u043F\u0435\u0440\u0432\u044B\u0439'
};

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function clean(value) {
  return value == null ? '' : String(value).trim();
}

function firstValue(...values) {
  for (const value of values) {
    const text = clean(value);
    if (text) return text;
  }
  return '';
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function ensureTargetForm(target) {
  const fieldId = target === 'wish' ? 'wName' : 'fName';
  const overlayId = target === 'wish' ? 'wishFormOverlay' : 'formOverlay';
  const overlay = document.getElementById(overlayId);
  const isOpen = !overlay || isMotionVisible(overlay);
  if (document.getElementById(fieldId) && isOpen) return true;

  const opener = target === 'wish' ? window.openWishForm : window.openForm;
  if (typeof opener === 'function') {
    opener();
    await wait(50);
  }

  return Boolean(document.getElementById(fieldId));
}

function notify(message, deps = {}) {
  if (typeof deps.toast === 'function') deps.toast(message);
  else alert(message);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(MESSAGES.notJson);
  }
}

export async function readClipboardJson() {
  if (!navigator.clipboard?.readText) {
    throw new Error(MESSAGES.noClipboardAccess);
  }

  let text = '';
  try {
    text = await navigator.clipboard.readText();
  } catch {
    throw new Error(MESSAGES.noClipboardAccess);
  }

  if (!clean(text)) throw new Error(MESSAGES.emptyClipboard);
  return parseJson(text);
}

export function normalizeImportedItem(raw, payload = {}) {
  const item = isPlainObject(raw) ? raw : {};
  const releaseDate = firstValue(item.releaseDate, item.release, item.date);
  const parsed = parseReleaseDateParts(releaseDate);
  const month = firstValue(item.month, parsed.month);
  const year = firstValue(item.year, parsed.year);
  const maker = firstValue(item.maker, item.brand, item.manufacturer);
  const brand = firstValue(item.brand, item.maker, item.manufacturer);
  const images = Array.isArray(item.images) ? item.images : [];
  const imageUrl = firstValue(item.imageUrl, item.img, item.image, item.thumbnail, images[0]);
  const sourceUrl = firstValue(item.sourceUrl);
  const shopUrl = firstValue(item.shopUrl, item.url, item.pageUrl, payload.pageUrl, sourceUrl);

  return {
    name: firstValue(item.name, item.title, item.productName),
    price: firstValue(item.price, item.priceOriginal, item.amount),
    currency: firstValue(item.currency, payload.currency, 'JPY'),
    maker,
    brand,
    scale: firstValue(item.scale),
    month,
    year,
    releaseDate: formatReleaseDate(releaseDate),
    preorderStart: firstValue(item.preorderStart, item.preorderFrom),
    preorderEnd: firstValue(item.preorderEnd, item.preorderUntil),
    releaseStatus: firstValue(item.releaseStatus, item.status, 'unknown'),
    imageUrl,
    images,
    img: firstValue(item.img, item.imageUrl, item.image, item.thumbnail),
    sourceUrl,
    shopUrl,
    url: shopUrl,
    store: firstValue(item.store, item.shop, payload.sourceName),
    source: firstValue(item.source, payload.source),
    jan: firstValue(item.jan, item.ean, item.janCode),
    sku: firstValue(item.sku, item.code, item.productCode, item.itemCode),
    code: firstValue(item.code, item.sku, item.productCode, item.itemCode),
    tags: mergeTags([], item.tags || [])
  };
}

export function normalizeClipboardPayload(payload) {
  if (!isPlainObject(payload)) throw new Error(MESSAGES.unknownFormat);

  if (payload.app === FIGURE_TRACKER_APP && Array.isArray(payload.items)) {
    const items = payload.items.map(item => normalizeImportedItem(item, payload));
    if (!items.length) throw new Error(MESSAGES.unknownFormat);
    return items;
  }

  if (Array.isArray(payload.items)) {
    const items = payload.items.map(item => normalizeImportedItem(item, payload));
    if (!items.length) throw new Error(MESSAGES.unknownFormat);
    return items;
  }

  const looksLikeLegacy = ['name', 'price', 'brand', 'maker', 'month', 'year', 'img', 'imageUrl', 'url', 'releaseDate', 'jan', 'sku', 'code']
    .some(key => clean(payload[key]));
  if (looksLikeLegacy) return [normalizeImportedItem(payload, { ...payload, source: 'legacy', sourceName: 'Tampermonkey' })];

  throw new Error(MESSAGES.unknownFormat);
}

export function fillImportedForm(item, target, { keepShopUrl = false, confirmReplace = message => window.confirm(message) } = {}) {
  const wish = target === 'wish';
  const prefix = wish ? 'w' : 'f';
  const groups = [
    [['Name', item.name]], [['Store', item.store]], [['Maker', item.maker || item.brand]],
    [['Price', item.price], ['Currency', clean(item.price) && item.currency]],
    wish ? [['Date', item.releaseDate || [item.month, item.year].filter(Boolean).join(' ')]]
      : [['DateMonth', item.month], ['DateYear', item.year]],
    [['ShopUrl', !keepShopUrl && (item.shopUrl || item.url)]],
    [['Scale', item.scale]], [['Jan', item.jan]], [['Sku', item.sku || item.code]], [['PreorderStart', item.preorderStart]],
    [['PreorderEnd', item.preorderEnd]], [['ReleaseStatus', item.releaseStatus === 'unknown' ? '' : item.releaseStatus]],
    [['Source', item.source]], [['SourceUrl', item.sourceUrl]]
  ];
  const changes = groups.map(group => group.flatMap(([suffix, raw]) => {
    if (typeof raw !== 'string' && typeof raw !== 'number') return [];
    const field = document.getElementById(prefix + suffix);
    const value = clean(raw);
    if (!field || !value || clean(field.value) === value) return [];
    if (field.options && !Array.from(field.options).some(option => option.value === value)) return [];
    return [{ field, value, conflict: Boolean(clean(field.value)) && !(suffix === 'ReleaseStatus' && field.value === 'unknown') }];
  }));
  const conflicts = changes.flat().filter(change => change.conflict);
  const labels = [...new Set(conflicts.map(({ field }) =>
    clean(field.closest('.form-group')?.querySelector('.form-label')?.textContent) || field.id))];
  const replace = !conflicts.length || confirmReplace(t('catalog.replace', { fields: labels.join(', ') }));
  const updates = changes.filter(group => replace || !group.some(change => change.conflict)).flat();
  const tagField = document.getElementById(prefix + 'Tags');
  if (tagField && item.tags?.length) {
    const value = mergeTags(tagField.value, item.tags).join(', ');
    if (value !== tagField.value) updates.push({ field: tagField, value });
  }
  for (const { field, value } of updates) field.value = value;
  for (const { field } of updates) {
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const urls = [...new Set([...(item.images || []), item.imageUrl || item.img].filter(Boolean))];
  const addedMedia = urls.length > 0 && addImportedMedia(wish ? 'wishMedia' : 'figureMedia', urls);
  return { changed: Boolean(updates.length || addedMedia), kept: !replace };
}

export const fillMainFormFromImportedItem = item => fillImportedForm(item, 'main').changed;
export const fillWishFormFromImportedItem = item => fillImportedForm(item, 'wish').changed;

export async function grabFromClipboard(target = 'main', deps = {}) {
  try {
    const payload = await readClipboardJson();
    const items = normalizeClipboardPayload(payload);
    const item = items[0];
    if (!await ensureTargetForm(target)) {
      throw new Error(target === 'wish'
        ? '\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043E\u0442\u043A\u0440\u043E\u0439 \u0444\u043E\u0440\u043C\u0443 wishlist'
        : '\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043E\u0442\u043A\u0440\u043E\u0439 \u0444\u043E\u0440\u043C\u0443 \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u0438\u044F \u0437\u0430\u043A\u0430\u0437\u0430');
    }
    const result = fillImportedForm(item, target);
    if (target !== 'wish' && result.changed) deps.updateEurPreview?.();
    if (items.length > 1) notify(MESSAGES.severalItems, deps);
    notify(result.kept ? t('catalog.kept') : result.changed ? MESSAGES.success : t('catalog.noChanges'), deps);
    return item;
  } catch (error) {
    notify(error?.message || MESSAGES.unknownFormat, deps);
    return null;
  }
}
