// On-demand page-text extraction for the AI briefing: a dependency-free module that runs the same in Node,
// the service worker and a page. The HTML half is a small string scanner, never DOMParser (which a service
// worker does not have); the fetch half asks without cookies and reads at most MAX_FETCH_BYTES.

export const MAX_PAGE_CHARS = 3500;
export const MAX_FETCH_BYTES = 512 * 1024;
export const FETCH_TIMEOUT_MS = 6000;

const normalizeWhitespace = (raw) => String(raw ?? '')
  .replace(/\r\n?/g, '\n')
  .replace(/[\u0085\u2028\u2029]/g, '\n')
  .replace(/[\t\f\v\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/g, ' ')
  .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
  .replace(/ {2,}/g, ' ')
  .replace(/ *\n */g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const limitOf = (maxChars) => {
  if (maxChars === Infinity) return Infinity;
  const limit = Math.floor(Number(maxChars));
  return Number.isFinite(limit) ? Math.max(0, limit) : MAX_PAGE_CHARS;
};

// The largest whole character index at or below end: never leave half of a surrogate pair in the output.
const safeEnd = (text, end) => {
  while (end > 0 && end < text.length) {
    const high = text.charCodeAt(end - 1);
    const low = text.charCodeAt(end);
    if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) end--;
    else break;
  }
  return end;
};

// Clip already-normalized text, preferring a sentence end or word break close to the cap and falling back
// to any earlier boundary. The ellipsis is part of the budget, so the result never exceeds maxChars.
const clipText = (text, maxChars) => {
  const limit = limitOf(maxChars);
  if (text.length <= limit) return { text, truncated: false };
  if (limit === 0) return { text: '', truncated: true };
  if (limit === 1) return { text: '…', truncated: true };

  const budget = limit - 1;
  const near = Math.max(1, Math.floor(budget * 0.6));
  let cut = 0;
  const last = Math.min(budget, text.length) - 1;
  for (let i = last; i >= near; i--) {
    if ('.!?。！？'.includes(text[i])) {
      cut = i + 1;
      break;
    }
  }
  if (!cut) {
    for (let i = last; i >= near; i--) {
      if (text[i] === ' ' || text[i] === '\n') {
        cut = i;
        break;
      }
    }
  }
  if (!cut) {
    for (let i = last; i >= 0; i--) {
      if (text[i] === ' ' || text[i] === '\n' || '.!?。！？'.includes(text[i])) {
        cut = text[i] === ' ' || text[i] === '\n' ? i : i + 1;
        break;
      }
    }
  }
  cut = safeEnd(text, cut || budget);
  let head = text.slice(0, cut).trimEnd();
  if (!head) head = text.slice(0, safeEnd(text, budget)).trimEnd();
  return { text: `${head}…`, truncated: true };
};

export function cleanText(raw, maxChars = MAX_PAGE_CHARS) {
  return clipText(normalizeWhitespace(raw), maxChars).text;
}

const NAMED_ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  mdash: '—',
  ndash: '–',
  hellip: '…',
};

export function decodeEntities(str) {
  return String(str ?? '').replace(/&(amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|#(?:x[0-9a-f]+|\d+));/gi, (whole, entity) => {
    const key = entity.toLowerCase();
    if (key.startsWith('#')) {
      const hex = key[1] === 'x';
      const code = parseInt(key.slice(hex ? 2 : 1), hex ? 16 : 10);
      try {
        return String.fromCodePoint(code);
      } catch {
        return whole;
      }
    }
    return NAMED_ENTITIES[key] ?? whole;
  });
}

// ---------- a small HTML scanner ----------

const ATTR = /([\w-]+)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
const DROP_TAGS = new Set(['script', 'style', 'noscript', 'svg', 'template', 'iframe', 'nav', 'header', 'footer', 'aside', 'form', 'title']);
const RAW_TEXT_TAGS = new Set(['script', 'style', 'title', 'textarea']);
const BLOCK_TAGS = new Set([
  'address', 'article', 'blockquote', 'dd', 'details', 'dialog', 'div', 'dl', 'dt', 'fieldset', 'figcaption',
  'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section', 'table', 'tr', 'ul',
]);

