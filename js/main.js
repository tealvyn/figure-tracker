// js/main.js
import { state, appState, loadState, persist } from './state.js';
import * as UI from './ui.js';
import * as API from './api.js';
import { applyI18n, initLanguageControls } from './i18n.js';
import { bindStaticControls } from './events.js';
import { bindCatalogSearch } from './catalog-search.js';
import { initMarketTracking, renderMarketCenter } from './market-tracking.js';
import { bindImportFileInput } from './data-portability.js';
import { mediaManager } from './media-manager.js';
import { initEventThemes } from './event-themes.js';
import { initCommandPalette, openCommandPalette, closeCommandPalette, toggleCommandPalette } from './command-palette.js';
import { initGlassGlare } from './glass-glare.js';
import { initAppBackground } from './app-background.js';
import { initMotion } from './animations.js';
import { initLiquidNavigation } from './liquid-glass.js';
import { initSpatialNavigation } from './spatial-navigation.js';
import { initGlassOptics } from './glass-optics.js';
import { initSharedTransitions } from './shared-transitions.js';

// Keep inline handlers from index.html working.
Object.assign(window, UI);
Object.assign(window, API);
window.debugTampermonkeyImport = UI.debugTampermonkeyImport;

// Explicit exports for inline handlers
window.saveForm = UI.saveForm;
window.saveItem = UI.saveItem;
window.openForm = UI.openForm;
window.closeForm = UI.closeForm;
window.saveWish = UI.saveWish;
window.openWishForm = UI.openWishForm;
window.closeWishForm = UI.closeWishForm;
window.closeModal = UI.closeModal;
window.editCurrentModalItem = UI.editCurrentModalItem;
window.deleteCurrentModalItem = UI.deleteCurrentModalItem;
window.markItemReceived = UI.markItemReceived;
window.moveItemPrompt = UI.moveItemPrompt;
window.changeModalImg = UI.changeModalImg;
window.openLightboxFromDetail = UI.openLightboxFromDetail;
window.syncWithGoogleDrive = UI.syncWithGoogleDrive;
window.grabFromTampermonkey = UI.grabFromTampermonkey;
window.changeCalendarYear = UI.changeCalendarYear;
window.lightboxNav = UI.lightboxNav;
window.closeLightbox = UI.closeLightbox;
window.goHome = UI.goHome;
window.saveSettings = UI.saveSettings;
window.renderAll = UI.renderAll;

window.togglePreviewVideo = UI.togglePreviewVideo;
window.togglePreviewVideoSound = UI.togglePreviewVideoSound;
window.toggleAppVideoPlay = UI.toggleAppVideoPlay;
window.toggleAppVideoMute = UI.toggleAppVideoMute;
window.ensurePreviewVideoControls = UI.ensurePreviewVideoControls;
window.hydrateTelegramMedia = UI.hydrateTelegramMedia;
window.isCardOpenBlocked = UI.isCardOpenBlocked;
window.syncPreviewVideoToggle = UI.syncPreviewVideoToggle;
window.stopMediaEvent = UI.stopMediaEvent;
window.applyGlassStyle = UI.applyGlassStyle;
window.toggleGlassStyle = UI.toggleGlassStyle;
window.setGlassStyle = UI.applyGlassStyle;
window.applyUiDensity = UI.applyUiDensity;
window.applyUiTheme = UI.applyUiTheme;

window.openCommandPalette = openCommandPalette;
window.closeCommandPalette = closeCommandPalette;
window.toggleCommandPalette = toggleCommandPalette;

window.state = state;
window.appState = appState;

API.configureApiCallbacks({
  render: UI.render,
  showRatesBadge: UI.showRatesBadge,
  updateEurPreview: UI.updateEurPreview
});

document.addEventListener('DOMContentLoaded', () => {
  loadState();
  initMotion();
  initSharedTransitions();
  initAppBackground();
  initGlassOptics();
  const savedGlass = localStorage.getItem('glass_style') || state.settings?.glassStyle || 'frosted';
  UI.applyGlassStyle(savedGlass);
  const density = state.settings?.density || 'compact';
  const theme = state.settings?.theme || 'dark';
  document.body.setAttribute('data-density', density);
  UI.applyUiDensity(density);
  UI.applyUiTheme(theme);
  initSpatialNavigation();
  initLiquidNavigation();
  bindStaticControls();
  bindCatalogSearch(UI.startCatalogResult);
  initMarketTracking({ openDetail: UI.openEntityDetail, toast: UI.toast });
  UI.initInteractiveGestures();
  mediaManager('figureMedia');
  mediaManager('wishMedia');
  initEventThemes();
  bindImportFileInput(document.getElementById('importFile'), {
    state,
    appState,
    persist,
    render: UI.render,
    createLocalBackup: UI.createLocalBackup,
    toast: UI.toast,
    refreshRates: () => { state.ratesAt ? UI.showRatesBadge() : API.fetchRates(); }
  });
  initLanguageControls();
  UI.bindItemDraftAutosave();
  const initialTab = localStorage.getItem('activeTab') || localStorage.getItem('currentTab') || 'collection';
  UI.switchTab(initialTab, { animate: false });
  UI.initPreviewVideoControlsObserver();
  UI.checkReleaseReminders();
  UI.initParticles();
  initCommandPalette();
  initGlassGlare();
  bindCommandPaletteTriggers();
  UI.updateBanner(true);
  requestAnimationFrame(() => {
    API.fetchRates?.().catch(error => console.warn('[startup fetchRates]', error));
  });
  setInterval(() => {
    UI.checkReleaseReminders();
    renderMarketCenter({ onlyIfChanged: true });
    UI.updateBanner(true);
  }, 30000);
});

function bindCommandPaletteTriggers() {
  const globalSearchInput = document.getElementById('globalSearchInput');
  if (globalSearchInput) {
    globalSearchInput.addEventListener('click', (e) => {
      if (e.altKey || (e.ctrlKey && e.code === 'Space') || e.ctrlKey || e.metaKey) {
        e.preventDefault();
        openCommandPalette();
      }
    });

    const searchKbd = globalSearchInput.parentElement?.querySelector('kbd');
    if (searchKbd) {
      searchKbd.addEventListener('click', (e) => {
        e.stopPropagation();
        openCommandPalette();
      });
    }
  }
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(err => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

window.addEventListener('fct:language-change', () => {
  UI.render();
  UI.renderWishlist();
  UI.renderGallery();
  UI.renderShelf();
  applyI18n();
});
