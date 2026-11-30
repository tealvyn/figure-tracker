// js/ui.js
import { state, appState, persist, schedulePersist, toEur, buildChangeHistoryComments, appendSystemHistoryComments, addSystemHistoryComment, getCountryProfile, getCountryProfileId, getDefaultCurrency, getDefaultRegion, getDefaultShipMethod, getDisplayCurrency, getProfileRegions, getProfileShippingMethods, getRegionalRules, getRegionalRuleProfile } from './state.js';
import { H, eur, wrappedEur, fromEur, toBaseEur, calcAmiAmiShipping, calcOrder, SCALE_WEIGHTS, calculateImportEstimate, uuid } from './utils.js';
import * as API from './api.js';
import { applyI18n, getLang, t } from './i18n.js';
import { downloadJsonBackup } from './data-portability.js';
import { grabFromClipboard } from './clipboard-import.js';
import { toast as notifyToast } from './notifications.js';
import { getBadgeClass, normalizeStatus, isCancelledStatus, isPaidStatus, getActiveCollectionItems } from './status.js';
import { cancelOrderItems, canCancelOrderItem, restoreOrderItems } from './order-cancellation.js';
import { completionDate, groupOrders, isReceived, orderLifecycle, orderNumberOf, receiptProgress, receiveItems, RECEIPT_CORRECTIONS, setReceiptMetadata, undoReceipt } from './order-lifecycle.js';
import { refreshProductBackground } from './app-background.js';
import * as WishlistView from './wishlist-view.js';
import {
  animateMotion, cancelMotion, getMotionQuality, isMotionVisible, onMotionChange, revealCards, scheduleMotionFrame,
  setMotionVisible, switchMotionPane
} from './animations.js';
import { syncArchiveIndicator, syncLiquidNavigation } from './liquid-glass.js';
import { bindDetailDrag, bindLightboxDrag, initPointerGestures } from './gestures.js';
import { closeDockMore, syncWorkspaceNavigation } from './spatial-navigation.js';
import {
  captureSharedActor, interruptSharedTransition, playOrderTransition, playSharedTransition, releaseSharedCard, rememberSharedSource,
  resolveSharedSource, sharedCardPhoto
} from './shared-transitions.js';
import {
  getCollectionTotals,
  getItemTotalEur,
  getStatusCounts,
  releaseSortValue,
  renderCollectionHome,
  renderCollectionStatusBar, renderOrderGridCards
} from './collection-view.js';
import { addImportedMedia, mediaManager } from './media-manager.js';
import { itemMediaEntries as mediaEntriesOf, itemCoverMedia, itemMediaFields, splitMediaUrls } from './item-media.js';
import { refreshEventTheme, stopEventThemePreview } from './event-themes.js';
import { renderMediaTag, getMediaKind, getImageUrl, getMediaUrl, isTelegramFileUrl, extractTelegramFileId, isDriveUrl, extractDriveFileId, getDriveDirectImageUrl, getDriveThumbnailUrl, getDriveVideoPreviewUrl, getCachedImageDataUrl, refreshTelegramMediaUrl } from './media-storage.js';
import { buildSearchText, formatReleaseDate, mergeTags, normalizeProductMeta, renderProductMetaBadges, renderProductMetaRows, tagKey } from './product-meta.js';

const GALLERY_PAGE_SIZE = 120;
const formMotion = { panel: '.form-panel', focus: '.form-panel' };
const detailMotion = { panel: '.modal-wrap', focus: '.modal-box' };
const lightboxMotion = { preset: 'fade', focus: '.lightbox-close' };
const searchMotion = { hide: 'hidden', preset: 'menu' };
const renderQueue = new Map();
let renderScheduled = false;
let detailSharedOrigin;
let orderSharedOrigin;
let archiveOrderScroll;
let collectionMarkup;
let archiveKind = 'received';
const shelfChartMarkup = new WeakMap();
let lightboxSharedOrigin;
let lightboxVideoOrigin;
const lightboxPlayback = new Map();
let detailDrag;
let lightboxDrag;

const CURRENCY_OPTIONS = ['EUR', 'USD', 'JPY', 'UAH'];

export function setSelectOptions(selectOrId, options, selectedValue) {
  const select = typeof selectOrId === 'string' ? document.getElementById(selectOrId) : selectOrId;
  if (!select) return;
  
  // Guard: if it's an input or doesn't have options property, handle value safely and return
  if (!select.options || !(select instanceof (typeof HTMLSelectElement !== 'undefined' ? HTMLSelectElement : Object))) {
    if (selectedValue !== undefined && 'value' in select) {
      if (!select.value && selectedValue) select.value = selectedValue;
    }
    return;
  }

  const current = selectedValue ?? select.value;
  select.innerHTML = (options || []).map(option => {
    const value = typeof option === 'string' ? option : option.value;
    const label = typeof option === 'string' ? option : option.label;
    return `<option value="${H(value)}">${H(label)}</option>`;
  }).join('');

  const optionsArray = Array.from(select.options || []);
  if (current && !optionsArray.some(option => option.value === current)) {
    select.insertAdjacentHTML('afterbegin', `<option value="${H(current)}">${H(current)}</option>`);
  }
  select.value = current || select.options?.[0]?.value || '';
}

function getActiveProfileDefaults(settings = state.settings || {}) {
  const profileId = getCountryProfileId(settings);
  const profile = getCountryProfile(profileId);
  return {
    profileId,
    profile,
    currency: getDefaultCurrency(settings),
    displayCurrency: getDisplayCurrency(settings),
    region: getDefaultRegion(settings),
    shipMethod: getDefaultShipMethod(settings)
  };
}

export function refreshRegionalSelects(selected = {}) {
  const s = state.settings || {};
  const defaults = getActiveProfileDefaults(s);
  const regions = getProfileRegions(s);
  const methods = getProfileShippingMethods(s);

  setSelectOptions('sRegion', regions, selected.region ?? defaults.region);
  setSelectOptions('fRegion', regions, selected.region ?? document.getElementById('fRegion')?.value ?? defaults.region);

  const sShipEl = document.getElementById('sShipMethod');
  if (sShipEl && sShipEl.tagName === 'SELECT') {
    setSelectOptions(sShipEl, methods, selected.shipMethod ?? defaults.shipMethod);
  } else if (sShipEl && !sShipEl.value) {
    sShipEl.value = selected.shipMethod ?? defaults.shipMethod ?? '';
  }

  const fShipEl = document.getElementById('fShipMethod');
  if (fShipEl && fShipEl.tagName === 'SELECT') {
    setSelectOptions(fShipEl, methods, selected.shipMethod ?? fShipEl.value ?? defaults.shipMethod);
  } else if (fShipEl && !fShipEl.value) {
    fShipEl.value = selected.shipMethod ?? defaults.shipMethod ?? '';
  }

  setSelectOptions('sCurrency', CURRENCY_OPTIONS, selected.currency ?? defaults.currency);
  setSelectOptions('fCurrency', CURRENCY_OPTIONS, selected.currency ?? document.getElementById('fCurrency')?.value ?? defaults.currency);
  setSelectOptions('wCurrency', CURRENCY_OPTIONS, selected.currency ?? document.getElementById('wCurrency')?.value ?? defaults.currency);
  setSelectOptions('sDisplayCurrency', CURRENCY_OPTIONS, selected.displayCurrency ?? defaults.displayCurrency);
  setSelectOptions('sCountryProfile', [
    { value: 'fi', label: t('settings.profileFi') },
    { value: 'ua', label: t('settings.profileUa') },
    { value: 'custom', label: t('settings.profileCustom') }
  ], selected.countryProfile ?? defaults.profileId);
  const trackingEl = document.getElementById('sTrackingService');
  if (trackingEl) trackingEl.value = s.trackingService || 'auto';
}

function formatDisplayMoneyFromEur(amountEur) {
  return eur(amountEur);
}

function syncFormMoneyCurrency() {
  const currency = getDisplayCurrency();
  const shippingLabel = document.getElementById('fShippingLabel');
  const depositLabel = document.getElementById('fDepositLabel');
  if (shippingLabel) shippingLabel.textContent = `Доставка ${currency} (весь заказ)`;
  if (depositLabel) depositLabel.textContent = `Предоплата ${currency} (весь заказ)`;
}

function setFormBaseEurValue(id, amountEur) {
  const input = document.getElementById(id);
  if (!input) return;
  const amount = Number(amountEur) || 0;
  input.value = amount ? fromEur(amount, getDisplayCurrency()).toFixed(2) : '';
}

function getFormBaseEurValue(id) {
  const amount = parseFloat(document.getElementById(id)?.value) || 0;
  return +toBaseEur(amount, getDisplayCurrency()).toFixed(2);
}

function eurToDisplayAmount(amountEur) {
  const currency = getDisplayCurrency();
  const amount = Number(amountEur) || 0;
  if (currency === 'EUR') return amount;
  const rate = Number(state.rates?.[currency]) || 0;
  return rate ? amount / rate : amount;
}

function readNumberInput(id, fallback = 0) {
  const value = Number(document.getElementById(id)?.value);
  return Number.isFinite(value) ? value : fallback;
}

function refreshRegionalRuleFields(rules = getRegionalRules()) {
  setSelectOptions('sTaxFreeLimitCurrency', CURRENCY_OPTIONS, rules.taxFreeLimitCurrency || 'EUR');
  setSelectOptions('sTaxCalculationMode', [
    { value: 'off', label: t('settings.taxModeOff') },
    { value: 'manual', label: t('settings.taxModeManual') }
  ], rules.taxCalculationMode || 'off');
  const vatBaseEl = document.getElementById('sVatBase');
  if (vatBaseEl) vatBaseEl.value = rules.vatBase || 'over_limit';
  const values = {
    sTaxFreeLimit: rules.taxFreeLimit,
    sImportDutyRate: rules.importDutyRate,
    sVatRate: rules.vatRate,
    sCustomsFee: rules.customsFee,
    sBrokerFee: rules.brokerFee,
    sDomesticShipping: rules.domesticShipping
  };
  for (const [id, value] of Object.entries(values)) {
    const el = document.getElementById(id);
    if (el) el.value = value ?? 0;
  }
}

