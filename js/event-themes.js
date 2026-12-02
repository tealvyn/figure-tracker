import { onMotionChange, getMotionQuality } from './animations.js';
import { getLang, applyI18n, t } from './i18n.js';
import { state, persist } from './state.js';
import { H, uuid } from './utils.js';
import { initEventDecorations } from './event-decorations.js';

function theme(id, ru, en, start, end, type, colors, background = {}) {
  const [lightAccent, darkAccent, edge, indicator, glow, gradient] = colors;
  return {
    id, name: { ru, en }, start, end, annual: true, type, priority: type === 'holiday' ? 100 : 10,
    palette: { lightAccent, darkAccent, edge, indicator },
    background: { glow, gradient, angle: 135, position: '78% 22%', strength: '37%', ...background }
  };
}

export const EVENT_THEMES = [
  theme('valentine', 'День святого Валентина', 'Valentine’s Day', '02-10', '02-15', 'holiday',
    ['#8f2356', '#ffbad7', '#ff92c0', '#ec629e', '#ff76ab', '#a94878']),
  theme('miku-day', 'День Мику', 'Miku Day', '03-07', '03-10', 'holiday',
    ['#006465', '#9df9ed', '#7de5ed', '#36c5d3', '#37d9cf', '#376eaf'], { angle: 150 }),
  theme('sakura', 'Сакура', 'Sakura', '03-20', '04-30', 'season',
    ['#8c355e', '#ffd0e2', '#ffb4d1', '#ef8eb4', '#ffb0d4', '#9d739f']),
  theme('summer', 'Лето', 'Summer', '06-01', '08-31', 'season',
    ['#245d50', '#c6f49e', '#c5e985', '#9ac565', '#f3d16f', '#619d70'], { position: '22% 12%' }),
  theme('miku-birthday', 'День рождения Мику', 'Miku’s Birthday', '08-29', '09-02', 'holiday',
    ['#005b62', '#9df7ea', '#86eae0', '#53d4cb', '#48f2d5', '#a973c7']),
  theme('autumn', 'Осень', 'Autumn', '09-01', '10-19', 'season',
    ['#824018', '#ffd291', '#ffb97c', '#dc9459', '#efad5a', '#a05a50'], { angle: 118 }),
  theme('halloween', 'Хэллоуин', 'Halloween', '10-20', '11-02', 'holiday',
    ['#863816', '#ffcf9e', '#d480fb', '#f1985d', '#ef944b', '#7334a0'], { strength: '46%' }),
  theme('winter', 'Зима', 'Winter', '12-01', '02-last', 'season',
    ['#264e83', '#c0e4ff', '#addefe', '#7fb7e5', '#a1d7fc', '#546ea7']),
  theme('christmas', 'Рождество', 'Christmas', '12-15', '12-26', 'holiday',
    ['#8f2c42', '#ffd3af', '#f3b67e', '#d78d72', '#eb9866', '#358266'], { angle: 155 }),
  theme('new-year', 'Новый год', 'New Year', '12-27', '01-07', 'holiday',
    ['#694b2f', '#ffe4af', '#dde7fa', '#e0b16c', '#f8cd8c', '#687da9'])
];

const annualDate = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]|last)$/;
const absoluteDate = /^(\d{4})-(\d{2})-(\d{2})$/;
const hex = /^#[\da-f]{6}$/i;
const say = key => t(`eventThemes.${key}`);

function daysInMonth(year, month) {
  return new Date(year, month, 0, 12).getDate();
}

function annualParts(value) {
  const result = annualDate.exec(value);
  if (!result) return null;
  const month = Number(result[1]);
  const day = result[2] === 'last' ? 'last' : Number(result[2]);
  return day === 'last' || day <= daysInMonth(2000, month) ? { month, day } : null;
}

function dateKey(year, month, day) {
  const max = daysInMonth(year, month);
  const resolved = day === 'last' ? max : day;
  if (month < 1 || month > 12 || resolved < 1 || resolved > max) return NaN;
  return year * 10000 + month * 100 + resolved;
}

