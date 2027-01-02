// Notes: the user's own pages of rich text, in a drawer of the new tab page (newtab.js). They are `state.notes`, each
// { id, rev, at, html }: `rev` changes with every edit (sync compares it), `at` is when it was last edited (the list is
// newest first). The html is what the editor wrote, put through clean() before it is ever shown.
//
// They follow the user the way the look does (sync.js). Through the browser's own sync a note is [id, rev, at, html],
// its pictures named, not carried: <img data-pic="ID"> (synced()); a computer that never had one shows its place.
// With a sync code the encrypted list holds only an index of the notes, [id, rev, at, ref]: each note's text (its
// "body", the html with its pictures named) is kept by the site on its own, encrypted, as a picture is, under an id
// worked out from it and the key (forSite()). So the notes don't weigh on the list, one note's change is one body,
// and a body the site already has (the same text) isn't sent again. A body too long to be kept that way (MAX_DATA)
// stays in the index itself, as its html. A note whose body this browser hasn't fetched yet is { id, rev, at, body }
// with no html: it isn't shown, and goes on being named, until fetchPictures (sync.js) brings the body (fromSite()).
//
// The pure helpers are unit-tested in Node; clean() needs a DOM, and is tested in the page (test/e2e.mjs).

const rid = () => crypto.getRandomValues(new Uint8Array(9)).toBase64({ alphabet: 'base64url' });

export const newNote = (html = '') => ({ id: rid(), rev: rid(), at: Date.now(), html });
export function edit(note, html) {
  note.html = html;
  note.rev = rid();
  note.at = Date.now();
}
export const newestFirst = (notes) => [...notes].sort((a, b) => b.at - a.at);

// The pinned notes first, newest first inside each part.
export function orderedNotes(notes, pinnedIds = []) {
  const pinned = new Set(pinnedIds);
  return [...notes].sort((a, b) => Number(pinned.has(b.id)) - Number(pinned.has(a.id)) || b.at - a.at);
}

// Pin or unpin a note. `existingIds` (the notes there are now) lets the list drop ids of notes already deleted.
export function togglePin(pinnedIds = [], id, existingIds = null) {
  const existing = existingIds && new Set(existingIds);
  const pinned = pinnedIds.filter((x) => !existing || existing.has(x));
  const at = pinned.indexOf(id);
  if (at >= 0) pinned.splice(at, 1);
  else if (!existing || existing.has(id)) pinned.push(id);
  return pinned;
}

// ---------- merging ----------
// Take the synced notes (`theirs`, local form) into this computer's, knowing what both had when they last met (`seen`,
// id → rev; null: never). A note changed on one side only takes that side's; one deleted on one side and unchanged on
// the other goes; one changed on both (or, the first time, two different notes under one id) is kept twice, the one
// edited last in its place and the other as a copy. Nothing written on either side is lost. Returns the notes.
// `copies` false (to-dos, todos.js): of one changed on both, the one changed last is kept, and no copy.
export function mergeNotes(mine, theirs, seen, copies = true) {
  const here = new Map(mine.map((n) => [n.id, n]));
  const there = new Map(theirs.map((n) => [n.id, n]));
  const out = [];
  for (const id of new Set([...here.keys(), ...there.keys()])) {
    const m = here.get(id);
    const t = there.get(id);
    const was = seen?.[id];
    if (m && t) {
      if (m.rev === t.rev || t.rev === was) out.push(m); // the same, or changed here only
      else if (m.rev === was) out.push(t); // changed there only
      else {
        const [first, second] = m.at >= t.at ? [m, t] : [t, m];
        out.push(first);
        if (copies && second.html !== first.html) out.push({ ...second, id: rid(), rev: rid() });
      }
    } else if (m) {
      if (!was || m.rev !== was) out.push(m); // new here, or changed here after it was deleted there
    } else if (!was || t.rev !== was) out.push(t); // new there, or changed there after it was deleted here
  }
  return out;
}

