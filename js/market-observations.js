import { catalogProductAddress, catalogStores } from './catalog-sources.js';
import { confirmedGtin, compatibleCatalogVariants } from './catalog-search.js';
import { appendCatalogChanges, dateValue, moneyValue, priceFields, releaseFields } from './catalog-history.js';

const stock = ['announced', 'preorder', 'preorder_closed', 'in_stock', 'out_of_stock', 'sold_out', 'backorder', 'discontinued'];
const releaseStatuses = ['announced', 'scheduled', 'released', 'delayed', 'cancelled'];
const text = (value, max = 200) => typeof value === 'string' && value.length <= max ? value : null;
const fields = [...priceFields, 'discount', 'preorderEnd', 'availability', 'shippingFinland', 'vatIncluded'];
const trackLimit = 12;
const monthPattern = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const dayPattern = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
const millis = value => typeof value === 'string' ? Date.parse(value) : NaN;
const marketError = code => Object.assign(new Error(code), { code });
export const normalizeOfferUrl = value => {
  const parsed = catalogProductAddress(value);
  return parsed && catalogStores[parsed.source].live ? parsed : null;
};

export function itemTracks(item) {
  return Array.isArray(item?.marketTracking?.offers) ? item.marketTracking.offers.filter(track =>
    normalizeOfferUrl(track?.url) && typeof track.offerId === 'string' && Array.isArray(track.notices)) : [];
}

export function itemTargets(item) {
  const primary = normalizeOfferUrl(item?.shopUrl) ?? normalizeOfferUrl(item?.sourceUrl);
  const tracked = itemTracks(item).map(({ url }) => url);
  return [...new Set([primary?.url, ...tracked].filter(Boolean))];
}

function money(value) {
  return Number.isFinite(value?.amount) && value.amount >= 0 && /^[A-Z]{3}$/.test(value.currency)
    ? { amount: value.amount, currency: value.currency } : null;
}

function partialDate(value) {
  const pattern = { year: /^\d{4}$/, quarter: /^\d{4}-Q[1-4]$/, month: monthPattern, day: dayPattern }[value?.precision];
  if (!pattern?.test?.(value.value)) return null;
  if (value.precision === 'day' && (!Number.isFinite(millis(value.value)) ||
      new Date(value.value).toISOString().slice(0, 10) !== value.value)) return null;
  return { value: value.value, precision: value.precision,
    qualifier: ['early', 'mid', 'late'].includes(value.qualifier) ? value.qualifier : null,
    raw: text(value.raw, 120) || value.value };
}

function cleanValue(field, value) {
  if (priceFields.includes(field)) return money(value);
  if (field === 'discount') return money(value?.amount);
  if (field === 'shippingFinland') {
    const rate = value?.country === 'FI' && value.available === true && money(value.rate);
    return rate ? { country: 'FI', available: true, rate } : null;
  }
  if (field === 'availability') return stock.includes(value) ? value : null;
  if (field === 'releaseStatus') return releaseStatuses.includes(value) ? value : null;
  if (field === 'vatIncluded') return typeof value === 'boolean' ? value : null;
  return partialDate(value);
}

function project(product, collection, index, allowed, provenance) {
  const record = product[collection][index];
  const output = { id: record.id };
  for (const field of allowed) {
    const value = cleanValue(field, record[field]);
    const meta = product.provenance?.[`/${collection}/${index}/${field}`];
    if (value === null || meta?.source !== product.source || !/^[a-z]{2}$/.test(meta.locale) ||
        catalogProductAddress(meta.url)?.url !== catalogProductAddress(product.url)?.url ||
        !text(meta.evidence, 500) || !['url', 'html', 'json', 'json-ld', 'manual'].includes(meta.method)) continue;
    output[field] = value;
    provenance[`/${collection}/0/${field}`] = { source: product.source, url: product.url, locale: meta.locale,
      evidence: meta.evidence, method: meta.method, confidence: ['low', 'medium', 'high'].includes(meta.confidence) ? meta.confidence : 'medium',
      observedAt: product.observedAt };
  }
  return output;
}

