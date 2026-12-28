// Background gallery: pure list/category/filtering helpers plus the modal picker dialog.
import { PHOTOS, photoId, photoMessageKey, photoThumbOf, isRemotePhoto } from './photos.js';
import { LIVE, liveId, posterOf } from './live.js';
import { MESH_BACKGROUNDS, isMeshBackground } from './look.js';

export const GALLERY_CATEGORIES = Object.freeze([
  { id: 'all', labelKey: 'galleryCatAll' },
  { id: 'mountains', labelKey: 'galleryCatMountains' },
  { id: 'sea', labelKey: 'galleryCatSea' },
  { id: 'sky', labelKey: 'galleryCatSky' },
  { id: 'nature', labelKey: 'galleryCatNature' },
  { id: 'fields', labelKey: 'galleryCatFields' },
  { id: 'city', labelKey: 'galleryCatCity' },
  { id: 'live', labelKey: 'galleryCatLive' },
  { id: 'solid', labelKey: 'galleryCatSolid' },
  { id: 'mine', labelKey: 'galleryCatMine' },
]);

export const liveMessageKey = (id) => `bgLive${id[0].toUpperCase()}${id.slice(1)}`;

export function buildGalleryItems({
  photos = PHOTOS,
  live = LIVE,
  meshes = MESH_BACKGROUNDS,
  hasUploadedImage = false,
  hasUploadedVideo = false,
} = {}) {
  const items = [
    { kind: 'daily', value: 'daily', labelKey: 'bgDaily', titleKey: 'galleryDailyTitle', hintKey: 'galleryDailyHint', category: 'all' },
  ];
  for (const photo of photos) {
    const value = `photos/${photo.id}.webp`;
    items.push({
      kind: 'photo',
      id: photo.id,
      value,
      thumb: `photos/${photo.id}-m.webp`,
      labelKey: photoMessageKey(photo.id),
      category: photo.category,
      tone: photo.tone,
      bundled: Boolean(photo.bundled),
    });
  }
  for (const [id, clip] of Object.entries(live)) {
    const value = `live/${id}`;
    items.push({
      kind: 'live',
      id,
      value,
      thumb: `live/${id}-s.webp`,
      labelKey: liveMessageKey(id),
      category: 'live',
      tone: clip.tone,
    });
  }
  for (const [value, mesh] of Object.entries(meshes)) {
    items.push({
      kind: 'mesh',
      value,
      labelKey: mesh.labelKey,
      category: 'solid',
      tone: mesh.tone,
      color: mesh.color,
      image: mesh.image,
    });
  }
  items.push(
    { kind: 'default', value: '', labelKey: 'bgDefault', category: 'solid' },
    { kind: 'color', value: null, labelKey: 'pickColor', category: 'solid' },
  );
  if (hasUploadedImage) items.push({ kind: 'uploaded-image', value: null, labelKey: 'galleryMyImage', category: 'mine' });
  if (hasUploadedVideo) items.push({ kind: 'uploaded-video', value: 'video', labelKey: 'galleryMyVideo', category: 'mine' });
  items.push(
    { kind: 'upload-image', value: null, labelKey: 'galleryUploadImage', category: 'mine' },
    { kind: 'upload-video', value: null, labelKey: 'uploadVideo', category: 'mine' },
  );
  return items;
}

export function filterGalleryItems(items, categoryId = 'all') {
  if (!categoryId || categoryId === 'all') return items;
  if (categoryId === 'live') return items.filter((item) => item.category === 'live' || item.kind === 'uploaded-video');
  return items.filter((item) => item.category === categoryId);
}

export function visibleGalleryCategories(items) {
  return GALLERY_CATEGORIES.filter((cat) => cat.id === 'all' || filterGalleryItems(items, cat.id).length > 0);
}

export function dailyCollageThumbs(photos = PHOTOS) {
  const preferred = ['aurora', 'lake', 'dunes', 'sea'];
  const picked = [];
  const byId = new Map(photos.map((p) => [p.id, p]));
  for (const id of preferred) {
    if (byId.has(id)) picked.push(`photos/${id}-m.webp`);
  }
  for (const p of photos) {
    if (picked.length >= 4) break;
    const thumb = `photos/${p.id}-m.webp`;
    if (!picked.includes(thumb)) picked.push(thumb);
  }
  return picked.slice(0, 4);
}