const attrsOf = (inner) => {
  const out = {};
  for (const m of inner.matchAll(ATTR)) out[m[1].toLowerCase()] = (m[2] || '').replace(/^["']|["']$/g, '');
  return out;
};

const tagEnd = (html, from) => {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const ch = html[i];
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '>') return i;
  }
  return -1;
};

// Parse the tag beginning exactly at start, or null when the '<' is ordinary text. Attribute scanning is
// quote-aware so a '>' inside an attribute does not end the tag early.
const parseTagAt = (html, start) => {
  let i = start + 1;
  let closing = false;
  if (html[i] === '/') {
    closing = true;
    i++;
  }
  if (!/[a-z]/i.test(html[i] || '')) return null;
  const nameStart = i;
  while (i < html.length && /[\w:-]/.test(html[i])) i++;
  const name = html.slice(nameStart, i).toLowerCase();
  const end = tagEnd(html, i);
  const tagStop = end < 0 ? html.length : end;
  let attrs = html.slice(i, tagStop);
  const selfClosing = !closing && end >= 0 && /\/\s*$/.test(attrs);
  if (selfClosing) attrs = attrs.replace(/\/\s*$/, '');
  return { type: 'tag', start, end: end < 0 ? html.length : end + 1, closing, selfClosing, name, attrs };
};

// The next markup token at or after from. Comments and declarations are tokens of their own so callers can
// drop their whole span; a '<' that does not start a tag is left as ordinary text.
const nextToken = (html, from) => {
  let pos = from;
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) return null;
    if (html.startsWith('<!--', lt)) {
      const close = html.indexOf('-->', lt + 4);
      return { type: 'comment', start: lt, end: close < 0 ? html.length : close + 3 };
    }
    const ch = html[lt + 1] || '';
    if (ch === '!' || ch === '?') {
      const end = tagEnd(html, lt + 2);
      return { type: 'declaration', start: lt, end: end < 0 ? html.length : end + 1 };
    }
    if (ch === '/' || /[a-z]/i.test(ch)) {
      const tag = parseTagAt(html, lt);
      if (tag) return tag;
    }
    pos = lt + 1;
  }
  return null;
};

const findRawClose = (html, start, name) => {
  const re = new RegExp(`</${name}\\b[^>]*>`, 'ig');
  re.lastIndex = start;
  const m = re.exec(html);
  return m ? { innerEnd: m.index, end: m.index + m[0].length } : null;
};

// Find the close matching an already-seen open tag, counting nested tags of the same name. Raw-text elements
// inside it are skipped as their close, because their contents are not markup.
const findClose = (html, start, name) => {
  if (RAW_TEXT_TAGS.has(name)) return findRawClose(html, start, name);
  let depth = 1;
  let cursor = start;
  while (cursor < html.length) {
    const token = nextToken(html, cursor);
    if (!token) break;
    if (token.type !== 'tag') {
      cursor = token.end;
      continue;
    }
    if (!token.closing && !token.selfClosing && RAW_TEXT_TAGS.has(token.name)) {
      const close = findRawClose(html, token.end, token.name);
      if (!close) return null;
      cursor = close.end;
      continue;
    }
    if (token.name === name) {
      if (token.closing) {
        depth--;
        if (depth === 0) return { innerEnd: token.start, end: token.end };
      } else if (!token.selfClosing) depth++;
    }
    cursor = token.end;
  }
  return null;
};

const skipRawToken = (html, token) => {
  const close = findRawClose(html, token.end, token.name);
  return close ? close.end : html.length;
};