// id → rev of synced notes, for the next merge.
export const revsOf = (synced) => synced && Object.fromEntries(synced.map(([id, rev]) => [id, rev]));

// Synced notes as Tabdial writes them, or null: whoever can write to the user's sync could put anything there.
export function readSynced(value) {
  const ok = Array.isArray(value) && value.every((n) => Array.isArray(n) && n.length === 4 && typeof n[0] === 'string'
    && typeof n[1] === 'string' && Number.isFinite(n[2]) && typeof n[3] === 'string');
  return ok ? value : null;
}

// ---------- pictures ----------
const PICTURE_IN = /<img src="(data:image\/[^"]+)">/g;
const NAMED_IN = /<img data-pic="([\w-]{22})">/g;

export const shown = (notes) => notes.filter((n) => typeof n.html === 'string'); // not waiting for their body
export const isId = (ref) => /^[\w-]{22}$/.test(ref);

// A note's html with its pictures named by `idOf` (async, picture → id). One it can't name (too big to sync, idOf
// answers '') is left out there.
async function body(html, idOf) {
  const ids = new Map();
  for (const [, data] of html.matchAll(PICTURE_IN)) ids.set(data, await idOf(data));
  return html.replace(PICTURE_IN, (all, data) => (ids.get(data) ? `<img data-pic="${ids.get(data)}">` : ''));
}

// The notes as the browser's own sync carries them: [id, rev, at, html].
export const synced = (notes, idOf) => Promise.all(shown(notes).map(async ({ id, rev, at, html }) => [id, rev, at, await body(html, idOf)]));

// The notes as the site keeps them: the index, and the bodies it names by id (bodyId: body → id, or '' when too long).
export async function forSite(notes, idOf, bodyId) {
  const bodies = new Map();
  const index = await Promise.all(notes.map(async (n) => {
    if (typeof n.html !== 'string') return [n.id, n.rev, n.at, n.body]; // not here yet: as it was named
    const text = await body(n.html, idOf);
    const ref = await bodyId(text);
    if (ref) bodies.set(ref, text);
    return [n.id, n.rev, n.at, ref || text];
  }));
  return { index, bodies };
}

// Synced notes as this computer keeps them, the bodies and pictures `have` has (id → body or picture) put in.
export const local = (notes, have) => notes.map(([id, rev, at, ref]) => {
  if (!isId(ref)) return { id, rev, at, html: withPictures(ref, have) };
  return have.has(ref) ? { id, rev, at, html: withPictures(have.get(ref), have) } : { id, rev, at, body: ref };
});
export const withPictures = (html, have) => html.replace(NAMED_IN, (all, id) => (have.has(id) && have.get(id).startsWith('data:image/') ? `<img src="${have.get(id)}">` : all));

// Bodies and pictures have come (id → what it is): put them in the notes waiting for them.
export function fill(notes, have) {
  for (const n of notes) {
    if (typeof n.html !== 'string' && have.has(n.body)) {
      n.html = have.get(n.body);
      delete n.body;
    }
    if (typeof n.html === 'string') n.html = withPictures(n.html, have);
  }
}

// The pictures in these notes (local form); the ids of the bodies and pictures they name and this computer doesn't
// have yet.
export const picturesIn = (notes) => shown(notes).flatMap((n) => [...n.html.matchAll(PICTURE_IN)].map((m) => m[1]));
export const namedIn = (notes) => notes.flatMap((n) => (typeof n.html === 'string' ? [...n.html.matchAll(NAMED_IN)].map((m) => m[1]) : [n.body]));
// What an index and its bodies name on the site: the bodies, and the pictures in them.
export const namedBy = (index, bodies) => [...(index || []).map(([, , , ref]) => ref).filter(isId),
  ...[...bodies.values(), ...(index || []).map(([, , , ref]) => ref).filter((ref) => !isId(ref))].flatMap((html) => [...html.matchAll(NAMED_IN)].map((m) => m[1]))];