export function gallerySelectionInfo(bg, items = buildGalleryItems()) {
  if (!bg) return { labelKey: 'bgDefault', isCustomColor: false, kind: 'default' };
  if (bg === 'daily') return { labelKey: 'galleryDailyTitle', isCustomColor: false, kind: 'daily' };
  if (bg === 'video') return { labelKey: 'galleryMyVideo', isCustomColor: false, kind: 'video' };
  if (bg.startsWith('data:')) return { labelKey: 'galleryMyImage', isCustomColor: false, kind: 'image' };
  if (bg.startsWith('#')) return { labelKey: 'pickColor', isCustomColor: true, color: bg, kind: 'color' };
  const match = items.find((item) => item.value === bg);
  if (match) return { labelKey: match.labelKey, isCustomColor: false, kind: match.kind };
  if (photoId(bg)) return { labelKey: photoMessageKey(photoId(bg)), isCustomColor: false, kind: 'photo' };
  if (liveId(bg)) return { labelKey: liveMessageKey(liveId(bg)), isCustomColor: false, kind: 'live' };
  if (isMeshBackground(bg)) return { labelKey: MESH_BACKGROUNDS[bg].labelKey, isCustomColor: false, kind: 'mesh' };
  return { labelKey: 'bgDefault', isCustomColor: false, kind: 'default' };
}

export function galleryStatusKey({ phase = 'ready', kind = 'default', restored = false, overridden = '' } = {}) {
  if (overridden === 'group') return 'galleryOverriddenGroup';
  if (overridden === 'space') return 'galleryOverriddenSpace';
  if (restored) return 'galleryRestored';
  if (phase === 'failed') {
    if (kind === 'photo') return 'galleryFailedPhoto';
    if (kind === 'live') return 'liveFailed';
  }
  if (phase === 'loading') {
    if (kind === 'photo') return 'galleryLoadingPhoto';
    if (kind === 'live') return 'galleryLoadingLive';
    if (kind === 'video') return 'galleryLoadingVideo';
  }
  if (phase === 'offline') {
    if (kind === 'photo') return 'galleryOfflinePhoto';
    if (kind === 'live') return 'galleryOfflineLive';
  }
  return 'galleryApplied';
}

function svgIcon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

function checkBadge() {
  const badge = document.createElement('span');
  badge.className = 'gallery-check';
  badge.setAttribute('aria-hidden', 'true');
  badge.append(svgIcon('i-check'));
  return badge;
}

