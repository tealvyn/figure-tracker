// js/command-palette.js
import { state } from './state.js';
import { isMotionVisible, setMotionVisible } from './animations.js';

/**
 * Figure Tracker Command Palette & Search Indexer
 * Full keyboard-driven navigation, fast fuzzy matching, and quick actions.
 */

let selectedIndex = 0;
let currentResults = [];
let isInitialized = false;
const paletteMotion = { panel: '.command-palette-box', focus: '#commandPaletteInput' };

// HTML Escaping to prevent XSS
export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

// Regex escape helper
function escapeRegex(string) {
  return String(string).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Extract primary thumbnail URL from entity
export function getThumbnailUrl(item) {
  if (!item) return '';
  const candidates = [
    item.imageUrl,
    item.img,
    item.image,
    item.thumbnail,
    item.cover,
    Array.isArray(item.imgs) ? item.imgs[0] : (typeof item.imgs === 'string' ? item.imgs.split(/[\s,]+/)[0] : null),
    Array.isArray(item.images) ? (item.images[0]?.url || item.images[0]) : null,
    Array.isArray(item.media) ? (item.media[0]?.url || item.media[0]) : null,
    Array.isArray(item.photos) ? (item.photos[0]?.url || item.photos[0]) : null
  ];

  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) {
      return c.trim();
    }
  }
  return '';
}

// Format item price for display
export function formatItemPrice(price, currency) {
  if (price == null || price === '') return '';
  const num = Number(price);
  if (isNaN(num) || num <= 0) return '';
  const curr = currency || 'EUR';
  if (curr === 'JPY') return `¥${Math.round(num).toLocaleString('ru-RU')}`;
  if (curr === 'USD') return `$${num.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  if (curr === 'EUR') return `€${num.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  if (curr === 'UAH') return `${num.toLocaleString('uk-UA')} ₴`;
  return `${num} ${curr}`;
}

// Extract tags as string array
function getTagsList(tags) {
  if (!tags) return [];
  if (Array.isArray(tags)) return tags.map(t => String(t).trim()).filter(Boolean);
  return String(tags).split(',').map(t => t.trim()).filter(Boolean);
}

/**
 * Fuzzy character and substring matching.
 * Contiguous matches score substantially higher than disjoint fuzzy matches.
 */
export function fuzzyMatch(text, query) {
  if (!text || !query) return { matched: false, score: 0 };
  const str = String(text).toLowerCase();
  const q = String(query).trim().toLowerCase();
  if (!q) return { matched: false, score: 0 };

  // 1. Exact match
  if (str === q) {
    return { matched: true, score: 10000 };
  }

  // 2. Starts with query (prefix match)
  if (str.startsWith(q)) {
    return { matched: true, score: 5000 + Math.max(0, 50 - str.length) };
  }

  // 3. Word boundary match
  const wordBoundaryRegex = new RegExp(`(?:^|[\\s/._#()\\-,:;])` + escapeRegex(q));
  if (wordBoundaryRegex.test(str)) {
    const idx = str.indexOf(q);
    return { matched: true, score: 3500 - (idx > 0 ? idx : 0) };
  }

  // 4. Contiguous substring match
  const subIdx = str.indexOf(q);
  if (subIdx !== -1) {
    return { matched: true, score: 2000 - subIdx };
  }

  // 5. Multi-word search
  const words = q.split(/\s+/).filter(Boolean);
  if (words.length > 1) {
    let allWordsFound = true;
    let wordScore = 1500;
    for (const w of words) {
      const wIdx = str.indexOf(w);
      if (wIdx === -1) {
        allWordsFound = false;
        break;
      }
      wordScore += Math.max(0, 100 - wIdx);
    }
    if (allWordsFound) {
      return { matched: true, score: wordScore };
    }
  }

  // 6. Fuzzy character subsequence match (disjoint)
  const chars = q.replace(/\s+/g, '');
  if (chars.length < 2) {
    return { matched: false, score: 0 };
  }

  let charIdx = 0;
  let consecutiveCount = 0;
  let maxConsecutive = 0;
  let gapPenalty = 0;
  let prevFoundIdx = -1;

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const foundIdx = str.indexOf(ch, charIdx);
    if (foundIdx === -1) {
      return { matched: false, score: 0 };
    }

    if (prevFoundIdx !== -1) {
      const gap = foundIdx - prevFoundIdx - 1;
      if (gap === 0) {
        consecutiveCount++;
        if (consecutiveCount > maxConsecutive) maxConsecutive = consecutiveCount;
      } else {
        consecutiveCount = 0;
        gapPenalty += Math.min(gap * 2, 20);
      }
    }

    charIdx = foundIdx + 1;
    prevFoundIdx = foundIdx;
  }

  const fuzzyScore = Math.max(50, 400 + (maxConsecutive * 40) - gapPenalty);
  return { matched: true, score: fuzzyScore };
}

