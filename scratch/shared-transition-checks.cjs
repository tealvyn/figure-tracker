const assert = require('node:assert/strict');
const path = require('node:path');

const noFlight = page => page.waitForFunction(() => !document.querySelector('.shared-stage, .shared-scrim, [data-shared-hidden], [data-shared-native]'));
const noModal = async page => {
  await page.locator('#modalOverlay').waitFor({ state: 'hidden' });
  await noFlight(page);
  assert.equal(await page.locator('[data-shared-parked]').count(), 0);
};

async function observeDetailSource(card, { atClick = false } = {}) {
  return card.evaluateHandle(async (node, atClick) => {
    const pane = node.closest('.view-pane, #globalSearchResults');
    await Promise.all([...node.getAnimations(), ...(pane?.getAnimations() || [])]
      .map(animation => animation.finished.catch(() => {})));
    const activePhoto = () => node.querySelector('.gallery-slide.is-active img') || node.querySelector('img');
    const photo = activePhoto();
    await photo?.decode();
    const grid = node.parentElement;
    const slide = node.dataset.currentIndex;
    let scrolls;
    const captureScroll = () => {
      scrolls = [];
      for (let current = grid; current; current = current.parentElement) {
        scrolls.push([current, current.scrollTop, current.scrollLeft]);
      }
    };
    captureScroll();
    if (atClick) node.addEventListener('click', captureScroll, { capture: true, once: true });
    const navLayers = [...document.querySelectorAll('#liquidNavIndicator .glass-optics-layer, .glass-optics-definitions')];
    const changes = { children: 0, reveal: 0, removals: 0 };
    const observe = records => {
      for (const entry of records) {
        if (entry.type === 'attributes') {
          if (entry.target === node && entry.attributeName === 'data-motion-reveal') changes.reveal++;
        } else {
          if (grid.contains(entry.target)) changes.children++;
          if ([...entry.removedNodes].some(removed => removed.contains(node) || removed === photo)) changes.removals++;
        }
      }
    };
    const observer = new MutationObserver(observe);
    observer.observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['data-motion-reveal']});
    const frames = { closing: 0, emptyShell: 0, missingAtReturn: 0, doublePhoto: 0, movingText: 0 };
    const cardText = node.textContent.replace(/\s+/g, ' ').trim();
    const overlay = document.getElementById('modalOverlay');
    let frame;
    function sample() {
      const stage = document.querySelector('.shared-stage-detail');
      const ghost = stage?.querySelector('.shared-photo img');
      const scrim = overlay.querySelector('.shared-scrim');
      const parked = +getComputedStyle(node).opacity === 0;
      const ghostReady = ghost?.complete && ghost.naturalWidth > 0;
      const painting = stage && getComputedStyle(stage).visibility === 'visible';
      if (painting) {
        const face = stage.querySelector('.shared-card-face');
        const shell = stage.querySelector('.shared-shell');
        const sameText = face?.textContent.replace(/\s+/g, ' ').trim() === cardText;
        const faceAlpha = face ? +getComputedStyle(face).opacity : 0;
        const detailAlpha = +getComputedStyle(overlay.querySelector('.modal-wrap')).opacity;
        if (!parked || !sameText || faceAlpha + detailAlpha < .97 || !shell?.contains(face) ||
            (ghost && !shell.contains(ghost))) frames.emptyShell++;
        if (faceAlpha > .15 && Math.abs(shell.getBoundingClientRect().width - node.getBoundingClientRect().width) > 3) frames.movingText++;
      }
      if (scrim && overlay.dataset.motionPhase === 'closing') {
        frames.closing++;
        if (parked && +scrim.style.opacity < .08 && !ghostReady) frames.missingAtReturn++;
      }
      if (painting && ghostReady && photo && !parked && photo.currentSrc === ghost.currentSrc) frames.doublePhoto++;
      frame = requestAnimationFrame(sample);
    }
    frame = requestAnimationFrame(sample);
    return {
      finish() {
        node.removeEventListener('click', captureScroll, true);
        cancelAnimationFrame(frame);
        observe(observer.takeRecords());
        observer.disconnect();
        return { changes, frames, sameCard: node.isConnected && node.parentElement === grid, samePhoto: activePhoto() === photo,
          photoVisible: !photo || getComputedStyle(photo).opacity === '1', sameGrid: grid.isConnected,
          sameSlide: node.dataset.currentIndex === slide, sameOptics: navLayers.every(layer => layer.isConnected),
          sameScroll: scrolls.every(([element, top, left]) => element.scrollTop === top && element.scrollLeft === left) };
      }
    };
  }, atClick);
}