export function eventIncludesDate(event, date) {
  const year = date.getFullYear();
  const today = dateKey(year, date.getMonth() + 1, date.getDate());
  if (!event.annual) {
    const key = value => {
      const parts = absoluteDate.exec(value);
      return parts ? dateKey(...parts.slice(1).map(Number)) : NaN;
    };
    return key(event.start) <= today && today <= key(event.end);
  }
  const start = annualParts(event.start);
  const end = annualParts(event.end);
  if (!start || !end) return false;
  const crossesYear = dateKey(2000, end.month, end.day) < dateKey(2000, start.month, start.day);
  return (crossesYear ? [year - 1, year] : [year]).some(firstYear =>
    dateKey(firstYear, start.month, start.day) <= today &&
    today <= dateKey(firstYear + Number(crossesYear), end.month, end.day)
  );
}

export function normalizeEventSettings(value = {}) {
  value ||= {};
  const seen = new Set();
  const custom = (Array.isArray(value.custom) ? value.custom : []).flatMap(event => {
    const name = typeof event?.name === 'string' ? event.name.trim().slice(0, 64) : '';
    if (!name || !/^custom-[a-z\d-]{1,80}$/i.test(event.id) || seen.has(event.id) ||
        !annualParts(event.start) || !annualParts(event.end) || !hex.test(event.color)) return [];
    seen.add(event.id);
    return [{ id: event.id, name, start: event.start, end: event.end, color: event.color }];
  });
  return {
    automatic: value.automatic !== false,
    seasons: value.seasons !== false,
    decorations: value.decorations === true ? 'full' :
      ['minimal', 'full'].includes(value.decorations) ? value.decorations : 'off',
    decorationMotion: value.decorationMotion !== false,
    mode: typeof value.mode === 'string' ? value.mode : 'automatic',
    disabled: Array.isArray(value.disabled) ? [...new Set(value.disabled.filter(id => typeof id === 'string'))] : [],
    custom
  };
}

function allThemes(settings) {
  return [...EVENT_THEMES, ...settings.custom.map(({ id, name, start, end, color }) => ({
    ...theme(id, name, name, start, end, 'holiday', [
      `color-mix(in srgb, ${color} 42%, #14213b)`,
      `color-mix(in srgb, ${color} 42%, #fff6ff)`,
      color, color, color, color
    ]), priority: 110, custom: true
  }))];
}

export function resolveEventTheme(value, date = new Date()) {
  const settings = normalizeEventSettings(value);
  return resolveTheme(settings, allThemes(settings), date);
}

function resolveTheme(settings, themes, date) {
  if (settings.mode === 'standard') return null;
  const manual = themes.find(event => event.id === settings.mode);
  if (manual) return manual;
  if (!settings.automatic) return null;
  const disabled = new Set(settings.disabled);
  let active = null;
  for (const event of themes) {
    if (disabled.has(event.id) || (!settings.seasons && event.type === 'season') ||
        (active && active.priority >= event.priority) || !eventIncludesDate(event, date)) continue;
    active = event;
  }
  return active;
}

let panel;
let syncDecorations;
let settingsSource;
let settings;
let themes;
let appliedTheme;
let previewId;
let previewTimer;
let midnightTimer;

const eventName = event => event.name[getLang()] || event.name.en;
const keyOf = {
  lightAccent: '--event-accent-light', darkAccent: '--event-accent-dark',
  edge: '--event-edge', indicator: '--event-indicator', glow: '--event-glow',
  gradient: '--event-gradient', position: '--event-glow-position', strength: '--event-strength'
};

function setPalette(event) {
  if (appliedTheme === event) return;
  appliedTheme = event;
  const body = document.body;
  if (event) {
    body.dataset.eventTheme = event.id;
    const tokens = { ...event.palette, ...event.background };
    for (const [key, name] of Object.entries(keyOf)) body.style.setProperty(name, tokens[key]);
    body.style.setProperty('--event-glow-angle', `${tokens.angle}deg`);
  } else {
    delete body.dataset.eventTheme;
    for (const name of Object.values(keyOf)) body.style.removeProperty(name);
    body.style.removeProperty('--event-glow-angle');
  }
}