/**
 * Score an indexed item against search query.
 */
export function scoreItem(item, query) {
  if (!query || !query.trim()) {
    if (item.category === 'Действия') return 100;
    if (item.category === 'Навигация') return 90;
    return 0;
  }

  const cleanQuery = query.trim();

  // Test title (most critical)
  const titleResult = fuzzyMatch(item.title, cleanQuery);
  let maxScore = titleResult.matched ? titleResult.score : 0;

  // Test keywords (synonyms for actions)
  if (Array.isArray(item.keywords)) {
    for (const kw of item.keywords) {
      const kwResult = fuzzyMatch(kw, cleanQuery);
      if (kwResult.matched) {
        maxScore = Math.max(maxScore, kwResult.score + 100);
      }
    }
  }

  // Test store / shop
  if (item.store) {
    const storeResult = fuzzyMatch(item.store, cleanQuery);
    if (storeResult.matched) {
      maxScore = Math.max(maxScore, storeResult.score * 0.9);
    }
  }

  // Test tracking
  if (item.tracking) {
    const trackResult = fuzzyMatch(item.tracking, cleanQuery);
    if (trackResult.matched) {
      maxScore = Math.max(maxScore, trackResult.score * 0.95);
    }
  }

  // Test maker / manufacturer
  if (item.maker) {
    const makerResult = fuzzyMatch(item.maker, cleanQuery);
    if (makerResult.matched) {
      maxScore = Math.max(maxScore, makerResult.score * 0.85);
    }
  }

  // Test tags
  if (Array.isArray(item.tags) && item.tags.length > 0) {
    for (const tag of item.tags) {
      const tagResult = fuzzyMatch(tag, cleanQuery);
      if (tagResult.matched) {
        maxScore = Math.max(maxScore, tagResult.score * 0.8);
      }
    }
  }

  // Test subtitle
  if (item.subtitle) {
    const subResult = fuzzyMatch(item.subtitle, cleanQuery);
    if (subResult.matched) {
      maxScore = Math.max(maxScore, subResult.score * 0.75);
    }
  }

  // Test notes
  if (item.notes) {
    const notesResult = fuzzyMatch(item.notes, cleanQuery);
    if (notesResult.matched) {
      maxScore = Math.max(maxScore, notesResult.score * 0.7);
    }
  }

  return maxScore;
}

/**
 * Highlight matched portions with:
 * <mark class="bg-emerald-300/60 text-emerald-950 rounded px-0.5 font-bold">...</mark>
 */
