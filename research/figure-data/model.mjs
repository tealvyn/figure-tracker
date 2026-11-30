export const availabilityStates = [
  'announced', 'preorder', 'preorder_closed', 'in_stock', 'out_of_stock',
  'sold_out', 'backorder', 'discontinued', 'unknown'
];

export function clean(value) {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value).replace(/\s+/gu, ' ').trim() || null
    : null;
}

export function money(value, currency) {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value.trim()))) return null;
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0 && /^[A-Z]{3}$/.test(currency ?? '')
    ? { amount, currency }
    : null;
}

export function gtin(value) {
  const digits = clean(value);
  if (!digits || !/^(?:\d{8}|\d{12,14})$/.test(digits) || !/[1-9]/.test(digits)) return null;
  const sum = [...digits].reverse().slice(1).reduce((total, digit, i) => total + Number(digit) * (i % 2 ? 1 : 3), 0);
  return (sum + Number(digits.at(-1))) % 10 === 0 ? digits : null;
}

const months = 'January February March April May June July August September October November December'.split(' ');

export function partialDate(value) {
  const raw = clean(value);
  if (!raw) return null;
  let y, m, d, qualifier;
  const iso = raw.match(/^(\d{4})(?:[-/](\d{2})(?:[-/](\d{2}))?)?$/);
  const numeric = raw.match(/^(\d{1,2})\/(\d{4})$/);
  const monthText = raw.match(/^(?:(early|mid|late)[ -])?([a-z]{3,9})[ -](\d{4})$/i);
  const namedDay = raw.match(/^(\d{1,2}) ([a-z]{3,9}) (\d{4})$/i);
  const quarter = raw.match(/^(?:Q([1-4])\s+(\d{4})|(\d{4})[- ]Q([1-4]))$/i);
  if (quarter) return { value: `${quarter[2] ?? quarter[3]}-Q${quarter[1] ?? quarter[4]}`, precision: 'quarter', qualifier: null, raw };
  if (iso) [, y, m, d] = iso;
  if (numeric) [, m, y] = numeric;
  if (monthText || namedDay) {
    const parts = monthText ?? namedDay;
    y = parts[3];
    if (namedDay) d = parts[1];
    else qualifier = parts[1]?.toLowerCase();
    m = months.findIndex(month => [month.toLowerCase(), month.slice(0, 3).toLowerCase()].includes(parts[2].toLowerCase())) + 1;
    if (!m) return null;
  }
  if (!y || Number(y) < 1000 || (m != null && (Number(m) < 1 || Number(m) > 12))) return null;
  if (d != null && (Number(d) < 1 || Number(d) > new Date(Date.UTC(Number(y), Number(m), 0)).getUTCDate())) return null;
  return {
    value: [y, m, d].filter(part => part != null).map(part => String(part).padStart(2, '0')).join('-'),
    precision: d != null ? 'day' : m != null ? 'month' : 'year',
    qualifier: qualifier ?? null, raw
  };
}

export function availability(value) {
  const key = clean(value)?.split('/').at(-1).replace(/[\s_-]/g, '').toLowerCase();
  return ({
    announced: 'announced', preorder: 'preorder', preorderclosed: 'preorder_closed',
    preorderclose: 'preorder_closed', preordersclosed: 'preorder_closed',
    instock: 'in_stock', outofstock: 'out_of_stock', soldout: 'sold_out',
    backorder: 'backorder', discontinued: 'discontinued'
  })[key] ?? 'unknown';
}

const figureFields = [
  'title', 'originalTitle', 'englishTitle', 'japaneseTitle', 'character', 'franchise',
  'manufacturer', 'brand', 'series', 'type', 'sculptor', 'paintwork', 'studio', 'description', 'mfcId'
];
const variantFields = [
  'name', 'scale', 'heightMm', 'dimensions', 'weightG', 'materials', 'contents', 'bonus',
  'edition', 'reissue', 'jan', 'ean', 'upc', 'manufacturerId', 'specifications',
  'announcedOn', 'originalRelease', 'release', 'rereleaseOn', 'releaseStatus', 'sourceUpdatedOn'
];
const offerFields = [
  'sourceProductId', 'sku', 'market', 'purchaseUrl', 'price', 'originalPrice', 'msrp',
  'discount', 'deposit', 'fullPrice', 'balance', 'vatIncluded', 'availability',
  'availabilityRaw', 'preorderPossible', 'preorderStart', 'preorderEnd', 'expectedArrival',
  'condition', 'figureGrade', 'boxGrade', 'shippingFinland', 'shippingRestrictions', 'orderBonus'
];
const blanks = fields => Object.fromEntries(fields.map(key => [key, null]));

// Each entry is [value, evidence path, method]. Unknowns carry no source claim.
export function normalizeProduct({
  source, sourceProductId, url, locale, observedAt, figure, variant,
  sourceProductIdEvidence = ['public product identifier', 'url'],
  variants = [{ key: 'default', fields: variant }], offers = [], images = []
}) {
  const provenance = {};
  const reference = (path, evidence, method, confidence = 'high') => {
    provenance[path] = { source, url, locale, observedAt, evidence, method, confidence };
  };
  const assign = (record, fields, path) => {
    for (const [key, [value, evidence, method = 'html', confidence]] of Object.entries(fields ?? {})) {
      if (value == null || value === 'unknown' || (Array.isArray(value) && !value.length)) continue;
      record[key] = value;
      reference(`${path}/${key}`, evidence, method, confidence);
    }
    return record;
  };
  const figureId = `${source}:${sourceProductId}`;
  const variantId = key => `${figureId}:${key ?? variants[0].key}`;
  reference('/sourceProductId', ...sourceProductIdEvidence);
  const result = {
    schemaVersion: 1, source, sourceProductId, url, observedAt,
    figure: assign({ id: figureId, ...blanks(figureFields) }, figure, '/figure'),
    variants: variants.map(({ key, fields }, i) =>
      assign({ id: variantId(key), figureId, ...blanks(variantFields), releaseStatus: 'unknown' }, fields, `/variants/${i}`)),
    offers: offers.map((offer, i) => {
      const record = assign({
        id: `${figureId}:offer:${offer.key ?? i}`,
        source, variantId: variantId(offer.variantKey), ...blanks(offerFields), sourceProductId, availability: 'unknown'
      }, offer.fields, `/offers/${i}`);
      reference(`/offers/${i}/sourceProductId`, ...sourceProductIdEvidence);
      return record;
    }),
    images: images.map(({ evidence, method, variantKey, shared, ...data }, i) => {
      reference(`/images/${i}`, evidence, method);
      return { variantId: shared ? null : variantId(variantKey), ...data };
    }),
    priceHistory: [], releaseHistory: [], availabilityHistory: [], provenance
  };
  return result;
}
