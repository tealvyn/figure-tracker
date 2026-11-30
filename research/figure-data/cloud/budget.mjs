const DAY_MS = 86_400_000;
const MAX_PER_DAY = 600;
const STORE_INTERVAL = 1600;
const STORES = new Set(['goodsmile', 'goodsmile-europe', 'figuya', 'amiami', 'orzgk', 'myfigurecollection']);

export class CatalogBudget {
  constructor(state) {
    this.storage = state.storage;
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS usage (key TEXT PRIMARY KEY, value INTEGER NOT NULL)');
  }

  fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    const store = searchParams.get('store');
    if (request.method !== 'POST' || pathname !== '/reserve' || !STORES.has(store)) return new Response(null, { status: 400 });
    const next = this.storage.transactionSync(() => {
      const now = Date.now();
      const day = Math.floor(now / DAY_MS);
      const value = key => this.sql.exec('SELECT value FROM usage WHERE key = ?', key).toArray()[0]?.value ?? 0;
      const put = (key, value) => this.sql.exec('INSERT OR REPLACE INTO usage VALUES (?, ?)', key, value);
      const sameDay = value('day') === day;
      const total = sameDay ? value('total') : 0;
      if (total >= MAX_PER_DAY) return (day + 1) * DAY_MS - now;
      const ready = value(store) + STORE_INTERVAL;
      if (ready > now) return ready - now;
      if (!sameDay) put('day', day);
      put('total', total + 1);
      put(store, now);
      return 0;
    });
    return next === 0 ? new Response(null, { status: 204 })
      : new Response(null, { status: 429, headers: { 'Retry-After': String(Math.ceil(next / 1000)) } });
  }
}
