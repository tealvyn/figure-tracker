import { clean, gtin } from './model.mjs';
import { SourceError, sources } from './addresses.mjs';

const identityText = value => clean(value)?.normalize('NFKC').toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, '') || null;
const known = value => value !== null && value !== undefined && value !== '' && value !== 'unknown';
const equal = (a, b) => known(a) && known(b) && a === b;
const available = value => known(value) && (!Array.isArray(value) || value.length > 0);
const comparableDate = (a, b) => a?.value && b?.value &&
  (a.value.startsWith(b.value) || b.value.startsWith(a.value));
const barcodeKeys = variant => [variant.jan, variant.ean, variant.upc]
  .map(gtin).filter(Boolean).map(code => code.padStart(14, '0'));

export function findByJan(snapshots, barcode) {
  const code = gtin(barcode);
  if (!code) throw new SourceError('input', 'Expected a valid GTIN');
  return snapshots.flatMap(product => product.variants
    .filter(variant => barcodeKeys(variant).includes(code.padStart(14, '0')))
    .map(variant => ({ product, variant })));
}

function variantConflict(a, b) {
  const barcodeA = barcodeKeys(a);
  const barcodeB = barcodeKeys(b);
  if (barcodeA.length && barcodeB.length && !barcodeA.some(code => barcodeB.includes(code))) {
    return 'barcode_conflict';
  }
  for (const field of ['scale', 'edition', 'bonus', 'reissue']) {
    if (known(a[field]) && known(b[field]) && a[field] !== b[field]) return `${field}_conflict`;
  }
  if (a.rereleaseOn && b.rereleaseOn && !comparableDate(a.rereleaseOn, b.rereleaseOn)) {
    return 'different_reissue_dates';
  }
  return null;
}

export function matchVariants(left, a, right, b) {
  const conflict = variantConflict(a, b);
  if (conflict) return { status: 'distinct', reason: conflict };
  if (left.source === right.source && a.id === b.id) return { status: 'match', reason: 'same_source_variant' };
  const barcodeA = barcodeKeys(a);
  const barcodeB = barcodeKeys(b);
  const versionUnclear = ['edition', 'bonus', 'reissue'].some(field => known(a[field]) !== known(b[field]));
  const sameMaker = equal(identityText(left.figure.manufacturer), identityText(right.figure.manufacturer));
  if (barcodeA.some(code => barcodeB.includes(code))) {
    return { status: versionUnclear ? 'review' : 'match', reason: 'barcode' };
  }
  if (sameMaker && equal(identityText(a.manufacturerId), identityText(b.manufacturerId))) {
    const versionConfirmed = known(a.edition) && equal(a.edition, b.edition) && equal(a.reissue, b.reissue);
    return { status: !versionUnclear && versionConfirmed ? 'match' : 'review', reason: 'manufacturer_id' };
  }
  if (equal(left.figure.mfcId, right.figure.mfcId)) return { status: 'review', reason: 'mfc_id' };
  if (sameMaker && equal(identityText(left.figure.character), identityText(right.figure.character)) &&
      equal(a.scale, b.scale) && equal(identityText(a.edition), identityText(b.edition))) {
    return { status: 'review', reason: 'manufacturer_character_scale_edition' };
  }
  if (equal(identityText(left.figure.title), identityText(right.figure.title))) return { status: 'review', reason: 'title' };
  return { status: 'distinct', reason: 'insufficient_evidence' };
}

// Preserve the original observations and their provenance alongside the combined offers.
export function groupOffers(base, variantId, candidates) {
  const variant = base.variants.find(item => item.id === variantId);
  if (!variant) throw new SourceError('input', 'Unknown base variant');
  const offers = new Map();
  const observations = new Map();
  const review = [];
  const accepted = [{ product: base, variant }, ...candidates.flatMap(product => product.variants.map(variant => ({ product, variant })))];
  for (const entry of accepted) {
    const match = matchVariants(base, variant, entry.product, entry.variant);
    if (match.status === 'review') review.push({ source: entry.product.source, variantId: entry.variant.id, reason: match.reason });
    if (match.status !== 'match') continue;
    const observationId = `${entry.variant.id}:${entry.product.provenance['/sourceProductId']?.locale}`;
    const previous = observations.get(observationId);
    if (previous && Date.parse(previous.product.observedAt) >= Date.parse(entry.product.observedAt)) continue;
    observations.set(observationId, { product: entry.product, sourceVariantId: entry.variant.id });
    for (const offer of entry.product.offers.filter(offer => offer.variantId === entry.variant.id)) {
      offers.set(offer.id, { ...offer, variantId });
    }
  }
  return { figure: base.figure, variant, offers: [...offers.values()], observations: [...observations.values()], review };
}

function appendChanges(history, previous, incoming, fields, collection, completeKey) {
  const prior = new Map((previous?.[collection] ?? []).map(record => [record.id, record]));
  const next = [...history];
  for (const [i, record] of incoming[collection].entries()) {
    const before = prior.get(record.id);
    for (const field of fields) {
      const value = record[field];
      const source = incoming.provenance[`/${collection}/${i}/${field}`];
      if (!available(value) || !source) continue;
      const initial = before?.[field];
      if (JSON.stringify(completeKey(initial)) === JSON.stringify(completeKey(value))) continue;
      next.push({ entityId: record.id, field, previousValue: available(initial) ? initial : null, value, source, observedAt: incoming.observedAt });
    }
  }
  return next;
}

