import { isCancelledStatus, isReceivedStatus as isReceived, normalizeStatus } from './status.js';
import { addSystemHistoryComment } from './state.js';

export const RECEIVED = 'Получено';
export const RECEIPT_CORRECTIONS = ['В пути', 'Полностью оплачено', 'Депозит оплачен', 'Не оплачено'];
export { isReceived };
export const orderNumberOf = item => String(item.orderNumber || 'no-order');

export function groupOrders(items) {
  const groups = new Map();
  for (const item of items) {
    const number = orderNumberOf(item);
    let group = groups.get(number);
    if (!group) {
      group = { orderNumber: number, orderName: number, store: item.store, region: item.region, items: [] };
      groups.set(number, group);
    }
    if (item.orderName) group.orderName = item.orderName;
    group.items.push(item);
  }
  return [...groups.values()];
}

export function receiptProgress(items) {
  const current = items.filter(item => !isCancelledStatus(item.status));
  return { received: current.filter(item => isReceived(item.status)).length, total: current.length };
}

export function orderLifecycle(items) {
  const { received, total } = receiptProgress(items);
  if (!total) return 'cancelled';
  return received === total ? 'received' : 'active';
}

function timestamp(value) {
  if (!value) return 0;
  const time = Number(value) || Date.parse(value);
  return Number.isFinite(time) && time > 0 ? time : 0;
}

export function completionDate(items, kind) {
  const dates = kind === 'received'
    ? items.filter(item => isReceived(item.status)).map(item => timestamp(item.receivedAt))
    : items.map(item => timestamp(item.cancelledAt));
  return dates.length && dates.every(Boolean) ? Math.max(...dates) : 0;
}

export function setReceiptMetadata(item, previous, now = Date.now()) {
  if (isReceived(item.status) || isCancelledStatus(item.status)) {
    if (previous?.receivedAt) item.receivedAt = previous.receivedAt;
    if (previous?.statusBeforeReceipt) item.statusBeforeReceipt = previous.statusBeforeReceipt;
  }
  if (isReceived(item.status) && !isReceived(previous?.status)) {
    item.receivedAt = now;
    if (previous?.status && !isCancelledStatus(previous.status)) item.statusBeforeReceipt = previous.status;
  }
}

export function receiveItems(items, text, now = Date.now()) {
  let changed = 0;
  for (const item of items) {
    if (isCancelledStatus(item.status) || isReceived(item.status)) continue;
    const previous = { ...item };
    item.status = RECEIVED;
    setReceiptMetadata(item, previous, now);
    item.comments = Array.isArray(item.comments) ? item.comments : [];
    addSystemHistoryComment(item.comments, text, now);
    changed++;
  }
  return changed;
}

export function undoReceipt(items, fallback, text, now = Date.now()) {
  let changed = 0;
  for (const item of items) {
    if (!isReceived(item.status)) continue;
    const previous = item.statusBeforeReceipt && normalizeStatus(item.statusBeforeReceipt);
    const status = RECEIPT_CORRECTIONS.find(value => normalizeStatus(value) === previous) || fallback;
    item.status = status;
    delete item.receivedAt;
    delete item.statusBeforeReceipt;
    item.comments = Array.isArray(item.comments) ? item.comments : [];
    addSystemHistoryComment(item.comments, text, now);
    changed++;
  }
  return changed;
}