// ---------- Markdown export ----------
// A note as a Markdown file. This parser is deliberately small and dependency-free so the helper can be unit-tested in
// Node, where there is no DOM; it only needs the HTML the note editor can write, plus the shapes older notes and tests
// may carry. Anything unknown is kept as its text, never as HTML.
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', hellip: '…', mdash: '—', ndash: '–' };
const decodeEntities = (text) => String(text ?? '').replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, entity) => {
  if (entity[0] === '#') {
    const hex = entity[1]?.toLowerCase() === 'x';
    const digits = entity.slice(hex ? 2 : 1);
    if (!(hex ? /^[0-9a-f]+$/i : /^[0-9]+$/).test(digits)) return all;
    const code = Number.parseInt(digits, hex ? 16 : 10);
    return code <= 0x10ffff ? String.fromCodePoint(code) : all;
  }
  return ENTITIES[entity.toLowerCase()] ?? all;
});

function parseAttrs(source) {
  const attrs = {};
  for (const match of source.matchAll(/([:\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g)) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  }
  return attrs;
}

function readTag(html, at) {
  let quote = '';
  for (let i = at + 1; i < html.length; i++) {
    const c = html[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return html.slice(at, i + 1);
  }
  return html.slice(at);
}

const VOID_TAGS = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);
const SKIPPED_TAGS = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'NOSCRIPT', 'TITLE', 'HEAD', 'META', 'LINK', 'BUTTON', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM']);
const BLOCK_TAGS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'MAIN', 'HEADER', 'FOOTER', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'TABLE', 'TR', 'TD', 'TH', 'HR']);
const el = (tag, attrs = {}) => ({ tag, attrs, children: [] });

function parseHtml(html) {
  const root = el('');
  const stack = [root];
  const top = () => stack.at(-1);
  const closeTop = () => { if (stack.length > 1) stack.pop(); };
  const closeNamed = (tag) => {
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].tag === tag) {
        stack.length = i;
        return;
      }
    }
  };
  let skipping = 0;
  for (let at = 0; at < html.length;) {
    const next = html.indexOf('<', at);
    const text = html.slice(at, next < 0 ? html.length : next);
    if (text && !skipping) top().children.push({ text: decodeEntities(text) });
    if (next < 0) break;
    if (html.startsWith('<!--', next)) {
      at = html.indexOf('-->', next + 4);
      at = at < 0 ? html.length : at + 3;
      continue;
    }
    const raw = readTag(html, next);
    at = next + raw.length;
    const match = raw.match(/^<\s*(\/)?\s*([a-z][\w-]*)([\s\S]*?)\/?>$/i);
    if (!match) continue;
    const [, end, name, rest] = match;
    const tag = name.toUpperCase();
    if (skipping) {
      if (SKIPPED_TAGS.has(tag)) skipping += end ? -1 : Number(!VOID_TAGS.has(tag) && !/\/\s*>$/.test(raw));
      if (skipping < 0) skipping = 0;
      continue;
    }
    if (SKIPPED_TAGS.has(tag)) {
      if (!end && !VOID_TAGS.has(tag) && !/\/\s*>$/.test(raw)) skipping = 1;
      continue;
    }
    if (end) {
      closeNamed(tag);
      continue;
    }
    // The HTML the editor writes is normally well-formed; these few rules also accept the common omitted endings.
    if (tag === 'LI' && top().tag === 'LI') closeTop();
    else if (tag === 'TR') {
      if (['TD', 'TH'].includes(top().tag)) closeTop();
      if (top().tag === 'TR') closeTop();
    } else if (['TD', 'TH'].includes(tag) && ['TD', 'TH'].includes(top().tag)) closeTop();
    else if (BLOCK_TAGS.has(tag) && !['TD', 'TH', 'TR', 'LI'].includes(tag) && top().tag === 'P') closeTop();
    const node = el(tag, parseAttrs(rest.replace(/\/\s*$/, '')));
    top().children.push(node);
    if (!VOID_TAGS.has(tag) && !/\/\s*>$/.test(raw)) stack.push(node);
  }
  return root;
}