function collectRegionalRules(profileDefaults = null) {
  const current = getRegionalRules();
  const base = profileDefaults || current;
  return {
    countryProfile: base.countryProfile || getCountryProfileId(),
    displayCurrency: base.displayCurrency || getDisplayCurrency(),
    taxFreeLimit: profileDefaults ? base.taxFreeLimit : readNumberInput('sTaxFreeLimit', base.taxFreeLimit),
    taxFreeLimitCurrency: profileDefaults ? base.taxFreeLimitCurrency : (document.getElementById('sTaxFreeLimitCurrency')?.value || base.taxFreeLimitCurrency || 'EUR'),
    importDutyRate: profileDefaults ? base.importDutyRate : readNumberInput('sImportDutyRate', base.importDutyRate),
    vatRate: profileDefaults ? base.vatRate : readNumberInput('sVatRate', base.vatRate),
    vatBase: profileDefaults ? base.vatBase : (document.getElementById('sVatBase')?.value || base.vatBase || 'over_limit'),
    customsFee: profileDefaults ? base.customsFee : readNumberInput('sCustomsFee', base.customsFee),
    brokerFee: profileDefaults ? base.brokerFee : readNumberInput('sBrokerFee', base.brokerFee),
    domesticShipping: profileDefaults ? base.domesticShipping : readNumberInput('sDomesticShipping', base.domesticShipping),
    taxCalculationMode: profileDefaults ? base.taxCalculationMode : (document.getElementById('sTaxCalculationMode')?.value || base.taxCalculationMode || 'off')
  };
}
const STANDALONE_TABS = new Set(['gallery', 'calendar', 'analytics', 'shelf', 'cancelled', 'settings']);
let gallerySliderTimer = null;
let gallerySliderObserver = null;
const visibleGallerySliders = new Set();
let lastProductDetailNavAt = 0;
let lastLightboxNavAt = 0;
export const TAMPERMONKEY_SCRIPT_URL = 'https://tealvyn.github.io/figure-tracker/tampermonkey/figure-tracker-universal-importer.user.js';
const TAMPERMONKEY_SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/tealvyn/figure-tracker/main/tampermonkey/figure-tracker-universal-importer.user.js';
const TAMPERMONKEY_SCRIPT_LOCAL_URL = 'tampermonkey/figure-tracker-universal-importer.user.js';
const TAMPERMONKEY_SCRIPT_FALLBACK = "// ==UserScript==\r\n// @name         Figure Tracker Universal Importer\r\n// @namespace    figure-tracker-importer\r\n// @version      2.1.0\r\n// @description  Copy figure product data from AmiAmi, HobbySearch, Mandarake, Solaris, Good Smile Europe, OrzGK and other pages to Figure Tracker JSON format.\r\n// @author       You\r\n// @match        https://*.amiami.com/*\r\n// @match        https://amiami.com/*\r\n// @match        https://*.1999.co.jp/*\r\n// @match        https://1999.co.jp/*\r\n// @match        https://*.mandarake.co.jp/*\r\n// @match        https://mandarake.co.jp/*\r\n// @match        https://*.solarisjapan.com/*\r\n// @match        https://solarisjapan.com/*\r\n// @match        https://*.goodsmile.com/*\r\n// @match        https://goodsmile.com/*\r\n// @match        https://*.goodsmile-europe.com/*\r\n// @match        https://goodsmile-europe.com/*\r\n// @match        https://*.orzgk.com/*\r\n// @match        https://orzgk.com/*\r\n// @grant        GM_setClipboard\r\n// ==/UserScript==\r\n\r\n(function () {\r\n    'use strict';\r\n\r\n    const MONTHS = {\r\n        Jan: 'Январь',\r\n        Feb: 'Февраль',\r\n        Mar: 'Март',\r\n        Apr: 'Апрель',\r\n        May: 'Май',\r\n        Jun: 'Июнь',\r\n        Jul: 'Июль',\r\n        Aug: 'Август',\r\n        Sep: 'Сентябрь',\r\n        Oct: 'Октябрь',\r\n        Nov: 'Ноябрь',\r\n        Dec: 'Декабрь',\r\n        January: 'Январь',\r\n        February: 'Февраль',\r\n        March: 'Март',\r\n        April: 'Апрель',\r\n        May: 'Май',\r\n        June: 'Июнь',\r\n        July: 'Июль',\r\n        August: 'Август',\r\n        September: 'Сентябрь',\r\n        October: 'Октябрь',\r\n        November: 'Ноябрь',\r\n        December: 'Декабрь'\r\n    };\r\n\r\n    const SITE_PROFILES = [\r\n        { id: 'amiami', name: 'AmiAmi', matches: host => host.includes('amiami.com'), parse: parseAmiAmi },\r\n        { id: 'hobbysearch', name: 'HobbySearch', matches: host => host.includes('1999.co.jp'), parse: parseHobbySearch },\r\n        { id: 'mandarake', name: 'Mandarake', matches: host => host.includes('mandarake.co.jp'), parse: parseMandarake },\r\n        { id: 'solaris', name: 'Solaris Japan', matches: host => host.includes('solarisjapan.com'), parse: parseSolaris },\r\n        { id: 'goodsmile-europe', name: 'Good Smile Europe', matches: host => host.includes('goodsmile-europe.com'), parse: parseGoodSmileEurope },\r\n        { id: 'goodsmile', name: 'Good Smile', matches: host => host.includes('goodsmile.com'), parse: parseGoodSmile },\r\n        { id: 'orzgk', name: 'OrzGK', matches: host => host.includes('orzgk.com'), parse: parseOrzGK }\r\n    ];\r\n\r\n\r\n    function normalizeReleaseDate(value) {\r\n        const raw = cleanText(value);\r\n        if (!raw) return '';\r\n\r\n        const yearMonth = raw.match(/\\b(20\\d{2})[\\/.-](0?[1-9]|1[0-2])\\b/);\r\n        if (yearMonth) {\r\n            return `${yearMonth[1]}-${String(yearMonth[2]).padStart(2, '0')}`;\r\n        }\r\n\r\n        const quarter1 = raw.match(/\\b(20\\d{2})\\s*Q([1-4])\\b/i);\r\n        if (quarter1) return `${quarter1[1]} Q${quarter1[2]}`;\r\n\r\n        const quarter2 = raw.match(/\\bQ([1-4])\\s*(20\\d{2})\\b/i);\r\n        if (quarter2) return `${quarter2[2]} Q${quarter2[1]}`;\r\n\r\n        const monthYear = raw.match(/\\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\.?[\\s,-]+(20\\d{2})\\b/i);\r\n        if (monthYear) return `${monthYear[1]} ${monthYear[2]}`;\r\n\r\n        return raw;\r\n    }\r\n\r\n    function findReleaseDateInPage() {\r\n        const bodyText = cleanText(document.body ? document.body.innerText : '');\r\n\r\n        const patterns = [\r\n            /Est\\.?\\s*Released\\s*Time[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Estimated\\s*Released\\s*Time[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Est\\.?\\s*Release\\s*Time[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Released\\s*Time[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Release\\s*Time[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Release\\s*Date[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Est\\.?\\s*Release[\\s:：-]{0,30}([^\\n\\r]+)/i,\r\n            /Estimated\\s*Release[\\s:：-]{0,30}([^\\n\\r]+)/i\r\n        ];\r\n\r\n        for (const pattern of patterns) {\r\n            const match = bodyText.match(pattern);\r\n            if (!match) continue;\r\n\r\n            const normalized = normalizeReleaseDate(match[1]);\r\n            if (normalized) return normalized;\r\n        }\r\n\r\n        const labelValue = findLabelValue([\r\n            'Est Released Time',\r\n            'Estimated Released Time',\r\n            'Est Release Time',\r\n            'Released Time',\r\n            'Release Time',\r\n            'Release Date',\r\n            'Est. Release',\r\n            'Estimated Release',\r\n            'Release'\r\n        ]);\r\n\r\n        return normalizeReleaseDate(labelValue);\r\n    }\r\n\r\n    function findGoodSmileReleaseDate() {\r\n        const candidates = [];\r\n\r\n        // Самое точное место на goodsmile.com\r\n        document.querySelectorAll(\r\n            '.b-product-info__note, .b-product-info__status, #status-text-block, .p-product__infomation'\r\n        ).forEach(el => {\r\n            const value = cleanText(el.textContent || '');\r\n            if (value) candidates.push(value);\r\n        });\r\n\r\n        // fallback по всей странице\r\n        candidates.push(cleanText(document.body ? document.body.innerText : ''));\r\n\r\n        for (const textValue of candidates) {\r\n            // Shipping 08/2027\r\n            const shippingMonthYear = textValue.match(/\\bShipping\\s+(\\d{1,2})[\\/.-](20\\d{2})\\b/i);\r\n            if (shippingMonthYear) {\r\n                return `${shippingMonthYear[2]}-${String(shippingMonthYear[1]).padStart(2, '0')}`;\r\n            }\r\n\r\n            // Shipping 2027/08\r\n            const shippingYearMonth = textValue.match(/\\bShipping\\s+(20\\d{2})[\\/.-](\\d{1,2})\\b/i);\r\n            if (shippingYearMonth) {\r\n                return `${shippingYearMonth[1]}-${String(shippingYearMonth[2]).padStart(2, '0')}`;\r\n            }\r\n\r\n            // Release 08/2027\r\n            const releaseMonthYear = textValue.match(/\\b(?:Release|Released|Release Date|Shipping)\\s+(\\d{1,2})[\\/.-](20\\d{2})\\b/i);\r\n            if (releaseMonthYear) {\r\n                return `${releaseMonthYear[2]}-${String(releaseMonthYear[1]).padStart(2, '0')}`;\r\n            }\r\n        }\r\n\r\n        return '';\r\n    }\r\n\r\nfunction findDefinitionValue(labelNames) {\r\n  const wanted = labelNames.map(v => String(v).toLowerCase());\r\n\r\n  const dts = Array.from(document.querySelectorAll('dt'));\r\n\r\n  for (const dt of dts) {\r\n    const label = cleanText(dt.textContent || '').toLowerCase();\r\n\r\n    if (!wanted.some(w => label === w || label.includes(w))) continue;\r\n\r\n    let next = dt.nextElementSibling;\r\n\r\n    while (next && next.tagName && next.tagName.toLowerCase() !== 'dd') {\r\n      next = next.nextElementSibling;\r\n    }\r\n\r\n    if (next) {\r\n      const value = cleanText(next.textContent || '');\r\n      if (value) return value;\r\n    }\r\n  }\r\n\r\n  return '';\r\n}\r\n\r\n\r\n    function normalizeReleaseDate(value) {\r\n  const raw = cleanText(value);\r\n  if (!raw) return '';\r\n\r\n  // Late October 2027 / Early March 2027 / Mid July 2027\r\n  const monthYearWithPart = raw.match(\r\n    /\\b(?:Early|Mid|Late|End of|Beginning of)?\\s*(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\.?[\\s,-]+(20\\d{2})\\b/i\r\n  );\r\n\r\n  if (monthYearWithPart) {\r\n    return `${monthYearWithPart[1]} ${monthYearWithPart[2]}`;\r\n  }\r\n\r\n  // 2027/10 или 2027-10\r\n  const yearMonth = raw.match(/\\b(20\\d{2})[\\/.-](0?[1-9]|1[0-2])\\b/);\r\n  if (yearMonth) {\r\n    return `${yearMonth[1]}-${String(yearMonth[2]).padStart(2, '0')}`;\r\n  }\r\n\r\n  // 10/2027 или 10-2027\r\n  const monthYearNumber = raw.match(/\\b(0?[1-9]|1[0-2])[\\/.-](20\\d{2})\\b/);\r\n  if (monthYearNumber) {\r\n    return `${monthYearNumber[2]}-${String(monthYearNumber[1]).padStart(2, '0')}`;\r\n  }\r\n\r\n  // 2027 Q3\r\n  const quarter1 = raw.match(/\\b(20\\d{2})\\s*Q([1-4])\\b/i);\r\n  if (quarter1) return `${quarter1[1]} Q${quarter1[2]}`;\r\n\r\n  // Q3 2027\r\n  const quarter2 = raw.match(/\\bQ([1-4])\\s*(20\\d{2})\\b/i);\r\n  if (quarter2) return `${quarter2[2]} Q${quarter2[1]}`;\r\n\r\n  return raw;\r\n}\r\n\r\n\r\n    function findGoodSmileEuropeReleaseDate() {\r\n  const definitionValue = findDefinitionValue([\r\n    'Release',\r\n    'Release Date',\r\n    'Released',\r\n    'Shipping'\r\n  ]);\r\n\r\n  const normalizedDefinition = normalizeReleaseDate(definitionValue);\r\n  if (normalizedDefinition) return normalizedDefinition;\r\n\r\n  const labelValue = findLabelValue([\r\n    'Release',\r\n    'Release Date',\r\n    'Released',\r\n    'Shipping'\r\n  ]);\r\n\r\n  const normalizedLabel = normalizeReleaseDate(labelValue);\r\n  if (normalizedLabel) return normalizedLabel;\r\n\r\n  const bodyText = cleanText(document.body ? document.body.innerText : '');\r\n\r\n  const match = bodyText.match(\r\n    /\\bRelease\\s+((?:Early|Mid|Late|End of|Beginning of)?\\s*(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\\.?\\s+20\\d{2}|20\\d{2}[\\/.-](?:0?[1-9]|1[0-2])|(?:0?[1-9]|1[0-2])[\\/.-]20\\d{2})/i\r\n  );\r\n\r\n  if (match) {\r\n    return normalizeReleaseDate(match[1]);\r\n  }\r\n\r\n  return '';\r\n}\r\n\r\n    function text(selector, root = document) {\r\n        const el = root.querySelector(selector);\r\n        return el ? cleanText(el.innerText || el.textContent) : '';\r\n    }\r\n\r\n    function attr(selector, attribute, root = document) {\r\n        const el = root.querySelector(selector);\r\n        return el ? el.getAttribute(attribute) || '' : '';\r\n    }\r\n\r\n    function cleanText(value) {\r\n        return String(value || '')\r\n            .replace(/&nbsp;/g, ' ')\r\n            .replace(/\\s+/g, ' ')\r\n            .trim();\r\n    }\r\n\r\n    function normalizeJan(value) {\r\n        const digits = String(value || '').replace(/\\D/g, '');\r\n        return digits.length >= 8 && digits.length <= 14 ? digits : '';\r\n    }\r\n\r\n    function normalizeJanList(value) {\r\n        const raw = String(value || '');\r\n        const matches = raw.match(/\\d[\\d\\s-]{6,20}\\d/g) || [];\r\n\r\n        return unique(\r\n            matches\r\n            .map(v => normalizeJan(v))\r\n            .filter(v => v.length >= 8 && v.length <= 14)\r\n        );\r\n    }\r\n\r\n    function getFirstJan(...values) {\r\n        for (const value of values) {\r\n            const list = normalizeJanList(value);\r\n            if (list.length) return list[0];\r\n        }\r\n\r\n        return '';\r\n    }\r\n\r\n    function findJanInPage() {\r\n        const candidates = [];\r\n\r\n        // 1. Сначала ищем рядом с явными JAN/EAN/Barcode/GTIN labels\r\n        const labelValue = findLabelValue([\r\n            'JAN code',\r\n            'JAN',\r\n            'EAN',\r\n            'Barcode',\r\n            'Bar code',\r\n            'GTIN',\r\n            'Product code',\r\n            'Product Code'\r\n        ]);\r\n\r\n        if (labelValue) candidates.push(labelValue);\r\n\r\n        // 2. Meta / title / structured snippets\r\n        candidates.push(\r\n            getMeta('product:retailer_item_id'),\r\n            getMeta('product:gtin'),\r\n            getMeta('product:gtin13'),\r\n            getMeta('product:gtin14'),\r\n            getMeta('og:title'),\r\n            document.title\r\n        );\r\n\r\n        // 3. Картинки часто содержат JAN в filename / alt / title\r\n        document.querySelectorAll('img').forEach(img => {\r\n            candidates.push(\r\n                img.getAttribute('alt'),\r\n                img.getAttribute('title'),\r\n                img.getAttribute('src'),\r\n                img.getAttribute('data-src'),\r\n                img.getAttribute('data-original'),\r\n                img.getAttribute('data-large_image')\r\n            );\r\n        });\r\n\r\n        // 4. WooCommerce variations часто содержат JAN внутри JSON в attribute/image/title/src\r\n        document.querySelectorAll('[data-product_variations]').forEach(el => {\r\n            candidates.push(el.getAttribute('data-product_variations'));\r\n        });\r\n\r\n        // 5. Небольшой fallback по тексту страницы, но только около слов JAN/EAN/Barcode/GTIN\r\n        const bodyText = cleanText(document.body?.innerText || '');\r\n        const nearJan = bodyText.match(/(?:JAN|EAN|Barcode|Bar code|GTIN|Product Code)[\\s:：-]{0,20}([0-9][0-9\\s/-]{6,30}[0-9])/i);\r\n        if (nearJan) candidates.push(nearJan[1]);\r\n\r\n        return getFirstJan(...candidates);\r\n    }\r\n\r\n    function cleanPrice(value) {\r\n        const raw = String(value || '').trim();\r\n        if (!raw) return '0';\r\n\r\n        const currency = detectCurrency(raw);\r\n\r\n        // JPY почти всегда без копеек/центов, поэтому любые точки/запятые считаем разделителями тысяч\r\n        if (currency === 'JPY' || raw.includes('JPY') || raw.includes('¥') || raw.includes('円')) {\r\n            const yen = raw.replace(/\\D/g, '');\r\n            return yen || '0';\r\n        }\r\n\r\n        let number = raw\r\n        .replace(/[^\\d.,]/g, '')\r\n        .trim();\r\n\r\n        if (!number) return '0';\r\n\r\n        const hasComma = number.includes(',');\r\n        const hasDot = number.includes('.');\r\n\r\n        // Пример: 1,234.56 -> 1234.56\r\n        if (hasComma && hasDot) {\r\n            const lastComma = number.lastIndexOf(',');\r\n            const lastDot = number.lastIndexOf('.');\r\n\r\n            if (lastDot > lastComma) {\r\n                number = number.replace(/,/g, '');\r\n            } else {\r\n                number = number.replace(/\\./g, '').replace(',', '.');\r\n            }\r\n\r\n            return number || '0';\r\n        }\r\n\r\n        // Пример: 1,234 -> 1234, но 55,58 -> 55.58\r\n        if (hasComma) {\r\n            const parts = number.split(',');\r\n            const last = parts[parts.length - 1];\r\n\r\n            if (last.length === 3 && parts.length >= 2) {\r\n                return number.replace(/,/g, '') || '0';\r\n            }\r\n\r\n            return number.replace(',', '.') || '0';\r\n        }\r\n\r\n        // Пример: 17.080 -> 17080, но 55.58 -> 55.58\r\n        if (hasDot) {\r\n            const parts = number.split('.');\r\n            const last = parts[parts.length - 1];\r\n\r\n            if (last.length === 3 && parts.length >= 2) {\r\n                return number.replace(/\\./g, '') || '0';\r\n            }\r\n\r\n            return number || '0';\r\n        }\r\n\r\n        return number || '0';\r\n    }\r\n\r\n    function detectCurrency(value) {\r\n        const raw = String(value || '').toUpperCase();\r\n        if (raw.includes('JPY') || raw.includes('¥') || raw.includes('円')) return 'JPY';\r\n        if (raw.includes('USD') || raw.includes('$')) return 'USD';\r\n        if (raw.includes('EUR') || raw.includes('€')) return 'EUR';\r\n        if (raw.includes('GBP') || raw.includes('£')) return 'GBP';\r\n        return '';\r\n    }\r\n\r\n    function absoluteUrl(url) {\r\n        if (!url) return '';\r\n        try {\r\n            return new URL(String(url), window.location.href).href;\r\n        } catch {\r\n            return String(url || '');\r\n        }\r\n    }\r\n\r\n    function unique(arr) {\r\n        return [...new Set((arr || []).map(v => cleanText(v)).filter(Boolean))];\r\n    }\r\n\r\n    function stripSiteSuffix(value) {\r\n        return cleanText(value)\r\n            .replace(/\\s*[|—-]\\s*Solaris Japan\\s*$/i, '')\r\n            .replace(/\\s*[|—-]\\s*Figuya\\s*[|—-]\\s*Good Smile Europe\\s*$/i, '')\r\n            .replace(/\\s*[|—-]\\s*Good Smile Europe\\s*$/i, '')\r\n            .replace(/\\s*[|—-]\\s*OrzGK\\s*$/i, '')\r\n            .replace(/\\s*\\|\\s*HobbySearch\\s*$/i, '')\r\n            .trim();\r\n    }\r\n\r\n    function getMeta(nameOrProperty) {\r\n        const el = document.querySelector(\r\n            `meta[property=\"${cssEscape(nameOrProperty)}\"], meta[name=\"${cssEscape(nameOrProperty)}\"]`\r\n    );\r\n        return el ? el.content || '' : '';\r\n    }\r\n\r\n    function getAllMeta(nameOrProperty) {\r\n        return Array.from(document.querySelectorAll(\r\n            `meta[property=\"${cssEscape(nameOrProperty)}\"], meta[name=\"${cssEscape(nameOrProperty)}\"]`\r\n    )).map(el => el.content || '').filter(Boolean);\r\n    }\r\n\r\n    function cssEscape(value) {\r\n        if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);\r\n        return String(value).replace(/\"/g, '\\\\\"');\r\n    }\r\n\r\n    function getCanonicalUrl() {\r\n        return attr('link[rel=\"canonical\"]', 'href') || getMeta('og:url') || window.location.href;\r\n    }\r\n\r\n    function getBestImage(selectors = []) {\r\n        for (const selector of selectors) {\r\n            const value = attr(selector, 'src') || attr(selector, 'data-src') || attr(selector, 'data-original') || attr(selector, 'data-zoom-image');\r\n            if (value) return absoluteUrl(value);\r\n        }\r\n\r\n        const secureOg = getMeta('og:image:secure_url');\r\n        if (secureOg) return absoluteUrl(secureOg);\r\n\r\n        const ogImage = getMeta('og:image');\r\n        if (ogImage) return absoluteUrl(ogImage);\r\n\r\n        const img = document.querySelector('main img, [class*=\"product\"] img, img');\r\n        return img ? absoluteUrl(img.currentSrc || img.src || img.getAttribute('src')) : '';\r\n    }\r\n\r\n    function collectImagesFromMeta() {\r\n        return unique([\r\n            ...getAllMeta('og:image:secure_url'),\r\n            ...getAllMeta('og:image')\r\n        ].map(absoluteUrl));\r\n    }\r\n\r\n    function collectImagesFromSelectors(selectors = []) {\r\n        const images = [];\r\n\r\n        for (const selector of selectors) {\r\n            document.querySelectorAll(selector).forEach(img => {\r\n                const src = img.currentSrc || img.src || img.getAttribute('src') || img.getAttribute('data-src') || img.getAttribute('data-original');\r\n                if (src && !String(src).startsWith('data:')) images.push(absoluteUrl(src));\r\n            });\r\n        }\r\n\r\n        return unique(images);\r\n    }\r\n\r\n    function splitReleaseDate(value) {\r\n        const raw = cleanText(value);\r\n        if (!raw) return { releaseDate: '', month: '', year: '' };\r\n\r\n        const amiamiMatch = raw.match(/^([A-Za-z]{3,9})[-\\s/]+(\\d{4})$/);\r\n        if (amiamiMatch) {\r\n            const monthRaw = amiamiMatch[1];\r\n            const year = amiamiMatch[2];\r\n            return { releaseDate: raw, month: MONTHS[monthRaw] || monthRaw, year };\r\n        }\r\n\r\n        const yearMonthMatch = raw.match(/(\\d{4})[-/.年\\s]+(\\d{1,2})/);\r\n        if (yearMonthMatch) {\r\n            const year = yearMonthMatch[1];\r\n            const monthNumber = Number(yearMonthMatch[2]);\r\n            const ruMonths = ['', 'Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];\r\n            return { releaseDate: raw, month: ruMonths[monthNumber] || '', year };\r\n        }\r\n\r\n        const monthYearMatch = raw.match(/([A-Za-z]{3,9})\\s+(\\d{4})/);\r\n        if (monthYearMatch) {\r\n            const monthRaw = monthYearMatch[1];\r\n            const year = monthYearMatch[2];\r\n            return { releaseDate: raw, month: MONTHS[monthRaw] || monthRaw, year };\r\n        }\r\n\r\n        const yearOnly = raw.match(/(\\d{4})/);\r\n        return { releaseDate: raw, month: '', year: yearOnly ? yearOnly[1] : '' };\r\n    }\r\n\r\n    function findLabelValue(labelNames) {\r\n        const wanted = labelNames.map(v => String(v).toLowerCase());\r\n        const rows = Array.from(document.querySelectorAll('tr, dl, .item-about__data, .item-about__data-row, li, div'));\r\n\r\n        for (const row of rows) {\r\n            const rowText = cleanText(row.innerText || row.textContent);\r\n            if (!rowText || rowText.length > 400) continue;\r\n            const lower = rowText.toLowerCase();\r\n\r\n            for (const label of wanted) {\r\n                if (lower.includes(label)) {\r\n                    const parts = rowText\r\n                    .replace(/：/g, ':')\r\n                    .split(':')\r\n                    .map(cleanText)\r\n                    .filter(Boolean);\r\n\r\n                    if (parts.length >= 2) return parts.slice(1).join(': ');\r\n                }\r\n            }\r\n        }\r\n\r\n        return '';\r\n    }\r\n\r\n    function getJsonLdObjects() {\r\n        const found = [];\r\n\r\n        function walk(value) {\r\n            if (!value) return;\r\n\r\n            if (Array.isArray(value)) {\r\n                value.forEach(walk);\r\n                return;\r\n            }\r\n\r\n            if (typeof value !== 'object') return;\r\n\r\n            found.push(value);\r\n\r\n            if (Array.isArray(value['@graph'])) value['@graph'].forEach(walk);\r\n            if (value.mainEntity) walk(value.mainEntity);\r\n            if (value.itemListElement) walk(value.itemListElement);\r\n            if (value.item) walk(value.item);\r\n        }\r\n\r\n        document.querySelectorAll('script[type=\"application/ld+json\"], script[type=\"application/json+ld\"]').forEach(script => {\r\n            const raw = script.textContent || '';\r\n            if (!raw.trim()) return;\r\n\r\n            try {\r\n                walk(JSON.parse(raw));\r\n            } catch (error) {\r\n                // Some shops embed invalid JSON-LD. Ignore and use meta/DOM fallback.\r\n            }\r\n        });\r\n\r\n        return found;\r\n    }\r\n\r\n    function hasType(obj, typeName) {\r\n        const type = obj && obj['@type'];\r\n        if (Array.isArray(type)) return type.map(String).some(t => t.toLowerCase() === typeName.toLowerCase());\r\n        return String(type || '').toLowerCase() === typeName.toLowerCase();\r\n    }\r\n\r\n    function findJsonLdProduct() {\r\n        return getJsonLdObjects().find(obj => hasType(obj, 'Product')) || null;\r\n    }\r\n\r\n    function asArray(value) {\r\n        if (!value) return [];\r\n        return Array.isArray(value) ? value : [value];\r\n    }\r\n\r\n    function getNamedValue(value) {\r\n        if (!value) return '';\r\n        if (typeof value === 'string') return cleanText(value);\r\n        if (typeof value === 'object') return cleanText(value.name || value['@id'] || value.url || '');\r\n        return cleanText(value);\r\n    }\r\n\r\n    function getOffer(product) {\r\n        const offers = asArray(product && product.offers).filter(Boolean);\r\n        if (!offers.length) return {};\r\n\r\n        const notOut = offers.find(o => !/outofstock/i.test(String(o.availability || '')));\r\n        const newCondition = offers.find(o => /newcondition/i.test(String(o.itemCondition || '')));\r\n        return newCondition || notOut || offers[0] || {};\r\n    }\r\n\r\n    function looksLikeJan(value) {\r\n        const digits = String(value || '').replace(/\\D/g, '');\r\n        return digits.length >= 8 && digits.length <= 14 ? digits : '';\r\n    }\r\n\r\n    function extractCodeFromUrl(url = window.location.href) {\r\n        const raw = String(url || '');\r\n        const amiami = raw.match(/[?&]scode=([^&]+)/i);\r\n        if (amiami) return decodeURIComponent(amiami[1]);\r\n\r\n        const hobby = raw.match(/\\/eng\\/(\\d+)/i);\r\n        if (hobby) return hobby[1];\r\n\r\n        return '';\r\n    }\r\n\r\n    function extractFromJsonLdProduct(product) {\r\n        if (!product) return {};\r\n        const jan = getFirstJan(\r\n            product.gtin13,\r\n            product.gtin14,\r\n            product.gtin12,\r\n            product.gtin,\r\n            product.sku,\r\n            product.mpn,\r\n            product.productID\r\n        );\r\n        const offer = getOffer(product);\r\n        const images = unique(asArray(product.image).map(img => {\r\n            if (typeof img === 'string') return absoluteUrl(img);\r\n            if (img && typeof img === 'object') return absoluteUrl(img.url || img.contentUrl || '');\r\n            return '';\r\n        }));\r\n\r\n        const sku = cleanText(product.sku || offer.sku || '');\r\n        const mpn = cleanText(product.mpn || '');\r\n        const productID = cleanText(product.productID || product.productId || '');\r\n        const gtin = cleanText(product.gtin13 || product.gtin14 || product.gtin12 || product.gtin || '');\r\n\r\n        return {\r\n            name: cleanText(product.name || ''),\r\n            price: cleanPrice(offer.price || product.price || ''),\r\n            currency: cleanText(offer.priceCurrency || product.priceCurrency || ''),\r\n            brand: getNamedValue(product.brand),\r\n            maker: getNamedValue(product.manufacturer) || getNamedValue(product.brand),\r\n            manufacturer: getNamedValue(product.manufacturer) || getNamedValue(product.brand),\r\n            releaseDate: cleanText(product.releaseDate || product.datePublished || ''),\r\n            imageUrl: images[0] || '',\r\n            img: images[0] || '',\r\n            images,\r\n            url: absoluteUrl(product.url || offer.url || getCanonicalUrl()),\r\n            sourceUrl: absoluteUrl(product.url || offer.url || getCanonicalUrl()),\r\n            sku,\r\n            mpn,\r\n            jan,\r\n            code: cleanText(product.sku || product.mpn || product.productID || ''),\r\n            raw: {\r\n                jsonLd: {\r\n                    name: product.name || '',\r\n                    sku,\r\n                    mpn,\r\n                    gtin,\r\n                    productID,\r\n                    brand: getNamedValue(product.brand),\r\n                    manufacturer: getNamedValue(product.manufacturer),\r\n                    price: offer.price || '',\r\n                    currency: offer.priceCurrency || ''\r\n                }\r\n            }\r\n        };\r\n    }\r\n\r\n    function extractFromMeta() {\r\n        const title = getMeta('og:title') || document.title || '';\r\n        const images = collectImagesFromMeta();\r\n\r\n        return {\r\n            name: stripSiteSuffix(title),\r\n            price: cleanPrice(getMeta('product:price:amount') || getMeta('og:price:amount') || getMeta('twitter:data1') || ''),\r\n            currency: cleanText(getMeta('product:price:currency') || getMeta('og:price:currency') || ''),\r\n            imageUrl: images[0] || '',\r\n            img: images[0] || '',\r\n            images,\r\n            url: absoluteUrl(getMeta('og:url') || getCanonicalUrl()),\r\n            sourceUrl: absoluteUrl(getMeta('og:url') || getCanonicalUrl())\r\n        };\r\n    }\r\n\r\n    function mergeData(...objects) {\r\n        const out = {};\r\n        for (const obj of objects) {\r\n            if (!obj) continue;\r\n            for (const [key, value] of Object.entries(obj)) {\r\n                if (key === 'images') {\r\n                    out.images = unique([...(out.images || []), ...asArray(value)]);\r\n                } else if (key === 'raw') {\r\n                    out.raw = Object.assign({}, out.raw || {}, value || {});\r\n                } else if ((out[key] == null || out[key] === '' || (Array.isArray(out[key]) && !out[key].length)) && value != null && value !== '') {\r\n                    out[key] = value;\r\n                }\r\n            }\r\n        }\r\n        return out;\r\n    }\r\n\r\n    function isSuspiciousManufacturer(value) {\r\n        const raw = cleanText(value);\r\n        if (!raw) return false;\r\n        if (raw.length > 80) return true;\r\n        return /categories|login sign up|search by category|view all|model train|military model|pvc figure|anime robot/i.test(raw);\r\n    }\r\n\r\n    function normalizeManufacturer(value, fallback = '') {\r\n        const raw = cleanText(value);\r\n        if (!raw || isSuspiciousManufacturer(raw)) return cleanText(fallback);\r\n        return raw;\r\n    }\r\n\r\n    function normalizeItem(raw, sourceId, sourceName) {\r\n        const release = splitReleaseDate(raw.releaseDate);\r\n        const jan = normalizeJan(raw.jan || raw.JAN) || findJanInPage();\r\n\r\n        return {\r\n            name: raw.name || '',\r\n            price: cleanPrice(raw.price),\r\n            currency: raw.currency || detectCurrency(raw.price),\r\n            brand: raw.brand || raw.maker || '',\r\n            maker: raw.maker || raw.brand || '',\r\n            manufacturer: raw.manufacturer || raw.maker || raw.brand || '',\r\n            releaseDate: release.releaseDate,\r\n            month: release.month,\r\n            year: release.year,\r\n            img: absoluteUrl(raw.img || raw.imageUrl || ''),\r\n            imageUrl: absoluteUrl(raw.imageUrl || raw.img || ''),\r\n            images: raw.images || [],\r\n            url: raw.url || window.location.href,\r\n            sourceUrl: raw.sourceUrl || window.location.href,\r\n            store: raw.store || sourceName,\r\n            source: sourceId,\r\n            jan,\r\n            code: raw.code || raw.amiamiCode || raw.productCode || raw.sku || raw.mpn || '',\r\n            sku: raw.sku || '',\r\n            category: raw.category || '',\r\n            scale: raw.scale || '',\r\n            raw\r\n        };\r\n    }\r\n\r\n    function makePayload(profile, items) {\r\n        return {\r\n            app: 'FigureTracker',\r\n            source: profile.id,\r\n            sourceName: profile.name,\r\n            version: 2,\r\n            copiedAt: new Date().toISOString(),\r\n            pageUrl: window.location.href,\r\n            items\r\n        };\r\n    }\r\n\r\n    function parseByJsonLdAndMeta(extra = {}) {\r\n        const jsonLd = extractFromJsonLdProduct(findJsonLdProduct());\r\n        const meta = extractFromMeta();\r\n        return [mergeData(jsonLd, meta, extra)];\r\n    }\r\n\r\n    function parseAmiAmi() {\r\n        const name = text('h2.item-detail__section-title') || text('h1') || getMeta('og:title');\r\n        const priceText = text('.item-detail__price_selling-price') || findLabelValue(['Price', 'Sale price', 'Selling price']);\r\n        const imageUrl = getBestImage(['img[src*=\"/main/\"]', '.item-detail__main-img img', '.item-detail__image img', 'img']);\r\n\r\n        let brand = '';\r\n        let releaseDate = '';\r\n        let jan = '';\r\n\r\n        const dts = document.querySelectorAll('.item-about__data-title');\r\n        const dds = document.querySelectorAll('.item-about__data-text');\r\n\r\n        dts.forEach((dt, index) => {\r\n            const label = cleanText(dt.innerText || dt.textContent);\r\n            const value = dds[index] ? cleanText(dds[index].innerText || dds[index].textContent) : '';\r\n            if (label === 'Release Date') releaseDate = value;\r\n            if (label === 'Brand') brand = value;\r\n            if (/jan/i.test(label)) jan = value;\r\n            jan = normalizeJan(jan) || findJanInPage();\r\n        });\r\n\r\n        const codeFromUrl = window.location.href.match(/scode=([^&]+)/i);\r\n\r\n        return [{\r\n            name,\r\n            price: priceText,\r\n            currency: 'JPY',\r\n            brand,\r\n            maker: brand,\r\n            manufacturer: brand,\r\n            releaseDate,\r\n            imageUrl,\r\n            images: imageUrl ? [imageUrl] : [],\r\n            sourceUrl: window.location.href,\r\n            amiamiCode: codeFromUrl ? decodeURIComponent(codeFromUrl[1]) : '',\r\n            jan\r\n        }];\r\n    }\r\n\r\n    function parseHobbySearch() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        const meta = extractFromMeta();\r\n\r\n        return [mergeData(json, meta, {\r\n            store: 'HobbySearch',\r\n            sourceUrl: window.location.href,\r\n            url: window.location.href,\r\n            code: json.code || json.mpn || extractCodeFromUrl(),\r\n            currency: json.currency || meta.currency || 'USD',\r\n            brand: normalizeManufacturer(json.brand || json.maker || json.manufacturer),\r\n            maker: normalizeManufacturer(json.maker || json.brand || json.manufacturer)\r\n        })];\r\n    }\r\n\r\n    function parseMandarake() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        if (json.name || json.price || json.imageUrl) {\r\n            return [mergeData(json, extractFromMeta(), { store: 'Mandarake' })];\r\n        }\r\n\r\n        const name = text('h1') || text('.item-title') || text('[class*=\"title\"]') || getMeta('og:title');\r\n        const priceText = text('.price') || text('[class*=\"price\"]') || findLabelValue(['Price', '販売価格']);\r\n        const imageUrl = getBestImage(['.itemImage img', '.product-image img', 'img[src*=\"manda\"]', 'img']);\r\n        const brand = findLabelValue(['Maker', 'Manufacturer', 'Brand', 'メーカー']);\r\n        const releaseDate = findLabelValue(['Release Date', 'Release', '発売日']);\r\n\r\n        return [{\r\n            name,\r\n            price: priceText,\r\n            currency: detectCurrency(priceText) || 'JPY',\r\n            brand,\r\n            maker: brand,\r\n            manufacturer: brand,\r\n            releaseDate,\r\n            imageUrl,\r\n            images: imageUrl ? [imageUrl] : [],\r\n            sourceUrl: window.location.href,\r\n            store: 'Mandarake'\r\n        }];\r\n    }\r\n\r\n    function parseSolaris() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        const meta = extractFromMeta();\r\n\r\n        return [mergeData(json, meta, {\r\n            store: 'Solaris Japan',\r\n            sourceUrl: window.location.href,\r\n            url: window.location.href\r\n        })];\r\n    }\r\n\r\n    function parseGoodSmileEurope() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        const meta = extractFromMeta();\r\n\r\n        let maker = json.maker || json.brand || json.manufacturer;\r\n        if (!maker) {\r\n            const title = cleanText(json.name || meta.name || document.title);\r\n            const match = title.match(/,\\s*([^,|]+?)\\s*\\|\\s*Figuya/i) || title.match(/-\\s*([^-|]+?)\\s*\\|\\s*Figuya/i);\r\n            if (match) maker = cleanText(match[1]);\r\n            if (/Good Smile Company/i.test(title)) maker = 'Good Smile Company';\r\n        }\r\n\r\n        const releaseDate =\r\n  findGoodSmileEuropeReleaseDate() ||\r\n  findReleaseDateInPage() ||\r\n  json.releaseDate ||\r\n  meta.releaseDate ||\r\n  '';\r\n\r\nreturn [mergeData({\r\n  releaseDate\r\n}, json, meta, {\r\n  name: json.name || stripSiteSuffix(meta.name || document.title),\r\n  brand: maker,\r\n  maker,\r\n  manufacturer: maker,\r\n  store: 'Good Smile Europe',\r\n  sourceUrl: window.location.href,\r\n  url: window.location.href\r\n})];\r\n    }\r\n\r\n    function parseGoodSmile() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        if (json.name || json.price || json.imageUrl) {\r\n            const releaseDate =\r\n                  findGoodSmileReleaseDate() ||\r\n                  findReleaseDateInPage() ||\r\n                  json.releaseDate ||\r\n                  '';\r\n\r\n            return [mergeData(json, extractFromMeta(), {\r\n                releaseDate,\r\n                brand: json.brand || json.maker || 'Good Smile Company',\r\n                maker: json.maker || json.brand || 'Good Smile Company',\r\n                manufacturer: json.manufacturer || json.maker || json.brand || 'Good Smile Company',\r\n                store: 'Good Smile'\r\n            })];\r\n        }\r\n\r\n        const name = text('h1') || text('.product-title') || getMeta('og:title');\r\n        const priceText = text('[class*=\"price\"]') || findLabelValue(['Price', '価格']);\r\n        const imageUrl = getBestImage(['.product-image img', '.swiper-slide img', 'img']);\r\n        const brand = 'Good Smile Company';\r\n        const releaseDate =\r\n              findGoodSmileReleaseDate() ||\r\n              findReleaseDateInPage() ||\r\n              findLabelValue(['Release Date', 'Release', '発売時期', 'Release Info']) ||\r\n              '';\r\n        return [{\r\n            name,\r\n            price: priceText,\r\n            currency: detectCurrency(priceText) || 'JPY',\r\n            brand,\r\n            maker: brand,\r\n            manufacturer: brand,\r\n            releaseDate,\r\n            imageUrl,\r\n            images: imageUrl ? [imageUrl] : [],\r\n            sourceUrl: window.location.href,\r\n            store: 'Good Smile'\r\n        }];\r\n    }\r\n\r\n    function getOrzGKSelectedVariationPrice() {\r\n        const selectors = [\r\n            '.single_variation .woocommerce-variation-price .woocommerce-Price-amount bdi',\r\n            '.single_variation .woocommerce-variation-price .woocommerce-Price-amount',\r\n            '.single_variation .woocommerce-variation-price .price',\r\n            '.woocommerce-variation-price .woocommerce-Price-amount bdi',\r\n            '.woocommerce-variation-price .woocommerce-Price-amount',\r\n            '.woocommerce-variation-price .price'\r\n        ];\r\n\r\n        for (const selector of selectors) {\r\n            const el = document.querySelector(selector);\r\n            if (!el) continue;\r\n\r\n            const value = cleanText(el.textContent || el.innerText || '');\r\n            if (value && /[\\d]/.test(value)) {\r\n                return value;\r\n            }\r\n        }\r\n\r\n        return '';\r\n    }\r\n\r\n    function getCurrencyFromPriceText(value) {\r\n        const raw = String(value || '');\r\n\r\n        if (raw.includes('€')) return 'EUR';\r\n        if (raw.includes('$')) return 'USD';\r\n        if (raw.includes('¥') || raw.includes('円')) return 'JPY';\r\n        if (/EUR/i.test(raw)) return 'EUR';\r\n        if (/USD/i.test(raw)) return 'USD';\r\n        if (/JPY/i.test(raw)) return 'JPY';\r\n\r\n        return '';\r\n    }\r\n\r\n    function findOrzGKReleaseDate() {\r\n        const bodyText = cleanText(document.body ? document.body.innerText : '');\r\n\r\n        const match = bodyText.match(\r\n            /Est\\.?\\s*Released\\s*Time[\\s:：-]{0,30}(20\\d{2})[\\/.-](0?[1-9]|1[0-2])/i\r\n        );\r\n\r\n        if (match) {\r\n            return `${match[1]}-${String(match[2]).padStart(2, '0')}`;\r\n        }\r\n\r\n        return findReleaseDateInPage();\r\n    }\r\n\r\n    function parseOrzGK() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct()) || {};\r\n        const meta = extractFromMeta() || {};\r\n\r\n        const galleryImages = collectImagesFromSelectors([\r\n            '.woocommerce-product-gallery img',\r\n            '.product-gallery img',\r\n            '.product img',\r\n            'main img'\r\n        ]);\r\n\r\n        const title = stripSiteSuffix(\r\n            json.name ||\r\n            meta.name ||\r\n            text('h1.product-title') ||\r\n            text('h1.entry-title') ||\r\n            text('h1') ||\r\n            document.title\r\n        );\r\n\r\n        const manufacturerFromTitle =\r\n              (title.match(/^([A-Z0-9][A-Z0-9 ._-]+?)\\s+-\\s+/i) || [])[1] || '';\r\n\r\n        const fullText = cleanText(document.body ? document.body.innerText : '');\r\n\r\n        const janCandidate =\r\n              looksLikeJan(json.jan) ||\r\n              looksLikeJan(findJanInPage()) ||\r\n              looksLikeJan((fullText.match(/\\b\\d{12,14}\\b/) || [])[0]) ||\r\n              '';\r\n\r\n        const selectedVariationPrice = getOrzGKSelectedVariationPrice();\r\n\r\n        const priceText =\r\n              selectedVariationPrice ||\r\n              json.price ||\r\n              meta.price ||\r\n              text('.summary .price') ||\r\n              text('.product .price') ||\r\n              '';\r\n\r\n        const currency =\r\n              getCurrencyFromPriceText(selectedVariationPrice) ||\r\n              getCurrencyFromPriceText(priceText) ||\r\n              json.currency ||\r\n              meta.currency ||\r\n              detectCurrency(priceText) ||\r\n              '';\r\n\r\n        const images = unique([\r\n            ...(json.images || []),\r\n            ...(meta.images || []),\r\n            ...galleryImages\r\n        ]);\r\n\r\n        const releaseDate =\r\n              findReleaseDateInPage() ||\r\n              json.releaseDate ||\r\n              meta.releaseDate ||\r\n              '';\r\n\r\n        const brand =\r\n              cleanText(json.brand || json.maker || json.manufacturer || manufacturerFromTitle);\r\n\r\n        return [{\r\n            name: title,\r\n            price: priceText,\r\n            currency,\r\n\r\n            brand,\r\n            maker: brand,\r\n            manufacturer: brand,\r\n\r\n            releaseDate,\r\n            month: '',\r\n            year: '',\r\n\r\n            imageUrl: json.imageUrl || meta.imageUrl || galleryImages[0] || '',\r\n            img: json.img || meta.img || galleryImages[0] || '',\r\n            images,\r\n\r\n            jan: janCandidate,\r\n            code: json.code || json.sku || json.mpn || janCandidate,\r\n\r\n            sku: json.sku || '',\r\n            store: 'OrzGK',\r\n            sourceUrl: window.location.href,\r\n            url: window.location.href,\r\n\r\n            raw: {\r\n                json,\r\n                meta,\r\n                selectedVariationPrice,\r\n                priceText,\r\n                currency\r\n            }\r\n        }];\r\n    }\r\n\r\n    function parseGeneric() {\r\n        const json = extractFromJsonLdProduct(findJsonLdProduct());\r\n        if (json.name || json.price || json.imageUrl) return [mergeData(json, extractFromMeta())];\r\n\r\n        const name = text('h1') || text('h2') || getMeta('og:title') || document.title;\r\n        const priceText = text('[class*=\"price\"]') || text('[id*=\"price\"]') || getMeta('product:price:amount') || '';\r\n        const imageUrl = getBestImage(['[class*=\"product\"] img', '[class*=\"gallery\"] img', 'main img', 'img']);\r\n        const brand = findLabelValue(['Brand', 'Maker', 'Manufacturer', 'Производитель', 'Бренд']);\r\n        const releaseDate = findLabelValue(['Release Date', 'Release', 'Дата релиза', '発売日']);\r\n\r\n        return [{\r\n            name,\r\n            price: priceText,\r\n            currency: getMeta('product:price:currency') || detectCurrency(priceText),\r\n            brand,\r\n            maker: brand,\r\n            manufacturer: brand,\r\n            releaseDate,\r\n            imageUrl,\r\n            images: imageUrl ? [imageUrl] : [],\r\n            sourceUrl: window.location.href,\r\n            store: location.hostname.replace(/^www\\./, '')\r\n        }];\r\n    }\r\n\r\n    function getCurrentProfile() {\r\n        const host = location.hostname.replace(/^www\\./, '');\r\n        return SITE_PROFILES.find(profile => profile.matches(host)) || {\r\n            id: 'generic',\r\n            name: host,\r\n            matches: () => true,\r\n            parse: parseGeneric\r\n        };\r\n    }\r\n\r\n    function copyToClipboard(value) {\r\n        if (typeof GM_setClipboard === 'function') {\r\n            GM_setClipboard(value, 'text');\r\n            return Promise.resolve();\r\n        }\r\n        return navigator.clipboard.writeText(value);\r\n    }\r\n\r\n    async function sendToTracker() {\r\n        try {\r\n            const profile = getCurrentProfile();\r\n            const rawItems = profile.parse();\r\n\r\n            const items = rawItems\r\n            .map(item => normalizeItem(item, profile.id, profile.name))\r\n            .filter(item => item.name || item.imageUrl || item.price);\r\n\r\n            if (!items.length) {\r\n                alert('Не получилось найти данные товара на этой странице.');\r\n                return;\r\n            }\r\n\r\n            const payload = makePayload(profile, items);\r\n            const dataStr = JSON.stringify(payload, null, 2);\r\n\r\n            await copyToClipboard(dataStr);\r\n\r\n            const first = items[0];\r\n            alert(\r\n                `Скопировано для Figure Tracker!\\n\\n` +\r\n                `Сайт: ${profile.name}\\n` +\r\n                `Название: ${first.name || '—'}\\n` +\r\n                `Цена: ${first.price || '—'} ${first.currency || ''}\\n` +\r\n                `Производитель: ${first.maker || '—'}\\n` +\r\n                `${first.jan ? `JAN: ${first.jan}\\n` : ''}` +\r\n                `${first.code ? `Код: ${first.code}` : ''}`\r\n      );\r\n        } catch (error) {\r\n            console.error('[Figure Tracker Importer]', error);\r\n            alert('Ошибка при сборе данных. Подробности в console.');\r\n        }\r\n    }\r\n\r\n    function createButton() {\r\n        if (document.getElementById('figure-tracker-import-btn')) return;\r\n\r\n        const btn = document.createElement('button');\r\n        btn.id = 'figure-tracker-import-btn';\r\n        btn.innerHTML = '📋 В трекер';\r\n\r\n        Object.assign(btn.style, {\r\n            position: 'fixed',\r\n            top: '115px',\r\n            right: '20px',\r\n            zIndex: '999999',\r\n            padding: '10px 16px',\r\n            background: '#f38029',\r\n            color: '#ffffff',\r\n            fontSize: '14px',\r\n            fontWeight: 'bold',\r\n            border: 'none',\r\n            borderRadius: '10px',\r\n            cursor: 'pointer',\r\n            boxShadow: '0 4px 14px rgba(0,0,0,0.25)',\r\n            transition: 'transform 0.15s ease, background 0.2s ease'\r\n        });\r\n\r\n        btn.addEventListener('mouseenter', () => {\r\n            btn.style.background = '#ff9a3d';\r\n            btn.style.transform = 'translateY(-1px)';\r\n        });\r\n\r\n        btn.addEventListener('mouseleave', () => {\r\n            btn.style.background = '#f38029';\r\n            btn.style.transform = 'translateY(0)';\r\n        });\r\n\r\n        btn.addEventListener('click', sendToTracker);\r\n\r\n        document.body.appendChild(btn);\r\n    }\r\n\r\n    function waitForPageReady() {\r\n        if (document.readyState === 'loading') {\r\n            document.addEventListener('DOMContentLoaded', createButton);\r\n        } else {\r\n            createButton();\r\n        }\r\n    }\r\n\r\n    waitForPageReady();\r\n})();";

function isMobileViewport() {
  return window.matchMedia('(max-width: 768px)').matches;
}

function isDisplayed(id) {
  return isMotionVisible(document.getElementById(id));
}

function shouldIgnoreDuplicateNav(lastAt, gap = 140) {
  const now = performance.now();
  return Boolean(lastAt) && now - lastAt < gap;
}

function isEntitySwipeBlocked(event) {
  return Boolean(event?.target?.closest?.(
    'button, a, input, textarea, select, video, [data-no-swipe], [data-no-card-open]'
  ));
}

function pushUiHistory(kind) {
  if (!window.history?.pushState || appState.historyLayer === kind) return;
  history.pushState({ figureTrackerLayer: kind }, '');
  appState.historyLayer = kind;
}

export function updateGlobalSearchDropdownTop() {
  const input = document.getElementById('globalSearchInput');
  if (!input) return;
  const rect = input.getBoundingClientRect();
  const left = Math.max(12, rect.left);
  const width = Math.max(0, Math.min(Math.max(rect.width, 360), window.innerWidth - left - 12));
  const root = document.documentElement;
  root.style.setProperty('--global-search-dropdown-top', `${Math.round(rect.bottom + 6)}px`);
  root.style.setProperty('--global-search-dropdown-left', `${Math.round(left)}px`);
  root.style.setProperty('--global-search-dropdown-width', `${Math.round(width)}px`);
  root.style.setProperty('--global-search-dropdown-height', `${Math.max(80, window.innerHeight - rect.bottom - 24)}px`);
}

export function stopMediaEvent(event) {
  event?.stopPropagation();
}

export function isCardOpenBlocked(event) {
  return Boolean(event?.target?.closest(
    'video, audio, button, a, input, select, textarea, [data-no-card-open], [data-no-swipe], [data-no-lightbox-close], .app-video-wrap, .app-video-controls, .app-video-play, .app-video-mute, .media-video-preview, .media-video-toggle, .media-video-sound, .media-open-btn, .lightbox-arrow, .lightbox-close'
  ));
}

export function pauseAllVideosExcept(exceptVideo = null) {
  document.querySelectorAll('video').forEach(video => {
    if (video.dataset.gifLike === 'true') return;
    if (video !== exceptVideo && !video.paused) video.pause();
  });
}

export function updateAppVideoControls(video) {
  const wrap = video?.closest?.('.app-video-wrap');
  if (!wrap) return;
  const playBtn = wrap.querySelector('.app-video-play');
  const muteBtn = wrap.querySelector('.app-video-mute');
  if (playBtn) playBtn.textContent = video.paused || video.ended ? '▶' : '⏸';
  if (muteBtn) muteBtn.textContent = video.muted ? '🔇' : '🔊';
}

export function toggleAppVideoPlay(event, videoId) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
    event._handledByVideo = true;
  }
  const video = typeof videoId === 'string' ? document.getElementById(videoId) : (videoId || event?.target?.closest?.('.app-video-wrap')?.querySelector('video'));
  if (!video) return;
  if (video.paused || video.ended) video.play?.().catch(console.warn);
  else video.pause();
  updateAppVideoControls(video);
}

export function toggleAppVideoMute(event, videoId) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
    event._handledByVideo = true;
  }
  const video = typeof videoId === 'string' ? document.getElementById(videoId) : (videoId || event?.target?.closest?.('.app-video-wrap')?.querySelector('video'));
  if (!video) return;
  video.muted = !video.muted;
  updateAppVideoControls(video);
}

export function bindAppVideoControls(root = document) {
  root.querySelectorAll?.('video[data-app-video="true"]').forEach(video => {
    if (video.dataset.videoBound === 'true') {
      updateAppVideoControls(video);
      return;
    }
    video.dataset.videoBound = 'true';
    ['play', 'pause', 'volumechange', 'ended'].forEach(eventName => {
      video.addEventListener(eventName, () => updateAppVideoControls(video));
    });
    updateAppVideoControls(video);
  });
}

function createAppVideoElement(src, className = '', wrapClass = '') {
  const wrap = document.createElement('div');
  wrap.className = `app-video-wrap ${wrapClass}`.trim();
  wrap.dataset.noCardOpen = 'true';
  wrap.dataset.noSwipe = 'true';
  wrap.dataset.noLightboxClose = 'true';

  if (typeof src === 'string' && src.includes('drive.google.com/file/d/') && src.includes('/preview')) {
    const iframe = document.createElement('iframe');
    iframe.className = `app-video ${className}`.trim();
    iframe.src = src;
    iframe.allow = 'autoplay; fullscreen';
    iframe.loading = 'lazy';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.minHeight = '280px';
    iframe.style.border = 'none';
    iframe.dataset.noCardOpen = 'true';
    iframe.dataset.noSwipe = 'true';
    iframe.dataset.noLightboxClose = 'true';
    wrap.appendChild(iframe);
    return { wrap, video: iframe };
  }

  const videoId = `app-video-${uuid()}`;
  const video = document.createElement('video');
  video.id = videoId;
  video.className = `app-video ${className}`.trim();
  video.src = src;
  video.playsInline = true;
  video.preload = 'metadata';
  video.dataset.appVideo = 'true';
  video.dataset.noCardOpen = 'true';
  video.dataset.noSwipe = 'true';
  video.dataset.noLightboxClose = 'true';
  video.onerror = () => handleMediaLoadError(video);

  const controls = document.createElement('div');
  controls.className = wrapClass.includes('lightbox')
    ? 'app-video-controls lightbox-video-controls'
    : 'app-video-controls';
  controls.dataset.noCardOpen = 'true';
  controls.dataset.noSwipe = 'true';
  controls.dataset.noLightboxClose = 'true';
  controls.innerHTML = `
    <button class="app-video-play" type="button" onclick="toggleAppVideoPlay(event, '${videoId}')">▶</button>
    <button class="app-video-mute" type="button" onclick="toggleAppVideoMute(event, '${videoId}')">🔇</button>
  `;
  wrap.append(video, controls);
  return { wrap, video };
}

function captureAppVideoState(sourceVideo) {
  if (sourceVideo?.tagName !== 'VIDEO') return null;
  return {
    currentTime: sourceVideo.currentTime || 0,
    paused: sourceVideo.paused,
    muted: sourceVideo.muted,
    volume: sourceVideo.volume,
    playbackRate: sourceVideo.playbackRate || 1
  };
}

export function syncPreviewVideoToggle(video) {
  const wrapper = video?.closest?.('.media-video-preview');
  if (!wrapper) return;
  const isPlaying = Boolean(video && !video.paused && !video.ended);
  wrapper.classList.toggle('is-playing', isPlaying);
  const btn = wrapper.querySelector('.media-video-toggle');
  if (btn) {
    const icon = isPlaying ? '⏸' : '▶';
    const label = isPlaying ? t('video.pause') : t('video.play');
    if (btn.textContent !== icon) btn.textContent = icon;
    if (btn.getAttribute('aria-label') !== label) btn.setAttribute('aria-label', label);
  }
  const soundBtn = wrapper.querySelector('.media-video-sound');
  if (soundBtn) {
    const icon = video.muted ? '🔇' : '🔊';
    const label = video.muted ? t('video.soundOn') : t('video.soundOff');
    if (soundBtn.textContent !== icon) soundBtn.textContent = icon;
    if (soundBtn.getAttribute('aria-label') !== label) soundBtn.setAttribute('aria-label', label);
  }
}

export function togglePreviewVideoSound(event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
    event._handledByVideo = true;
  }
  const wrapper = event?.currentTarget?.closest?.('.media-video-preview')
    || event?.target?.closest?.('.media-video-preview')
    || (event instanceof HTMLElement ? event.closest('.media-video-preview') : null);
  const video = wrapper?.querySelector('video');
  if (!video) return;

  video.muted = !video.muted;
  video.volume = video.muted ? 0 : 1;
  syncPreviewVideoToggle(video);
}

export function ensurePreviewVideoControls(root = document) {
  const wrappers = root.matches?.('.media-video-preview') ? [root] : root.querySelectorAll?.('.media-video-preview');
  wrappers?.forEach(wrapper => {
    const video = wrapper.querySelector('video');
    if (!video) return;
    if (!wrapper.querySelector('.media-video-toggle')) {
      const btn = document.createElement('button');
      btn.className = 'media-video-toggle';
      btn.type = 'button';
      btn.setAttribute('aria-label', t('video.play') || 'Play video');
      btn.textContent = '▶';
      btn.onclick = togglePreviewVideo;
      btn.onpointerdown = stopMediaEvent;
      btn.ontouchstart = stopMediaEvent;
      wrapper.appendChild(btn);
    }
    if (!wrapper.querySelector('.media-video-sound')) {
      const btn = document.createElement('button');
      btn.className = 'media-video-sound';
      btn.type = 'button';
      btn.setAttribute('aria-label', t('video.soundOn') || 'Sound');
      btn.textContent = video.muted ? '🔇' : '🔊';
      btn.onclick = togglePreviewVideoSound;
      btn.onpointerdown = stopMediaEvent;
      btn.ontouchstart = stopMediaEvent;
      wrapper.appendChild(btn);
    }
    syncPreviewVideoToggle(video);
  });
}