const variantIdentity = variant => ({
  gtin: [variant.jan, variant.ean, variant.upc].map(confirmedGtin).find(Boolean) ?? null,
  edition: text(variant.edition), scale: text(variant.scale),
  reissue: typeof variant.reissue === 'boolean' ? variant.reissue : null,
  bonus: typeof variant.bonus === 'boolean' ? variant.bonus : text(variant.bonus),
  rereleaseOn: partialDate(variant.rereleaseOn), release: partialDate(variant.release)
});

export function offerChoices(url, product) {
  const wanted = normalizeOfferUrl(url);
  const actual = normalizeOfferUrl(product?.url);
  const same = wanted && actual && wanted.source === actual.source && wanted.locale === actual.locale &&
    (wanted.id === actual.id || (wanted.source === 'figuya' && /^\d+$/.test(wanted.id) && String(product.sourceProductId) === wanted.id));
  if (!same || product.source !== actual.source || !Array.isArray(product.variants) || !Array.isArray(product.offers) ||
      !Number.isFinite(millis(product.observedAt)) || product.variants.length > 100 || product.offers.length > 100) throw marketError('shape');
  return product.offers.flatMap((offer, i) => {
    if (!offer || !text(offer.id) || offer.source !== actual.source) return [];
    const j = product.variants.findIndex(variant => variant?.id === offer.variantId && text(variant.id));
    if (j < 0) return [];
    const variant = product.variants[j];
    const provenance = {};
    const facts = project(product, 'offers', i, fields, provenance);
    const schedule = project(product, 'variants', j, releaseFields, provenance);
    const price = effectivePrice(facts);
    if (!facts.discount && price && facts.originalPrice?.currency === price.currency && facts.originalPrice.amount >= price.amount) {
      facts.discount = { currency: price.currency, amount: Number((facts.originalPrice.amount - price.amount).toFixed(8)) };
      provenance['/offers/0/discount'] = { ...provenance['/offers/0/originalPrice'],
        evidence: provenance['/offers/0/originalPrice'].evidence + ' / current price' };
    }
    return [{ url: wanted.url, source: actual.source, sourceProductId: String(product.sourceProductId), offerId: offer.id,
      variantId: variant.id, label: [text(variant.name), text(offer.paymentLabel), text(offer.sku)].filter(Boolean).join(' · '),
      identity: variantIdentity(variant), observedAt: new Date(product.observedAt).toISOString(),
      facts, schedule, provenance }];
  });
}

export function selectOffers(item, url, choices, { extra = false, hint } = {}) {
  const existing = itemTracks(item).filter(track => track.url === url);
  if (existing.length && !extra) {
    const selected = existing.map(track => choices.find(choice => choice.offerId === track.offerId && choice.variantId === track.variantId &&
      choice.sourceProductId === track.sourceProductId && compatibleCatalogVariants(track.identity, choice.identity, { refresh: true })));
    if (selected.some(choice => !choice)) throw marketError('variant');
    return { selected };
  }
  const baseline = itemTracks(item)[0]?.identity;
  const barcode = baseline?.gtin || confirmedGtin(item?.jan || item?.ean);
  const eligible = choices.filter(choice => (!barcode || !choice.identity.gtin || choice.identity.gtin === barcode) &&
    (!extra || (barcode && choice.identity.gtin === barcode && compatibleCatalogVariants(baseline, choice.identity))));
  if (extra && (!barcode || !eligible.length)) throw marketError('gtin');
  if (!eligible.length) throw marketError(choices.length ? 'variant' : 'shape');
  const exact = eligible.filter(choice => choice.offerId === hint?.offerId && choice.variantId === hint?.variantId);
  if (exact.length === 1 && !extra) return { selected: exact };
  const sku = text(item?.sku || item?.code);
  const skuMatches = sku && !extra ? eligible.filter(choice => choice.label.split(' · ').at(-1) === sku) : [];
  if (skuMatches.length === 1) return { selected: skuMatches };
  if (eligible.length === 1 && !extra) return { selected: eligible };
  return { choices: eligible };
}

