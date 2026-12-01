import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import { readFile } from 'node:fs/promises';
import { exportStateToJson, migrateData } from '../../../js/data-portability.js';
import { offerChoices, selectOffers, recordMarketIssue, writeOffers, itemTargets, shippingTotal, remindDeadline } from '../../../js/market-observations.js';

const url = 'https://goodsmile-europe.com/products/test-figure';
const other = 'https://figuya.com/en/products/test-figure';
const money = amount => ({ amount, currency: 'EUR' });
const month = value => ({ value, precision: 'month', qualifier: null, raw: value });
const day = value => ({ value, precision: 'day', qualifier: null, raw: value });
const timestamp = (day = '01') => `2026-11-${day}T08:00:00.000Z`;
const product = ({ day: date = '01', source = 'goodsmile-europe', url: address = url,
  availability = 'preorder', price = money(100), release = month('2027-01'), ...extra } = {}) => {
  const observedAt = timestamp(date);
  const offers = [{ id: source + ':1:offer:eu', variantId: source + ':1:default', source, sku: 'sku-01', availability, price,
    preorderEnd: day('2026-11-18'), deposit: money(20), balance: money(80), shippingFinland: { country: 'FI', available: true, rate: money(10) }, vatIncluded: true,
    ...extra.offer }];
  const variants = [{ id: offers[0].variantId, release, jan: '4570232594500', scale: 'non-scale', ...extra.variant }];
  const provenance = {};
  for (const [collection, records] of Object.entries({ offers, variants })) {
    records.forEach((record, i) => Object.keys(record).forEach(field => {
      provenance[`/${collection}/${i}/${field}`] = { source, locale: 'en', method: 'json-ld', url: address, evidence: field, confidence: 'high', observedAt };
    }));
  }
  return { source, url: address, sourceProductId: '1', observedAt, offers, variants, provenance };
};
const item = () => ({ id: 'legacy', shopUrl: url, status: 'В пути', priceOriginal: 175, deposit: 35, shippingEur: 20, releaseDate: 'Март 2027', currency: 'JPY' });
const schema = JSON.parse(await readFile(new URL('../schema/catalog.schema.json', import.meta.url), 'utf8'));
const ajv = new Ajv2020({ allowUnionTypes: true });
ajv.addSchema(schema, 'catalog');

test('fresh snapshots record verified histories, notifications and discounts without changing purchase terms', () => {
  const raw = item();
  const first = product();
  writeOffers(raw, offerChoices(url, first), Date.parse(first.observedAt));
  assert.equal(raw.marketTracking.offers[0].priceHistory.length, 0);
  const sale = product({ day: '12', price: money(88), release: month('2027-03'),
    offer: { originalPrice: money(100), deposit: money(18), balance: money(70), preorderEnd: day('2026-11-19') } });
  writeOffers(raw, offerChoices(url, sale), Date.parse(sale.observedAt));
  const [track] = raw.marketTracking.offers;
  assert.deepEqual(track.priceHistory.map(event => event.field), ['price', 'deposit', 'balance', 'discount']);
  assert.deepEqual(track.releaseHistory.map(event => event.field), ['release', 'preorderEnd']);
  assert.deepEqual(track.notices.map(entry => entry.category), ['priceDown', 'discount', 'postponed', 'deadline']);
  assert.deepEqual(shippingTotal(track, 'fi').total, money(98));
  assert.equal(shippingTotal(track, 'us').total, null);
  const { marketTracking, ...unchanged } = raw;
  assert.deepEqual(unchanged, item());
  for (const [key, type] of [['priceHistory', 'PriceHistory'], ['releaseHistory', 'ReleaseHistory']]) {
    const validate = ajv.compile({ $ref: `catalog#/$defs/${type}` });
    for (const event of track[key]) assert.ok(validate(event), JSON.stringify(validate.errors));
  }
});