export function highlightMatches(text, query) {
  if (!text) return '';
  const str = String(text);
  if (!query || !query.trim()) return escapeHtml(str);

  const cleanQuery = query.trim();
  const lowerStr = str.toLowerCase();
  const lowerQuery = cleanQuery.toLowerCase();

  // 1. Direct substring match of full query
  const fullIdx = lowerStr.indexOf(lowerQuery);
  if (fullIdx !== -1) {
    const before = escapeHtml(str.slice(0, fullIdx));
    const match = escapeHtml(str.slice(fullIdx, fullIdx + cleanQuery.length));
    const after = highlightMatches(str.slice(fullIdx + cleanQuery.length), query);
    return `${before}<mark class="bg-emerald-300/60 text-emerald-950 rounded px-0.5 font-bold">${match}</mark>${after}`;
  }

  // 2. Multi-word matches
  const words = lowerQuery.split(/\s+/).filter(Boolean);
  const ranges = [];
  for (const word of words) {
    let sIdx = 0;
    while (sIdx < lowerStr.length) {
      const idx = lowerStr.indexOf(word, sIdx);
      if (idx === -1) break;
      ranges.push({ start: idx, end: idx + word.length });
      sIdx = idx + word.length;
    }
  }

  if (ranges.length > 0) {
    ranges.sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [];
    let cur = { ...ranges[0] };
    for (let i = 1; i < ranges.length; i++) {
      if (ranges[i].start <= cur.end) {
        cur.end = Math.max(cur.end, ranges[i].end);
      } else {
        merged.push(cur);
        cur = { ...ranges[i] };
      }
    }
    merged.push(cur);

    let res = '';
    let last = 0;
    for (const r of merged) {
      res += escapeHtml(str.slice(last, r.start));
      res += `<mark class="bg-emerald-300/60 text-emerald-950 rounded px-0.5 font-bold">${escapeHtml(str.slice(r.start, r.end))}</mark>`;
      last = r.end;
    }
    res += escapeHtml(str.slice(last));
    return res;
  }

  // 3. Fuzzy character subsequence match
  const chars = lowerQuery.replace(/\s+/g, '');
  const fuzzyIndices = [];
  let sIdx = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const found = lowerStr.indexOf(ch, sIdx);
    if (found !== -1) {
      fuzzyIndices.push(found);
      sIdx = found + 1;
    } else {
      return escapeHtml(str);
    }
  }

  const fuzzyRanges = [];
  let curRange = { start: fuzzyIndices[0], end: fuzzyIndices[0] + 1 };
  for (let i = 1; i < fuzzyIndices.length; i++) {
    if (fuzzyIndices[i] === curRange.end) {
      curRange.end++;
    } else {
      fuzzyRanges.push(curRange);
      curRange = { start: fuzzyIndices[i], end: fuzzyIndices[i] + 1 };
    }
  }
  fuzzyRanges.push(curRange);

  let res = '';
  let last = 0;
  for (const r of fuzzyRanges) {
    res += escapeHtml(str.slice(last, r.start));
    res += `<mark class="bg-emerald-300/60 text-emerald-950 rounded px-0.5 font-bold">${escapeHtml(str.slice(r.start, r.end))}</mark>`;
    last = r.end;
  }
  res += escapeHtml(str.slice(last));
  return res;
}

/**
 * Builds the static Quick Application Actions
 */
function buildStaticActions() {
  return [
    {
      id: 'action-add-order',
      type: 'action',
      category: 'Действия',
      icon: '🛒',
      title: '+ Добавить заказ',
      subtitle: 'Открыть форму создания нового заказа или фигурки',
      keywords: ['добавить заказ', 'добавить фигурку', 'фигурка', 'новый заказ', 'создать заказ', 'купить', 'order', 'add order', 'new', 'figure'],
      action: () => {
        if (window.clearForm) window.clearForm();
        if (window.openForm) window.openForm();
      }
    },
    {
      id: 'action-add-wish',
      type: 'action',
      category: 'Действия',
      icon: '⭐',
      title: '✨ Добавить в вишлист',
      subtitle: 'Добавить желаемую фигурку в список отслеживания',
      keywords: ['добавить в вишлист', 'вишлист', 'желания', 'хотелка', 'wishlist', 'add wish', 'wish'],
      action: () => {
        if (window.clearWishForm) window.clearWishForm();
        if (window.openWishForm) window.openWishForm();
      }
    },
    {
      id: 'action-toggle-glass',
      type: 'action',
      category: 'Действия',
      icon: '✨',
      title: '🪟 Переключить стиль стекла (Блюр / Прозрачное)',
      subtitle: 'Быстро переключить визуальный стиль карточек интерфейса',
      keywords: ['переключить стиль стекла', 'стиль стекла', 'стекло', 'блюр', 'прозрачное', 'glass', 'blur', 'transparent'],
      action: () => {
        if (window.toggleGlassStyle) window.toggleGlassStyle();
      }
    },
    {
      id: 'action-change-bg',
      type: 'action',
      category: 'Действия',
      icon: '🖼️',
      title: '🖼️ Сменить фоновое фото',
      subtitle: 'Выбрать случайное красивое фоновое изображение из коллекции',
      keywords: ['сменить фоновое фото', 'сменить фон', 'обои', 'фоновое изображение', 'wallpaper', 'background', 'random'],
      action: () => {
        if (window.apply && window.pick) {
          window.apply(window.pick());
        }
      }
    },
    {
      id: 'action-export-json',
      type: 'action',
      category: 'Действия',
      icon: '💾',
      title: '📥 Экспорт данных в JSON',
      subtitle: 'Сохранить резервную копию всей коллекции и настроек на устройство',
      keywords: ['экспорт данных в json', 'экспорт', 'бэкап', 'скачать', 'сохранить json', 'export', 'download', 'backup'],
      action: () => {
        if (window.exportData) {
          window.exportData();
        } else {
          document.getElementById('exportBtn')?.click();
        }
      }
    },
    {
      id: 'action-sync-cloud',
      type: 'action',
      category: 'Действия',
      icon: '☁️',
      title: '☁️ Синхронизация с облаком',
      subtitle: 'Синхронизировать данные с Google Диском',
      keywords: ['синхронизация с облаком', 'синхронизация', 'гугл диск', 'диск', 'облако', 'google drive', 'sync', 'cloud', 'backup'],
      action: () => {
        (window.backupToDrive ? window.backupToDrive(false) : null) || document.getElementById('backupBtn')?.click();
      }
    }
  ];
}

