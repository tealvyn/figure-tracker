import { state, appState, persist, getCountryProfileId } from './state.js';
import { requestCatalog } from './catalog-import.js';
import { catalogStores } from './catalog-sources.js';
import { getLang, t } from './i18n.js';
import { H } from './utils.js';
import { isCancelledStatus, isReceivedStatus } from './status.js';
import { itemTargets, itemTracks, offerChoices, selectOffers, writeOffers, recordMarketIssue,
  remindDeadline, normalizeOfferUrl, shippingTotal, effectivePrice } from './market-observations.js';

const categories = ['priceDown', 'priceUp', 'discount', 'inStock', 'postponed', 'deadline', 'reopened', 'unavailable'];
const pending = new WeakMap();
const requests = new Map();
const categoriesLabel = name => t(`market.notice.${name}`);
const itemFor = (type, id) => (type === 'wishlist' ? state.wishlist : state.items)?.find(item => String(item.id) === String(id));
const allItems = () => [
  ...(state.items ?? []).map(item => ({ item, type: 'collection' })),
  ...(state.wishlist ?? []).map(item => ({ item, type: 'wishlist' }))
];
let nextRequestAt = 0;
let blockedUntil = 0;
let queue = Promise.resolve();
let activeBatch = null;
let callbacks = {};
let centerMessage;

function fetchOffers(url) {
  if (requests.has(url)) return requests.get(url);
  const task = queue.then(async () => {
    if (Date.now() < blockedUntil) throw Object.assign(new Error('rate'), { code: 'rate' });
    const delay = nextRequestAt - Date.now();
    if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
    nextRequestAt = Date.now() + 4300;
    try {
      return offerChoices(url, await requestCatalog('/v1/product', { url }, AbortSignal.timeout(14000)));
    } catch (error) {
      if (error?.code === 'rate' && Number.isFinite(error.retryAfter)) {
        blockedUntil = Math.max(blockedUntil, Date.now() + Math.max(1, error.retryAfter) * 1000);
      }
      throw error;
    }
  });
  queue = task.catch(() => {});
  requests.set(url, task);
  task.then(() => requests.delete(url), () => requests.delete(url));
  return task;
}

function setPending(item, url, entry) {
  if (!pending.has(item)) pending.set(item, new Map());
  if (entry) pending.get(item).set(url, entry);
  else pending.get(item).delete(url);
}

const knownErrors = ['shape', 'variant', 'gtin', 'rate', 'blocked', 'unsupported', 'not_found', 'limit'];
const codeOf = error => knownErrors.includes(error?.code) ? error.code : 'network';
const failureLabel = code => t('market.error.' + (knownErrors.includes(code) ? code : 'network'));

function safePersist() {
  const status = document.getElementById('marketCenterStatus');
  try {
    persist();
    if (status) delete status.dataset.storageError;
    return true;
  } catch {
    if (!status?.dataset.storageError) callbacks.toast?.(t('market.storageError'));
    if (status) status.dataset.storageError = 'true';
    return false;
  }
}

function updateOwner(owner, url, choices, extra) {
  if (itemFor(owner.type, owner.item.id) !== owner.item || (!extra && !itemTargets(owner.item).includes(url))) return 'skipped';
  const { selected, choices: options } = selectOffers(owner.item, url, choices, { extra, hint: owner.item.marketTracking?.hint });
  if (options) {
    setPending(owner.item, url, { choices: options });
    return 'choice';
  }
  writeOffers(owner.item, selected);
  setPending(owner.item, url, null);
  return 'updated';
}

