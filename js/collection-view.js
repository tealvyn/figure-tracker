// js/collection-view.js
import { state, toEur } from './state.js';
import { H, eur, calcOrder } from './utils.js';
import { getBadgeClass } from './status.js';

const MONTH_ROOTS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

function orderStatus(order) {
  const statuses = order.items.map(item => item.status);
  if (!statuses.length) return 'Не оплачено';
  if (statuses.every(status => status === 'Получено')) return 'Получено';
  if (statuses.some(status => status === 'В пути')) return 'В пути';
  if (statuses.every(status => status === 'Полностью оплачено' || status === 'Получено' || status === 'В пути')) return 'Полностью оплачено';
  if (statuses.some(status => status === 'Депозит оплачен' || status === 'Полностью оплачено')) return 'Депозит оплачен';
  return 'Не оплачено';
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
  let goodsTotal = 0, paidDeposit = 0, shippingTotal = 0, taxTotal = 0;

  orders.forEach(order => {
    const c = calcOrder(order);
    totals.total += Number(c.total);
    totals.tax += Number(c.alv) + Number(c.customs);
    goodsTotal += Number(c.goodsEur);
    shippingTotal += Number(c.shippingEur);
    taxTotal += Number(c.alv) + Number(c.customs);
    const taxPerItem = order.items.length ? (Number(c.alv) + Number(c.customs)) / order.items.length : 0;
    order.items.forEach(item => {
      const itemTotal = getItemTotalEur(item);
      const deposit = Number(item.deposit) || 0;
      paidDeposit += deposit;
      if (item.status === 'Получено') totals.paid += itemTotal + taxPerItem;
      else if (item.status === 'В пути' || item.status === 'Полностью оплачено') totals.paid += itemTotal + taxPerItem;
      else if (item.status === 'Депозит оплачен') totals.paid += deposit;
    });
  });
  totals.remaining = totals.total - totals.paid;

  // Остаток только за товары (главная цифра в UI)
  const remainingGoods = Math.max(0, goodsTotal - paidDeposit);

  return { ...totals, goodsTotal, paidDeposit, remainingGoods, shippingTotal, taxTotal };
}

