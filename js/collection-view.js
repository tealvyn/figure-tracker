// js/collection-view.js
import { state, toEur } from './state.js';
import { H, eur, wrappedEur, calcOrder } from './utils.js';
import { getBadgeClass, isCancelledStatus, isPaidStatus, normalizeStatus, STATUS_KEYS, getActiveCollectionItems } from './status.js';
import { t } from './i18n.js';
import { itemCoverMedia } from './item-media.js';
import { renderMediaTag } from './media-storage.js';
import { isReceived, receiptProgress } from './order-lifecycle.js';

const MONTH_ROOTS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

function orderStatus(order) {
  const statuses = getActiveCollectionItems(order.items).map(item => item.status);
  if (!statuses.length && order.items.length) return 'Отменено';
  if (!statuses.length) return 'Не оплачено';
  if (statuses.every(isReceived)) return 'Получено';
  if (statuses.some(status => status === 'В пути')) return 'В пути';
  if (statuses.every(status => status === 'Полностью оплачено' || isReceived(status) || status === 'В пути')) return 'Полностью оплачено';
  if (statuses.some(status => status === 'Депозит оплачен' || status === 'Полностью оплачено')) return 'Депозит оплачен';
  return 'Не оплачено';
}

const smallCoverClass = 'w-8 h-8 rounded-lg object-cover border border-white/80';

function renderOrderCover(item, media, className) {
  return renderMediaTag(media, className).replace('<img ', `<img data-order-media="${H(item.id)}" `);
}

function parseReleaseDate(dateStr) {
  if (!dateStr) return null;
  const source = dateStr.toLowerCase();
  const month = MONTH_ROOTS.findIndex(root => source.includes(root));
  const yearMatch = source.match(/\d{4}/);
  const year = yearMatch ? parseInt(yearMatch[0], 10) : null;
  return month !== -1 && year ? { month, year } : null;
}

export function getItemTotalEur(item) {
  // Только цена товара, без доставки — доставка отображается отдельно
  return toEur(item.priceOriginal || 0, item.currency || 'EUR');
}

export function getCollectionTotals(orders = []) {
  // Полные итоги (с доставкой и налогами) — для аналитики
  const totals = { total: 0, paid: 0, tax: 0 };
  // Чистые итоги по товарам (без доставки/налогов) — для основного UI
  let goodsTotal = 0, paidDeposit = 0, shippingTotal = 0, taxTotal = 0, remainingGoods = 0;
  totals.remaining = 0;

  orders.forEach(order => {
    order = { ...order, items: getActiveCollectionItems(order.items) };
    if (!order.items.length) return;
    const c = calcOrder(order);
    totals.total += Number(c.total);
    totals.tax += Number(c.alv) + Number(c.customs);
    goodsTotal += Number(c.goodsEur);
    shippingTotal += Number(c.shippingEur);
    taxTotal += Number(c.alv) + Number(c.customs);
    const taxPerItem = order.items.length ? (Number(c.alv) + Number(c.customs)) / order.items.length : 0;
    let orderPaid = 0;
    order.items.forEach(item => {
      const itemTotal = getItemTotalEur(item);
      const deposit = Number(item.deposit) || 0;
      paidDeposit += deposit;
      if (isPaidStatus(item.status)) {
        orderPaid += itemTotal + taxPerItem;
      } else {
        if (normalizeStatus(item.status) === STATUS_KEYS.DEPOSIT_PAID) orderPaid += deposit;
        remainingGoods += Math.max(0, itemTotal - deposit);
      }
    });
    totals.paid += orderPaid;
    if (!order.items.every(isItemReceived)) totals.remaining += Math.max(0, c.total - orderPaid);
  });

  return { ...totals, goodsTotal, paidDeposit, remainingGoods, shippingTotal, taxTotal };
}

function isItemReceived(item) { return isReceived(item.status); }