// The inner HTML of elements with any of names, in document order. Ranges are matched with one stack per tag
// name, so even a pathologically nested page stays linear to scan. An unclosed element runs to the end, the
// same recovery a browser's parser applies at EOF. Raw-text elements are stepped over: markup inside a script
// string is not an element of the page.
const elementsNamed = (html, names) => {
  const wanted = new Set(names);
  const open = new Map([...wanted].map((name) => [name, []]));
  const dropped = new Map([...DROP_TAGS].map((name) => [name, 0]));
  let dropDepth = 0;
  const out = [];
  let cursor = 0;
  while (cursor < html.length) {
    const token = nextToken(html, cursor);
    if (!token) break;
    if (token.type !== 'tag') {
      cursor = token.end;
      continue;
    }
    if (!token.closing && !token.selfClosing && RAW_TEXT_TAGS.has(token.name)) {
      cursor = skipRawToken(html, token);
      continue;
    }
    if (DROP_TAGS.has(token.name)) {
      if (!token.closing && !token.selfClosing) {
        dropped.set(token.name, dropped.get(token.name) + 1);
        dropDepth++;
      } else if (token.closing && dropped.get(token.name) > 0) {
        dropped.set(token.name, dropped.get(token.name) - 1);
        dropDepth--;
      }
      cursor = token.end;
      continue;
    }
    if (!dropDepth && wanted.has(token.name)) {
      if (!token.closing) {
        if (token.selfClosing) out.push({ name: token.name, inner: '', start: token.start });
        else open.get(token.name).push({ name: token.name, contentStart: token.end, start: token.start });
      } else {
        const started = open.get(token.name).pop();
        if (started) out.push({ name: token.name, inner: html.slice(started.contentStart, token.start), start: started.start });
      }
    }
    cursor = token.end;
  }
  for (const name of wanted) {
    for (const started of open.get(name)) out.push({ name, inner: html.slice(started.contentStart), start: started.start });
  }
  return out.sort((a, b) => a.start - b.start);
};

const inlineText = (raw) => decodeEntities(raw).replace(/\s+/g, ' ').trim();

const titleOf = (html) => {
  let cursor = 0;
  while (cursor < html.length) {
    const token = nextToken(html, cursor);
    if (!token) break;
    if (token.type !== 'tag') {
      cursor = token.end;
      continue;
    }
    if (!token.closing && !token.selfClosing && token.name === 'title') {
      const close = findRawClose(html, token.end, 'title');
      return inlineText(html.slice(token.end, close ? close.innerEnd : html.length));
    }
    cursor = !token.closing && !token.selfClosing && RAW_TEXT_TAGS.has(token.name) ? skipRawToken(html, token) : token.end;
  }
  return '';
};

const descriptionOf = (html) => {
  let cursor = 0;
  while (cursor < html.length) {
    const token = nextToken(html, cursor);
    if (!token) break;
    if (token.type !== 'tag') {
      cursor = token.end;
      continue;
    }
    if (!token.closing && token.name === 'meta') {
      const attrs = attrsOf(token.attrs);
      if ((attrs.name || '').toLowerCase() === 'description') return inlineText(attrs.content || '');
    }
    cursor = !token.closing && !token.selfClosing && RAW_TEXT_TAGS.has(token.name) ? skipRawToken(html, token) : token.end;
  }
  return '';
};

// Render HTML-ish source to text. Source-layout whitespace inside text nodes collapses as it would in a
// browser; paragraph structure comes from the tags themselves.
const renderText = (html) => {
  let out = '';
  let cursor = 0;
  const newline = () => {
    if (out && !out.endsWith('\n')) out += '\n';
  };
  while (cursor < html.length) {
    const token = nextToken(html, cursor);
    if (!token) {
      out += html.slice(cursor).replace(/\s+/g, ' ');
      break;
    }
    out += html.slice(cursor, token.start).replace(/\s+/g, ' ');
    if (token.type !== 'tag') {
      cursor = token.end;
      continue;
    }
    if (DROP_TAGS.has(token.name)) {
      cursor = token.end;
      if (!token.closing && !token.selfClosing) {
        const close = findClose(html, token.end, token.name);
        cursor = close ? close.end : html.length;
      }
      continue;
    }
    if (token.name === 'br') newline();
    else if (token.closing) {
      if (token.name === 'td' || token.name === 'th') out += ' | ';
      else if (BLOCK_TAGS.has(token.name)) newline();
    } else if (!token.selfClosing && BLOCK_TAGS.has(token.name)) newline();
    cursor = token.end;
  }
  // A cell separator belongs between cells, not dangling at the end of a row or table.
  return out.replace(/ *\| *(?=\n|$)/g, '');
};

