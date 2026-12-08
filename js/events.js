// js/events.js
import { state, appState, schedulePersist } from './state.js';
import * as UI from './ui.js';
import * as API from './api.js';
import { getOrders } from './ui.js';
import { isMotionVisible, setMotionVisible } from './animations.js';
import { wasRubberBandTouch } from './rubber-band.js';

const debounce = (fn, delay = 120) => {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
};

export function bindStaticControls() {
  UI.bindHistoryBackHandling();
  window.addEventListener('resize', UI.updateGalleryColumns, { passive: true });
  const markThumbnail = event => {
    const media = event.target;
    const preview = media.tagName === 'VIDEO' ? media.closest('.media-video-preview') || media : media;
    if (!['IMG', 'VIDEO'].includes(media.tagName) || !preview.parentElement?.hasAttribute('data-card-media')) return;
    const failed = event.type === 'error';
    if (!failed && preview.hasAttribute('data-thumbnail-error')) media.style.removeProperty('opacity');
    preview.toggleAttribute('data-thumbnail-error', failed);
    preview.toggleAttribute('data-thumbnail-ready', !failed);
  };
  document.addEventListener('error', markThumbnail, true);
  document.addEventListener('load', markThumbnail, true);
  document.addEventListener('loadedmetadata', markThumbnail, true);
  document.getElementById('cancelledSearch')?.addEventListener('input', () => UI.scheduleRender('cancelled', UI.renderCancelledOrders));
  for (const id of ['archiveStore', 'archiveSort']) document.getElementById(id)?.addEventListener('change', UI.renderCancelledOrders);
  document.addEventListener('click', event => {
    const button = event.target.closest('[data-cancel-order], [data-restore-order], [data-archive-kind], [data-correct-receipt], [data-delete-archived-order]');
    if (!button) return;
    event.stopPropagation();
    if (button.hasAttribute('data-cancel-order')) UI.cancelOrder(button.dataset.cancelOrder);
    else if (button.hasAttribute('data-restore-order')) UI.restoreCancelledOrder(button.dataset.restoreOrder);
    else if (button.hasAttribute('data-archive-kind')) UI.selectArchiveKind(button.dataset.archiveKind);
    else if (button.hasAttribute('data-correct-receipt')) {
      UI.correctOrderReceipt(button.dataset.correctReceipt, document.getElementById('receiptCorrectionStatus')?.value || 'В пути');
    } else UI.deleteArchivedOrder(button.dataset.deleteArchivedOrder);
  });

  // Global delegated click handling for video controls (Play, Mute, Toggle, Sound)
  document.addEventListener('click', (e) => {
    const videoBtn = e.target.closest('.media-video-toggle, .media-video-sound, .app-video-play, .app-video-mute');
    if (!videoBtn) return;

    e.stopPropagation();
    e.preventDefault();

    if (e._handledByVideo) return;
    e._handledByVideo = true;

    if (videoBtn.matches('.media-video-toggle')) {
      UI.togglePreviewVideo(e);
    } else if (videoBtn.matches('.media-video-sound')) {
      UI.togglePreviewVideoSound(e);
    } else if (videoBtn.matches('.app-video-play')) {
      const videoId = videoBtn.dataset.videoId || videoBtn.closest('.app-video-wrap')?.querySelector('video')?.id;
      if (videoId) UI.toggleAppVideoPlay(e, videoId);
    } else if (videoBtn.matches('.app-video-mute')) {
      const videoId = videoBtn.dataset.videoId || videoBtn.closest('.app-video-wrap')?.querySelector('video')?.id;
      if (videoId) UI.toggleAppVideoMute(e, videoId);
    }
  });

  // Prevent pointerdown / mousedown / touchstart from opening cards or triggering swipes on video controls
  ['pointerdown', 'mousedown', 'touchstart'].forEach(evtName => {
    document.addEventListener(evtName, (e) => {
      const videoBtn = e.target.closest('.media-video-toggle, .media-video-sound, .app-video-play, .app-video-mute, .media-video-preview, .app-video-wrap');
      if (videoBtn) {
        e.stopPropagation();
      }
    }, { passive: true });
  });

  const handleTabClick = (e) => {
    const tab = e.target.closest('.nav-tab')?.dataset.tab;
    if (!tab) return;
    UI.switchTab(tab);
  };

  document.getElementById('mainTabs')?.addEventListener('click', handleTabClick);
  document.getElementById('dockExtra')?.addEventListener('click', event => {
    if (event.currentTarget.hasAttribute('data-mobile-popover')) handleTabClick(event);
  });
  document.getElementById('catalogDesktopOpen')?.addEventListener('click', () => UI.switchTab('catalog'));
  document.getElementById('marketCenterOpen')?.addEventListener('click', () => UI.switchTab('market'));
  document.getElementById('spendingPlanYear')?.addEventListener('change', UI.renderAnalytics);
  document.getElementById('addItemBtn')?.addEventListener('click', () => {
    if (appState.currentTab === 'wishlist') { UI.openWishForm(); return; }
    if (appState.currentTab === 'collection' && appState.selectedOrder) {
      const order = UI.getOrders().find(item => item.orderNumber === appState.selectedOrder);
      if (order) { UI.addToOrder(order.orderNumber, order.orderName, order.store || '', order.region); return; }
    }
    UI.clearForm();
    UI.openForm();
  });

  document.getElementById('importBtn')?.addEventListener('click', () => {
    document.getElementById('importFile')?.click();
  });

  document.getElementById('exportBtn')?.addEventListener('click', UI.exportData);
  document.getElementById('backupBtn')?.addEventListener('click', () => API.backupToDrive(false));
  const dataMenu = document.getElementById('headerDataMenu');
  const dataActions = document.getElementById('headerDataActions');
  const dataMenuScope = dataMenu?.parentElement;
  const dataMenuTrigger = dataMenu?.querySelector('summary');
  const syncDataMenu = () => {
    if (!dataMenu.open && dataActions?.contains(document.activeElement)) dataMenuTrigger?.focus();
    setMotionVisible(dataActions, dataMenu.open, { hide: 'hidden', preset: 'menu', anchor: dataMenuTrigger });
  };
  const setDataMenuOpen = open => {
    if (dataMenu.open === open) return;
    dataMenu.open = open;
    syncDataMenu();
  };
  dataMenu?.addEventListener('toggle', syncDataMenu);
  dataMenuTrigger?.addEventListener('click', event => {
    event.preventDefault();
    setDataMenuOpen(!dataMenu.open);
  });
  document.addEventListener('click', event => {
    if (dataMenu?.open && (!dataMenuScope.contains(event.target) || event.target.closest('button'))) {
      setDataMenuOpen(false);
    }
  });
  dataMenuScope?.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !dataMenu.open) return;
    event.preventDefault();
    event.stopPropagation();
    setDataMenuOpen(false);
    dataMenuTrigger?.focus();
  });

  document.getElementById('filterToggle')?.addEventListener('click', (e) => {
    e.stopPropagation();
    UI.toggleFilters();
  });

  const globalSearchInput = document.getElementById('globalSearchInput');
  globalSearchInput?.addEventListener('input', debounce(e => {
    UI.setGlobalSearch(e.target.value);
  }, 150));
  globalSearchInput?.addEventListener('focus', UI.renderGlobalSearchResults);
  globalSearchInput?.addEventListener('keydown', UI.handleGlobalSearchKeydown);

  document.getElementById('globalSearchResults')?.addEventListener('click', e => {
    const result = e.target.closest('.global-search-result');
    if (!result) return;
    UI.openGlobalSearchResult(result.dataset.resultIndex || 0, result);
  });

  const sidebarSearchInput = document.getElementById('searchInput');
  sidebarSearchInput?.addEventListener('input', debounce(() => {
    UI.updateSuggestions();
    UI.scheduleRender('main', UI.render);
  }, 150));

  document.addEventListener('click', e => {
    if (e.target.closest('#searchInput, #searchSuggestions')) return;
    UI.hideSidebarSuggestions();
  });

  document.addEventListener('click', e => {
    if (e.target.closest('.global-search, #globalSearchResults')) return;
    UI.hideGlobalSearchResults();
  });

  document.addEventListener('click', (e) => {
    if (e.target.closest('#filterToggle, #workspaceFilters')) return;
    UI.closeFilters();
  });

  document.getElementById('wishPriorityFilter')?.addEventListener('change', () => UI.scheduleRender('wishlist', UI.renderWishlist));
  document.getElementById('shelfSort')?.addEventListener('change', () => UI.scheduleRender('shelf', UI.renderShelf));

  document.getElementById('fOrder')?.addEventListener('input', function () {
    const val = this.value.trim();
    const found = getOrders().find(o => o.orderNumber === val);
    if (found) {
      document.getElementById('fOrderName').value = found.orderName;
      document.getElementById('fStore').value = found.store || '';
      document.getElementById('fRegion').value = found.items[0]?.region || 'Япония';
    }
  });

  document.getElementById('fTags')?.addEventListener('input', UI.renderTagSuggestions);
  document.getElementById('wTags')?.addEventListener('input', UI.renderTagSuggestions);
  document.getElementById('sortSelect')?.addEventListener('change', (e) => {
    state.sort = e.target.value;
    appState.sort = e.target.value;
    schedulePersist();
    UI.scheduleRender('main', UI.render);
  });
  document.getElementById('filterStore')?.addEventListener('change', () => { UI.scheduleRender('main', UI.render); UI.closeFilters(); });
  document.getElementById('filterRegion')?.addEventListener('change', () => {
    UI.scheduleRender('main', UI.render);
    UI.closeFilters();
  });
  document.getElementById('showHiddenToggle')?.addEventListener('change', () => {
    UI.scheduleRender('main', UI.render);
  });

  document.getElementById('statusFilters')?.addEventListener('click', e => {
    const chip = e.target.closest('.chip');
    if (!chip) return;
    document.querySelectorAll('#statusFilters .chip').forEach(c => c.classList.remove('active'));
    chip.classList.add('active');
    const val = chip.dataset.filter;
    appState.filterStatus = val === '' ? null : val;
    UI.scheduleRender('main', UI.render);
    UI.closeFilters();
  });

  document.getElementById('sidebarTagCloud')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.tag-chip');
    if (!btn) return;
    const tag = btn.dataset.tag;
    if (!tag) return;
    if (appState.activeTag && appState.activeTag.toLowerCase() === tag.toLowerCase()) {
      appState.activeTag = null;
    } else {
      appState.activeTag = tag;
    }
    UI.renderSidebarTags();
    UI.scheduleRender('main', UI.render);
  });

  document.getElementById('clearTagsBtn')?.addEventListener('click', () => {
    appState.activeTag = null;
    UI.renderSidebarTags();
    UI.scheduleRender('main', UI.render);
  });

  window.resetAllFilters = () => {
    appState.filterStatus = null;
    appState.activeTag = null;
    const storeF = document.getElementById('filterStore');
    if (storeF) storeF.value = '';
    const regionF = document.getElementById('filterRegion');
    if (regionF) regionF.value = '';
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.value = '';
    const showHidden = document.getElementById('showHiddenToggle');
    if (showHidden) showHidden.checked = false;
    document.querySelectorAll('#statusFilters .chip').forEach(c => c.classList.toggle('active', c.dataset.filter === ''));
    UI.renderSidebarTags();
    UI.scheduleRender('main', UI.render);
  };

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (window.closeLightbox && isMotionVisible(document.getElementById('lightboxOverlay'))) {
        closeLightbox();
        return;
      }
      if (window.closeCommandPalette && isMotionVisible(document.getElementById('commandPaletteOverlay'))) {
        closeCommandPalette();
        return;
      }
      if (window.closeForm && isMotionVisible(document.getElementById('formOverlay'))) {
        closeForm();
        return;
      }
      if (window.closeWishForm && isMotionVisible(document.getElementById('wishFormOverlay'))) {
        closeWishForm();
        return;
      }
      if (window.closeModal && isMotionVisible(document.getElementById('modalOverlay'))) {
        closeModal();
        return;
      }
      if (UI.closeWorkspacePopup()) e.preventDefault();
    }
  });

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'n') { e.preventDefault(); UI.clearForm(); UI.openForm(); }
  });

  document.getElementById('gallerySort')?.addEventListener('change', () => { UI.resetGalleryPagination(); UI.scheduleRender('gallery', UI.renderGallery); });
  document.getElementById('galleryMaker')?.addEventListener('change', () => { UI.resetGalleryPagination(); UI.scheduleRender('gallery', UI.renderGallery); });
  document.getElementById('galleryShowHidden')?.addEventListener('change', e => { UI.resetGalleryPagination(); UI.setGalleryShowHidden(e.target.checked); });
  document.getElementById('colCount')?.addEventListener('input', UI.updateGalleryColumns);

  const glassToggleBtn = document.getElementById('glassToggleBtn');
  if (glassToggleBtn && !glassToggleBtn.getAttribute('onclick')) {
    glassToggleBtn.addEventListener('click', () => UI.toggleGlassStyle());
  }

  const settingsInputIds = [
    'sCountryProfile', 'sRegion', 'sCurrency', 'sDisplayCurrency',
    'sStore', 'sShipMethod', 'sDensity', 'sTheme', 'sGlassStyle',
    'sTrackingService', 'sTaxCalculationMode', 'sTaxFreeLimit',
    'sTaxFreeLimitCurrency', 'sImportDutyRate', 'sVatRate',
    'sVatBase', 'sCustomsFee', 'sBrokerFee', 'sDomesticShipping',
    'sScriptUrl', 'sUploadProvider', 'sTgBotToken', 'sTgChatId'
  ];

  settingsInputIds.forEach(id => {
    const el = document.getElementById(id);
    if (el && !el.getAttribute('onchange')) {
      el.addEventListener('change', () => UI.saveSettings());
    }
  });

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      UI.syncMobileCollectionView();
      UI.updateGlobalSearchDropdownTop();
      UI.updateReleaseTickerState();
      UI.updateGalleryColumns();
    });
  });

  bindTabSwipeGesture();
}

