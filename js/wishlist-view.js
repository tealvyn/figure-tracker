// js/wishlist-view.js
import { state, appState, persist, toEur, buildChangeHistoryComments, appendSystemHistoryComments, getDefaultCurrency, getDisplayCurrency } from './state.js';
import { H, iconMarkup, wrappedEur, uuid } from './utils.js';
import { toast } from './notifications.js';
import { applyI18n, t } from './i18n.js';
import { buildSearchText, formatReleaseDate, mergeTags, normalizeProductMeta } from './product-meta.js';
import { renderMediaTag } from './media-storage.js';
import { mediaManager } from './media-manager.js';
import { itemMediaEntries, itemMediaFields } from './item-media.js';
import { revealCards, setMotionVisible } from './animations.js';
import { catalogOfferHint } from './catalog-import.js';

const formMotion = { panel: '.form-panel', focus: '.form-panel' };
const CURRENCY_OPTIONS = ['EUR', 'USD', 'JPY', 'UAH'];

function refreshWishCurrencyOptions(selectedValue) {
  const select = document.getElementById('wCurrency');
  if (!select) return;
  const current = selectedValue || select.value || getDefaultCurrency();
  select.innerHTML = CURRENCY_OPTIONS.map(currency => `<option value="${H(currency)}">${H(currency)}</option>`).join('');
  select.value = CURRENCY_OPTIONS.includes(current) ? current : getDefaultCurrency();
}

function priorityLabel(priority) {
  const labels = {
    high: t('wishlist.definitelyWant'),
    mid: t('wishlist.want'),
    low: t('wishlist.ifCheap')
  };
  return labels[priority] || labels.mid;
}

function syncWishlistGlobalTags() {
  window.invalidateTagsCache?.();
  state.settings = state.settings || {};
  state.settings.tags = mergeTags(
    state.settings.tags || state.tags || [],
    (state.items || []).flatMap(item => item.tags || []),
    (state.wishlist || []).flatMap(item => item.tags || [])
  );
}