export function refreshEventTheme() {
  if (!panel) return;
  const source = state.settings?.eventThemes;
  if (settingsSource !== source || !settings) {
    settingsSource = source;
    settings = normalizeEventSettings(source);
    themes = allThemes(settings);
    renderControls();
  }
  const preview = previewId && themes.find(event => event.id === previewId);
  const selected = preview || resolveTheme(settings, themes, new Date());
  setPalette(selected);
  syncDecorations(selected, settings.decorations, settings.decorationMotion, getMotionQuality());
  const status = panel.querySelector('.event-theme-status');
  const text = selected
    ? t(preview ? 'eventThemes.previewing' : 'eventThemes.active', { name: eventName(selected) })
    : say('standard');
  if (status.textContent !== text) status.textContent = text;
  const previewButton = panel.querySelector('[data-event-action="preview"]');
  const previewText = say(preview ? 'stopPreview' : 'preview');
  if (previewButton.textContent !== previewText) previewButton.textContent = previewText;
  const pressed = String(Boolean(preview));
  if (previewButton.getAttribute('aria-pressed') !== pressed) previewButton.setAttribute('aria-pressed', pressed);
}

export function stopEventThemePreview() {
  if (!previewId) return;
  clearTimeout(previewTimer);
  previewId = undefined;
  refreshEventTheme();
}

function updateSettings(next) {
  clearTimeout(previewTimer);
  previewId = undefined;
  state.settings ||= {};
  state.settings.eventThemes = { ...settings, ...next };
  persist();
  refreshEventTheme();
}

export function nextLocalMidnight(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
}

function checkCalendar() {
  clearTimeout(midnightTimer);
  refreshEventTheme();
  if (document.hidden) return;
  const now = new Date();
  midnightTimer = setTimeout(checkCalendar, Math.max(1, nextLocalMidnight(now) - now));
}

function formatEventDate(value) {
  const { month, day } = annualParts(value);
  const locale = getLang();
  if (day === 'last') {
    const name = new Intl.DateTimeFormat(locale, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2000, month - 1, 1));
    return t('eventThemes.lastDay', { name });
  }
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', timeZone: 'UTC' })
    .format(Date.UTC(2000, month - 1, day));
}

function renderControls() {
  const select = panel.querySelector('#eventThemeChoice');
  const selected = themes.some(event => event.id === select.value) ? select.value : settings.mode;
  select.innerHTML = themes.map(event => `<option value="${event.id}">${H(eventName(event))}</option>`).join('');
  if (themes.some(event => event.id === selected)) select.value = selected;
  for (const key of ['automatic', 'seasons', 'decorationMotion']) {
    panel.querySelector(`[data-event-setting="${key}"]`).checked = settings[key];
  }
  panel.querySelector('#eventDecorationLevel').value = settings.decorations;
  const list = panel.querySelector('.event-theme-list');
  list.innerHTML = themes.map(event => `
    <div class="event-theme-row">
      <label><input type="checkbox" data-event-id="${event.id}" ${settings.disabled.includes(event.id) ? '' : 'checked'}>
        <span>${H(eventName(event))}<small>${H(formatEventDate(event.start))} – ${H(formatEventDate(event.end))}</small></span>
      </label>
      ${event.custom ? `<button type="button" class="btn" data-event-action="delete" data-event-id="${event.id}">${H(t('common.delete'))}</button>` : ''}
    </div>`).join('');
}

function addCustomEvent(form) {
  const values = new FormData(form);
  const name = values.get('name').trim();
  const start = values.get('start').trim();
  const end = values.get('end').trim();
  if (!name || !annualParts(start) || !annualParts(end)) {
    form.querySelector('[role="alert"]').textContent = say('invalidDates');
    return;
  }
  const custom = [...settings.custom, { id: `custom-${uuid()}`, name, start, end, color: values.get('color') }];
  updateSettings({ custom });
  form.reset();
  form.querySelector('[role="alert"]').textContent = '';
  panel.querySelector('#eventThemeChoice').value = custom.at(-1).id;
}