export function effectivePrice(facts) {
  return money(facts?.fullPrice) ?? money(facts?.price);
}

export function shippingTotal(track, profile) {
  const { facts = {}, current = [] } = track;
  const price = effectivePrice(facts);
  const shipping = profile === 'fi' && facts.shippingFinland?.available ? money(facts.shippingFinland.rate) : null;
  const included = facts.vatIncluded === true;
  const currentPrice = current.includes(facts.fullPrice ? 'fullPrice' : 'price');
  const total = price && shipping?.currency === price.currency && included && currentPrice &&
    current.includes('shippingFinland') && current.includes('vatIncluded') && Number.isFinite(price.amount + shipping.amount)
    ? { amount: price.amount + shipping.amount, currency: price.currency } : null;
  return { price, shipping, vat: facts.vatIncluded, total };
}

function withNotice(track, category, key, change, date) {
  if (track.notices.some(entry => entry.key === key)) return track;
  return { ...track, notices: [...track.notices, { category, key, change, date, read: false }].slice(-30) };
}

function period(value) {
  if (!value) return null;
  const start = value.value;
  if (value.precision === 'month' || value.precision === 'day') return start.slice(0, 7);
  if (value.precision === 'quarter') return `${start.slice(0, 4)}-${String((Number(start.at(-1)) - 1) * 3 + 1).padStart(2, '0')}`;
  return start.slice(0, 4);
}

function postponed(before, after) {
  if (!before || !after) return false;
  if (before.precision === after.precision && before.precision === 'day') return after.value > before.value;
  const a = period(before), b = period(after);
  if (a.length !== b.length || (before.precision === 'quarter') !== (after.precision === 'quarter')) return false;
  return b > a;
}

export function remindDeadline(track, now) {
  const end = track.facts?.preorderEnd;
  if (track.facts?.availability !== 'preorder' || end?.precision !== 'day' ||
      !track.current?.includes('preorderEnd') || !track.current.includes('availability')) return track;
  const expires = millis(end.value + 'T23:59:59Z');
  const daysUntil = Math.floor(expires / 86400_000) - Math.floor(now / 86400_000);
  if (expires < now || daysUntil > 7) return track;
  return withNotice(track, 'deadline', `deadline:${end.value}`, { value: end }, new Date(now).toISOString());
}

