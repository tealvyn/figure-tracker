// js/api.js
import { state, persist, appState, getRegionalRules } from './state.js';
import { toast } from './notifications.js';

const apiCallbacks = {
  render: null,
  showRatesBadge: null,
  updateEurPreview: null
};

export function configureApiCallbacks(callbacks = {}) {
  Object.assign(apiCallbacks, callbacks);
}

function callCallback(name, ...args) {
  const fn = apiCallbacks[name];
  if (typeof fn === 'function') {
    return fn(...args);
  }
  return undefined;
}

export async function fetchRates(force = false) {
  const badge = document.getElementById('ratesBadge');
  const age = Date.now() - (state.ratesAt || 0);
  if (!force && age < 4 * 3600 * 1000 && state.rates.JPY && state.rates.UAH) { callCallback('showRatesBadge'); return; }
  
  if (badge) {
    badge.className = 'rates-badge loading'; 
    badge.textContent = 'Обновляю...';
  }
  
  try {
    const [usdRes, jpyRes, uahRes] = await Promise.all([
      fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json'),
      fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.json'),
      fetch('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/uah.json')
    ]);
    if (!usdRes.ok || !jpyRes.ok || !uahRes.ok) {
      throw new Error('currency-api HTTP error: ' + [usdRes.status, jpyRes.status, uahRes.status].join('/'));
    }
    const usdData = await usdRes.json();
    const jpyData = await jpyRes.json();
    const uahData = await uahRes.json();
    state.rates = {
      EUR: 1,
      USD: +(usdData.usd.eur).toFixed(6),
      JPY: +(jpyData.jpy.eur).toFixed(6),
      UAH: +(uahData.uah.eur).toFixed(6)
    };
    state.ratesAt = Date.now(); 
    persist(); 
    callCallback('showRatesBadge'); 
    toast('Курсы обновлены'); 
    callCallback('updateEurPreview');
  } catch { 
    if (badge) {
      badge.className = 'rates-badge stale';
      badge.textContent = 'Ошибка курсов — нажми для повтора'; 
    }
  }
}

export async function backupToDrive(silent = false) {
  const SCRIPT_URL = state.settings?.scriptUrl;
  if (!SCRIPT_URL) {
    if (!silent) toast('❌ Сначала укажите ссылку на Google Script в Настройках!');
    return;
  }

  const saveBtn = document.getElementById('backupBtnSettings');

  if (!silent && saveBtn) {
    saveBtn.textContent = '⏳ Сохраняю...';
    saveBtn.disabled = true;
  }

  try {
    const res = await fetch(SCRIPT_URL, { method: 'POST', body: JSON.stringify(state) });
    const data = await res.json();

    if (!silent) {
      if (saveBtn) saveBtn.textContent = data.ok ? '✅ Сохранено!' : '❌ Ошибка';
      setTimeout(() => {
        if (saveBtn) { saveBtn.textContent = '☁️ Сохранить'; saveBtn.disabled = false; }
      }, 2000);
      toast(data.ok ? '✅ Сохранено в Google Drive: ' + data.filename : '❌ Ошибка: ' + data.error);
    }
  } catch (err) {
    if (!silent) {
      if (saveBtn) { saveBtn.textContent = '❌ Ошибка'; saveBtn.disabled = false; }
      toast('❌ Не удалось подключиться к Google Drive');
    } else {
      console.warn('[backupToDrive] silent backup failed:', err);
    }
  }
}

export async function loadFromDrive() {
  const SCRIPT_URL = state.settings?.scriptUrl;
  if (!SCRIPT_URL) {
    toast('❌ Сначала укажите ссылку на Google Script в Настройках!');
    return;
  }
  const btn = document.getElementById('loadDriveBtn');
  if (btn) { btn.textContent = '⏳ Загрузка...'; btn.disabled = true; }
  try {
    const res = await fetch(SCRIPT_URL);
    const data = await res.json();
    if (!data.ok) { toast('❌ ' + (data.error || 'Ошибка Drive')); return; }

    const driveCount = data.state?.items?.length || 0;
    const localCount = state.items?.length || 0;

    if (!confirm(`☁️ На Drive: ${driveCount} фигурок\n💾 Локально: ${localCount} фигурок\n\nЗагрузить с Drive?`)) return;
    
    Object.assign(state, data.state);
    state.rates = state.rates && typeof state.rates === 'object' ? { EUR: 1, ...state.rates } : { EUR: 1 };
    state.settings = state.settings && typeof state.settings === 'object' ? state.settings : {};
    state.settings.regionalRules = getRegionalRules(state.settings);
    state.search = state.search && typeof state.search === 'object' ? state.search : {};
    state.search.global = String(state.search.global || '');
    appState.selectedOrder = null;
    persist();
    callCallback('render');
    toast(`☁️ Загружено с Drive: ${driveCount} фигурок`);
  } catch {
    toast('❌ Не удалось подключиться к Drive');
  } finally {
    if (btn) { btn.textContent = '☁️ Загрузить с Drive'; btn.disabled = false; }
  }
}
