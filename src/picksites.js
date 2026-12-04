import { t, plural } from './i18n.js';
import { hostOf } from './merge.js';
import { faviconSource } from './siteicons.js';

let pickSitesId = 0;

// In `container`, draw the checklist and wait for the user: the picked sites on Add, null on Cancel.
export function pickSites(container, sites, { iconFor } = {}) {
  return new Promise((resolve) => {
    pickSitesId += 1;
    const base = `pick-sites-${pickSitesId}`;
    const iconOf = iconFor || ((url) => faviconSource(url));

    const root = document.createElement('div');
    root.className = 'pick-sites';

    const head = document.createElement('div');
    head.className = 'pick-sites-head';
    const title = document.createElement('h2');
    title.className = 'pick-sites-title';
    title.id = `${base}-title`;
    title.textContent = t('pickSitesTitle');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pick-sites-toggle';
    head.append(title, toggle);

    const list = document.createElement('div');
    list.className = 'pick-sites-list';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-labelledby', title.id);

    const boxes = sites.map((site, index) => {
      const row = document.createElement('div');
      row.className = 'pick-sites-row';

      const box = document.createElement('input');
      box.className = 'pick-sites-check';
      box.type = 'checkbox';
      box.id = `${base}-site-${index}`;
      box.checked = true;

      const label = document.createElement('label');
      label.className = 'pick-sites-label';
      label.htmlFor = box.id;

      const icon = document.createElement('img');
      icon.className = 'pick-sites-icon';
      icon.alt = '';
      icon.width = 20;
      icon.height = 20;
      icon.draggable = false;
      const source = iconOf(site.url);
      if (source) icon.src = source;
      else icon.hidden = true;
      icon.addEventListener('error', () => { icon.hidden = true; }, { once: true });

      const text = document.createElement('span');
      text.className = 'pick-sites-text';
      const name = document.createElement('span');
      name.className = 'pick-sites-name';
      name.textContent = site.title || hostOf(site.url) || site.url;
      const host = document.createElement('span');
      host.className = 'pick-sites-host';
      host.textContent = hostOf(site.url);
      text.append(name, host);

      label.append(icon, text);
      row.append(box, label);
      list.append(row);
      return box;
    });

    const actions = document.createElement('div');
    actions.className = 'pick-sites-actions';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'pick-sites-add';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pick-sites-cancel';
    cancel.textContent = t('cancel');
    actions.append(add, cancel);

    const update = () => {
      const picked = boxes.filter((box) => box.checked).length;
      toggle.textContent = t(picked === boxes.length ? 'selectNone' : 'selectAll');
      add.textContent = t('addPicked', plural(picked, 'nSites'));
      add.disabled = picked === 0;
    };
    for (const box of boxes) box.addEventListener('change', update);
    toggle.addEventListener('click', () => {
      const check = boxes.some((box) => !box.checked);
      for (const box of boxes) box.checked = check;
      update();
    });

    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      root.remove();
      resolve(result);
    };
    add.addEventListener('click', () => finish(sites.filter((_, index) => boxes[index].checked)));
    cancel.addEventListener('click', () => finish(null));

    root.append(head, list, actions);
    container.append(root);
    update();
    boxes[0]?.focus();
  });
}
