import assert from 'node:assert/strict';
import { cancelOrderItems, restoreOrderItems } from '../js/order-cancellation.js';
import { getActiveCollectionItems, isCancelledStatus, getStatusLabel } from '../js/status.js';
import { state } from '../js/state.js';
import { getCollectionTotals, getStatusCounts, renderCollectionHome } from '../js/collection-view.js';
import { exportStateToJson, migrateData } from '../js/data-portability.js';

globalThis.document = { querySelector: () => null };
globalThis.localStorage = { getItem: () => 'ru' };
const items = ['Депозит оплачен', 'Полностью оплачено', 'В пути'].map((status, index) => ({
  id: `cancel-${index}`, orderNumber: 'CANCEL-1', name: `Figure ${index}`, status,
  priceOriginal: 100 + index, currency: 'EUR', deposit: 20, shippingEur: 10,
  imageUrls: ['https://example.com/1.jpg', 'https://example.com/2.jpg'],
  media: [{ url: 'https://example.com/video.mp4', mediaType: 'video' }],
  comments: [{ id: 'note', text: 'Keep my history', type: 'note' }],
  tasks: [{ id: 'todo', title: 'Cancelled payment reminder', type: 'payment', done: false }]
}));
const original = structuredClone(items);
const other = { ...structuredClone(items[0]), id: 'active', orderNumber: 'ACTIVE', tasks: [] };
items.push(other);
state.items = items;
state.wishlist = [];
const order = { orderNumber: 'CANCEL-1', items: items.slice(0, 3) };
const activeOrder = { orderNumber: 'ACTIVE', items: [other] };
const refs = items.map(item => ({ media: item.media, tasks: item.tasks }));

assert.equal(cancelOrderItems(items, 'CANCEL-1', 'Cancelled', 10000), 3);
assert.equal(cancelOrderItems(items, 'CANCEL-1', 'Cancelled', 10001), 0);
for (let index = 0; index < 3; index++) {
  const item = items[index];
  assert.equal(item.statusBeforeCancellation, original[index].status);
  assert.equal(item.cancelledAt, 10000);
  assert.equal(item.comments.length, 2);
  assert.equal(item.comments[1].type, 'system');
  assert.equal(item.media, refs[index].media);
  assert.equal(item.tasks, refs[index].tasks);
  assert.deepEqual(item.imageUrls, original[index].imageUrls);
  assert.equal(item.deposit, original[index].deposit);
}
assert.equal(other.status, 'Депозит оплачен');
assert.deepEqual(getActiveCollectionItems(items), [other]);
assert.deepEqual(getCollectionTotals([order, activeOrder]), getCollectionTotals([activeOrder]));
assert.deepEqual(getStatusCounts([order, activeOrder]), getStatusCounts([activeOrder]));
assert(!renderCollectionHome([activeOrder]).includes('Cancelled payment reminder'));
console.log('PASS cancellation preserves data, is idempotent, and excludes cancelled orders from active totals/tasks');

const imported = migrateData(exportStateToJson(state));
assert.equal(imported.items.length, 4);
assert.deepEqual(imported.items[0].tasks, original[0].tasks);
assert.deepEqual(imported.items[0].media, original[0].media);
assert.equal(imported.items[0].cancelledAt, 10000);
assert.equal(restoreOrderItems(imported.items, 'CANCEL-1', 'Restored', 20000), 3);
assert.equal(restoreOrderItems(imported.items, 'CANCEL-1', 'Restored', 20001), 0);
for (let index = 0; index < 3; index++) {
  assert.equal(imported.items[index].status, original[index].status);
  assert(!('cancelledAt' in imported.items[index]));
  assert(!('statusBeforeCancellation' in imported.items[index]));
  assert.equal(imported.items[index].comments.length, 3);
}
console.log('PASS export/import retains cancellation and restore returns each previous status');

for (const status of ['Дроп', 'Отменено', 'Отменён', 'Cancelled', 'canceled']) {
  assert(isCancelledStatus(status));
  assert.equal(getStatusLabel(status, 'en'), 'Cancelled');
}
const legacy = [{ status: 'Дроп', orderNumber: 123 }];
assert.equal(restoreOrderItems(legacy, 123, 'Restored'), 1);
assert.equal(legacy[0].status, 'Не оплачено');
console.log('PASS legacy cancelled statuses and numeric order IDs are supported');