test('stale cache, absent values, errors and repeated checks do not add events', () => {
  const raw = item();
  writeOffers(raw, offerChoices(url, product()));
  const partial = product({ day: '11', price: null, release: null,
    offer: { availability: 'unknown', vatIncluded: null, deposit: null, balance: null, preorderEnd: null } });
  writeOffers(raw, offerChoices(url, partial));
  writeOffers(raw, offerChoices(url, product({ day: '01', price: money(5) })));
  recordMarketIssue(raw, url, 'blocked', 1);
  recordMarketIssue(raw, url, 'blocked', 2);
  const [track] = raw.marketTracking.offers;
  assert.equal(raw.marketTracking.issues[url].key, 'issue:1');
  assert.equal(track.priceHistory.length + track.releaseHistory.length + track.availabilityHistory.length, 0);
  assert.equal(track.facts.price.amount, 100);
  assert.equal(track.facts.deposit.amount, 20);
  assert.equal(track.schedule.release.value, '2027-01');
  assert.equal(shippingTotal(track, 'fi').total, null);
  assert.equal(remindDeadline(track, Date.parse(timestamp('15'))), track);
});

test('availability transitions, currency changes and preorder reopening use known values', () => {
  const raw = item();
  for (const [date, availability, currency] of [
    ['01', 'sold_out', 'EUR'], ['02', 'preorder', 'EUR'], ['04', 'in_stock', 'USD']
  ]) {
    const capture = product({ day: date, availability, price: { amount: 100, currency } });
    writeOffers(raw, offerChoices(url, capture), Date.parse(capture.observedAt));
  }
  const [track] = raw.marketTracking.offers;
  assert.deepEqual(track.notices.map(entry => entry.category), ['reopened', 'inStock']);
  assert.deepEqual(track.availabilityHistory.map(({ previousValue, value }) => [previousValue, value]), [['sold_out', 'preorder'], ['preorder', 'in_stock']]);
  assert.equal(track.priceHistory.length, 1);
  const validate = ajv.compile({ $ref: 'catalog#/$defs/AvailabilityHistory' });
  assert.ok(track.availabilityHistory.every(event => validate(event)));
});

test('comparison requires GTIN and stable offer identity, even with ambiguous legacy cards', () => {
  const raw = item();
  const base = product();
  base.offers.push({ ...base.offers[0], id: 'second-offer', sku: 'another' });
  const choices = offerChoices(url, base);
  assert.equal(selectOffers(raw, url, choices).choices.length, 2);
  assert.deepEqual(selectOffers(raw, url, choices, { hint: choices[1] }).selected, [choices[1]]);
  writeOffers(raw, [choices[0]]);
  assert.throws(() => selectOffers(raw, url, [choices[1]]), { code: 'variant' });
  assert.throws(() => offerChoices(other, base), { code: 'shape' });
  const candidate = product({ source: 'figuya', url: other });
  assert.equal(selectOffers(raw, other, offerChoices(other, candidate), { extra: true }).choices.length, 1);
  candidate.variants[0].edition = 'Deluxe';
  const baseWithEdition = { ...choices[0], identity: { ...choices[0].identity, edition: 'Standard' } };
  writeOffers(raw, [{ ...baseWithEdition, observedAt: timestamp('04') }]);
  assert.throws(() => selectOffers(raw, other, offerChoices(other, candidate), { extra: true }), { code: 'gtin' });
  candidate.variants[0].jan = '4570232594501';
  assert.throws(() => selectOffers(raw, other, offerChoices(other, candidate), { extra: true }), { code: 'gtin' });
});

test('old backups migrate and new histories round-trip with the existing backup envelope', () => {
  const raw = item();
  const state = migrateData({ items: [raw], wishlist: [], settings: { scriptUrl: 'https://example.test/script' } });
  assert.deepEqual(itemTargets(state.items[0]), [url]);
  assert.equal(state.items[0].marketTracking, undefined);
  writeOffers(state.items[0], offerChoices(url, product()));
  state.items[0].expectedReceipt = '2027-04';
  state.settings.marketNotifications = { priceUp: false };
  const restored = migrateData(exportStateToJson(state));
  assert.deepEqual(restored.items[0].marketTracking, state.items[0].marketTracking);
  assert.equal(restored.items[0].expectedReceipt, '2027-04');
  assert.equal(restored.items[0].priceOriginal, 175);
  assert.deepEqual(restored.settings.marketNotifications, { priceUp: false });
  assert.equal(restored.settings.scriptUrl, 'https://example.test/script');
});