// ─── Swipe-to-switch-tabs (mobile) ───────────────────────────────────────────
const TAB_ORDER = ['collection', 'wishlist', 'gallery', 'calendar', 'analytics', 'shelf', 'cancelled', 'settings', 'catalog'];
const SWIPE_MIN_X = 50;   // px – minimum horizontal distance
const SWIPE_MAX_RATIO = 0.6; // |dy|/|dx| must be below this to count as horizontal

let tabSwipeTouchStartX = null;
let tabSwipeTouchStartY = null;

function isTabSwipeBlocked(target) {
  // Don't intercept when any overlay is visible
  const overlayIds = ['modalOverlay', 'lightboxOverlay', 'formOverlay', 'wishFormOverlay', 'commandPaletteOverlay', 'workspaceFilters'];
  for (const id of overlayIds) {
    if (isMotionVisible(document.getElementById(id))) return true;
  }

  // Don't intercept inside elements that own their own swipe
  return !!target?.closest(
    '[data-no-swipe], .lightbox-overlay, .modal-overlay, .modal-box, ' +
    'input, textarea, select, video, audio, #appSidebar, #filterToggle, ' +
    '.app-video-wrap, .gallery-slider, .lightbox-media-frame'
  );
}

function bindTabSwipeGesture() {
  document.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { tabSwipeTouchStartX = null; return; }
    if (e.touches[0].clientX < 24 || e.touches[0].clientX > innerWidth - 24 ||
        isTabSwipeBlocked(e.target)) { tabSwipeTouchStartX = null; return; }
    tabSwipeTouchStartX = e.touches[0].clientX;
    tabSwipeTouchStartY = e.touches[0].clientY;
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    if (tabSwipeTouchStartX === null) return;
    const touch = e.changedTouches?.[0];
    if (!touch) return;

    const dx = touch.clientX - tabSwipeTouchStartX;
    const dy = touch.clientY - tabSwipeTouchStartY;
    tabSwipeTouchStartX = null;
    tabSwipeTouchStartY = null;

    if (wasRubberBandTouch(e)) return;
    if (Math.abs(dx) < SWIPE_MIN_X) return;                   // too short
    if (Math.abs(dy) / Math.abs(dx) > SWIPE_MAX_RATIO) return; // too vertical

    const current = appState.currentTab || 'collection';
    const idx = TAB_ORDER.indexOf(current);
    if (idx === -1) return;

    // swipe left → next tab, swipe right → previous tab
    const nextIdx = idx + (dx < 0 ? 1 : -1);
    if (nextIdx < 0 || nextIdx >= TAB_ORDER.length) return;
    UI.switchTab(TAB_ORDER[nextIdx]);
  }, { passive: true });
  document.addEventListener('touchcancel', () => {
    tabSwipeTouchStartX = tabSwipeTouchStartY = null;
  }, { passive: true });
}