function matchesWishlistGlobalSearch(wish) {
  const words = String(state.search?.global || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const searchText = wish?._searchText || buildSearchText(wish);
  return words.every(word => searchText.includes(word));
}

export function updateWishlistBadge() {
  const badge = document.getElementById('wishlistCount');
  if (!badge) return;
  const count = (state.wishlist || []).length;
  badge.hidden = !count;
  if (badge.textContent !== String(count)) badge.textContent = String(count);
}

export function openWishForm() {
  appState.editingWishId = null;
  clearWishForm();
  setMotionVisible(document.getElementById('wishFormOverlay'), true, formMotion);
  window.renderTagSuggestions?.();
  applyI18n();
}

export function closeWishForm() {
  const wishOverlay = document.getElementById('wishFormOverlay');
  mediaManager('wishMedia')?.clear();
  window.stopMedia?.(wishOverlay, { resetSrc: false });
  setMotionVisible(wishOverlay, false, formMotion);
  appState.editingWishId = null;
}

export function clearWishForm() {
  mediaManager('wishMedia')?.clear();
  refreshWishCurrencyOptions();
  ['wName', 'wStore', 'wMaker', 'wPrice', 'wDate', 'wShopUrl', 'wNotes', 'wJan', 'wSku', 'wPreorderStart', 'wPreorderEnd', 'wSource', 'wSourceUrl', 'wTags'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  document.getElementById('wCurrency').value = getDefaultCurrency();
  document.getElementById('wPriority').value = 'mid';
  if (document.getElementById('wReleaseStatus')) document.getElementById('wReleaseStatus').value = 'unknown';
  document.getElementById('wishFormTitle').dataset.i18n = 'wish.formTitle';
  document.getElementById('wishFormTitle').textContent = t('wish.formTitle');
}

export function saveWish() {
  const name = document.getElementById('wName').value.trim();
  if (!name) { alert(t('alert.wishNameRequired')); return; }
  const existingWish = (state.wishlist || []).find(w => w.id === appState.editingWishId);
  const manager = mediaManager('wishMedia');
  const mediaFields = manager ? manager.fields() : itemMediaFields(itemMediaEntries(existingWish).map(entry => entry.media));
  if (!mediaFields) return;
  const wish = normalizeProductMeta({
    id: appState.editingWishId || uuid(),
    name,
    store: document.getElementById('wStore').value.trim(),
    manufacturer: document.getElementById('wMaker').value.trim(),
    priceOriginal: parseFloat(document.getElementById('wPrice').value) || 0,
    currency: document.getElementById('wCurrency').value,
    releaseDate: formatReleaseDate(document.getElementById('wDate').value.trim()),
    ...mediaFields,
    shopUrl: document.getElementById('wShopUrl').value.trim(),
    jan: document.getElementById('wJan')?.value.trim() || '',
    sku: document.getElementById('wSku')?.value.trim() || '',
    code: document.getElementById('wSku')?.value.trim() || '',
    preorderStart: document.getElementById('wPreorderStart')?.value.trim() || '',
    preorderEnd: document.getElementById('wPreorderEnd')?.value.trim() || '',
    releaseStatus: document.getElementById('wReleaseStatus')?.value || 'unknown',
    source: document.getElementById('wSource')?.value.trim() || '',
    sourceUrl: document.getElementById('wSourceUrl')?.value.trim() || '',
    notes: document.getElementById('wNotes').value.trim(),
    priority: document.getElementById('wPriority').value,
    tags: (document.getElementById('wTags')?.value || '').split(',').map(t => t.trim()).filter(Boolean),
    comments: appState.editingWishId ? appendSystemHistoryComments([...(existingWish?.comments || [])], buildChangeHistoryComments(existingWish, {
      store: document.getElementById('wStore').value.trim(),
      priceOriginal: parseFloat(document.getElementById('wPrice').value) || 0,
      currency: document.getElementById('wCurrency').value,
      releaseDate: formatReleaseDate(document.getElementById('wDate').value.trim()),
      shopUrl: document.getElementById('wShopUrl').value.trim()
    })) : [],
    tasks: appState.editingWishId ? (existingWish?.tasks || []) : [],
    createdAt: appState.editingWishId ? (state.wishlist?.find(w => w.id === appState.editingWishId)?.createdAt || Date.now()) : Date.now()
  });
  if (existingWish?.marketTracking) wish.marketTracking = existingWish.marketTracking;
  const offerHint = catalogOfferHint('wish', wish.shopUrl);
  if (offerHint) wish.marketTracking = { ...wish.marketTracking, hint: offerHint };
  if (!state.wishlist) state.wishlist = [];
  if (appState.editingWishId) {
    const idx = state.wishlist.findIndex(w => w.id === appState.editingWishId);
    if (idx >= 0) state.wishlist[idx] = wish;
    else state.wishlist.push(wish);
  } else {
    state.wishlist.push(wish);
  }
  const wasEditingWish = Boolean(appState.editingWishId);
  syncWishlistGlobalTags();
  manager?.cacheCommittedMedia();
  closeWishForm();
  persist();
  renderWishlist();
  updateWishlistBadge();
  toast(wasEditingWish ? t('toast.saved') : t('wishlist.added'));
}

export function deleteWish(id) {
  if (!confirm(t('confirm.deleteWish'))) return;
  window.createLocalBackup?.('before-delete-wish', true);
  state.wishlist = state.wishlist.filter(w => w.id !== id);
  syncWishlistGlobalTags();
  persist();
  renderWishlist();
  updateWishlistBadge();
  toast(t('toast.deleted'));
}

export function editWish(id) {
  const rawWish = (state.wishlist || []).find(x => x.id === id);
  if (!rawWish) return;
  refreshWishCurrencyOptions(rawWish.currency || getDefaultCurrency());
  const w = normalizeProductMeta(rawWish);
  appState.editingWishId = id;
  document.getElementById('wName').value = w.name || '';
  document.getElementById('wStore').value = w.store || '';
  document.getElementById('wMaker').value = w.manufacturer || '';
  document.getElementById('wPrice').value = w.priceOriginal || '';
  document.getElementById('wCurrency').value = w.currency || getDefaultCurrency();
  document.getElementById('wDate').value = w.releaseDate || '';
  mediaManager('wishMedia')?.load(itemMediaEntries(rawWish).map(entry => entry.media));
  document.getElementById('wShopUrl').value = w.shopUrl || '';
  document.getElementById('wNotes').value = w.notes || '';
  document.getElementById('wPriority').value = w.priority || 'mid';
  document.getElementById('wJan').value = w.jan || '';
  document.getElementById('wSku').value = w.sku || w.code || '';
  document.getElementById('wPreorderStart').value = w.preorderStart || '';
  document.getElementById('wPreorderEnd').value = w.preorderEnd || '';
  document.getElementById('wReleaseStatus').value = w.releaseStatus || 'unknown';
  document.getElementById('wSource').value = w.source || '';
  document.getElementById('wSourceUrl').value = w.sourceUrl || '';
  document.getElementById('wTags').value = (w.tags || []).join(', ');
  document.getElementById('wishFormTitle').dataset.i18n = 'wish.editTitle';
  document.getElementById('wishFormTitle').textContent = t('wish.editTitle');
  window.renderTagSuggestions?.();
  setMotionVisible(document.getElementById('wishFormOverlay'), true, formMotion);
}

export function renderWishlist() {
  const allWishes = state.wishlist || [];
  const pf = document.getElementById('wishPriorityFilter')?.value || '';
  const wishes = allWishes.filter(w => {
    if (pf && w.priority !== pf) return false;
    return matchesWishlistGlobalSearch(w);
  });
  updateWishlistBadge();
  const stats = document.getElementById('wishStats');
  if (stats) {
    const counts = allWishes.reduce((acc, w) => {
      acc[w.priority || 'mid'] = (acc[w.priority || 'mid'] || 0) + 1;
      return acc;
    }, { high: 0, mid: 0, low: 0 });
    const estimated = allWishes.reduce((sum, w) => sum + toEur(w.priceOriginal || 0, w.currency || 'EUR'), 0);
    stats.innerHTML = `
      <div class="wish-stat glass-panel liquid-glass-card rounded-2xl p-3"><span>${t('wishlist.total')}</span><strong>${allWishes.length}</strong></div>
      <div class="wish-stat high glass-panel liquid-glass-card rounded-2xl p-3"><span>${t('wishlist.definitelyWant')}</span><strong>${counts.high || 0}</strong></div>
      <div class="wish-stat mid glass-panel liquid-glass-card rounded-2xl p-3"><span>${t('wishlist.want')}</span><strong>${counts.mid || 0}</strong></div>
      <div class="wish-stat low glass-panel liquid-glass-card rounded-2xl p-3"><span>${t('wishlist.ifCheap')}</span><strong>${counts.low || 0}</strong></div>
      <div class="wish-stat total glass-panel liquid-glass-card rounded-2xl p-3"><span>${t('wishlist.estimate')}</span><strong>${wrappedEur(estimated)}</strong></div>`;
  }
  const grid = document.getElementById('wishGrid');
  if (!grid) return;
  if (!wishes.length) {
    const isFiltered = allWishes.length > 0;
    grid.innerHTML = `<div style="color:var(--muted);padding:40px 0;grid-column:1/-1;text-align:center;">
      ${isFiltered ? `Ничего не найдено по текущим фильтрам.<br><br><button type="button" class="btn btn-sm" onclick="window.resetAllFilters?.()">Сбросить фильтры</button>` : t('wishlist.empty')}
    </div>`;
    return;
  }
  grid.innerHTML = wishes.map(w => {
    const wish = normalizeProductMeta(w);
    const cover = renderMediaTag(itemMediaEntries(wish)[0]?.media, 'wish-img', wish.name);
    const currency = wish.currency || 'EUR';
    const priceEur = toEur(wish.priceOriginal || 0, currency);
    const original = currency === getDisplayCurrency() ? '' : `<small>${H(wish.priceOriginal)} ${H(currency)}</small>`;
    const seller = [wish.store, wish.manufacturer].filter(Boolean).join(' · ');
    const tags = (wish.tags || []).slice(0, 3);
    const extraTags = wish.tags.length - tags.length;
    return `<div class="wish-card glass-panel animate-in liquid-glass-card rounded-2xl overflow-hidden p-3.5" data-motion-card="${H(wish.id)}" data-shared-type="wishlist" data-shared-id="${H(wish.id)}" data-shared-source="wishlist" onclick="if(window.isCardOpenBlocked?.(event))return;openEntityDetail('wishlist','${H(wish.id)}',this)">
      <div class="wish-img" data-card-media${cover ? '' : ' data-missing-cover aria-hidden="true"'}>${cover}</div>
      <div class="wish-body">
        <div class="wish-name" title="${H(wish.name)}">${H(wish.name)}</div>
        ${seller ? `<div class="wish-meta">${H(seller)}</div>` : ''}
        ${wish.priceOriginal ? `<div class="wish-meta wish-money">${wrappedEur(priceEur)}${original}</div>` : ''}
        ${wish.releaseDate ? `<div class="wish-meta">${t('wishlist.release')}: ${H(wish.releaseDate)}</div>` : ''}
        ${tags.length ? `<div class="tags">${tags.map(tag => `<span class="tag">${H(tag)}</span>`).join('')}${extraTags ? `<span class="tag" title="${H(wish.tags.slice(3).join(', '))}">+${extraTags}</span>` : ''}</div>` : ''}
        <div class="wish-card-footer">
          <div class="wish-card-status">
            <span class="wish-priority" data-priority="${H(wish.priority || 'mid')}">${iconMarkup('star')}${H(priorityLabel(wish.priority))}</span>
            ${wish.releaseStatus !== 'unknown' ? `<span class="wish-release-status">${H(t('productMeta.release.' + wish.releaseStatus))}</span>` : ''}
          </div>
          <button type="button" class="wish-card-details" aria-label="${H(t('catalog.details'))} · ${H(wish.name)}" title="${H(t('catalog.details'))}"
            onclick="event.stopPropagation();openEntityDetail('wishlist',this.closest('.wish-card').dataset.sharedId,this.closest('.wish-card'))">${iconMarkup('ellipsis')}</button>
        </div>
      </div>
    </div>`;
  }).join('');
  revealCards(grid);
}

export function openWishModal(id) {
  return window.openEntityDetail?.('wishlist', id);
}

if (typeof window !== 'undefined') {
  window.openWishModal = openWishModal;
}