function mergeRecord(previous, incoming) {
  return { ...previous, ...Object.fromEntries(Object.entries(incoming).filter(([, value]) => available(value))) };
}

export function recordObservation(previous, incoming) {
  if (previous && (previous.source !== incoming.source || previous.sourceProductId !== incoming.sourceProductId ||
      previous.provenance['/sourceProductId']?.locale !== incoming.provenance['/sourceProductId']?.locale)) {
    throw new SourceError('input', 'Previous snapshot belongs to a different source product');
  }
  if (previous && Date.parse(incoming.observedAt) <= Date.parse(previous.observedAt)) return previous;
  const incomingVariants = new Map(incoming.variants.map(variant => [variant.id, variant]));
  for (const old of previous?.variants ?? []) {
    const current = incomingVariants.get(old.id);
    if (!current) continue;
    const newReleaseEdition = current.reissue === true && old.reissue !== true &&
      old.release && current.release && !comparableDate(old.release, current.release);
    if (variantConflict(old, current) || newReleaseEdition) {
      throw new SourceError('variant_changed', 'Source reused a product identity for a changed variant');
    }
  }
  const priceFields = ['price', 'originalPrice', 'msrp', 'deposit', 'fullPrice', 'balance'];
  const releaseFields = ['release', 'originalRelease', 'rereleaseOn', 'releaseStatus'];
  const availabilityFields = ['availability'];
  const semanticDate = value => typeof value === 'object' && value !== null
    ? [value.value, value.precision, value.qualifier]
    : value;
  const result = {
    ...incoming,
    priceHistory: appendChanges(previous?.priceHistory ?? [], previous, incoming, priceFields, 'offers', value => value),
    availabilityHistory: appendChanges(previous?.availabilityHistory ?? [], previous, incoming, availabilityFields, 'offers', value => value),
    releaseHistory: appendChanges(previous?.releaseHistory ?? [], previous, incoming, releaseFields, 'variants', semanticDate)
  };
  if (!previous) return result;
  const provenance = { ...incoming.provenance };
  const carry = (prior, current, oldPath, path) => {
    for (const [field, value] of Object.entries(prior ?? {})) {
      const original = previous.provenance[`${oldPath}/${field}`];
      if (!available(current[field]) && available(value) && original) provenance[`${path}/${field}`] = original;
    }
  };
  carry(previous.figure, incoming.figure, '/figure', '/figure');
  result.figure = mergeRecord(previous.figure, incoming.figure);
  for (const collection of ['offers', 'variants']) {
    const prior = new Map(previous[collection].map((record, i) => [record.id, { record, i }]));
    result[collection] = incoming[collection].map((record, i) => {
      const old = prior.get(record.id);
      if (!old) return record;
      carry(old.record, record, `/${collection}/${old.i}`, `/${collection}/${i}`);
      return mergeRecord(old.record, record);
    });
    const incomingIds = new Set(result[collection].map(record => record.id));
    for (const [id, old] of prior) {
      if (incomingIds.has(id)) continue;
      carry(old.record, {}, `/${collection}/${old.i}`, `/${collection}/${result[collection].length}`);
      result[collection].push(old.record);
    }
  }
  if (!incoming.images.length) {
    result.images = previous.images;
    previous.images.forEach((_, i) => {
      if (previous.provenance[`/images/${i}`]) provenance[`/images/${i}`] = previous.provenance[`/images/${i}`];
    });
  }
  result.provenance = provenance;
  return result;
}

export function toClipboard(product, { variantId = product.variants[0]?.id, offerId } = {}) {
  const variant = product.variants.find(item => item.id === variantId);
  const options = product.offers.filter(offer => offer.variantId === variantId);
  const offer = offerId ? options.find(candidate => candidate.id === offerId) : options.length === 1 ? options[0] : null;
  if (!variant || (offerId && !offer) || (!offerId && options.length > 1)) {
    throw new SourceError('input', 'Select a variant and an unambiguous offer');
  }
  const price = offer?.fullPrice ?? (offer?.deposit ? null : offer?.price);
  const media = product.images.filter(image => image.variantId === variant.id);
  const main = media.find(image => image.role === 'main') ?? media.find(image => image.role === 'variant');
  const fields = {
    name: product.source === 'orzgk' && variant.name ? `${product.figure.title} — ${variant.name}` : product.figure.title,
    maker: product.figure.manufacturer, brand: product.figure.brand, scale: variant.scale,
    price: price?.amount, deposit: offer?.deposit?.amount, balance: offer?.balance?.amount,
    currency: price?.currency ?? offer?.deposit?.currency ?? offer?.balance?.currency,
    releaseDate: variant.release?.value,
    releaseStatus: variant.releaseStatus, preorderStart: offer?.preorderStart?.value,
    preorderEnd: offer?.preorderEnd?.value, imageUrl: main?.url, images: media.map(image => image.url),
    sourceUrl: product.url, shopUrl: offer?.purchaseUrl,
    source: product.source, store: sources[product.source].label,
    jan: variant.jan ?? variant.ean, sku: offer?.sku
  };
  return { app: 'FigureTracker', version: 1, items: [Object.fromEntries(Object.entries(fields).filter(([, value]) => available(value)))] };
}
