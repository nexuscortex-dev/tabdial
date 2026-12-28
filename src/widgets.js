// Pure logic for home page widgets (settings.widgets) and timer state (chrome.storage.local widgetTimers).
// Zero DOM, unit-tested in Node.
import { CITY_ZONES, CITY_COUNTRY, CITY_NAMES } from './cities.js';

export const MAX_WIDGETS = 3;
export const MAX_STORED_WIDGETS = 12;
export const MAX_CLOCK_CITIES = 3;
export const MAX_WIDGET_TITLE = 60;
export const MAX_CITY_LABEL = 40;
export const TIMER_MIN_MINUTES = 1;
export const TIMER_MAX_MINUTES = 180;
export const TIMER_DEFAULT_MINUTES = 25;
export const WIDGET_TIMER_PREFIX = 'widget-timer:';
export const WIDGET_TIMERS_KEY = 'widgetTimers';
export const WIDGET_KINDS = ['calendar', 'countdown', 'clock', 'timer'];

const KNOWN_KINDS = new Set(WIDGET_KINDS);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ID_LEN = 64;
const MAX_KIND_LEN = 40;
const MAX_ZONE_LEN = 80;
const MAX_UNKNOWN_BYTES = 1024;

const isPlainObject = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v)
  && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null);
const hasDangerousKeys = (v) => Object.keys(v).some((k) => k === '__proto__' || k === 'constructor' || k === 'prototype');
const isNonEmptyStr = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max;
const isStr = (v, max) => typeof v === 'string' && v.length <= max;

export function isKnownWidgetKind(kind) {
  return KNOWN_KINDS.has(kind);
}