export function initPreviewVideoControlsObserver() {
  if (appState.previewVideoControlsObserver) return;
  appState.previewVideoControlsObserver = true;
  const pending = new Set();
  const flush = () => {
    for (const wrapper of pending) {
      if (wrapper.isConnected) ensurePreviewVideoControls(wrapper);
    }
    pending.clear();
  };
  const observer = new MutationObserver(records => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        if (node.matches('.media-video-preview')) pending.add(node);
        node.querySelectorAll('.media-video-preview').forEach(wrapper => pending.add(wrapper));
        const parent = node.parentElement?.closest('.media-video-preview');
        if (parent && (node.matches('video') || node.querySelector('video'))) pending.add(parent);
      }
    }
    if (pending.size) scheduleMotionFrame(flush);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  ensurePreviewVideoControls(document);
}

export async function togglePreviewVideo(event) {
  if (event) {
    event.preventDefault();
    event.stopPropagation();
    event._handledByVideo = true;
  }
  
  const wrapper = event?.currentTarget?.closest?.('.media-video-preview')
    || event?.target?.closest?.('.media-video-preview')
    || (event instanceof HTMLElement ? event.closest('.media-video-preview') : null);
  
  if (!wrapper) return;
  const video = wrapper.querySelector('video');
  if (!video) return;

  if (video.paused || video.ended) {
    pauseAllVideosExcept(video);
    try {
      await video.play();
    } catch (err) {
      console.warn('[togglePreviewVideo] Не удалось запустить видео:', err);
    }
  } else {
    video.pause();
  }
  syncPreviewVideoToggle(video);
}

export function closeTopHistoryLayer() {
  appState.historyLayer = null;

  if (isDisplayed('commandPaletteOverlay') && typeof window.closeCommandPalette === 'function') {
    window.closeCommandPalette();
    return true;
  }
  if (isDisplayed('globalSearchResults') && !document.getElementById('globalSearchResults').hasAttribute('data-search-detail')) {
    hideGlobalSearchResults();
    return true;
  }
  if (isDisplayed('lightboxOverlay')) {
    closeLightbox();
    return true;
  }
  if (isDisplayed('modalOverlay')) {
    closeModal();
    return true;
  }
  if (isDisplayed('formOverlay')) {
    closeForm();
    return true;
  }
  if (isDisplayed('wishFormOverlay')) {
    closeWishForm();
    return true;
  }
  if (closeWorkspacePopup()) return true;
  if (appState.selectedOrder && ['collection', 'cancelled'].includes(appState.currentTab)) {
    backToOrders();
    return true;
  }
  if (STANDALONE_TABS.has(appState.currentTab)) {
    appState.standaloneTabHistory = false;
    switchTab('collection');
    return true;
  }
  return false;
}

export function bindHistoryBackHandling() {
  if (appState.historyBackBound) return;
  appState.historyBackBound = true;
  window.addEventListener('popstate', () => {
    closeTopHistoryLayer();
  });
}

function getTelegramSettings() {
  return {
    tgBotToken: state.settings?.tgBotToken || state.settings?.telegramBotToken || state.settings?.botToken || '',
    tgChatId: state.settings?.tgChatId || ''
  };
}

function findTelegramFileIdByElementOrUrl(el, url) {
  if (el?.dataset?.fileId) return el.dataset.fileId;
  const fromUrl = extractTelegramFileId(url);
  if (fromUrl) return fromUrl;
  const allItems = [...(state.items || []), ...(state.wishlist || [])];
  for (const item of allItems) {
    for (const m of (item.media || [])) {
      if (m && typeof m === 'object' && m.fileId) {
        if (m.url === url || m.src === url || (url && m.url && url.includes(m.fileId))) {
          return m.fileId;
        }
      }
    }
  }
  return '';
}

const mediaFallbacks = new WeakMap();

export async function handleMediaLoadError(el) {
  if (!el || mediaFallbacks.has(el)) return;
  const currentSrc = el.getAttribute?.('src') || el.currentSrc || el.src || '';
  const provider = el.dataset?.provider || (isDriveUrl(currentSrc) ? 'drive' : isTelegramFileUrl(currentSrc) ? 'telegram' : '');
  if (!['drive', 'telegram'].includes(provider)) {
    if (el.style) el.style.opacity = '.35';
    return;
  }
  let fileId;
  try {
    fileId = el.dataset?.fileId || (provider === 'drive' ? extractDriveFileId(currentSrc) : findTelegramFileIdByElementOrUrl(el, currentSrc));
  } catch { return; }
  if (!fileId) return;

  const retry = (async () => {
    const isImage = el.tagName === 'IMG';
    const key = provider === 'drive' ? `drive:${fileId}` : fileId;
    let source = isImage ? await getCachedImageDataUrl(key) : '';
    if (!source && provider === 'drive' && isImage) source = getDriveThumbnailUrl(fileId, 1600);
    if (!source && provider === 'telegram') {
      source = await refreshTelegramMediaUrl({ provider, fileId, mediaType: el.dataset?.mediaType }, getTelegramSettings().tgBotToken);
    }
    if (!source || source === currentSrc || el.isConnected === false ||
        (el.getAttribute?.('src') || el.currentSrc || el.src || '') !== currentSrc) return;
    el.src = source;
    if (el.tagName === 'VIDEO') {
      el.querySelectorAll('source').forEach(node => { node.src = source; });
      el.load();
    }
  })();
  mediaFallbacks.set(el, retry);
  try { await retry; } catch (error) { console.warn('[media fallback]', error); }
}

if (typeof window !== 'undefined') window.handleMediaLoadError = handleMediaLoadError;

export async function hydrateTelegramMedia(root = document) {
  if (!root) return;
  const selector = 'video, img, iframe';
  const candidates = root.matches?.(selector) ? [root] : [...(root.querySelectorAll?.(selector) || [])];
  await Promise.all(candidates.map(el => {
    if (el.closest?.('.media-manager')) return;
    const source = el.getAttribute('src') || el.currentSrc || el.src || el.querySelector?.('source')?.getAttribute('src') || '';
    if (el.dataset?.provider !== 'telegram' && !isTelegramFileUrl(source)) return;
    if (!el.dataset.errorBound && !el.getAttribute('onerror') && !el.onerror) {
      el.dataset.errorBound = 'true';
      el.addEventListener('error', () => handleMediaLoadError(el), { once: true });
    }
    const failed = el.tagName === 'VIDEO' ? el.error : el.complete && !el.naturalWidth;
    if (source && (failed || /^(?:tg:\/\/|telegram:)/i.test(source))) return handleMediaLoadError(el);
  }));
}

export function scheduleRender(name, fn) {
  if (typeof fn !== 'function') return;
  renderQueue.set(name || fn.name || String(renderQueue.size), fn);
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => {
    try {
      [...renderQueue.values()].forEach(renderFn => renderFn());
    } finally {
      renderQueue.clear();
      renderScheduled = false;
    }
  });
}


let systemThemeListenerAttached = false;

export function applyUiTheme(theme) {
  theme = theme || state?.settings?.theme || (typeof document !== 'undefined' && document.getElementById('sTheme')?.value) || 'dark';
  if (!['dark', 'light', 'auto'].includes(theme)) {
    theme = 'dark';
  }

  if (state) {
    state.settings = state.settings || {};
    state.settings.theme = theme;
  }

  const sysTheme = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  const effectiveTheme = (theme === 'auto') ? sysTheme : theme;

  if (!systemThemeListenerAttached && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      if (mediaQuery) {
        const handleSysThemeChange = (e) => {
          if (state?.settings?.theme === 'auto') {
            const nextSysTheme = e.matches ? 'dark' : 'light';
            if (typeof document !== 'undefined' && document.body) {
              if (typeof document.body.setAttribute === 'function') {
                document.body.setAttribute('data-theme', nextSysTheme);
              }
              if (document.body.dataset) {
                document.body.dataset.theme = nextSysTheme;
              }
              refreshAnalyticsChartColors();
            }
          }
        };
        if (typeof mediaQuery.addEventListener === 'function') {
          mediaQuery.addEventListener('change', handleSysThemeChange);
          systemThemeListenerAttached = true;
        } else if (typeof mediaQuery.addListener === 'function') {
          mediaQuery.addListener(handleSysThemeChange);
          systemThemeListenerAttached = true;
        }
      }
    } catch (_) {}
  }

  if (typeof document !== 'undefined' && document.body) {
    const changed = document.body.dataset?.theme !== effectiveTheme;
    if (typeof document.body.setAttribute === 'function') {
      document.body.setAttribute('data-theme', effectiveTheme);
    }
    if (document.body.dataset) {
      document.body.dataset.theme = effectiveTheme;
    }
    if (changed) refreshAnalyticsChartColors();
  }

  const select = typeof document !== 'undefined' ? document.getElementById('sTheme') : null;
  if (select && select.value !== theme) {
    select.value = theme;
  }

  const toggle = typeof document !== 'undefined' ? document.getElementById('themeToggle') : null;
  if (toggle) {
    toggle.textContent = effectiveTheme === 'dark' ? 'DARK' : 'LIGHT';
    toggle.classList.toggle('is-dark', effectiveTheme === 'dark');
    toggle.classList.toggle('is-light', effectiveTheme === 'light');
  }

  return effectiveTheme;
}

export function applyUiDensity(density) {
  let validDensity = density;
  if (validDensity !== 'comfortable' && validDensity !== 'compact') {
    const fromSettings = (typeof state !== 'undefined' && state?.settings?.density);
    const fromSelect = (typeof document !== 'undefined' && typeof document.getElementById === 'function' && document.getElementById('sDensity')?.value);
    validDensity = (fromSettings === 'comfortable' || fromSettings === 'compact')
      ? fromSettings
      : ((fromSelect === 'comfortable' || fromSelect === 'compact') ? fromSelect : 'compact');
  }

  if (typeof state !== 'undefined') {
    if (!state.settings) {
      state.settings = {};
    }
    state.settings.density = validDensity;
  }

  if (typeof document !== 'undefined' && document.body) {
    if (typeof document.body.setAttribute === 'function') {
      document.body.setAttribute('data-density', validDensity);
    }
    if (document.body.dataset) {
      document.body.dataset.density = validDensity;
    }
  }

  if (typeof document !== 'undefined' && typeof document.getElementById === 'function') {
    const densitySelect = document.getElementById('sDensity');
    if (densitySelect && densitySelect.value !== validDensity) {
      densitySelect.value = validDensity;
    }
  }

  syncLiquidNavigation();
  return validDensity;
}

export function toggleTheme() {
  state.settings = state.settings || {};
  const current = state.settings.theme || 'dark';
  let next = 'light';
  if (current === 'light') {
    next = 'dark';
  } else if (current === 'dark') {
    next = 'light';
  } else if (current === 'auto') {
    const sysTheme = (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    next = sysTheme === 'dark' ? 'light' : 'dark';
  }
  state.settings.theme = next;
  const select = typeof document !== 'undefined' ? document.getElementById('sTheme') : null;
  if (select) select.value = next;
  applyUiTheme(next);
  persist();
}

export function applyGlassStyle(mode) {
  const style = (mode === 'clear') ? 'clear' : 'frosted';
  if (typeof document !== 'undefined' && document.body) {
    if (typeof document.body.setAttribute === 'function') {
      document.body.setAttribute('data-glass', style);
    }
    if (document.body.dataset) {
      document.body.dataset.glass = style;
    }
  }
  try {
    localStorage.setItem('glass_style', style);
  } catch (e) {}
  if (state.settings) {
    state.settings.glassStyle = style;
  }

  const label = document.getElementById('glassToggleText');
  if (label) label.textContent = (style === 'clear') ? 'Прозрачное' : 'Блюр';

  const select = document.getElementById('sGlassStyle');
  if (select && select.value !== style) select.value = style;
}

export function toggleGlassStyle() {
  const current = document.body.getAttribute('data-glass') || document.body.dataset.glass || 'frosted';
  const next = (current === 'frosted') ? 'clear' : 'frosted';
  applyGlassStyle(next);
}

export function setGlassStyle(mode) {
  applyGlassStyle(mode);
}

window.applyGlassStyle = applyGlassStyle;
window.toggleGlassStyle = toggleGlassStyle;
window.setGlassStyle = applyGlassStyle;
window.applyUiDensity = applyUiDensity;
window.applyUiTheme = applyUiTheme;

export function toast(message, options = {}) {
  return notifyToast(message, options);
}

export function stopMedia(root = document, options = {}) {
  const resetSrc = Boolean(options.resetSrc);
  root?.querySelectorAll?.('video, audio')?.forEach(media => {
    try {
      if (media.dataset?.gifLike === 'true') return;
      media.pause();
      media.currentTime = 0;
      if (resetSrc) {
        media.removeAttribute('src');
        media.querySelectorAll('source').forEach(source => source.removeAttribute('src'));
        media.load();
      }
    } catch (error) {
      console.warn('Failed to stop media', error);
    }
  });
}

let tagsCache = null;

export function invalidateTagsCache() {
  tagsCache = null;
}

export function getAllTags() {
  if (tagsCache) return tagsCache;
  const fromItems = (state.items || []).flatMap(item => item.tags || []);
  const fromWishlist = (state.wishlist || []).flatMap(item => item.tags || []);
  const fromSettings = state.settings?.tags || state.tags || [];
  tagsCache = mergeTags(fromSettings, fromItems, fromWishlist).sort((a, b) => a.localeCompare(b));
  return tagsCache;
}

export function saveGlobalTags(tags) {
  state.settings = state.settings || {};
  state.settings.tags = mergeTags(tags);
}

export function syncGlobalTags() {
  invalidateTagsCache();
  saveGlobalTags(getAllTags());
}

export function ensureSearchIndexes() {
  (state.items || []).forEach(item => {
    if (item) item._searchText = buildSearchText(item);
  });
  (state.wishlist || []).forEach(wish => {
    if (wish) wish._searchText = buildSearchText(wish);
  });
}

function searchTextOf(item) {
  return item?._searchText || buildSearchText(item);
}

export function getGlobalSearchQuery() {
  return String(state.search?.global || '').trim().toLowerCase();
}

function getGlobalSearchWords(query = getGlobalSearchQuery()) {
  return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
}

export function matchesGlobalSearch(item, query = getGlobalSearchQuery()) {
  const words = getGlobalSearchWords(query);
  if (!words.length) return true;
  const searchText = searchTextOf(item);
  return words.every(word => searchText.includes(word));
}

export function getGlobalSearchCounts() {
  const items = (state.items || []).filter(item => matchesGlobalSearch(item));
  const wishlist = (state.wishlist || []).filter(wish => matchesGlobalSearch(wish));
  return { collection: items.length, wishlist: wishlist.length, total: items.length + wishlist.length };
}

export function syncGlobalSearchInput() {
  const input = document.getElementById('globalSearchInput');
  if (input && document.activeElement !== input) input.value = state.search?.global || '';
  renderGlobalSearchCounts();
}

export function renderGlobalSearchCounts() {
  const box = document.getElementById('globalSearchCounts');
  if (!box) return;
  const query = String(state.search?.global || '').trim();
  if (!query) { box.textContent = ''; return; }
  const counts = getGlobalSearchCounts();
  box.textContent = t('globalSearch.counts', counts);
}

function globalSearchTextOf(item = {}, type = 'collection') {
  const comments = (item.comments || []).map(comment => comment?.text || '');
  const tasks = (item.tasks || []).flatMap(task => [task?.title, task?.note, task?.type]);
  return [
    item.name,
    item.orderNumber,
    item.orderName,
    item.store,
    item.manufacturer,
    item.region,
    item.status,
    item.tracking,
    item.jan,
    item.sku,
    item.code,
    item.releaseDate,
    item.shopUrl,
    item.source,
    item.sourceUrl,
    type === 'wishlist' ? item.priority : '',
    type === 'wishlist' ? (item.notes || item.note) : '',
    ...comments,
    ...tasks,
    ...(item.tags || [])
  ].filter(Boolean).join(' ').toLowerCase();
}

function globalSearchMatchContext(item = {}, query = getGlobalSearchQuery()) {
  const words = getGlobalSearchWords(query);
  if (!words.length) return null;
  const matchText = value => {
    const text = String(value || '').toLowerCase();
    return text && words.every(word => text.includes(word));
  };
  const task = (item.tasks || []).find(task => matchText(`${task?.title || ''} ${task?.note || ''}`));
  if (task) return { kind: 'task', label: 'Задача', text: [task.title, task.note].filter(Boolean).join(' · ') };
  const comment = (item.comments || []).find(comment => matchText(comment?.text));
  if (comment) return { kind: 'comment', label: 'Комментарий', text: comment.text || '' };
  return null;
}

function highlightSearchMatch(text, query) {
  const source = String(text || '');
  const needle = String(query || '').trim();
  if (!needle) return H(source);
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return H(source).replace(new RegExp(`(${escaped})`, 'ig'), '<mark>$1</mark>');
}

function getGlobalSearchResults(query = getGlobalSearchQuery()) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const matches = (item, type) => {
    const text = globalSearchTextOf(item, type);
    return words.every(word => text.includes(word));
  };
  const collection = (state.items || [])
    .filter(item => matches(item, 'collection'))
    .map(item => ({ type: 'collection', item, context: globalSearchMatchContext(item, q) }));
  const wishlist = (state.wishlist || [])
    .filter(item => matches(item, 'wishlist'))
    .map(item => ({ type: 'wishlist', item, context: globalSearchMatchContext(item, q) }));
  return [...collection, ...wishlist].slice(0, 10);
}

function refreshVisibleEntitySearch() {
  const box = document.getElementById('globalSearchResults');
  if (!isMotionVisible(box)) return;
  if (box.hasAttribute('data-search-detail')) box.dataset.searchChanged = '';
  else renderGlobalSearchResults();
}

export function hideGlobalSearchResults() {
  const box = document.getElementById('globalSearchResults');
  if (!box || box.hasAttribute('data-search-detail')) return;
  setMotionVisible(box, false, { ...searchMotion, onHidden: () => { box.innerHTML = ''; } });
  appState.globalSearchResults = [];
  if (appState.historyLayer === 'search') appState.historyLayer = null;
}

export function renderGlobalSearchResults() {
  const box = document.getElementById('globalSearchResults');
  if (!box || box.hasAttribute('data-search-detail')) return;
  const query = getGlobalSearchQuery();
  const results = getGlobalSearchResults(query);
  appState.globalSearchResults = results;
  if (!results.length) {
    hideGlobalSearchResults();
    return;
  }

  box.innerHTML = results.map((result, index) => {
    const item = result.item || {};
    const isWish = result.type === 'wishlist';
    const thumb = renderMediaTag(itemCoverMedia(item), 'global-search-result-img');
    const badge = isWish ? t('globalSearch.wishlist') : t('globalSearch.collection');
    const meta = isWish
      ? [item.priority, item.manufacturer, item.store].filter(Boolean).join(' · ')
      : [item.orderNumber || item.orderName, item.status, item.store].filter(Boolean).join(' · ');
    const context = result.context;
    return `<button class="global-search-result${index === 0 ? ' active' : ''}" type="button" data-result-index="${index}" data-shared-type="${result.type}" data-shared-id="${H(item.id)}" data-shared-source="search">
      <span class="global-search-result-img" data-card-media${thumb ? '' : ' data-missing-cover'}>${thumb}</span>
      <span class="global-search-result-body">
        <span class="global-search-result-badge">${badge}</span>
        <span class="global-search-result-name">${highlightSearchMatch(item.name || '—', query)}</span>
        <span class="global-search-result-meta">${highlightSearchMatch(meta || '—', query)}</span>
        ${context ? `<span class="global-search-result-context"><span>${H(context.label)}</span>${highlightSearchMatch(context.text, query)}</span>` : ''}
      </span>
    </button>`;
  }).join('');
  updateGlobalSearchDropdownTop();
  if (!isMotionVisible(box)) pushUiHistory('search');
  setMotionVisible(box, true, searchMotion);
}

export function openGlobalSearchResult(index = 0, trigger) {
  const position = Number(index);
  const result = appState.globalSearchResults?.[position];
  if (!result?.item?.id) return;
  const card = trigger || document.getElementById('globalSearchResults')?.children[position];
  openEntityDetail(result.type, result.item.id, card);
}

export function handleGlobalSearchKeydown(event) {
  if (event.key === 'Escape') {
    hideGlobalSearchResults();
    return;
  }
  if (event.key === 'Enter') {
    const results = appState.globalSearchResults || [];
    if (!results.length) return;
    event.preventDefault();
    openGlobalSearchResult(0);
  }
}

export function setGlobalSearch(value) {
  state.search = state.search || {};
  state.search.global = String(value || '');
  appState.selectedOrder = null;
  resetGalleryPagination();
  schedulePersist();
  scheduleRender('main', render);
  scheduleRender('wishlist', renderWishlist);
  scheduleRender('gallery', renderGallery);
  scheduleRender('shelf', renderShelf);
  renderGlobalSearchCounts();
  renderGlobalSearchResults();
}

export function resetAllFilters() {
  appState.filterStatus = null;
  appState.activeTag = null;
  appState.selectedOrder = null;
  state.search = state.search || {};
  state.search.global = '';
  syncGlobalSearchInput();

  const storeEl = document.getElementById('filterStore');
  if (storeEl) storeEl.value = '';
  const regionEl = document.getElementById('filterRegion');
  if (regionEl) regionEl.value = '';
  const searchInput = document.getElementById('searchInput');
  if (searchInput) searchInput.value = '';
  const wishPriority = document.getElementById('wishPriorityFilter');
  if (wishPriority) wishPriority.value = '';
  const showHidden = document.getElementById('showHiddenToggle');
  if (showHidden) showHidden.checked = false;

  schedulePersist();
  render();
  renderWishlist();
}

window.resetAllFilters = resetAllFilters;

export function showRatesBadge() {
  const badge = document.getElementById('ratesBadge');
  if (!badge) return;
  badge.removeAttribute?.('data-i18n');
  const { USD, JPY, UAH } = state.rates;
  const age = Date.now() - (state.ratesAt || 0);
  const mins = Math.floor(age / 60000);
  const timeStr = mins < 1 ? 'только что' : mins < 60 ? `${mins} мин назад` : `${Math.floor(mins / 60)} ч назад`;
  badge.className = 'rates-badge';
  badge.title = `Обновлено: ${timeStr}`;
  badge.textContent = `1 USD = ${USD?.toFixed(4) ?? '???'} · 1 JPY = ${JPY?.toFixed(5) ?? '???'} · 1 UAH = ${UAH?.toFixed(5) ?? '???'} · ${timeStr}`;
}

const LOCAL_BACKUPS_KEY = 'fctV2LocalBackups';
const LOCAL_BACKUPS_LIMIT = 10;

function cloneStateForBackup() {
  return JSON.parse(JSON.stringify(state));
}

export function getLocalBackups() {
  try {
    const backups = JSON.parse(localStorage.getItem(LOCAL_BACKUPS_KEY) || '[]');
    return Array.isArray(backups) ? backups : [];
  } catch {
    return [];
  }
}

export function createLocalBackup(reason = 'manual', silent = false) {
  const backup = {
    id: uuid(),
    createdAt: Date.now(),
    reason,
    state: cloneStateForBackup()
  };
  const backups = [backup, ...getLocalBackups()].slice(0, LOCAL_BACKUPS_LIMIT);
  localStorage.setItem(LOCAL_BACKUPS_KEY, JSON.stringify(backups));
  renderLocalBackups();
  if (!silent) toast(t('toast.localBackupSaved'));
  return backup;
}

export function restoreLocalBackup(id) {
  const backup = getLocalBackups().find(b => b.id === id);
  if (!backup?.state) return toast(t('toast.localBackupMissing'));
  if (!confirm(t('confirm.restoreLocalBackup'))) return;
  Object.keys(state).forEach(key => delete state[key]);
  Object.assign(state, JSON.parse(JSON.stringify(backup.state)));
  appState.selectedOrder = null;
  persist();
  render();
  toast(t('toast.localBackupRestored'));
}

export function deleteLocalBackup(id) {
  const backups = getLocalBackups().filter(b => b.id !== id);
  localStorage.setItem(LOCAL_BACKUPS_KEY, JSON.stringify(backups));
  renderLocalBackups();
  toast(t('toast.localBackupDeleted'));
}


const ITEM_DRAFT_KEY = 'fctV2ItemDraft';
const ITEM_DRAFT_FIELDS = ['fName', 'fOrder', 'fOrderName', 'fStore', 'fShopUrl', 'fPrice', 'fShipping', 'fDeposit', 'fMaker', 'fDateYear', 'fTags', 'fTracking', 'fOrderDate', 'fShipDate', 'fScale', 'fCurrency', 'fRegion', 'fStatus', 'fDateMonth', 'fShipMethod', 'fJan', 'fSku', 'fPreorderStart', 'fPreorderEnd', 'fReleaseStatus', 'fSource', 'fSourceUrl'];
const ITEM_DRAFT_REQUIRED_SIGNAL = ['fName', 'fOrder', 'fOrderName', 'fShopUrl', 'fPrice', 'fShipping', 'fDeposit', 'fMaker', 'fDateYear', 'fTags', 'fTracking', 'fOrderDate', 'fShipDate', 'fScale'];

function readItemDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(ITEM_DRAFT_KEY) || 'null');
    return draft?.values ? draft : null;
  } catch {
    return null;
  }
}

function collectItemDraftValues() {
  return Object.fromEntries(ITEM_DRAFT_FIELDS.map(id => [id, document.getElementById(id)?.value || '']));
}

function hasItemDraftSignal(values, media) {
  return Boolean(media?.length || values?.fImg || ITEM_DRAFT_REQUIRED_SIGNAL.some(id => String(values?.[id] || '').trim()));
}

function applyItemDraft(draft) {
  for (const [id, value] of Object.entries(draft.values || {})) {
    const el = document.getElementById(id);
    if (el) el.value = value;
  }
  const manager = mediaManager('figureMedia');
  if (Array.isArray(draft.media)) manager?.load(draft.media);
  else if (draft.values?.fImg) manager?.addUrls(splitMediaUrls(draft.values.fImg));
  updateEurPreview();
  renderTagSuggestions();
}

export function saveItemDraft() {
  const overlay = document.getElementById('formOverlay');
  if (!isMotionVisible(overlay) || appState.editingId || appState.movingFromWishlistId) return;
  const values = collectItemDraftValues();
  const media = mediaManager('figureMedia')?.draftMedia() || [];
  if (!hasItemDraftSignal(values, media)) {
    clearItemDraft();
    return;
  }
  localStorage.setItem(ITEM_DRAFT_KEY, JSON.stringify({ updatedAt: Date.now(), values, media }));
}

export function clearItemDraft() {
  localStorage.removeItem(ITEM_DRAFT_KEY);
}

export function maybeRestoreItemDraft() {
  if (appState.editingId) return;
  const currentValues = collectItemDraftValues();
  if (hasItemDraftSignal(currentValues)) return;
  const draft = readItemDraft();
  if (!draft || !hasItemDraftSignal(draft.values, draft.media)) return;
  const when = new Date(draft.updatedAt || Date.now()).toLocaleString('ru');
  if (confirm(t('confirm.restoreDraft', { when }))) {
    applyItemDraft(draft);
    toast(t('toast.draftRestored'));
  } else {
    clearItemDraft();
  }
}

export function bindItemDraftAutosave() {
  const form = document.getElementById('formOverlay');
  if (!form || form.dataset.draftAutosaveBound === '1') return;
  form.dataset.draftAutosaveBound = '1';
  form.addEventListener('input', saveItemDraft);
  form.addEventListener('change', saveItemDraft);
  form.addEventListener('mediachange', saveItemDraft);
}
export function renderLocalBackups() {
  const box = document.getElementById('localBackupsList');
  if (!box) return;
  const backups = getLocalBackups();
  if (!backups.length) {
    box.innerHTML = `<div style="font-size:12px;color:var(--muted);padding:8px 0;">${t('localBackup.empty')}</div>`;
    return;
  }
  const labels = { manual: t('localBackup.reason.manual'), 'before-import': t('localBackup.reason.beforeImport'), 'before-clear': t('localBackup.reason.beforeClear'), 'before-delete-item': t('localBackup.reason.beforeDeleteItem'), 'before-delete-wish': t('localBackup.reason.beforeDeleteWish') };
  box.innerHTML = backups.map(b => {
    const date = new Date(b.createdAt).toLocaleString('ru');
    const items = b.state?.items?.length || 0;
    const wishes = b.state?.wishlist?.length || 0;
    const label = labels[b.reason] || b.reason || t('localBackup.fallback');
    return `<div class="local-backup-row"><div><div class="local-backup-title">${H(label)} · ${H(date)}</div><div class="local-backup-meta">${t('localBackup.meta', { items, wishes })}</div></div><div class="local-backup-actions"><button class="btn btn-sm" onclick="restoreLocalBackup('${H(b.id)}')">${t('common.restore')}</button><button class="btn btn-sm btn-danger" onclick="deleteLocalBackup('${H(b.id)}')">${t('common.delete')}</button></div></div>`;
  }).join('');
}

export function updateEurPreview() {
  const amount = parseFloat(document.getElementById('fPrice').value);
  const currency = document.getElementById('fCurrency').value;
  const preview = document.getElementById('eurPreview');
  if (!amount || currency === 'EUR') { preview.textContent = ''; return; }
  const e = toEur(amount, currency);
  const rate = state.rates[currency];
  preview.textContent = `${amount} ${currency} × ${rate?.toFixed(currency === 'JPY' ? 5 : 4)} = ${eur(e)}`;
}

export function estimateShipping() {
  const scale = document.getElementById('fScale').value;
  if (!scale) { toast(t('toast.selectFigureType')); return; }

  const orderNumber = document.getElementById('fOrder').value.trim();
  const store = document.getElementById('fStore').value.trim().toLowerCase();
  const isOrzGK = store.includes('orzgk') || store.includes('orz');
  const region = document.getElementById('fRegion').value;
  const isEU = region === 'ЕС' || region === 'EU' || region === 'ЄС';
  const method = document.getElementById('fShipMethod').value;
  const countryProfile = getCountryProfileId();
  const orderItems = state.items.filter(i => i.orderNumber === orderNumber && i.id !== (appState.editingId || ''));
  const totalKg = orderItems.reduce((sum, i) => sum + (SCALE_WEIGHTS[i.scale || 'small']?.kg || 0.8), 0) + (SCALE_WEIGHTS[scale]?.kg || 0.8);
  const note = orderItems.length >= 1 ? ` · сборная ${orderItems.length + 1} шт, ~${totalKg.toFixed(1)}кг` : ` · ~${totalKg.toFixed(1)}кг`;

  let usedMethod = method;
  if (method === 'small_packet' && totalKg > 2.0) { usedMethod = 'ems'; toast('⚠️ Small Packet недоступен свыше 2кг — переключено на EMS'); }
  if (method === 'sal' && totalKg > 2.0) { usedMethod = 'ems'; toast('⚠️ SAL недоступен свыше 2кг — переключено на EMS'); }

  let resultEur;
  const ukrainianMethods = ['nova_poshta', 'ukrposhta', 'meest', 'proxy'];
  if (countryProfile === 'ua' && ukrainianMethods.includes(usedMethod)) {
    const profile = getCountryProfile('ua');
    const estimateUah = Math.max(0, Number(profile.defaultShippingAmount) || 150);
    resultEur = toBaseEur(estimateUah, 'UAH');
    toast(`📦 ${methodNameOf(usedMethod)}: ~${estimateUah.toFixed(0)} грн${note}`);
  } else if (isEU) {
    resultEur = Math.max(8, Math.round(totalKg * 3));
    toast(`📦 ЕС доставка: ~${eur(resultEur)}${note}`);
  } else if (isOrzGK) {
    resultEur = Math.max(15, Math.round(totalKg * 5.5 * 1.2));
    toast(`📦 OrzGK Special Line: ~${eur(resultEur)}${note}`);
  } else {
    const jpy = calcAmiAmiShipping(totalKg, usedMethod);
    resultEur = Math.round(jpy * (state.rates['JPY'] || 0.006));
    toast(`📦 ${methodNameOf(usedMethod)}: ~${jpy.toLocaleString()} JPY ≈ ${eur(resultEur)}${note}`);
  }
  setFormBaseEurValue('fShipping', resultEur);
}

function methodNameOf(method) {
  return { small_packet: 'Small Packet', sal: 'SAL', ems: 'EMS', surface: 'Surface', dhl: 'DHL', fedex: 'FedEx', nova_poshta: 'Новая Почта', ukrposhta: 'Укрпошта', meest: 'Meest', proxy: 'Посредник', other: 'Другое' }[method] || method;
}

export function parseItemReleaseDate(item) {
  if (!item) return null;
  if (item.releaseDate instanceof Date) return item.releaseDate.getTime();
  if (typeof item.releaseDate === 'number' && item.releaseDate > 31536000000) return item.releaseDate;

  const explicitYear = item.releaseYear ?? item.year;
  const explicitMonth = item.releaseMonth ?? item.month;
  let raw = '';
  if (item.releaseDate && typeof item.releaseDate === 'string') {
    raw = item.releaseDate.trim();
  } else if (explicitYear || explicitMonth) {
    raw = `${explicitMonth || ''} ${explicitYear || ''}`.trim();
  }
  if (!raw) return null;

  // Match ISO YYYY-MM-DD, YYYY-MM, YYYY/MM/DD, YYYY/MM, YYYY.MM.DD, YYYY.MM, YYYY年MM月
  const isoMatch = raw.match(/^(\d{4})[-\/.年](\d{1,2})(?:[-\/.月](\d{1,2}))?/);
  if (isoMatch) {
    const y = parseInt(isoMatch[1], 10);
    const m = parseInt(isoMatch[2], 10);
    const d = isoMatch[3] ? parseInt(isoMatch[3], 10) : 1;
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
      return Date.UTC(y, m - 1, Math.min(Math.max(d, 1), 31));
    }
  }

  // Match DD.MM.YYYY
  const dmyMatch = raw.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);
  if (dmyMatch) {
    const d = parseInt(dmyMatch[1], 10);
    const m = parseInt(dmyMatch[2], 10);
    const y = parseInt(dmyMatch[3], 10);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
      return Date.UTC(y, m - 1, Math.min(Math.max(d, 1), 31));
    }
  }

  // Match MM.YYYY
  const myMatch = raw.match(/^(\d{1,2})[-\/.](\d{4})$/);
  if (myMatch) {
    const m = parseInt(myMatch[1], 10);
    const y = parseInt(myMatch[2], 10);
    if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12) {
      return Date.UTC(y, m - 1, 1);
    }
  }

  const lower = raw.toLowerCase().replace(/\b(early|mid|late|end of|around|release|released|q[1-4])\b/gi, ' ');
  const yearMatch = lower.match(/(?:19|20)\d{2}/);
  if (!yearMatch) return null;
  const year = parseInt(yearMatch[0], 10);

  const MONTH_VARIANTS = [
    ['jan', 'янв'], ['feb', 'фев'], ['mar', 'мар'], ['apr', 'апр'],
    ['may', 'май', 'мая'], ['jun', 'июн'], ['jul', 'июл'], ['aug', 'авг'],
    ['sep', 'сен'], ['oct', 'окт'], ['nov', 'ноя'], ['dec', 'дек']
  ];
  let monthIndex = MONTH_VARIANTS.findIndex(variants => variants.some(v => lower.includes(v)));

  const textWithoutYear = lower.replace(yearMatch[0], ' ');
  if (monthIndex < 0) {
    const numMatch = textWithoutYear.match(/\b(\d{1,2})\b/);
    if (numMatch) {
      const val = parseInt(numMatch[1], 10);
      if (val >= 1 && val <= 12) monthIndex = val - 1;
    }
  }

  let day = 1;
  if (monthIndex >= 0) {
    const remainingDigits = [...textWithoutYear.matchAll(/\b(\d{1,2})\b/g)]
      .map(match => parseInt(match[1], 10))
      .filter(num => num >= 1 && num <= 31);
    if (remainingDigits.length > 0) {
      const candidateDay = remainingDigits.find(num => num !== (monthIndex + 1));
      if (candidateDay) day = candidateDay;
    }
  }

  const m = monthIndex >= 0 ? monthIndex : 0;
  return Date.UTC(year, m, day);
}

