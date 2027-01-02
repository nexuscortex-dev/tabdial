// Curated low-noise mesh wallpapers and one-click Appearance presets. Pure data & helpers so Node tests can verify them.
import { liveId } from './live.js';
import { validCustomEngine } from './search.js';
import { validPlace } from './weather.js';
import { validWorkspaces } from './workspaces.js';
import { validWidgets } from './widgets.js';
import { validWideDials } from './widedials.js';

export const DEFAULT_CARD_OPACITY = 85;

export const MESH_BACKGROUNDS = {
  'mesh/dawn': {
    labelKey: 'bgMeshDawn',
    tone: 'light',
    color: '#f3eef8',
    image: 'radial-gradient(75% 65% at 12% 10%, #c7d2fe 0%, transparent 62%), radial-gradient(68% 60% at 88% 14%, #fbcfe8 0%, transparent 60%), radial-gradient(78% 70% at 52% 96%, #fde68a 0%, transparent 64%), linear-gradient(155deg, #eef2ff, #fdf2f8 52%, #fef9c3)',
  },
  'mesh/mist': {
    labelKey: 'bgMeshMist',
    tone: 'light',
    color: '#eaf1f6',
    image: 'radial-gradient(75% 65% at 15% 12%, #bae6fd 0%, transparent 60%), radial-gradient(68% 60% at 86% 18%, #a7f3d0 0%, transparent 58%), radial-gradient(80% 70% at 50% 95%, #e2e8f0 0%, transparent 65%), linear-gradient(160deg, #f0f9ff, #ecfdf5 55%, #f1f5f9)',
  },
  'mesh/dusk': {
    labelKey: 'bgMeshDusk',
    tone: 'dark',
    color: '#0f1224',
    image: 'radial-gradient(75% 62% at 14% 12%, rgb(99 102 241 / .48) 0%, transparent 62%), radial-gradient(66% 58% at 88% 16%, rgb(217 70 239 / .30) 0%, transparent 58%), radial-gradient(80% 68% at 52% 96%, rgb(20 184 166 / .32) 0%, transparent 64%), linear-gradient(160deg, #0b0e1c, #151936 55%, #0c1622)',
  },
  'mesh/midnight': {
    labelKey: 'bgMeshMidnight',
    tone: 'dark',
    color: '#090c14',
    image: 'radial-gradient(72% 60% at 18% 14%, rgb(37 99 235 / .34) 0%, transparent 60%), radial-gradient(62% 55% at 85% 22%, rgb(14 165 233 / .24) 0%, transparent 58%), radial-gradient(78% 65% at 50% 98%, rgb(16 185 129 / .22) 0%, transparent 64%), linear-gradient(165deg, #07090f, #0f172a 55%, #090d16)',
  },
};

export const isMeshBackground = (bg) => typeof bg === 'string' && Object.hasOwn(MESH_BACKGROUNDS, bg);
export const meshBackground = (bg) => (isMeshBackground(bg) ? MESH_BACKGROUNDS[bg] : null);

export const LOOK_PRESETS = [
  {
    id: 'frosted',
    labelKey: 'presetFrosted',
    settings: {
      layout: 'grid',
      dialStyle: 'icon',
      columns: 7,
      size: 100,
      gap: 20,
      radius: 22,
      text: 13,
      titles: true,
      bgDim: 15,
      bgBlur: 0,
      cardOpacity: 85,
      theme: '',
      background: 'photos/lake.webp',
    },
  },
  {
    id: 'glass',
    labelKey: 'presetGlass',
    settings: {
      layout: 'grid',
      dialStyle: 'card',
      columns: 6,
      size: 100,
      gap: 18,
      radius: 16,
      text: 13,
      titles: true,
      bgDim: 10,
      bgBlur: 0,
      cardOpacity: 82,
      theme: '',
      background: 'mesh/dawn',
    },
  },
  {
    id: 'night',
    labelKey: 'presetNight',
    settings: {
      layout: 'grid',
      dialStyle: 'icon',
      columns: 7,
      size: 100,
      gap: 20,
      radius: 20,
      text: 13,
      titles: true,
      bgDim: 25,
      bgBlur: 6,
      cardOpacity: 80,
      theme: 'dark',
      background: 'mesh/dusk',
    },
  },
  {
    id: 'board',
    labelKey: 'presetBoard',
    settings: {
      layout: 'board',
      dialStyle: 'card',
      columns: 6,
      size: 100,
      gap: 18,
      radius: 16,
      text: 13,
      titles: true,
      bgDim: 10,
      bgBlur: 0,
      cardOpacity: 84,
      theme: '',
      background: 'mesh/mist',
    },
  },
];

export function presetById(id) {
  return LOOK_PRESETS.find((preset) => preset.id === id) || null;
}