const escapeMd = (text) => text.replace(/\\/g, '\\\\').replace(/([*_`[\]])/g, '\\$1');
const elementChildren = (node) => (node.children || []).filter((child) => child.tag);
const ownText = (node) => (node.children || []).map((child) => (child.text ?? ownText(child))).join('');
const wrapMd = (content, mark) => {
  const match = content.match(/^(\s*)([\s\S]*?)(\s*)$/);
  return match[2] ? `${match[1]}${mark}${match[2]}${mark}${match[3]}` : content;
};

function inlineMarkdown(node) {
  if (Object.hasOwn(node, 'text')) return escapeMd(node.text.replace(/\s+/g, ' '));
  const children = () => (node.children || []).map(inlineMarkdown).join('');
  switch (node.tag) {
    case 'BR': return '  \n';
    case 'INPUT': return '';
    case 'IMG': return '![image]';
    case 'B':
    case 'STRONG': return wrapMd(children(), '**');
    case 'I':
    case 'EM': return wrapMd(children(), '*');
    case 'S':
    case 'STRIKE':
    case 'DEL': return wrapMd(children(), '~~');
    case 'CODE': {
      const code = ownText(node).replace(/\s+/g, ' ').trim().replaceAll('`', '\\`');
      return code ? `\`${code}\`` : '';
    }
    case 'A': {
      const text = children().trim();
      const href = (node.attrs.href || '').trim();
      if (!/^(https?:|mailto:)/i.test(href)) return text;
      const label = text || escapeMd(href);
      const target = href.replace(/\s/g, '%20').replaceAll('(', '%28').replaceAll(')', '%29');
      return `[${label}](${target})`;
    }
    case 'TABLE': return `\n${tableMarkdown(node)}\n`;
    case 'UL':
    case 'OL': return `\n${listMarkdown(node)}\n`;
    default: return children();
  }
}

const inlineOf = (node) => inlineMarkdown(node).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();

function findCheckbox(node) {
  if (node.tag === 'INPUT' && (node.attrs.type || '').toLowerCase() === 'checkbox') return node;
  for (const child of elementChildren(node)) {
    if (['UL', 'OL'].includes(child.tag)) continue; // a nested list's box belongs to its own item, never to the parent
    const found = findCheckbox(child);
    if (found) return found;
  }
  return null;
}

function listMarkdown(list, depth = 0) {
  const lines = [];
  const pad = '  '.repeat(depth);
  let number = 1;
  for (const item of elementChildren(list).filter((child) => child.tag === 'LI')) {
    const nested = elementChildren(item).filter((child) => ['UL', 'OL'].includes(child.tag));
    const contentNodes = (item.children || []).filter((child) => !child.tag || !['UL', 'OL'].includes(child.tag));
    const content = blocksMarkdown(contentNodes).replace(/\n{3,}/g, '\n\n').trim();
    const checkbox = findCheckbox(item);
    const checklist = Boolean(checkbox || Object.hasOwn(list.attrs, 'data-checklist') || Object.hasOwn(item.attrs, 'data-done'));
    const done = checkbox ? Object.hasOwn(checkbox.attrs, 'checked') : Object.hasOwn(item.attrs, 'data-done') && item.attrs['data-done'] !== 'false';
    const marker = checklist ? `- [${done ? 'x' : ' '}] ` : list.tag === 'OL' ? `${number}. ` : '- ';
    const contentLines = content ? content.split('\n') : [''];
    lines.push(`${pad}${marker}${contentLines[0].trim()}`);
    for (const line of contentLines.slice(1)) if (line.trim()) lines.push(`${pad}  ${line.trimEnd()}`);
    for (const child of nested) {
      const rendered = listMarkdown(child, depth + 1);
      if (rendered) lines.push(rendered);
    }
    number += 1;
  }
  return lines.join('\n');
}