/**
 * Builds Navigation items
 */
function buildNavigationItems() {
  return [
    {
      id: 'nav-collection',
      type: 'navigation',
      category: 'Навигация',
      icon: '📦',
      title: '📦 Перейти: Коллекция и Заказы',
      subtitle: 'Основной список коллекции, заказов и предзаказов',
      keywords: ['перейти коллекция', 'коллекция и заказы', 'заказы', 'коллекция', 'collection', 'orders'],
      action: () => {
        if (window.switchTab) window.switchTab('collection');
      }
    },
    {
      id: 'nav-wishlist',
      type: 'navigation',
      category: 'Навигация',
      icon: '⭐',
      title: '⭐ Перейти: Список желаний (Вишлист)',
      subtitle: 'Таблица желанных фигурок с приоритетами',
      keywords: ['перейти вишлист', 'список желаний', 'вишлист', 'wishlist', 'wishes'],
      action: () => {
        if (window.switchTab) window.switchTab('wishlist');
      }
    },
    {
      id: 'nav-calendar',
      type: 'navigation',
      category: 'Навигация',
      icon: '📅',
      title: '📅 Перейти: Календарь релизов',
      subtitle: 'Расписание релизов фигурок по месяцам и годам',
      keywords: ['перейти календарь', 'календарь релизов', 'календарь', 'релизы', 'даты', 'calendar', 'releases'],
      action: () => {
        if (window.switchTab) window.switchTab('calendar');
      }
    },
    {
      id: 'nav-stats',
      type: 'navigation',
      category: 'Навигация',
      icon: '📊',
      title: '📊 Перейти: Аналитика и Статистика',
      subtitle: 'Графики расходов, распределение по магазинам и статусам',
      keywords: ['перейти аналитика', 'аналитика и статистика', 'аналитика', 'статистика', 'графики', 'stats', 'analytics'],
      action: () => {
        if (window.switchTab) {
          window.switchTab('stats');
          if (!document.getElementById('view-stats') && document.getElementById('view-analytics')) {
            window.switchTab('analytics');
          }
        }
      }
    },
    {
      id: 'nav-gallery',
      type: 'navigation',
      category: 'Навигация',
      icon: '🖼️',
      title: '🖼️ Перейти: Галерея фото',
      subtitle: 'Плиточная галерея фотографий и видео фигурок',
      keywords: ['перейти галерея', 'галерея фото', 'галерея', 'фото', 'картинки', 'gallery', 'photos'],
      action: () => {
        if (window.switchTab) window.switchTab('gallery');
      }
    },
    {
      id: 'nav-shelf',
      type: 'navigation',
      category: 'Навигация',
      icon: '🛋️',
      title: '🛋️ Перейти: Полка',
      subtitle: 'Виртуальная полка с полученными фигурками коллекции',
      keywords: ['перейти полка', 'полка', 'шкаф', 'витрина', 'полученные', 'shelf'],
      action: () => {
        if (window.switchTab) window.switchTab('shelf');
      }
    },
    {
      id: 'nav-settings',
      type: 'navigation',
      category: 'Навигация',
      icon: '⚙️',
      title: '⚙️ Перейти: Настройки',
      subtitle: 'Настройки валют, профиля страны, таможни и Telegram бота',
      keywords: ['перейти настройки', 'настройки', 'параметры', 'конфигурация', 'settings', 'config'],
      action: () => {
        if (window.switchTab) window.switchTab('settings');
      }
    }
  ];
}