export function parseItemOrderDate(item) {
  if (!item) return null;
  if (item.orderDate) {
    if (typeof item.orderDate === 'number' && item.orderDate > 0) return item.orderDate;
    if (item.orderDate instanceof Date) return item.orderDate.getTime();
    if (typeof item.orderDate === 'string' && item.orderDate.trim()) {
      const parsed = Date.parse(item.orderDate.trim());
      if (!isNaN(parsed)) return parsed;
      const dmy = item.orderDate.trim().match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/);
      if (dmy) {
        return Date.UTC(parseInt(dmy[3], 10), parseInt(dmy[2], 10) - 1, parseInt(dmy[1], 10));
      }
    }
  }
  if (item.createdAt) {
    if (typeof item.createdAt === 'number' && item.createdAt > 0) return item.createdAt;
    if (item.createdAt instanceof Date) return item.createdAt.getTime();
    if (typeof item.createdAt === 'string' && item.createdAt.trim()) {
      const parsed = Date.parse(item.createdAt.trim());
      if (!isNaN(parsed)) return parsed;
    }
  }
  return null;
}

export function getOrders({ cancelled = false } = {}) {
  const orders = cancelled ? groupOrders(state.items).filter(order => orderLifecycle(order.items) === 'cancelled')
    : groupOrders(getActiveCollectionItems(state.items));

  const sort = state.sort || document.getElementById('sortSelect')?.value || 'release-desc';
  return orders.sort((a, b) => {
    // 1. Release date sorting
    if (sort === 'release-desc' || sort === 'release-asc') {
      const datesA = a.items.map(parseItemReleaseDate).filter(d => d != null);
      const datesB = b.items.map(parseItemReleaseDate).filter(d => d != null);
      const hasA = datesA.length > 0;
      const hasB = datesB.length > 0;

      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;

      const valA = sort === 'release-asc' ? Math.min(...datesA) : Math.max(...datesA);
      const valB = sort === 'release-asc' ? Math.min(...datesB) : Math.max(...datesB);
      return sort === 'release-asc' ? valA - valB : valB - valA;
    }

    // 2. Order placement date sorting (date-desc / newest, date-asc / oldest)
    if (sort === 'date-desc' || sort === 'newest' || sort === 'date-asc' || sort === 'oldest') {
      const isDesc = sort === 'date-desc' || sort === 'newest';
      const datesA = a.items.map(parseItemOrderDate).concat(parseItemOrderDate(a)).filter(d => d != null);
      const datesB = b.items.map(parseItemOrderDate).concat(parseItemOrderDate(b)).filter(d => d != null);
      const hasA = datesA.length > 0;
      const hasB = datesB.length > 0;

      if (!hasA && !hasB) return 0;
      if (!hasA) return 1;
      if (!hasB) return -1;

      const valA = isDesc ? Math.max(...datesA) : Math.min(...datesA);
      const valB = isDesc ? Math.max(...datesB) : Math.min(...datesB);
      return isDesc ? valB - valA : valA - valB;
    }

    // 3. Price sorting
    if (sort === 'price-desc') return (calcOrder(b).total || 0) - (calcOrder(a).total || 0);
    if (sort === 'price-asc') return (calcOrder(a).total || 0) - (calcOrder(b).total || 0);

    // 4. Name sorting
    if (sort === 'name') {
      return String(a.orderName || '').localeCompare(String(b.orderName || ''), undefined, { sensitivity: 'base', numeric: true });
    }

    return 0;
  });
}

export function orderStatus(order) {
  const s = order.items.filter(i => !isCancelledStatus(i.status)).map(i => i.status);
  if (!s.length && order.items.length) return 'Отменено';
  if (s.every(isReceived)) return 'Получено';
  if (s.some(x => x === 'В пути')) return 'В пути';
  if (s.every(x => x === 'Полностью оплачено' || x === 'Получено' || x === 'В пути')) return 'Полностью оплачено';
  if (s.some(x => x === 'Депозит оплачен' || x === 'Полностью оплачено')) return 'Депозит оплачен';
  return 'Не оплачено';
}

export function orderStatusKey(order) {
  return normalizeStatus(orderStatus(order));
}

function getActiveOrders() {
  return getOrders().filter(order => orderLifecycle(order.items) === 'active');
}

export function cancelOrder(orderNumber) {
  const items = state.items.filter(item => orderNumberOf(item) === String(orderNumber));
  const count = items.filter(canCancelOrderItem).length;
  if (!count || !confirm(t('orders.confirmCancel', { number: orderNumber, count }))) return;
  const hasReceipts = items.some(item => isReceived(item.status));
  if (!cancelOrderItems(items, orderNumber, t(hasReceipts ? 'archive.pendingCancelled' : 'orders.historyCancelled'))) return;
  if (appState.entityDetail) closeModal();
  if (appState.selectedOrder) discardOrderScreen();
  archiveKind = orderLifecycle(items);
  persist();
  checkReleaseReminders();
  renderAll();
  switchTab('cancelled');
  toast(t(archiveKind === 'received' ? 'archive.pendingCancelled' : 'orders.cancelledToast'));
}

export function restoreCancelledOrder(orderNumber) {
  if (!restoreOrderItems(state.items, String(orderNumber), t('orders.historyRestored'))) return;
  if (appState.entityDetail) closeModal();
  if (appState.currentTab === 'cancelled' && appState.selectedOrder === orderNumber) discardOrderScreen();
  persist();
  checkReleaseReminders();
  renderAll();
  toast(t('orders.restoredToast'));
}

function archivedOrders() {
  return groupOrders(state.items).flatMap(order => {
    const kind = orderLifecycle(order.items);
    if (kind === 'active') return [];
    const date = completionDate(order.items, kind);
    const cancelled = order.items.filter(item => isCancelledStatus(item.status));
    const cancelledDate = completionDate(cancelled, 'cancelled');
    const completedAt = kind === 'received' && cancelled.length ? (date && cancelledDate && Math.max(date, cancelledDate)) : date;
    return [{ ...order, kind, date, completedAt }];
  });
}

export function selectArchiveKind(kind) {
  if (!['received', 'cancelled'].includes(kind) || kind === archiveKind) return;
  archiveKind = kind;
  renderCancelledOrders();
  document.getElementById('cancelledPane')?.scrollTo({ top: 0, behavior: 'instant' });
}

export function renderCancelledOrders() {
  const grid = document.getElementById('cancelledOrdersGrid');
  if (!grid) return;
  const orders = archivedOrders();
  const current = orders.filter(order => order.kind === archiveKind);
  const badge = document.getElementById('cancelledCount');
  if (badge) {
    badge.hidden = !orders.length;
    if (badge.textContent !== String(orders.length)) badge.textContent = String(orders.length);
  }
  document.querySelectorAll('#archiveSegments [data-archive-kind]').forEach(button => {
    const active = button.dataset.archiveKind === archiveKind;
    button.setAttribute('aria-pressed', String(active));
    const count = button.querySelector('[data-archive-count]');
    const number = orders.filter(order => order.kind === button.dataset.archiveKind).length;
    if (count.textContent !== String(number)) count.textContent = String(number);
  });
  syncArchiveIndicator();
  const summary = document.getElementById('cancelledSummary');
  if (summary) summary.textContent = t('cancelled.summary', { orders: current.length, items: current.reduce((sum, order) => sum + order.items.length, 0) });
  const query = String(document.getElementById('cancelledSearch')?.value || '').trim();
  const store = document.getElementById('archiveStore');
  if (store) {
    const names = [...new Set(current.map(order => order.store).filter(Boolean))].sort();
    const key = JSON.stringify([getLang(), names]);
    if (store.optionsKey !== key) {
      const value = store.value;
      setSelectOptions(store, [{ value: '', label: t('common.allStores') }, ...names.map(name => ({ value: name, label: name }))],
        names.includes(value) ? value : '');
      store.optionsKey = key;
    }
  }
  const oldest = document.getElementById('archiveSort')?.value === 'oldest';
  const visible = current.filter(order => (!store?.value || order.store === store.value) &&
    (matchesGlobalSearch(order, query) || order.items.some(item => matchesGlobalSearch(item, query))))
    .sort((a, b) => Number(!a.completedAt) - Number(!b.completedAt) ||
      (oldest ? a.completedAt - b.completedAt : b.completedAt - a.completedAt));
  const markup = visible.length ? visible.map(order => `<article class="archive-order">
    ${renderOrderGridCards([order], { archived: true })}
    ${order.kind === 'cancelled' ? `<button class="btn btn-sm" type="button" data-restore-order="${H(order.orderNumber)}">${t('orders.restore')}</button>` : ''}
    </article>`).join('') : `<div class="cancelled-empty">${t(query || store?.value ? 'cancelled.noResults' : archiveKind === 'received' ? 'archive.receivedEmpty' : 'cancelled.empty')}</div>`;
  if (grid.archiveMarkup !== markup) {
    grid.innerHTML = markup;
    grid.archiveMarkup = markup;
    hydrateTelegramMedia(grid);
  }
}

function archiveActions(order) {
  const legacy = order.items.some(item => isReceived(item.status) &&
    (!item.statusBeforeReceipt || !RECEIPT_CORRECTIONS.some(value => normalizeStatus(value) === normalizeStatus(item.statusBeforeReceipt))));
  return `<div class="detail-actions archive-actions" data-material="liquid">
    ${order.kind === 'cancelled' ? `<button type="button" class="btn" data-restore-order="${H(order.orderNumber)}">${t('orders.restore')}</button>` : `
      ${legacy ? `<label>${t('archive.previousStatus')} <select id="receiptCorrectionStatus">${RECEIPT_CORRECTIONS.map(value =>
        `<option value="${H(value)}">${H(value)}</option>`).join('')}</select></label>` : ''}
      <button type="button" class="btn" data-correct-receipt="${H(order.orderNumber)}">${t('archive.correctReceipt')}</button>`}
    <button type="button" class="btn btn-danger" data-delete-archived-order="${H(order.orderNumber)}">${t('archive.deleteOrder')}</button>
  </div>`;
}

export function correctOrderReceipt(orderNumber, fallback) {
  const order = archivedOrders().find(entry => entry.orderNumber === orderNumber && entry.kind === 'received');
  if (!order || !RECEIPT_CORRECTIONS.includes(fallback) ||
      !confirm(t('archive.confirmReceipt', { number: orderNumber, status: fallback }))) return;
  if (!undoReceipt(order.items, fallback, t('archive.receiptCorrected'))) return;
  if (appState.entityDetail) closeModal();
  if (appState.selectedOrder === orderNumber) discardOrderScreen();
  persist();
  checkReleaseReminders();
  renderAll();
}

export function deleteArchivedOrder(orderNumber) {
  if (!archivedOrders().some(order => order.orderNumber === orderNumber) ||
      !confirm(t('archive.confirmDelete', { number: orderNumber }))) return;
  createLocalBackup('before-delete-item', true);
  state.items = state.items.filter(item => orderNumberOf(item) !== orderNumber);
  if (appState.selectedOrder === orderNumber) discardOrderScreen();
  persist();
  checkReleaseReminders();
  renderAll();
}

export function badgeClass(status) {
  return getBadgeClass(status);
}

function getSidebarSearchWords() {
  return String(document.getElementById('searchInput')?.value || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
}

export function getFiltered() {
  const words = [...getGlobalSearchWords(), ...getSidebarSearchWords()];
  const storeF = document.getElementById('filterStore')?.value || '';
  const regionF = document.getElementById('filterRegion')?.value || '';
  const showHidden = document.getElementById('showHiddenToggle')?.checked || false;

  return getActiveOrders().filter(order => {
    const isHidden = order.items.every(i => i.hidden);
    if (isHidden && !showHidden) return false;
    if (appState.filterStatus && orderStatus(order) !== appState.filterStatus) return false;
    if (storeF && (order.store || '') !== storeF) return false;
    if (regionF && !order.items.some(item => item.region === regionF)) return false;
    if (appState.activeTag) {
      const matchTag = appState.activeTag.toLowerCase();
      const hasTag = order.items.some(item => {
        const itemTags = (Array.isArray(item.tags) ? item.tags : String(item.tags || '').split(',')).map(t => String(t).trim().toLowerCase());
        const maker = String(item.manufacturer || item.maker || '').trim().toLowerCase();
        const scale = String(item.scale || '').trim().toLowerCase();
        return itemTags.includes(matchTag) || maker === matchTag || scale === matchTag || searchTextOf(item).toLowerCase().includes(matchTag);
      });
      if (!hasTag) return false;
    }
    if (!words.length) return true;
    const orderText = [order.orderName, order.orderNumber, order.store].join(' ').toLowerCase();
    return words.every(word => orderText.includes(word) || order.items.some(item => searchTextOf(item).includes(word)));
  });
}

export function renderSidebarTags() {
  const cloudEl = document.getElementById('sidebarTagCloud');
  if (!cloudEl) return;
  const clearBtn = document.getElementById('clearTagsBtn');
  if (clearBtn) clearBtn.classList.toggle('hidden', !appState.activeTag);

  const ignored = new Set(['', '—', '–', '-', 'n/a', 'na', 'unknown', 'none']);
  const tagCounts = new Map();

  const allItems = [...(state.items || []), ...(state.wishlist || [])];
  for (const item of allItems) {
    if (!item) continue;
    const rawList = [];
    if (Array.isArray(item.tags)) {
      rawList.push(...item.tags);
    } else if (typeof item.tags === 'string' && item.tags.trim()) {
      rawList.push(...item.tags.split(','));
    }
    const maker = item.manufacturer || item.maker;
    if (maker) rawList.push(maker);
    if (item.scale) rawList.push(item.scale);

    const itemTags = new Map();
    for (const raw of rawList) {
      const clean = String(raw || '').trim();
      const lower = clean.toLowerCase();
      if (!clean || ignored.has(lower)) continue;
      if (!itemTags.has(lower)) {
        itemTags.set(lower, clean);
      }
    }

    for (const [lower, displayTag] of itemTags) {
      const existing = tagCounts.get(lower);
      if (existing) {
        existing.count += 1;
      } else {
        tagCounts.set(lower, { tag: displayTag, count: 1 });
      }
    }
  }

  const topTags = Array.from(tagCounts.values())
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 30)
    .map(entry => [entry.tag, entry.count]);

  cloudEl.innerHTML = topTags.map(([tag, count]) => {
    const isActive = Boolean(appState.activeTag && appState.activeTag.toLowerCase() === tag.toLowerCase());
    return `<button type="button" class="chip tag-chip text-[11px] px-2 py-0.5 rounded-lg cursor-pointer transition select-none ${isActive ? 'active' : ''}" data-tag="${H(tag)}" title="${count} позиций">${H(tag)} <small class="opacity-70 text-[9px]">(${count})</small></button>`;
  }).join('');
}

export function renderSidebar() {
  renderSidebarTags();
  const orders = getFiltered();
  const list = document.getElementById('orderList');
  if (!list) return;
  if (!orders.length) { list.innerHTML = '<div style="padding:20px;text-align:center;color:#64748b;font-size:13px;">Посылок нет.</div>'; return; }
  list.innerHTML = orders.map(order => {
    const isHidden = order.items.every(i => i.hidden);
    const c = calcOrder(order); const status = orderStatus(order);
    const thumbs = order.items.slice(0, 4).map(i => i.imageUrl ? `<img class="order-thumb w-9 h-9 object-cover rounded-xl border border-white/80 shadow-2xs" src="${H(i.imageUrl)}" alt="" loading="lazy" onerror="this.style.opacity='.1'">` : `<div class="order-thumb w-9 h-9 flex items-center justify-center bg-white/50 border border-white/80 rounded-xl text-sm">📦</div>`).join('');
    const extra = order.items.length > 4 ? `<div class="order-thumb-more w-9 h-9 flex items-center justify-center bg-white/70 border border-white/80 rounded-xl text-xs font-semibold text-slate-600">+${order.items.length - 4}</div>` : '';
    const isSelected = order.orderNumber === appState.selectedOrder;
    return `<div class="order-item liquid-glass-row rounded-xl p-3 mb-2.5 transition shadow-2xs cursor-pointer ${isHidden ? 'hidden-order opacity-50' : ''} ${isSelected ? 'active ring-2 ring-emerald-500/40 border-emerald-400/80' : ''}" data-order="${H(order.orderNumber)}">
      <div class="order-item-top flex justify-between items-start gap-2 mb-2"><div><div class="order-name text-slate-900 font-semibold text-sm leading-snug truncate">${H(order.orderName)}</div><div class="order-meta text-slate-600 text-xs mt-0.5 truncate">#${H(order.orderNumber)} · ${H(order.store || '—')} · ${order.items.length} фиг.</div></div><span class="badge ${badgeClass(status)} flex-shrink-0 text-xs">${H(status)}</span></div>
      <div class="order-thumbs flex gap-1.5 mb-2 overflow-hidden">${thumbs}${extra}</div>
      <div class="order-footer flex justify-between items-center text-xs pt-1.5 border-t border-white/20"><span class="order-total font-extrabold text-slate-900">${eur(c.total)}</span>${c.remaining > 0 ? `<span class="order-remain text-amber-950 font-bold">Остаток: ${eur(c.remaining)}</span>` : '<span class="text-emerald-950 font-bold">✓ Оплачено</span>'}</div>
    </div>`;
  }).join('');
  if (list.dataset.bound !== '1') {
    list.dataset.bound = '1';
    list.addEventListener('click', event => {
      const item = event.target.closest('.order-item');
      if (!item) return;
      openOrder(item.dataset.order);
    });
  }
}

export function syncMobileCollectionView() {
  syncWorkspaceNavigation(appState.currentTab, appState.selectedOrder);
}

function ensureOrderHistory() {
  if (!appState.selectedOrder || appState.mobileDetailHistory || !['collection', 'cancelled'].includes(appState.currentTab)) return;
  pushUiHistory('detail');
  appState.mobileDetailHistory = true;
}

function orderView() {
  const panel = document.getElementById('orderDetailPane');
  const workspace = panel?.parentElement;
  const archived = workspace?.id === 'view-cancelled';
  const home = document.getElementById(archived ? 'cancelledPane' : 'detailPane');
  return workspace && home?.parentElement === workspace ? { workspace, home, panel, archived } : null;
}

function showOrderScreen({ home, panel, archived }, open) {
  home.toggleAttribute('data-order-inactive', open);
  home.inert = open;
  panel.hidden = !open;
  panel.inert = !open;
  if (!open && !appState.selectedOrder) {
    if (archived && archiveOrderScroll != null) home.scrollTo({ top: archiveOrderScroll, behavior: 'instant' });
    archiveOrderScroll = null;
    appState.mobileDetailHistory = false;
    if (appState.historyLayer === 'detail') appState.historyLayer = null;
    panel.replaceChildren();
    delete panel.dataset.orderNumber;
    orderSharedOrigin = null;
    const collection = document.getElementById('view-collection');
    if (collection && panel.parentElement !== collection) collection.appendChild(panel);
  }
}

function discardOrderScreen() {
  const view = orderView();
  if (view) {
    interruptSharedTransition(view.workspace);
    stopMedia(view.panel, { resetSrc: true });
  }
  appState.selectedOrder = null;
  if (view) showOrderScreen(view, false);
  syncMobileCollectionView();
}

function syncOrderSelection() {
  document.querySelectorAll('#orderList [data-order]').forEach(row => {
    const selected = row.dataset.order === appState.selectedOrder;
    for (const className of ['active', 'ring-2', 'ring-emerald-500/40', 'border-emerald-400/80']) {
      row.classList.toggle(className, selected);
    }
  });
}

function runOrderTransition(view, source, card, pose, closing) {
  const { home, panel } = view;
  const finish = () => showOrderScreen(view, !closing);
  cancelMotion(home);
  cancelMotion(panel);
  home.removeAttribute('data-order-inactive');
  // Both endpoints must be measurable before disabling input on the departing pane.
  home.inert = panel.inert = false;
  if (card && playOrderTransition({ ...view, source, card, pose, closing, onFinish: finish })) {
    home.inert = !closing;
    panel.inert = closing;
    return;
  }
  finish();
  animateMotion(closing ? home : panel, { opacity: 1 }, { from: { opacity: 0 }, speed: 'fast' });
}

export function openOrder(number, trigger) {
  const archived = appState.currentTab === 'cancelled';
  const orders = archived ? archivedOrders() : getActiveOrders();
  if (number === appState.selectedOrder || !orders.some(order => order.orderNumber === number)) return;
  const target = document.getElementById(archived ? 'view-cancelled' : 'view-collection');
  const panel = document.getElementById('orderDetailPane');
  if (target && panel && panel.parentElement !== target) target.appendChild(panel);
  const view = orderView();
  const previousOrigin = orderSharedOrigin;
  const reversing = view?.workspace.dataset.orderFlight === 'closing' && view.panel.dataset.orderNumber === number;
  if (view?.archived && !reversing) archiveOrderScroll = view.home.scrollTop;
  appState.selectedOrder = number;
  const pose = view && interruptSharedTransition(view.workspace);
  orderSharedOrigin = rememberSharedSource(trigger) || (reversing ? previousOrigin : null);
  const source = resolveSharedSource(orderSharedOrigin);
  const card = getMotionQuality() === 'full' && captureSharedActor(source, null, { clipped: true });
  renderDetail({ opening: Boolean(view) });
  closeFilters();
  syncOrderSelection();
  if (view) runOrderTransition(view, source, card, reversing ? pose : null, false);
  hydrateTelegramMedia(view?.panel || document);
}

export function backToOrders() {
  const view = orderView();
  const hadOrder = appState.selectedOrder && view && !view.panel.hidden;
  const pose = view && interruptSharedTransition(view.workspace);
  appState.selectedOrder = null;
  appState.mobileDetailHistory = false;
  syncMobileCollectionView();
  if (appState.historyLayer === 'detail') appState.historyLayer = null;
  closeFilters();
  if (!hadOrder) {
    renderDetail();
    return;
  }

  const { home, panel } = view;
  home.removeAttribute('data-order-inactive');
  home.inert = false;
  if (view.archived) {
    if (archiveOrderScroll != null) home.scrollTo({ top: archiveOrderScroll, behavior: 'instant' });
  } else renderCollectionList(home);
  const source = resolveSharedSource(orderSharedOrigin);
  const card = getMotionQuality() === 'full' && captureSharedActor(source, null, { clipped: true });
  stopMedia(panel, { resetSrc: false });
  syncOrderSelection();
  runOrderTransition(view, source, card, pose, true);
}

export function updateWishlistBadge() {
  return WishlistView.updateWishlistBadge();
}