export function applyPreset(settings, id) {
  const preset = presetById(id);
  if (!preset || !settings) return null;
  Object.assign(settings, preset.settings);
  if (settings.titlePlace) settings.titlePlace = 'inside'; // a preset's titles are in the cards (set only if ever chosen, so it still syncs)
  return preset;
}

export function activePreset(settings) {
  if (!settings) return '';
  const current = {
    layout: settings.layout || 'grid',
    dialStyle: settings.dialStyle === 'icon' ? 'icon' : 'card',
    columns: settings.columns ?? 6,
    size: settings.size ?? 100,
    gap: settings.gap ?? 18,
    radius: settings.radius ?? 16,
    text: settings.text ?? 13,
    titles: settings.titles !== false,
    titlePlace: settings.titlePlace === 'below' ? 'below' : 'inside',
    bgDim: settings.bgDim ?? 0,
    bgBlur: settings.bgBlur ?? 0,
    cardOpacity: settings.cardOpacity ?? DEFAULT_CARD_OPACITY,
    theme: settings.theme || '',
    background: settings.background ?? '',
  };
  for (const preset of LOOK_PRESETS) {
    const match = current.titlePlace === 'inside' && Object.entries(preset.settings).every(([key, value]) => current[key] === value);
    if (match) return preset.id;
  }
  return '';
}

export const MAX_CUSTOM_CSS = 4096;

const quotedEnd = (css, start) => {
  const quote = css[start];
  for (let i = start + 1; i < css.length; i++) {
    if (css[i] === '\\') i++;
    else if (css[i] === quote) return i + 1;
    else if (css[i] === '\n' || css[i] === '\r' || css[i] === '\f') return i;
  }
  return css.length;
};

const commentEnd = (css, start) => {
  const end = css.indexOf('*/', start + 2);
  return end < 0 ? css.length : end + 2;
};

const importAt = (css, at) => css.slice(at, at + 7).toLowerCase() === '@import' && !/[\w-]/.test(css[at + 7] || '');

const importEnd = (css, start) => {
  let quote = '';
  let escaped = false;
  let comment = false;
  let depth = 0;
  for (let i = start + 7; i < css.length;) {
    const ch = css[i];
    if (comment) {
      if (ch === '*' && css[i + 1] === '/') {
        comment = false;
        i += 2;
      } else i++;
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote || ch === '\n' || ch === '\r' || ch === '\f') quote = '';
      i++;
      continue;
    }
    if (ch === '/' && css[i + 1] === '*') {
      comment = true;
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      i++;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === ';' && depth === 0) return i + 1;
    i++;
  }
  return css.length;
};