/**
 * Builds Collection & Orders items from state.items
 */
function buildCollectionItems() {
  const items = state?.items || window.state?.items || [];
  return items.map(item => {
    const store = item.store || item.shop || '';
    const tracking = item.tracking || item.trackNumber || item.trackingNumber || '';
    const maker = item.maker || item.manufacturer || '';
    const tags = getTagsList(item.tags);
    const notes = item.notes || item.note || '';
    const image = getThumbnailUrl(item);
    const priceVal = item.priceOriginal ?? item.price;
    const badge = formatItemPrice(priceVal, item.currency);

    const subtitleParts = [];
    if (maker) subtitleParts.push(maker);
    if (store) subtitleParts.push(store);
    if (tracking) subtitleParts.push(`Трек: ${tracking}`);
    if (item.releaseDate) subtitleParts.push(item.releaseDate);
    if (tags.length > 0) subtitleParts.push(tags.join(', '));
    if (notes && !tracking && !maker) subtitleParts.push(notes);

    return {
      id: item.id,
      type: 'collection',
      category: 'Коллекция',
      icon: '📦',
      image,
      title: item.name || item.orderName || 'Без названия',
      subtitle: subtitleParts.join(' · '),
      store,
      tracking,
      maker,
      tags,
      notes,
      price: priceVal,
      currency: item.currency || 'EUR',
      badge,
      action: () => {
        if (typeof window.openEntityDetail === 'function') {
          window.openEntityDetail('collection', item.id);
        } else if (typeof window.openModal === 'function') {
          window.openModal(item.id);
        }
      }
    };
  });
}

/**
 * Builds Wishlist items from state.wishlist
 */
function buildWishlistItems() {
  const wishlist = state?.wishlist || window.state?.wishlist || [];
  return wishlist.map(item => {
    const store = item.store || '';
    const maker = item.maker || item.manufacturer || '';
    const notes = item.notes || item.note || '';
    const tags = getTagsList(item.tags);
    const image = getThumbnailUrl(item);
    const priceVal = item.priceOriginal ?? item.price;
    const badge = formatItemPrice(priceVal, item.currency);

    const subtitleParts = [];
    if (maker) subtitleParts.push(maker);
    if (store) subtitleParts.push(store);
    if (item.priority) {
      const pLabel = item.priority === 'high' ? 'Высокий' : item.priority === 'low' ? 'Низкий' : 'Средний';
      subtitleParts.push(`Приоритет: ${pLabel}`);
    }
    if (tags.length > 0) subtitleParts.push(tags.join(', '));
    if (notes) subtitleParts.push(notes);

    return {
      id: item.id,
      type: 'wishlist',
      category: 'Вишлист',
      icon: '⭐',
      image,
      title: item.name || 'Без названия',
      subtitle: subtitleParts.join(' · '),
      store,
      maker,
      notes,
      tags,
      price: priceVal,
      currency: item.currency || 'EUR',
      badge,
      action: () => {
        if (typeof window.openEntityDetail === 'function') {
          window.openEntityDetail('wishlist', item.id);
        }
      }
    };
  });
}

/**
 * Get all indexed items for searching
 */
export function getSearchIndex() {
  return [
    ...buildStaticActions(),
    ...buildNavigationItems(),
    ...buildCollectionItems(),
    ...buildWishlistItems()
  ];
}

/**
 * Search the index with query
 */
export function searchIndex(query = '') {
  const cleanQuery = String(query).trim();

  // If query is empty, show default recommended Actions and Navigation items
  if (!cleanQuery) {
    const actions = buildStaticActions();
    const navigation = buildNavigationItems();
    return {
      groups: [
        { name: 'Действия', items: actions },
        { name: 'Навигация', items: navigation }
      ],
      flatItems: [...actions, ...navigation]
    };
  }

  const allItems = getSearchIndex();
  const scored = [];

  for (const item of allItems) {
    const score = scoreItem(item, cleanQuery);
    if (score > 0) {
      scored.push({ item, score });
    }
  }

  // Sort descending by score: contiguous substring matches score much higher than disjoint fuzzy matches
  scored.sort((a, b) => b.score - a.score);

  // Limit to top 50 matches for performance
  const topMatches = scored.slice(0, 50);

  // Group by category, ordering groups by the score of their top match
  const groupMap = new Map();
  for (const match of topMatches) {
    const cat = match.item.category || 'Другое';
    if (!groupMap.has(cat)) {
      groupMap.set(cat, []);
    }
    groupMap.get(cat).push(match.item);
  }

  const groups = [];
  const flatItems = [];
  for (const [name, items] of groupMap.entries()) {
    groups.push({ name, items });
    flatItems.push(...items);
  }

  return { groups, flatItems };
}