async function assertSourceContinuity(probe, { shared = true, requireTravel = false } = {}) {
  const result = await probe.evaluate(value => value.finish());
  await probe.dispose();
  const { changes, frames, ...continuity } = result;
  assert(Object.values(continuity).every(Boolean), JSON.stringify(continuity));
  assert.deepEqual(changes, { children: 0, reveal: 0, removals: 0 });
  if (shared) assert(frames.closing > 0);
  else assert.equal(frames.closing, 0);
  assert.equal(frames.emptyShell, 0);
  if (requireTravel) assert(frames.movingText > 0, 'Card text must travel inside the changing shell');
  assert.equal(frames.missingAtReturn, 0);
  assert.equal(frames.doublePhoto, 0);
}

async function selectFigureOrder(page) {
  await page.evaluate(() => {
    switchTab('collection');
    appState.selectedOrder = state.items.find(item => item.id === 'qa-0').orderNumber;
    render();
  });
}

async function sharedTransitionChecks({ check, page, browser, url }) {
  await check('All six detail routes preserve card, grid, photo, scroll and reveal state across FLIP', async () => {
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(() => {
      appState.currentCalendarYear = 2026;
      const item = state.items.find(item => item.id === 'qa-0');
      item.releaseDate = 'Ноябрь 2026';
    });
    const routes = [
      ['figure', 'qa-0', '.figure-name'],
      ['wishlist', 'qa-wish', '.wish-name'],
      ['gallery', 'qa-0', '.gallery-card-title'],
      ['shelf', 'qa-1', '.gallery-name'],
      ['calendar', 'qa-0', '.calendar-item-info']
    ];
    for (const [route, id, child] of routes) {
      if (route === 'figure') await selectFigureOrder(page);
      else await page.evaluate(tab => switchTab(tab), route);
      const card = page.locator('[data-shared-source="' + route + '"][data-shared-id="' + id + '"]').first();
      if (route === 'gallery') {
        await page.locator('#colCount').evaluate(control => {
          control.value = '3';
          control.dispatchEvent(new Event('input'));
        });
      }
      await card.scrollIntoViewIfNeeded();
      if (route === 'gallery') {
        const scroll = await card.evaluate(node => {
          const scroller = document.getElementById('galleryPane');
          if (scroller.scrollTop < 12) scroller.scrollTo({top:12, behavior:'instant'});
          const slides = node.querySelectorAll('.gallery-slide');
          slides[0].classList.remove('is-active');
          slides[1].classList.add('is-active');
          node.dataset.currentIndex = '1';
          return {top:scroller.scrollTop, range:scroller.scrollHeight - scroller.clientHeight};
        });
        assert(scroll.top > 0, JSON.stringify(scroll));
      }
      const probe = await observeDetailSource(card);
      await card.locator(child).click();
      await page.locator('.shared-stage-detail .shared-shell').waitFor({ state: 'attached' });
      assert.equal(await page.evaluate(() => appState.modalItemId), id);
      if (route === 'figure' && process.env.QA_ARTIFACT_DIR) {
        await page.screenshot({path:path.join(process.env.QA_ARTIFACT_DIR,'shared-desktop-detail.png')});
      }
      await noFlight(page);
      await page.keyboard.press('Escape');
      await page.locator('#modalOverlay[data-shared-flight="detail"]').waitFor({ state: 'attached' });
      await noModal(page);
      await assertSourceContinuity(probe, { requireTravel: true });
    }
    const input = page.locator('#globalSearchInput');
    await input.fill('Figure 1');
    const searchResult = page.locator('#globalSearchResults [data-shared-source="search"]').first();
    await searchResult.waitFor({state:'visible'});
    const probe = await observeDetailSource(searchResult);
    await searchResult.click();
    await page.locator('.shared-stage-detail').waitFor({ state: 'attached' });
    await noFlight(page);
    assert.equal(await page.locator('#globalSearchResults').evaluate(el => el.inert), true);
    await page.evaluate(() => history.back());
    await page.locator('#modalOverlay[data-shared-flight="detail"]').waitFor({ state: 'attached' });
    await noModal(page);
    await assertSourceContinuity(probe, { requireTravel: true });
    assert.equal(await page.locator('#globalSearchResults').evaluate(el => el.inert), false);
    await input.fill('');
    await page.waitForFunction(() => !state.search.global);
  });

  await check('Detail can reverse rapidly, be replaced and settle on resize without stale layers', async () => {
    await selectFigureOrder(page);
    const card = page.locator('[data-shared-source="figure"][data-shared-id="qa-0"]');
    await card.locator('.figure-name').click();
    const box = await page.locator('.shared-stage-detail .shared-shell').boundingBox();
    assert(box && box.width > 0);
    const sampled = await page.evaluate(() => {
      const left = () => document.querySelector('.shared-shell')?.getBoundingClientRect().left;
      const initial = left();
      closeModal();
      return { initial, reversed: left() };
    });
    assert(Math.abs(sampled.initial - sampled.reversed) < 3, JSON.stringify(sampled));
    await page.evaluate(() => openEntityDetail('collection', 'qa-1'));
    await noFlight(page);
    assert.equal(await page.evaluate(() => appState.modalItemId), 'qa-1');
    await page.evaluate(() => closeModal());
    await noModal(page);
    await card.locator('.figure-name').click();
    await page.locator('.shared-stage-detail').waitFor({ state: 'attached' });
    await page.setViewportSize({width:1024,height:770});
    await noFlight(page);
    assert(await page.locator('#modalOverlay').isVisible());
    await page.keyboard.press('Escape');
    await noModal(page);
  });

  await check('Sorting restores the same source while filtered, deleted and offscreen sources fall back', async () => {
    await page.setViewportSize({width:1440,height:900});
    await page.evaluate(() => switchTab('gallery'));
    const item = page.locator('[data-shared-source="gallery"][data-shared-id="qa-0"]');
    await item.locator('.gallery-card-title').click();
    await noFlight(page);
    await page.evaluate(() => {
      document.getElementById('gallerySort').value = 'name';
      renderGallery();
      document.querySelector('[data-shared-source="gallery"][data-shared-id="qa-0"]').scrollIntoView({behavior:'instant',block:'center'});
      closeModal();
    });
    assert.equal(await page.locator('.shared-stage-detail').count(), 1);
    await noModal(page);

    for (const mode of ['filter', 'delete', 'offscreen']) {
      await item.locator('.gallery-card-title').click();
      await noFlight(page);
      const expected = await page.evaluate(mode => {
        const item = state.items.find(record => record.id === 'qa-0');
        if (mode === 'filter') {
          state.search.global = 'nonexistent shared transition query';
          renderGallery();
        } else if (mode === 'delete') {
          state.items.splice(state.items.indexOf(item), 1);
        } else {
          document.querySelector('#galleryPane').scrollTop = 1e6;
        }
        closeModal();
        const staged = Boolean(document.querySelector('.shared-stage-detail'));
        if (mode === 'delete') state.items.unshift(item);
        return staged;
      },mode);
      assert.equal(expected, false, mode);
      await noModal(page);
      await page.evaluate(() => { state.search.global = ''; renderGallery(); });
    }
  });

  await check('Detail photo uses one image, with reversible FLIP if the native capture is unavailable', async () => {
    await selectFigureOrder(page);
    await page.locator('[data-shared-source="figure"][data-shared-id="qa-0"] .figure-name').click();
    await noFlight(page);
    await page.locator('#modalImg').click();
    await page.locator('html[data-shared-native]').waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.getAnimations().some(animation =>
      animation.effect?.pseudoElement === '::view-transition-group(figure-shared-photo)'));
    assert.equal(await page.locator('.shared-stage img').count(),1);
    assert.equal(await page.locator('.shared-stage video').count(),0);
    await noFlight(page);
    await page.keyboard.press('Escape');
    await page.locator('html[data-shared-native]').waitFor({ state: 'attached' });
    await page.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
    await noFlight(page);
    assert(await page.locator('#modalOverlay').isVisible());

    for (const available of [false, true]) {
      await page.evaluate(available => {
        window.savedViewTransition = document.startViewTransition;
        document.startViewTransition = available ? function(update) {
          const transition = window.savedViewTransition.call(this, update);
          transition.skipTransition();
          return transition;
        } : undefined;
      }, available);
      try {
        await page.locator('#modalImg').click();
        await page.waitForFunction(() => document.querySelector('.shared-stage-lightbox .shared-photo') &&
          !document.documentElement.hasAttribute('data-shared-native'));
        await page.keyboard.press('Escape');
        await page.locator('#lightboxOverlay').waitFor({ state: 'hidden' });
        await noFlight(page);
      } finally {
        await page.evaluate(() => { document.startViewTransition = window.savedViewTransition; delete window.savedViewTransition; });
      }
    }
    await page.keyboard.press('Escape');
    await noModal(page);
  });

  await check('Cropped source uses FLIP and keeps the natural photo ratio during zoom', async () => {
    await page.evaluate(() => {
      switchTab('shelf');
      const image = document.querySelector('[data-shared-source="shelf"][data-shared-id="qa-1"] img');
      Object.assign(image.style, {width:'100%', height:'128px', objectFit:'cover'});
    });
    await page.locator('[data-shared-source="shelf"][data-shared-id="qa-1"] img').click();
    const ghost = page.locator('.shared-stage-lightbox img');
    await ghost.waitFor({state:'attached'});
    const ratio = await ghost.evaluate(image => {
      const box = image.getBoundingClientRect();
      return box.width / box.height;
    });
    assert(Math.abs(ratio - 1) < .06, String(ratio));
    assert.equal(await page.locator('html[data-shared-native]').count(),0);
    await page.keyboard.press('Escape');
    await page.locator('#lightboxOverlay').waitFor({state:'hidden'});
    await noFlight(page);
  });

  await check('A real video transfers position, volume and pause without playing a second copy', async () => {
    await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 96;
      canvas.height = 64;
      const ctx = canvas.getContext('2d');
      const stream = canvas.captureStream(20);
      const recorder = new MediaRecorder(stream, {mimeType: 'video/webm;codecs=vp8'});
      const parts = [];
      recorder.ondataavailable = event => parts.push(event.data);
      const done = new Promise(resolve => { recorder.onstop = resolve; });
      recorder.start();
      let index = 0;
      const timer = setInterval(() => {
        ctx.fillStyle = index % 2 ? '#124a40' : '#badac8';
        ctx.fillRect(0,0,96,64);
        index++;
      }, 42);
      await new Promise(resolve => setTimeout(resolve,1100));
      clearInterval(timer);
      recorder.stop();
      await done;
      stream.getTracks().forEach(track => track.stop());
      window.sharedVideoFixture = URL.createObjectURL(new Blob(parts,{type:'video/webm'}));
      state.items.push({ id: 'qa-motion-video', name: 'Video fixture', currency: 'EUR',
        media: [{url:window.sharedVideoFixture,mimeType:'video/webm',mediaType:'video',provider:'external'}] });
      openEntityDetail('collection','qa-motion-video');
    });
    const original = page.locator('#modalImg video');
    try {
      await page.waitForFunction(() => document.querySelector('#modalImg video')?.readyState >= 1);
      await original.evaluate(video => {
        video.muted = true;
        video.volume = .45;
        video.playbackRate = 1.2;
        video.currentTime = .22;
        return video.play();
      });
      await page.evaluate(() => openLightboxFromDetail());
      const active = page.locator('#lightboxImg video');
      await page.waitForFunction(() => {
        const video = document.querySelector('#lightboxImg video');
        return video && !video.paused && video.currentTime >= .18;
      });
      assert.equal(await original.evaluate(video => video.paused),true);
      assert.equal(await page.locator('.shared-stage video').count(),0);
      const values = await active.evaluate(video => {
        const state = {time:video.currentTime,volume:video.volume,rate:video.playbackRate,muted:video.muted};
        video.pause();
        video.volume = .30;
        return state;
      });
      assert(values.time >= .18 && values.volume === .45 && values.rate === 1.2 && values.muted, JSON.stringify(values));
      await page.keyboard.press('Escape');
      await page.locator('#lightboxOverlay').waitFor({state:'hidden'});
      assert.deepEqual(await original.evaluate(video => ({paused:video.paused, volume:video.volume})), {paused:true,volume:.30});
    } finally {
      await page.evaluate(() => { closeLightbox(); });
      await page.locator('#lightboxOverlay').waitFor({state:'hidden'});
      await page.evaluate(() => { closeModal(); });
      await noModal(page);
      await page.evaluate(() => {
        state.items = state.items.filter(item => item.id !== 'qa-motion-video');
        URL.revokeObjectURL(window.sharedVideoFixture);
        delete window.sharedVideoFixture;
      });
    }
  });

  await check('Motion quality, reduced motion, theme and glass are independent', async () => {
    await page.evaluate(() => switchTab('settings'));
    for (const mode of ['simple','off','full']) {
      await page.locator('#sMotionQuality').selectOption(mode);
      for (const [theme, glass] of [['dark','clear'],['dark','frosted'],['light','clear'],['light','frosted']]) {
        await page.evaluate(({theme,glass}) => {applyUiTheme(theme);applyGlassStyle(glass);switchTab('wishlist');},{theme,glass});
        const card = page.locator('[data-shared-source="wishlist"][data-shared-id="qa-wish"]');
        const probe = await observeDetailSource(card);
        await card.locator('.wish-name').click();
        if (mode === 'full') await page.locator('.shared-stage-detail').waitFor({state:'attached'});
        else assert.equal(await page.locator('.shared-stage').count(),0);
        if (mode === 'simple') {
          assert(await page.locator('#modalOverlay .modal-wrap').evaluate(el =>
            el.getAnimations().some(animation => animation.effect.getKeyframes().every(frame => frame.transform === 'none'))));
        }
        await page.keyboard.press('Escape');
        await noModal(page);
        await assertSourceContinuity(probe, { shared: mode === 'full' });
      }
      await page.evaluate(() => switchTab('settings'));
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(() => switchTab('wishlist'));
    await page.locator('[data-shared-source="wishlist"][data-shared-id="qa-wish"] .wish-name').click();
    assert.equal(await page.locator('.shared-stage').count(),0);
    await page.keyboard.press('Escape');
    await noModal(page);
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForFunction(() => document.body.dataset.motion === 'full');
  });

  await check('Pane transitions reverse direction and accept input during rapid navigation', async () => {
    const forward = await page.evaluate(() => {
      const collection = document.getElementById('view-collection');
      const gallery = document.getElementById('view-gallery');
      switchTab('collection', {animate:false});
      switchTab('gallery');
      return {start:gallery.getAnimations()[0]?.effect.getKeyframes()[0]?.transform,
        interactive:!gallery.inert && gallery.style.display !== 'none' && collection.inert};
    });
    assert.match(forward.start || '', /12px/, JSON.stringify(forward));
    assert(forward.interactive);
    await page.waitForFunction(() => document.getElementById('view-collection').style.display === 'none');
    const backward = await page.evaluate(() => {
      const collection = document.getElementById('view-collection');
      switchTab('collection');
      const start = collection.getAnimations()[0]?.effect.getKeyframes()[0]?.transform;
      switchTab('gallery');
      switchTab('collection');
      return {start,interactive:!collection.inert && collection.style.display !== 'none',
        active:document.querySelector('.nav-tab[aria-current="page"]')?.dataset.tab};
    });
    assert.match(backward.start || '', /-12px/, JSON.stringify(backward));
    assert(backward.interactive);
    assert.equal(backward.active,'collection');
    await page.waitForFunction(() => document.getElementById('view-gallery').style.display === 'none');
  });

  await check('Detail notes update in place and edit, receive and delete refresh the active gallery', async () => {
    const id = 'qa-detail-changes';
    await page.evaluate(id => {
      state.items.push({ ...state.items.find(item => item.id === 'qa-0'), id, name:'Continuity fixture',
        orderNumber:'CONTINUITY', status:'Депозит оплачен', createdAt:Date.now(), tasks:[], comments:[] });
      switchTab('gallery');
    },id);
    const card = page.locator('[data-shared-source="gallery"][data-shared-id="' + id + '"]');
    const name = card.locator('.gallery-card-title');
    try {
      await name.click();
      await noFlight(page);
      const refs = await card.evaluateHandle(node => ({node, photo:document.getElementById('modalImg')}));
      await page.locator('#entityTaskTitle').fill('Continuity task');
      await page.locator('#entityTaskSubmit').click();
      await page.locator('#entityCommentText').fill('Continuity comment');
      await page.locator('#entityCommentText + button').click();
      assert(await refs.evaluate(({node,photo}) => node.isConnected && document.getElementById('modalImg') === photo));
      await refs.dispose();
      assert.match(await page.locator('.entity-task-list').innerText(), /Continuity task/);
      assert.match(await page.locator('.entity-comment-list').innerText(), /Continuity comment/);
      await page.locator('#modalEdit').click();
      await page.locator('#formOverlay').waitFor({state:'visible'});
      await page.locator('#fName').fill('Edited continuity fixture');
      await page.locator('#formOverlay button[onclick="saveForm()"]').click();
      await noModal(page);
      await page.locator('#formOverlay').waitFor({state:'hidden'});
      assert.equal(await name.innerText(), 'Edited continuity fixture');

      await name.click();
      await noFlight(page);
      await page.locator('#modalReceive').click();
      await noModal(page);
      assert.match(await card.locator('.gallery-card-meta').innerText(), /Получено/);

      await name.click();
      await noFlight(page);
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#modalDelete').click();
      await noModal(page);
      assert.equal(await card.count(), 0);
      assert.equal(await page.evaluate(id => state.items.some(item => item.id === id),id), false);
    } finally {
      await page.evaluate(id => {
        closeModal();
        closeForm();
        state.items = state.items.filter(item => item.id !== id);
      },id);
    }
  });

  await check('Mobile tap, Back, lightbox, rotation and the action rail stay functional', async () => {
    const phoneContext = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    try {
      await phoneContext.addInitScript(() => {
        const item = {id:'mobile-shared',name:'Mobile test',orderNumber:'M',status:'Получено',releaseDate:'Ноябрь 2026',
          imageUrls:['/icons/icon-192.png','/icons/icon-512.png'],priceOriginal:30,currency:'EUR'};
        localStorage.setItem('fctV2',JSON.stringify({items:[item],wishlist:[{...item,id:'mobile-wish'}],ratesAt:Date.now()}));
      });
      const phone = await phoneContext.newPage();
      const errors = [];
      phone.on('pageerror',err=>errors.push(err.message));
      await phone.goto(url,{waitUntil:'networkidle'});
      await phone.evaluate(() => switchTab('wishlist'));
      await phone.locator('[data-shared-source="wishlist"] .wish-name').tap();
      await phone.locator('.shared-stage-detail').waitFor({state:'attached'});
      const input = await phoneContext.newCDPSession(phone);
      await input.send('Emulation.setDeviceMetricsOverride',{
        width:844,height:430,screenWidth:844,screenHeight:430,mobile:true,deviceScaleFactor:1,
        screenOrientation:{type:'landscapePrimary',angle:90}
      });
      await noFlight(phone);
      await phone.waitForFunction(() => innerWidth === 844 && document.documentElement.scrollWidth <= innerWidth + 1);
      assert(await phone.locator('.modal-side-actions').isVisible());
      const scrolled = await phone.locator('#modalOverlay .modal-box').evaluate(box => {
        box.scrollTop = 80;
        const moved = box.scrollTop > 0;
        box.scrollTop = 0;
        return moved;
      });
      assert(scrolled);
      await phone.locator('#modalImg').tap();
      await noFlight(phone);
      assert(await phone.locator('#lightboxOverlay').isVisible());
      await input.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x:535,y:200}]});
      await input.send('Input.dispatchTouchEvent', {type:'touchMove',touchPoints:[{x:345,y:200}]});
      await input.send('Input.dispatchTouchEvent', {type:'touchEnd',touchPoints:[]});
      await phone.waitForFunction(() => appState.lightboxIndex === 1);
      await phone.evaluate(() => history.back());
      await phone.locator('#lightboxOverlay').waitFor({state:'hidden'});
      await phone.evaluate(() => history.back());
      await noModal(phone);
      // The native taps above cover touch activation within each orientation.
      // After the raw CDP swipe, use mouse input to check reopening and FLIP:
      // Chromium emulation can omit the compatibility click on a later tap.
      const mobileCard = phone.locator('[data-shared-source="wishlist"]');
      await mobileCard.locator('.wish-name').scrollIntoViewIfNeeded();
      const probe = await observeDetailSource(mobileCard, { atClick: true });
      await mobileCard.locator('.wish-name').click();
      await phone.locator('.shared-stage-detail').waitFor({state:'attached'});
      await phone.keyboard.press('Escape');
      await noModal(phone);
      await assertSourceContinuity(probe);
      await input.send('Emulation.setDeviceMetricsOverride',{
        width:390,height:844,screenWidth:390,screenHeight:844,mobile:true,deviceScaleFactor:1,
        screenOrientation:{type:'portraitPrimary',angle:0}
      });
      for (const [mode, theme, glass] of [['full','light','clear'], ['simple','dark','frosted'], ['off','light','frosted']]) {
        await phone.evaluate(({mode,theme,glass}) => {
          applyUiTheme(theme);
          applyGlassStyle(glass);
          const control = document.getElementById('sMotionQuality');
          control.value = mode;
          control.dispatchEvent(new Event('change'));
        },{mode,theme,glass});
        await mobileCard.locator('.wish-name').scrollIntoViewIfNeeded();
        const mobileProbe = await observeDetailSource(mobileCard, { atClick: true });
        await mobileCard.locator('.wish-name').click();
        if (mode === 'full') await phone.locator('.shared-stage-detail').waitFor({state:'attached'});
        await phone.keyboard.press('Escape');
        await noModal(phone);
        await assertSourceContinuity(mobileProbe, { shared:mode === 'full' });
      }
      await noFlight(phone);
      assert.deepEqual(errors,[]);
      if (process.env.QA_ARTIFACT_DIR) await phone.screenshot({path:path.join(process.env.QA_ARTIFACT_DIR,'shared-mobile-after-back.png')});
    } finally {
      await phoneContext.close();
    }
  });
}
module.exports = sharedTransitionChecks;
