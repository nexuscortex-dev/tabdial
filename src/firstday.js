// One-time first-day setup pill bar shown once after a fresh install gets its first dials.
// Kept free of top-level DOM access so the decision logic can be unit-tested directly in Node.

export const FIRST_DAY_KEY = 'firstDayBar';

// Decides whether the bar should show now. Once shown (on whichever visible page first gets dials), nextState moves to 'done'
// so it never reappears on a later page load. Updates never set 'pending', so existing users never see it.
export function resolveFirstDay({ state, dialsCount, blocked, hidden = false }) {
  if (state !== 'pending') return { show: false, nextState: null };
  if (!(dialsCount > 0)) return { show: false, nextState: null };
  if (blocked || hidden) return { show: false, nextState: null };
  return { show: true, nextState: 'done' };
}

export const weatherActive = (settings) => Boolean(settings?.weatherOn && settings?.weatherAt);

export function initFirstDay({
  bar,
  placeBox,
  getState,
  getDialsCount,
  isBlocked,
  isGoogleAppsShown,
  isGoogleAppsVisibleNow,
  onToggleWeatherOff,
  onChoosePlace,
  findPlaces,
  askWeatherPermission,
  onOpenBookmarksHistory,
  onToggleTodo,
  onOpenNotes,
  isNotesOpen,
  onToggleGoogleApps,
  onVisibilityChange,
  hasBookmarksAndHistory,
  t,
  uiLanguage,
  icon,
}) {
  if (!bar || !placeBox) {
    return {
      tryShow: async () => false,
      isVisible: () => false,
      syncState: () => {},
      hide: () => {},
      isDone: () => true,
    };
  }

  let doneCache = false;
  let visible = false;
  let checking = false;
  let offerGoogleApps = false;
  let drawerGranted = false;
  let searchSeq = 0;

  // Build bar controls once.
  const heading = document.createElement('h2');
  heading.className = 'fd-title';
  heading.textContent = t('firstDayTitle');

  const makePill = (id, iconId, labelKey) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = id;
    btn.className = 'fd-pill';
    btn.setAttribute('aria-pressed', 'false');
    btn.append(icon(iconId), document.createTextNode(t(labelKey)));
    return btn;
  };

  const weatherBtn = makePill('firstday-weather', 'i-sun', 'firstDayWeather');
  const bhBtn = makePill('firstday-bh', 'i-bookmark', 'bookmarksAndHistory');
  const todoBtn = makePill('firstday-todo', 'i-checklist', 'todos');
  const notesBtn = makePill('firstday-notes', 'i-note', 'notes');
  const appsBtn = makePill('firstday-apps', 'i-apps', 'googleApps');

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.id = 'firstday-close';
  closeBtn.className = 'icon-btn fd-close';
  closeBtn.setAttribute('aria-label', t('firstDayClose'));
  closeBtn.title = t('firstDayClose');
  closeBtn.append(icon('i-close'));

  const pillsWrap = document.createElement('div');
  pillsWrap.className = 'fd-pills';
  pillsWrap.append(weatherBtn, bhBtn, todoBtn, notesBtn, appsBtn);
  bar.replaceChildren(heading, pillsWrap, closeBtn);

  // Build the city lookup box above the bar.
  const placeLabel = document.createElement('label');
  placeLabel.className = 'fd-place-label';
  placeLabel.htmlFor = 'firstday-place-input';
  placeLabel.textContent = t('firstDayWeatherAsk');

  const placeRow = document.createElement('div');
  placeRow.className = 'fd-place-row';
  const placeInput = document.createElement('input');
  placeInput.id = 'firstday-place-input';
  placeInput.type = 'search';
  placeInput.maxLength = 100;
  placeInput.placeholder = t('placePlaceholder');
  placeInput.autocomplete = 'off';
  placeInput.spellcheck = false;
  const placeGo = document.createElement('button');
  placeGo.id = 'firstday-place-go';
  placeGo.type = 'button';
  placeGo.className = 'btn fd-place-go';
  placeGo.textContent = t('firstDayWeatherShow');
  placeRow.append(placeInput, placeGo);

  const placesList = document.createElement('div');
  placesList.id = 'firstday-places';
  placesList.className = 'places fd-places';

  const placeStatus = document.createElement('p');
  placeStatus.id = 'firstday-place-status';
  placeStatus.className = 'status fd-place-status';
  placeStatus.setAttribute('role', 'status');
  placeStatus.hidden = true;

  const placeHint = document.createElement('p');
  placeHint.className = 'fd-place-hint';
  placeHint.textContent = t('firstDayWeatherHint');

  placeBox.replaceChildren(placeLabel, placeRow, placesList, placeStatus, placeHint);

  function positionPlaceBox() {
    if (placeBox.hidden || bar.hidden) return;
    const barRect = bar.getBoundingClientRect();
    const btnRect = weatherBtn.getBoundingClientRect();
    const w = placeBox.offsetWidth || 356;
    const center = btnRect.width ? btnRect.left + btnRect.width / 2 : barRect.left + barRect.width / 2;
    const left = Math.min(Math.max(12, center - w / 2), Math.max(12, innerWidth - w - 12));
    const bottom = Math.max(12, innerHeight - barRect.top + 12);
    placeBox.style.left = `${left}px`;
    placeBox.style.bottom = `${bottom}px`;
  }

  function closePlaceBox(restoreFocus = false) {
    if (placeBox.hidden) return;
    placeBox.hidden = true;
    weatherBtn.setAttribute('aria-expanded', 'false');
    placeStatus.textContent = '';
    placeStatus.hidden = true;
    placesList.replaceChildren();
    if (restoreFocus && visible) weatherBtn.focus();
  }

  function openPlaceBox() {
    weatherBtn.setAttribute('aria-expanded', 'true');
    placeStatus.textContent = '';
    placeStatus.hidden = true;
    placesList.replaceChildren();
    placeBox.hidden = false;
    positionPlaceBox();
    placeInput.focus();
  }

  function setStatus(text) {
    placeStatus.textContent = text;
    placeStatus.hidden = !text;
    positionPlaceBox();
  }

  function syncState() {
    if (!visible) return;
    const settings = getState().settings;
    weatherBtn.setAttribute('aria-pressed', String(weatherActive(settings)));
    weatherBtn.setAttribute('aria-expanded', String(!placeBox.hidden));
    bhBtn.setAttribute('aria-pressed', String(drawerGranted));
    todoBtn.setAttribute('aria-pressed', String(settings.todoOn === true));
    notesBtn.setAttribute('aria-pressed', String(Boolean(isNotesOpen?.())));
    appsBtn.hidden = !offerGoogleApps;
    appsBtn.setAttribute('aria-pressed', String(Boolean(isGoogleAppsVisibleNow?.())));
  }

  function hide() {
    if (!visible && bar.hidden) return;
    visible = false;
    closePlaceBox(false);
    bar.hidden = true;
    onVisibilityChange?.(false);
  }

  async function refreshGranted() {
    try {
      drawerGranted = Boolean(await hasBookmarksAndHistory?.());
    } catch {
      drawerGranted = false;
    }
    syncState();
  }

  async function showNow() {
    doneCache = true;
    visible = true;
    offerGoogleApps = !isGoogleAppsShown();
    bar.hidden = false;
    syncState();
    refreshGranted();
    onVisibilityChange?.(true);
    return true;
  }

  async function tryShow() {
    if (visible) return true;
    if (doneCache || checking) return false;
    checking = true;
    try {
      const got = await chrome.storage.local.get(FIRST_DAY_KEY).catch(() => ({}));
      const state = got?.[FIRST_DAY_KEY];
      if (state !== 'pending') {
        doneCache = true;
        return false;
      }
      const decision = resolveFirstDay({
        state,
        dialsCount: getDialsCount(),
        blocked: Boolean(isBlocked?.()),
        hidden: typeof document !== 'undefined' && document.visibilityState !== 'visible',
      });
      if (!decision.show) return false;
      await chrome.storage.local.set({ [FIRST_DAY_KEY]: decision.nextState }).catch(() => {});
      return showNow();
    } finally {
      checking = false;
    }
  }

  async function lookUp() {
    const query = placeInput.value.trim();
    if (query.length < 2) {
      placeInput.focus();
      return;
    }
    // Firefox: request locationInfo consent synchronously inside the click gesture before any await.
    const allowed = askWeatherPermission ? askWeatherPermission() : true;
    if (!(await allowed)) return;
    const seq = ++searchSeq;
    setStatus(t('placeSearching'));
    placesList.replaceChildren();
    try {
      const found = await findPlaces(query, uiLanguage());
      if (seq !== searchSeq) return;
      if (!found.length) {
        setStatus(t('placeNotFound'));
        return;
      }
      setStatus('');
      placesList.replaceChildren(...found.map((p) => {
        const b = document.createElement('button');
        b.type = 'button';
        const small = document.createElement('small');
        small.textContent = p.where;
        b.append(p.name, ...(p.where ? [' ', small] : []));
        b.addEventListener('click', () => {
          onChoosePlace({ name: p.name, where: p.where, lat: p.lat, lon: p.lon });
          placeInput.value = '';
          closePlaceBox(true);
          syncState();
        });
        return b;
      }));
      positionPlaceBox();
    } catch {
      if (seq !== searchSeq) return;
      setStatus(t('placeFailed'));
    }
  }

  weatherBtn.addEventListener('click', () => {
    if (weatherActive(getState().settings)) {
      closePlaceBox(false);
      onToggleWeatherOff();
      syncState();
      return;
    }
    if (placeBox.hidden) openPlaceBox();
    else closePlaceBox(true);
  });

  placeGo.addEventListener('click', lookUp);
  placeInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      lookUp();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePlaceBox(true);
    }
  });

  bhBtn.addEventListener('click', async () => {
    // Request permissions synchronously inside the click gesture before any await.
    const granted = onOpenBookmarksHistory();
    const ok = await granted;
    if (!ok) {
      syncState();
      return;
    }
    drawerGranted = true;
    syncState();
  });

  todoBtn.addEventListener('click', () => {
    onToggleTodo();
    syncState();
  });

  notesBtn.addEventListener('click', () => {
    onOpenNotes();
    syncState();
  });

  appsBtn.addEventListener('click', () => {
    onToggleGoogleApps();
    syncState();
  });

  closeBtn.addEventListener('click', () => {
    chrome.storage.local.set({ [FIRST_DAY_KEY]: 'done' }).catch(() => {});
    hide();
  });

  placeBox.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closePlaceBox(true);
    }
  });

  bar.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (!placeBox.hidden) {
      closePlaceBox(true);
      return;
    }
    chrome.storage.local.set({ [FIRST_DAY_KEY]: 'done' }).catch(() => {});
    hide();
  });

  document.addEventListener('pointerdown', (e) => {
    if (!visible || placeBox.hidden) return;
    if (!placeBox.contains(e.target) && !weatherBtn.contains(e.target)) closePlaceBox(false);
  });

  addEventListener('resize', positionPlaceBox);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !doneCache && !visible) tryShow();
  });

  return {
    tryShow,
    isVisible: () => visible && bar.getClientRects().length > 0, // task cards, zen, selecting and the open-tabs bar put it aside (apps.css)
    syncState,
    hide,
    isDone: () => doneCache,
  };
}