/**
 * Update UI visual highlight on selected item
 */
export function updateActiveSelection(shouldScroll = true) {
  const resultsContainer = document.getElementById('commandPaletteResults');
  if (!resultsContainer) return;

  const itemEls = resultsContainer.querySelectorAll('.command-palette-item');
  itemEls.forEach((el) => {
    const idx = Number(el.dataset.paletteIndex);
    const isSelected = idx === selectedIndex;

    el.setAttribute('aria-selected', isSelected ? 'true' : 'false');

    if (isSelected) {
      el.classList.add(
        'bg-emerald-300/40',
        'border-emerald-400/60',
        'shadow-xs',
        'command-palette-item-selected',
        'font-medium',
        'text-emerald-950'
      );
      el.classList.remove('hover:bg-white/50', 'border-transparent', 'text-slate-700');
      if (shouldScroll) {
        el.scrollIntoView({ block: 'nearest' });
      }
    } else {
      el.classList.remove(
        'bg-emerald-300/40',
        'border-emerald-400/60',
        'shadow-xs',
        'command-palette-item-selected',
        'font-medium',
        'text-emerald-950'
      );
      el.classList.add('hover:bg-white/50', 'border-transparent', 'text-slate-700');
    }
  });
}

/**
 * Execute item action and close palette
 */
export function executeItem(index) {
  const item = currentResults[index];
  if (!item) return;

  closeCommandPalette();

  if (typeof item.action === 'function') {
    try {
      item.action();
    } catch (err) {
      console.error('[CommandPalette] Error executing item handler:', err);
    }
  }
}

/**
 * Render search results to the DOM container
 */