async function checkJobs(jobs, { extra = false, signal, progress } = {}) {
  const summary = { updated: 0, choice: 0, error: 0, skipped: 0, total: jobs.size, done: 0, stopped: false, lastError: null };
  for (const [url, owners] of jobs) {
    if (signal?.aborted || summary.stopped) break;
    owners.forEach(({ item }) => setPending(item, url, { busy: true }));
    refresh();
    try {
      const choices = await fetchOffers(url);
      if (signal?.aborted) break;
      for (const owner of owners) {
        try { summary[updateOwner(owner, url, choices, extra)]++; }
        catch (error) {
          const code = codeOf(error);
          if (!extra && itemFor(owner.type, owner.item.id) === owner.item) recordMarketIssue(owner.item, url, code);
          setPending(owner.item, url, { error: code });
          summary.error++;
          summary.lastError = code;
        }
      }
    } catch (error) {
      const code = codeOf(error);
      if (signal?.aborted) break;
      for (const { type, item } of owners) {
        if (!extra && code !== 'rate' && itemFor(type, item.id) === item) recordMarketIssue(item, url, code);
        setPending(item, url, { error: code });
        summary.error++;
      }
      summary.lastError = code;
      if (code === 'rate') summary.stopped = true;
    } finally {
      for (const { item } of owners) {
        if (pending.get(item)?.get(url)?.busy) setPending(item, url, null);
      }
      if (!safePersist()) summary.stopped = true;
      summary.done++;
      progress?.(summary);
      refresh();
    }
  }
  return summary;
}