export function getStatusCounts(orders = []) {
  const statusCounts = { 'Не оплачено': 0, 'Депозит оплачен': 0, 'Полностью оплачено': 0, 'В пути': 0, 'Получено': 0 };
  for (const order of orders) {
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
  if (!orders.length) return `<div class="dashboard-empty">${emptyText}</div>`;
  return orders.slice(0, 5).map(order => {
    const status = orderStatus(order);
    const c = calcOrder(order);
    const img = order.items.find(item => item.imageUrl)?.imageUrl;
    // Показываем чистый остаток по товарам (без доставки/налогов)
    const displayAmount = c.remainingGoods > 0 ? c.remainingGoods : c.goodsEur;
    return `<button class="dashboard-row" onclick="appState.selectedOrder='${H(order.orderNumber)}';render();">
      ${img ? `<img src="${H(img)}" alt="" loading="lazy" onerror="this.style.opacity='.1'">` : `<span class="dashboard-row-icon">📦</span>`}
      <span class="dashboard-row-main"><strong>${H(order.orderName)}</strong><small>#${H(order.orderNumber)} · ${H(order.store || '—')}</small></span>
      <span class="dashboard-row-side"><span class="badge ${getBadgeClass(status)}">${H(status)}</span><b>${eur(displayAmount)}</b></span>
    </button>`;
  }).join('');
}

export function renderReleaseRows(items, emptyText) {
  if (!items.length) return `<div class="dashboard-empty">${emptyText}</div>`;
  return items.slice(0, 5).map(item => {
    // Чистая цена товара (без доставки)
    const price = getItemTotalEur(item);
    const deposit = Number(item.deposit) || 0;
    const remainingGoods = Math.max(0, price - deposit);
    const displayAmount = deposit > 0 ? remainingGoods : price;
    return `<button class="dashboard-row" onclick="openEntityDetail('collection','${H(item.id)}')">
      ${item.imageUrl ? `<img src="${H(item.imageUrl)}" alt="" loading="lazy" onerror="this.style.opacity='.1'">` : `<span class="dashboard-row-icon">📅</span>`}
      <span class="dashboard-row-main"><strong>${H(item.name)}</strong><small>${H(item.releaseDate || '—')} · ${H(item.store || '—')}</small></span>
      <span class="dashboard-row-side"><span class="badge ${getBadgeClass(item.status)}">${H(item.status || '—')}</span><b>${eur(displayAmount)}</b></span>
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
  const collection = (state.items || []).flatMap(item => (item.tasks || []).filter(task => !task.done).map(task => ({ type: 'collection', item, task })));
  const wishlist = (state.wishlist || []).flatMap(item => (item.tasks || []).filter(task => !task.done).map(task => ({ type: 'wishlist', item, task })));
  return [...collection, ...wishlist].sort((a, b) => {
    const bucket = taskBucket(a.task.dueDate) - taskBucket(b.task.dueDate);
    if (bucket) return bucket;
    return taskDueValue(a.task.dueDate) - taskDueValue(b.task.dueDate);
  });
}

function renderDashboardTaskRows(tasks) {
  if (!tasks.length) return '';
  return tasks.slice(0, 8).map(({ type, item, task }) => `<div class="dashboard-row dashboard-task-row" role="button" tabindex="0" onclick="openEntityDetail('${type}','${H(item.id)}')">
    ${item.imageUrl ? `<img src="${H(item.imageUrl)}" alt="" loading="lazy" onerror="this.style.opacity='.1'">` : `<span class="dashboard-row-icon">!</span>`}
    <span class="dashboard-row-main"><strong>${H(task.title || 'Задача')}</strong><small>${H(taskDueLabel(task.dueDate))} · ${H(item.name || '—')}</small></span>
    <span class="dashboard-row-side">
      <span class="badge">${H(taskTypeLabel(task.type))}</span>
      <button class="dashboard-task-done" type="button" title="Выполнено" onclick="event.stopPropagation();toggleEntityTask('${type}','${H(item.id)}','${H(task.id)}')">✓</button>
    </span>
  </div>`).join('');
}

export function renderCollectionStatusBar(statusCounts, totalOrders = 0) {
  return `<div class="status-filter-row">
    <span class="badge" style="cursor:pointer;background:var(--line);" onclick="if(window.resetAllFilters){window.resetAllFilters()}else{appState.filterStatus=null;render()}">Все: ${totalOrders}</span>
    <span class="badge badge-unpaid" style="cursor:pointer;" onclick="appState.filterStatus='Не оплачено';render()">⏳ Не оплачено: ${statusCounts['Не оплачено']}</span>
    <span class="badge badge-deposit" style="cursor:pointer;" onclick="appState.filterStatus='Депозит оплачен';render()">💳 Депозит: ${statusCounts['Депозит оплачен']}</span>
    <span class="badge badge-paid" style="cursor:pointer;" onclick="appState.filterStatus='Полностью оплачено';render()">✅ Оплачено: ${statusCounts['Полностью оплачено']}</span>
    <span class="badge badge-paid" style="cursor:pointer;" onclick="appState.filterStatus='В пути';render()">🚚 В пути: ${statusCounts['В пути']}</span>
    <span class="badge badge-received" style="cursor:pointer;" onclick="appState.filterStatus='Получено';render()">📦 Получено: ${statusCounts['Получено']}</span>
  </div>`;
}

export function renderOrderGridCards(orders) {
  if (!orders.length) return `<div style="color:var(--muted);padding:40px 0;text-align:center;grid-column:1/-1;">Нет заказов по текущим фильтрам.<br><br><button type="button" class="btn btn-sm" onclick="window.resetAllFilters?.()">Сбросить фильтры</button></div>`;
  return orders.map(order => {
    const c = calcOrder(order);
    const status = orderStatus(order);
    const thumbs = order.items.slice(0, 4).map(item =>
      item.imageUrl
        ? `<img class="order-grid-thumb" src="${H(item.imageUrl)}" alt="" loading="lazy" onerror="this.style.opacity='.1'">`
        : `<div class="order-grid-thumb" style="display:flex;align-items:center;justify-content:center;font-size:20px;">📦</div>`
    ).join('');
    const extra = order.items.length > 4 ? `<div class="order-grid-thumb order-thumb-more">+${order.items.length - 4}</div>` : '';
    const orderDate = order.items[0]?.orderDate ? new Date(order.items[0].orderDate).toLocaleDateString('ru') : '—';
    const shipDate = order.items[0]?.shipDate ? new Date(order.items[0].shipDate).toLocaleDateString('ru') : '—';
    return `<div class="order-grid-card fade-in" style="animation-delay:160ms" onclick="appState.selectedOrder='${H(order.orderNumber)}';render();">
      <div class="order-grid-thumbs">${thumbs}${extra}</div>
      <div class="order-grid-body">
        <div class="order-grid-name">${H(order.orderName)}</div>
        <div class="order-grid-meta">#${H(order.orderNumber)} · ${H(order.store || '—')}</div>
        <div class="order-grid-meta">📅 Заказан: ${orderDate}</div>
        <div class="order-grid-meta">🚚 Отправлен: ${shipDate}</div>
        <div class="order-grid-footer">
          <span class="badge ${getBadgeClass(status)}">${H(status)}</span>
          <span class="order-total">${eur(c.goodsEur)}</span>
        </div>
      </div>
    </div>`;
  }).join('');
}

export function renderCollectionHome({ orders, allOrders, totals, statusCounts, statusBar, itemCount }) {
  const actionOrders = allOrders
    .filter(order => ['Не оплачено', 'Депозит оплачен'].includes(orderStatus(order)))
    .sort((a, b) => calcOrder(b).remaining - calcOrder(a).remaining);
  const entityTasks = collectEntityTasks();
  const actionList = `${renderDashboardTaskRows(entityTasks)}${renderMiniOrderRows(actionOrders, 'Нет срочных оплат')}`;
  const releaseItems = state.items
    .filter(item => item.status !== 'Получено' && item.releaseDate)
    .sort((a, b) => releaseSortValue(a) - releaseSortValue(b));
  const inWork = statusCounts['Не оплачено'] + statusCounts['Депозит оплачен'] + statusCounts['В пути'];

  return `<div class="collection-dashboard">
    <div class="stats-bar dashboard-stats">
      <div class="stat"><div class="stat-label">Заказов</div><div class="stat-val">${orders.length}</div><div class="stat-sub">${itemCount} фигурок · ${inWork} в работе</div></div>
      <div class="stat"><div class="stat-label">Товары</div><div class="stat-val">${eur(totals.goodsTotal)}</div></div>
      <div class="stat"><div class="stat-label">Внесено</div><div class="stat-val">${eur(totals.paidDeposit)}</div></div>
      <div class="stat"><div class="stat-label">Остаток</div><div class="stat-val" style="color:var(--yellow)">${eur(totals.remainingGoods)}</div></div>
    </div>

    <div class="dashboard-focus-grid">
      <section class="dashboard-panel">
        <div class="dashboard-panel-head"><span>Нужно действие</span><small>${entityTasks.length + actionOrders.length ? `${entityTasks.length + actionOrders.length} пунктов` : 'всё спокойно'}</small></div>
        <div class="dashboard-list">${entityTasks.length || actionOrders.length ? actionList : '<div class="dashboard-empty">Нет срочных действий</div>'}</div>
      </section>
      <section class="dashboard-panel">
        <div class="dashboard-panel-head"><span>Ближайшие релизы</span><small>${releaseItems.length ? `${releaseItems.length} позиций` : 'нет дат'}</small></div>
        <div class="dashboard-list">${renderReleaseRows(releaseItems, 'Нет ближайших релизов')}</div>
      </section>
    </div>

    <div class="chart-card shelf-dashboard-card">
      <div class="chart-title">📊 Полочка vs Долги</div>
      <div id="shelfChart"></div>
    </div>

    ${statusBar}

    <div class="dashboard-section-head"><div><strong>Заказы</strong><span>${orders.length} по текущим фильтрам ${orders.length < allOrders.length ? `<button type="button" class="btn btn-sm" style="margin-left:8px;padding:2px 8px;font-size:12px;cursor:pointer;" onclick="window.resetAllFilters?.()">Сбросить фильтры</button>` : ''}</span></div></div>
    <div class="orders-grid fade-in" style="animation-delay:120ms">${renderOrderGridCards(orders)}</div>
  </div>`;
}