const renderedText = (html) => normalizeWhitespace(decodeEntities(renderText(html)));

export function extractTextFromHtml(html, maxChars = MAX_PAGE_CHARS) {
  const source = String(html ?? '');
  const title = titleOf(source);
  const description = descriptionOf(source);

  const articles = elementsNamed(source, ['article'])
    .map((element) => ({ element, text: renderedText(element.inner) }));
  const mains = elementsNamed(source, ['main'])
    .map((element) => ({ element, text: renderedText(element.inner) }));
  const substantial = (candidate) => candidate.text.length >= 200;
  let text = '';
  let found = false;
  const multiArticleMain = mains.find((candidate) => substantial(candidate)
    && elementsNamed(candidate.element.inner, ['article']).length >= 2);
  if (articles.length >= 2 && multiArticleMain && substantial(multiArticleMain)) {
    if (multiArticleMain.text.length > articles[0].text.length) {
      text = multiArticleMain.text;
      found = true;
    }
  }
  if (!found) {
    const article = articles.find(substantial);
    if (article) {
      text = article.text;
      found = true;
    }
  }
  if (!found) {
    const main = mains.find(substantial);
    if (main) {
      text = main.text;
      found = true;
    }
  }
  if (!found) {
    const body = elementsNamed(source, ['body'])[0];
    text = renderedText(body ? body.inner : source);
  }
  const clipped = clipText(text, maxChars);
  return { title, description, text: clipped.text, truncated: clipped.truncated };
}