export function isValidDateStr(str) {
  if (typeof str !== 'string' || !DATE_RE.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (y < 1000 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() === m - 1 && check.getUTCDate() === d;
}

export function isKnownTimeZone(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > MAX_ZONE_LEN) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function validClockCity(c) {
  if (!isPlainObject(c) || hasDangerousKeys(c)) return false;
  if (!isNonEmptyStr(c.zone, MAX_ZONE_LEN)) return false;
  if (c.label !== undefined && !isStr(c.label, MAX_CITY_LABEL)) return false;
  return true;
}

// Strict validator for a single widget's schema in this version.
// Date validity (e.g. Feb 30) and browser timezone support are checked when drawn, not dropped from data.
export function validWidget(w) {
  if (!isPlainObject(w) || hasDangerousKeys(w)) return false;
  if (!isNonEmptyStr(w.id, MAX_ID_LEN) || !isNonEmptyStr(w.kind, MAX_KIND_LEN)) return false;
  if (w.kind === 'calendar') return true;
  if (w.kind === 'countdown') {
    return isStr(w.title, MAX_WIDGET_TITLE) && typeof w.date === 'string' && DATE_RE.test(w.date);
  }
  if (w.kind === 'clock') {
    return Array.isArray(w.cities) && w.cities.length <= MAX_CLOCK_CITIES && w.cities.every(validClockCity);
  }
  if (w.kind === 'timer') {
    return Number.isInteger(w.minutes) && w.minutes >= TIMER_MIN_MINUTES && w.minutes <= TIMER_MAX_MINUTES;
  }
  return false;
}

// Storage/sync validator (sync.js LOOK): accepts up to 12 bounded plain { id, kind, ... } objects so entries
// from newer or incompatible versions stay preserved in data without blocking sync.
export function isStoredWidget(w) {
  if (!isPlainObject(w) || hasDangerousKeys(w)) return false;
  if (!isNonEmptyStr(w.id, MAX_ID_LEN) || !isNonEmptyStr(w.kind, MAX_KIND_LEN)) return false;
  try {
    return JSON.stringify(w).length <= MAX_UNKNOWN_BYTES;
  } catch {
    return false;
  }
}

export function validWidgets(value) {
  return Array.isArray(value) && value.length <= MAX_STORED_WIDGETS && value.every(isStoredWidget);
}

export function drawableWidgets(widgets) {
  if (!Array.isArray(widgets)) return [];
  return widgets.filter((w) => validWidget(w) && isKnownWidgetKind(w.kind)).slice(0, MAX_WIDGETS);
}

export function moveWidget(widgets, id, dir) {
  if (!Array.isArray(widgets)) return [];
  const next = [...widgets];
  const from = next.findIndex((w) => w.id === id);
  if (from < 0) return next;
  // Move among drawable widgets so unknown-kind entries kept for future versions don't swallow a move click.
  const step = dir < 0 ? -1 : 1;
  let to = from + step;
  while (to >= 0 && to < next.length && !(validWidget(next[to]) && isKnownWidgetKind(next[to]?.kind))) to += step;
  if (to < 0 || to >= next.length) return next;
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export function removeWidget(widgets, id) {
  if (!Array.isArray(widgets)) return [];
  return widgets.filter((w) => w.id !== id);
}

export function widgetRowVisible({ widgets, homeView, searchText, zen = false }) {
  if (zen) return false;
  if (homeView === 'workspace') return false;
  if (String(searchText || '').trim().length > 0) return false;
  return drawableWidgets(widgets).length > 0;
}

// ---------- Calendar helpers ----------
const SUNDAY_REGIONS = new Set(['US', 'CA', 'MX', 'BR', 'JP', 'KR', 'TW', 'HK', 'IN', 'IL', 'ZA', 'PH', 'TH', 'ID', 'CO', 'PE', 'VE']);
const SATURDAY_REGIONS = new Set(['EG', 'DZ', 'IQ', 'JO', 'KW', 'LY', 'OM', 'QA', 'SY']);

export function regionWeekStart(region) {
  const code = String(region || '').toUpperCase();
  if (SUNDAY_REGIONS.has(code)) return 7;
  if (SATURDAY_REGIONS.has(code)) return 6;
  return 1;
}

// Returns 1 (Monday) .. 7 (Sunday). Uses Intl.Locale week info when available (Firefox may lack it),
// falling back to a CLDR region table using the locale's likely region (or navigator.language for bare tags).
export function weekStartFor(locale, fallbackLocale = globalThis.navigator?.language) {
  try {
    const loc = new Intl.Locale(locale || 'en');
    const info = typeof loc.getWeekInfo === 'function' ? loc.getWeekInfo() : loc.weekInfo;
    const first = info?.firstDay;
    if (Number.isInteger(first) && first >= 1 && first <= 7) return first;
    if (loc.region) return regionWeekStart(loc.region);
    if (fallbackLocale) {
      try {
        const fb = new Intl.Locale(fallbackLocale);
        if (fb.region && fb.language === loc.language) return regionWeekStart(fb.region);
      } catch {}
    }
    const maxRegion = loc.maximize?.()?.region;
    if (maxRegion) return regionWeekStart(maxRegion);
  } catch {}
  return 1;
}

export function localDateStr(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function weekdayLabels(locale, weekStart = weekStartFor(locale)) {
  const fmt = new Intl.DateTimeFormat(locale || 'en', { weekday: 'narrow', timeZone: 'UTC' });
  // 2024-01-01 is a Monday (ISO day 1).
  const out = [];
  for (let i = 0; i < 7; i++) {
    const isoDay = ((weekStart - 1 + i) % 7) + 1; // 1..7 (Mon..Sun)
    out.push(fmt.format(new Date(Date.UTC(2024, 0, isoDay))));
  }
  return out;
}

function isoDayOfWeek(year, month, day) {
  const jsDay = new Date(Date.UTC(year, month, day)).getUTCDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay; // 1=Mon..7=Sun
}

function cellOf(dateUtc, todayStr, targetMonth = null) {
  const year = dateUtc.getUTCFullYear();
  const month = dateUtc.getUTCMonth();
  const day = dateUtc.getUTCDate();
  const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    year,
    month,
    day,
    dateStr,
    isToday: dateStr === todayStr,
    inMonth: targetMonth === null ? true : month === targetMonth,
  };
}

export function weekGrid(date = new Date(), weekStart = 1) {
  const todayStr = localDateStr(date);
  const y = date.getFullYear();
  const m = date.getMonth();
  const d = date.getDate();
  const dow = isoDayOfWeek(y, m, d);
  const back = (dow - weekStart + 7) % 7;
  const cells = [];
  for (let i = 0; i < 7; i++) {
    cells.push(cellOf(new Date(Date.UTC(y, m, d - back + i)), todayStr, m));
  }
  return cells;
}

export function monthGrid(year, month, weekStart = 1, todayStr = localDateStr(new Date())) {
  const firstDow = isoDayOfWeek(year, month, 1);
  const back = (firstDow - weekStart + 7) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const count = Math.ceil((back + daysInMonth) / 7) * 7;
  const cells = [];
  for (let i = 0; i < count; i++) {
    cells.push(cellOf(new Date(Date.UTC(year, month, 1 - back + i)), todayStr, month));
  }
  return cells;
}

// ---------- Countdown helpers ----------
export function countdownState(dateStr, now = new Date()) {
  if (!isValidDateStr(dateStr)) return { valid: false, days: 0, phase: 'invalid' };
  const [ty, tm, td] = dateStr.split('-').map(Number);
  const targetUtc = Date.UTC(ty, tm - 1, td);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((targetUtc - todayUtc) / 86_400_000);
  if (diff === 0) return { valid: true, days: 0, phase: 'today' };
  if (diff > 0) return { valid: true, days: diff, phase: 'future' };
  return { valid: true, days: -diff, phase: 'past' };
}

// ---------- World clock & city search helpers ----------
const zonePartsCache = new Map();
function partsFormatter(zone) {
  if (!zonePartsCache.has(zone)) {
    zonePartsCache.set(zone, new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }));
  }
  return zonePartsCache.get(zone);
}

function zoneWallParts(zone, date) {
  const map = {};
  for (const p of partsFormatter(zone).formatToParts(date)) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return { year: map.year, month: map.month, day: map.day, hour, minute: map.minute, second: map.second };
}

// Exact offset (minutes East of UTC) for `zone` at `date` (handles half-hour, quarter-hour, and DST transitions).
export function zoneOffsetMinutes(zone, date = new Date()) {
  const p = zoneWallParts(zone, date);
  const wallAsUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const instantSec = Math.floor(date.getTime() / 1000) * 1000;
  return Math.round((wallAsUtc - instantSec) / 60_000);
}

function dateNumOfParts(p) {
  return Date.UTC(p.year, p.month - 1, p.day);
}

export function formatOffsetDiff(diffMinutes) {
  const abs = Math.abs(diffMinutes);
  return {
    sign: diffMinutes > 0 ? 1 : diffMinutes < 0 ? -1 : 0,
    hours: Math.floor(abs / 60),
    minutes: abs % 60,
  };
}

const clockFmtCache = new Map();
function clockFormatter(locale, zone, clock24) {
  const mode = clock24 === '24' ? '24' : clock24 === '12' ? '12' : '';
  const key = `${locale}|${zone}|${mode}`;
  if (!clockFmtCache.has(key)) {
    const opts = mode === '24'
      ? { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
      : mode === '12'
        ? { timeZone: zone, hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }
        : { timeZone: zone, hour: 'numeric', minute: '2-digit' };
    clockFmtCache.set(key, new Intl.DateTimeFormat(locale || 'en', opts));
  }
  return clockFmtCache.get(key);
}

export function clockEntry(zone, now = new Date(), locale = 'en', clock24 = '', localZone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  if (!isKnownTimeZone(zone)) return { valid: false, zone };
  const useLocal = isKnownTimeZone(localZone) ? localZone : 'UTC';
  const targetOffset = zoneOffsetMinutes(zone, now);
  const localOffset = zoneOffsetMinutes(useLocal, now);
  const diffMinutes = targetOffset - localOffset;
  const targetDay = dateNumOfParts(zoneWallParts(zone, now));
  const localDay = dateNumOfParts(zoneWallParts(useLocal, now));
  const dayShift = Math.max(-1, Math.min(1, Math.round((targetDay - localDay) / 86_400_000)));
  const time = clockFormatter(locale, zone, clock24).format(now);
  return { valid: true, zone, time, diffMinutes, dayShift, offset: formatOffsetDiff(diffMinutes) };
}

export function normalizeCityLocale(locale) {
  const raw = String(locale || 'en').replace('-', '_');
  if (CITY_NAMES[raw]) return raw;
  const lower = raw.toLowerCase();
  if (lower.startsWith('zh')) {
    return /hant|tw|hk|mo/.test(lower) ? 'zh_TW' : 'zh_CN';
  }
  if (lower === 'nb' || lower.startsWith('nb_') || lower.startsWith('nn')) return 'no';
  if (lower.startsWith('pt_pt')) return 'pt_PT';
  if (lower.startsWith('pt')) return 'pt_BR';
  const base = raw.split('_')[0];
  return CITY_NAMES[base] ? base : 'en';
}

const nameTableCache = new Map();
function cityTable(locale) {
  const loc = normalizeCityLocale(locale);
  if (!nameTableCache.has(loc)) {
    const en = CITY_NAMES.en.split('|');
    const local = loc === 'en' ? en : CITY_NAMES[loc].split('|');
    nameTableCache.set(loc, CITY_ZONES.map((zone, i) => ({
      zone,
      country: CITY_COUNTRY.slice(i * 2, i * 2 + 2),
      name: local[i] || en[i],
      enName: en[i],
    })));
  }
  return nameTableCache.get(loc);
}

const regionNameCache = new Map();
function regionName(code, locale) {
  if (!code) return '';
  const key = `${locale}|${code}`;
  if (!regionNameCache.has(key)) {
    try {
      const dn = new Intl.DisplayNames([locale || 'en'], { type: 'region' });
      regionNameCache.set(key, dn.of(code) || '');
    } catch {
      regionNameCache.set(key, '');
    }
  }
  return regionNameCache.get(key);
}

const zoneLongCache = new Map();
function zoneLongName(zone, locale) {
  const key = `${locale}|${zone}`;
  if (!zoneLongCache.has(key)) {
    try {
      const parts = new Intl.DateTimeFormat(locale || 'en', { timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date());
      zoneLongCache.set(key, parts.find((p) => p.type === 'timeZoneName')?.value || '');
    } catch {
      zoneLongCache.set(key, '');
    }
  }
  return zoneLongCache.get(key);
}

export function cityName(zone, locale = 'en') {
  const row = cityTable(locale).find((c) => c.zone === zone);
  if (row) return row.name;
  return String(zone || '').split('/').pop().replace(/_/g, ' ');
}

// Strip diacritics / combining marks and lowercase for accent-insensitive search across all languages.
export const foldText = (text) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

// Well-known cities that are not IANA zone names. Choosing one stores the zone plus the city's name as label.
// Each entry: [zone, labelByLangOrEn, ...searchAliases]
const CITY_ALIASES = [
  ['Asia/Shanghai', { en: 'Beijing', zh_CN: '北京', zh_TW: '北京', ja: '北京' }, 'Peking', 'Běijīng'],
  ['Asia/Shanghai', { en: 'Shenzhen', zh_CN: '深圳', zh_TW: '深圳', ja: '深セン' }, '深圳'],
  ['Asia/Shanghai', { en: 'Guangzhou', zh_CN: '广州', zh_TW: '廣州', ja: '広州' }, 'Canton'],
  ['Asia/Shanghai', { en: 'Chengdu', zh_CN: '成都', zh_TW: '成都', ja: '成都' }],
  ['Asia/Shanghai', { en: 'Hangzhou', zh_CN: '杭州', zh_TW: '杭州', ja: '杭州' }],
  ['Asia/Shanghai', { en: 'Nanjing', zh_CN: '南京', zh_TW: '南京', ja: '南京' }],
  ['Asia/Shanghai', { en: 'Wuhan', zh_CN: '武汉', zh_TW: '武漢', ja: '武漢' }],
  ['Asia/Shanghai', { en: 'Chongqing', zh_CN: '重庆', zh_TW: '重慶', ja: '重慶' }],
  ['Asia/Shanghai', { en: 'Tianjin', zh_CN: '天津', zh_TW: '天津', ja: '天津' }],
  ['Asia/Shanghai', { en: 'Suzhou', zh_CN: '苏州', zh_TW: '蘇州', ja: '蘇州' }],
  ['Asia/Shanghai', { en: 'Xi’an', zh_CN: '西安', zh_TW: '西安', ja: '西安' }, 'Xian'],
  ['Asia/Tokyo', { en: 'Osaka', zh_CN: '大阪', zh_TW: '大阪', ja: '大阪' }, 'Ōsaka'],
  ['Asia/Tokyo', { en: 'Kyoto', zh_CN: '京都', zh_TW: '京都', ja: '京都' }, 'Kyōto'],
  ['Asia/Tokyo', { en: 'Nagoya', zh_CN: '名古屋', zh_TW: '名古屋', ja: '名古屋' }],
  ['Asia/Tokyo', { en: 'Sapporo', zh_CN: '札幌', zh_TW: '札幌', ja: '札幌' }],
  ['Asia/Tokyo', { en: 'Fukuoka', zh_CN: '福冈', zh_TW: '福岡', ja: '福岡' }],
  ['Asia/Tokyo', { en: 'Yokohama', zh_CN: '横滨', zh_TW: '橫濱', ja: '横浜' }],
  ['Asia/Seoul', { en: 'Busan', zh_CN: '釜山', zh_TW: '釜山', ja: '釜山' }, 'Pusan'],
  ['Asia/Kolkata', { en: 'Mumbai', zh_CN: '孟买', zh_TW: '孟買', ja: 'ムンバイ' }, 'Bombay'],
  ['Asia/Kolkata', { en: 'Delhi', zh_CN: '德里', zh_TW: '德里', ja: 'デリー' }, 'New Delhi', '新德里'],
  ['Asia/Kolkata', { en: 'Bengaluru', zh_CN: '班加罗尔', zh_TW: '班加羅爾', ja: 'バンガロール' }, 'Bangalore'],
  ['Asia/Kolkata', { en: 'Hyderabad', zh_CN: '海得拉巴', zh_TW: '海得拉巴', ja: 'ハイデラバード' }],
  ['Asia/Kolkata', { en: 'Chennai', zh_CN: '金奈', zh_TW: '清奈', ja: 'チェンナイ' }, 'Madras'],
  ['Asia/Kolkata', { en: 'Pune', zh_CN: '浦那', zh_TW: '浦那', ja: 'プネー' }],
  ['Asia/Ho_Chi_Minh', { en: 'Hanoi', zh_CN: '河内', zh_TW: '河內', ja: 'ハノイ' }, 'Hà Nội'],
  ['Asia/Ho_Chi_Minh', { en: 'Da Nang', zh_CN: '岘港', zh_TW: '峴港', ja: 'ダナン' }, 'Đà Nẵng'],
  ['Asia/Bangkok', { en: 'Chiang Mai', zh_CN: '清迈', zh_TW: '清邁', ja: 'チェンマイ' }],
  ['Asia/Bangkok', { en: 'Phuket', zh_CN: '普吉岛', zh_TW: '普吉島', ja: 'プーケット' }],
  ['Asia/Makassar', { en: 'Bali', zh_CN: '巴厘岛', zh_TW: '峇里島', ja: 'バリ' }, 'Denpasar'],
  ['Asia/Dubai', { en: 'Abu Dhabi', zh_CN: '阿布扎比', zh_TW: '阿布達比', ja: 'アブダビ' }],
  ['Asia/Riyadh', { en: 'Jeddah', zh_CN: '吉达', zh_TW: '吉達', ja: 'ジェッダ' }],
  ['Asia/Jerusalem', { en: 'Tel Aviv', zh_CN: '特拉维夫', zh_TW: '特拉維夫', ja: 'テルアビブ' }],
  ['Europe/Istanbul', { en: 'Ankara', zh_CN: '安卡拉', zh_TW: '安卡拉', ja: 'アンカラ' }],
  ['Europe/London', { en: 'Manchester', zh_CN: '曼彻斯特', zh_TW: '曼徹斯特', ja: 'マンチェスター' }],
  ['Europe/London', { en: 'Edinburgh', zh_CN: '爱丁堡', zh_TW: '愛丁堡', ja: 'エディンバラ' }],
  ['Europe/Paris', { en: 'Lyon', zh_CN: '里昂', zh_TW: '里昂', ja: 'リヨン' }],
  ['Europe/Paris', { en: 'Marseille', zh_CN: '马赛', zh_TW: '馬賽', ja: 'マルセイユ' }],
  ['Europe/Paris', { en: 'Nice', zh_CN: '尼斯', zh_TW: '尼斯', ja: 'ニース' }],
  ['Europe/Berlin', { en: 'Munich', zh_CN: '慕尼黑', zh_TW: '慕尼黑', ja: 'ミュンヘン' }, 'München'],
  ['Europe/Berlin', { en: 'Frankfurt', zh_CN: '法兰克福', zh_TW: '法蘭克福', ja: 'フランクフルト' }],
  ['Europe/Berlin', { en: 'Hamburg', zh_CN: '汉堡', zh_TW: '漢堡', ja: 'ハンブルク' }],
  ['Europe/Berlin', { en: 'Cologne', zh_CN: '科隆', zh_TW: '科隆', ja: 'ケルン' }, 'Köln'],
  ['Europe/Zurich', { en: 'Geneva', zh_CN: '日内瓦', zh_TW: '日內瓦', ja: 'ジュネーブ' }, 'Genève', 'Genf'],
  ['Europe/Zurich', { en: 'Basel', zh_CN: '巴塞尔', zh_TW: '巴塞爾', ja: 'バーゼル' }],
  ['Europe/Madrid', { en: 'Barcelona', zh_CN: '巴塞罗那', zh_TW: '巴塞隆納', ja: 'バルセロナ' }],
  ['Europe/Madrid', { en: 'Seville', zh_CN: '塞维利亚', zh_TW: '塞維利亞', ja: 'セビリア' }, 'Sevilla'],
  ['Europe/Madrid', { en: 'Valencia', zh_CN: '瓦伦西亚', zh_TW: '瓦倫西亞', ja: 'バレンシア' }],
  ['Europe/Rome', { en: 'Milan', zh_CN: '米兰', zh_TW: '米蘭', ja: 'ミラノ' }, 'Milano'],
  ['Europe/Rome', { en: 'Venice', zh_CN: '威尼斯', zh_TW: '威尼斯', ja: 'ベネチア' }, 'Venezia'],
  ['Europe/Rome', { en: 'Florence', zh_CN: '佛罗伦萨', zh_TW: '佛羅倫薩', ja: 'フィレンツェ' }, 'Firenze'],
  ['Europe/Amsterdam', { en: 'Rotterdam', zh_CN: '鹿特丹', zh_TW: '鹿特丹', ja: 'ロッテルダム' }],
  ['Europe/Brussels', { en: 'Antwerp', zh_CN: '安特卫普', zh_TW: '安特衛普', ja: 'アントワープ' }],
  ['Europe/Moscow', { en: 'Saint Petersburg', zh_CN: '圣彼得堡', zh_TW: '聖彼得堡', ja: 'サンクトペテルブルク' }, 'St Petersburg'],
  ['Europe/Lisbon', { en: 'Porto', zh_CN: '波尔图', zh_TW: '波爾圖', ja: 'ポルト' }],
  ['Europe/Warsaw', { en: 'Krakow', zh_CN: '克拉科夫', zh_TW: '克拉科夫', ja: 'クラクフ' }, 'Kraków'],
  ['America/Los_Angeles', { en: 'San Francisco', zh_CN: '旧金山', zh_TW: '舊金山', ja: 'サンフランシスコ' }, 'SF', 'San Jose', 'Silicon Valley'],
  ['America/Los_Angeles', { en: 'Seattle', zh_CN: '西雅图', zh_TW: '西雅圖', ja: 'シアトル' }],
  ['America/Los_Angeles', { en: 'Las Vegas', zh_CN: '拉斯维加斯', zh_TW: '拉斯維加斯', ja: 'ラスベガス' }],
  ['America/Los_Angeles', { en: 'San Diego', zh_CN: '圣迭戈', zh_TW: '聖地牙哥', ja: 'サンディエゴ' }],
  ['America/Los_Angeles', { en: 'Portland', zh_CN: '波特兰', zh_TW: '波特蘭', ja: 'ポートランド' }],
  ['America/New_York', { en: 'Washington', zh_CN: '华盛顿', zh_TW: '華盛頓', ja: 'ワシントン' }, 'Washington DC', 'DC'],
  ['America/New_York', { en: 'Boston', zh_CN: '波士顿', zh_TW: '波士頓', ja: 'ボストン' }],
  ['America/New_York', { en: 'Miami', zh_CN: '迈阿密', zh_TW: '邁阿密', ja: 'マイアミ' }],
  ['America/New_York', { en: 'Atlanta', zh_CN: '亚特兰大', zh_TW: '亞特蘭大', ja: 'アトランタ' }],
  ['America/New_York', { en: 'Philadelphia', zh_CN: '费城', zh_TW: '費城', ja: 'フィラデルフィア' }],
  ['America/Chicago', { en: 'Houston', zh_CN: '休斯敦', zh_TW: '休士頓', ja: 'ヒューストン' }],
  ['America/Chicago', { en: 'Dallas', zh_CN: '达拉斯', zh_TW: '達拉斯', ja: 'ダラス' }],
  ['America/Chicago', { en: 'Austin', zh_CN: '奥斯汀', zh_TW: '奧斯汀', ja: 'オースティン' }],
  ['America/Toronto', { en: 'Montreal', zh_CN: '蒙特利尔', zh_TW: '蒙特婁', ja: 'モントリオール' }, 'Montréal'],
  ['America/Toronto', { en: 'Ottawa', zh_CN: '渥太华', zh_TW: '渥太華', ja: 'オタワ' }],
  ['America/Denver', { en: 'Salt Lake City', zh_CN: '盐湖城', zh_TW: '鹽湖城', ja: 'ソルトレイクシティ' }],
  ['America/Sao_Paulo', { en: 'Rio de Janeiro', zh_CN: '里约热内卢', zh_TW: '里約熱內盧', ja: 'リオデジャネイロ' }, 'Rio'],
  ['America/Sao_Paulo', { en: 'Brasilia', zh_CN: '巴西利亚', zh_TW: '巴西利亞', ja: 'ブラジリア' }, 'Brasília'],
  ['Australia/Brisbane', { en: 'Gold Coast', zh_CN: '黄金海岸', zh_TW: '黃金海岸', ja: 'ゴールドコースト' }],
  ['Pacific/Auckland', { en: 'Wellington', zh_CN: '惠灵顿', zh_TW: '威靈頓', ja: 'ウェリントン' }],
  ['Africa/Johannesburg', { en: 'Cape Town', zh_CN: '开普敦', zh_TW: '開普敦', ja: 'ケープタウン' }],
];

export function searchCities(query, locale = 'en', limit = 30) {
  const rows = cityTable(locale);
  const loc = normalizeCityLocale(locale);
  const q = foldText(query);
  if (!q) {
    return rows.slice(0, limit).map((r) => ({ ...r, countryName: regionName(r.country, locale) }));
  }
  const byZone = new Map(rows.map((r) => [r.zone, r]));
  const scored = [];
  for (const r of rows) {
    const nameL = foldText(r.name);
    const enL = foldText(r.enName);
    const zoneL = foldText(r.zone.replace(/_/g, ' '));
    const countryName = regionName(r.country, locale);
    const countryL = foldText(countryName);
    let score = 0;
    if (nameL === q || enL === q) score = 100;
    else if (nameL.startsWith(q) || enL.startsWith(q)) score = 80;
    else if (nameL.includes(q) || enL.includes(q)) score = 60;
    else if (zoneL.includes(q) || foldText(r.zone).includes(q)) score = 40;
    else if (countryL.includes(q)) score = 30;
    else {
      const tzName = foldText(zoneLongName(r.zone, locale));
      if (tzName.includes(q)) score = 20;
    }
    if (score > 0) scored.push({ ...r, countryName, score });
  }
  for (const [zone, labels, ...extras] of CITY_ALIASES) {
    const base = byZone.get(zone);
    if (!base) continue;
    const display = labels[loc] || labels.en;
    const terms = [...Object.values(labels), ...extras].map(foldText);
    let score = 0;
    if (terms.some((t) => t === q)) score = 95;
    else if (terms.some((t) => t.startsWith(q))) score = 75;
    else if (terms.some((t) => t.includes(q))) score = 55;
    if (score > 0) {
      scored.push({
        zone,
        country: base.country,
        countryName: regionName(base.country, locale),
        name: display,
        enName: labels.en,
        aliasLabel: display,
        score,
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, locale || 'en'));
  return scored.slice(0, limit).map(({ score: _, ...rest }) => rest);
}

// ---------- Timer state helpers ----------
export function clampTimerMinutes(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return TIMER_DEFAULT_MINUTES;
  return Math.max(TIMER_MIN_MINUTES, Math.min(TIMER_MAX_MINUTES, n));
}

export function timerView(record, defaultMinutes = TIMER_DEFAULT_MINUTES, now = Date.now()) {
  const widgetMins = clampTimerMinutes(defaultMinutes);
  const mins = clampTimerMinutes(record?.minutes ?? widgetMins);
  if (record?.endAt > 0) {
    const left = record.endAt - now;
    if (left <= 0) return { status: 'done', remainingMs: 0, minutes: mins, endAt: record.endAt };
    return { status: 'running', remainingMs: left, minutes: mins, endAt: record.endAt };
  }
  if (record?.done === true) return { status: 'done', remainingMs: 0, minutes: mins, endAt: 0 };
  if (record?.pausedLeftMs > 0) {
    const fullMs = mins * 60_000;
    return { status: 'paused', remainingMs: Math.min(fullMs, record.pausedLeftMs), minutes: mins, endAt: 0 };
  }
  // Idle timers always reflect the widget's configured minutes (including changes synced from another computer).
  return { status: 'idle', remainingMs: widgetMins * 60_000, minutes: widgetMins, endAt: 0 };
}

export function startTimerState(record, defaultMinutes = TIMER_DEFAULT_MINUTES, now = Date.now()) {
  const mins = clampTimerMinutes(defaultMinutes);
  const view = timerView(record, mins, now);
  const duration = view.status === 'paused' && view.remainingMs > 0 ? view.remainingMs : mins * 60_000;
  return { minutes: mins, endAt: now + duration, pausedLeftMs: 0, done: false };
}

export function pauseTimerState(record, defaultMinutes = TIMER_DEFAULT_MINUTES, now = Date.now()) {
  const view = timerView(record, defaultMinutes, now);
  if (view.status !== 'running') return record || resetTimerState(defaultMinutes);
  return { minutes: view.minutes, endAt: 0, pausedLeftMs: view.remainingMs, done: false };
}

export function resetTimerState(defaultMinutes = TIMER_DEFAULT_MINUTES) {
  return { minutes: clampTimerMinutes(defaultMinutes), endAt: 0, pausedLeftMs: 0, done: false };
}

export function formatTimer(ms) {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

// Compute the alarms background.js should maintain for active timer widgets.
// When `liveWidgetIds` is supplied, timers for removed widgets are excluded.
export function timerAlarmsFromMap(timersMap, now = Date.now(), liveWidgetIds = null) {
  const want = new Map();
  if (!timersMap || typeof timersMap !== 'object') return want;
  for (const [id, rec] of Object.entries(timersMap)) {
    if (liveWidgetIds && !liveWidgetIds.has(id)) continue;
    if (typeof id === 'string' && id && rec?.endAt > now) {
      want.set(`${WIDGET_TIMER_PREFIX}${id}|${rec.endAt}`, rec.endAt);
    }
  }
  return want;
}

// Drop local timer records whose widget id no longer exists in settings.widgets.
export function pruneOrphanTimers(timersMap, widgets) {
  if (!timersMap || typeof timersMap !== 'object') return { next: {}, changed: false };
  const keep = new Set((Array.isArray(widgets) ? widgets : []).map((w) => w?.id).filter(Boolean));
  const next = {};
  let changed = false;
  for (const [id, rec] of Object.entries(timersMap)) {
    if (keep.has(id)) next[id] = rec;
    else changed = true;
  }
  return { next, changed };
}
