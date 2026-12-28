// Google apps launcher button and popover panel (no network, no new permissions).
// Uses the bundled pack icons in sites/icons/*.webp and adds dials through the caller's existing add path.
import { normalizePackLocale } from './sitepack.js';
import { ownGroups, sameUrl } from './merge.js';

const CHINESE_LOCALES = new Set(['zh_CN', 'zh_TW', 'zh']);

// Twelve Google apps in launcher order. `iconBg`: 'light' wraps transparent marks on a white plate; 'youtube' backs
// the red play mark as in the design mock; undefined renders full-bleed rounded squares.
export const GOOGLE_APPS = Object.freeze([
  { key: 'gmail', url: 'https://mail.google.com', name: 'Gmail' },
  { key: 'gdrive', url: 'https://drive.google.com', nameKey: 'appDrive' },
  { key: 'gcalendar', url: 'https://calendar.google.com', nameKey: 'appCalendar' },
  { key: 'gdocs', url: 'https://docs.google.com', nameKey: 'appDocs' },
  { key: 'gsheets', url: 'https://sheets.google.com', nameKey: 'appSheets' },
  { key: 'gmaps', url: 'https://maps.google.com', nameKey: 'appMaps', iconBg: 'light' },
  { key: 'gphotos', url: 'https://photos.google.com', nameKey: 'appPhotos', iconBg: 'light' },
  { key: 'gtranslate', url: 'https://translate.google.com', nameKey: 'appTranslate' },
  { key: 'gmeet', url: 'https://meet.google.com', name: 'Meet' },
  { key: 'gkeep', url: 'https://keep.google.com', name: 'Keep' },
  { key: 'gemini', url: 'https://gemini.google.com', name: 'Gemini', iconBg: 'light' },
  { key: 'youtube', url: 'https://youtube.com', name: 'YouTube', iconBg: 'youtube' },
]);

export const appIcon = (key) => `sites/icons/${key}.webp`;

// Setting `googleApps` is boolean or absent. Absent defaults to shown unless the UI language is Chinese.
export function showGoogleApps(setting, lang) {
  if (typeof setting === 'boolean') return setting;
  return !CHINESE_LOCALES.has(normalizePackLocale(lang));
}

// Viewed group if it is personal and writable; otherwise the user's first personal group (never a team or read-only group).
export function pickTargetGroup(state, groupId, readOnlyFn) {
  const groups = Array.isArray(state?.groups) ? state.groups : [];
  const viewed = groups.find((g) => g.id === groupId);
  if (viewed && !viewed.team && !readOnlyFn(state, viewed)) return viewed;
  return ownGroups(groups)[0] || null;
}

// Selected apps whose addresses the target group does not already hold.
export function appsToAdd(selectedKeys, existingUrls) {
  const picked = selectedKeys instanceof Set ? selectedKeys : new Set(selectedKeys || []);
  const urls = Array.isArray(existingUrls) ? existingUrls : [];
  return GOOGLE_APPS.filter((app) => picked.has(app.key) && !urls.some((u) => sameUrl(u, app.url)));
}

