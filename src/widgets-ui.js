// DOM & interaction layer for home page widgets, add-dialog Website/Widget switch, and widget config dialog.
import { t, plural, uiLanguage } from './i18n.js';
import { applyBatch, removeSettingItem, setSettingItem } from './repo.js';
import {
  MAX_WIDGETS, MAX_STORED_WIDGETS, MAX_CLOCK_CITIES, MAX_WIDGET_TITLE, MAX_CITY_LABEL,
  TIMER_MIN_MINUTES, TIMER_MAX_MINUTES, TIMER_DEFAULT_MINUTES, WIDGET_TIMERS_KEY,
  drawableWidgets, moveWidget, removeWidget, widgetRowVisible,
  weekStartFor, weekdayLabels, weekGrid, monthGrid, localDateStr, isValidDateStr,
  countdownState, clockEntry, cityName, searchCities, isKnownTimeZone,
  clampTimerMinutes, timerView, startTimerState, pauseTimerState, resetTimerState, formatTimer,
} from './widgets.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const svgIcon = (id) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
};

const formatDiffLabel = (entry) => {
  if (!entry || !entry.valid) return '';
  if (entry.dayShift < 0) return t('widgetYesterday');
  if (entry.dayShift > 0) return t('widgetTomorrow');
  if (entry.diffMinutes === 0) return t('widgetSameTime');
  const { sign, hours, minutes } = entry.offset;
  const dur = hours && minutes ? t('widgetHoursMinShort', hours, minutes)
    : hours ? t('widgetHoursShort', hours)
    : t('widgetMinutesShort', minutes);
  return t(sign > 0 ? 'widgetAhead' : 'widgetBehind', dur);
};

// Render `plural(days, key)` while visually emphasizing the numeric count when present verbatim.
function appendPluralCount(container, days, key) {
  const text = plural(days, key);
  const numStr = String(days);
  const at = text.indexOf(numStr);
  if (at < 0) {
    container.append(el('span', 'w-countdown-sub', text));
    return;
  }
  const before = text.slice(0, at);
  const after = text.slice(at + numStr.length);
  if (before.trim()) container.append(el('span', 'w-countdown-sub', before.trimEnd()));
  container.append(el('strong', 'w-count-num', numStr));
  if (after.trim()) container.append(el('span', 'w-countdown-sub', after.trimStart()));
}

const formatMonthLabel = (year, month, locale) =>
  new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(year, month, 1));
const formatMonthYearLabel = (year, month, locale) =>
  new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long' }).format(new Date(year, month, 1));
const formatShortDate = (dateStr, locale) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', weekday: 'short' }).format(new Date(y, m - 1, d));
};

