import { addSystemHistoryComment } from './state.js';
import { isCancelledStatus } from './status.js';

export function cancelOrderItems(items, orderNumber, historyText, now = Date.now()) {
  let changed = 0;
  for (const item of items) {
    if (String(item.orderNumber || 'no-order') !== String(orderNumber) || isCancelledStatus(item.status)) continue;
    item.statusBeforeCancellation = item.status || 'Не оплачено';
    item.cancelledAt = now;
    item.status = 'Отменено';
    item.comments = Array.isArray(item.comments) ? item.comments : [];
    addSystemHistoryComment(item.comments, historyText, now);
    changed++;
  }
  return changed;
}

export function restoreOrderItems(items, orderNumber, historyText, now = Date.now()) {
  let changed = 0;
  for (const item of items) {
    if (String(item.orderNumber || 'no-order') !== String(orderNumber) || !isCancelledStatus(item.status)) continue;
    item.status = item.statusBeforeCancellation && !isCancelledStatus(item.statusBeforeCancellation)
      ? item.statusBeforeCancellation : 'Не оплачено';
    delete item.statusBeforeCancellation;
    delete item.cancelledAt;
    item.comments = Array.isArray(item.comments) ? item.comments : [];
    addSystemHistoryComment(item.comments, historyText, now);
    changed++;
  }
  return changed;
}