export function recordMarketOffer(previous, choice, now = Date.now()) {
  const checkedAt = new Date(now).toISOString();
  if (previous && millis(choice.observedAt) <= millis(previous.observedAt)) {
    return remindDeadline({ ...previous, checkedAt }, now);
  }
  const incoming = { offers: [choice.facts], variants: [choice.schedule], observedAt: choice.observedAt, provenance: choice.provenance };
  const before = previous && { offers: [previous.facts], variants: [previous.schedule] };
  const prices = appendCatalogChanges(previous?.priceHistory ?? [], before, incoming, priceFields, 'offers', moneyValue, false);
  const priceHistory = appendCatalogChanges(prices, before, incoming, ['discount'], 'offers', moneyValue,
    Boolean(previous && choice.facts.discount?.amount > 0)).slice(-80);
  const releaseHistory = appendCatalogChanges(
    appendCatalogChanges(previous?.releaseHistory ?? [], before, incoming, releaseFields, 'variants', dateValue, false),
    before, incoming, ['preorderEnd'], 'offers', dateValue, false).slice(-40);
  const availabilityHistory = appendCatalogChanges(previous?.availabilityHistory ?? [], before, incoming,
    ['availability'], 'offers', value => value, false).slice(-40);
  const { provenance: _unused, ...summary } = choice;
  const priorPrice = effectivePrice(previous?.facts);
  const newPrice = effectivePrice(choice.facts);
  const oldBasis = previous?.facts?.fullPrice ? 'fullPrice' : 'price';
  const basis = choice.facts.fullPrice ? 'fullPrice' : 'price';
  const oldPoint = previous?.firstPrice;
  const firstPrice = !newPrice || (oldPoint?.field === basis && oldPoint?.value?.currency === newPrice.currency) ? oldPoint
    : { date: choice.observedAt, value: newPrice, field: basis };
  const identity = { ...previous?.identity, ...Object.fromEntries(Object.entries(choice.identity).filter(([, value]) => value != null)) };
  let track = { ...summary, checkedAt, priceHistory, releaseHistory, availabilityHistory,
    facts: { ...previous?.facts, ...choice.facts }, schedule: { ...previous?.schedule, ...choice.schedule },
    current: [...Object.keys(choice.facts), ...Object.keys(choice.schedule)], notices: previous?.notices ?? [],
    firstPrice: firstPrice ?? null, identity };
  const notify = (category, change) => {
    track = withNotice(track, category, `${category}:${choice.observedAt}`, change, choice.observedAt);
  };
  if (priorPrice && newPrice && oldBasis === basis && priorPrice.currency === newPrice.currency && priorPrice.amount !== newPrice.amount) {
    notify(newPrice.amount < priorPrice.amount ? 'priceDown' : 'priceUp', { previousValue: priorPrice, value: newPrice });
  }
  if (previous && choice.facts.discount?.amount > 0 && !(previous.facts?.discount?.amount > 0)) {
    notify('discount', { previousValue: previous.facts.discount, value: choice.facts.discount });
  }
  const beforeStock = previous?.facts?.availability, nowStock = choice.facts.availability;
  if (beforeStock && beforeStock !== nowStock && nowStock === 'in_stock') notify('inStock', { previousValue: beforeStock, value: nowStock });
  if (['preorder_closed', 'out_of_stock', 'sold_out'].includes(beforeStock) && nowStock === 'preorder') {
    notify('reopened', { previousValue: beforeStock, value: nowStock });
  }
  const oldRelease = previous?.schedule?.rereleaseOn ?? previous?.schedule?.release;
  const changedRelease = choice.schedule.rereleaseOn ?? (previous?.schedule?.rereleaseOn ? null : choice.schedule.release);
  if (postponed(oldRelease, changedRelease) ||
      (previous?.schedule?.releaseStatus && previous.schedule.releaseStatus !== 'delayed' && choice.schedule.releaseStatus === 'delayed')) {
    notify('postponed', { previousValue: oldRelease, value: changedRelease });
  }
  return remindDeadline(track, now);
}

export function writeOffers(item, choices, now) {
  const bucket = item.marketTracking ?? {};
  const offers = [...itemTracks(item)];
  for (const choice of choices) {
    const i = offers.findIndex(track => track.url === choice.url && track.variantId === choice.variantId && track.offerId === choice.offerId);
    if (i < 0 && offers.length >= trackLimit) throw marketError('limit');
    const track = recordMarketOffer(i < 0 ? undefined : offers[i], choice, now);
    if (i < 0) offers.push(track);
    else offers[i] = track;
  }
  const issues = { ...bucket.issues };
  for (const choice of choices) delete issues[choice.url];
  item.marketTracking = { offers, issues, ...(bucket.hint ? { hint: bucket.hint } : {}) };
}

export function recordMarketIssue(item, url, code, now = Date.now()) {
  const existing = item.marketTracking ?? { offers: [] };
  const previous = existing.issues?.[url];
  if (previous?.code === code) return;
  item.marketTracking = { ...existing, issues: { ...existing.issues, [url]: {
    code, category: 'unavailable', key: `issue:${now}`, date: new Date(now).toISOString(), read: false
  } } };
}