// This function is serialized verbatim by chrome.scripting.executeScript({ func }) and run in the target
// page. Everything it uses must therefore be inside its own body: no module constants or helpers.
export function extractPageTextInTab(maxChars = 3500) {
  const doc = typeof document === 'undefined' ? null : document;
  const title = String(doc?.title || '').slice(0, 200);
  const failure = (reason) => ({ ok: false, reason, title, text: '', truncated: false });
  const empty = failure('empty');
  const normalize = (raw) => String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0085\u2028\u2029]/g, '\n')
    .replace(/[\t\f\v\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\ufeff]/g, ' ')
    .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
    .replace(/ {2,}/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const clip = (text) => {
    let limit = Math.floor(Number(maxChars));
    limit = Number.isFinite(limit) ? Math.max(0, limit) : 3500;
    if (text.length <= limit) return { text, truncated: false };
    if (limit === 0) return { text: '', truncated: true };
    if (limit === 1) return { text: '…', truncated: true };
    let budget = limit - 1;
    const near = Math.max(1, Math.floor(budget * 0.6));
    const last = Math.min(budget, text.length) - 1;
    let cut = 0;
    for (let i = last; i >= near; i--) {
      if ('.!?。！？'.includes(text[i])) {
        cut = i + 1;
        break;
      }
    }
    if (!cut) {
      for (let i = last; i >= near; i--) {
        if (text[i] === ' ' || text[i] === '\n') {
          cut = i;
          break;
        }
      }
    }
    if (!cut) {
      for (let i = last; i >= 0; i--) {
        if (text[i] === ' ' || text[i] === '\n' || '.!?。！？'.includes(text[i])) {
          cut = text[i] === ' ' || text[i] === '\n' ? i : i + 1;
          break;
        }
      }
    }
    if (!cut) cut = budget;
    while (cut > 0 && cut < text.length) {
      const high = text.charCodeAt(cut - 1);
      const low = text.charCodeAt(cut);
      if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) cut--;
      else break;
    }
    let head = text.slice(0, cut).trimEnd();
    if (!head) {
      while (budget > 0 && budget < text.length) {
        const high = text.charCodeAt(budget - 1);
        const low = text.charCodeAt(budget);
        if (high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff) budget--;
        else break;
      }
      head = text.slice(0, budget).trimEnd();
    }
    return { text: `${head}…`, truncated: true };
  };

  const computedStyleOf = (cur) => {
    let view = null;
    try {
      view = cur?.ownerDocument?.defaultView || null;
    } catch {}
    if (typeof view?.getComputedStyle === 'function') {
      try {
        const owned = view.getComputedStyle(cur);
        if (owned) return owned;
      } catch {}
    }
    if (typeof getComputedStyle === 'function') {
      try { return getComputedStyle(cur); } catch {}
    }
    return null;
  };
  const childNodesOf = (node) => {
    let list = [];
    try {
      list = node?.childNodes || node?.children || [];
      return Array.from(list);
    } catch {
      return [];
    }
  };
  const attrOf = (node, name) => {
    let value = null;
    if (typeof node?.getAttribute === 'function') {
      try { value = node.getAttribute(name); } catch {}
    }
    if (value != null) return String(value);
    const attrs = node?.attrs || node?._attrs;
    return attrs?.[name] == null ? null : String(attrs[name]);
  };
  const tagOf = (node) => String(node?.tagName || node?.tag || '').toUpperCase();
  const typeOf = (node) => {
    if (!node) return 0;
    if (typeof node.nodeType === 'number') return node.nodeType;
    if (typeof node.nodeValue === 'string') return 3;
    return tagOf(node) ? 1 : 0;
  };

  const visibleScan = (node) => {
    const skip = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, SVG: 1, TEMPLATE: 1, NAV: 1, HEADER: 1, FOOTER: 1, ASIDE: 1 };
    const block = { P: 1, DIV: 1, SECTION: 1, ARTICLE: 1, MAIN: 1, LI: 1, TR: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1, BR: 1, HR: 1, BLOCKQUOTE: 1, PRE: 1 };
    const parts = [];
    const visited = new Set();
    let charCount = 0;
    let stopped = false;
    let crossOriginFrame = false;
    let scanLimit = Math.floor(Number(maxChars));
    scanLimit = Number.isFinite(scanLimit) ? Math.max(0, scanLimit) : 3500;
    const scanBudget = scanLimit * 2;
    const push = (value) => {
      if (stopped) return;
      const text = String(value || '');
      if (!text) return;
      parts.push(text);
      charCount += text.length;
      if (charCount >= scanBudget) stopped = true;
    };
    const walk = (cur, depth = 0, frameDepth = 0) => {
      if (!cur || stopped || depth > 128 || visited.has(cur)) return;
      visited.add(cur);
      const type = typeOf(cur);
      if (type === 3) {
        if (cur.nodeValue) push(cur.nodeValue);
        return;
      }
      const tag = tagOf(cur);
      if (type !== 1 && !tag) {
        for (const child of childNodesOf(cur)) walk(child, depth + 1, frameDepth);
        return;
      }
      if (skip[tag] || cur.hidden || attrOf(cur, 'aria-hidden') === 'true' || attrOf(cur, 'aria-busy') === 'true') return;
      const cs = computedStyleOf(cur);
      if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || Number.parseFloat(cs.opacity) === 0)) return;
      if (cs && cs.display !== 'contents' && cs.overflow === 'hidden' && typeof cur.getBoundingClientRect === 'function') {
        try {
          const rect = cur.getBoundingClientRect();
          if (rect && rect.width <= 1 && rect.height <= 1) return;
        } catch {}
      }
      if (tag === 'BR') {
        push('\n');
        return;
      }
      if (tag === 'IFRAME') {
        push('\n');
        let frameBody = null;
        let frameAccessFailed = false;
        try {
          const frameDocument = cur.contentDocument || null;
          frameBody = frameDocument?.body || null;
        } catch {
          frameAccessFailed = true;
        }
        if (frameAccessFailed) {
          crossOriginFrame = true;
        } else if (frameBody && !visited.has(frameBody) && frameDepth < 3) {
          walk(frameBody, depth + 1, frameDepth + 1);
        } else if (!frameBody) {
          const src = String(attrOf(cur, 'src') || cur.src || '');
          if (/^https?:\/\//i.test(src)) crossOriginFrame = true;
        }
        push('\n');
        return;
      }
      if (block[tag]) push('\n');
      if (cur.nodeType == null && typeof cur.text === 'string') push(cur.text);
      for (const child of childNodesOf(cur)) walk(child, depth + 1, frameDepth);
      if (!stopped && cur.shadowRoot) {
        for (const child of childNodesOf(cur.shadowRoot)) walk(child, depth + 1, frameDepth);
      }
      if (tag === 'TD' || tag === 'TH') push(' | ');
      else if (block[tag]) push('\n');
    };
    walk(node);
    return { text: normalize(parts.join('')), crossOriginFrame };
  };
  const matchesCandidate = (node, selector) => {
    const tag = tagOf(node);
    if (selector === 'article') return tag === 'ARTICLE';
    if (selector === 'main') return tag === 'MAIN';
    if (attrOf(node, 'role') === 'main') return true;
    if (typeof node?.matches === 'function') {
      try { return node.matches('[role="main"]') === true; } catch {}
    }
    return false;
  };
  const collectCandidates = (selector) => {
    const light = [];
    const shadow = [];
    const seen = new Set();
    const scan = (cur, inShadow = false, depth = 0) => {
      if (!cur || depth > 128 || seen.has(cur)) return;
      seen.add(cur);
      const type = typeOf(cur);
      if (type === 3) return;
      const tag = tagOf(cur);
      if (type === 1 || tag) {
        if (matchesCandidate(cur, selector)) (inShadow ? shadow : light).push(cur);
        for (const child of childNodesOf(cur)) scan(child, inShadow, depth + 1);
        if (cur.shadowRoot) {
          for (const child of childNodesOf(cur.shadowRoot)) scan(child, true, depth + 1);
        }
        return;
      }
      for (const child of childNodesOf(cur)) scan(child, inShadow, depth + 1);
    };
    const seeds = [];
    if (doc?.documentElement) seeds.push(doc.documentElement);
    if (doc?.body) seeds.push(doc.body);
    if (!seeds.length && doc) seeds.push(doc);
    for (const seed of seeds) scan(seed);
    return light.concat(shadow);
  };

  const descendantArticleCount = (rootNode) => {
    let count = 0;
    const seen = new Set();
    const scan = (cur, depth = 0) => {
      if (!cur || depth > 128 || seen.has(cur) || count >= 2) return;
      seen.add(cur);
      if (tagOf(cur) === 'ARTICLE') count++;
      for (const child of childNodesOf(cur)) scan(child, depth + 1);
      if (cur.shadowRoot) {
        for (const child of childNodesOf(cur.shadowRoot)) scan(child, depth + 1);
      }
    };
    for (const child of childNodesOf(rootNode)) scan(child);
    return count;
  };
  const candidateInfo = (el) => ({ el, scan: visibleScan(el) });
  const substantial = (candidate) => candidate.scan.text.length >= 200;
  const articleElements = collectCandidates('article');
  let firstArticle = null;
  let article = null;
  for (const el of articleElements) {
    const info = candidateInfo(el);
    if (!firstArticle) firstArticle = info;
    if (substantial(info)) {
      article = info;
      break;
    }
  }
  const mains = [];
  const mainSeen = new Set();
  for (const el of [...collectCandidates('main'), ...collectCandidates('[role="main"]')]) {
    if (mainSeen.has(el)) continue;
    mainSeen.add(el);
    mains.push(candidateInfo(el));
  }

  let root = null;
  const multiArticleMain = mains.find((candidate) => substantial(candidate) && descendantArticleCount(candidate.el) >= 2);
  if (articleElements.length >= 2 && firstArticle && multiArticleMain) {
    if (multiArticleMain.scan.text.length > firstArticle.scan.text.length) root = multiArticleMain.el;
  }
  if (!root && article) root = article.el;
  if (!root) {
    const main = mains.find(substantial);
    if (main) root = main.el;
  }
  root = root || doc?.body;
  if (!root) return empty;

  const finalScan = visibleScan(root);
  const normalized = finalScan.text;
  const hasCrossOriginFrame = finalScan.crossOriginFrame;
  const shellBoilerplate = /(?:browser\s+(?:is\s+not\s+supported|compatibility|not\s+supported)|unsupported\s+browser|enable\s+javascript|javascript\s+(?:is\s+required|must\s+be\s+enabled)|checking\s+your\s+browser|just\s+a\s+moment\.\.\.|please\s+upgrade\s+your\s+browser|浏览器不兼容|不支持当前浏览器|请升级浏览器|请启用\s*JavaScript|开启\s*JavaScript|网络信号丢失|页面无法加载)/i;
  const loadingOnly = /^(?:loading|please wait|正在加载|加载中|请稍候|载入中)[.…!！\s]*$/i;
  const authWallEn = /\b(?:sign\s*in\s+to\s+continue|log\s*in\s+to\s+continue|please\s+(?:sign|log)\s*in|single\s+sign[- ]on|enter\s+your\s+password|403\s+forbidden|access\s+denied|unauthorized|authentication\s+required)\b/i;
  const authWallZh = /(?:请先?登录|扫码登录|账号密码登录|手机验证码登录|统一身份认证|登录以继续|无权访问|需要登录)/;
  const authTitle = /^(?:sign\s*in|log\s*in|login|登录|登入|ログイン)\b/i;
  const authTitleCjk = /^(?:登录|登入|ログイン)/;
  if (!normalized) {
    if (doc?.readyState === 'loading') return failure('loading');
    if (hasCrossOriginFrame) return failure('cross_origin_frame');
    return empty;
  }
  if ((doc?.readyState === 'loading' && normalized.length < 300) || (normalized.length < 160 && loadingOnly.test(normalized))) return failure('loading');
  if ((normalized.length < 700 && (authWallEn.test(normalized) || authWallZh.test(normalized)))
    || (normalized.length < 300 && (authTitle.test(title) || authTitleCjk.test(title)))) return failure('auth');
  if (normalized.length < 700 && shellBoilerplate.test(normalized)) return failure('shell');
  if (normalized.length < 20) {
    if (hasCrossOriginFrame) return failure('cross_origin_frame');
    return empty;
  }
  const clipped = clip(normalized);
  return { ok: true, title, text: clipped.text, truncated: clipped.truncated };
}