export function initWidgets({
  getState, saveAndRender, offerUndo, showError, uid, effectiveQuery, rtl,
  openWeatherFromWidget, openTodosFromWidget, closeDialDialog,
}) {
  const rowEl = document.getElementById('widget-row');
  const menuEl = document.getElementById('widget-menu');
  const calPopEl = document.getElementById('widget-cal-popover');
  const editDialog = document.getElementById('widget-edit-dialog');
  const editForm = document.getElementById('widget-edit-form');
  const editHeading = document.getElementById('widget-edit-heading');
  const editFields = document.getElementById('widget-edit-fields');
  const pickerPanel = document.getElementById('widget-picker-panel');

  let timersMap = {};
  let timersLoaded = false;
  let clockTimerId = null;
  let secondIntervalId = null;
  let drawnDay = ''; // the date the row shows; a tab left open past midnight draws it again
  let menuWidgetId = null;
  let menuTrigger = null;
  let menuRestoreFocus = false;
  let closedByPress = null; // the card button whose open menu or month the current press closes
  let calTrigger = null;
  let calMonth = { year: new Date().getFullYear(), month: new Date().getMonth() };
  let editingWidgetId = null;
  let editingKind = null;
  let editingCities = [];
  let lastFocus = null;

  const widgetsOf = () => Array.isArray(getState().settings.widgets) ? getState().settings.widgets : [];
  const labelOf = (w) => {
    if (w.kind === 'calendar') return t('widgetCalendar');
    if (w.kind === 'countdown') return w.title || t('widgetCountdown');
    if (w.kind === 'clock') return t('widgetClock');
    if (w.kind === 'timer') return t('widgetTimer');
    return w.kind;
  };

  async function loadTimers() {
    try {
      const got = await chrome.storage.local.get(WIDGET_TIMERS_KEY);
      timersMap = got[WIDGET_TIMERS_KEY] && typeof got[WIDGET_TIMERS_KEY] === 'object' ? got[WIDGET_TIMERS_KEY] : {};
    } catch {
      timersMap = {};
    }
    timersLoaded = true;
  }

  async function writeTimerRecord(id, record) {
    const got = await chrome.storage.local.get(WIDGET_TIMERS_KEY).catch(() => ({}));
    const current = got[WIDGET_TIMERS_KEY] && typeof got[WIDGET_TIMERS_KEY] === 'object' ? { ...got[WIDGET_TIMERS_KEY] } : {};
    if (record) current[id] = record;
    else delete current[id];
    timersMap = current;
    await chrome.storage.local.set({ [WIDGET_TIMERS_KEY]: current });
  }

  // ---------- Calendar popover ----------
  function renderCalendarPopover() {
    if (!calPopEl) return;
    const locale = uiLanguage();
    const weekStart = weekStartFor(locale);
    const today = localDateStr(new Date());
    const head = el('div', 'w-pop-head');
    head.append(el('strong', 'w-pop-title', formatMonthYearLabel(calMonth.year, calMonth.month, locale)));
    const todayBtn = el('button', 'w-pop-today', t('widgetToday'));
    todayBtn.type = 'button';
    todayBtn.addEventListener('click', () => {
      const now = new Date();
      calMonth = { year: now.getFullYear(), month: now.getMonth() };
      renderCalendarPopover();
    });
    const prev = el('button', 'w-pop-nav', rtl() ? '›' : '‹');
    prev.type = 'button';
    prev.setAttribute('aria-label', t('widgetPrevMonth'));
    prev.addEventListener('click', () => {
      const d = new Date(calMonth.year, calMonth.month - 1, 1);
      calMonth = { year: d.getFullYear(), month: d.getMonth() };
      renderCalendarPopover();
    });
    const next = el('button', 'w-pop-nav', rtl() ? '‹' : '›');
    next.type = 'button';
    next.setAttribute('aria-label', t('widgetNextMonth'));
    next.addEventListener('click', () => {
      const d = new Date(calMonth.year, calMonth.month + 1, 1);
      calMonth = { year: d.getFullYear(), month: d.getMonth() };
      renderCalendarPopover();
    });
    head.append(todayBtn, prev, next);

    const grid = el('div', 'w-pop-grid');
    for (const lbl of weekdayLabels(locale, weekStart)) grid.append(el('span', 'w-cal-dow', lbl));
    for (const cell of monthGrid(calMonth.year, calMonth.month, weekStart, today)) {
      const d = el('span', 'w-cal-day', String(cell.day));
      if (cell.isToday) { d.classList.add('is-today'); d.setAttribute('aria-current', 'date'); }
      if (!cell.inMonth) d.classList.add('is-outside');
      grid.append(d);
    }
    calPopEl.replaceChildren(head, grid);
  }

  function openCalendarPopover(trigger) {
    if (!calPopEl || closedByPress === trigger) return;
    calTrigger = trigger;
    const now = new Date();
    calMonth = { year: now.getFullYear(), month: now.getMonth() };
    renderCalendarPopover();
    if (!calPopEl.matches(':popover-open')) calPopEl.showPopover();
    const r = trigger.getBoundingClientRect();
    const w = calPopEl.offsetWidth || 312;
    const h = calPopEl.offsetHeight || 280;
    const left = Math.max(8, Math.min(rtl() ? r.right - w : r.left, innerWidth - w - 8));
    const below = r.bottom + 8;
    const top = below + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : below;
    calPopEl.style.left = `${left}px`;
    calPopEl.style.top = `${top}px`;
    calPopEl.querySelector('.w-pop-today')?.focus();
  }

  calPopEl?.addEventListener('toggle', (e) => {
    if (e.newState === 'closed' && calTrigger) {
      const back = calTrigger;
      calTrigger = null;
      if (back.isConnected) back.focus();
    }
  });

  // ---------- Card ⋯ menu ----------
  function closeMenu(restoreFocus = false) {
    menuRestoreFocus = restoreFocus;
    if (menuEl?.matches(':popover-open')) menuEl.hidePopover();
  }

  function openWidgetMenu(e, widget, trigger) {
    e.stopPropagation();
    if (!menuEl) return;
    if (closedByPress === trigger) return;
    menuWidgetId = widget.id;
    menuTrigger = trigger;
    menuRestoreFocus = false;
    const list = drawableWidgets(widgetsOf());
    const idx = list.findIndex((w) => w.id === widget.id);
    const editBtn = menuEl.querySelector('#widget-menu-edit');
    const leftBtn = menuEl.querySelector('#widget-menu-left');
    const rightBtn = menuEl.querySelector('#widget-menu-right');
    editBtn.hidden = widget.kind === 'calendar';
    const many = list.length > 1;
    leftBtn.hidden = !many || idx <= 0;
    rightBtn.hidden = !many || idx >= list.length - 1;
    if (!menuEl.matches(':popover-open')) menuEl.showPopover();
    trigger.setAttribute('aria-expanded', 'true');
    const r = trigger.getBoundingClientRect();
    const [w, h] = [menuEl.offsetWidth, menuEl.offsetHeight];
    const left = Math.max(8, Math.min(rtl() ? r.left : r.right - w, innerWidth - w - 8));
    const top = r.bottom + 6 + h > innerHeight - 8 ? Math.max(8, r.top - h - 6) : r.bottom + 6;
    menuEl.style.left = `${left}px`;
    menuEl.style.top = `${top}px`;
    [...menuEl.querySelectorAll('button')].find((b) => !b.hidden)?.focus();
  }

  menuEl?.addEventListener('toggle', (e) => {
    if (e.newState === 'closed' && menuTrigger) {
      menuTrigger.setAttribute('aria-expanded', 'false');
      const back = menuTrigger;
      const shouldFocus = menuRestoreFocus;
      menuTrigger = null;
      menuRestoreFocus = false;
      if (shouldFocus && !editDialog?.open && back.isConnected) back.focus();
    }
  });
  addEventListener('scroll', () => {
    if (menuEl?.matches(':popover-open')) closeMenu(false);
  }, { passive: true, capture: true });
  // An auto popover closes on the press, before the click on its own button, which would open it again.
  addEventListener('pointerdown', (e) => {
    const button = e.target.closest?.('.w-more, .w-cal-btn');
    const open = button === menuTrigger ? menuEl : button === calTrigger ? calPopEl : null;
    closedByPress = button && open?.matches(':popover-open') ? button : null;
  }, true);
  addEventListener('pointerup', () => setTimeout(() => { closedByPress = null; }), true); // after the click
  menuEl?.addEventListener('keydown', (e) => {
    const items = [...menuEl.querySelectorAll('button')].filter((b) => !b.hidden);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !items.length) return;
    e.preventDefault();
    const now = items.indexOf(document.activeElement);
    items[(now + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  });
  menuEl?.querySelector('#widget-menu-edit')?.addEventListener('click', () => {
    const w = widgetsOf().find((x) => x.id === menuWidgetId);
    const back = menuTrigger;
    closeMenu(false);
    if (w && w.kind !== 'calendar') openEditDialog(w.kind, w, back);
  });
  menuEl?.querySelector('#widget-menu-left')?.addEventListener('click', () => {
    const id = menuWidgetId;
    closeMenu(false);
    const next = moveWidget(widgetsOf(), id, -1); // array order, same as group menu's moveLeft
    const ops = next.map((w, pos) => ({ kind: 'setting_item', setKey: 'widgets', itemId: w.id, value: { ...w, pos }, deleted: false }));
    applyBatch(ops, { op: 'reorderWidgets' }).then(() => {
      saveAndRender();
      rowEl?.querySelector(`[data-widget-id="${CSS.escape(id)}"] .w-more`)?.focus();
    }).catch((err) => showError(err.message));
  });
  menuEl?.querySelector('#widget-menu-right')?.addEventListener('click', () => {
    const id = menuWidgetId;
    closeMenu(false);
    const next = moveWidget(widgetsOf(), id, 1); // array order, same as group menu's moveRight
    const ops = next.map((w, pos) => ({ kind: 'setting_item', setKey: 'widgets', itemId: w.id, value: { ...w, pos }, deleted: false }));
    applyBatch(ops, { op: 'reorderWidgets' }).then(() => {
      saveAndRender();
      rowEl?.querySelector(`[data-widget-id="${CSS.escape(id)}"] .w-more`)?.focus();
    }).catch((err) => showError(err.message));
  });
  menuEl?.querySelector('#widget-menu-remove')?.addEventListener('click', async () => {
    const current = widgetsOf();
    const index = current.findIndex((x) => x.id === menuWidgetId);
    const target = current[index];
    closeMenu(false);
    if (!target) return;
    const timer = timersMap[target.id]; // a running timer runs on after Undo
    if (timer) writeTimerRecord(target.id, null).catch(() => {});
    const res = await removeSettingItem('widgets', target.id);
    saveAndRender();
    offerUndo(t('widgetRemoved', labelOf(target)), { kind: 'removeWidget', undoId: res.undoId, widget: target, index, timer });
  });

  // ---------- Card builders ----------
  function buildCalendarCard() {
    const locale = uiLanguage();
    const now = new Date();
    const weekStart = weekStartFor(locale);
    const btn = el('button', 'w-cal-btn');
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'dialog');
    const head = el('div', 'w-cal-head');
    head.append(el('strong', '', formatMonthLabel(now.getFullYear(), now.getMonth(), locale)), el('span', 'w-cal-hint', t('widgetOpenMonth')));
    const grid = el('div', 'w-cal-grid');
    for (const lbl of weekdayLabels(locale, weekStart)) grid.append(el('span', 'w-cal-dow', lbl));
    for (const cell of weekGrid(now, weekStart)) {
      const d = el('span', 'w-cal-day', String(cell.day));
      if (cell.isToday) { d.classList.add('is-today'); d.setAttribute('aria-current', 'date'); }
      grid.append(d);
    }
    btn.append(head, grid);
    btn.addEventListener('click', () => openCalendarPopover(btn));
    return btn;
  }

  function buildCountdownCard(w) {
    const locale = uiLanguage();
    const wrap = el('div', 'w-countdown');
    wrap.append(el('span', 'w-countdown-title', w.title || t('widgetCountdown')));
    const info = countdownState(w.date, new Date());
    if (!info.valid) {
      wrap.append(el('span', 'w-invalid', t('widgetInvalidDate')));
      return wrap;
    }
    const main = el('div', 'w-countdown-main');
    if (info.phase === 'today') {
      main.append(el('strong', 'w-countdown-today', t('widgetToday')));
    } else {
      appendPluralCount(main, info.days, info.phase === 'future' ? 'widgetDaysLeft' : 'widgetDaysSince');
    }
    main.append(el('span', 'w-countdown-sub', `· ${formatShortDate(w.date, locale)}`));
    wrap.append(main);
    return wrap;
  }

  function buildClockCard(w) {
    const list = el('div', 'w-clock-list');
    const now = new Date();
    const locale = uiLanguage();
    const mode = getState().settings.clock24 || '';
    for (const c of (w.cities || []).slice(0, MAX_CLOCK_CITIES)) {
      const line = el('div', 'w-clock-row');
      const name = c.label?.trim() || cityName(c.zone, locale);
      line.append(el('span', 'w-clock-city', name));
      if (!isKnownTimeZone(c.zone)) {
        line.append(el('span', 'w-invalid', t('widgetUnknownZone')));
      } else {
        const entry = clockEntry(c.zone, now, locale, mode);
        line.append(el('span', 'w-clock-diff', formatDiffLabel(entry)));
        line.append(el('strong', 'w-clock-time', entry.time));
      }
      list.append(line);
    }
    return list;
  }

  function buildTimerCard(w) {
    const view = timerView(timersMap[w.id], w.minutes, Date.now());
    const wrap = el('div', 'w-timer');
    wrap.dataset.timerId = w.id;
    wrap.dataset.status = view.status;
    wrap.classList.toggle('is-done', view.status === 'done');
    const readout = el('strong', 'w-timer-time', view.status === 'done' ? t('widgetTimerDone') : formatTimer(view.remainingMs));
    const actions = el('div', 'w-timer-actions');
    if (view.status === 'running') {
      const pause = el('button', 'w-timer-btn', t('widgetTimerPause'));
      pause.type = 'button';
      pause.addEventListener('click', () => {
        writeTimerRecord(w.id, pauseTimerState(timersMap[w.id], w.minutes, Date.now())).then(() => updateTimerDisplays()).catch(() => {});
      });
      const reset = el('button', 'w-timer-btn secondary', t('widgetTimerReset'));
      reset.type = 'button';
      reset.addEventListener('click', () => {
        writeTimerRecord(w.id, resetTimerState(w.minutes)).then(() => updateTimerDisplays()).catch(() => {});
      });
      actions.append(pause, reset);
    } else if (view.status === 'paused') {
      const resume = el('button', 'w-timer-btn', t('widgetTimerResume'));
      resume.type = 'button';
      resume.addEventListener('click', () => {
        chrome.permissions?.request?.({ permissions: ['notifications'] })?.catch?.(() => {}); // first: within click
        writeTimerRecord(w.id, startTimerState(timersMap[w.id], w.minutes, Date.now())).then(() => updateTimerDisplays()).catch(() => {});
      });
      const reset = el('button', 'w-timer-btn secondary', t('widgetTimerReset'));
      reset.type = 'button';
      reset.addEventListener('click', () => {
        writeTimerRecord(w.id, resetTimerState(w.minutes)).then(() => updateTimerDisplays()).catch(() => {});
      });
      actions.append(resume, reset);
    } else if (view.status === 'done') {
      const reset = el('button', 'w-timer-btn', t('widgetTimerReset'));
      reset.type = 'button';
      reset.addEventListener('click', () => {
        writeTimerRecord(w.id, resetTimerState(w.minutes)).then(() => updateTimerDisplays()).catch(() => {});
      });
      actions.append(reset);
    } else {
      const start = el('button', 'w-timer-btn', t('widgetTimerStart'));
      start.type = 'button';
      start.addEventListener('click', () => {
        chrome.permissions?.request?.({ permissions: ['notifications'] })?.catch?.(() => {}); // first: within click
        writeTimerRecord(w.id, startTimerState(timersMap[w.id], w.minutes, Date.now())).then(() => updateTimerDisplays()).catch(() => {});
      });
      actions.append(start);
    }
    wrap.append(readout, actions);
    return wrap;
  }

  function buildCard(w) {
    const card = el('section', 'w-card');
    card.dataset.widgetId = w.id;
    card.dataset.widgetKind = w.kind;
    card.setAttribute('aria-label', labelOf(w));
    if (w.kind === 'calendar') card.append(buildCalendarCard());
    else if (w.kind === 'countdown') card.append(buildCountdownCard(w));
    else if (w.kind === 'clock') card.append(buildClockCard(w));
    else if (w.kind === 'timer') {
      card.append(buildTimerCard(w));
      // Persistent live region so screen readers announce "Time's up" when status transitions to done.
      const live = el('span', 'vh w-timer-live');
      live.setAttribute('role', 'status');
      live.setAttribute('aria-live', 'polite');
      card.append(live);
    }
    const more = el('button', 'w-more');
    more.type = 'button';
    more.setAttribute('aria-label', t('widgetMenu'));
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.append(svgIcon('i-more'));
    more.addEventListener('click', (e) => openWidgetMenu(e, w, more));
    card.append(more);
    return card;
  }

  // ---------- Ticking (minute-aligned clocks, 1s timer only while running & visible) ----------
  function stopTimers() {
    clearTimeout(clockTimerId);
    clockTimerId = null;
    clearInterval(secondIntervalId);
    secondIntervalId = null;
  }

  function scheduleClockTick() {
    clearTimeout(clockTimerId);
    clockTimerId = null;
    if (document.hidden || !rowEl || rowEl.hidden) return;
    if (!drawableWidgets(widgetsOf()).some((w) => w.kind !== 'timer')) return; // a timer counts on its own
    const now = Date.now();
    clockTimerId = setTimeout(() => {
      updateClockDisplays();
      scheduleClockTick();
    }, 60_000 - (now % 60_000));
  }

  function updateClockDisplays() {
    if (!rowEl || rowEl.hidden) return;
    if (drawnDay !== localDateStr()) { renderRow(); return; }
    const list = drawableWidgets(widgetsOf());
    for (const w of list) {
      if (w.kind !== 'clock') continue;
      const card = rowEl.querySelector(`[data-widget-id="${CSS.escape(w.id)}"]`);
      const oldList = card?.querySelector('.w-clock-list');
      if (oldList) oldList.replaceWith(buildClockCard(w));
    }
  }

  function syncTimerInterval() {
    clearInterval(secondIntervalId);
    secondIntervalId = null;
    if (document.hidden || !rowEl || rowEl.hidden) return;
    const now = Date.now();
    const anyRunning = drawableWidgets(widgetsOf()).some((w) => w.kind === 'timer' && timerView(timersMap[w.id], w.minutes, now).status === 'running');
    if (!anyRunning) return;
    secondIntervalId = setInterval(() => {
      if (document.hidden) { syncTimerInterval(); return; }
      updateTimerDisplays(true);
    }, 1000);
  }

  function updateTimerDisplays(fromTick = false) {
    if (!rowEl || rowEl.hidden) { syncTimerInterval(); return; }
    const now = Date.now();
    const list = drawableWidgets(widgetsOf());
    let runningLeft = false;
    for (const w of list) {
      if (w.kind !== 'timer') continue;
      const view = timerView(timersMap[w.id], w.minutes, now);
      if (view.status === 'running') runningLeft = true;
      const card = rowEl.querySelector(`[data-widget-id="${CSS.escape(w.id)}"]`);
      if (!card) continue;
      const wrap = card.querySelector('.w-timer');
      const readout = wrap?.querySelector('.w-timer-time');
      if (fromTick && view.status === 'running' && readout) {
        readout.textContent = formatTimer(view.remainingMs);
      } else if (wrap) {
        const prevStatus = wrap.dataset.status;
        const focused = wrap.contains(document.activeElement);
        const fresh = buildTimerCard(w);
        wrap.replaceWith(fresh);
        const live = card.querySelector('.w-timer-live');
        if (live) {
          if (view.status === 'done' && prevStatus !== 'done') live.textContent = t('widgetTimerDone');
          else if (view.status !== 'done') live.textContent = '';
        }
        if (focused) fresh.querySelector('button')?.focus(); // Start became Pause: the keyboard stays there
      }
    }
    if (!runningLeft && secondIntervalId) syncTimerInterval();
    else if (runningLeft && !secondIntervalId) syncTimerInterval();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopTimers();
      return;
    }
    updateClockDisplays();
    updateTimerDisplays();
    scheduleClockTick();
  });

  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== 'local' || !(WIDGET_TIMERS_KEY in changes)) return;
    const next = changes[WIDGET_TIMERS_KEY].newValue;
    timersMap = next && typeof next === 'object' ? next : {};
    updateTimerDisplays();
    syncTimerInterval();
  });

  // ---------- Render home row ----------
  function captureRowFocus() {
    if (!rowEl || !rowEl.contains(document.activeElement)) return null;
    const active = document.activeElement;
    const card = active.closest('[data-widget-id]');
    if (!card) return null;
    const widgetId = card.dataset.widgetId;
    if (active.classList.contains('w-more')) return { widgetId, sel: '.w-more', index: 0 };
    if (active.classList.contains('w-cal-btn')) return { widgetId, sel: '.w-cal-btn', index: 0 };
    if (active.classList.contains('w-timer-btn')) {
      const all = [...card.querySelectorAll('.w-timer-btn')];
      return { widgetId, sel: '.w-timer-btn', index: Math.max(0, all.indexOf(active)) };
    }
    return null;
  }

  function restoreRowFocus(saved) {
    if (!saved || !rowEl) return;
    const card = rowEl.querySelector(`[data-widget-id="${CSS.escape(saved.widgetId)}"]`);
    if (!card) return;
    const candidates = card.querySelectorAll(saved.sel);
    (candidates[saved.index] || candidates[0] || card.querySelector('.w-more'))?.focus();
  }

  function renderRow() {
    if (!rowEl) return;
    const state = getState();
    const visible = widgetRowVisible({
      widgets: state.settings.widgets,
      homeView: document.body.dataset.homeView,
      searchText: effectiveQuery(),
      zen: document.body.classList.contains('zen'),
    });
    const savedFocus = visible ? captureRowFocus() : null;
    rowEl.hidden = !visible;
    if (!visible) {
      rowEl.replaceChildren();
      stopTimers();
      return;
    }
    drawnDay = localDateStr();
    const list = drawableWidgets(state.settings.widgets);
    rowEl.style.setProperty('--w-count', String(list.length));
    rowEl.replaceChildren(...list.map(buildCard));
    restoreRowFocus(savedFocus);
    scheduleClockTick();
    syncTimerInterval();
  }

  // ---------- Widget edit dialog ----------
  function renderCityEditor() {
    const locale = uiLanguage();
    const now = new Date();
    const mode = getState().settings.clock24 || '';
    const selectedUl = editFields.querySelector('#w-city-selected');
    const searchInput = editFields.querySelector('#w-city-search');
    const resultsUl = editFields.querySelector('#w-city-results');
    if (!selectedUl || !resultsUl || !searchInput) return;

    if (!editingCities.length) {
      selectedUl.replaceChildren(el('li', 'hint', t('widgetCityEmpty')));
    } else {
      selectedUl.replaceChildren(...editingCities.map((c, idx) => {
        const li = el('li', 'w-city-chip');
        const input = document.createElement('input');
        input.type = 'text';
        input.maxLength = MAX_CITY_LABEL;
        input.value = c.label || '';
        input.placeholder = cityName(c.zone, locale);
        input.setAttribute('aria-label', t('widgetCityLabel'));
        input.addEventListener('input', () => { editingCities[idx].label = input.value; });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' && !e.isComposing) e.preventDefault(); // do not submit the dialog
        });
        const zoneTag = el('small', '', c.zone.split('/').pop().replace(/_/g, ' '));
        const rem = el('button', 'w-city-remove');
        rem.type = 'button';
        rem.setAttribute('aria-label', t('widgetRemove'));
        rem.append(svgIcon('i-close'));
        rem.addEventListener('click', () => {
          editingCities.splice(idx, 1);
          renderCityEditor();
        });
        li.append(input, zoneTag, rem);
        return li;
      }));
    }

    const q = searchInput.value;
    const matches = searchCities(q, locale, 40);
    if (!matches.length) {
      resultsUl.replaceChildren(el('li', 'hint', t('widgetCityNoMatch')));
      return;
    }
    const atLimit = editingCities.length >= MAX_CLOCK_CITIES;
    resultsUl.replaceChildren(...matches.map((m) => {
      const li = document.createElement('li');
      const btn = el('button', 'w-city-option');
      btn.type = 'button';
      const already = editingCities.some((c) => c.zone === m.zone);
      btn.disabled = already || atLimit;
      const entry = clockEntry(m.zone, now, locale, mode);
      btn.append(
        el('strong', '', m.name),
        el('span', 'w-city-opt-sub', [m.countryName, m.zone].filter(Boolean).join(' · ')),
        el('span', 'w-city-opt-off', entry.valid ? entry.time : ''),
      );
      btn.addEventListener('click', () => {
        if (editingCities.length >= MAX_CLOCK_CITIES) {
          showError(t('widgetCityLimit', MAX_CLOCK_CITIES), true);
          return;
        }
        if (editingCities.some((c) => c.zone === m.zone)) return;
        editingCities.push({ zone: m.zone, label: m.aliasLabel || '' });
        renderCityEditor();
      });
      li.append(btn);
      return li;
    }));
  }

  function openEditDialog(kind, existing = null, returnTo = null) {
    if (!editDialog || !editForm || !editFields) return;
    lastFocus = returnTo || document.activeElement;
    editingWidgetId = existing?.id || null;
    editingKind = kind;
    editFields.replaceChildren();
    editHeading.textContent = t(kind === 'countdown' ? 'widgetCountdown' : kind === 'clock' ? 'widgetClock' : 'widgetTimer');

    if (kind === 'countdown') {
      const titleField = el('label', 'field');
      titleField.append(el('span', '', t('widgetTitleLabel')));
      const titleInput = document.createElement('input');
      titleInput.type = 'text';
      titleInput.name = 'title';
      titleInput.maxLength = MAX_WIDGET_TITLE;
      titleInput.placeholder = t('widgetTitlePlaceholder');
      titleInput.value = existing?.title || '';
      titleField.append(titleInput);

      const dateField = el('label', 'field');
      dateField.append(el('span', '', t('widgetDateLabel')));
      const dateInput = document.createElement('input');
      dateInput.type = 'date';
      dateInput.name = 'date';
      dateInput.required = true;
      dateInput.value = existing?.date && isValidDateStr(existing.date) ? existing.date : localDateStr(new Date(Date.now() + 7 * 86_400_000));
      dateField.append(dateInput);

      editFields.append(titleField, dateField);
    } else if (kind === 'clock') {
      const locale = uiLanguage();
      const localTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      editingCities = existing?.cities?.length
        ? existing.cities.map((c) => ({ zone: c.zone, label: c.label || '' }))
        : ['Asia/Tokyo', 'Europe/London', 'America/New_York'].filter((z) => z !== localTz && isKnownTimeZone(z)).slice(0, 3).map((zone) => ({ zone, label: '' }));
      const selectedUl = el('ul', 'w-city-selected');
      selectedUl.id = 'w-city-selected';
      const searchInput = document.createElement('input');
      searchInput.type = 'search';
      searchInput.id = 'w-city-search';
      searchInput.placeholder = t('widgetCitySearch');
      searchInput.setAttribute('aria-label', t('widgetCitySearch'));
      searchInput.autocomplete = 'off';
      const resultsUl = el('ul', 'w-city-results');
      resultsUl.id = 'w-city-results';
      searchInput.addEventListener('input', renderCityEditor);
      searchInput.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        if (editingCities.length >= MAX_CLOCK_CITIES) {
          showError(t('widgetCityLimit', MAX_CLOCK_CITIES), true);
          return;
        }
        const first = searchCities(searchInput.value, uiLanguage(), 40)
          .find((m) => !editingCities.some((c) => c.zone === m.zone));
        if (!first) return;
        editingCities.push({ zone: first.zone, label: first.aliasLabel || '' });
        searchInput.value = '';
        renderCityEditor();
        searchInput.focus();
      });
      editFields.append(selectedUl, searchInput, resultsUl);
      renderCityEditor();
    } else if (kind === 'timer') {
      const minField = el('label', 'field');
      minField.append(el('span', '', t('widgetTimerMinutes')));
      const minInput = document.createElement('input');
      minInput.type = 'number';
      minInput.name = 'minutes';
      minInput.min = String(TIMER_MIN_MINUTES);
      minInput.max = String(TIMER_MAX_MINUTES);
      minInput.required = true;
      minInput.value = String(clampTimerMinutes(existing?.minutes ?? TIMER_DEFAULT_MINUTES));
      minField.append(minInput);

      const presets = el('div', 'w-timer-presets');
      const syncChips = () => {
        const cur = clampTimerMinutes(minInput.value);
        for (const btn of presets.querySelectorAll('.w-preset-chip')) {
          btn.setAttribute('aria-pressed', String(Number(btn.dataset.min) === cur));
        }
      };
      for (const m of [5, 15, 25, 45, 60]) {
        const chip = el('button', 'w-preset-chip', `${m}`);
        chip.type = 'button';
        chip.dataset.min = String(m);
        chip.addEventListener('click', () => {
          minInput.value = String(m);
          syncChips();
        });
        presets.append(chip);
      }
      minInput.addEventListener('input', syncChips);
      syncChips();
      editFields.append(minField, presets);
    }

    editDialog.returnValue = '';
    editDialog.showModal();
  }

  editDialog?.addEventListener('close', () => {
    const returnTo = lastFocus;
    lastFocus = null;
    if (editDialog.returnValue !== 'save') {
      if (returnTo?.isConnected) returnTo.focus();
      return;
    }
    const list = [...widgetsOf()];
    if (!editingWidgetId && (drawableWidgets(list).length >= MAX_WIDGETS || list.length >= MAX_STORED_WIDGETS)) {
      showError(t('widgetLimit', MAX_WIDGETS), true);
      return;
    }
    let nextWidget = null;
    if (editingKind === 'countdown') {
      const title = (editForm.title?.value || '').trim().slice(0, MAX_WIDGET_TITLE);
      const date = editForm.date?.value || '';
      if (!isValidDateStr(date)) { showError(t('widgetInvalidDate')); return; }
      nextWidget = { id: editingWidgetId || uid(), kind: 'countdown', title, date };
    } else if (editingKind === 'clock') {
      const cities = editingCities.slice(0, MAX_CLOCK_CITIES).map((c) => {
        const lbl = (c.label || '').trim().slice(0, MAX_CITY_LABEL);
        return lbl ? { zone: c.zone, label: lbl } : { zone: c.zone };
      });
      if (!cities.length) return;
      nextWidget = { id: editingWidgetId || uid(), kind: 'clock', cities };
    } else if (editingKind === 'timer') {
      const minutes = clampTimerMinutes(editForm.minutes?.value);
      nextWidget = { id: editingWidgetId || uid(), kind: 'timer', minutes };
      if (editingWidgetId) {
        const curView = timerView(timersMap[editingWidgetId], minutes, Date.now());
        if (curView.status === 'idle') writeTimerRecord(editingWidgetId, resetTimerState(minutes)).catch(() => {});
      }
    }
    if (!nextWidget) return;
    const prevIdx = editingWidgetId ? list.findIndex((w) => w.id === editingWidgetId) : -1;
    const pos = prevIdx >= 0 ? prevIdx : list.length;
    setSettingItem('widgets', nextWidget.id, { ...nextWidget, pos }).then(() => saveAndRender()).catch((err) => showError(err.message));
  });

  // ---------- Add-dialog Widget Picker ----------
  function previewCalendar() {
    const locale = uiLanguage();
    const now = new Date();
    const weekStart = weekStartFor(locale);
    const wrap = el('span', 'widget-choice-preview');
    const head = el('div', 'w-cal-head');
    head.append(el('strong', '', formatMonthLabel(now.getFullYear(), now.getMonth(), locale)));
    const grid = el('div', 'w-cal-grid');
    for (const lbl of weekdayLabels(locale, weekStart)) grid.append(el('span', 'w-cal-dow', lbl));
    for (const cell of weekGrid(now, weekStart)) {
      const d = el('span', 'w-cal-day', String(cell.day));
      if (cell.isToday) d.classList.add('is-today');
      grid.append(d);
    }
    wrap.append(head, grid);
    return wrap;
  }

  function previewCountdown() {
    const locale = uiLanguage();
    const target = localDateStr(new Date(Date.now() + 4 * 86_400_000));
    const wrap = el('span', 'widget-choice-preview');
    const inner = el('span', 'w-countdown');
    inner.append(el('span', 'w-countdown-title', t('widgetCountdown')));
    const main = el('span', 'w-countdown-main');
    appendPluralCount(main, 4, 'widgetDaysLeft');
    main.append(el('span', 'w-countdown-sub', `· ${formatShortDate(target, locale)}`));
    inner.append(main);
    wrap.append(inner);
    return wrap;
  }

  function previewClock() {
    const locale = uiLanguage();
    const now = new Date();
    const mode = getState().settings.clock24 || '';
    const wrap = el('span', 'widget-choice-preview');
    const list = el('span', 'w-clock-list');
    for (const z of ['Asia/Tokyo', 'Europe/London', 'America/New_York']) {
      const row = el('div', 'w-clock-row');
      const entry = clockEntry(z, now, locale, mode);
      row.append(
        el('span', 'w-clock-city', cityName(z, locale)),
        el('span', 'w-clock-diff', formatDiffLabel(entry)),
        el('strong', 'w-clock-time', entry.valid ? entry.time : ''),
      );
      list.append(row);
    }
    wrap.append(list);
    return wrap;
  }

  function previewTimer() {
    const wrap = el('span', 'widget-choice-preview');
    const inner = el('span', 'w-timer');
    inner.append(el('strong', 'w-timer-time', '25:00'), el('span', 'w-timer-btn', t('widgetTimerStart')));
    wrap.append(inner);
    return wrap;
  }

  function chooseWidgetKind(kind) {
    const list = widgetsOf();
    if (drawableWidgets(list).length >= MAX_WIDGETS || list.length >= MAX_STORED_WIDGETS) {
      showError(t('widgetLimit', MAX_WIDGETS), true);
      return;
    }
    if (kind === 'calendar') {
      const widget = { id: uid(), kind: 'calendar', pos: list.length };
      closeDialDialog();
      setSettingItem('widgets', widget.id, widget).then(() => saveAndRender()).catch((err) => showError(err.message));
      return;
    }
    closeDialDialog();
    openEditDialog(kind);
  }

  function renderPicker() {
    if (!pickerPanel) return;
    const state = getState();
    const list = widgetsOf();
    const atMax = drawableWidgets(list).length >= MAX_WIDGETS || list.length >= MAX_STORED_WIDGETS;
    const grid = el('div', 'widget-picker-grid');
    const items = [
      ['calendar', 'widgetCalendar', 'widgetCalendarDesc', previewCalendar],
      ['countdown', 'widgetCountdown', 'widgetCountdownDesc', previewCountdown],
      ['clock', 'widgetClock', 'widgetClockDesc', previewClock],
      ['timer', 'widgetTimer', 'widgetTimerDesc', previewTimer],
    ];
    for (const [kind, nameKey, descKey, makePreview] of items) {
      const btn = el('button', 'widget-choice');
      btn.type = 'button';
      btn.dataset.widgetKind = kind;
      btn.disabled = atMax;
      const meta = el('span', 'widget-choice-meta');
      const copy = el('span', 'widget-choice-copy');
      copy.append(el('strong', '', t(nameKey)), el('span', '', t(descKey)));
      const plus = el('span', 'widget-choice-plus');
      plus.append(svgIcon('i-plus'));
      meta.append(copy, plus);
      btn.append(makePreview(), meta);
      btn.addEventListener('click', () => chooseWidgetKind(kind));
      grid.append(btn);
    }

    const weatherOn = Boolean(state.settings.weatherOn);
    const todoOn = Boolean(state.settings.todoOn);
    const foot = el('div', 'widget-picker-foot');
    foot.hidden = weatherOn && todoOn;
    foot.append(el('span', 'widget-picker-foot-text', t('widgetAlreadyHave')));
    const weatherBtn = el('button', 'btn secondary', t('widgetWeatherBtn'));
    weatherBtn.type = 'button';
    weatherBtn.hidden = weatherOn;
    weatherBtn.addEventListener('click', () => { openWeatherFromWidget(); });
    const todoBtn = el('button', 'btn secondary', t('widgetTodoBtn'));
    todoBtn.type = 'button';
    todoBtn.hidden = todoOn;
    todoBtn.addEventListener('click', () => { openTodosFromWidget(); });
    foot.append(weatherBtn, todoBtn);

    pickerPanel.replaceChildren(...(atMax ? [el('p', 'hint widget-picker-full', t('widgetLimit', MAX_WIDGETS))] : []), grid, foot);
  }

  return {
    preload: () => (timersLoaded ? Promise.resolve() : loadTimers()),
    renderRow,
    renderPicker,
    openEditDialog,
    restoreTimer: (id, record) => writeTimerRecord(id, record).then(() => updateTimerDisplays()).catch(() => {}),
  };
}
