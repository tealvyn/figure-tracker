const known = value => value !== null && value !== undefined && value !== '' && value !== 'unknown';
const available = value => known(value) && (!Array.isArray(value) || value.length > 0);

export const priceFields = ['price', 'originalPrice', 'msrp', 'deposit', 'fullPrice', 'balance'];
export const releaseFields = ['release', 'originalRelease', 'rereleaseOn', 'releaseStatus'];
export const dateValue = value => value && typeof value === 'object'
  ? [value.value, value.precision, value.qualifier ?? null] : value;

export function appendCatalogChanges(history, previous, incoming, fields, collection, comparable, includeInitial = true) {
  const prior = new Map((previous?.[collection] ?? []).map(record => [record.id, record]));
  const next = [...history];
  for (const [i, record] of incoming[collection].entries()) {
    const before = prior.get(record.id);
    for (const field of fields) {
      const value = record[field];
      const source = incoming.provenance[`/${collection}/${i}/${field}`];
      const initial = before?.[field];
      if (!available(value) || !source || (!includeInitial && !available(initial))) continue;
      if (JSON.stringify(comparable(initial)) === JSON.stringify(comparable(value))) continue;
      next.push({ entityId: record.id, field, previousValue: available(initial) ? initial : null,
        value, source, observedAt: incoming.observedAt });
    }
  }
  return next;
}

export const moneyValue = value => value && typeof value === 'object' ? [value.amount, value.currency] : value;