// ---------- cookie-free fetching ----------

const cancelBody = async (res) => {
  try {
    if (res.body?.getReader) {
      const reader = res.body.getReader();
      try {
        await reader.cancel?.();
      } catch {}
      try {
        reader.releaseLock?.();
      } catch {}
    } else if (res.body?.cancel) await res.body.cancel();
  } catch {}
};

const bytesOf = (value) => {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (typeof value === 'string') return new TextEncoder().encode(value);
  return new Uint8Array(0);
};

// Decode the response stream only up to MAX_FETCH_BYTES. Once a chunk crosses the cap its tail is discarded
// and the reader is cancelled, so an endless or huge page cannot grow memory without bound.
const readLimited = async (res) => {
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const parts = [];
    let bytes = 0;
    let finished = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          break;
        }
        const chunk = bytesOf(value);
        if (!chunk.byteLength) continue;
        if (bytes + chunk.byteLength > MAX_FETCH_BYTES) {
          parts.push(decoder.decode(chunk.subarray(0, MAX_FETCH_BYTES - bytes), { stream: true }));
          bytes = MAX_FETCH_BYTES;
          break;
        }
        parts.push(decoder.decode(chunk, { stream: true }));
        bytes += chunk.byteLength;
      }
      parts.push(decoder.decode());
    } finally {
      if (!finished) {
        try {
          await reader.cancel?.();
        } catch {}
      }
      try {
        reader.releaseLock?.();
      } catch {}
    }
    return parts.join('');
  }
  const text = typeof res.text === 'function' ? await res.text() : '';
  return String(text ?? '').slice(0, MAX_FETCH_BYTES);
};