export function getStatusCounts(orders = []) {
  const statusCounts = { 'Не оплачено': 0, 'Депозит оплачен': 0, 'Полностью оплачено': 0, 'В пути': 0, 'Получено': 0 };
  for (const order of orders) {
    if (order.items.every(item => isCancelledStatus(item.status))) continue;
    const status = orderStatus(order);
    statusCounts[status] = (statusCounts[status] || 0) + 1;
  }
  return statusCounts;
}

export function releaseSortValue(item) {
  const parsed = parseReleaseDate(item.releaseDate);
  if (!parsed) return 999999;
  return parsed.year * 100 + parsed.month;
}

export function renderMiniOrderRows(orders, emptyText) {
  if (!orders.length) return `<div class="dashboard-empty text-slate-400 text-xs p-3 text-center">${emptyText}</div>`;
  return orders.slice(0, 5).map(order => {
    const status = orderStatus(order);
    const c = calcOrder(order);
    const cover = order.items.map(item => ({ item, media: itemCoverMedia(item) })).find(entry => entry.media);
    const displayAmount = c.remainingGoods > 0 ? c.remainingGoods : c.goodsEur;
    return `<button class="dashboard-row glass-section liquid-glass-row rounded-xl w-full flex items-center justify-between gap-2.5 p-2.5 mb-1.5 transition text-left cursor-pointer shadow-2xs" data-shared-type="order" data-shared-source="order-summary" data-shared-id="${H(order.orderNumber)}" onclick="openOrder(this.dataset.sharedId,this)">
      <span class="dashboard-row-main flex items-center gap-2.5 min-w-0">
        ${cover ? renderOrderCover(cover.item, cover.media, smallCoverClass) : `<span class="w-8 h-8 rounded-lg bg-white/50 border border-white/80 flex items-center justify-center text-xs">📦</span>`}
        <span class="min-w-0"><strong class="block text-slate-900 text-xs font-semibold truncate">${H(order.orderName)}</strong><small class="text-slate-500 text-xs">#${H(order.orderNumber)} · ${H(order.store || '—')}</small></span>
      </span>
      <span class="dashboard-row-side flex items-center gap-2 flex-shrink-0">
        <span class="badge ${getBadgeClass(status)}">${H(status)}</span>
        <strong class="text-slate-900 text-xs font-bold">${eur(displayAmount)}</strong>
      </span>
    </button>`;
  }).join('');
}

export function renderReleaseRows(items, emptyText) {
  if (!items.length) return `<div class="dashboard-empty text-slate-400 text-xs p-3 text-center">${emptyText}</div>`;
  return items.slice(0, 5).map(item => {
    const price = getItemTotalEur(item);
    const deposit = Number(item.deposit) || 0;
    const remainingGoods = Math.max(0, price - deposit);
    const displayAmount = deposit > 0 ? remainingGoods : price;
    return `<button class="dashboard-row glass-section liquid-glass-row rounded-xl w-full flex items-center justify-between gap-2.5 p-2.5 mb-1.5 transition text-left cursor-pointer shadow-2xs" data-shared-type="collection" data-shared-id="${H(item.id)}" data-shared-source="release" onclick="openEntityDetail('collection','${H(item.id)}',this)">
      <span class="dashboard-row-main flex items-center gap-2.5 min-w-0">
        ${renderMediaTag(itemCoverMedia(item), smallCoverClass) || `<span class="w-8 h-8 rounded-lg bg-white/50 border border-white/80 flex items-center justify-center text-xs">📅</span>`}
        <span class="min-w-0"><strong class="block text-slate-900 text-xs font-semibold truncate">${H(item.name)}</strong><small class="text-slate-500 text-xs">${H(item.releaseDate || '—')} · ${H(item.store || '—')}</small></span>
      </span>
      <span class="dashboard-row-side flex items-center gap-2 flex-shrink-0">
        <span class="badge ${getBadgeClass(item.status)}">${H(item.status || '—')}</span>
        <strong class="text-slate-900 text-xs font-bold">${eur(displayAmount)}</strong>
      </span>
    </button>`;
  }).join('');
}