export function renderResults(query = '') {
  const resultsContainer = document.getElementById('commandPaletteResults');
  if (!resultsContainer) return;

  const { groups, flatItems } = searchIndex(query);
  currentResults = flatItems;

  if (flatItems.length === 0) {
    if (query && query.trim()) {
      resultsContainer.innerHTML = `
        <div class="py-10 px-4 text-center text-slate-400 text-xs">
          <div class="text-2xl mb-2 select-none">🔍</div>
          <div class="text-slate-600 font-medium">Ничего не найдено по запросу «<span class="font-bold text-slate-800">${escapeHtml(query.trim())}</span>»</div>
          <div class="text-[11px] text-slate-400 mt-1">Попробуйте ввести другое название, магазин или трек-номер</div>
        </div>
      `;
    } else {
      resultsContainer.innerHTML = `
        <div class="py-10 px-4 text-center text-slate-400 text-xs">
          <div class="text-slate-500">Нет доступных действий</div>
        </div>
      `;
    }
    return;
  }

  if (selectedIndex < 0 || selectedIndex >= currentResults.length) {
    selectedIndex = 0;
  }

  let html = '';
  let currentIndex = 0;

  for (const group of groups) {
    if (!group.items.length) continue;

    html += `
      <div class="command-palette-group-header flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500 px-3 pt-2.5 pb-1 select-none">
        <span>${escapeHtml(group.name)}</span>
        <span class="text-[10px] font-semibold text-slate-400">${group.items.length}</span>
      </div>
    `;

    for (const item of group.items) {
      const isSelected = currentIndex === selectedIndex;
      const flatIndex = currentIndex;
      currentIndex++;

      html += `
        <div class="command-palette-item glass-pill flex items-center justify-between gap-3 px-3 py-2 rounded-2xl cursor-pointer transition select-none ${isSelected ? 'bg-emerald-300/40 border border-emerald-400/60 shadow-xs command-palette-item-selected font-medium text-emerald-950' : 'hover:bg-white/50 border border-transparent text-slate-700'}"
             data-palette-index="${flatIndex}"
             role="option"
             aria-selected="${isSelected ? 'true' : 'false'}">
          <div class="flex items-center gap-3 min-w-0 flex-1">
            <div class="w-8 h-8 rounded-xl bg-white/70 border border-white/80 flex items-center justify-center flex-shrink-0 overflow-hidden shadow-2xs">
              ${item.image
                ? `<img src="${escapeHtml(item.image)}" class="w-full h-full object-cover" alt="" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='flex';" /><span class="text-xs" style="display:none;">${item.icon || '📦'}</span>`
                : `<span class="text-xs">${item.icon || '📦'}</span>`}
            </div>
            <div class="flex flex-col min-w-0 flex-1 leading-snug">
              <span class="text-xs font-semibold text-slate-900 truncate">
                ${highlightMatches(item.title, query)}
              </span>
              ${item.subtitle ? `
                <span class="text-[11px] text-slate-500 truncate mt-0.5">
                  ${highlightMatches(item.subtitle, query)}
                </span>
              ` : ''}
            </div>
          </div>
          <div class="flex items-center gap-2 flex-shrink-0 text-right">
            ${item.badge ? `
              <span class="text-xs font-bold text-emerald-800 bg-emerald-100/80 px-2 py-0.5 rounded-lg border border-emerald-200/60 shadow-2xs">
                ${escapeHtml(item.badge)}
              </span>
            ` : ''}
            <span class="text-[10px] font-bold text-slate-500 bg-white/60 px-2 py-0.5 rounded-lg border border-white/80 shadow-2xs">
              ${escapeHtml(item.category)}
            </span>
          </div>
        </div>
      `;
    }
  }

  resultsContainer.innerHTML = `<div class="flex flex-col gap-1" role="presentation" data-rubber-list>${html}</div>`;

  // Bind mouse events on rendered items
  const itemEls = resultsContainer.querySelectorAll('.command-palette-item');
  itemEls.forEach((el) => {
    el.addEventListener('mouseenter', () => {
      const idx = Number(el.dataset.paletteIndex);
      if (!isNaN(idx) && idx !== selectedIndex) {
        selectedIndex = idx;
        updateActiveSelection(false);
      }
    });

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const idx = Number(el.dataset.paletteIndex);
      if (!isNaN(idx)) {
        executeItem(idx);
      }
    });
  });

  updateActiveSelection(false);
}

/**
 * Ensure #commandPaletteOverlay exists in DOM
 */
export function ensureOverlay() {
  let overlay = document.getElementById('commandPaletteOverlay');
  if (overlay) return overlay;

  if (typeof document === 'undefined') return null;

  overlay = document.createElement('div');
  overlay.id = 'commandPaletteOverlay';
  overlay.className = 'command-palette-overlay fixed inset-0 z-[1200] bg-black/60 backdrop-blur-md flex items-start justify-center pt-[12vh] p-4';
  overlay.style.display = 'none';
  overlay.onclick = function (e) {
    if (e.target === this) closeCommandPalette();
  };

  overlay.innerHTML = `
    <div class="command-palette-box glass-menu max-w-xl w-full liquid-glass rounded-3xl p-4 shadow-2xl border border-white/80 flex flex-col gap-3 max-h-[80vh]" onclick="event.stopPropagation()">
      <div class="glass-section flex items-center gap-2.5 px-3.5 py-2.5 bg-white/60 backdrop-blur-md border border-white/70 rounded-2xl shadow-sm focus-within:ring-2 focus-within:ring-emerald-400/50 transition">
        <span class="text-slate-500 font-bold text-sm select-none">⌘</span>
        <input id="commandPaletteInput" type="text" class="flex-1 bg-transparent text-xs md:text-sm font-medium text-slate-900 placeholder-slate-400 focus:outline-none" placeholder="Введите команду или название фигурки... (Alt+K)" autocomplete="off" />
        <kbd class="px-2 py-0.5 rounded-lg bg-white/80 hover:bg-white text-[10px] font-bold text-slate-500 border border-slate-200 shadow-xs cursor-pointer select-none transition" onclick="closeCommandPalette()">ESC</kbd>
      </div>
      <div id="commandPaletteResults" class="flex-1 overflow-y-auto max-h-[55vh] pr-1 custom-scroll" role="listbox" data-rubber-scroll></div>
      <div class="flex items-center justify-between pt-2 border-t border-white/40 text-[11px] font-semibold text-slate-500 px-1 select-none">
        <div class="flex items-center gap-3">
          <span class="flex items-center gap-1"><kbd class="px-1.5 py-0.5 rounded bg-white/60 border border-white/80 text-[10px]">↑</kbd><kbd class="px-1.5 py-0.5 rounded bg-white/60 border border-white/80 text-[10px]">↓</kbd> Навигация</span>
          <span class="flex items-center gap-1"><kbd class="px-1.5 py-0.5 rounded bg-white/60 border border-white/80 text-[10px]">↵</kbd> Выбрать</span>
        </div>
        <span class="text-[10px] text-slate-400">Alt + K для закрытия, Esc для выхода</span>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);
  return overlay;
}