const SHELL_BOILERPLATE = /(?:browser\s+(?:is\s+not\s+supported|compatibility|not\s+supported)|unsupported\s+browser|enable\s+javascript|javascript\s+(?:is\s+required|must\s+be\s+enabled)|checking\s+your\s+browser|just\s+a\s+moment\.\.\.|please\s+upgrade\s+your\s+browser|浏览器不兼容|不支持当前浏览器|请升级浏览器|请启用\s*JavaScript|开启\s*JavaScript|网络信号丢失|页面无法加载)/i;
const isUnusableShell = (text) => text.length < 700 && SHELL_BOILERPLATE.test(text);

const AUTH_HOST_PREFIXES = ['login.', 'signin.', 'sso.', 'auth.', 'passport.', 'accounts.'];
const AUTH_PATH = /(?:^|\/)(?:login|log-in|signin|sign-in|sso|oauth2?|authorize|cas\/login|passport|account\/login)(?:\/|$|\.)/i;
const isAuthUrl = (urlObj) => {
  if (urlObj?.protocol !== 'http:' && urlObj?.protocol !== 'https:') return false;
  const hostname = String(urlObj.hostname || '').toLowerCase();
  if (AUTH_HOST_PREFIXES.some((prefix) => hostname.startsWith(prefix))) return true;
  return AUTH_PATH.test(urlObj.pathname || '');
};