function normalizeDueMonth(dueDate) {
  const raw = String(dueDate || '');
  // YYYY-MM or YYYY-MM-DD
  const iso = raw.match(/^(\d{4})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}`;
  // DD.MM.YYYY
  const dmy = raw.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (dmy) return `${dmy[3]}-${String(dmy[2]).padStart(2, '0')}`;
  return null;
}

function taskDueValue(dueDate) {
  if (!dueDate) return 99999999;
  const month = normalizeDueMonth(dueDate);
  if (month) return Number(month.replace('-', '')) * 100;
  return 99999999;
}

function taskBucket(dueDate) {
  if (!dueDate) return 3;
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const month = normalizeDueMonth(dueDate);
  if (!month) return 3;
  if (month < currentMonth) return 0;
  if (month === currentMonth) return 1;
  return 2;
}

function taskDueLabel(dueDate) {
  if (!dueDate) return 'Без срока';
  if (/^\d{4}-\d{2}$/.test(dueDate)) {
    const [year, month] = dueDate.split('-');
    return `${month}.${year}`;
  }
  const date = new Date(dueDate);
  return Number.isNaN(date.getTime()) ? dueDate : date.toLocaleDateString('ru');
}

function taskTypeLabel(type) {
  return {
    payment: 'Оплата',
    shipping: 'Доставка',
    release: 'Релиз',
    check: 'Проверить',
    other: 'Другое'
  }[type] || 'Другое';
}

function collectEntityTasks() {
  const collection = getActiveCollectionItems(state.items || []).flatMap(item => (item.tasks || []).filter(task => !task.done).map(task => ({ type: 'collection', item, task })));
  const wishlist = (state.wishlist || []).flatMap(item => (item.tasks || []).filter(task => !task.done).map(task => ({ type: 'wishlist', item, task })));
  return [...collection, ...wishlist].sort((a, b) => {
    const bucket = taskBucket(a.task.dueDate) - taskBucket(b.task.dueDate);
    if (bucket) return bucket;
    return taskDueValue(a.task.dueDate) - taskDueValue(b.task.dueDate);
  });
}

function renderDashboardTaskRows(tasks) {
  if (!tasks.length) return '';
  return tasks.slice(0, 8).map(({ type, item, task }) => `<div class="dashboard-row dashboard-task-row" role="button" tabindex="0" data-shared-type="${type}" data-shared-id="${H(item.id)}" data-shared-source="task" onclick="openEntityDetail('${type}','${H(item.id)}',this)">
    ${renderMediaTag(itemCoverMedia(item)) || `<span class="dashboard-row-icon">!</span>`}
    <span class="dashboard-row-main"><strong>${H(task.title || 'Задача')}</strong><small>${H(taskDueLabel(task.dueDate))} · ${H(item.name || '—')}</small></span>
    <span class="dashboard-row-side">
      <span class="badge">${H(taskTypeLabel(task.type))}</span>
      <button class="dashboard-task-done" type="button" title="Выполнено" onclick="event.stopPropagation();toggleEntityTask('${type}','${H(item.id)}','${H(task.id)}')">✓</button>
    </span>
  </div>`).join('');
}

export function renderCollectionStatusBar(statusCounts, totalOrders = 0, activeStatus = null) {
  const filters = [
    ['Не оплачено', 'badge-unpaid', '⏳ Не оплачено'],
    ['Депозит оплачен', 'badge-deposit', '💳 Депозит'],
    ['Полностью оплачено', 'badge-paid', '✅ Оплачено'],
    ['В пути', 'badge-paid', '🚚 В пути']
  ];
  return `<div class="status-summary-bar glass-toolbar liquid-glass-card rounded-2xl p-3 flex flex-wrap gap-2 items-center mb-4" data-no-swipe>
    <button type="button" class="badge glass-pill cursor-pointer bg-white/70 hover:bg-white text-slate-800 border border-white/80" aria-pressed="${!activeStatus}" onclick="if(window.resetAllFilters){window.resetAllFilters()}else{appState.filterStatus=null;render()}">${t('common.all')}: ${totalOrders}</button>
    ${filters.map(([status, style, label]) => `<button type="button" class="badge glass-pill ${style} cursor-pointer" aria-pressed="${activeStatus === status}" onclick="appState.filterStatus='${status}';render()">${label}: ${statusCounts[status]}</button>`).join('')}
  </div>`;
}

export function renderOrderGridCards(orders, { archived = false } = {}) {
  if (!orders.length) return `<div class="text-slate-500 py-10 text-center col-span-full">Нет заказов по текущим фильтрам.<br><br><button type="button" class="btn btn-sm" onclick="window.resetAllFilters?.()">Сбросить фильтры</button></div>`;
  return orders.map(order => {
    const c = calcOrder(archived && order.kind === 'received' ? { ...order, items: getActiveCollectionItems(order.items) } : order);
    const status = orderStatus(order);
    const receipt = receiptProgress(order.items);
    const thumbs = order.items.slice(0, 4).map(item => {
      const cover = renderOrderCover(item, itemCoverMedia(item), 'order-grid-thumb');
      return `<span class="order-grid-tile" data-card-media${cover ? '' : ' data-missing-cover aria-hidden="true"'}>${cover}</span>`;
    }).join('');
    const extra = order.items.length > 4 ? `<span class="order-collage-more">+${order.items.length - 4}</span>` : '';
    const orderDate = order.items[0]?.orderDate ? new Date(order.items[0].orderDate).toLocaleDateString('ru') : '—';
    const shipDate = order.items[0]?.shipDate ? new Date(order.items[0].shipDate).toLocaleDateString('ru') : '—';
    return `<button type="button" class="order-grid-card glass-panel liquid-glass-card" data-shared-type="order" data-shared-source="${archived ? 'order-archive' : 'order-grid'}" data-shared-id="${H(order.orderNumber)}" onclick="openOrder(this.dataset.sharedId,this)">
      <div class="order-grid-thumbs" data-thumb-count="${Math.min(order.items.length, 4)}">${thumbs}
        <span class="order-cover-status badge ${getBadgeClass(status)}">${H(status)}</span>${extra}
      </div>
      <div class="order-grid-body">
        <div class="order-grid-name" title="${H(order.orderName)}">${H(order.orderName)}</div>
        <div class="order-grid-meta">${H(order.store || '—')} · #${H(order.orderNumber)}</div>
        <div class="order-grid-meta">${t('spatial.orderFigures', { items: order.items.length })}</div>
        <span class="order-total">${wrappedEur(c.goodsEur)}</span>
        ${!archived && receipt.received && receipt.received < receipt.total ? `<div class="order-grid-meta order-receipt-progress">${t('archive.progress', receipt)}</div>` : ''}
        ${archived ? `<div class="order-grid-meta">${H(t(order.kind === 'received' ? 'archive.receivedOn' : 'cancelled.date'))} · ${H(order.date ? new Date(order.date).toLocaleDateString() : t('archive.unknownDate'))}</div>` : `
        <div class="order-card-dates">
        <div class="order-grid-meta text-slate-500 text-xs">📅 Заказан: ${orderDate}</div>
        <div class="order-grid-meta text-slate-500 text-xs">🚚 Отправлен: ${shipDate}</div>
        </div>`}
      </div>
    </button>`;
  }).join('');
}

export function renderCollectionHome(param1, param2) {
  let orders, allOrders, totals, statusCounts, statusBar, itemCount;
  if (Array.isArray(param1)) {
    orders = param1;
    allOrders = param2 || orders;
    totals = getCollectionTotals(allOrders);
    statusCounts = getStatusCounts(allOrders);
    statusBar = renderCollectionStatusBar(statusCounts, allOrders.length);
    itemCount = getActiveCollectionItems(state.items || []).length;
  } else {
    ({ orders, allOrders, totals, statusCounts, statusBar, itemCount } = param1 || {});
  }
  orders = orders || [];
  allOrders = allOrders || orders;
  totals = totals || getCollectionTotals(allOrders);
  statusCounts = statusCounts || getStatusCounts(allOrders);
  statusBar = statusBar || '';
  if (itemCount === undefined) {
    itemCount = getActiveCollectionItems(state.items || []).length;
  }

  const actionOrders = allOrders
    .filter(order => ['Не оплачено', 'Депозит оплачен'].includes(orderStatus(order)))
    .sort((a, b) => calcOrder(b).remaining - calcOrder(a).remaining);
  const entityTasks = collectEntityTasks();
  const actionList = `${renderDashboardTaskRows(entityTasks)}${renderMiniOrderRows(actionOrders, 'Нет срочных оплат')}`;
  const releaseItems = getActiveCollectionItems(state.items)
    .filter(item => !isReceived(item.status) && item.releaseDate)
    .sort((a, b) => releaseSortValue(a) - releaseSortValue(b));
  const inWork = statusCounts['Не оплачено'] + statusCounts['Депозит оплачен'] + statusCounts['В пути'];

  const wasOpen = document.querySelector('.dashboard-collapsible')?.open ?? false;
  const summaryText = `${orders.length} зак. · ${eur(totals.goodsTotal)} · остаток ${eur(totals.remainingGoods)}`;

  return `<div class="collection-dashboard flex flex-col gap-3">
    <header class="collection-intro">
      <h1 data-i18n="nav.collection">${t('nav.collection')}</h1>
      <p>${t('spatial.collectionCount', { orders: allOrders.length, items: itemCount })}</p>
    </header>
    <dl class="collection-overview">
      <div class="collection-metric glass-panel liquid-glass-card">
        <dt>${t('spatial.collectionPaid')}</dt><dd>${wrappedEur(totals.paid)}</dd>
      </div>
      <div class="collection-metric collection-metric-due glass-panel liquid-glass-card">
        <dt>${t('spatial.collectionDue')}</dt><dd>${wrappedEur(totals.remaining)}</dd>
      </div>
      <div class="collection-metric glass-panel liquid-glass-card">
        <dt>${t('spatial.collectionTransit')}</dt><dd>${statusCounts['В пути']}</dd>
      </div>
    </dl>
    <section class="collection-orders-section">
      <div class="catalog-heading">
        <div>
          <h2>${t('spatial.orders')}</h2>
          <span class="catalog-count">${t('spatial.filteredCount', { orders: orders.length })}</span>
        </div>
        ${orders.length < allOrders.length ? '<button type="button" class="btn btn-sm" onclick="window.resetAllFilters?.()">Сбросить фильтры</button>' : ''}
        ${statusBar}
      </div>
      <div id="ordersGrid" class="orders-grid">${renderOrderGridCards(orders)}</div>
    </section>
    <details class="dashboard-collapsible glass-panel group liquid-glass-card rounded-2xl overflow-hidden mb-1 border border-white/60 shadow-sm"${wasOpen ? ' open' : ''}>
      <summary class="flex items-center justify-between p-3.5 cursor-pointer select-none bg-white/40 hover:bg-white/60 transition">
        <div class="flex items-center gap-3">
          <span class="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
            📊 Сводка и статистика
          </span>
          <span id="quickStatsSummary" class="text-xs font-semibold text-slate-600">${H(summaryText)}</span>
        </div>
        <span class="text-xs font-bold text-emerald-800 group-open:rotate-180 transition-transform duration-200">▼</span>
      </summary>
      <div class="p-4 flex flex-col gap-4 border-t border-white/40">
        <div class="stats-bar grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div class="stat glass-section liquid-glass-card rounded-2xl p-4 flex flex-col justify-between">
            <div class="stat-label text-slate-500 font-bold text-xs uppercase tracking-wider mb-1" data-i18n="dashboard.orders">Заказов</div>
            <div class="stat-val text-slate-900 font-extrabold text-2xl" id="dashOrdersCount">${orders.length}</div>
            <div class="stat-sub text-slate-500 text-xs mt-1 font-medium" id="dashOrdersSub">${itemCount} фигурок · ${inWork} в работе</div>
          </div>
          <div class="stat glass-section liquid-glass-card rounded-2xl p-4 flex flex-col justify-between">
            <div class="stat-label text-slate-500 font-bold text-xs uppercase tracking-wider mb-1" data-i18n="dashboard.goods">Товары</div>
            <div class="stat-val text-slate-900 font-extrabold text-2xl" id="dashGoodsTotal">${eur(totals.goodsTotal)}</div>
            <div class="stat-sub text-slate-500 text-xs mt-1 font-medium">Общая стоимость</div>
          </div>
          <div class="stat glass-section liquid-glass-card rounded-2xl p-4 flex flex-col justify-between">
            <div class="stat-label text-slate-500 font-bold text-xs uppercase tracking-wider mb-1" data-i18n="dashboard.paid">Внесено</div>
            <div class="stat-val text-slate-900 font-extrabold text-2xl" id="dashPaidTotal">${eur(totals.paidDeposit)}</div>
            <div class="stat-sub text-slate-500 text-xs mt-1 font-medium">Депозиты и оплаты</div>
          </div>
          <div class="stat glass-section liquid-glass-card rounded-2xl p-4 flex flex-col justify-between">
            <div class="stat-label text-slate-500 font-bold text-xs uppercase tracking-wider mb-1" data-i18n="dashboard.remaining">Остаток</div>
            <div class="stat-val text-slate-900 font-extrabold text-2xl" id="dashRemainingTotal">${eur(totals.remainingGoods)}</div>
            <div class="stat-sub text-slate-500 text-xs mt-1 font-medium">К оплате за товары</div>
          </div>
        </div>

        <div class="dashboard-focus-grid grid grid-cols-1 md:grid-cols-2 gap-4">
          <section class="dashboard-panel glass-section liquid-glass-card rounded-2xl p-4 shadow-sm text-slate-900 flex flex-col">
            <div class="dashboard-panel-head flex justify-between items-center mb-3">
              <span class="text-slate-900 font-bold text-sm" data-i18n="dashboard.actionNeeded">Нужно действие</span>
              <small class="text-slate-500 text-xs" id="actionNeededCount">${entityTasks.length + actionOrders.length ? `${entityTasks.length + actionOrders.length} пунктов` : 'всё спокойно'}</small>
            </div>
            <div class="dashboard-list flex-1" id="actionNeededList">${entityTasks.length || actionOrders.length ? actionList : '<div class="dashboard-empty text-slate-400 text-xs p-3 text-center" data-i18n="dashboard.noUrgent">Нет срочных действий</div>'}</div>
          </section>
          <section class="dashboard-panel glass-section liquid-glass-card rounded-2xl p-4 shadow-sm text-slate-900 flex flex-col">
            <div class="dashboard-panel-head flex justify-between items-center mb-3">
              <span class="text-slate-900 font-bold text-sm" data-i18n="dashboard.upcomingReleases">Ближайшие релизы</span>
              <small class="text-slate-500 text-xs" id="upcomingReleasesCount">${releaseItems.length ? `${releaseItems.length} позиций` : 'нет дат'}</small>
            </div>
            <div class="dashboard-list flex-1" id="upcomingReleasesList">${renderReleaseRows(releaseItems, 'Нет ближайших релизов')}</div>
          </section>
        </div>

        <div class="chart-card shelf-dashboard-card glass-section liquid-glass-card rounded-2xl p-4 shadow-sm">
          <div class="chart-title text-slate-900 font-bold text-sm mb-3" data-i18n="dashboard.shelfVsDebt">📊 Полочка vs Долги</div>
          <div id="shelfChart"></div>
        </div>
      </div>
    </details>

  </div>`;
}

export const renderCollectionDashboard = renderCollectionHome;