export function initGallery(dialog, hooks) {
  const {
    t,
    getCurrent,
    getShown,
    getVideoPoster,
    getPhotoState,
    getMovingState,
    isOnline = () => navigator.onLine,
    apply,
    uploadImage,
    uploadVideo,
    getVideoBlob,
    restoreVideo,
    onOpen,
    onClose,
    onError,
  } = hooks;

  const chipsEl = dialog.querySelector('#gallery-chips');
  const gridEl = dialog.querySelector('#gallery-grid');
  const statusEl = dialog.querySelector('#gallery-status');
  const restoreBtn = dialog.querySelector('#gallery-restore');
  const doneBtn = dialog.querySelector('#gallery-done');

  let activeCat = 'all';
  let initialBg = '';
  let initialVideoPoster = '';
  let initialVideoBlob = null;
  let videoReplaced = false;
  let uploadedImageBg = '';
  let returnFocusEl = null;
  let restoredFlag = false;

  const itemsNow = () => buildGalleryItems({
    hasUploadedImage: Boolean(uploadedImageBg),
    hasUploadedVideo: Boolean(getVideoPoster()),
  });

  const currentPhase = (bg) => {
    if (isRemotePhoto(bg)) {
      const ps = getPhotoState();
      if (ps.bg === bg) {
        if (ps.loaded) return 'ready';
        if (ps.failed) return isOnline() ? 'failed' : 'offline';
        if (ps.loading) return 'loading';
      }
      if (!isOnline()) return 'offline';
      return 'loading';
    }
    if (liveId(bg)) {
      const ms = getMovingState();
      if (ms.bg === bg && ms.loading) return 'loading';
      if (ms.bg === bg && ms.failed) return isOnline() ? 'failed' : 'offline';
      if (!isOnline() && ms.bg !== bg) return 'offline';
      return 'ready';
    }
    if (bg === 'video') {
      const ms = getMovingState();
      if (ms.bg === 'video' && ms.loading) return 'loading';
    }
    return 'ready';
  };

  const renderStatus = () => {
    const bg = getCurrent() || '';
    const shown = getShown?.();
    const overridden = shown?.source === 'group' || shown?.source === 'space' ? shown.source : '';
    const items = itemsNow();
    const info = gallerySelectionInfo(bg, items);
    const phase = overridden || restoredFlag ? 'ready' : currentPhase(bg);
    const statusKey = galleryStatusKey({ phase, kind: info.kind, restored: restoredFlag, overridden });
    const name = document.createElement('strong');
    name.textContent = info.isCustomColor ? `${t(info.labelKey)} ${info.color.toUpperCase()}` : t(info.labelKey);
    const note = document.createElement('span');
    note.className = 'gallery-status-note';
    note.textContent = t(statusKey);
    statusEl.replaceChildren(name, note);
    restoreBtn.disabled = bg === initialBg && !videoReplaced;
  };

  const updateSelectionMarks = () => {
    const bg = getCurrent() || '';
    for (const el of gridEl.querySelectorAll('[data-gallery-value]')) {
      const selected = el.dataset.galleryValue === bg;
      if (el.tagName === 'BUTTON') el.setAttribute('aria-pressed', String(selected));
      el.classList.toggle('is-selected', selected);
    }
    const colorWrap = gridEl.querySelector('.gallery-cell-color');
    if (colorWrap) {
      const isColor = bg.startsWith('#');
      colorWrap.classList.toggle('is-selected', isColor);
      colorWrap.style.backgroundColor = isColor ? bg : '';
      const input = colorWrap.querySelector('input[type="color"]');
      if (input) input.value = isColor ? bg : '#f1f3f6';
    }
  };

  const applyChoice = (bg) => {
    restoredFlag = false;
    apply(bg);
    updateSelectionMarks();
    renderStatus();
  };

  const renderChips = (items) => {
    const cats = visibleGalleryCategories(items);
    if (!cats.some((c) => c.id === activeCat)) activeCat = 'all';
    const existing = [...chipsEl.querySelectorAll('button.gallery-chip')];
    const sameCats = existing.length === cats.length && cats.every((cat, idx) => existing[idx].dataset.cat === cat.id);
    if (sameCats) {
      for (const btn of existing) btn.setAttribute('aria-pressed', String(btn.dataset.cat === activeCat));
      return;
    }
    chipsEl.replaceChildren(...cats.map((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'gallery-chip';
      btn.dataset.cat = cat.id;
      btn.textContent = t(cat.labelKey);
      btn.setAttribute('aria-pressed', String(cat.id === activeCat));
      btn.addEventListener('click', () => {
        activeCat = cat.id;
        renderChips(itemsNow());
        renderGrid(itemsNow());
      });
      return btn;
    }));
  };

  const makeLiveBadge = () => {
    const badge = document.createElement('span');
    badge.className = 'gallery-badge';
    const label = document.createElement('span');
    label.className = 'gallery-badge-text';
    label.textContent = t('galleryLiveBadge');
    badge.append(svgIcon('i-play'), label);
    return badge;
  };

  const makeCell = (item) => {
    const currentBg = getCurrent() || '';

    if (item.kind === 'color') {
      const label = document.createElement('label');
      label.className = 'gallery-cell gallery-cell-color';
      const isColor = currentBg.startsWith('#');
      label.classList.toggle('is-selected', isColor);
      if (isColor) label.style.backgroundColor = currentBg;
      label.title = t(item.labelKey);
      const input = document.createElement('input');
      input.type = 'color';
      input.value = isColor ? currentBg : '#f1f3f6';
      input.setAttribute('aria-label', t(item.labelKey));
      input.addEventListener('input', (e) => applyChoice(e.target.value));
      const text = document.createElement('span');
      text.className = 'gallery-pill-label';
      text.textContent = t(item.labelKey);
      label.append(input, text, checkBadge());
      return label;
    }

    if (item.kind === 'upload-image' || item.kind === 'upload-video') {
      const label = document.createElement('label');
      label.className = 'gallery-cell gallery-cell-upload';
      label.title = t(item.labelKey);
      const input = document.createElement('input');
      input.type = 'file';
      input.className = 'vh';
      input.accept = item.kind === 'upload-image' ? 'image/*' : 'video/mp4,video/webm';
      input.setAttribute('aria-label', t(item.labelKey));
      input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          if (item.kind === 'upload-image') {
            const url = await uploadImage(file);
            uploadedImageBg = url;
            restoredFlag = false;
          } else {
            await uploadVideo(file);
            if (initialBg === 'video') videoReplaced = true;
            restoredFlag = false;
          }
          renderChips(itemsNow());
          renderGrid(itemsNow());
          renderStatus();
          const newValue = item.kind === 'upload-image' ? uploadedImageBg : 'video';
          gridEl.querySelector(`[data-gallery-value="${CSS.escape(newValue)}"]`)?.focus({ preventScroll: true });
        } catch (err) {
          onError?.(err, item.kind);
        }
      });
      const text = document.createElement('span');
      text.className = 'gallery-upload-label';
      text.textContent = t(item.labelKey);
      label.append(svgIcon(item.kind === 'upload-image' ? 'i-image' : 'i-upload'), text, input);
      return label;
    }

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `gallery-cell gallery-cell-${item.kind}`;
    const value = item.kind === 'uploaded-image' ? uploadedImageBg : item.value;
    btn.dataset.galleryValue = value;
    const selected = value === currentBg;
    btn.setAttribute('aria-pressed', String(selected));
    btn.classList.toggle('is-selected', selected);
    const labelText = t(item.labelKey);
    btn.title = labelText;

    if (item.kind === 'daily') {
      const collage = document.createElement('span');
      collage.className = 'gallery-collage';
      collage.setAttribute('aria-hidden', 'true');
      for (const src of dailyCollageThumbs()) {
        const img = Object.assign(document.createElement('img'), {
          src,
          alt: '',
          loading: 'lazy',
          decoding: 'async',
          width: 240,
          height: 135,
        });
        collage.append(img);
      }
      const overlay = document.createElement('span');
      overlay.className = 'gallery-daily-text';
      const title = Object.assign(document.createElement('strong'), { textContent: t(item.titleKey) });
      const hint = Object.assign(document.createElement('span'), { textContent: t(item.hintKey) });
      overlay.append(svgIcon('i-calendar'), title, hint);
      btn.setAttribute('aria-label', `${t(item.titleKey)} — ${t(item.hintKey)}`);
      btn.append(collage, overlay);
    } else if (item.kind === 'photo' || item.kind === 'live') {
      const img = Object.assign(document.createElement('img'), {
        className: 'gallery-img',
        src: item.kind === 'photo' ? photoThumbOf(item.value) : posterOf(item.value),
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        width: item.kind === 'photo' ? 480 : 320,
        height: item.kind === 'photo' ? 270 : 180,
      });
      btn.setAttribute('aria-label', labelText);
      btn.append(img);
      if (item.kind === 'live') btn.append(makeLiveBadge());
    } else if (item.kind === 'mesh') {
      btn.style.backgroundColor = item.color;
      btn.style.backgroundImage = item.image;
      const text = Object.assign(document.createElement('span'), { className: 'gallery-pill-label', textContent: labelText });
      btn.setAttribute('aria-label', labelText);
      btn.append(text);
    } else if (item.kind === 'default') {
      const text = Object.assign(document.createElement('span'), { className: 'gallery-pill-label', textContent: labelText });
      btn.setAttribute('aria-label', labelText);
      btn.append(text);
    } else if (item.kind === 'uploaded-image') {
      const img = Object.assign(document.createElement('img'), {
        className: 'gallery-img',
        src: uploadedImageBg,
        alt: '',
        decoding: 'async',
      });
      const text = Object.assign(document.createElement('span'), { className: 'gallery-pill-label', textContent: labelText });
      btn.setAttribute('aria-label', labelText);
      btn.append(img, text);
    } else if (item.kind === 'uploaded-video') {
      const img = Object.assign(document.createElement('img'), {
        className: 'gallery-img',
        src: getVideoPoster(),
        alt: '',
        decoding: 'async',
      });
      const text = Object.assign(document.createElement('span'), { className: 'gallery-pill-label', textContent: labelText });
      btn.setAttribute('aria-label', labelText);
      btn.append(img, makeLiveBadge(), text);
    }

    btn.append(checkBadge());
    btn.addEventListener('click', () => applyChoice(value));
    return btn;
  };

  const renderGrid = (items) => {
    const visible = filterGalleryItems(items, activeCat);
    gridEl.replaceChildren(...visible.map(makeCell));
  };

  // Arrow-key navigation inside the chip row and the grid.
  chipsEl.addEventListener('keydown', (e) => {
    const rtl = document.documentElement.dir === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    if (!step) return;
    const buttons = [...chipsEl.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    if (index < 0) return;
    e.preventDefault();
    buttons[(index + step + buttons.length) % buttons.length].focus();
  });

  gridEl.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const focusables = [...gridEl.querySelectorAll('button, input')];
    const index = focusables.indexOf(document.activeElement);
    if (index < 0) return;
    const rtl = document.documentElement.dir === 'rtl';
    const cols = Math.max(1, getComputedStyle(gridEl).gridTemplateColumns.split(' ').length);
    const delta = e.key === 'ArrowRight' ? (rtl ? -1 : 1)
      : e.key === 'ArrowLeft' ? (rtl ? 1 : -1)
        : e.key === 'ArrowDown' ? cols : -cols;
    const next = focusables[index + delta];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  });

  restoreBtn.addEventListener('click', async () => {
    if (videoReplaced && initialVideoBlob) {
      await restoreVideo?.(initialVideoBlob, initialVideoPoster);
      videoReplaced = false;
    }
    restoredFlag = true;
    apply(initialBg);
    if (initialBg.startsWith('data:')) uploadedImageBg = initialBg;
    renderChips(itemsNow());
    renderGrid(itemsNow());
    renderStatus();
    const selected = gridEl.querySelector('.is-selected');
    (selected?.matches('button') ? selected : selected?.querySelector('input') || chipsEl.querySelector('button'))?.focus({ preventScroll: true });
  });

  const finishClose = () => {
    if (!returnFocusEl) return;
    const el = returnFocusEl;
    returnFocusEl = null;
    onClose?.(el);
  };

  doneBtn.addEventListener('click', () => {
    dialog.close();
    finishClose();
  });

  dialog.addEventListener('close', finishClose);

  const open = async (triggerEl = null) => {
    returnFocusEl = triggerEl || document.activeElement;
    initialBg = getCurrent() || '';
    initialVideoPoster = getVideoPoster() || '';
    initialVideoBlob = null;
    videoReplaced = false;
    uploadedImageBg = initialBg.startsWith('data:') ? initialBg : '';
    activeCat = 'all';
    restoredFlag = false;
    const items = itemsNow();
    renderChips(items);
    renderGrid(items);
    renderStatus();
    onOpen?.();
    dialog.showModal();
    // Focus the currently selected cell if visible, otherwise the first chip.
    const selected = gridEl.querySelector('.is-selected');
    (selected?.matches('button') ? selected : selected?.querySelector('input') || chipsEl.querySelector('button'))?.focus({ preventScroll: true });
    if (initialBg === 'video') {
      initialVideoBlob = (await getVideoBlob?.()) || null;
    }
  };

  const refreshStatus = () => {
    if (!dialog.open) return;
    renderStatus();
  };

  return { open, refreshStatus };
}