function rowsIn(table) {
  const rows = [];
  const walk = (node) => {
    for (const child of elementChildren(node)) {
      if (child.tag === 'TR') rows.push(child);
      else if (child.tag !== 'TABLE') walk(child);
    }
  };
  walk(table);
  return rows;
}

function tableMarkdown(table) {
  const rows = rowsIn(table).map((tr) => elementChildren(tr).filter((cell) => ['TD', 'TH'].includes(cell.tag))
    .map((cell) => ({ th: cell.tag === 'TH', text: inlineOf(cell).replace(/\n+/g, '<br>').replaceAll('|', '\\|') })))
    .filter((row) => row.length);
  if (!rows.length) return '';
  const headerAt = rows.findIndex((row) => row.some((cell) => cell.th));
  const headAt = headerAt >= 0 ? headerAt : 0; // GFM needs a header: without one, the first row stands in for it.
  const width = Math.max(...rows.map((row) => row.length));
  const cellsOf = (row) => Array.from({ length: width }, (_, i) => row[i]?.text || '');
  const line = (cells) => `| ${cells.map((cell) => cell.trim()).join(' | ')} |`;
  const out = [line(cellsOf(rows[headAt])), `| ${Array.from({ length: width }, () => '---').join(' | ')} |`];
  rows.forEach((row, i) => { if (i !== headAt) out.push(line(cellsOf(row))); });
  return out.join('\n');
}

function quoteMarkdown(node) {
  const hasBlocks = elementChildren(node).some((child) => BLOCK_TAGS.has(child.tag));
  const text = hasBlocks ? blocksMarkdown(node.children) : inlineOf(node);
  return text.split('\n').map((line) => (line.trim() ? `> ${line.trimEnd()}` : '>')).join('\n');
}

function blockMarkdown(node) {
  if (Object.hasOwn(node, 'text')) return escapeMd(node.text.replace(/\s+/g, ' '));
  if (['H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(node.tag)) {
    const text = inlineOf(node);
    return text && `${'#'.repeat(Math.min(6, Number(node.tag[1])))} ${text}`;
  }
  if (node.tag === 'UL' || node.tag === 'OL') return listMarkdown(node);
  if (node.tag === 'TABLE') return tableMarkdown(node);
  if (node.tag === 'BLOCKQUOTE') return quoteMarkdown(node);
  if (node.tag === 'PRE') {
    const text = ownText(node).replace(/^\n+|\n+$/g, '');
    const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) || ['']).map((run) => run.length + 1)));
    return text ? `${fence}\n${text}\n${fence}` : '';
  }
  if (node.tag === 'HR') return '---';
  if (BLOCK_TAGS.has(node.tag)) return blocksMarkdown(node.children || []);
  return inlineOf(node);
}

// Consecutive inline nodes are one paragraph; block nodes break paragraphs and are rendered recursively. Treating every
// direct child as its own block would split `Hello <b>world</b>`, while treating containers as inline would glue their
// paragraphs together.
function blocksMarkdown(nodes) {
  const parts = [];
  let inline = [];
  const flushInline = () => {
    const text = inline.map(inlineMarkdown).join('').replace(/\n{3,}/g, '\n\n').trim();
    if (text) parts.push(text);
    inline = [];
  };
  for (const node of nodes) {
    if (!node.tag || !BLOCK_TAGS.has(node.tag)) {
      inline.push(node);
      continue;
    }
    flushInline();
    const part = blockMarkdown(node);
    if (part.trim()) parts.push(part);
  }
  flushInline();
  return parts.join('\n\n');
}