const dateLabel = value => value ? new Date(value).toLocaleDateString(getLang(), { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
const formatMoney = value => value && Number.isFinite(value.amount) && /^[A-Z]{3}$/.test(value.currency ?? '')
  ? new Intl.NumberFormat(getLang(), { style: 'currency', currency: value.currency }).format(value.amount) : '—';
const availabilityLabel = value => typeof value === 'string' && /^[a-z_]+$/.test(value) ? t(`market.stock.${value}`) : '—';
const valueLabel = (value, field) => value?.currency ? formatMoney(value)
  : value?.value || (field === 'availability' ? availabilityLabel(value) : typeof value === 'string' ? t(`market.stock.${value}`) : '—');
const labelStore = source => catalogStores[source]?.label ?? '';
const fieldLabel = name => t(`market.field.${name}`);
const timeLabel = value => value ? new Date(value).toLocaleString(getLang(), { dateStyle: 'medium', timeStyle: 'short' }) : '—';

function chart(track) {
  const latest = effectivePrice(track.facts);
  if (!latest) return '';
  const key = track.facts.fullPrice ? 'fullPrice' : 'price';
  const values = track.priceHistory.filter(event => event.field === key && event.value.currency === latest.currency);
  const points = [
    ...(track.firstPrice?.field === key && track.firstPrice?.value?.currency === latest.currency ? [track.firstPrice] : []),
    ...values.map(({ observedAt, value }) => ({ date: observedAt, value }))
  ].slice(-24);
  if (points.length < 2) return '';
  const top = Math.max(...points.map(point => point.value.amount), 1);
  return `<figure class="market-chart"><figcaption>${H(t('market.chart'))} · ${H(latest.currency)}</figcaption>
    <ol>${points.map(point => {
      const label = `${dateLabel(point.date)} · ${formatMoney(point.value)}`;
      return `<li title="${H(label)}"><span class="market-chart-bar" style="--level:${Math.max(3, 100 * point.value.amount / top)}%"></span><span class="catalog-sr-only">${H(label)}</span></li>`;
    }).join('')}</ol></figure>`;
}

function renderOffer(track) {
  const { price, shipping, vat, total } = shippingTotal(track, getCountryProfileId());
  const discount = track.current?.includes('discount') && track.facts.discount?.amount > 0;
  const data = [
    ['price', formatMoney(price), track.facts.fullPrice ? 'fullPrice' : 'price'],
    ['shipping', formatMoney(shipping), 'shippingFinland'],
    ['vat', vat === true ? t('market.vatIncluded') : vat === false ? t('market.vatExtra') : '—', 'vatIncluded'],
    ['total', formatMoney(total)], ['deposit', formatMoney(track.facts.deposit), 'deposit'],
    ['balance', formatMoney(track.facts.balance), 'balance'],
    ['availability', availabilityLabel(track.facts.availability), 'availability'],
    ['release', (track.schedule.rereleaseOn ?? track.schedule.release)?.value || '—', track.schedule.rereleaseOn ? 'rereleaseOn' : 'release'],
    ['preorderEnd', track.facts.preorderEnd?.value || '—', 'preorderEnd'],
    ...(discount ? [['discount', formatMoney(track.facts.discount)]] : [])
  ];
  const history = [...track.priceHistory, ...track.releaseHistory, ...track.availabilityHistory]
    .sort((a, b) => b.observedAt.localeCompare(a.observedAt));
  return `<article class="market-offer glass-section">
    <h4><a href="${H(track.url)}" target="_blank" rel="noopener noreferrer">${H(labelStore(track.source))}</a>${track.label ? ' · ' + H(track.label) : ''}</h4>
    <p class="market-meta">${H(t('market.checked', { date: timeLabel(track.checkedAt) }))}</p>
    <dl class="market-facts">${data.map(([field, value, current]) => `<div><dt>${H(fieldLabel(field))}</dt><dd>${H(value)}
      ${value !== '—' && current && !track.current?.includes(current) ? `<small>${H(t('market.lastKnown'))}</small>` : ''}</dd></div>`).join('')}</dl>
    ${chart(track)}
    <details class="market-history"><summary>${H(t('market.history'))} (${history.length})</summary>
    ${history.length ? `<ul>${history.map(event => `<li><time datetime="${H(event.observedAt)}">${H(timeLabel(event.observedAt))}</time>
      · ${H(fieldLabel(event.field))} · ${H(valueLabel(event.previousValue, event.field))} → ${H(valueLabel(event.value, event.field))}
      <small>${H(labelStore(event.source.source))} · ${H(event.source.evidence)}</small></li>`).join('')}</ul>`
      : `<p>${H(t('market.noChanges'))}</p>`}</details></article>`;
}

function renderPending(item) {
  const entries = pending.get(item) ?? new Map();
  const issues = item.marketTracking?.issues ?? {};
  const urls = [...new Set([...Object.keys(issues), ...entries.keys()])];
  return urls.map(url => {
    const source = normalizeOfferUrl(url)?.source;
    if (!source) return '';
    const entry = entries.get(url);
    if (entry?.busy) return `<p>${H(labelStore(source))} · ${H(t('market.checking'))}</p>`;
    if (entry?.choices) return `<label class="market-choice">${H(t('market.choose', { store: labelStore(source) }))}
      <select aria-label="${H(t('catalog.selection'))}" data-market-choice="${H(url)}"><option value="">${H(t('catalog.selection'))}</option>
      ${entry.choices.map((choice, index) => {
        const label = [choice.label, formatMoney(effectivePrice(choice.facts) ?? choice.facts.deposit), availabilityLabel(choice.facts.availability)].filter(Boolean);
        return `<option value="${index}">${H(label.join(' · '))}</option>`;
      }).join('')}</select><button type="button" class="btn catalog-action" data-market-action="choose" data-url="${H(url)}">${H(t('market.confirm'))}</button></label>`;
    const error = entry?.error ?? issues[url]?.code;
    return error ? `<p>${H(labelStore(source))} · ${H(failureLabel(error))}</p>` : '';
  }).join('');
}

export function mountMarketDetail(type, id) {
  const root = document.getElementById('marketDetail');
  if (!root) return;
  root.dataset.ownerType = type;
  root.dataset.ownerId = id;
  renderMarketDetail();
}

function renderMarketDetail() {
  const root = document.getElementById('marketDetail');
  const owner = itemFor(root?.dataset.ownerType, root?.dataset.ownerId);
  if (!root || !owner) return;
  const hasTargets = itemTargets(owner).length > 0;
  const busy = [...(pending.get(owner)?.values() ?? [])].some(entry => entry.busy);
  const pendingHtml = renderPending(owner);
  const linkField = document.getElementById('marketOfferUrl');
  const link = linkField?.value ?? '';
  const offers = itemTracks(owner);
  const focused = document.activeElement?.id === 'marketOfferUrl';
  const openHistory = [...root.querySelectorAll('.market-history')].map(entry => entry.open);
  root.innerHTML = `<h3>${H(t('market.detail'))}</h3>
    <button class="btn catalog-action" type="button" data-market-action="check" ${!hasTargets || busy ? 'disabled' : ''}>${H(t('market.check'))}</button>
    <div role="status">${pendingHtml || (!hasTargets ? H(t('market.noUrl')) : '')}</div>
    ${owner.expectedReceipt ? `<p class="market-meta">${H(t('market.expected'))} · ${H(owner.expectedReceipt)}</p>` : ''}
    ${offers.map(renderOffer).join('')}
    <label class="market-link" for="marketOfferUrl">${H(t('market.linkOffer'))}</label>
    <div class="catalog-query"><input id="marketOfferUrl" type="url" inputmode="url" placeholder="https://…" value="${H(link)}">
      <button class="btn catalog-action" type="button" data-market-action="link" ${busy ? 'disabled' : ''}>${H(t('market.addOffer'))}</button></div>`;
  if (focused) document.getElementById('marketOfferUrl')?.focus({ preventScroll: true });
  root.querySelectorAll('.market-history').forEach((entry, index) => { if (openHistory[index]) entry.open = true; });
}

const enabled = category => state.settings?.marketNotifications?.[category] !== false;
function getNotices() {
  return allItems().flatMap(({ item, type }) => [
    ...itemTracks(item).flatMap(track => track.notices.map(entry => ({ item, type, entry, source: track.source }))),
    ...Object.entries(item.marketTracking?.issues ?? {}).map(([url, entry]) => ({
      item, type, entry, source: normalizeOfferUrl(url)?.source
    }))
  ]).filter(({ entry }) => categories.includes(entry?.category) && enabled(entry.category))
    .sort((a, b) => b.entry.date.localeCompare(a.entry.date));
}

function addDueNotices() {
  let changed = false;
  for (const { item } of allItems()) {
    if (!Array.isArray(item.marketTracking?.offers)) continue;
    for (const [index, track] of item.marketTracking.offers.entries()) {
      if (!Array.isArray(track?.notices)) continue;
      const next = remindDeadline(track, Date.now());
      if (next !== track) {
        item.marketTracking.offers[index] = next;
        changed = true;
      }
    }
  }
  if (changed) safePersist();
  return changed;
}

function monthFor(change) {
  const value = change?.value;
  return ['day', 'month'].includes(value?.precision) ? value.value.slice(0, 7) : '';
}

function noticeText(entry) {
  if (entry.code) return failureLabel(entry.code);
  const { previousValue, value } = entry.change ?? {};
  const field = ['inStock', 'reopened'].includes(entry.category) ? 'availability' : '';
  return [previousValue ? valueLabel(previousValue, field) : '', value ? valueLabel(value, field) : ''].filter(Boolean).join(' → ');
}

function isPlanningAvailable(item, type) {
  return type === 'collection' && !isCancelledStatus(item?.status) && !isReceivedStatus(item?.status);
}

export function renderMarketCenter({ onlyIfChanged = false } = {}) {
  if (!addDueNotices() && onlyIfChanged) return;
  const notices = getNotices();
  const unread = notices.filter(({ entry }) => !entry.read).length;
  for (const id of ['marketBadge', 'marketMenuBadge']) {
    const badge = document.getElementById(id);
    if (badge) { badge.textContent = unread ? String(unread) : ''; badge.hidden = !unread; }
  }
  const root = document.getElementById('marketNotices');
  if (!root || appState.currentTab !== 'market') return;
  const result = document.getElementById('marketCenterStatus');
  const jobs = centerMessage;
  result.textContent = result.dataset.storageError ? t('market.storageError') : jobs ? t('market.progress', jobs) +
    (jobs.lastError === 'rate' ? ' ' + failureLabel('rate') : '') : '';
  result.hidden = !result.textContent;
  const check = document.getElementById('marketCheckAll');
  check.disabled = Boolean(activeBatch);
  document.getElementById('marketStop').hidden = !activeBatch;
  document.getElementById('marketMarkAll').disabled = !unread;
  document.getElementById('marketCategories').innerHTML = categories.map(category => `<label><input type="checkbox" value="${category}" ${enabled(category) ? 'checked' : ''}> ${H(categoriesLabel(category))}</label>`).join('');
  root.innerHTML = notices.length ? notices.map(({ item, type, entry, source }, index) => {
    const month = monthFor(entry.change);
    const plan = entry.category === 'postponed' && month && isPlanningAvailable(item, type);
    return `<article class="market-notice glass-panel liquid-glass-card" ${entry.read ? '' : 'data-unread'}>
      <p class="market-meta">${H(dateLabel(entry.date))} · ${H(labelStore(source))}</p>
      <h3>${H(categoriesLabel(entry.category))}</h3><button class="market-item-link" data-market-notice="${index}" data-notice-action="open">${H(item.name || '—')}</button>
      <p>${H(noticeText(entry))}</p>
      ${!entry.read ? `<button class="btn catalog-action" data-market-notice="${index}" data-notice-action="read">${H(t('market.read'))}</button>` : ''}
      ${plan ? `<label class="market-choice">${H(t('market.expected'))}<input type="month" value="${H(month)}">
        <button class="btn catalog-action" data-market-notice="${index}" data-notice-action="plan">${H(t('market.updateForecast'))}</button></label>` : ''}
    </article>`;
  }).join('') : `<p>${H(t('market.noNotices'))}</p>`;
}

function refresh() {
  const owner = appState.entityDetail;
  const root = document.getElementById('marketDetail');
  if (owner && root && String(owner.id) === root.dataset.ownerId && owner.type === root.dataset.ownerType) renderMarketDetail();
  renderMarketCenter();
}

function jobsFor(owners, skipRecent = false) {
  const jobs = new Map();
  for (const owner of owners) {
    for (const url of itemTargets(owner.item)) {
      if (skipRecent && itemTracks(owner.item).some(track => track.url === url &&
        Date.now() - Date.parse(track.checkedAt) < 15 * 60_000)) continue;
      if (!jobs.has(url)) jobs.set(url, []);
      jobs.get(url).push(owner);
    }
  }
  return jobs;
}

export function initMarketTracking(handlers) {
  callbacks = handlers;
  document.getElementById('marketDetail')?.addEventListener('click', async event => {
    const button = event.target.closest('button[data-market-action]');
    if (!button) return;
    const root = event.currentTarget;
    const type = root.dataset.ownerType;
    const item = itemFor(type, root.dataset.ownerId);
    if (!item) return;
    if (button.dataset.marketAction === 'check') await checkJobs(jobsFor([{ type, item }]));
    if (button.dataset.marketAction === 'link') {
      const address = normalizeOfferUrl(document.getElementById('marketOfferUrl').value.trim());
      if (address) await checkJobs(new Map([[address.url, [{ type, item }]]]), { extra: true });
      else callbacks.toast(t('market.noUrl'));
    }
    if (button.dataset.marketAction === 'choose') {
      const select = button.parentElement.querySelector('select');
      const url = button.dataset.url;
      const chosen = select.value && pending.get(item)?.get(url)?.choices?.[Number(select.value)];
      if (!chosen) return;
      try {
        writeOffers(item, [chosen]);
        setPending(item, url, null);
        safePersist();
      } catch (error) { setPending(item, url, { error: codeOf(error) }); }
      refresh();
    }
  });
  document.getElementById('marketCheckAll')?.addEventListener('click', async () => {
    if (activeBatch) return;
    activeBatch = new AbortController();
    const jobs = jobsFor(allItems(), true);
    centerMessage = { done: 0, total: jobs.size, updated: 0, choice: 0, error: 0 };
    renderMarketCenter();
    try {
      centerMessage = await checkJobs(jobs, { signal: activeBatch.signal, progress: result => { centerMessage = result; } });
    } finally {
      activeBatch = null;
      renderMarketCenter();
    }
  });
  document.getElementById('marketStop')?.addEventListener('click', () => activeBatch?.abort());
  document.getElementById('marketMarkAll')?.addEventListener('click', () => {
    for (const { entry } of getNotices()) entry.read = true;
    safePersist();
    renderMarketCenter();
  });
  document.getElementById('marketCategories')?.addEventListener('change', event => {
    const key = event.target.value;
    if (!categories.includes(key)) return;
    state.settings.marketNotifications = { ...state.settings.marketNotifications, [key]: event.target.checked };
    safePersist();
    renderMarketCenter();
  });
  document.getElementById('marketNotices')?.addEventListener('click', event => {
    const button = event.target.closest('button[data-market-notice]');
    if (!button) return;
    const notice = getNotices()[Number(button.dataset.marketNotice)];
    if (!notice) return;
    const { type, item, entry } = notice;
    const action = button.dataset.noticeAction;
    if (action === 'plan') {
      const month = button.parentElement.querySelector('input').value;
      if (!isPlanningAvailable(item, type) || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) ||
          !window.confirm(t('market.confirmForecast', { month }))) return;
      item.expectedReceipt = month;
      callbacks.toast(t('market.forecastSaved'));
    }
    entry.read = true;
    safePersist();
    if (action === 'open') callbacks.openDetail(type, item.id);
    renderMarketCenter();
  });
  window.addEventListener('fct:language-change', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderMarketCenter(); });
  renderMarketCenter();
}