export function initEventThemes() {
  panel = document.getElementById('eventThemeSettings');
  if (!panel) return;
  panel.innerHTML = `
    <details class="event-theme-panel glass-section">
      <summary class="form-label" data-i18n="eventThemes.title"></summary>
      <p class="event-theme-status" role="status"></p>
      <div class="event-theme-toggles">
        ${['automatic', 'seasons'].map(key => `<label><input type="checkbox" data-event-setting="${key}"><span data-i18n="eventThemes.${key}"></span></label>`).join('')}
      </div>
      <div class="event-theme-decoration-settings">
        <label class="event-theme-choice" for="eventDecorationLevel"><span data-i18n="eventThemes.decorations"></span>
          <select id="eventDecorationLevel" data-event-setting="decorations">
            <option value="off" data-i18n="eventThemes.decorOff"></option>
            <option value="minimal" data-i18n="eventThemes.decorMinimal"></option>
            <option value="full" data-i18n="eventThemes.decorFull"></option>
          </select>
        </label>
        <label><input type="checkbox" data-event-setting="decorationMotion"><span data-i18n="eventThemes.decorationMotion"></span></label>
      </div>
      <label class="event-theme-choice"><span data-i18n="eventThemes.theme"></span><select id="eventThemeChoice"></select></label>
      <div class="event-theme-actions">
        <button class="btn glass-pill" type="button" data-event-action="preview" aria-pressed="false"></button>
        <button class="btn" type="button" data-event-action="apply" data-i18n="eventThemes.apply"></button>
        <button class="btn" type="button" data-event-action="automatic" data-i18n="eventThemes.followSchedule"></button>
        <button class="btn" type="button" data-event-action="standard" data-i18n="eventThemes.standard"></button>
      </div>
      <details class="event-theme-details">
        <summary data-i18n="eventThemes.schedule"></summary>
        <div class="event-theme-list"></div>
      </details>
      <details class="event-theme-details">
        <summary data-i18n="eventThemes.newCustom"></summary>
        <form class="event-theme-custom">
          <label><span data-i18n="eventThemes.name"></span><input name="name" required maxlength="64"></label>
          <label><span data-i18n="eventThemes.start"></span><input name="start" required maxlength="7" placeholder="MM-DD"></label>
          <label><span data-i18n="eventThemes.end"></span><input name="end" required maxlength="7" placeholder="MM-DD"></label>
          <label><span data-i18n="eventThemes.color"></span><input type="color" name="color" value="#9876df"></label>
          <button class="btn" type="submit" data-i18n="eventThemes.add"></button>
          <p role="alert"></p>
        </form>
      </details>
    </details>`;
  syncDecorations = initEventDecorations();
  panel.addEventListener('change', event => {
    const { eventSetting, eventId } = event.target.dataset;
    if (eventSetting) {
      const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
      updateSettings({ [eventSetting]: value });
    }
    if (eventId) {
      const disabled = new Set(settings.disabled);
      if (event.target.checked) disabled.delete(eventId);
      else disabled.add(eventId);
      updateSettings({ disabled: [...disabled] });
      panel.querySelector(`input[data-event-id="${eventId}"]`)?.focus();
    }
  });
  panel.addEventListener('click', event => {
    const action = event.target.closest('[data-event-action]');
    if (!action) return;
    const id = panel.querySelector('#eventThemeChoice').value;
    switch (action.dataset.eventAction) {
      case 'preview':
        if (previewId) return stopEventThemePreview();
        previewId = id;
        previewTimer = setTimeout(stopEventThemePreview, 12000);
        refreshEventTheme();
        break;
      case 'apply': updateSettings({ mode: id }); break;
      case 'standard': updateSettings({ mode: 'standard' }); break;
      case 'automatic': updateSettings({ mode: 'automatic', automatic: true }); break;
      case 'delete': {
        const removedId = action.dataset.eventId;
        updateSettings({
          custom: settings.custom.filter(item => item.id !== removedId),
          disabled: settings.disabled.filter(item => item !== removedId),
          mode: settings.mode === removedId ? 'automatic' : settings.mode
        });
        break;
      }
    }
  });
  panel.querySelector('form').addEventListener('submit', event => {
    event.preventDefault();
    addCustomEvent(event.currentTarget);
  });
  panel.querySelector('.event-theme-panel').addEventListener('toggle', event => {
    if (!event.currentTarget.open) stopEventThemePreview();
  });
  window.addEventListener('fct:language-change', () => {
    renderControls();
    refreshEventTheme();
  });
  onMotionChange(refreshEventTheme);
  document.addEventListener('visibilitychange', checkCalendar);
  window.addEventListener('focus', checkCalendar);
  window.addEventListener('pageshow', checkCalendar);
  applyI18n(panel);
  checkCalendar();
}