const stripImports = (css) => {
  let out = '';
  for (let i = 0; i < css.length;) {
    if (css.startsWith('/*', i)) {
      const end = commentEnd(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css[i] === '"' || css[i] === "'") {
      const end = quotedEnd(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css[i] === '@' && importAt(css, i)) {
      i = importEnd(css, i);
    } else {
      out += css[i];
      i++;
    }
  }
  return out;
};

const urlEnd = (css, start) => {
  let quote = '';
  let depth = 1;
  for (let i = start; i < css.length; i++) {
    const ch = css[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote || ch === '\n' || ch === '\r' || ch === '\f') quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return i;
  }
  return -1;
};

const remoteUrl = /https?:|\/\/|javascript:/i;
const cssUnescape = (text) => text.replace(/\\(?:([0-9a-f]{1,6})(\r\n|[\t\n\f\r ])?|([\s\S]))/gi, (_, hex, end, ch) => {
  if (hex) {
    const point = parseInt(hex, 16);
    return point && point <= 0x10ffff ? String.fromCodePoint(point) : '�';
  }
  return ch;
});

const stripRemoteUrls = (css) => {
  let out = '';
  for (let i = 0; i < css.length;) {
    if (css.startsWith('/*', i)) {
      const end = commentEnd(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css[i] === '"' || css[i] === "'") {
      const end = quotedEnd(css, i);
      out += css.slice(i, end);
      i = end;
    } else if (css.slice(i, i + 4).toLowerCase() === 'url(') {
      const end = urlEnd(css, i + 4);
      if (end < 0) {
        out += css[i];
        i++;
      } else {
        out += remoteUrl.test(cssUnescape(css.slice(i + 4, end))) ? 'none' : css.slice(i, end + 1);
        i = end + 1;
      }
    } else {
      out += css[i];
      i++;
    }
  }
  return out;
};

export function sanitizeCustomCss(raw) {
  return stripRemoteUrls(stripImports(String(raw ?? ''))).slice(0, MAX_CUSTOM_CSS);
}

const plainObject = (value) => value && typeof value === 'object' && !Array.isArray(value)
  && [Object.prototype, null].includes(Object.getPrototypeOf(value));

export function validGroupLook(entry, validBackground) {
  if (!plainObject(entry) || typeof validBackground !== 'function') return false;
  const keys = Object.keys(entry);
  if (!keys.length || keys.some((key) => !['background', 'theme'].includes(key))) return false;
  if (Object.hasOwn(entry, 'background') && (typeof entry.background !== 'string' || !validBackground(entry.background))) return false;
  if (Object.hasOwn(entry, 'theme') && !['', 'light', 'dark'].includes(entry.theme)) return false;
  return true;
}

export function validGroupLooks(map, validBackground) {
  if (!plainObject(map)) return false;
  const keys = Object.keys(map);
  return keys.length <= 100 && keys.every((key) => key.length >= 1 && key.length <= 64 && validGroupLook(map[key], validBackground));
}

export function effectiveLook(settings, { workspace, groupId } = {}) {
  const look = { ...(settings || {}) };
  for (const key of ['theme', 'background', 'layout']) {
    if (typeof workspace?.[key] === 'string' && workspace[key]) look[key] = workspace[key];
  }
  const groupLook = groupId ? settings?.groupLooks?.[groupId] : null;
  if (groupLook && typeof groupLook === 'object') {
    if (Object.hasOwn(groupLook, 'theme') && ['', 'light', 'dark'].includes(groupLook.theme)) look.theme = groupLook.theme;
    if (typeof groupLook.background === 'string' && groupLook.background) look.background = groupLook.background;
  }
  return look;
}

export const NEW_LOOK = { ...presetById('frosted').settings };
const validBackground = (v) => typeof v === 'string' && (/^($|daily$|#[0-9a-f]{6}$|photos\/[\w-]+\.webp$|linear-gradient\([\w\s#,]+\)$)/i.test(v) || isMeshBackground(v) || !!liveId(v));
const LOOK = {
  background: validBackground,
  columns: (v) => Number.isInteger(v) && v >= 3 && v <= 12,
  size: (v) => Number.isInteger(v) && v >= 60 && v <= 160,
  radius: (v) => Number.isInteger(v) && v >= 0 && v <= 32,
  gap: (v) => Number.isInteger(v) && v >= 0 && v <= 48,
  text: (v) => Number.isInteger(v) && v >= 11 && v <= 20,
  font: (v) => typeof v === 'string' && /^[^"\\\n]{0,100}$/.test(v),
  titles: (v) => typeof v === 'boolean',
  titlePlace: (v) => ['inside', 'below'].includes(v),
  addTile: (v) => typeof v === 'boolean',
  searchBox: (v) => typeof v === 'boolean',
  openNewTab: (v) => typeof v === 'boolean',
  clock: (v) => typeof v === 'boolean',
  date: (v) => typeof v === 'boolean',
  clock24: (v) => ['', '12', '24'].includes(v),
  searchEngine: (v) => typeof v === 'string' && v.length <= 40,
  searchEngines: (v) => Array.isArray(v) && v.length <= 12 && v.every(validCustomEngine),
  theme: (v) => ['', 'light', 'dark'].includes(v),
  workspaces: (v) => validWorkspaces(v, validBackground),
  activeWorkspace: (v) => typeof v === 'string' && v.length <= 64,
  groupLooks: (v) => validGroupLooks(v, validBackground),
  customCss: (v) => typeof v === 'string' && v.length <= MAX_CUSTOM_CSS,
  todoOn: (v) => typeof v === 'boolean',
  todoAt: (v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1),
  layout: (v) => ['grid', 'board'].includes(v),
  homeView: (v) => ['workspace', 'classic'].includes(v),
  dialStyle: (v) => ['card', 'icon'].includes(v),
  bgDim: (v) => Number.isInteger(v) && v >= 0 && v <= 70,
  bgBlur: (v) => Number.isInteger(v) && v >= 0 && v <= 24,
  cardOpacity: (v) => Number.isInteger(v) && v >= 40 && v <= 100,
  lists: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64),
  pinnedNotes: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64),
  collapsedCards: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64),
  wheelGroups: (v) => typeof v === 'boolean',
  stickyNote: (v) => typeof v === 'string' && v.length <= 64,
  stickyAt: (v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1),
  weatherOn: (v) => typeof v === 'boolean',
  weatherAt: validPlace,
  tempUnit: (v) => ['c', 'f'].includes(v),
  googleApps: (v) => typeof v === 'boolean',
  widgets: validWidgets,
  wideDials: validWideDials,
};
export const lookOf = (settings) => Object.fromEntries(Object.keys(LOOK).filter((name) => LOOK[name](settings?.[name])).map((name) => [name, settings[name]]));