export function isAuthRedirect(originalUrl, finalUrl) {
  let original;
  let final;
  try {
    original = new URL(String(originalUrl));
    final = new URL(String(finalUrl));
  } catch {
    return false;
  }
  if (final.protocol !== 'http:' && final.protocol !== 'https:') return false;
  return !isAuthUrl(original) && isAuthUrl(final);
}

const AUTH_WALL_EN = /\b(?:sign\s*in\s+to\s+continue|log\s*in\s+to\s+continue|please\s+(?:sign|log)\s*in|single\s+sign[- ]on|enter\s+your\s+password|403\s+forbidden|access\s+denied|unauthorized|authentication\s+required)\b/i;
const AUTH_WALL_ZH = /(?:请先?登录|扫码登录|账号密码登录|手机验证码登录|统一身份认证|登录以继续|无权访问|需要登录)/;
const AUTH_TITLE = /^(?:sign\s*in|log\s*in|login|登录|登入|ログイン)\b/i;
const AUTH_TITLE_CJK = /^(?:登录|登入|ログイン)/;
const isAuthWall = (title, text) => {
  const body = String(text ?? '');
  if (body.length >= 700) return false;
  if (AUTH_WALL_EN.test(body) || AUTH_WALL_ZH.test(body)) return true;
  const pageTitle = String(title ?? '');
  return body.length < 300 && (AUTH_TITLE.test(pageTitle) || AUTH_TITLE_CJK.test(pageTitle));
};

export async function fetchPageText(url, { maxChars = MAX_PAGE_CHARS, fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS } = {}) {
  let parsed;
  try {
    parsed = new URL(String(url));
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false, reason: 'invalid' };

  try {
    const res = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'follow',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.8' },
    });
    if (res?.url && isAuthRedirect(parsed, res.url)) {
      await cancelBody(res);
      return { ok: false, reason: 'auth' };
    }
    const status = typeof res?.status === 'number' ? res.status : (res?.ok === false ? 0 : 200);
    if (status === 401) {
      await cancelBody(res);
      return { ok: false, reason: 'auth', status: 401 };
    }
    if (status < 200 || status >= 300) {
      await cancelBody(res);
      return { ok: false, reason: 'http', status };
    }

    const typeHeader = res.headers?.get?.('content-type') ?? res.headers?.get?.('Content-Type') ?? '';
    const type = String(typeHeader).split(';')[0].trim().toLowerCase();
    const plain = type === 'text/plain';
    const html = !type || type === 'text/html' || type === 'application/xhtml' || type === 'application/xhtml+xml';
    if (!plain && !html) {
      await cancelBody(res);
      return { ok: false, reason: 'unsupported' };
    }

    const raw = await readLimited(res);
    let result;
    if (plain) {
      const normalized = normalizeWhitespace(raw);
      const clipped = clipText(normalized, maxChars);
      result = { title: '', description: '', text: clipped.text, truncated: clipped.truncated };
    } else result = extractTextFromHtml(raw, maxChars);
    if (!plain && isAuthWall(result.title, result.text)) return { ok: false, reason: 'auth', title: result.title };
    if (!plain && isUnusableShell(result.text)) return { ok: false, reason: 'shell', title: result.title };
    if (result.text.length < 20) return { ok: false, reason: 'empty', title: result.title };
    return {
      ok: true,
      title: result.title,
      description: result.description,
      text: result.text,
      truncated: result.truncated,
      partial: false,
    };
  } catch {
    return { ok: false, reason: 'network' };
  }
}