/**
 * Open command palette
 */
export function openCommandPalette() {
  const overlay = document.getElementById('commandPaletteOverlay') || ensureOverlay();
  if (!overlay) return;

  const input = document.getElementById('commandPaletteInput');
  if (input) {
    input.value = '';
  }

  selectedIndex = 0;
  renderResults('');
  setMotionVisible(overlay, true, paletteMotion);

  if (input) {
    input.focus({ preventScroll: true });
    input.select?.();
  }
}

/**
 * Close command palette
 */
export function closeCommandPalette() {
  setMotionVisible(document.getElementById('commandPaletteOverlay'), false, paletteMotion);
}

/**
 * Toggle command palette visibility
 */
export function toggleCommandPalette() {
  const overlay = document.getElementById('commandPaletteOverlay');
  const isOpen = isMotionVisible(overlay);
  if (isOpen) {
    closeCommandPalette();
  } else {
    openCommandPalette();
  }
}

/**
 * Initialize event handlers and palette DOM
 */
export function initCommandPalette() {
  if (isInitialized) return;

  const overlay = ensureOverlay();
  const input = document.getElementById('commandPaletteInput');

  if (input) {
    input.addEventListener('input', (e) => {
      selectedIndex = 0;
      renderResults(e.target.value);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentResults.length > 0) {
          selectedIndex = (selectedIndex + 1) % currentResults.length;
          updateActiveSelection(true);
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentResults.length > 0) {
          selectedIndex = (selectedIndex - 1 + currentResults.length) % currentResults.length;
          updateActiveSelection(true);
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (currentResults.length > 0 && selectedIndex >= 0 && selectedIndex < currentResults.length) {
          executeItem(selectedIndex);
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
      }
    });
  }

  // Global keybindings
  window.addEventListener('keydown', (e) => {
    // Primary shortcut: Alt + K (supporting English 'k'/'K', Russian 'л'/'Л', and code 'KeyK')
    const isAltK = e.altKey && (
      e.code === 'KeyK' ||
      e.key === 'k' || e.key === 'K' ||
      e.key === 'л' || e.key === 'Л' ||
      e.keyCode === 75
    );

    // Secondary shortcut: Ctrl + Space (or Cmd + Space)
    const isCtrlSpace = (e.ctrlKey || e.metaKey) && (
      e.code === 'Space' || e.key === ' ' || e.keyCode === 32
    );

    // Condition and blocking
    if (isAltK || isCtrlSpace) {
      e.preventDefault();
      e.stopPropagation();
      toggleCommandPalette();
      return;
    }

    // Escape closes palette if open
    if (e.key === 'Escape') {
      const currentOverlay = document.getElementById('commandPaletteOverlay');
      if (isMotionVisible(currentOverlay)) {
        e.preventDefault();
        e.stopPropagation();
        closeCommandPalette();
      }
    }
  }, true);

  if (overlay) {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) {
        closeCommandPalette();
      }
    });
  }

  isInitialized = true;
}

// Window bindings
if (typeof window !== 'undefined') {
  window.openCommandPalette = openCommandPalette;
  window.closeCommandPalette = closeCommandPalette;
  window.toggleCommandPalette = toggleCommandPalette;
  window.initCommandPalette = initCommandPalette;
}

// Auto-initialize when document is ready
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => initCommandPalette());
  } else {
    initCommandPalette();
  }
}

export default {
  openCommandPalette,
  closeCommandPalette,
  toggleCommandPalette,
  initCommandPalette,
  getSearchIndex,
  searchIndex,
  highlightMatches,
  renderResults,
  updateActiveSelection,
  executeItem
};