function renderCollectionList(pane) {
  const orders = getFiltered();
  const allOrders = getActiveOrders();
  const totals = getCollectionTotals(getOrders());
  const statusCounts = getStatusCounts(allOrders);
  const statusBar = renderCollectionStatusBar(statusCounts, allOrders.length, appState.filterStatus);
  const markup = renderCollectionHome({ orders, allOrders, totals, statusCounts, statusBar,
    itemCount: getActiveCollectionItems(state.items).length });
  // The user can toggle the dashboard independently of the order data.
  const comparable = markup.replace(/(class="dashboard-collapsible[^"]*") open>/, '$1>');
  if (collectionMarkup !== comparable || !pane.querySelector?.('.collection-dashboard')) {
    collectionMarkup = comparable;
    const scroll = pane.scrollTop;
    pane.innerHTML = markup;
    if (scroll) pane.scrollTo({ top: scroll, behavior: 'instant' });
    if (pane.querySelectorAll) applyI18n(pane);
  }
  renderShelfChart();
}

export function renderDetail({ opening = false } = {}) {
  const home = document.getElementById('detailPane');
  if (!home) return;
  const view = orderView();
  if (view && !opening) interruptSharedTransition(view.workspace);
  syncMobileCollectionView();
  const order = appState.selectedOrder && (view?.archived ? archivedOrders() : getActiveOrders()).find(o => o.orderNumber === appState.selectedOrder);
  if (!order) {
    appState.selectedOrder = null;
    syncMobileCollectionView();
    if (view) showOrderScreen(view, false);
    renderCollectionList(home);
    return;
  }
  ensureOrderHistory();
  const pane = view?.panel || home;
  if (view) {
    pane.hidden = false;
    if (!opening) showOrderScreen(view, true);
    if (opening && pane.dataset.orderNumber === order.orderNumber) return;
  }
  const financialOrder = order.kind === 'received' ? { ...order, items: getActiveCollectionItems(order.items) } : order;
  const c = calcOrder(financialOrder); const status = orderStatus(order);
  const receipt = receiptProgress(order.items);
  const remainingGoods = order.kind ? 0 : getCollectionTotals([financialOrder]).remainingGoods;
  const figures = order.items.map(rawItem => {
    const item = normalizeProductMeta(rawItem);
    const priceEur = toEur(item.priceOriginal || 0, item.currency || 'EUR');
    const firstMedia = mediaEntriesOf(item)[0]?.media;
    const cover = renderMediaTag(firstMedia, 'figure-img rounded-xl object-cover w-full aspect-square border border-white/70', item.name);
    return `<div class="figure-card order-figure-card animate-in liquid-glass-card rounded-2xl p-3.5 transition shadow-sm cursor-pointer" data-motion-card="${H(item.id)}" data-shared-type="collection" data-shared-id="${H(item.id)}" data-shared-source="figure" onclick="if(isCardOpenBlocked(event))return;openEntityDetail('collection','${H(item.id)}',this)">
  <div class="order-figure-media" data-card-media${cover ? '' : ' data-missing-cover aria-hidden="true"'}>${cover}</div>
  <div class="figure-body mt-2.5">
    <div class="figure-name text-slate-900 font-bold text-sm leading-snug">${H(item.name)}</div>
    ${item.store ? `<div class="figure-meta text-slate-500 text-xs mt-1">Магазин: ${H(item.store)}</div>` : ''}
    ${item.manufacturer ? `<div class="figure-meta text-slate-500 text-xs">Производитель: ${H(item.manufacturer)}</div>` : ''}
    ${item.releaseDate ? `<div class="figure-meta text-slate-500 text-xs">Выход: ${H(item.releaseDate)}</div>` : ''}
    ${order.kind ? `<div class="figure-meta archive-item-status">${H(item.status)}
      ${isCancelledStatus(item.status) ? [item.cancelledAt && new Date(item.cancelledAt).toLocaleDateString(), item.cancellationReason].filter(Boolean).map(H).join(' · ') : ''}
    </div>` : ''}
    <div class="figure-price">${H(String(item.priceOriginal ?? '—'))} ${H(item.currency || '')}${item.currency && item.currency !== 'EUR' ? ` → ${eur(priceEur)}` : ''}</div>
    <div class="product-badges mt-1.5">${renderProductMetaBadges(item)}</div>
    ${item.shopUrl ? `<a href="${H(item.shopUrl)}" target="_blank" rel="noopener noreferrer" onclick="event.stopPropagation()" style="display:inline-flex;align-items:center;gap:4px;font-size:11px;color:#059669;text-decoration:none;margin-top:6px;margin-bottom:2px;">🔗 Открыть в магазине</a>` : ''}
    ${item.tags?.length ? (function() {
      const maxTags = 4;
      const visible = item.tags.slice(0, maxTags);
      const hidden = item.tags.length - maxTags;
      let html = `<div class="tags mt-2 flex flex-wrap gap-1">` + visible.map(t => `<span class="tag bg-white/70 text-slate-600 border border-white/80 rounded-md px-1.5 py-0.5 text-2xs">${H(t)}</span>`).join('');
      if (hidden > 0) html += `<span class="tag bg-white/50 text-slate-400 border border-white/60 rounded-md px-1.5 py-0.5 text-2xs">+${hidden}</span>`;
      html += `</div>`;
      return html;
    })() : ''}
  </div>
</div>`;
  }).join('');
  const allReceived = receipt.received === receipt.total;
  const isHidden = order.items.every(i => i.hidden);
  const trackingCode = order.items.find(i => i.tracking)?.tracking;
  const _trackingService = state.settings?.trackingService || 'auto';
  const trackUrl = trackingCode
    ? _trackingService === 'parcelsapp'
      ? `https://parcelsapp.com/tracking/${trackingCode}`
      : _trackingService === 'postalninja'
        ? `https://postal.ninja/en/track/${trackingCode}`
        : _trackingService === '17track'
          ? `https://t.17track.net/en#nums=${trackingCode}`
          : (trackingCode.startsWith('JJ') || trackingCode.startsWith('LX') || trackingCode.startsWith('RR'))
            ? `https://parcelsapp.com/tracking/${trackingCode}`
            : `https://t.17track.net/en#nums=${trackingCode}`
    : null;
  pane.innerHTML = `
<header class="detail-header order-heading">
  <button type="button" class="spatial-icon mobile-back" data-material="liquid" aria-label="${H(t('spatial.backToOrders'))}" title="${H(t('spatial.backToOrders'))}" onclick="backToOrders()"><span aria-hidden="true">←</span></button>
  <div class="order-heading-copy">
    <h1 class="detail-title">${H(order.orderName)}</h1>
    <p class="detail-sub">Заказ #${H(order.orderNumber)} · ${H(order.store || '—')}</p>
    ${order.kind ? `<p class="detail-sub">${t(order.kind === 'received' ? 'archive.receivedOn' : 'cancelled.date')} ·
      ${H(order.date ? new Date(order.date).toLocaleDateString() : t('archive.unknownDate'))}</p>`
      : receipt.received ? `<p class="detail-sub order-receipt-progress">${t('archive.progress', receipt)}</p>` : ''}
  </div>
</header>
  ${order.kind ? archiveActions(order) : `<div class="detail-actions order-action-bar" data-material="liquid" role="group" aria-label="${H(t('spatial.orderActions'))}">
    <div class="order-secondary-actions">
    ${status !== 'Полностью оплачено' && status !== 'В пути' && status !== 'Получено' ? `<button class="btn btn-sm" style="border-color:var(--green); color:var(--green);" onclick="payWholeOrder('${H(order.orderNumber)}')">💰 Оплатить всё</button>` : ''}
    ${!allReceived
      ? `<button class="btn btn-sm" style="border-color:var(--accent);color:var(--accent);"
           onclick="receiveWholeOrder('${H(order.orderNumber)}')">✅ Всё получено</button>`
      : `<span class="badge" style="background-color:var(--panel-3);color:var(--light);font-size:12px;">✅ На полке</span>`}
    ${trackUrl ? `<a href="${H(trackUrl)}" class="btn btn-sm" style="border-color:var(--green);color:var(--green);text-decoration:none;" target="_blank">🚚 Отследить</a>` : ''}
      <button class="btn btn-sm" 
  style="border-color:var(--muted);color:var(--muted);"
  onclick="toggleOrderHidden('${H(order.orderNumber)}')">
  ${isHidden ? '👁️ Показать' : '🙈 Скрыть'}
</button>
    <button class="btn btn-sm" type="button" data-cancel-order="${H(order.orderNumber)}">${t('orders.cancel')}</button>
    </div>
    <button type="button" class="spatial-add order-primary-add" onclick="addToOrder('${H(order.orderNumber)}')">
      <span aria-hidden="true">+</span> ${t('spatial.addFigure')}
    </button>
  </div>`}

<div class="detail-layout">
  <div class="items-column">
    <h2 class="section-title order-figures-title">${t('spatial.orderFigures', { items: order.items.length })}</h2>
    <div class="figure-cards">
      ${figures || '<div style="color:var(--muted);padding:20px 0;">Пусто</div>'}
    </div>
  </div>

  <div class="breakdown order-breakdown liquid-glass-card rounded-2xl p-4">
    <div class="order-cost">
      <div><div class="order-cost-label">${t('spatial.orderCost')}</div><strong>${wrappedEur(c.goodsEur)}</strong></div>
      <span class="badge ${badgeClass(status)}">${H(status)}</span>
    </div>
    ${c.deposit > 0 ? `<div class="summary-row"><span>💳 Предоплата</span><span>-${eur(c.deposit)}</span></div>` : ''}
    <div class="summary-row" style="font-weight:800; font-size: 16px; margin-top:10px; padding-top:8px; border-top: 1px solid var(--line);"><span>💰 Остаток за товары</span><span>${wrappedEur(remainingGoods)}</span></div>
    ${(c.shippingEur > 0 || c.alv > 0 || c.customs > 0) ? `
    <details class="breakdown-extras" style="margin-top:12px;">
      <summary style="cursor:pointer;font-size:12px;color:var(--muted);padding:6px 0;list-style:none;display:flex;align-items:center;gap:6px;">
        <span style="font-size:10px;">&#9660;</span> Доставка и сборы
      </summary>
      <div style="margin-top:6px;">
        ${c.shippingEur > 0 ? `<div class="summary-row" style="font-size:13px;"><span>🚚 Доставка</span><span>${eur(c.shippingEur)}</span></div>` : ''}
        ${c.shippingEur > 0 ? `<div class="summary-row" style="font-size:13px;"><span>📊 База для налога</span><span>${eur(c.taxBase)}</span></div>` : ''}
        <div class="summary-row" style="font-size:13px;"><span>НДС</span><span>${c.isDomestic ? '<span style="color:var(--green)">0 — внутри страны</span>' : eur(c.alv)}</span></div>
        <div class="summary-row" style="font-size:13px;"><span>Таможня</span><span>${c.isDomestic ? '<span style="color:var(--green)">0 — внутри страны</span>' : c.overLimitAmount <= 0 ? '<span style="color:var(--green)">0 — в пределах лимита</span>' : eur(c.customs)}</span></div>
        <div class="summary-row" style="font-size:13px;margin-top:6px;color:var(--muted);"><span>Полный итог (ориентировочно)</span><span>${eur(c.total)}</span></div>
      </div>
    </details>` : ''}
  </div>
</div>
`;
  if (view && pane.dataset.orderNumber !== order.orderNumber) {
    pane.dataset.orderNumber = order.orderNumber;
    pane.scrollTo({ top: 0, behavior: 'instant' });
  }
  if (!opening) revealCards(pane);
  if (pane.querySelectorAll) applyI18n(pane);
  ensurePreviewVideoControls(pane);
}

export function openForm(options = {}) {
  const orders = getOrders();
  const dl = document.getElementById('orderSuggestions');
  if (dl) dl.innerHTML = orders.map(o => `<option value="${H(o.orderNumber)}">${H(o.orderName)}</option>`).join('');
  setMotionVisible(document.getElementById('formOverlay'), true, formMotion);
  pushUiHistory('form');
  renderTagSuggestions();
  if (!options.skipDraft) maybeRestoreItemDraft();
}

export function closeForm() {
  const overlay = document.getElementById('formOverlay');
  mediaManager('figureMedia')?.clear();
  stopMedia(overlay, { resetSrc: false });
  appState.editingId = null;
  appState.movingFromWishlistId = null;
  if (appState.historyLayer === 'form') appState.historyLayer = null;
  setMotionVisible(overlay, false, { ...formMotion, onHidden: clearForm });
}

export function clearForm() {
  mediaManager('figureMedia')?.clear();
  refreshRegionalSelects();
  syncFormMoneyCurrency();
  ['fName', 'fOrder', 'fOrderName', 'fStore', 'fShopUrl', 'fPrice', 'fShipping', 'fDeposit', 'fMaker', 'fDateYear', 'fTags', 'fTracking', 'fOrderDate', 'fShipDate', 'fScale', 'fJan', 'fSku', 'fPreorderStart', 'fPreorderEnd', 'fSource', 'fSourceUrl'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const defaults = getActiveProfileDefaults();
  document.getElementById('fCurrency').value = defaults.currency;
  document.getElementById('fRegion').value = defaults.region;
  document.getElementById('fStatus').value = 'Не оплачено';
  if (document.getElementById('fReleaseStatus')) document.getElementById('fReleaseStatus').value = 'unknown';
  document.getElementById('eurPreview').textContent = '';
  document.getElementById('formTitle').dataset.i18n = 'form.addFigure';
  document.getElementById('formTitle').textContent = t('form.addFigure');
  document.getElementById('fTracking').value = '';
  document.getElementById('fDateMonth').value = '';
  document.getElementById('fShipMethod').value = defaults.shipMethod;
  const s = state.settings || {};
  if (s.store) document.getElementById('fStore').value = s.store;
  renderTagSuggestions();
}

export function addToOrder(orderNum, orderName, store, region) {
  clearForm();
  document.getElementById('fOrder').value = orderNum;
  document.getElementById('fOrderName').value = orderName;
  document.getElementById('fStore').value = store;
  if (region) document.getElementById('fRegion').value = region;
  openForm({ skipDraft: true });
}

export function editItem(id) {
  const rawItem = state.items.find(i => i.id === id);
  if (!rawItem) return;
  refreshRegionalSelects({
    region: rawItem.region || undefined,
    currency: rawItem.currency || undefined,
    shipMethod: rawItem.shipMethod || undefined
  });
  const item = normalizeProductMeta(rawItem);
  appState.editingId = id;
  document.getElementById('fName').value = item.name || '';
  document.getElementById('fOrder').value = item.orderNumber || '';
  document.getElementById('fOrderName').value = item.orderName || '';
  document.getElementById('fStore').value = item.store || '';
  document.getElementById('fRegion').value = item.region || getDefaultRegion();
  document.getElementById('fMaker').value = item.manufacturer || '';
  const _formattedRelease = formatReleaseDate(item.releaseDate || '');
  const _dp = _formattedRelease.split(' ');
  document.getElementById('fDateMonth').value = _dp[0] || '';
  document.getElementById('fDateYear').value = _dp[1] || '';
  document.getElementById('fTracking').value = item.tracking || '';
  document.getElementById('fScale').value = item.scale || '';
  document.getElementById('fShipMethod').value = item.shipMethod || getDefaultShipMethod();
  document.getElementById('fOrderDate').value = item.orderDate || '';
  document.getElementById('fShipDate').value = item.shipDate || '';
  mediaManager('figureMedia')?.load(mediaEntriesOf(rawItem).map(entry => entry.media));
  document.getElementById('fShopUrl').value = item.shopUrl || '';
  document.getElementById('fPrice').value = item.priceOriginal || '';
  document.getElementById('fCurrency').value = item.currency || getDefaultCurrency();
  syncFormMoneyCurrency();
  setFormBaseEurValue('fShipping', item.shippingEur);
  setFormBaseEurValue('fDeposit', item.deposit);
  const statusSelect = document.getElementById('fStatus');
  const statusValue = item.status || 'Не оплачено';
  if (statusSelect.options && !Array.from(statusSelect.options).some(option => option.value === statusValue)) {
    statusSelect.insertAdjacentHTML('beforeend', `<option value="${H(statusValue)}">${H(statusValue)}</option>`);
  }
  statusSelect.value = statusValue;
  document.getElementById('fTags').value = (item.tags || []).join(', ');
  document.getElementById('fJan').value = item.jan || '';
  document.getElementById('fSku').value = item.sku || item.code || '';
  document.getElementById('fPreorderStart').value = item.preorderStart || '';
  document.getElementById('fPreorderEnd').value = item.preorderEnd || '';
  document.getElementById('fReleaseStatus').value = item.releaseStatus || 'unknown';
  document.getElementById('fSource').value = item.source || '';
  document.getElementById('fSourceUrl').value = item.sourceUrl || '';
  document.getElementById('formTitle').dataset.i18n = 'form.editFigure';
  document.getElementById('formTitle').textContent = t('form.editFigure');
  updateEurPreview(); openForm();
}

export function deleteItem(id) {
  if (!confirm(t('confirm.deleteItem'))) return;
  createLocalBackup('before-delete-item', true);
  state.items = state.items.filter(i => i.id !== id);
  syncGlobalTags();
  if (!getOrders().find(o => o.orderNumber === appState.selectedOrder)) appState.selectedOrder = null;
  persist();
  render();
  renderCurrentEntitySection();
  refreshVisibleEntitySearch();
  toast(t('toast.deleted'));
}

export function saveItem() {
  const name = document.getElementById('fName').value.trim();
  const orderNumber = document.getElementById('fOrder').value.trim();
  if (!name) { alert(t('alert.itemNameRequired')); return; }
  if (!orderNumber) { alert(t('alert.orderNumberRequired')); return; }
  const existingItem = appState.editingId ? state.items.find(i => i.id === appState.editingId) : null;
  const manager = mediaManager('figureMedia');
  const mediaFields = manager ? manager.fields() : itemMediaFields(mediaEntriesOf(existingItem).map(entry => entry.media));
  if (!mediaFields) return;
  const item = normalizeProductMeta({
    id: appState.editingId || uuid(),
    name, orderNumber,
    orderName: document.getElementById('fOrderName').value.trim() || orderNumber,
    store: document.getElementById('fStore').value.trim(),
    region: document.getElementById('fRegion').value,
    manufacturer: document.getElementById('fMaker').value.trim(),
    releaseDate: [document.getElementById('fDateMonth').value, document.getElementById('fDateYear').value].filter(Boolean).join(' '),
    tracking: document.getElementById('fTracking').value.trim(),
    scale: document.getElementById('fScale').value,
    shipMethod: document.getElementById('fShipMethod').value,
    orderDate: document.getElementById('fOrderDate').value,
    shipDate: document.getElementById('fShipDate').value,
    ...mediaFields,
    shopUrl: document.getElementById('fShopUrl').value.trim(),
    jan: document.getElementById('fJan')?.value.trim() || '',
    sku: document.getElementById('fSku')?.value.trim() || '',
    code: document.getElementById('fSku')?.value.trim() || '',
    preorderStart: document.getElementById('fPreorderStart')?.value.trim() || '',
    preorderEnd: document.getElementById('fPreorderEnd')?.value.trim() || '',
    releaseStatus: document.getElementById('fReleaseStatus')?.value || 'unknown',
    source: document.getElementById('fSource')?.value.trim() || '',
    sourceUrl: document.getElementById('fSourceUrl')?.value.trim() || '',
    priceOriginal: parseFloat(document.getElementById('fPrice').value) || 0,
    currency: document.getElementById('fCurrency').value,
    shippingEur: getFormBaseEurValue('fShipping'),
    deposit: getFormBaseEurValue('fDeposit'),
    status: document.getElementById('fStatus').value,
    tags: document.getElementById('fTags').value.split(',').map(t => t.trim()).filter(Boolean),
    rateAtSave: state.rates[document.getElementById('fCurrency').value] ?? 1,
    rateAtSaveDate: appState.editingId ? (existingItem?.rateAtSaveDate || new Date().toLocaleDateString('ru')) : new Date().toLocaleDateString('ru'),
    createdAt: appState.editingId ? (existingItem?.createdAt || Date.now()) : Date.now(),
    hidden: appState.editingId ? (existingItem?.hidden || false) : false
  });
  const hadTracking = Boolean(String(existingItem?.tracking || '').trim());
  const hasTracking = Boolean(String(item.tracking || '').trim());
  const trackingAdded = !hadTracking && hasTracking;
  if (trackingAdded && !isCancelledStatus(item.status) && item.status !== 'Получено' && item.status !== 'В пути') { item.status = 'В пути'; }
  if (isCancelledStatus(item.status)) {
    item.statusBeforeCancellation = existingItem?.statusBeforeCancellation || (isCancelledStatus(existingItem?.status) ? 'Не оплачено' : existingItem?.status) || 'Не оплачено';
    if (existingItem?.cancelledAt || !isCancelledStatus(existingItem?.status)) item.cancelledAt = existingItem?.cancelledAt || Date.now();
  }
  setReceiptMetadata(item, existingItem);
  if (isCancelledStatus(item.status) && existingItem?.cancellationReason) item.cancellationReason = existingItem.cancellationReason;
  const historyComments = buildChangeHistoryComments(existingItem, item);
  item.comments = appState.editingId ? appendSystemHistoryComments([...(existingItem?.comments || [])], historyComments) : (appState.pendingEntityNotes?.comments || []);
  item.tasks = appState.editingId ? (existingItem?.tasks || []) : (appState.pendingEntityNotes?.tasks || []);
  const wasEditing = Boolean(appState.editingId);
  if (appState.editingId) { const idx = state.items.findIndex(i => i.id === appState.editingId); if (idx >= 0) state.items[idx] = item; else state.items.push(item); }
  else state.items.push(item);
  syncGlobalTags();
  if (appState.currentTab === 'collection') appState.selectedOrder = orderNumber;
  appState.pendingEntityNotes = null;
  manager?.cacheCommittedMedia();
  if (!wasEditing) clearItemDraft();
  if (appState.movingFromWishlistId) { state.wishlist = (state.wishlist || []).filter(x => x.id !== appState.movingFromWishlistId); appState.movingFromWishlistId = null; }
  closeForm();
  persist();
  checkReleaseReminders();
  render();
  renderCurrentEntitySection();
  refreshVisibleEntitySearch();
  toast(wasEditing ? t('toast.saved') : t('toast.itemAdded'));
}

export function saveForm(...args) {
  return saveItem(...args);
}

export function loadSettings() {
  const s = state.settings || {};
  syncFormMoneyCurrency();
  refreshRegionalSelects({
    countryProfile: getCountryProfileId(s),
    region: getDefaultRegion(s),
    currency: getDefaultCurrency(s),
    displayCurrency: getDisplayCurrency(s),
    shipMethod: getDefaultShipMethod(s)
  });
  refreshRegionalRuleFields(getRegionalRules(s));
  const storeEl = document.getElementById('sStore');
  if (storeEl) storeEl.value = s.store || '';
  if (document.getElementById('sDensity')) document.getElementById('sDensity').value = s.density || 'compact';
  if (document.getElementById('sTheme')) document.getElementById('sTheme').value = s.theme || 'dark';
  if (document.getElementById('sGlassStyle')) {
    document.getElementById('sGlassStyle').value = state.settings?.glassStyle || localStorage.getItem('glass_style') || 'frosted';
  }
  const currentDensity = s.density || 'compact';
  const currentTheme = s.theme || 'dark';
  if (typeof document !== 'undefined' && document.body && typeof document.body.setAttribute === 'function') {
    document.body.setAttribute('data-density', currentDensity);
  }
  applyUiDensity(currentDensity);
  applyUiTheme(currentTheme);
  const scriptEl = document.getElementById('sScriptUrl');
  if (scriptEl) scriptEl.value = s.scriptUrl || '';
  if (document.getElementById('sUploadProvider')) {
    document.getElementById('sUploadProvider').value = s.uploadProvider || 'telegram';
  }
  const tgTokenEl = document.getElementById('sTgBotToken');
  if (tgTokenEl) tgTokenEl.value = s.tgBotToken || '';
  const tgChatEl = document.getElementById('sTgChatId');
  if (tgChatEl) tgChatEl.value = s.tgChatId || '';

  renderSettingsStats();
  renderLocalBackups();
}

export function renderSettingsStats() {
  const el = document.getElementById('settingsStats');
  if (!el) return;
  const orders = getOrders();
  const received = (state.items || []).filter(i => i.status === 'Получено').length;
  el.innerHTML = t('settings.statsLine', {
    items: (state.items || []).length,
    orders: orders.length,
    received,
    wishlist: (state.wishlist || []).length
  });
}

export function renderSettings() {
  loadSettings();
}

export function renderAll() {
  if (typeof render === 'function') render();
  if (typeof renderWishlist === 'function') renderWishlist();
  if (typeof renderGallery === 'function') renderGallery();
  if (typeof renderCalendar === 'function') renderCalendar();
  if (typeof renderAnalytics === 'function') renderAnalytics();
  if (typeof renderShelf === 'function') renderShelf();
  renderCancelledOrders();
  renderSettingsStats();
  hydrateTelegramMedia(document);
}

export function saveSettings(options = {}) {
  const existingTags = getAllTags();
  const previousSettings = state.settings || {};
  const countryProfile = document.getElementById('sCountryProfile')?.value || getCountryProfileId(previousSettings);
  const profileChanged = countryProfile !== getCountryProfileId(previousSettings);
  const profile = getCountryProfile(countryProfile);
  const applyProfileDefaults = countryProfile !== 'custom' && (profileChanged || options.applyProfileDefaults);
  const profileDefaults = applyProfileDefaults
    ? {
      region: profile.defaultRegion,
      currency: profile.defaultCurrency,
      displayCurrency: profile.displayCurrency,
      shipMethod: profile.shippingMethods[0]?.value || 'small_packet'
    }
    : null;
  const displayCurrency = profileDefaults?.displayCurrency || document.getElementById('sDisplayCurrency')?.value || getDisplayCurrency(previousSettings);
  const regionalRuleDefaults = applyProfileDefaults ? getRegionalRuleProfile(countryProfile) : null;
  const regionalRules = collectRegionalRules(regionalRuleDefaults);
  regionalRules.countryProfile = countryProfile;
  regionalRules.displayCurrency = displayCurrency;
  const density = document.getElementById('sDensity')?.value || state.settings?.density || 'compact';
  const theme = document.getElementById('sTheme')?.value || state.settings?.theme || 'dark';
  const glassStyle = document.getElementById('sGlassStyle')?.value || state.settings?.glassStyle || 'frosted';
  const region = profileDefaults?.region || document.getElementById('sRegion')?.value || previousSettings.region || previousSettings.defaultRegion || 'Japan';
  const currency = profileDefaults?.currency || document.getElementById('sCurrency')?.value || previousSettings.currency || previousSettings.defaultCurrency || 'JPY';
  const store = document.getElementById('sStore')?.value ?? (previousSettings.store || '');
  const shipMethod = profileDefaults?.shipMethod || document.getElementById('sShipMethod')?.value || previousSettings.shipMethod || 'small_packet';
  const trackingService = document.getElementById('sTrackingService')?.value || previousSettings.trackingService || 'auto';
  const scriptUrl = (document.getElementById('sScriptUrl')?.value ?? (previousSettings.scriptUrl || '')).trim();
  const uploadProvider = document.getElementById('sUploadProvider')?.value || previousSettings.uploadProvider || 'telegram';
  const tgBotToken = (document.getElementById('sTgBotToken')?.value ?? (previousSettings.tgBotToken || '')).trim();
  const tgChatId = (document.getElementById('sTgChatId')?.value ?? (previousSettings.tgChatId || '')).trim();
  state.settings = {
    ...previousSettings,
    countryProfile,
    region,
    currency,
    defaultCurrency: currency,
    defaultRegion: region,
    displayCurrency,
    regionalRules,
    store,
    shipMethod,
    density,
    theme,
    glassStyle,
    trackingService,
    tags: existingTags,
    gallery: state.settings?.gallery || {},
    scriptUrl,
    uploadProvider,
    tgBotToken,
    tgChatId
  };
  if (typeof document !== 'undefined' && document.body && typeof document.body.setAttribute === 'function') {
    document.body.setAttribute('data-density', density);
  }
  applyUiDensity(density);
  applyUiTheme(theme);
  applyGlassStyle(glassStyle);
  persist();
  refreshRegionalSelects({
    countryProfile: state.settings.countryProfile,
    region: state.settings.region,
    currency: state.settings.currency,
    displayCurrency: state.settings.displayCurrency,
    shipMethod: state.settings.shipMethod
  });
  refreshRegionalRuleFields(state.settings.regionalRules);
  syncFormMoneyCurrency();
  renderAll();
  if (!options.silent) {
    toast(t('toast.saved') || 'Настройки сохранены', { duration: 1800 });
  }
}

if (typeof window !== 'undefined') {
  window.saveSettings = saveSettings;
  window.renderAll = renderAll;
  window.renderSettingsStats = renderSettingsStats;
}

export function clearAllData() {
  if (!confirm(t('confirm.clearAll'))) return;
  if (!confirm(t('confirm.clearAllAgain'))) return;
  createLocalBackup('before-clear', true);
  state.items = []; state.wishlist = [];
  syncGlobalTags();
  appState.selectedOrder = null;
  persist(); render(); toast(t('toast.allDataDeleted'));
}

export function exportData() {
  downloadJsonBackup(state);
  toast(t('toast.backupSaved'));
}

export function toggleOrderHidden(orderNumber) {
  state.items.forEach(i => { if (i.orderNumber === orderNumber) i.hidden = !i.hidden; });
  persist(); render();
  toast(state.items.find(i => i.orderNumber === orderNumber)?.hidden ? t('toast.orderHidden') : t('toast.orderShown'));
}

export function updateSuggestions() {
  const q = document.getElementById('searchInput').value.trim().toLowerCase();
  const box = document.getElementById('searchSuggestions');
  if (!q) { hideSidebarSuggestions(); return; }
  const hits = [];
  for (const item of state.items) {
    const fields = [item.name, item.manufacturer, item.store, item.orderName, ...(item.tags || [])];
    for (const f of fields) {
      if (f && f.toLowerCase().includes(q) && !hits.includes(f)) {
        hits.push(f);
        if (hits.length >= 6) break;
      }
    }
    if (hits.length >= 6) break;
  }
  if (!hits.length) { hideSidebarSuggestions(); return; }
  box.innerHTML = hits.map(h => {
    const idx = h.toLowerCase().indexOf(q);
    const highlighted = H(h.slice(0, idx)) + '<mark>' + H(h.slice(idx, idx + q.length)) + '</mark>' + H(h.slice(idx + q.length));
    return `<div class="search-suggestion" onmousedown="applySuggestion('${H(h)}')">${highlighted}</div>`;
  }).join('');
  setMotionVisible(box, true, searchMotion);
}

export function hideSidebarSuggestions() {
  setMotionVisible(document.getElementById('searchSuggestions'), false, searchMotion);
}

export function applySuggestion(val) {
  document.getElementById('searchInput').value = val;
  hideSidebarSuggestions();
  appState.selectedOrder = null; render();
}

export function renderShelfChart() {
  const el = document.getElementById('shelfChart');
  if (!el) return;
  let shelfValue = 0, inTransitValue = 0, prepaidValue = 0, depositValue = 0, unpaidValue = 0;
  state.items.forEach(i => {
    if (isCancelledStatus(i.status)) return;
    // Только цена товара — доставка отображается отдельно
    const itemEur = toEur(i.priceOriginal || 0, i.currency || 'EUR');
    const deposit = Number(i.deposit) || 0;
    if (i.status === 'Получено') shelfValue += itemEur;
    else if (i.status === 'В пути') inTransitValue += itemEur;
    else if (i.status === 'Полностью оплачено') prepaidValue += itemEur;
    else if (i.status === 'Депозит оплачен') { prepaidValue += deposit; depositValue += itemEur - deposit; }
    else unpaidValue += itemEur;
  });
  const total = shelfValue + inTransitValue + prepaidValue + depositValue + unpaidValue || 1;
  const pct = v => (v / total * 100).toFixed(1);

  const markup = `
    <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:16px;">
      ${[['📦 Получено', shelfValue, '#a78bfa'], ['🚚 В пути', inTransitValue, '#4ade80'], ['✅ Оплачено', prepaidValue, '#67e8f9'], ['💳 Депозит', depositValue, '#fbbf24'], ['⏳ Не оплачено', unpaidValue, '#f87171']].map(([label, val, color]) => `
        <div style="display:flex;justify-content:space-between;">
          <span style="color:${color}">${label}</span>
          <span style="color:${color}">${eur(val)} · ${pct(val)}%</span>
        </div>`).join('')}
    </div>
    <div style="height:28px;border-radius:14px;overflow:hidden;display:flex;gap:2px;">
      ${shelfValue ? `<div style="width:${pct(shelfValue)}%;background:#a78bfa;border-radius:14px 0 0 14px;"></div>` : ''}
      ${inTransitValue ? `<div style="width:${pct(inTransitValue)}%;background:#4ade80;"></div>` : ''}
      ${prepaidValue ? `<div style="width:${pct(prepaidValue)}%;background:#67e8f9;"></div>` : ''}
      ${depositValue ? `<div style="width:${pct(depositValue)}%;background:#fbbf24;"></div>` : ''}
      ${unpaidValue ? `<div style="width:${pct(unpaidValue)}%;background:#f87171;border-radius:0 14px 14px 0;"></div>` : ''}
    </div>
    <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:13px;color:var(--muted);">
      <span>Коллекция дома: <strong style="color:#a78bfa;">${eur(shelfValue)}</strong></span>
      <span>Ещё потратить: <strong style="color:#f87171;">${eur(depositValue + unpaidValue)}</strong></span>
    </div>`;
  if (shelfChartMarkup.get(el) !== markup) {
    shelfChartMarkup.set(el, markup);
    el.innerHTML = markup;
  }
}

function chartMotionOptions() {
  if (getMotionQuality() === 'off') return { animation: false };
  if (getMotionQuality() === 'simple') {
    return { animation: { duration: 140 }, transitions: { active: { animation: { duration: 0 } } } };
  }
  return {};
}

function analyticsChartColors() {
  const style = getComputedStyle(document.body);
  const color = token => style.getPropertyValue(token).trim();
  return {
    label: color('--dock-ink'),
    grid: color('--line'),
    paid: color('--green'),
    unpaid: color('--metric-due'),
    tooltip: { backgroundColor: color('--ambient-base'), titleColor: color('--text'), bodyColor: color('--text') }
  };
}

function refreshAnalyticsChartColors() {
  if (appState.currentTab !== 'analytics' || !appState.monthChartInstance || typeof getComputedStyle !== 'function') return;
  const colors = analyticsChartColors();
  for (const chart of [appState.storeChartInstance, appState.makerChartInstance]) {
    if (!chart) continue;
    chart.options.plugins.legend.labels.color = colors.label;
    Object.assign(chart.options.plugins.tooltip, colors.tooltip);
    chart.update('none');
  }
  const monthly = appState.monthChartInstance;
  for (const scale of [monthly.options.scales.x, monthly.options.scales.y]) {
    scale.ticks.color = colors.label;
    scale.grid.color = colors.grid;
  }
  monthly.data.datasets.forEach((dataset, index) => {
    dataset.backgroundColor = index ? colors.unpaid : colors.paid;
  });
  Object.assign(monthly.options.plugins.tooltip, colors.tooltip);
  monthly.update('none');
}

export function renderAnalytics() {
  const orders = getOrders();
  const activeItems = getActiveCollectionItems(state.items);
  const totals = getCollectionTotals(orders);
  const received = activeItems.filter(i => isReceived(i.status));
  const inTransit = activeItems.filter(i => i.status === 'В пути');
  const unpaid = activeItems.filter(i => i.status === 'Не оплачено' || i.status === 'Депозит оплачен');
  const displayCurrency = getDisplayCurrency();
  const importEstimates = activeItems.map(item => calculateImportEstimate(item, { ...(state.settings || {}), regionalRules: getRegionalRules() }, state.rates));
  const importExtraTotal = importEstimates.reduce((sum, estimate) => sum + (estimate.enabled ? estimate.estimatedTotalExtra : 0), 0);
  const importGrandTotal = totals.total + importExtraTotal;
  const topStore = Object.entries(activeItems.reduce((acc, i) => {
    const key = i.store || '—';
    acc[key] = (acc[key] || 0) + getItemTotalEur(i);
    return acc;
  }, {})).sort((a, b) => b[1] - a[1])[0];

  const summaryEl = document.getElementById('analyticsSummary');
  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="analytics-kpi"><span>Всего</span><strong>${wrappedEur(totals.total)}</strong><small>${orders.length} заказов · ${activeItems.length} фигурок</small></div>
      <div class="analytics-kpi"><span>На полке</span><strong>${received.length}</strong><small>${wrappedEur(received.reduce((s, i) => s + getItemTotalEur(i), 0))}</small></div>
      <div class="analytics-kpi"><span>В пути</span><strong>${inTransit.length}</strong><small>${inTransit.length ? 'ждёт получения' : 'ничего не едет'}</small></div>
      <div class="analytics-kpi"><span>Осталось</span><strong>${wrappedEur(totals.remaining)}</strong><small>${unpaid.length} позиций требуют денег</small></div>
      <div class="analytics-kpi"><span>Топ магазин</span><strong>${H(topStore?.[0] || '—')}</strong><small>${topStore ? wrappedEur(topStore[1]) : 'нет данных'}</small></div>
      ${importExtraTotal ? `<div class="analytics-kpi"><span>${t('analytics.importExtras')}</span><strong>${wrappedEur(importExtraTotal)}</strong><small>${t('analytics.importGrandTotal')}: ${wrappedEur(importGrandTotal)}</small></div>` : ''}
      <div class="analytics-kpi"><span>${t('analytics.baseCurrency', { currency: 'EUR' })}</span><strong>${displayCurrency}</strong><small>${t('analytics.displayCurrency', { currency: displayCurrency })}</small></div>`;
  }

  const forecastEl = document.getElementById('analyticsForecast');
  if (forecastEl) {
    const upcoming = activeItems.filter(i => !isReceived(i.status) && i.releaseDate).sort((a, b) => releaseSortValue(a) - releaseSortValue(b)).slice(0, 6);
    forecastEl.innerHTML = `<div class="analytics-forecast-title">Ближайший план</div>${upcoming.length ? upcoming.map(i => `<button type="button" onclick="openEntityDetail('collection','${H(i.id)}')"><span>${H(i.releaseDate || '—')}</span><strong>${H(i.name)}</strong><em>${wrappedEur(getItemTotalEur(i))}</em></button>`).join('') : '<div class="dashboard-empty">Нет будущих релизов</div>'}`;
  }

  if (typeof Chart === 'undefined') return;
  const themeColors = analyticsChartColors();
  const storeData = {}; const makerData = {};
  activeItems.forEach(i => {
    const eur = toEur(i.priceOriginal || 0, i.currency || 'EUR');
    const displayValue = eurToDisplayAmount(eur);
    const store = i.store || 'Неизвестно';
    const maker = i.manufacturer || 'Неизвестно';
    storeData[store] = (storeData[store] || 0) + displayValue;
    makerData[maker] = (makerData[maker] || 0) + displayValue;
  });
  const createChart = (canvasId, instance, dataObj, colorScheme) => {
    if (instance) instance.destroy();
    const ctx = document.getElementById(canvasId).getContext('2d');
    const labels = Object.keys(dataObj);
    const data = Object.values(dataObj).map(v => v.toFixed(2));
    return new Chart(ctx, {
      type: 'doughnut',
      data: { labels, datasets: [{ data, backgroundColor: colorScheme, borderWidth: 0, hoverOffset: 10 }] },
      options: {
        ...chartMotionOptions(), responsive: true, maintainAspectRatio: false,
        onResize(_chart, size) {
          _chart.options.plugins.legend.position = size.width < 345 ? 'bottom' : 'right';
        },
        plugins: {
          legend: { position: 'right', labels: { color: themeColors.label, boxWidth: 10, padding: 10, font: { size: 11 } } },
          tooltip: themeColors.tooltip
        }
      }
    });
  };
  const colors = ['#4ade80', '#67e8f9', '#a78bfa', '#f87171', '#fbbf24', '#818cf8', '#34d399', '#f472b6'];
  appState.storeChartInstance = createChart('storeChart', appState.storeChartInstance, storeData, colors);
  appState.makerChartInstance = createChart('makerChart', appState.makerChartInstance, makerData, [...colors].reverse());

  const MONTH_NAMES = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  const now = new Date(); const monthsPaid = new Array(12).fill(0); const monthsUnpaid = new Array(12).fill(0);
  activeItems.forEach(i => {
    if (!i.releaseDate) return;
    const lower = i.releaseDate.toLowerCase();
    const yearMatch = lower.match(/\d{4}/);
    if (!yearMatch || parseInt(yearMatch[0]) !== now.getFullYear()) return;
    const ymd = i.releaseDate.match(/(\d{4})[\/\-](\d{1,2})/);
    let mIdx = -1;
    if (ymd) { mIdx = parseInt(ymd[2]) - 1; } else {
      const RU_MONTHS = [['янв'], ['фев'], ['мар'], ['апр'], ['май', 'мая'], ['июн'], ['июл'], ['авг'], ['сен'], ['окт'], ['ноя', 'ноябр'], ['дек']];
      mIdx = RU_MONTHS.findIndex(v => v.some(m => lower.includes(m)));
    }
    if (mIdx < 0) return;
    const eurVal = toEur(i.priceOriginal || 0, i.currency || 'EUR');
    const displayValue = eurToDisplayAmount(eurVal);
    if (i.status === 'Полностью оплачено' || isReceived(i.status)) monthsPaid[mIdx] += displayValue; else monthsUnpaid[mIdx] += displayValue;
  });

  if (appState.monthChartInstance) appState.monthChartInstance.destroy();
  const ctxM = document.getElementById('monthChart').getContext('2d');
  const scaleOptions = { stacked: true, grid: { color: themeColors.grid } };
  appState.monthChartInstance = new Chart(ctxM, {
    type: 'bar',
    data: {
      labels: MONTH_NAMES,
      datasets: [
        { label: 'Оплачено', data: monthsPaid.map(v => v.toFixed(2)), backgroundColor: themeColors.paid, borderRadius: 6 },
        { label: 'Не оплачено', data: monthsUnpaid.map(v => v.toFixed(2)), backgroundColor: themeColors.unpaid, borderRadius: 6 }
      ]
    },
    options: {
      ...chartMotionOptions(), responsive: true, maintainAspectRatio: false,
      scales: {
        x: { ...scaleOptions, ticks: { color: themeColors.label } },
        y: { ...scaleOptions, ticks: { color: themeColors.label, callback: v => `${v} ${displayCurrency}` } }
      },
      plugins: {
        legend: { display: false },
        tooltip: { ...themeColors.tooltip, callbacks: { label: ctx => ` ${ctx.dataset.label}: ${ctx.parsed.y} ${displayCurrency}` } }
      }
    }
  });
}

export function payWholeOrder(orderNumber) {
  state.items.forEach(i => {
    if (orderNumberOf(i) === orderNumber && !isCancelledStatus(i.status) && !isReceived(i.status)) i.status = 'Полностью оплачено';
  });
  persist(); render(); toast(t('toast.orderPaid'));
}

export function receiveWholeOrder(orderNumber) {
  if (!receiveItems(state.items.filter(item => orderNumberOf(item) === String(orderNumber)), t('archive.receiptRecorded'))) return;
  persist(); checkReleaseReminders(); renderAll(); toast(t('toast.orderReceived'));
}

export function renderTagSuggestions() {
  renderTagButtons('fTags', 'tagSuggestions');
  renderTagButtons('wTags', 'wishTagSuggestions');
}

function renderTagButtons(inputId, containerId) {
  const allTags = getAllTags();
  const input = document.getElementById(inputId);
  const container = document.getElementById(containerId);
  if (!container || !input) return;
  const current = input.value.split(',').map(t => tagKey(t)).filter(Boolean);
  const suggestions = allTags.filter(t => !current.includes(tagKey(t)));
  if (!suggestions.length) { container.innerHTML = ''; return; }
  container.innerHTML = suggestions.map(tag => `<button type="button" class="tag-suggestion-chip" data-tag="${H(tag)}">+ ${H(tag)}</button>`).join('');
  container.querySelectorAll('[data-tag]').forEach(btn => {
    btn.addEventListener('click', () => addTag(btn.dataset.tag, inputId));
  });
}

export function addTag(tag, inputId = 'fTags') {
  const input = document.getElementById(inputId);
  if (!input) return;
  const current = input.value.split(',').map(t => t.trim()).filter(Boolean);
  if (!current.some(t => tagKey(t) === tagKey(tag))) { current.push(tag); input.value = current.join(', '); }
  renderTagSuggestions();
}

function isGalleryHiddenItem(item = {}) {
  return item.hidden === true || item.isHidden === true || item.galleryHidden === true || item.visibility === 'hidden';
}

export function setGalleryShowHidden(value) {
  state.settings = state.settings || {};
  state.settings.gallery = state.settings.gallery || {};
  state.settings.gallery.showHidden = Boolean(value);
  schedulePersist();
  scheduleRender('gallery', renderGallery);
}

export function cleanupGalleryAutoSlider() {
  if (gallerySliderTimer) {
    clearInterval(gallerySliderTimer);
    gallerySliderTimer = null;
  }
  if (gallerySliderObserver) {
    gallerySliderObserver.disconnect();
    gallerySliderObserver = null;
  }
  visibleGallerySliders.clear();
}

function setGalleryCardSlide(card, next) {
  const slides = [...card.querySelectorAll('.gallery-slide')];
  if (slides.length <= 1) return;
  const index = ((next % slides.length) + slides.length) % slides.length;
  slides.forEach((slide, idx) => {
    const active = idx === index;
    slide.classList.toggle('is-active', active);
    if (!active) slide.querySelectorAll('video').forEach(video => video.pause?.());
  });
  card.dataset.currentIndex = String(index);
  const count = card.querySelector('.gallery-card-count');
  if (count) count.textContent = `${index + 1}/${slides.length}`;
  card.querySelectorAll('.gallery-dot').forEach((dot, idx) => dot.classList.toggle('active', idx === index));
}

function isGallerySlideReady(slide) {
  const media = slide?.querySelector('img, video');
  if (!media) return false;
  if (media instanceof HTMLImageElement) return Boolean(media.complete && media.naturalWidth);
  if (media instanceof HTMLVideoElement) return media.readyState >= 1;
  return true;
}

function advanceGalleryCardSlide(card) {
  if (!card || card.matches(':hover') || card.matches(':focus-within')) return;
  if (card === detailSharedOrigin?.element || lightboxSharedOrigin?.element?.closest('.gallery-card') === card ||
      card.querySelector('[data-shared-hidden]')) return;
  const slides = [...card.querySelectorAll('.gallery-slide')];
  if (slides.length <= 1) return;
  const activeVideo = card.querySelector('.gallery-slide.is-active video');
  if (activeVideo && !activeVideo.paused && !activeVideo.dataset.gifLike) return;
  const current = Math.max(0, Number(card.dataset.currentIndex || 0));
  const next = (current + 1) % slides.length;
  if (!isGallerySlideReady(slides[next])) return;
  setGalleryCardSlide(card, next);
}

function lockGalleryCardMediaRatio(card) {
  if (!card || card.dataset.mediaRatioLocked === 'true') return;
  const mediaBox = card.querySelector('.gallery-card-media-slider, .gallery-card-media, .gallery-video-wrap');
  const firstMedia = mediaBox?.querySelector('img, video');
  if (!mediaBox || !firstMedia) return;
  const apply = () => {
    let width = 4;
    let height = 5;
    if (firstMedia instanceof HTMLImageElement && firstMedia.naturalWidth && firstMedia.naturalHeight) {
      width = firstMedia.naturalWidth;
      height = firstMedia.naturalHeight;
    } else if (firstMedia instanceof HTMLVideoElement && firstMedia.videoWidth && firstMedia.videoHeight) {
      width = firstMedia.videoWidth;
      height = firstMedia.videoHeight;
    }
    const isWide = width > height * 1.25;
    const isSquare = Math.abs(width - height) / Math.max(width, height) < 0.14;
    card.classList.toggle('gallery-card-wide', isWide);
    card.classList.toggle('gallery-card-square', !isWide && isSquare);
    card.classList.toggle('gallery-card-tall', !isWide && !isSquare);
    card.style.setProperty('--gallery-card-ratio', isWide ? '16 / 10' : isSquare ? '1 / 1' : '4 / 5');
    card.dataset.mediaRatioLocked = 'true';
  };
  if ((firstMedia instanceof HTMLImageElement && firstMedia.complete) || firstMedia.readyState >= 1) {
    apply();
  } else {
    firstMedia.addEventListener('load', apply, { once: true });
    firstMedia.addEventListener('loadedmetadata', apply, { once: true });
  }
}

function initGalleryAutoSlider() {
  cleanupGalleryAutoSlider();
  if (appState.currentTab !== 'gallery' || getMotionQuality() !== 'full' ||
      typeof IntersectionObserver !== 'function') return;
  const cards = [...document.querySelectorAll('[data-gallery-slider="true"]')];
  if (!cards.length) return;
  cards.forEach(lockGalleryCardMediaRatio);
  gallerySliderObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (entry.isIntersecting) visibleGallerySliders.add(entry.target);
      else visibleGallerySliders.delete(entry.target);
    });
  }, { threshold: 0.35 });
  cards.forEach(card => gallerySliderObserver.observe(card));
  const delay = isMobileViewport() ? 7000 : 5500;
  gallerySliderTimer = window.setInterval(() => {
    visibleGallerySliders.forEach(card => advanceGalleryCardSlide(card));
  }, delay);
}

onMotionChange(() => {
  initGalleryAutoSlider();
  for (const name of ['monthChartInstance', 'storeChartInstance', 'makerChartInstance']) {
    appState[name]?.stop?.();
  }
  if (appState.currentTab === 'analytics') renderAnalytics();
});

export function openGalleryCardLightbox(button, ownerType, ownerId) {
  const card = button?.closest?.('.gallery-card');
  const index = Math.max(0, Number(card?.dataset.currentIndex || 0));
  const slide = card?.querySelector(`.gallery-slide[data-slide-index="${index}"]`) || card?.querySelector('.gallery-slide.is-active');
  const url = slide?.dataset.mediaUrl || '';
  if (!url) return;
  openItemLightbox(ownerType, ownerId, url, index, slide.querySelector('video'), slide.querySelector('img'));
}

export function updateGalleryColumns() {
  const grid = document.getElementById('galleryGrid');
  const input = document.getElementById('colCount');
  if (!grid?.clientWidth || !input) return;
  const minColumn = matchMedia('(max-width: 640px)').matches ? 128 : 145;
  const available = Math.max(1, Math.floor((grid.clientWidth + 10) / (minColumn + 10)));
  const count = Math.min(Number(input.value) || 4, available);
  grid.style.setProperty('columns', String(count), 'important');
  const label = document.getElementById('colLabel');
  if (label) label.textContent = count;
}

export function renderGallery() {
  cleanupGalleryAutoSlider();
  const sort = document.getElementById('gallerySort')?.value || 'newest';
  const makerF = document.getElementById('galleryMaker')?.value || '';
  const showHiddenEl = document.getElementById('galleryShowHidden');
  if (showHiddenEl && showHiddenEl.dataset.initialized !== '1') {
    showHiddenEl.checked = Boolean(state.settings?.gallery?.showHidden);
    showHiddenEl.dataset.initialized = '1';
  }
  const showHidden = showHiddenEl ? showHiddenEl.checked : Boolean(state.settings?.gallery?.showHidden);
  let items = getActiveCollectionItems(state.items).filter(i => showHidden || !isGalleryHiddenItem(i));

  const makerSource = getActiveCollectionItems(state.items).filter(i => showHidden || !isGalleryHiddenItem(i));
  const makers = [...new Set(makerSource.map(i => i.manufacturer).filter(Boolean))].sort();
  const makerSel = document.getElementById('galleryMaker');
  if (makerSel) {
    const cur = makerSel.value;
    makerSel.innerHTML = `<option value="">${t('gallery.allMakers')}</option>` + makers.map(m => `<option value="${H(m)}" ${m === cur ? 'selected' : ''}>${H(m)}</option>`).join('');
  }

  items = items.filter(i => matchesGlobalSearch(i));
  if (makerF) items = items.filter(i => i.manufacturer === makerF);

  items.sort((a, b) => {
    if (sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0);
    if (sort === 'name') return (a.name || '').localeCompare(b.name || '');
    if (sort === 'price-desc') return toEur(b.priceOriginal || 0, b.currency || 'EUR') - toEur(a.priceOriginal || 0, a.currency || 'EUR');
    if (sort === 'price-asc') return toEur(a.priceOriginal || 0, a.currency || 'EUR') - toEur(b.priceOriginal || 0, b.currency || 'EUR');
    return 0;
  });

 const stats = document.getElementById('galleryStats');
if (stats) {
  stats.innerHTML = `<div style="font-size:13px;color:var(--muted);margin-bottom:14px;">${items.length} фигурок${makerF ? ` · ${H(makerF)}` : ''}</div>`;
}

const grid = document.getElementById('galleryGrid');
if (!grid) return;
updateGalleryColumns();

if (!items.length) {
  grid.innerHTML = `<div style="color:var(--muted);text-align:center;padding:60px 0;">${t('gallery.empty')}</div>`;
  return;
}

const visibleCount = appState.galleryVisibleCount || GALLERY_PAGE_SIZE;
const visibleItems = items.slice(0, visibleCount);

grid.innerHTML = visibleItems.map(item => {
  const priceEur = toEur(item.priceOriginal || 0, item.currency || 'EUR');
  const imgs = mediaEntriesOf(item);
  const slides = imgs.map((entry, mediaIdx) => {
    const mediaTag = renderMediaTag(entry.media, 'gallery-media', item.name)
      .replace(/class="([^"]*gallery-media[^"]*)"/, `class="$1" data-media-url="${H(entry.url)}"`)
      .replace('<video ', entry.kind === 'animation' ? '<video data-gif-like="true" ' : '<video ');
    return `<div class="gallery-slide ${mediaIdx === 0 ? 'is-active' : ''}" data-slide-index="${mediaIdx}" data-media-url="${H(entry.url)}" data-card-media>${mediaTag}</div>`;
  }).join('');
  const mediaHtml = imgs.length
    ? `<div class="gallery-card-media ${imgs.some(entry => entry.kind === 'video' || entry.kind === 'animation') ? 'has-video' : ''}">
        <div class="gallery-card-media-slider">${slides}</div>
        <button class="icon-action-btn media-open-btn" type="button" title="${t('common.open')}" onclick="event.stopPropagation(); openGalleryCardLightbox(this, 'collection', '${H(item.id)}')">⛶</button>
        ${imgs.length > 1 ? `<span class="gallery-card-count">1/${imgs.length}</span>` : ''}
      </div>`
    : `<div class="gallery-card-media gallery-card-placeholder" data-card-media data-missing-cover aria-hidden="true"></div>`;
  const meta = [
    item.store,
    item.status,
    priceEur ? eur(priceEur) : ''
  ].filter(Boolean).map(H).join(' · ');

  return `<div class="gallery-card animate-in liquid-glass-card rounded-2xl overflow-hidden" data-motion-card="${H(item.id)}" ${imgs.length > 1 ? `data-gallery-slider="true" data-item-id="${H(item.id)}" data-current-index="0"` : ''} data-shared-type="collection" data-shared-id="${H(item.id)}" data-shared-source="gallery" onclick="if(isCardOpenBlocked(event))return;openEntityDetail('collection','${H(item.id)}',this)">
      ${mediaHtml}
      <div class="gallery-card-body">
        <div class="gallery-card-title" title="${H(item.name)}">${H(item.name)}</div>
        ${meta ? `<div class="gallery-card-meta">${meta}</div>` : ''}
        ${imgs.length > 1 ? `<div class="gallery-dots">${imgs.map((_, dotIdx) => `<span class="gallery-dot ${dotIdx === 0 ? 'active' : ''}"></span>`).join('')}</div>` : ''}
      </div>
    </div>`;
}).join('');

if (visibleItems.length < items.length) {
  grid.innerHTML += `<div class="gallery-more">
    <button type="button" class="btn btn-primary btn-sm" onclick="showMoreGallery()">${t('gallery.showMore', { count: Math.min(GALLERY_PAGE_SIZE, items.length - visibleItems.length), total: items.length - visibleItems.length })}</button>
  </div>`;
}
revealCards(grid);
ensurePreviewVideoControls(grid);
hydrateTelegramMedia(grid);
requestAnimationFrame(initGalleryAutoSlider);
}

export function showMoreGallery() {
  appState.galleryVisibleCount = (appState.galleryVisibleCount || GALLERY_PAGE_SIZE) + GALLERY_PAGE_SIZE;
  renderGallery();
}

export function resetGalleryPagination() {
  appState.galleryVisibleCount = GALLERY_PAGE_SIZE;
}

export function checkReleaseReminders() {
  const now = new Date(); const cm = now.getMonth(), cy = now.getFullYear();
  const activeItems = getActiveCollectionItems(state.items);
  const allItems = [...activeItems, ...(state.wishlist || [])];
  const months = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
  const upcoming = allItems.filter(item => {
    if (!item.releaseDate) return false;
    const d = item.releaseDate.toLowerCase();
    const mIdx = months.findIndex(m => d.includes(m));
    if (mIdx === -1) return false;
    const yearMatch = d.match(/\d{4}/);
    const year = yearMatch ? parseInt(yearMatch[0]) : cy;
    const diff = (year - cy) * 12 + (mIdx - cm);
    return diff >= 0 && diff <= 1;
  });
  const unpaidItems = activeItems.filter(i => i.status !== 'Получено' && i.status !== 'Полностью оплачено');
  const unpaidTotal = unpaidItems.reduce((sum, i) => sum + toEur(i.priceOriginal || 0, i.currency || 'EUR'), 0);
  const inTransit = state.items.filter(i => i.status === 'В пути');
  const received = state.items.filter(i => i.status === 'Получено');
  const totalSpent = received.reduce((s, i) => s + toEur(i.priceOriginal || 0, i.currency || 'EUR'), 0);
  state.bannerData = { upcoming, unpaidItems, unpaidTotal, inTransit, stats: { totalItems: activeItems.length, received: received.length, wishlist: (state.wishlist || []).length, totalSpent } };
}

export function updateBanner(advance = false) {
  const banner = document.getElementById('releaseBanner');
  if (!banner) return;
  if (typeof appState.currentTab !== 'undefined' && appState.currentTab !== 'collection') { banner.style.display = 'none'; return; }
  const data = state.bannerData || {}; const notices = [];
  if (data.unpaidItems?.length) notices.push({ type: 'unpaid', text: `💰 Не оплачено ${data.unpaidItems.length} шт. на ${eur(data.unpaidTotal)}` });
  if (data.upcoming?.length) notices.push({ type: 'upcoming', text: `🔔 Скоро выходят: ${data.upcoming.slice(0, 3).map(i => `${H(i.name)} (${H(i.releaseDate)})`).join(' • ')}` });
  if (data.inTransit?.length) notices.push({ type: 'transit', text: `🚚 В пути: ${data.inTransit.length} фигурок` });
  if (data.stats) notices.push({ type: 'stats', text: `📦 Коллекция: ${data.stats.totalItems} фигурок · дома ${data.stats.received} · в вишлисте ${data.stats.wishlist}` });
  notices.push({ type: 'fact', text: getFactByTime() });
  const active = notices.filter(n => n && n.text);
  if (!active.length) { banner.style.display = 'none'; return; }
  if (advance) appState.bannerIndex = (appState.bannerIndex + 1) % active.length;
  else if (appState.bannerIndex >= active.length) appState.bannerIndex = 0;

  const currentNotice = active[appState.bannerIndex];
  const BANNER_THEMES = { unpaid: { bg: 'rgba(248,113,113,0.08)', border: 'rgba(248,113,113,0.2)', color: 'var(--red)' }, upcoming: { bg: 'rgba(251,191,36,0.08)', border: 'rgba(251,191,36,0.2)', color: 'var(--yellow)' }, transit: { bg: 'rgba(74,222,128,0.08)', border: 'rgba(74,222,128,0.2)', color: 'var(--green)' }, stats: { bg: 'rgba(103,232,249,0.08)', border: 'rgba(103,232,249,0.2)', color: 'var(--accent)' }, fact: { bg: 'rgba(138,147,168,0.08)', border: 'rgba(138,147,168,0.2)', color: 'var(--muted)' } };
  const theme = BANNER_THEMES[currentNotice.type] || BANNER_THEMES.fact;
  banner.style.background = theme.bg; banner.style.borderBottomColor = theme.border; banner.style.color = theme.color;
  banner.style.display = 'flex';
  banner.innerHTML = '<div class="release-ticker"><div class="release-ticker-track"><span class="release-ticker-text"></span></div></div>';
  banner.querySelector('.release-ticker-text').innerHTML = currentNotice.text;
  requestAnimationFrame(updateReleaseTickerState);
}

export function updateReleaseTickerState() {
  const ticker = document.querySelector('.release-ticker');
  const track = document.querySelector('.release-ticker-track');
  if (!ticker || !track) return;
  const shouldScroll = track.scrollWidth > ticker.clientWidth + 8;
  ticker.classList.toggle('is-marquee', shouldScroll);
  if (shouldScroll) {
    const duration = Math.max(16, Math.min(45, Math.round(track.scrollWidth / 35)));
    ticker.style.setProperty('--release-ticker-duration', `${duration}s`);
    ticker.style.setProperty('--release-ticker-distance', `${ticker.clientWidth - track.scrollWidth}px`);
  }
}

export function getFactByTime() {
  const facts = ['🎯 Подсказка: используй теги, чтобы группировать фигурки по сериям', '💾 Делай бекапы в Google Drive, чтобы не потерять коллекцию', '📅 Можно сортировать заказы по ближайшему релизу', '🗂️ Полка показывает только полученные фигурки', '🏷️ Кликаешь по тегам в форме — они подставляются автоматически', '💡 Совет: используй фильтры, чтобы быстро находить нужные фигурки', '⚙️ Настройки позволяют менять валюту и ссылку на Google Script и телеграм-бота'];
  return facts[Math.floor(Date.now() / 60000) % facts.length];
}

export function openWishForm(...args) {
  const result = WishlistView.openWishForm(...args);
  pushUiHistory('wishForm');
  return result;
}
export function closeWishForm(...args) {
  const result = WishlistView.closeWishForm(...args);
  if (appState.historyLayer === 'wishForm') appState.historyLayer = null;
  return result;
}
export function clearWishForm(...args) { return WishlistView.clearWishForm(...args); }
export function saveWish(...args) {
  const previous = state.wishlist?.find(wish => wish.id === appState.editingWishId);
  const count = state.wishlist?.length;
  const result = WishlistView.saveWish(...args);
  if (state.wishlist?.length !== count || (previous && !state.wishlist.includes(previous))) {
    renderCurrentEntitySection('wishlist');
    refreshVisibleEntitySearch();
  }
  return result;
}
export function deleteWish(id) {
  const count = state.wishlist?.length;
  const result = WishlistView.deleteWish(id);
  if (state.wishlist?.length !== count) {
    renderCurrentEntitySection('wishlist');
    refreshVisibleEntitySearch();
  }
  return result;
}

export function moveWishToCollection(id) {
  const rawWish = (state.wishlist || []).find(x => x.id === id); if (!rawWish) return;
  const w = normalizeProductMeta(rawWish);
  closeModal();
  clearForm();
  mediaManager('figureMedia')?.load(mediaEntriesOf(rawWish).map(entry => entry.media));
  appState.pendingEntityNotes = {
    comments: Array.isArray(rawWish.comments) ? [...rawWish.comments] : [],
    tasks: Array.isArray(rawWish.tasks) ? [...rawWish.tasks] : []
  };
  document.getElementById('fName').value = w.name || ''; document.getElementById('fStore').value = w.store || ''; document.getElementById('fMaker').value = w.manufacturer || '';
  const _dp = (w.releaseDate || '').split(' '); document.getElementById('fDateMonth').value = _dp[0] || ''; document.getElementById('fDateYear').value = _dp[1] || '';
  document.getElementById('fShopUrl').value = w.shopUrl || '';
  document.getElementById('fPrice').value = w.priceOriginal || ''; document.getElementById('fCurrency').value = w.currency || 'JPY'; document.getElementById('fTags').value = (w.tags || []).join(', ');
  document.getElementById('fJan').value = w.jan || '';
  document.getElementById('fSku').value = w.sku || w.code || '';
  document.getElementById('fPreorderStart').value = w.preorderStart || '';
  document.getElementById('fPreorderEnd').value = w.preorderEnd || '';
  document.getElementById('fReleaseStatus').value = w.releaseStatus || 'unknown';
  document.getElementById('fSource').value = w.source || '';
  document.getElementById('fSourceUrl').value = w.sourceUrl || '';
  updateEurPreview();
  switchTab('collection');
  document.getElementById('formTitle').dataset.i18n = 'form.addFigure';
  document.getElementById('formTitle').textContent = t('form.addFigure');
  appState.editingId = null;
  appState.movingFromWishlistId = id;
  setMotionVisible(document.getElementById('formOverlay'), true, formMotion);
  pushUiHistory('form');
  toast(t('toast.moveWishPrompt'));
}

function normalizeLightboxEntry(value) {
  const media = value?.media ?? value;
  const url = String(value?.url || getMediaUrl(media) || '').trim();
  if (!url) return null;
  return { url, media, kind: value?.kind || getMediaKind(media) };
}

function getLightboxOwner(ownerType, ownerId) {
  if (!ownerId) return null;
  if (ownerType === 'wishlist') return (state.wishlist || []).find(item => item.id === ownerId) || null;
  if (ownerType === 'collection') return (state.items || []).find(item => item.id === ownerId) || null;
  return (state.items || []).find(item => item.id === ownerId)
    || (state.wishlist || []).find(item => item.id === ownerId)
    || null;
}

function getLightboxItems(src, context) {
  if (Array.isArray(context)) return context.map(normalizeLightboxEntry).filter(Boolean);

  if (context && typeof context === 'object') {
    const explicitItems = context.items || context.mediaItems || context.media || [];
    if (Array.isArray(explicitItems) && explicitItems.length) {
      return explicitItems.map(normalizeLightboxEntry).filter(Boolean);
    }

    const owner = getLightboxOwner(context.ownerType, context.ownerId);
    if (owner) return mediaEntriesOf(owner);
  }

  if (typeof context === 'string') {
    if (context === 'modal' && Array.isArray(window.currentModalMedia) && window.currentModalMedia.length) {
      return window.currentModalMedia.map(normalizeLightboxEntry).filter(Boolean);
    }

    const owner = getLightboxOwner('', context);
    if (owner) return mediaEntriesOf(owner);

    if (context === 'gallery') return [normalizeLightboxEntry(src)].filter(Boolean);
  }

  return [normalizeLightboxEntry(src)].filter(Boolean);
}

function updateLightboxControls() {
  const items = appState.lightboxItems || [];
  const hasMultiple = items.length > 1;
  document.querySelectorAll('.lightbox-arrow').forEach(btn => {
    btn.style.display = hasMultiple ? 'flex' : 'none';
    btn.disabled = !hasMultiple;
  });
  const counter = document.getElementById('lightboxCounter');
  if (counter) {
    counter.textContent = hasMultiple ? `${appState.lightboxIndex + 1}/${items.length}` : '';
  }
}

export function openItemLightbox(ownerType, ownerId, src, index = null, sourceVideo = null, sourcePhoto = null) {
  const owner = getLightboxOwner(ownerType, ownerId);
  const items = owner ? mediaEntriesOf(owner) : [];
  openLightbox(src, { items, index, ownerId, ownerType, sourceVideo, sourcePhoto });
}

function renderClickableMedia(media, className = '', alt = '', lightboxContext = 'gallery') {
  const url = getMediaUrl(media);
  if (!url) return '';
  return renderMediaTag(media, `${className} zoomable`, alt)
    .replace('<img ', `<img data-media-url="${H(url)}" onclick="event.stopPropagation();openItemLightbox('', '${H(lightboxContext)}', '${H(url)}', null, null, this)" `);
}

export function editWish(...args) {
  const result = WishlistView.editWish(...args);
  pushUiHistory('wishForm');
  return result;
}
export function renderWishlist(...args) {
  refreshProductBackground();
  const result = WishlistView.renderWishlist(...args);
  const target = document.getElementById('wishGrid') || document;
  ensurePreviewVideoControls(target);
  hydrateTelegramMedia(target);
  return result;
}
export function openWishModal(id) { return openEntityDetail('wishlist', id); }

function setModalMedia(media, alt = '', lightboxContext = 'modal') {
  const oldEl = document.getElementById('modalImg');
  if (!oldEl) return;
  stopMedia(oldEl.parentElement || document.getElementById('modalOverlay'), { resetSrc: true });

  const resolvedMedia = media;
  const safeUrl = String(getMediaUrl(resolvedMedia) || '');
  const kind = getMediaKind(resolvedMedia);

  let newEl;
  const stopVideoEvent = (event) => stopMediaEvent(event);

  if (kind === 'animation') {
    newEl = document.createElement('video');
    newEl.autoplay = true;
    newEl.loop = true;
    newEl.muted = true;
    newEl.playsInline = true;
    newEl.preload = 'auto';
    newEl.src = safeUrl;
    newEl.dataset.gifLike = 'true';
    newEl.dataset.noSwipe = 'true';
    newEl.dataset.noLightboxClose = 'true';
    newEl.onclick = stopVideoEvent;
  } else if (kind === 'video') {
    const appVideo = createAppVideoElement(safeUrl, 'modal-img', 'modal-img');
    newEl = appVideo.wrap;
    newEl.style.display = safeUrl ? 'block' : 'none';
    bindAppVideoControls(newEl);
  } else {
    newEl = document.createElement('img');
    newEl.src = safeUrl;
    newEl.alt = alt || '';

    newEl.onclick = (event) => {
      event.stopPropagation();
      if (appState.entityDetailSuppressClick) return;
      if (safeUrl) openLightbox(safeUrl, { ...lightboxContext, sourcePhoto: newEl });
    };
  }

  newEl.id = 'modalImg';
  if (newEl.tagName === 'VIDEO') newEl.dataset.noCardOpen = 'true';

  // zoomable только для фото, не для видео/gif-анимаций
  if (kind !== 'video') newEl.className = 'modal-img ' + (safeUrl && kind === 'image' ? 'zoomable' : '');

  if (resolvedMedia && typeof resolvedMedia === 'object') {
    if (resolvedMedia.provider) newEl.dataset.provider = resolvedMedia.provider;
    if (resolvedMedia.fileId) newEl.dataset.fileId = resolvedMedia.fileId;
    if (resolvedMedia.mediaType) newEl.dataset.mediaType = resolvedMedia.mediaType;
  }
  newEl.onerror = () => handleMediaLoadError(newEl);
  newEl.style.display = safeUrl ? 'block' : 'none';

  oldEl.replaceWith(newEl);
  if (kind === 'video') bindAppVideoControls(newEl);
}

function setLightboxMedia(media, alt = '', options = {}) {
  const oldEl = document.getElementById('lightboxImg');
  if (!oldEl) return;
  if (oldEl.dataset.gifLike === 'true') oldEl.pause();
  stopMedia(document.getElementById('lightboxOverlay'), { resetSrc: true });

  const resolvedMedia = media;
  const safeUrl = String(getMediaUrl(resolvedMedia) || '');
  const kind = getMediaKind(resolvedMedia);

  let newEl;
  let mediaEl;
  if (kind === 'animation') {
    newEl = document.createElement('video');
    newEl.autoplay = true;
    newEl.loop = true;
    newEl.muted = true;
    newEl.playsInline = true;
    newEl.preload = 'auto';
    newEl.src = safeUrl;
    newEl.dataset.gifLike = 'true';
    newEl.dataset.noSwipe = 'true';
    newEl.dataset.noLightboxClose = 'true';
  } else if (kind === 'video') {
    const appVideo = createAppVideoElement(safeUrl, 'lightbox-media lightbox-video', 'lightbox-video-wrap');
    newEl = appVideo.wrap;
    mediaEl = appVideo.video;
  } else {
    newEl = options.preview?.src === absoluteMediaUrl(safeUrl) ? options.preview : document.createElement('img');
    if (newEl !== options.preview) newEl.src = safeUrl;
    newEl.alt = alt || '';
    if (options.photo?.src === newEl.src) {
      newEl.width = options.photo.width;
      newEl.height = options.photo.height;
      // Keep the normal replaced-element sizing while reserving its intrinsic ratio.
      newEl.style.width = `${options.photo.width}px`;
      newEl.style.height = 'auto';
    }
    newEl.onclick = (event) => event.stopPropagation();
  }

  newEl.id = 'lightboxImg';
  if (newEl.tagName === 'VIDEO') newEl.dataset.noCardOpen = 'true';
  if (mediaEl) mediaEl.dataset.noCardOpen = 'true';

  if (kind === 'animation') {
    newEl.className = 'lightbox-media lightbox-video lightbox-gif-video lightbox-animation';
  } else {
    if (kind !== 'video') newEl.className = 'lightbox-media';
  }

  const targetMedia = mediaEl || newEl;
  if (resolvedMedia && typeof resolvedMedia === 'object') {
    if (resolvedMedia.provider) targetMedia.dataset.provider = resolvedMedia.provider;
    if (resolvedMedia.fileId) targetMedia.dataset.fileId = resolvedMedia.fileId;
    if (resolvedMedia.mediaType) targetMedia.dataset.mediaType = resolvedMedia.mediaType;
  }
  targetMedia.onerror = () => handleMediaLoadError(targetMedia);

  newEl.style.display = safeUrl ? 'block' : 'none';

  oldEl.replaceWith(newEl);
  pauseAllVideosExcept(mediaEl || (newEl.tagName === 'VIDEO' ? newEl : null));
  if (mediaEl) bindAppVideoControls(newEl);
}

function applyVideoPlayback(video, state, isCurrent) {
  const apply = () => {
    if (!video.isConnected || !isCurrent()) return;
    try {
      if (Number.isFinite(state.currentTime)) {
        video.currentTime = Math.min(state.currentTime, video.duration || state.currentTime);
      }
      video.muted = Boolean(state.muted);
      if (typeof state.volume === 'number') video.volume = Math.max(0, Math.min(1, state.volume));
      if (state.playbackRate) video.playbackRate = state.playbackRate;
      updateAppVideoControls(video);
      syncPreviewVideoToggle(video);
      if (state.paused) video.pause();
      else video.play().catch(error => { if (error.name !== 'AbortError') console.warn(error); });
    } catch (error) {
      console.warn('[lightbox video state] failed', error);
    }
  };
  if (video.readyState >= 1) apply();
  else video.addEventListener('loadedmetadata', apply, { once: true });
}

function absoluteMediaUrl(url) {
  try { return new URL(url, document.baseURI).href; }
  catch { return ''; }
}

function productDetailRow(label, value, isHtml = false, extraClass = '') {
  if (value == null || value === '') return '';
  return `<div class="modal-row entity-detail-row product-detail-row ${extraClass}"><span class="modal-label">${H(label)}</span>${isHtml ? `<span>${value}</span>` : `<span>${H(value)}</span>`}</div>`;
}

function productDetailLink(label, url, text = '') {
  if (!url) return '';
  const safeUrl = H(url);
  return productDetailRow(label, `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${H(text || url)}</a>`, true);
}

function importWarningText(warning) {
  return {
    missingAmount: t('importEstimate.warningMissingAmount'),
    missingItemRate: t('importEstimate.warningMissingRate'),
    missingLimitRate: t('importEstimate.warningMissingRate'),
    missingFeeRate: t('importEstimate.warningMissingRate')
  }[warning] || warning;
}

function buildImportEstimateBlock(item) {
  if (isCancelledStatus(item.status)) return '';
  const settings = { ...(state.settings || {}), regionalRules: getRegionalRules() };
  const rules = settings.regionalRules;
  const estimate = calculateImportEstimate(item, settings, state.rates);
  if (!estimate.enabled) return '';
  const rows = [
    productDetailRow(t('importEstimate.taxableBase'), formatDisplayMoneyFromEur(estimate.taxableBase)),
    productDetailRow(t('importEstimate.limit'), `${rules.taxFreeLimit || 0} ${rules.taxFreeLimitCurrency || 'EUR'}`),
    productDetailRow(t('importEstimate.overLimit'), formatDisplayMoneyFromEur(estimate.overLimitAmount)),
    productDetailRow(t('importEstimate.importDuty'), formatDisplayMoneyFromEur(estimate.importDuty)),
    productDetailRow(t('importEstimate.vat'), formatDisplayMoneyFromEur(estimate.vat)),
    productDetailRow(t('importEstimate.fees'), formatDisplayMoneyFromEur(estimate.customsFee + estimate.brokerFee + estimate.domesticShipping)),
    productDetailRow(t('importEstimate.extraTotal'), formatDisplayMoneyFromEur(estimate.estimatedTotalExtra)),
    productDetailRow(t('importEstimate.grandTotal'), formatDisplayMoneyFromEur(estimate.estimatedGrandTotal))
  ].filter(Boolean).join('');
  const warnings = [...new Set(estimate.warnings || [])].map(importWarningText).filter(Boolean);
  return `
    <details class="entity-import-estimate">
      <summary class="entity-import-estimate-title">${H(t('importEstimate.title'))}</summary>
      <div class="entity-import-estimate-rows">${rows}</div>
      <div class="entity-import-estimate-warning">${H(t('importEstimate.disclaimer'))}</div>
      ${warnings.length ? `<div class="entity-import-estimate-warning">${warnings.map(H).join(' · ')}</div>` : ''}
    </details>`;
}

function buildCollectionDetailRows(item, priceEur) {
  const shipping = Number(item.shippingEur || 0);
  const deposit = Number(item.deposit || 0);
  const cancelled = isCancelledStatus(item.status);
  const receivedAt = isReceived(item.status) && completionDate([item], 'received');
  const cancelledAt = cancelled && completionDate([item], 'cancelled');
  // Остаток по товару (без доставки в базе)
  const remainingGoods = cancelled || isPaidStatus(item.status) ? 0 : Math.max(0, priceEur - deposit);
  const sku = item.sku || item.code || '';
  return [
    productDetailRow('Заказ', item.orderNumber ? `#${item.orderNumber}` : ''),
    productDetailRow('Посылка', item.orderName),
    productDetailRow('Магазин', item.store),
    productDetailRow('Регион', item.region),
    productDetailRow('Производитель', item.manufacturer),
    productDetailRow('Дата выхода', item.releaseDate),
    productDetailRow('Статус', cancelled ? t('status.cancelled') : item.status),
    productDetailRow(t('archive.receivedOn'), receivedAt ? new Date(receivedAt).toLocaleDateString() : ''),
    productDetailRow(t('cancelled.date'), cancelledAt ? new Date(cancelledAt).toLocaleDateString() : ''),
    productDetailRow('Цена', item.priceOriginal ? `${item.priceOriginal} ${item.currency || ''} · ${eur(priceEur)}` : ''),
    productDetailRow('Предоплата', deposit ? eur(deposit) : ''),
    productDetailRow('Остаток за товар', eur(remainingGoods)),
    productDetailRow('Доставка', shipping ? eur(shipping) : ''),
    productDetailRow('Трек-номер', item.tracking),
    productDetailRow('Масштаб / тип', item.scale),
    productDetailRow('Метод доставки', item.shipMethod),
    productDetailRow('Дата заказа', item.orderDate),
    productDetailRow('Дата отправки', item.shipDate),
    productDetailRow('JAN / EAN', item.jan),
    productDetailRow('SKU / код', sku),
    productDetailRow('Старт предзаказа', item.preorderStart),
    productDetailRow('Окончание предзаказа', item.preorderEnd),
    productDetailRow('Статус релиза', item.releaseStatus && item.releaseStatus !== 'unknown' ? item.releaseStatus : ''),
    productDetailRow('Источник импорта', item.source),
    productDetailLink('Ссылка-источник', item.sourceUrl),
    productDetailLink('Страница товара', item.shopUrl, t('common.openStore')),
    item.tags?.length ? productDetailRow('Теги', `<span class="tags">${item.tags.map(tag => `<span class="tag">${H(tag)}</span>`).join('')}</span>`, true, 'product-detail-row-tags') : '',
    buildImportEstimateBlock(item)
  ].filter(Boolean).join('');
}

function buildWishlistDetailRows(item, priceEur) {
  const store = item.store || item.shop || '';
  const maker = item.manufacturer || item.maker || '';
  const release = item.releaseDate || item.date || '';
  const price = item.priceOriginal || item.price || 0;
  const productLink = item.shopUrl || item.url || item.productUrl || '';
  const sku = item.sku || item.code || '';
  const priorityLabels = {
    high: `🔥 ${t('wishlist.definitelyWant')}`,
    mid: `⭐ ${t('wishlist.want')}`,
    low: `💭 ${t('wishlist.ifCheap')}`
  };
  const priority = priorityLabels[item.priority]
    || (item.priority === 'high' ? t('wishlist.definitelyWant') : null)
    || (item.priority === 'mid' ? t('wishlist.want') : null)
    || (item.priority === 'low' ? t('wishlist.ifCheap') : null)
    || item.priority
    || '';

  const displayPrice = price ? `${price} ${item.currency || ''} · ${eur(priceEur)}` : '';

  return [
    productDetailRow(t('modal.priority'), priority),
    productDetailRow(t('modal.store'), store),
    productDetailRow(t('modal.manufacturer'), maker),
    productDetailRow(t('wishlist.release'), release),
    productDetailRow(t('modal.price'), displayPrice),
    productDetailLink(t('modal.productPage'), productLink, t('common.openStore')),
    productDetailRow('Источник импорта', item.source),
    productDetailLink('Ссылка-источник', item.sourceUrl),
    productDetailRow('JAN / EAN', item.jan),
    productDetailRow('SKU / код', sku),
    productDetailRow('Старт предзаказа', item.preorderStart),
    productDetailRow('Окончание предзаказа', item.preorderEnd),
    productDetailRow('Статус релиза', item.releaseStatus && item.releaseStatus !== 'unknown' ? item.releaseStatus : ''),
    item.tags?.length ? productDetailRow(t('modal.tags'), `<span class="tags">${item.tags.map(tag => `<span class="tag">${H(tag)}</span>`).join('')}</span>`, true, 'product-detail-row-tags') : '',
    productDetailRow(t('modal.notes'), item.notes || item.note),
    buildImportEstimateBlock(item)
  ].filter(Boolean).join('');
}

function normalizeEntityType(type) {
  return type === 'wishlist' ? 'wishlist' : 'collection';
}

function getEntityByType(type, id) {
  const ownerType = normalizeEntityType(type);
  const list = ownerType === 'wishlist' ? (state.wishlist || []) : (state.items || []);
  return list.find(item => item.id === id) || null;
}

function ensureEntityLists(item) {
  if (!item) return { comments: [], tasks: [] };
  if (!Array.isArray(item.comments)) item.comments = [];
  if (!Array.isArray(item.tasks)) item.tasks = [];
  return { comments: item.comments, tasks: item.tasks };
}

function entityNoteId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function entityTaskTypeLabel(type) {
  return {
    payment: 'Оплата',
    shipping: 'Доставка',
    release: 'Релиз',
    check: 'Проверить',
    other: 'Другое'
  }[type] || 'Другое';
}

function formatEntityDate(value) {
  if (!value) return '';
  if (/^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split('-');
    return `${month}.${year}`;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('ru');
}

function toDateInputValue(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseEntityReleaseDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const numeric = raw.match(/\b(20\d{2})[\/.-](0?[1-9]|1[0-2])(?:[\/.-](0?[1-9]|[12]\d|3[01]))?\b/);
  if (numeric) return new Date(Number(numeric[1]), Number(numeric[2]) - 1, Number(numeric[3] || 1));
  const date = new Date(raw);
  if (!Number.isNaN(date.getTime())) return date;
  const parsed = parseReleaseDate(raw);
  if (parsed?.year && parsed.month >= 0) return new Date(parsed.year, parsed.month, 1);
  return null;
}

function refreshEntityAfterNoteAction(type, id) {
  persist();
  const item = getEntityByType(type, id);
  if (!item) return;
  item._searchText = buildSearchText(item);
  if (appState.entityDetail?.id === id && appState.entityDetail?.type === normalizeEntityType(type)) {
    const panel = document.getElementById('entityNotesPanel');
    if (panel) renderEntityNotePanels(panel, normalizeEntityType(type), id, item);
  }
  if (getGlobalSearchQuery()) {
    render();
    renderCurrentEntitySection(type);
    refreshVisibleEntitySearch();
  } else if (appState.currentTab === 'collection' && !appState.selectedOrder) {
    renderDetail();
  }
}

function renderEntityNotePanels(panel, type, id, item) {
  panel.innerHTML = renderEntityNotesPanel(type, id, item) + renderEntityCommentsPanel(type, id, item);
}

function renderEntityTasks(type, id, tasks = []) {
  const active = tasks.filter(task => !task.done);
  const done = tasks.filter(task => task.done);
  const renderTask = task => `<div class="entity-task${task.done ? ' done' : ''}">
    <label class="entity-task-check">
      <input type="checkbox" ${task.done ? 'checked' : ''} onchange="toggleEntityTask('${type}','${H(id)}','${H(task.id)}')">
      <span>
        <strong>${H(task.title || 'Без названия')}</strong>
        <em>${H(task.note || '')}</em>
      </span>
    </label>
    <div class="entity-task-meta">
      <span class="badge">${H(entityTaskTypeLabel(task.type))}</span>
      ${task.dueDate ? `<span>${H(formatEntityDate(task.dueDate))}</span>` : ''}
      ${task.done && task.completedAt ? `<span>Выполнено: ${H(formatEntityDate(task.completedAt))}</span>` : ''}
    </div>
    <div class="entity-task-actions">
      <button class="btn btn-sm" type="button" onclick="editEntityTask('${type}','${H(id)}','${H(task.id)}')">Редактировать</button>
      <button class="btn btn-sm btn-danger" type="button" onclick="deleteEntityTask('${type}','${H(id)}','${H(task.id)}')">Удалить</button>
    </div>
  </div>`;

  if (!active.length && !done.length) return '<div class="entity-note-empty">Задач пока нет</div>';

  return `${active.length ? active.map(renderTask).join('') : '<div class="entity-note-empty">Активных задач нет</div>'}
    ${done.length ? `<details class="entity-completed-tasks">
      <summary>Выполненные задачи <span>${done.length}</span></summary>
      <div class="entity-completed-task-list">${done.map(renderTask).join('')}</div>
    </details>` : ''}`;
}
function renderEntityComments(type, id, comments = []) {
  if (!comments.length) return '<div class="entity-note-empty">Комментариев пока нет</div>';
  return [...comments].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).map(comment => {
    const isSystem = comment.type === 'system';
    return `<div class="entity-comment${isSystem ? ' system' : ''}">
    <div class="entity-comment-text">${isSystem ? '<span class="entity-comment-badge">auto</span>' : ''}${H(comment.text || '')}</div>
    <div class="entity-comment-meta">${H(formatEntityDate(comment.createdAt))}</div>
    <div class="entity-comment-actions">
      ${isSystem ? '' : `<button class="btn btn-sm" type="button" onclick="editEntityComment('${type}','${H(id)}','${H(comment.id)}')">Редактировать</button>`}
      <button class="btn btn-sm btn-danger" type="button" onclick="deleteEntityComment('${type}','${H(id)}','${H(comment.id)}')">Удалить</button>
    </div>
  </div>`;
  }).join('');
}

function renderEntityNotesPanel(type, id, item) {
  const { tasks } = ensureEntityLists(item);
  return `<div class="entity-tasks">
    <div class="entity-notes-head">
      <strong>Задачи</strong>
      <span>${tasks.filter(task => !task.done).length} активных</span>
    </div>
    <div class="entity-task-templates">
      <button class="btn btn-sm" type="button" onclick="fillEntityTaskTemplate('payment')">Оплатить</button>
      <button class="btn btn-sm" type="button" onclick="fillEntityTaskTemplate('release')">Проверить релиз</button>
      <button class="btn btn-sm" type="button" onclick="fillEntityTaskTemplate('shipping')">Проверить трек</button>
      <button class="btn btn-sm" type="button" onclick="fillEntityTaskTemplate('shop')">Написать магазину</button>
    </div>
    <div class="entity-note-form" id="entityTaskForm">
      <input id="entityTaskTitle" type="text" placeholder="Что нужно сделать?">
      <input id="entityTaskDueDate" type="date" placeholder="Срок выполнения">
      <div class="entity-task-date-presets">
        <button class="btn btn-sm" type="button" onclick="fillEntityTaskDueDate('today')">Сегодня</button>
        <button class="btn btn-sm" type="button" onclick="fillEntityTaskDueDate('week')">Через неделю</button>
        <button class="btn btn-sm" type="button" onclick="fillEntityTaskDueDate('thisMonth')">До конца месяца</button>
        <button class="btn btn-sm" type="button" onclick="fillEntityTaskDueDate('nextMonth')">До конца следующего</button>
        <button class="btn btn-sm" type="button" onclick="fillEntityTaskDueDate('beforeRelease')">За месяц до релиза</button>
      </div>
      <select id="entityTaskType">
        <option value="payment">Оплата</option>
        <option value="shipping">Доставка</option>
        <option value="release">Релиз</option>
        <option value="check">Проверить</option>
        <option value="other">Другое</option>
      </select>
      <textarea id="entityTaskNote" rows="2" placeholder="Заметка к задаче"></textarea>
      <div class="entity-task-form-actions">
        <button class="btn btn-sm" id="entityTaskSubmit" type="button" onclick="addEntityTask('${type}','${H(id)}')">Добавить задачу</button>
        <button class="btn btn-sm muted" id="entityTaskCancel" type="button" onclick="cancelEntityTaskEdit()" hidden>Отмена</button>
      </div>
    </div>
    <div class="entity-task-list">${renderEntityTasks(type, id, tasks)}</div>
  </div>`;
}

function renderEntityCommentsPanel(type, id, item) {
  const { comments } = ensureEntityLists(item);
  return `<div class="entity-comments">
    <div class="entity-notes-head"><strong>История / комментарии</strong><span>${comments.length} записей</span></div>
    <div class="entity-note-form">
      <textarea id="entityCommentText" rows="3" placeholder="Что произошло?"></textarea>
      <button class="btn btn-sm" type="button" onclick="addEntityComment('${type}','${H(id)}')">Добавить комментарий</button>
    </div>
    <div class="entity-comment-list">${renderEntityComments(type, id, comments)}</div>
  </div>`;
}

export function fillEntityTaskTemplate(template) {
  const title = document.getElementById('entityTaskTitle');
  const type = document.getElementById('entityTaskType');
  const note = document.getElementById('entityTaskNote');
  const presets = {
    payment: ['Оплатить заказ', 'payment', ''],
    release: ['Проверить релиз', 'release', ''],
    shipping: ['Проверить трек', 'shipping', ''],
    shop: ['Написать магазину', 'other', '']
  };
  const preset = presets[template] || presets.payment;
  if (title) title.value = preset[0];
  if (type) type.value = preset[1];
  if (note && preset[2]) note.value = preset[2];
}

export function fillEntityTaskDueDate(preset) {
  const input = document.getElementById('entityTaskDueDate');
  if (!input) return;
  const today = new Date();
  let date = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (preset === 'week') {
    date.setDate(date.getDate() + 7);
  } else if (preset === 'thisMonth') {
    date = new Date(today.getFullYear(), today.getMonth() + 1, 0);
  } else if (preset === 'nextMonth') {
    date = new Date(today.getFullYear(), today.getMonth() + 2, 0);
  } else if (preset === 'beforeRelease') {
    const detail = appState.entityDetail;
    const item = detail ? getEntityByType(detail.type, detail.id) : null;
    const releaseDate = parseEntityReleaseDate(item?.releaseDate);
    if (!releaseDate) {
      toast('Не удалось определить дату релиза');
      return;
    }
    date = new Date(releaseDate.getFullYear(), releaseDate.getMonth() - 1, releaseDate.getDate());
  }

  input.value = toDateInputValue(date);
}

function setEntityTaskEditMode(task = null) {
  const form = document.getElementById('entityTaskForm');
  const submit = document.getElementById('entityTaskSubmit');
  const cancel = document.getElementById('entityTaskCancel');
  if (!form || !submit || !cancel) return;
  if (task) {
    form.dataset.editingTaskId = task.id;
    submit.textContent = 'Сохранить задачу';
    cancel.hidden = false;
  } else {
    delete form.dataset.editingTaskId;
    submit.textContent = 'Добавить задачу';
    cancel.hidden = true;
  }
}

function clearEntityTaskForm() {
  const title = document.getElementById('entityTaskTitle');
  const dueDate = document.getElementById('entityTaskDueDate');
  const type = document.getElementById('entityTaskType');
  const note = document.getElementById('entityTaskNote');
  if (title) title.value = '';
  if (dueDate) dueDate.value = '';
  if (type) type.value = 'other';
  if (note) note.value = '';
}

export function cancelEntityTaskEdit() {
  clearEntityTaskForm();
  setEntityTaskEditMode(null);
}

export function addEntityTask(type, id) {
  const item = getEntityByType(type, id);
  if (!item) return;
  const { tasks } = ensureEntityLists(item);
  const title = document.getElementById('entityTaskTitle')?.value.trim() || '';
  if (!title) return toast('Напиши, что нужно сделать');
  const form = document.getElementById('entityTaskForm');
  const editingTaskId = form?.dataset?.editingTaskId || '';
  const existingTask = editingTaskId ? tasks.find(task => task.id === editingTaskId) : null;
  const nextValues = {
    title,
    note: document.getElementById('entityTaskNote')?.value.trim() || '',
    type: document.getElementById('entityTaskType')?.value || 'other',
    dueDate: document.getElementById('entityTaskDueDate')?.value || ''
  };
  if (existingTask) {
    Object.assign(existingTask, nextValues, { updatedAt: Date.now() });
  } else {
    tasks.push({
      id: entityNoteId(),
      ...nextValues,
      done: false,
      createdAt: Date.now(),
      completedAt: null
    });
  }
  refreshEntityAfterNoteAction(type, id);
}

export function toggleEntityTask(type, id, taskId) {
  const item = getEntityByType(type, id);
  const task = item?.tasks?.find(task => task.id === taskId);
  if (!task) return;
  task.done = !task.done;
  task.completedAt = task.done ? Date.now() : null;
  const { comments } = ensureEntityLists(item);
  addSystemHistoryComment(
    comments,
    task.done
      ? `Задача выполнена: ${task.title || 'Без названия'}`
      : `Задача возвращена в активные: ${task.title || 'Без названия'}`
  );
  refreshEntityAfterNoteAction(type, id);
}

export function editEntityTask(type, id, taskId) {
  const item = getEntityByType(type, id);
  const task = item?.tasks?.find(task => task.id === taskId);
  if (!task) return;
  const title = document.getElementById('entityTaskTitle');
  const dueDate = document.getElementById('entityTaskDueDate');
  const taskType = document.getElementById('entityTaskType');
  const note = document.getElementById('entityTaskNote');
  if (title) title.value = task.title || '';
  if (dueDate) dueDate.value = task.dueDate || '';
  if (taskType) taskType.value = task.type || 'other';
  if (note) note.value = task.note || '';
  setEntityTaskEditMode(task);
  title?.focus();
}

export function deleteEntityTask(type, id, taskId) {
  const item = getEntityByType(type, id);
  if (!item?.tasks) return;
  if (!confirm('Удалить задачу?')) return;
  item.tasks = item.tasks.filter(task => task.id !== taskId);
  refreshEntityAfterNoteAction(type, id);
}

export function addEntityComment(type, id) {
  const item = getEntityByType(type, id);
  if (!item) return;
  const { comments } = ensureEntityLists(item);
  const text = document.getElementById('entityCommentText')?.value.trim() || '';
  if (!text) return toast('Напиши комментарий');
  comments.push({
    id: entityNoteId(),
    text,
    type: 'note',
    createdAt: Date.now(),
    updatedAt: Date.now()
  });
  refreshEntityAfterNoteAction(type, id);
}

export function editEntityComment(type, id, commentId) {
  const item = getEntityByType(type, id);
  const comment = item?.comments?.find(comment => comment.id === commentId);
  if (!comment) return;
  const text = prompt('Комментарий', comment.text || '');
  if (text == null) return;
  comment.text = text.trim();
  comment.updatedAt = Date.now();
  refreshEntityAfterNoteAction(type, id);
}

export function deleteEntityComment(type, id, commentId) {
  const item = getEntityByType(type, id);
  if (!item?.comments) return;
  if (!confirm('Удалить комментарий?')) return;
  item.comments = item.comments.filter(comment => comment.id !== commentId);
  refreshEntityAfterNoteAction(type, id);
}

function renderProductDetailThumbs(items, activeIndex, ownerId, onSelect, ownerType = 'collection') {
  const mediaFrame = document.getElementById('modalImg')?.parentElement;
  if (!mediaFrame) return;
  mediaFrame.classList.add('entity-detail-media', 'entity-detail-media-shell', 'product-detail-media');
  mediaFrame.setAttribute('ontouchstart', 'onEntityMediaTouchStart(event)');
  mediaFrame.setAttribute('ontouchend', 'onEntityMediaTouchEnd(event)');
  let lightboxBtn = document.getElementById('productDetailLightboxBtn');
  if (!lightboxBtn) {
    lightboxBtn = document.createElement('button');
    lightboxBtn.id = 'productDetailLightboxBtn';
    lightboxBtn.type = 'button';
    lightboxBtn.className = 'icon-action-btn media-open-btn product-detail-lightbox-btn';
    lightboxBtn.textContent = '⛶';
    mediaFrame.appendChild(lightboxBtn);
  }
  lightboxBtn.onclick = event => {
    event.stopPropagation();
    const entries = appState.productDetailMedia || items;
    const index = Math.max(0, Math.min(entries.length - 1, Number(appState.productDetailMediaIndex ?? activeIndex) || 0));
    const entry = entries[index];
    const sourceVideo = mediaFrame.querySelector('video[data-app-video="true"]') || mediaFrame.querySelector('video');
    if (entry?.url) openLightbox(entry.url, {
      items: entries, index, ownerId, ownerType, sourceVideo, sourcePhoto: mediaFrame.querySelector('#modalImg')
    });
  };
  lightboxBtn.style.display = items.length ? 'inline-flex' : 'none';
  let thumbs = document.getElementById('productDetailThumbs');
  if (!thumbs) {
    thumbs = document.createElement('div');
    thumbs.id = 'productDetailThumbs';
    thumbs.className = 'entity-detail-thumbs product-detail-thumbs';
  }
  mediaFrame.insertAdjacentElement('afterend', thumbs);
  thumbs.innerHTML = items.length > 1 ? items.map((entry, idx) => (
    `<button type="button" class="entity-detail-thumb${idx === activeIndex ? ' active' : ''}" data-media-index="${idx}">
      ${entry.kind === 'video' || entry.kind === 'animation' ? '<span>▶</span>' : `<img src="${H(entry.url)}" alt="">`}
    </button>`
  )).join('') : '';
  thumbs.querySelectorAll('[data-media-index]').forEach(button => {
    button.onclick = () => onSelect(Number(button.dataset.mediaIndex || 0));
  });
}

function unbindEntityDetailMobileCollapse() {
  const modal = document.querySelector('#modalOverlay .entity-detail-modal');
  const scroller = modal;
  if (scroller && appState.entityDetailCollapseScrollHandler) {
    scroller.removeEventListener('scroll', appState.entityDetailCollapseScrollHandler);
  }
  modal?.classList.remove('is-media-collapsed');
  appState.entityDetailCollapseScrollHandler = null;
}

function bindEntityDetailMobileCollapse() {
  const modal = document.querySelector('#modalOverlay .entity-detail-modal');
  const scroller = modal;
  if (!modal || !scroller) return;

  if (appState.entityDetailCollapseScrollHandler) {
    scroller.removeEventListener('scroll', appState.entityDetailCollapseScrollHandler);
  }

  const update = () => {
    if (!window.matchMedia('(max-width: 768px)').matches) {
      modal.classList.remove('is-media-collapsed');
      return;
    }
    modal.classList.toggle('is-media-collapsed', scroller.scrollTop > 80);
  };

  appState.entityDetailCollapseScrollHandler = update;
  scroller.addEventListener('scroll', update, { passive: true });
  requestAnimationFrame(update);
}

export function openProductDetail(type, id) {
  return openEntityDetail(type, id);
}

export function entityDetailNav(direction) {
  const entries = appState.entityDetail?.media || [];
  if (entries.length <= 1) return;
  if (shouldIgnoreDuplicateNav(lastProductDetailNavAt)) return;
  lastProductDetailNavAt = performance.now();
  const current = Number(appState.entityDetail?.mediaIndex || 0);
  const next = (current + direction + entries.length) % entries.length;
  appState.entityDetail.mediaIndex = next;
  appState.productDetailMediaIndex = next;
  appState.entityDetailUpdate?.();
}

export function onEntityMediaTouchStart(event) {
  if (isEntitySwipeBlocked(event)) {
    appState.entityDetailTouchStartX = null;
    appState.entityDetailTouchStartY = null;
    return;
  }
  const touch = event.touches?.[0];
  if (!touch) return;
  appState.entityDetailTouchStartX = touch.clientX;
  appState.entityDetailTouchStartY = touch.clientY;
}

export function onEntityMediaTouchEnd(event) {
  if (isEntitySwipeBlocked(event)) {
    appState.entityDetailTouchStartX = null;
    appState.entityDetailTouchStartY = null;
    return;
  }
  const touch = event.changedTouches?.[0];
  if (!touch || appState.entityDetailTouchStartX == null) return;
  const dx = touch.clientX - appState.entityDetailTouchStartX;
  const dy = touch.clientY - appState.entityDetailTouchStartY;
  appState.entityDetailTouchStartX = null;
  appState.entityDetailTouchStartY = null;
  if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
  appState.entityDetailSuppressClick = true;
  setTimeout(() => { appState.entityDetailSuppressClick = false; }, 250);
  entityDetailNav(dx < 0 ? 1 : -1);
}

export function openEntityDetail(type, id, trigger) {
  pauseAllVideosExcept();
  const ownerType = type === 'wishlist' ? 'wishlist' : 'collection';
  const source = ownerType === 'wishlist' ? (state.wishlist || []) : (state.items || []);
  const rawItem = source.find(item => item.id === id);
  if (!rawItem) {
    console.warn('[openEntityDetail] item not found', { type: ownerType, id });
    toast?.(t('toast.notFound') || 'Item not found');
    return;
  }
  const overlay = document.getElementById('modalOverlay');
  const collection = document.getElementById('view-collection');
  if (collection) interruptSharedTransition(collection);
  detailDrag?.clear();
  const previousOrigin = detailSharedOrigin;
  const reversing = overlay?.dataset.motionPhase === 'closing';
  const changingEntity = appState.entityDetail?.id !== id || appState.entityDetail?.type !== ownerType;
  const pose = interruptSharedTransition(overlay);
  const anchor = rememberSharedSource(trigger);
  const returning = reversing && previousOrigin?.sharedId === String(id) && previousOrigin.sharedType === ownerType;
  const card = resolveSharedSource(anchor || (returning ? previousOrigin : null));
  const openingActor = getMotionQuality() === 'full'
    ? (returning && pose) || captureSharedActor(card, sharedCardPhoto(card), { clipped: true }) || (changingEntity && pose)
    : null;
  if (changingEntity) releaseSharedCard();
  detailSharedOrigin = anchor || (previousOrigin?.sharedId === String(id) &&
    previousOrigin.sharedType === ownerType ? previousOrigin : null);

  const item = normalizeProductMeta(rawItem);
  appState.modalItemId = id;
  const priceEur = toEur(item.priceOriginal || item.price || 0, item.currency || 'EUR');
  overlay?.classList.add('entity-detail-overlay', 'product-detail-overlay');
  overlay?.classList.toggle('wishlist-detail-overlay', ownerType === 'wishlist');
  const modalBox = document.querySelector('#modalOverlay .modal-box');
  modalBox?.classList.add('entity-detail-modal', 'product-detail-modal');
  if (modalBox) modalBox.scrollTop = 0;
  let backBtn = document.getElementById('entityDetailBack');
  if (!backBtn && modalBox) {
    backBtn = document.createElement('button');
    backBtn.id = 'entityDetailBack';
    backBtn.type = 'button';
    backBtn.className = 'icon-action-btn entity-detail-back';
    backBtn.dataset.noSwipe = 'true';
    backBtn.setAttribute('aria-label', t('common.close'));
    backBtn.textContent = '←';
    backBtn.onclick = event => {
      event.stopPropagation();
      closeEntityDetail();
    };
    modalBox.prepend(backBtn);
  }
  if (backBtn) backBtn.style.display = 'inline-flex';
  const modalClose = document.getElementById('modalClose');
  if (modalClose) modalClose.style.display = 'flex';
  document.querySelector('#modalOverlay .modal-actions')?.classList.add('entity-detail-actions');
  document.querySelector('#modalOverlay .modal-body')?.classList.add('entity-detail-info', 'product-detail-info');
  document.getElementById('modalName')?.classList.add('entity-detail-title', 'product-detail-title');
  document.getElementById('modalName').textContent = item.name || '—';
  const modalRows = document.getElementById('modalRows');
  if (modalRows) {
    modalRows.classList.add('modal-rows', 'entity-detail-rows', 'product-detail-meta-grid');
    modalRows.innerHTML = ownerType === 'wishlist'
      ? buildWishlistDetailRows(item, priceEur)
      : buildCollectionDetailRows(item, priceEur);
  }
  document.getElementById('entityOrderActions')?.remove();
  if (ownerType === 'collection' && modalRows && !isReceived(item.status)) {
    const actions = document.createElement('div');
    actions.id = 'entityOrderActions';
    actions.className = 'entity-order-actions';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-sm';
    button.textContent = t(isCancelledStatus(item.status) ? 'orders.restore' : 'orders.cancel');
    button.onclick = () => isCancelledStatus(item.status)
      ? restoreCancelledOrder(String(item.orderNumber || 'no-order')) : cancelOrder(String(item.orderNumber || 'no-order'));
    actions.appendChild(button);
    modalRows.parentElement?.insertBefore(actions, modalRows);
  }
  let notesPanel = document.getElementById('entityNotesPanel');
  if (!notesPanel) {
    notesPanel = document.createElement('div');
    notesPanel.id = 'entityNotesPanel';
    notesPanel.className = 'entity-notes-panel';
    modalBox.appendChild(notesPanel);
  }
  // Remove any obsolete separate comments panel
  document.getElementById('entityCommentsPanel')?.remove();
  renderEntityNotePanels(notesPanel, ownerType, id, rawItem);

  const imgs = mediaEntriesOf(item);
  const clickedPhoto = openingActor?.photo?.src;
  const startIndex = clickedPhoto ? imgs.findIndex(entry => absoluteMediaUrl(entry.url) === clickedPhoto) : -1;
  const initialIndex = Math.max(0, startIndex);
  appState.entityDetail = { type: ownerType, id, media: imgs, mediaIndex: initialIndex };
  appState.productDetailMedia = imgs;
  appState.productDetailMediaIndex = initialIndex;
  window.currentModalImages = imgs.map(img => img.url);
  window.currentModalMedia = imgs;
  function updateModalImg() {
    interruptSharedTransition(overlay);
    const detail = appState.entityDetail || {};
    const entries = detail.media || appState.productDetailMedia || imgs;
    const imgIdx = Math.max(0, Math.min(entries.length - 1, Number(detail.mediaIndex ?? appState.productDetailMediaIndex) || 0));
    if (appState.entityDetail) appState.entityDetail.mediaIndex = imgIdx;
    appState.productDetailMediaIndex = imgIdx;
    setModalMedia(entries[imgIdx]?.media || '', item?.name || '', {
      items: entries,
      index: imgIdx,
      ownerId: id,
      ownerType
    });
    document.getElementById('modalImgCounter').textContent = entries.length > 1 ? `${imgIdx + 1} / ${entries.length}` : '';
    document.getElementById('modalImgPrev').style.display = entries.length > 1 ? 'flex' : 'none'; document.getElementById('modalImgNext').style.display = entries.length > 1 ? 'flex' : 'none';
    renderProductDetailThumbs(entries, imgIdx, id, nextIdx => {
      if (appState.entityDetail) appState.entityDetail.mediaIndex = nextIdx;
      appState.productDetailMediaIndex = nextIdx;
      updateModalImg();
    }, ownerType);
  }
  appState.entityDetailUpdate = updateModalImg;

  // Floating side actions (.modal-side-actions) configuration:
  const modalCloseBtn = document.getElementById('modalClose');
  if (modalCloseBtn) {
    modalCloseBtn.style.display = 'flex';
    modalCloseBtn.onclick = () => closeEntityDetail();
  }

  const modalEditBtn = document.getElementById('modalEdit');
  if (modalEditBtn) {
    modalEditBtn.style.display = 'flex';
    modalEditBtn.onclick = () => { closeEntityDetail(); ownerType === 'wishlist' ? editWish(id) : editItem(id); };
  }

  const modalDeleteBtn = document.getElementById('modalDelete');
  if (modalDeleteBtn) {
    modalDeleteBtn.style.display = 'flex';
    modalDeleteBtn.onclick = () => {
      if (ownerType === 'wishlist') {
        deleteWish(id);
        if (!(state.wishlist || []).some(item => item.id === id)) closeEntityDetail();
        return;
      }
      deleteItem(id);
      if (!(state.items || []).some(item => item.id === id)) closeEntityDetail();
    };
  }

  const receiveBtn = document.getElementById('modalReceive');
  if (receiveBtn) {
    if (ownerType === 'wishlist') {
      receiveBtn.style.display = 'none';
      receiveBtn.onclick = null;
    } else if (item.status !== 'Получено' && !isCancelledStatus(item.status)) {
      receiveBtn.style.display = 'flex';
      receiveBtn.onclick = markItemReceived;
    } else {
      receiveBtn.style.display = 'none';
      receiveBtn.onclick = null;
    }
  }

  const moveBtn = document.getElementById('modalMove');
  if (moveBtn) {
    if (ownerType === 'wishlist') {
      moveBtn.style.display = 'flex';
      moveBtn.title = t('modal.moveToCollection') || 'В коллекцию';
      moveBtn.onclick = () => moveWishToCollection(id);
    } else {
      moveBtn.style.display = 'none';
      moveBtn.onclick = null;
    }
  }

  document.getElementById('modalImgPrev').onclick = () => entityDetailNav(-1);
  document.getElementById('modalImgNext').onclick = () => entityDetailNav(1);
  updateModalImg();
  bindEntityDetailMobileCollapse();
  hydrateTelegramMedia(overlay);
  ensurePreviewVideoControls(overlay);
  setMotionVisible(overlay, true, {
    ...detailMotion,
    repeat: Boolean(openingActor),
    transition: (panel, finish) => {
      if (!openingActor) return false;
      resetEntityDetailScroll(modalBox);
      const target = captureSharedActor(modalBox, document.getElementById('modalImg'), { reference: openingActor.photo });
      return playSharedTransition({ overlay, panel, from: openingActor, to: target, source: card, onFinish: finish });
    }
  });
  resetEntityDetailScroll(modalBox);
  pushUiHistory('modal');
  if (detailSharedOrigin?.sharedSource === 'search' && detailSharedOrigin.scope) {
    const results = detailSharedOrigin.scope;
    results.dataset.searchDetail = '';
    results.inert = true;
  }
}

function resetEntityDetailScroll(modalBox) {
  if (modalBox) {
    const resetCollapsedMedia = modalBox.classList.contains('is-media-collapsed');
    if (resetCollapsedMedia) modalBox.dataset.motionMediaReset = '';
    modalBox.classList.remove('is-media-collapsed');
    modalBox.scrollTop = 0;
    if (resetCollapsedMedia) {
      // Commit the expanded layout before re-enabling scroll-driven transitions.
      void modalBox.offsetHeight;
      delete modalBox.dataset.motionMediaReset;
    }
  }
}

export function openModal(id) { return openEntityDetail('collection', id); }

export function closeEntityDetail(velocity = 0) {
  const overlay = document.getElementById('modalOverlay');
  if (!isMotionVisible(overlay)) return;
  const gesture = detailDrag?.take(velocity);
  const pose = interruptSharedTransition(overlay);
  const entity = appState.entityDetail;
  const search = document.querySelector('#globalSearchResults[data-search-detail]');
  if (search) search.inert = false;
  const card = getMotionQuality() === 'full' && entity && getEntityByType(entity.type, entity.id)
    ? resolveSharedSource(detailSharedOrigin) : null;
  const target = captureSharedActor(card, sharedCardPhoto(card), { clipped: true });
  const from = target && (pose || captureSharedActor(overlay.querySelector('.modal-box'),
    document.getElementById('modalImg'), { reference: target.photo, clipPhoto: true }));
  if (gesture && from?.shell) {
    from.dim = gesture.dim;
    from.progress = 1;
    from.gesture = gesture;
    gesture.rail = overlay.querySelector('.modal-side-actions')?.getBoundingClientRect();
  }
  detailDrag?.clear();
  stopMedia(overlay, { resetSrc: false });
  appState.modalItemId = null;
  window.currentModalMedia = [];
  appState.entityDetail = null;
  appState.entityDetailUpdate = null;
  appState.entityDetailTouchStartX = null;
  appState.entityDetailTouchStartY = null;
  appState.entityDetailSuppressClick = false;
  appState.productDetailMedia = [];
  appState.productDetailMediaIndex = 0;
  if (appState.historyLayer === 'modal') appState.historyLayer = null;
  setMotionVisible(overlay, false, {
    ...detailMotion,
    onHidden: clearEntityDetailView,
    transition: (panel, finish) => {
      if (playSharedTransition({ overlay, panel, from, to: target, source: card, closing: true, onFinish: finish })) return true;
      if (!gesture) return false;
      detailDrag.dismiss(gesture, finish);
      return true;
    }
  });
}

function clearEntityDetailView() {
  detailSharedOrigin = null;
  detailDrag?.clear();
  releaseSharedCard();
  const search = document.querySelector('#globalSearchResults[data-search-detail]');
  if (search) {
    search.inert = false;
    delete search.dataset.searchDetail;
    if (search.hasAttribute('data-search-changed')) {
      delete search.dataset.searchChanged;
      renderGlobalSearchResults();
    }
  }
  unbindEntityDetailMobileCollapse();
  stopMedia(document.getElementById('modalOverlay'), { resetSrc: true });
  document.getElementById('modalOverlay')?.classList.remove('product-detail-overlay');
  document.getElementById('modalOverlay')?.classList.remove('wishlist-detail-overlay');
  document.getElementById('modalOverlay')?.classList.remove('entity-detail-overlay');
  document.querySelector('#modalOverlay .modal-box')?.classList.remove('entity-detail-modal', 'product-detail-modal', 'wishlist-detail-modal');
  document.querySelector('#modalOverlay .modal-actions')?.classList.remove('entity-detail-actions');
  document.querySelector('#modalOverlay .modal-body')?.classList.remove('entity-detail-info', 'product-detail-info', 'wishlist-detail-info');
  document.getElementById('modalName')?.classList.remove('entity-detail-title', 'product-detail-title');
  document.getElementById('modalRows')?.classList.remove('entity-detail-rows', 'product-detail-meta-grid');
  document.getElementById('modalImg')?.parentElement?.classList.remove('entity-detail-media', 'entity-detail-media-shell', 'product-detail-media', 'wishlist-detail-media');
  document.getElementById('productDetailLightboxBtn')?.remove();
  document.getElementById('productDetailThumbs')?.remove();
  document.getElementById('entityNotesPanel')?.remove();
  document.getElementById('entityCommentsPanel')?.remove();
  document.getElementById('entityDetailBack')?.remove();
  document.getElementById('entityOrderActions')?.remove();
  document.getElementById('modalImgPrev').onclick = null; document.getElementById('modalImgNext').onclick = null; document.getElementById('modalImgCounter').textContent = '';
  document.getElementById('modalImgPrev').style.display = 'none'; document.getElementById('modalImgNext').style.display = 'none';
  document.getElementById('modalMove').onclick = null;
  document.getElementById('modalMove').style.display = 'none';
  document.getElementById('modalReceive').onclick = null;
  document.getElementById('modalReceive').style.display = 'none';
  const modalClose = document.getElementById('modalClose');
  if (modalClose) modalClose.style.display = 'flex';
}

export function closeModal() { return closeEntityDetail(); }

export function editCurrentModalItem() {
  const id = appState.modalItemId;
  if (!id) return;
  const isWishlist = appState.entityDetail?.type === 'wishlist';
  closeEntityDetail();
  if (isWishlist) {
    editWish(id);
  } else {
    editItem(id);
  }
}

export function deleteCurrentModalItem() {
  const id = appState.modalItemId;
  if (!id) return;
  const isWishlist = appState.entityDetail?.type === 'wishlist';
  if (isWishlist) {
    deleteWish(id);
    if (!(state.wishlist || []).some(item => item.id === id)) closeEntityDetail();
  } else {
    deleteItem(id);
    if (!(state.items || []).some(item => item.id === id)) closeEntityDetail();
  }
}

export function markItemReceived() {
  const id = appState.modalItemId;
  if (!id) return;
  const item = state.items.find(i => i.id === id);
  if (item && receiveItems([item], t('archive.receiptRecorded'))) {
    closeEntityDetail();
    persist();
    checkReleaseReminders();
    render();
    renderCurrentEntitySection();
    if (appState.currentTab !== 'shelf') renderShelf();
    refreshVisibleEntitySearch();
    toast(t('toast.itemReceived'));
  }
}

export function moveItemPrompt() {
  const id = appState.modalItemId;
  if (!id) return;
  if (appState.entityDetail?.type === 'wishlist') {
    moveWishToCollection(id);
  }
}

export function changeModalImg(delta) {
  entityDetailNav(delta);
}

export function openLightboxFromDetail() {
  const detail = appState.entityDetail || {};
  const entries = detail.media || appState.productDetailMedia || [];
  const idx = detail.mediaIndex ?? appState.productDetailMediaIndex ?? 0;
  const current = entries[idx];
  if (current?.url) {
    const media = document.getElementById('modalImg');
    const video = media?.tagName === 'VIDEO' ? media : media?.querySelector('video');
    openItemLightbox(detail.type || 'collection', detail.id, current.url, idx, video, media);
  }
}

export function backupToDrive(...args) {
  return API.backupToDrive(...args);
}

export function restoreFromDrive(...args) {
  return API.loadFromDrive(...args);
}

export function syncWithGoogleDrive(action) {
  if (action === 'save') {
    backupToDrive(false);
  } else if (action === 'load') {
    restoreFromDrive();
  } else {
    backupToDrive(false);
  }
}

export function renderShelf() {
  const sort = document.getElementById('shelfSort')?.value || 'newest';
  const received = [];
  getOrders().forEach(o => {
    const c = calcOrder(o);
    const taxPerItem = (Number(c.alv) + Number(c.customs)) / o.items.length;
    o.items.forEach(i => {
      if (isReceived(i.status)) {
        const itemEur = toEur(i.priceOriginal || 0, i.currency || 'EUR');
        const totalPaid = +(itemEur + Number(i.shippingEur || 0) + taxPerItem).toFixed(2);
        received.push({ ...i, totalPaid, orderName: o.orderName });
      }
    });
  });

  let items = received.filter(i => matchesGlobalSearch(i));
  items.sort((a, b) => {
    if (sort === 'newest') return (b.createdAt || 0) - (a.createdAt || 0);
    if (sort === 'name') return a.name.localeCompare(b.name);
    if (sort === 'price-desc') return b.totalPaid - a.totalPaid;
    if (sort === 'price-asc') return a.totalPaid - b.totalPaid;
    return 0;
  });

  const totalSpent = received.reduce((s, i) => s + i.totalPaid, 0);
  const makerTop = Object.entries(received.reduce((acc, i) => { const key = i.manufacturer || '—'; acc[key] = (acc[key] || 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1])[0];
  const shelfHero = document.getElementById('shelfHero');
  if (shelfHero) {
    shelfHero.innerHTML = `
      <div class="shelf-hero-cell"><span>На полке</span><strong>${received.length}</strong><small>полученных фигурок</small></div>
      <div class="shelf-hero-cell"><span>Стоимость</span><strong>${eur(totalSpent)}</strong><small>с доставкой и налогами</small></div>
      <div class="shelf-hero-cell"><span>Топ производитель</span><strong>${H(makerTop?.[0] || '—')}</strong><small>${makerTop ? `${makerTop[1]} шт.` : 'пока нет данных'}</small></div>
      <div class="shelf-hero-cell"><span>Показано</span><strong>${items.length}</strong><small>по текущему фильтру</small></div>`;
  }
  const stats = document.getElementById('shelfStats');
  if (stats) stats.innerHTML = `<span style="color:var(--green);font-weight:700;">${received.length} фигурок</span> · итого <span style="color:var(--green);font-weight:700;">${eur(totalSpent)}</span>`;
  const grid = document.getElementById('shelfGrid');
  if (!grid) return;
  if (!items.length) { grid.innerHTML = `<div style="color:var(--muted);text-align:center;padding:60px 0;grid-column:1/-1;">${t('shelf.empty')}</div>`; return; }
  grid.innerHTML = items.map(item => {
    const media = mediaEntriesOf(item);
    const first = media[0];
    const mediaTag = first ? renderMediaTag(first.media, first.kind === 'image' ? 'gallery-media zoomable' : 'gallery-media', item.name)
      .replace(/class="([^"]*gallery-media[^"]*)"/, `class="$1" data-media-url="${H(first.url)}"`) : '';
    const mediaHtml = !first ? ''
      : first.kind === 'image'
        ? mediaTag.replace('<img ', `<img onclick="event.stopPropagation();openItemLightbox('collection','${H(item.id)}','${H(first.url)}',0,null,this)" `)
        : `<div class="gallery-video-wrap" data-card-media data-no-card-open="true">
            ${mediaTag}
            <button class="icon-action-btn media-open-btn" type="button" title="${t('common.open')}" onclick="event.stopPropagation();openItemLightbox('collection','${H(item.id)}','${H(first.url)}',0,this.closest('.gallery-video-wrap')?.querySelector('video'))">⛶</button>
          </div>`;
    return `
    <div class="gallery-card animate-in liquid-glass-card rounded-2xl overflow-hidden" data-motion-card="${H(item.id)}" data-shared-type="collection" data-shared-id="${H(item.id)}" data-shared-source="shelf" onclick="if(isCardOpenBlocked(event))return;openEntityDetail('collection','${H(item.id)}',this)">
      <div class="gallery-img-wrap" data-card-media${first ? '' : ' data-missing-cover'}>
        ${mediaHtml}
        <div class="gallery-overlay"><div class="gallery-name" title="${H(item.name)}">${H(item.name)}</div><div class="gallery-price">${wrappedEur(item.totalPaid)}</div></div>
      </div>
    </div>`;
  }).join('');
  revealCards(grid);
  ensurePreviewVideoControls(grid);
  hydrateTelegramMedia(grid);
}

export function openLightbox(src, context = 'gallery') {
  if (!src) return;
  const overlay = document.getElementById('lightboxOverlay');
  if (context?.draft) overlay.setAttribute('data-draft-media', '');
  else overlay.removeAttribute?.('data-draft-media');
  const pose = interruptSharedTransition(overlay);
  if (!pose) interruptSharedTransition();
  lightboxDrag?.clear();
  lightboxPlayback.clear();
  const sourcePhoto = context?.sourcePhoto;
  const from = getMotionQuality() === 'full'
    ? pose || captureSharedActor(sourcePhoto, sourcePhoto, { clipped: true, photoOnly: true }) : null;
  const sourceVideo = context?.sourceVideo;
  const videoState = captureAppVideoState(sourceVideo) || context?.videoState || null;
  if (sourceVideo?.tagName === 'VIDEO') sourceVideo.pause();
  pauseAllVideosExcept();
  const items = getLightboxItems(src, context);
  const srcUrl = String(getMediaUrl(src) || src || '');
  const hasContextIndex = context && typeof context === 'object' && context.index !== null
    && typeof context.index !== 'undefined' && Number.isFinite(Number(context.index));
  const requestedIndex = hasContextIndex
    ? Number(context.index)
    : items.findIndex(item => item.url === srcUrl);
  const index = Math.max(0, Math.min(items.length - 1, requestedIndex < 0 ? 0 : requestedIndex));

  appState.lightboxItems = items;
  appState.lightboxPhotos = items.map(item => item.url);
  appState.lightboxIndex = index;
  appState.lightboxCurrentUrl = items[index]?.url || srcUrl;
  lightboxSharedOrigin = sourcePhoto?.tagName === 'IMG' ? { element: sourcePhoto, url: appState.lightboxCurrentUrl } : null;
  lightboxVideoOrigin = sourceVideo && videoState ? { video: sourceVideo, state: videoState,
    source: sourceVideo.currentSrc || sourceVideo.src, url: appState.lightboxCurrentUrl } : null;

  setLightboxMedia(items[index]?.media || items[index]?.url || src, '', {
    photo: from?.photo
  });

  hydrateTelegramMedia(overlay);
  setMotionVisible(overlay, true, {
    ...lightboxMotion,
    repeat: Boolean(from),
    transition: (surface, finish) => {
      if (!from) return false;
      const image = document.getElementById('lightboxImg');
      const target = captureSharedActor(image, image, { reference: from.photo, photoOnly: true });
      return playSharedTransition({ overlay: surface, from, to: target, onFinish: finish, allowNative: !pose });
    }
  });
  const lightboxVideo = overlay.querySelector('video');
  if (videoState && lightboxVideo) {
    applyVideoPlayback(lightboxVideo, videoState, () => isMotionVisible(overlay));
  }
  pushUiHistory('lightbox');
  document.removeEventListener('keydown', lightboxKeyHandler);
  document.addEventListener('keydown', lightboxKeyHandler);
  updateLightboxControls();
}

export function showLightboxPhoto() {
  lightboxDrag?.clear();
  interruptSharedTransition(document.getElementById('lightboxOverlay'));
  const items = appState.lightboxItems || [];
  const current = items[appState.lightboxIndex];
  setLightboxMedia(current?.media || current?.url || appState.lightboxPhotos?.[appState.lightboxIndex]);
  appState.lightboxCurrentUrl = current?.url || appState.lightboxCurrentUrl || '';
  updateLightboxControls();
}

export function lightboxNav(dir) {
  if (shouldIgnoreDuplicateNav(lastLightboxNavAt)) return;
  lastLightboxNavAt = performance.now();
  moveLightbox(dir);
}

function moveLightbox(dir, preview) {
  const items = appState.lightboxItems || [];
  if (items.length <= 1) return;
  const overlay = document.getElementById('lightboxOverlay');
  interruptSharedTransition(overlay);
  lightboxDrag?.clear();
  const video = overlay.querySelector('video:not([data-gif-like])');
  if (video) lightboxPlayback.set(appState.lightboxCurrentUrl, captureAppVideoState(video));

  appState.lightboxIndex =
    (appState.lightboxIndex + dir + items.length) % items.length;

  const current = items[appState.lightboxIndex];
  appState.lightboxCurrentUrl = current?.url || '';
  pauseAllVideosExcept();
  setLightboxMedia(current?.media || current?.url || '', '', { preview });
  const saved = lightboxPlayback.get(appState.lightboxCurrentUrl);
  const nextVideo = overlay.querySelector('video:not([data-gif-like])');
  if (saved && nextVideo) applyVideoPlayback(nextVideo, saved, () => isMotionVisible(overlay));
  updateLightboxControls();
}

export function lightboxKeyHandler(e) { if (e.key === 'ArrowRight') lightboxNav(1); if (e.key === 'ArrowLeft') lightboxNav(-1); if (e.key === 'Escape') closeLightbox(); }
export function closeLightbox() {
  const overlay = document.getElementById('lightboxOverlay');
  if (!isMotionVisible(overlay)) return;
  const pose = interruptSharedTransition(overlay);
  const source = lightboxSharedOrigin && lightboxSharedOrigin.url === appState.lightboxCurrentUrl
    ? lightboxSharedOrigin.element : null;
  const target = getMotionQuality() === 'full' && source
    ? captureSharedActor(source, source, { clipped: true, photoOnly: true }) : null;
  const image = document.getElementById('lightboxImg');
  const moved = lightboxDrag?.isMoved();
  const from = target && (pose || captureSharedActor(image, image, { reference: target.photo, photoOnly: true, clipped: moved }));
  lightboxDrag?.clear();
  const original = lightboxVideoOrigin;
  const activeVideo = overlay.querySelector('video');
  const returnedState = original && original.url === appState.lightboxCurrentUrl
    ? captureAppVideoState(activeVideo) || original.state : lightboxPlayback.get(original?.url) || original?.state;
  lightboxPlayback.clear();
  lightboxSharedOrigin = lightboxVideoOrigin = null;
  activeVideo?.pause();
  pauseAllVideosExcept();
  setMotionVisible(overlay, false, {
    ...lightboxMotion,
    transition: (surface, finish) => playSharedTransition({
      overlay: surface, from, to: target, closing: true, onFinish: finish, allowNative: !pose && !moved
    }),
    onHidden: () => {
      stopMedia(overlay, { resetSrc: true });
      if (activeVideo?.dataset.gifLike === 'true') {
        activeVideo.removeAttribute('src');
        activeVideo.load();
      }
      if (original && returnedState) applyVideoPlayback(original.video, returnedState, () =>
        !isMotionVisible(overlay) && (original.video.currentSrc || original.video.src) === original.source &&
        Boolean(original.video.getClientRects().length));
    }
  });
  if (appState.historyLayer === 'lightbox') appState.historyLayer = null;
  appState.lightboxItems = [];
  appState.lightboxPhotos = [];
  appState.lightboxCurrentUrl = '';
  document.removeEventListener('keydown', lightboxKeyHandler);
}

export function initInteractiveGestures() {
  detailDrag = bindDetailDrag(document.getElementById('modalOverlay'), closeEntityDetail);
  lightboxDrag = bindLightboxDrag(document.getElementById('lightboxOverlay'), dir => {
    const next = appState.lightboxItems?.[appState.lightboxIndex + dir];
    if (!next) return null;
    const kind = next.kind || getMediaKind(next.media || next.url);
    const poster = next.media?.thumbnailUrl || next.media?.thumbnail || next.media?.poster;
    return { src: kind === 'image' ? next.url : getImageUrl(poster) };
  }, moveLightbox);
  initPointerGestures([detailDrag, lightboxDrag]);
}

const MONTH_NAMES = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const MONTH_ROOTS = ['январ', 'феврал', 'март', 'апрел', 'май', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
export function changeCalendarYear(delta) { appState.currentCalendarYear += delta; renderCalendar(); }
export function parseReleaseDate(dateStr) {
  if (!dateStr) return null; const d = dateStr.toLowerCase(); const mIdx = MONTH_ROOTS.findIndex(m => d.includes(m)); const yearMatch = d.match(/\d{4}/); const year = yearMatch ? parseInt(yearMatch[0]) : null;
  if (mIdx !== -1 && year) return { month: mIdx, year: year }; return null;
}
export function renderCalendar() {
  const calendarGrid = document.getElementById('calendarGrid');
  if (!calendarGrid) return;
  const yearDisplay = document.getElementById('calendarYearDisplay');
  if (yearDisplay) yearDisplay.textContent = appState.currentCalendarYear;
  const now = new Date(); const currentMonth = now.getMonth(); const currentYear = now.getFullYear();
  const allItems = [...getActiveCollectionItems(state.items).map(i => ({ ...i, _type: 'collection' })), ...(state.wishlist || []).map(w => ({ ...w, _type: 'wishlist' }))];
  const yearItems = allItems.filter(item => { const parsed = parseReleaseDate(item.releaseDate); return parsed && parsed.year === appState.currentCalendarYear; });
  let html = '';
  for (let m = 0; m < 12; m++) {
    const itemsInMonth = yearItems.filter(item => parseReleaseDate(item.releaseDate).month === m);
    let classes = 'calendar-month';
    if (appState.currentCalendarYear === currentYear && m === currentMonth) classes += ' current';
    else if (appState.currentCalendarYear < currentYear || (appState.currentCalendarYear === currentYear && m < currentMonth)) classes += ' past';
    const cards = itemsInMonth.map(item => {
      const first = mediaEntriesOf(item)[0];
      const cover = itemCoverMedia(item);
      const thumbnail = first?.kind === 'image' ? renderClickableMedia(cover, 'figure-img', item.name, item.id)
        : renderMediaTag(cover, 'figure-img', item.name);
      return `<div class="calendar-item" data-shared-type="${item._type}" data-shared-id="${H(item.id)}" data-shared-source="calendar" onclick="if(isCardOpenBlocked(event))return;openEntityDetail('${item._type}','${H(item.id)}',this)">
        <div class="figure-img" data-card-media${thumbnail ? '' : ' data-missing-cover aria-hidden="true"'}>${thumbnail}</div>
        <div class="calendar-item-info"><div class="calendar-item-name">${H(item.name)}</div><div class="calendar-item-type">${item._type === 'collection' ? '📦 В коллекции/Предзаказ' : '⭐ Вишлист'}</div></div>
      </div>`;
    });
    html += `<div class="${classes}"><div class="month-name"><span>${MONTH_NAMES[m]}</span><span style="font-size:12px;color:var(--muted);font-weight:normal;">${itemsInMonth.length ? itemsInMonth.length + ' шт.' : ''}</span></div><div class="month-items">${cards.join('') || '<div style="font-size:12px;color:var(--muted);text-align:center;padding:14px 0;">Нет релизов</div>'}</div></div>`;
  }
  document.getElementById('calendarGrid').innerHTML = html;
}

function waitForTampermonkeyForm(ms = 50) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function installTampermonkeyScript() {
  window.open(TAMPERMONKEY_SCRIPT_URL, '_blank', 'noopener,noreferrer');
}

export async function getTampermonkeyScript() {
  const urls = [TAMPERMONKEY_SCRIPT_LOCAL_URL, TAMPERMONKEY_SCRIPT_URL, TAMPERMONKEY_SCRIPT_RAW_URL];

  for (const url of urls) {
    try {
      const response = await fetch(url, { cache: 'no-store' });
      if (response.ok) return await response.text();
    } catch (err) {
      console.warn('[Tampermonkey install] fetch failed:', url, err);
    }
  }

  return TAMPERMONKEY_SCRIPT_FALLBACK;
}

export async function downloadTampermonkeyScript() {
  const code = await getTampermonkeyScript();
  const blob = new Blob([code], { type: 'application/javascript;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = 'figure-tracker-universal-importer.user.js';
  document.body.appendChild(a);
  a.click();
  a.remove();

  URL.revokeObjectURL(url);
}

export async function copyTampermonkeyScript() {
  try {
    const code = await getTampermonkeyScript();
    await navigator.clipboard.writeText(code);
    toast('Код userscript скопирован');
  } catch (err) {
    console.warn('[Tampermonkey install] copy failed:', err);
    toast('Не удалось скопировать код userscript');
  }
}

async function ensureTampermonkeyFormOpen(target = 'main') {
  const fieldId = target === 'wish' ? 'wName' : 'fName';
  const overlayId = target === 'wish' ? 'wishFormOverlay' : 'formOverlay';
  const overlay = document.getElementById(overlayId);
  const isOpen = !overlay || isMotionVisible(overlay);
  if (document.getElementById(fieldId) && isOpen) return true;

  const opener = target === 'wish' ? window.openWishForm : window.openForm;
  if (typeof opener === 'function') {
    opener();
    await waitForTampermonkeyForm();
  }

  return Boolean(document.getElementById(fieldId));
}

function setValueIfExists(id, value) {
  const el = document.getElementById(id);
  if (!el) {
    console.warn('[Tampermonkey import] field not found:', id);
    return false;
  }
  el.value = value ?? '';
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  console.log('[Tampermonkey import] set', id, '=>', el.value);
  return true;
}

async function grabFromTampermonkeyLegacy(target = 'main') {
  try {
    const text = await navigator.clipboard.readText();

    if (!text || !text.trim()) {
      toast?.('\u0411\u0443\u0444\u0435\u0440 \u043E\u0431\u043C\u0435\u043D\u0430 \u043F\u0443\u0441\u0442');
      return null;
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch {
      toast?.('\u0412 \u0431\u0443\u0444\u0435\u0440\u0435 \u043D\u0435\u0442 JSON \u0434\u0430\u043D\u043D\u044B\u0445 \u0442\u043E\u0432\u0430\u0440\u0430');
      return null;
    }

    const item = Array.isArray(data.items) ? data.items[0] : data;

    if (!item || typeof item !== 'object') {
      toast?.('\u0424\u043E\u0440\u043C\u0430\u0442 \u0434\u0430\u043D\u043D\u044B\u0445 \u0442\u043E\u0432\u0430\u0440\u0430 \u043D\u0435 \u0440\u0430\u0441\u043F\u043E\u0437\u043D\u0430\u043D');
      return null;
    }

    const name = item.name || '';
    const price = item.price || '';
    const maker = item.maker || item.brand || '';
    const store = item.store || item.shop || data.sourceName || '';
    const img = item.imageUrl || item.img || '';
    const url = item.sourceUrl || item.url || '';
    const month = item.month || '';
    const year = item.year || '';

    await ensureTampermonkeyFormOpen(target);

    if (target === 'wish') {
      const didFill = [
        setValueIfExists('wName', name),
        setValueIfExists('wStore', store),
        setValueIfExists('wPrice', price),
        setValueIfExists('wMaker', maker),
        addImportedMedia('wishMedia', img),
        setValueIfExists('wDate', item.releaseDate || [month, year].filter(Boolean).join(' ')),
        setValueIfExists('wShopUrl', url)
      ].some(Boolean);
      if (!didFill) {
        toast?.('\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043E\u0442\u043A\u0440\u043E\u0439 \u0444\u043E\u0440\u043C\u0443 wishlist');
        return null;
      }
      toast?.('\u0414\u0430\u043D\u043D\u044B\u0435 \u0432\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u044B \u0432 wishlist');
      return item;
    }

    const didFill = [
      setValueIfExists('fName', name),
      setValueIfExists('fStore', store),
      setValueIfExists('fPrice', price),
      setValueIfExists('fMaker', maker),
      addImportedMedia('figureMedia', img),
      setValueIfExists('fDateMonth', month),
      setValueIfExists('fDateYear', year),
      setValueIfExists('fShopUrl', url)
    ].some(Boolean);

    if (!didFill) {
      toast?.('\u0421\u043D\u0430\u0447\u0430\u043B\u0430 \u043E\u0442\u043A\u0440\u043E\u0439 \u0444\u043E\u0440\u043C\u0443 \u0434\u043E\u0431\u0430\u0432\u043B\u0435\u043D\u0438\u044F \u0437\u0430\u043A\u0430\u0437\u0430');
      return null;
    }

    if (typeof updateEurPreview === 'function') {
      updateEurPreview();
    }

    toast?.('\u0414\u0430\u043D\u043D\u044B\u0435 \u0442\u043E\u0432\u0430\u0440\u0430 \u0432\u0441\u0442\u0430\u0432\u043B\u0435\u043D\u044B');
    return item;
  } catch (err) {
    console.error('[grabFromTampermonkeyLegacy]', err);

    if (err?.name === 'NotAllowedError') {
      toast?.('\u0411\u0440\u0430\u0443\u0437\u0435\u0440 \u043D\u0435 \u0434\u0430\u043B \u0434\u043E\u0441\u0442\u0443\u043F \u043A \u0431\u0443\u0444\u0435\u0440\u0443 \u043E\u0431\u043C\u0435\u043D\u0430');
      return null;
    }

    toast?.('\u041D\u0435 \u0443\u0434\u0430\u043B\u043E\u0441\u044C \u0432\u0441\u0442\u0430\u0432\u0438\u0442\u044C \u0434\u0430\u043D\u043D\u044B\u0435 \u0438\u0437 \u0431\u0443\u0444\u0435\u0440\u0430');
    return null;
  }
}

export async function grabFromTampermonkey(target = 'main') {
  try {
    const result = await grabFromClipboard(target, {
      toast,
      updateEurPreview
    });
    if (result) return result;
    console.warn('[grabFromTampermonkey] new importer returned no item, trying legacy fallback');
    return await grabFromTampermonkeyLegacy(target);
  } catch (err) {
    console.warn('[grabFromTampermonkey] new importer failed, trying legacy fallback', err);
    return await grabFromTampermonkeyLegacy(target);
  }
}

export function autofillFromLink(target = 'main') {
  return grabFromTampermonkey(target);
}

export async function debugTampermonkeyImport(target = 'main') {
  console.log('[Tampermonkey debug] target:', target);
  console.log('[Tampermonkey debug] typeof window.grabFromTampermonkey:', typeof window.grabFromTampermonkey);
  try {
    const text = await navigator.clipboard.readText();
    console.log('[Tampermonkey debug] clipboard text:', text);
  } catch (err) {
    console.warn('[Tampermonkey debug] clipboard read failed:', err);
  }
  return grabFromTampermonkey(target);
}


export function toggleFilters(force) {
  const panel = document.getElementById('workspaceFilters');
  const btn = document.getElementById('filterToggle');
  if (!panel || !btn) return;
  const shouldOpen = typeof force === 'boolean' ? force : !isMotionVisible(panel);
  if (shouldOpen) {
    hideGlobalSearchResults();
    closeDockMore();
    pushUiHistory('menu');
  }
  else if (appState.historyLayer === 'menu') appState.historyLayer = null;
  btn.setAttribute('aria-expanded', String(shouldOpen));
  setMotionVisible(panel, shouldOpen, { hide: 'hidden', preset: 'menu', focus: '.filter-heading button' });
}

export function closeFilters() {
  toggleFilters(false);
}

export function closeWorkspacePopup() {
  if (closeDockMore()) return true;
  if (!isMotionVisible(document.getElementById('workspaceFilters'))) return false;
  closeFilters();
  return true;
}

export function hideStandalonePanes() {
  ['galleryPane', 'calendarPane', 'analyticsPane', 'shelfPane', 'settingsPane'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
}

export function switchTab(tabId = 'collection', { animate = true } = {}) {
  if (tabId !== 'settings') stopEventThemePreview();
  const tab = String(tabId || 'collection').replace(/^view-/, '');
  try { localStorage.setItem('activeTab', tab); localStorage.setItem('currentTab', tab); } catch (e) {}
  const previousTab = appState.currentTab;
  if (previousTab !== tab && appState.selectedOrder && [previousTab, tab].includes('cancelled')) discardOrderScreen();
  const collection = document.getElementById('view-collection');
  if (previousTab === 'collection' && tab !== previousTab && collection) interruptSharedTransition(collection);
  if (STANDALONE_TABS.has(tab) && previousTab !== tab && !appState.standaloneTabHistory) {
    pushUiHistory('tab');
    appState.standaloneTabHistory = true;
  }
  if (tab === 'collection') appState.standaloneTabHistory = false;
  if (previousTab === 'gallery' && tab !== 'gallery') {
    cleanupGalleryAutoSlider();
    stopMedia(document.getElementById('galleryPane'), { resetSrc: false });
  }
  stopMedia(document.getElementById('modalOverlay'), { resetSrc: true });
  stopMedia(document.getElementById('lightboxOverlay'), { resetSrc: true });
  appState.currentTab = tab;
  closeFilters();
  closeDockMore();

  const tabs = [...document.querySelectorAll('.nav-tab')];
  tabs.forEach(t => {
    const isActive = t.dataset.tab === tab;
    t.classList.toggle('active', isActive);
    if (isActive) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  syncMobileCollectionView();
  syncLiquidNavigation({ immediate: !animate });

  const panes = [...document.querySelectorAll('.view-pane')];
  const targetId = panes.find(section => section.id === tab)?.id || `view-${tab}`;
  const direction = tabs.findIndex(t => t.dataset.tab === tab) - tabs.findIndex(t => t.dataset.tab === previousTab);
  switchMotionPane(panes, targetId, `view-${previousTab}`, animate, direction);

  // Ensure #detailPane inside #view-collection is not forcefully hidden
  const detailPane = document.getElementById('detailPane');
  if (detailPane) {
    detailPane.style.display = 'flex';
  }

  // Ensure active tab's inner pane is visible if previously hidden
  const innerPane = document.getElementById(`${tab}Pane`);
  if (innerPane && innerPane.style.display === 'none') {
    innerPane.style.display = innerPane.classList.contains('flex') ? 'flex' : 'block';
  }

  if (tab === 'collection') {
    syncMobileCollectionView();
    render();
    checkReleaseReminders();
    updateBanner(false);
    return;
  }

  if (tab === 'wishlist') {
    renderWishlist();
    updateBanner(false);
    return;
  }

  updateBanner(false);
  if (tab === 'gallery') renderGallery();
  if (tab === 'calendar') renderCalendar();
  if (tab === 'analytics') renderAnalytics();
  if (tab === 'shelf') renderShelf();
  if (tab === 'cancelled') renderCancelledOrders();
  if (tab === 'settings') loadSettings();
}

export function goHome() {
  if (appState.currentTab === 'collection' && appState.selectedOrder) {
    backToOrders();
    return;
  }
  appState.selectedOrder = null;
  switchTab('collection');
}

function renderCurrentEntitySection(type = 'collection') {
  const tab = appState.currentTab;
  if (tab === 'calendar') renderCalendar();
  else if (type !== 'wishlist' && tab === 'gallery') renderGallery();
  else if (type !== 'wishlist' && tab === 'shelf') renderShelf();
}

export function render() {
  refreshEventTheme();
  refreshProductBackground();
  ensureSearchIndexes();
  syncGlobalTags();
  syncGlobalSearchInput();
  applyUiDensity();
  const sortEl = document.getElementById('sortSelect');
  if (sortEl && state.sort && sortEl.value !== state.sort) {
    sortEl.value = state.sort;
  }
  const orders = getOrders();
  const stores = [...new Set(orders.map(o => o.store).filter(Boolean))].sort();
  const regions = [...new Set(orders.flatMap(o => o.items.map(i => i.region)).filter(Boolean))].sort();
  const storeEl = document.getElementById('filterStore'); const regionEl = document.getElementById('filterRegion');
  if (storeEl) { const sv = storeEl.value; storeEl.innerHTML = `<option value="">${t('common.allStores')}</option>` + stores.map(s => `<option value="${H(s)}"${s === sv ? ' selected' : ''}>${H(s)}</option>`).join(''); }
  if (regionEl) { const rv = regionEl.value; regionEl.innerHTML = `<option value="">${t('common.allRegions')}</option>` + regions.map(r => `<option value="${H(r)}"${r === rv ? ' selected' : ''}>${H(r)}</option>`).join(''); }
  renderSidebar();
  renderSidebarTags();
  renderDetail();
  updateWishlistBadge();
  if (appState.currentTab === 'wishlist') renderWishlist();
  renderCancelledOrders();
  updateWishlistBadge();
  applyI18n();
  syncMobileCollectionView();
  hydrateTelegramMedia(document);
  ensurePreviewVideoControls(document);
}

// Background Particles
export function initParticles() {
  const canvas = document.getElementById('particles');
  if (!canvas || appState.particlesInitialized) return;
  appState.particlesInitialized = true;
  let ctx;
  let frame = 0;
  let W = 0, H = 0, particles = [];

  function randomColor() {
    const colors = ['rgba(103,232,249,', 'rgba(74,222,128,', 'rgba(167,139,250,'];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  function createParticle() {
    return {
      x: Math.random() * W,
      y: Math.random() * H,
      r: Math.random() * 1.8 + 0.4,
      dx: (Math.random() - 0.5) * 0.35,
      dy: (Math.random() - 0.5) * 0.35,
      color: randomColor(),
      alpha: Math.random() * 0.45 + 0.08,
      pulse: Math.random() * Math.PI * 2,
      pulseSpeed: 0.01 + Math.random() * 0.02
    };
  }

  function resize() {
    if (W === window.innerWidth && H === window.innerHeight) return;
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
    const count = window.innerWidth <= 768 ? 28 : 70;
    particles = Array.from({ length: count }, createParticle);
  }

  function draw() {
    frame = 0;
    if (!canvas.isConnected || document.hidden || getMotionQuality() !== 'full') return;
    ctx.clearRect(0, 0, W, H);
    for (const p of particles) {
      p.pulse += p.pulseSpeed;
      const a = p.alpha * (0.7 + 0.3 * Math.sin(p.pulse));
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = p.color + a + ')';
      ctx.fill();
      p.x += p.dx;
      p.y += p.dy;
      if (p.x < 0) p.x = W;
      if (p.x > W) p.x = 0;
      if (p.y < 0) p.y = H;
      if (p.y > H) p.y = 0;
    }
    frame = requestAnimationFrame(draw);
  }

  function syncParticles() {
    const visible = getMotionQuality() === 'full' && !document.hidden &&
      canvas.getClientRects().length && getComputedStyle(canvas).visibility === 'visible';
    if (!visible) {
      cancelAnimationFrame(frame);
      frame = 0;
      return;
    }
    ctx ||= canvas.getContext('2d');
    if (!ctx) return;
    resize();
    if (!frame) frame = requestAnimationFrame(draw);
  }

  if (typeof ResizeObserver === 'function') new ResizeObserver(syncParticles).observe(canvas);
  window.addEventListener('resize', syncParticles, { passive: true });
  document.addEventListener('visibilitychange', syncParticles);
  onMotionChange(syncParticles);
  syncParticles();
}

if (typeof window !== 'undefined') {
  window.saveForm = saveForm;
  window.saveItem = saveItem;
  window.openForm = openForm;
  window.closeForm = closeForm;
  window.saveWish = saveWish;
  window.openWishForm = openWishForm;
  window.closeWishForm = closeWishForm;
  window.closeModal = closeModal;
  window.editCurrentModalItem = editCurrentModalItem;
  window.deleteCurrentModalItem = deleteCurrentModalItem;
  window.markItemReceived = markItemReceived;
  window.moveItemPrompt = moveItemPrompt;
  window.changeModalImg = changeModalImg;
  window.openLightboxFromDetail = openLightboxFromDetail;
  window.syncWithGoogleDrive = syncWithGoogleDrive;
  window.openEntityDetail = openEntityDetail;
  window.openWishModal = openWishModal;
  window.saveSettings = saveSettings;
  window.renderAll = renderAll;
  window.closeLightbox = closeLightbox;
  window.lightboxNav = lightboxNav;
  window.hydrateTelegramMedia = hydrateTelegramMedia;
  window.togglePreviewVideoSound = togglePreviewVideoSound;
  window.togglePreviewVideo = togglePreviewVideo;
  window.toggleAppVideoPlay = toggleAppVideoPlay;
  window.toggleAppVideoMute = toggleAppVideoMute;
  window.ensurePreviewVideoControls = ensurePreviewVideoControls;
  window.isCardOpenBlocked = isCardOpenBlocked;
}