export function initAppsPanel({
  button,
  panel,
  moreBtn,
  getState,
  getTargetGroup,
  getExistingUrls,
  openNewTab,
  onAddApps,
  onHideButton,
  onAfterHideFocus,
  t,
  plural,
  uiLanguage,
  rtl,
  isNarrow,
  icon,
}) {
  if (!button || !panel) {
    return { syncVisibility: () => {}, openPanel: () => {}, closePanel: () => {}, createMoreMenuItem: () => null };
  }

  let picking = false;
  let anchorEl = button;
  let closedByEscape = false;
  let openedByScript = false;
  const selected = new Set();

  const labelOf = (app) => (app.nameKey ? t(app.nameKey) : app.name);

  function iconBox(app) {
    const wrap = document.createElement('span');
    wrap.className = 'apps-ico';
    if (app.iconBg) wrap.dataset.bg = app.iconBg;
    const img = document.createElement('img');
    img.src = appIcon(app.key);
    img.alt = '';
    img.width = 40;
    img.height = 40;
    img.decoding = 'async';
    wrap.append(img);
    return wrap;
  }

  function focusables() {
    return [...panel.querySelectorAll('a[href], button:not(:disabled)')].filter((el) => el.getClientRects().length);
  }

  function gridItems() {
    return [...panel.querySelectorAll('.apps-grid .app-item:not(:disabled)')];
  }

  function existingSet() {
    const target = getTargetGroup();
    const urls = target ? getExistingUrls(target) : [];
    return new Set(GOOGLE_APPS.filter((app) => urls.some((u) => sameUrl(u, app.url))).map((app) => app.key));
  }

  function position() {
    const ref = anchorEl && anchorEl.getClientRects().length ? anchorEl : (isNarrow() && moreBtn?.getClientRects().length ? moreBtn : button);
    const r = ref.getBoundingClientRect();
    const barRect = !isNarrow() && ref === button ? ref.closest('header')?.getBoundingClientRect() : null;
    const edgeRef = barRect || r;
    const w = panel.offsetWidth || 336;
    const h = panel.offsetHeight || 360;
    const pad = barRect ? 32 : 0;
    const edge = rtl() ? edgeRef.left + pad : edgeRef.right - pad - w;
    const left = Math.min(Math.max(12, edge), Math.max(12, innerWidth - w - 12));
    const below = r.bottom + 8;
    const top = below + h > innerHeight - 12 ? Math.max(12, innerHeight - h - 12) : below;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  function updatePickFooter(confirmBtn) {
    const count = selected.size;
    confirmBtn.disabled = count === 0;
    confirmBtn.textContent = count > 0 ? plural(count, 'appsAddCount') : t('appsAdd');
  }

  function draw() {
    panel.classList.toggle('is-picking', picking);
    const head = document.createElement('div');
    head.className = 'apps-head';
    const heading = document.createElement('h2');
    heading.id = 'apps-panel-title';
    heading.textContent = t('googleApps');
    head.append(heading);
    if (!picking) {
      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.className = 'apps-pick-btn';
      pickBtn.textContent = t('appsPickForHome');
      pickBtn.addEventListener('click', () => {
        picking = true;
        selected.clear();
        draw();
        const first = gridItems()[0];
        (first || panel.querySelector('.apps-cancel-btn'))?.focus();
      });
      head.append(pickBtn);
    }

    const grid = document.createElement('div');
    grid.className = 'apps-grid';
    const addedKeys = picking ? existingSet() : new Set();
    const newTab = openNewTab();

    for (const app of GOOGLE_APPS) {
      const name = labelOf(app);
      if (!picking) {
        const a = document.createElement('a');
        a.className = 'app-item';
        a.href = app.url;
        if (newTab) {
          a.target = '_blank';
          a.rel = 'noopener';
        }
        a.append(iconBox(app), Object.assign(document.createElement('span'), { className: 'app-name', textContent: name }));
        grid.append(a);
      } else {
        const already = addedKeys.has(app.key);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'app-item';
        btn.dataset.app = app.key;
        btn.setAttribute('role', 'checkbox');
        btn.setAttribute('aria-checked', String(selected.has(app.key)));
        if (already) {
          btn.disabled = true;
          btn.classList.add('is-added');
          btn.setAttribute('aria-label', `${name} (${t('appsAlreadyOnHome')})`);
        }
        const mark = document.createElement('span');
        mark.className = 'app-check';
        mark.setAttribute('aria-hidden', 'true');
        if (!already && icon) mark.append(icon('i-check'));
        btn.append(
          mark,
          iconBox(app),
          Object.assign(document.createElement('span'), { className: 'app-name', textContent: name }),
        );
        if (already) {
          btn.append(Object.assign(document.createElement('span'), { className: 'app-added-tag', textContent: t('appsAlreadyOnHome') }));
        } else {
          btn.addEventListener('click', () => {
            if (selected.has(app.key)) selected.delete(app.key);
            else selected.add(app.key);
            btn.setAttribute('aria-checked', String(selected.has(app.key)));
            if (confirmBtn) updatePickFooter(confirmBtn);
          });
        }
        grid.append(btn);
      }
    }

    const foot = document.createElement('div');
    foot.className = 'apps-foot';
    let confirmBtn = null;
    if (!picking) {
      const hideBtn = document.createElement('button');
      hideBtn.type = 'button';
      hideBtn.className = 'apps-hide-btn';
      hideBtn.textContent = t('appsHideButton');
      hideBtn.addEventListener('click', () => {
        closePanel(false);
        onHideButton();
        onAfterHideFocus?.();
      });
      foot.append(hideBtn);
    } else {
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn secondary apps-cancel-btn';
      cancelBtn.textContent = t('cancel');
      cancelBtn.addEventListener('click', () => {
        picking = false;
        selected.clear();
        draw();
        panel.querySelector('.apps-pick-btn')?.focus();
      });
      confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn apps-confirm-btn';
      updatePickFooter(confirmBtn);
      confirmBtn.addEventListener('click', () => {
        const target = getTargetGroup();
        const toAdd = appsToAdd(selected, target ? getExistingUrls(target) : []);
        const returnTo = anchorEl && anchorEl.getClientRects().length ? anchorEl : button;
        closePanel(false);
        if (toAdd.length) {
          onAddApps(target, toAdd.map((app) => ({ key: app.key, url: app.url, title: labelOf(app) })));
        }
        returnTo?.focus();
      });
      foot.append(cancelBtn, confirmBtn);
    }

    panel.replaceChildren(head, grid, foot);
    if (panel.matches(':popover-open')) position();
  }

  function syncVisibility() {
    const visible = showGoogleApps(getState().settings.googleApps, uiLanguage());
    button.hidden = !visible;
    if (!visible && panel.matches(':popover-open')) closePanel(false);
  }

  function openPanel(fromEl = button) {
    if (!showGoogleApps(getState().settings.googleApps, uiLanguage())) return;
    anchorEl = fromEl || button;
    openedByScript = true;
    picking = false;
    selected.clear();
    draw();
    if (!panel.matches(':popover-open')) panel.showPopover();
    position();
    focusables()[0]?.focus();
  }

  function closePanel(restoreFocus = false) {
    const target = anchorEl && anchorEl.getClientRects().length ? anchorEl : (isNarrow() ? moreBtn : button);
    if (panel.matches(':popover-open')) panel.hidePopover();
    picking = false;
    selected.clear();
    anchorEl = button;
    if (restoreFocus) target?.focus();
  }

  function createMoreMenuItem(hideMoreMenu) {
    if (!showGoogleApps(getState().settings.googleApps, uiLanguage())) return null;
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.dataset.appsMore = '1';
    item.append(icon('i-apps'), document.createTextNode(t('googleApps')));
    item.addEventListener('click', () => {
      hideMoreMenu();
      openPanel(moreBtn);
    });
    return item;
  }

  panel.addEventListener('beforetoggle', (e) => {
    if (e.newState === 'open') {
      if (!openedByScript) anchorEl = button;
      picking = false;
      selected.clear();
      draw();
    }
    button.setAttribute('aria-expanded', String(e.newState === 'open'));
  });

  panel.addEventListener('toggle', (e) => {
    const open = e.newState === 'open';
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      position();
      if (!openedByScript) focusables()[0]?.focus();
      openedByScript = false;
      return;
    }
    const target = anchorEl && anchorEl.getClientRects().length ? anchorEl : (isNarrow() ? moreBtn : button);
    picking = false;
    selected.clear();
    anchorEl = button;
    openedByScript = false;
    if (closedByEscape) {
      closedByEscape = false;
      target?.focus();
    }
  });

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (picking) {
        picking = false;
        selected.clear();
        draw();
        panel.querySelector('.apps-pick-btn')?.focus();
        return;
      }
      closedByEscape = true;
      panel.hidePopover();
      return;
    }
    const items = gridItems();
    const idx = items.indexOf(document.activeElement);
    if (idx < 0) return;
    const step = rtl() ? -1 : 1;
    let next = -1;
    if (e.key === 'ArrowRight') next = idx + step;
    else if (e.key === 'ArrowLeft') next = idx - step;
    else if (e.key === 'ArrowDown') next = idx + 3;
    else if (e.key === 'ArrowUp') next = idx - 3;
    if (next >= 0 && next < items.length) {
      e.preventDefault();
      items[next].focus();
    }
  });

  addEventListener('resize', () => {
    if (panel.matches(':popover-open')) position();
  });

  syncVisibility();
  return { syncVisibility, openPanel, closePanel, createMoreMenuItem };
}