/**
 * Convert a note's cleaned HTML to tidy Markdown. Pictures become a short `![image]` placeholder: their data URLs can
 * be hundreds of kilobytes and would make the exported file useless as notes.
 *
 * @param {string} html the note HTML
 * @returns {string} Markdown, without a trailing blank line
 */
export function noteToMarkdown(html) {
  const markdown = blocksMarkdown(parseHtml(String(html ?? '')).children)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return markdown;
}

// ---------- cleaning ----------
// Only what the editor makes, and nothing that runs or reaches out: the html came from the user's sync, a pasted page
// or an imported file. Other elements give up their text (script and the like nothing); links are http(s) or mailto;
// pictures are data: images or named ones; styles are a color and a background color.
const KEEP = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'DEL', 'STRIKE', 'H1', 'H2', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE',
  'PRE', 'CODE', 'A', 'SPAN', 'MARK', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TD', 'TH', 'IMG', 'HR', 'SUB', 'SUP']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'SVG', 'MATH', 'NOSCRIPT', 'TITLE', 'HEAD', 'META', 'LINK',
  'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM']);
const AS = { DIV: 'P', H4: 'H3', H5: 'H3', H6: 'H3', FONT: 'SPAN', INS: 'U' };
const COLOR = /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]{3,20})$/i;

export function clean(html) {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const out = doc.createElement('body');
  const copy = (from, to) => {
    for (const node of from.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) { to.append(node.textContent); continue; }
      if (node.nodeType !== Node.ELEMENT_NODE || DROP.has(node.tagName)) continue;
      const tag = AS[node.tagName] || node.tagName;
      if (!KEEP.has(tag)) { copy(node, to); continue; }
      const el = doc.createElement(tag);
      if (tag === 'A') {
        const href = node.getAttribute('href') || '';
        if (/^(https?:|mailto:)/i.test(href)) el.setAttribute('href', href);
      } else if (tag === 'IMG') {
        const src = node.getAttribute('src') || '';
        const pic = node.getAttribute('data-pic') || '';
        const cid = node.getAttribute('data-cid') || '';
        const hasCid = /^[A-Za-z0-9_-]{32}$/.test(cid);
        const hasSrc = /^data:image\/(png|jpeg|gif|webp);base64,[\w+/=]+$/.test(src) || /^blob:[^\s"'<>]+$/i.test(src);
        if (hasCid) {
          el.setAttribute('data-cid', cid);
          if (hasSrc) el.setAttribute('src', src);
        } else if (hasSrc) el.setAttribute('src', src);
        else if (/^[\w-]{22}$/.test(pic)) el.setAttribute('data-pic', pic);
        else continue; // a picture on a server: it would be asked for on every new tab
      } else if (tag === 'UL' && node.hasAttribute('data-checklist')) el.setAttribute('data-checklist', '');
      else if (tag === 'LI' && node.getAttribute('data-done') === 'true') el.setAttribute('data-done', 'true');
      else if (tag === 'TD' || tag === 'TH') {
        for (const name of ['colspan', 'rowspan']) if (/^\d{1,2}$/.test(node.getAttribute(name) || '')) el.setAttribute(name, node.getAttribute(name));
      }
      const style = [['color', node.style?.color || (node.tagName === 'FONT' && node.getAttribute('color'))], ['background-color', node.style?.backgroundColor]]
        .filter(([, v]) => v && COLOR.test(v.trim())).map(([name, v]) => `${name}: ${v.trim()}`).join('; ');
      if (style && ['SPAN', 'MARK', 'TD', 'TH'].includes(tag)) el.setAttribute('style', style);
      copy(node, el);
      if (tag === 'SPAN' && !el.attributes.length) to.append(...el.childNodes);
      else if (tag !== 'P' || el.childNodes.length) to.append(el); // a paragraph with nothing in it shows nothing
    }
  };
  copy(doc.body, out);
  return out.innerHTML;
}
