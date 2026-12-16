// AI briefs for a stack of tabs. Two paths produce the same stream shape here: the zero-config nexuscortex.dev
// endpoint (web/api/brief.js), or the user's own key (BYOK) called directly through one of three provider protocols:
// OpenAI-compatible chat completions, Anthropic messages, or Gemini's native streamGenerateContent. The reply arrives
// as SSE, is parsed incrementally without losing split UTF-8 characters, and the Markdown is kept as data blocks until
// the UI renders it with document.createElement text nodes—never innerHTML.

export const BYOK_PRESETS = Object.freeze({
  openai: Object.freeze({ protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-6-luna', label: 'OpenAI (GPT-6 Luna)' }),
  anthropic: Object.freeze({ protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5', label: 'Claude (Haiku 5.5)' }),
  gemini: Object.freeze({ protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.1-flash-lite', label: 'Google Gemini' }),
  deepseek: Object.freeze({ protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash', label: 'DeepSeek' }),
  openrouter: Object.freeze({ protocol: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-6-luna', label: 'OpenRouter' }),
  custom: Object.freeze({ protocol: 'openai', baseUrl: '', model: '', label: 'Custom' }),
});

const MAX_SOURCES = 60;
const MAX_TEXT = 3500;
const MAX_TOTAL_TEXT = 52500;
const MAX_HISTORY = 6;
const MAX_HISTORY_CHARS = 8000;
const MAX_TITLE = 300;
const MAX_URL = 1000;

const clip = (value, max) => (typeof value === 'string' ? value.slice(0, max) : '');
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

export function formatSourceLocation(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, '');
    if (!host) return raw;
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (!segments.length) return host;
    let path = segments.slice(0, 2).join('/');
    if (path.length > 38) path = `${path.slice(0, 37)}…`;
    return `${host}/${path}${segments.length > 2 ? '/…' : ''}`;
  } catch {
    return raw;
  }
}

const isHttpUrl = (raw) => {
  try {
    return ['http:', 'https:'].includes(new URL(String(raw || '')).protocol);
  } catch {
    return false;
  }
};

function sanitizeBriefSources(sources) {
  let remaining = MAX_TOTAL_TEXT;
  return (Array.isArray(sources) ? sources : [])
    .filter((source) => isHttpUrl(source?.url))
    .slice(0, MAX_SOURCES)
    .map((source, position) => {
      const rawText = typeof source?.text === 'string' ? source.text : '';
      const budget = Math.min(MAX_TEXT, remaining);
      const text = clip(rawText, budget);
      const withoutText = budget === 0 && rawText.length > 0;
      remaining = Math.max(0, remaining - text.length);
      return {
        index: Number.isInteger(source?.index) && source.index > 0 ? source.index : position + 1,
        title: clip(source?.title, MAX_TITLE),
        url: clip(source?.url, MAX_URL),
        text,
        partial: source?.partial === true || withoutText,
      };
    });
}

export function sanitizeBriefInput({ stackName = '', question = '', lang = 'en', history = [] } = {}) {
  return {
    stackName: clip(stackName, 80),
    question: clip(clean(question), 500),
    lang: clip(lang, 20),
    history: (Array.isArray(history) ? history : [])
      .filter((item) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
      .slice(-MAX_HISTORY)
      .map((item) => ({ role: item.role, content: item.content.slice(0, MAX_HISTORY_CHARS) })),
  };
}

function presetOf(cfg) {
  const key = typeof cfg?.provider === 'string' ? cfg.provider : typeof cfg?.preset === 'string' ? cfg.preset : '';
  return BYOK_PRESETS[key] || null;
}

// Resolves preset defaults, then applies the endpoint rule strictly: remote endpoints must be HTTPS; plain HTTP is
// only for a model on this machine. Credentials, query strings and fragments are not part of a base URL.
export function resolveByokConfig(cfg) {
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return null;
  const preset = presetOf(cfg);
  const apiKeyInput = cfg.apiKey ?? cfg.key;
  const apiKey = typeof apiKeyInput === 'string' ? apiKeyInput : '';
  const baseUrlInput = clean(cfg.baseUrl ?? preset?.baseUrl);
  const model = clean(cfg.model ?? preset?.model);
  const protocolInput = clean(cfg.protocol).toLowerCase();
  const protocol = protocolInput || preset?.protocol || 'openai';
  if (!['openai', 'openai_responses', 'anthropic', 'gemini'].includes(protocol)) return null;
  if (!apiKey || !baseUrlInput || !model || apiKey.length > 300 || baseUrlInput.length > 500 || model.length > 120) return null;
  if (/[^\x21-\x7e]/.test(apiKey)) return null;
  let url;
  try {
    url = new URL(baseUrlInput);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  const localHttp = url.protocol === 'http:' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  if (url.protocol !== 'https:' && !localHttp) return null;
  return { apiKey, baseUrl: url.href.replace(/\/+$/, ''), model, protocol };
}

export const validByokConfig = (cfg) => resolveByokConfig(cfg) !== null;

function briefSystemPrompt(lang, mode) {
  const language = typeof lang === 'string' && lang ? lang : 'en';
  const nextHeading = /^zh(?:[-_]|$)/i.test(language) ? '### 下一步' : '### Next steps';
  const shared = `You are Tabdial's tab-stack briefing assistant. Write in the natural language matching the user's language or locale "${language}". Use only the supplied sources. Never invent details for a source marked partial: true; for such a source, only its title and URL are known. Cite every factual claim with its source number in square brackets, like [1] or [2]. Use Markdown only, never HTML.`;
  if (mode === 'followup') {
    return `${shared}\nAnswer the user's follow-up question directly and concisely using the same source context. Keep the citations next to the facts they support.`;
  }
  return `${shared}\nWrite a concise brief with exactly this structure:
1. A one-sentence overview.
2. Core points. If the sources are clearly comparing multiple products, hotels, tools, or options, use a compact Markdown table for that comparison.
3. The heading "${nextHeading}" followed by 2 or 3 executable action items, each starting with "- ".`;
}

function briefUserMessage({ stackName = '', sources = [], mode = 'brief', question = '' } = {}) {
  const lines = [`Tab stack: ${stackName || '(unnamed)'}`];
  if (mode === 'followup') lines.push(`Follow-up question: ${question}`);
  lines.push('Sources:');
  sources.forEach((source, position) => {
    const index = Number.isInteger(source?.index) ? source.index : position + 1;
    const text = clip(source?.text, MAX_TEXT);
    lines.push(
      `[${index}] ${clip(source?.title, MAX_TITLE) || '(untitled)'}`,
      `URL: ${clip(source?.url, MAX_URL)}`,
      `Partial: ${source?.partial === true ? 'true' : 'false'}`,
    );
    if (!(source?.partial === true && text === '')) lines.push('Text:', text);
  });
  return lines.join('\n');
}

// The same messages the hosted endpoint would make, for a direct BYOK chat-completions call.
export function buildByokMessages({ stackName = '', sources = [], lang = 'en', mode = 'brief', question = '', history = [] } = {}) {
  const cleanSources = sanitizeBriefSources(sources);
  const input = sanitizeBriefInput({ stackName, question, lang, history });
  const userMode = mode === 'followup' ? 'followup' : 'brief';
  return [
    { role: 'system', content: briefSystemPrompt(input.lang, userMode) },
    ...input.history,
    { role: 'user', content: briefUserMessage({ stackName: input.stackName, sources: cleanSources, mode: userMode, question: input.question }) },
  ];
}

function sseData(raw) {
  const data = [];
  for (const line of raw.split(/\r\n|\n|\r/)) {
    const colon = line.indexOf(':');
    if (colon < 1 || line.slice(0, colon) !== 'data') continue;
    let value = line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    data.push(value);
  }
  return data.length ? data.join('\n') : null;
}

// Finds a blank line without treating the two bytes of one CRLF as two line endings.
function sseBoundary(text) {
  let firstStart = -1;
  let previousEnd = -1;
  for (let at = 0; at < text.length;) {
    let length = 0;
    if (text[at] === '\r') length = text[at + 1] === '\n' ? 2 : 1;
    else if (text[at] === '\n') length = 1;
    if (!length) {
      at++;
      continue;
    }
    if (at === previousEnd) return { index: firstStart, length: at + length - firstStart };
    firstStart = at;
    previousEnd = at + length;
    at += length;
  }
  return null;
}

function normalizedSseEvent(raw) {
  const payload = sseData(raw)?.trim();
  if (!payload) return null;
  if (payload === '[DONE]') return { done: true };
  let parsed;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  if (typeof parsed.error === 'string' && parsed.error) return { error: parsed.error };
  if (typeof parsed.error?.message === 'string' && parsed.error.message) return { error: parsed.error.message };
  if (parsed.type === 'error') {
    const message = typeof parsed.error?.message === 'string' && parsed.error.message
      || typeof parsed.message === 'string' && parsed.message
      || 'AI brief failed';
    return { error: message };
  }
  if (parsed.type === 'response.failed') {
    const message = typeof parsed.response?.error?.message === 'string' && parsed.response.error.message
      || 'AI brief failed';
    return { error: message };
  }
  if (typeof parsed.type === 'string' && parsed.type.startsWith('response.')) {
    if (parsed.type === 'response.output_text.delta' && typeof parsed.delta === 'string') return { delta: parsed.delta };
    if (parsed.type === 'response.completed') return { done: true };
    return null;
  }
  const openAiDelta = parsed.choices?.[0]?.delta?.content;
  if (typeof openAiDelta === 'string') return { delta: openAiDelta };
  if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta' && typeof parsed.delta.text === 'string') {
    return { delta: parsed.delta.text };
  }
  const parts = parsed.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    const text = parts.map((part) => (part?.thought === true || typeof part?.text !== 'string') ? '' : part.text).join('');
    return text ? { delta: text } : null;
  }
  if (typeof parsed.delta === 'string' || typeof parsed.done === 'boolean' || parsed.remaining !== undefined || parsed.tier !== undefined) return parsed;
  return null;
}

// Consumes every complete SSE event in `buffer` and returns the incomplete suffix for the next chunk. Events end at
// a blank line, so JSON split anywhere across chunks is parsed only when whole. OpenAI, Anthropic and Gemini chunks
// are normalized to { delta }; [DONE] becomes { done: true }; Tabdial's own { delta } / { done, remaining, tier }
// events pass through.
export function parseSseChunk(buffer, onEvent) {
  let rest = typeof buffer === 'string' ? buffer : String(buffer ?? '');
  let boundary;
  while ((boundary = sseBoundary(rest))) {
    const raw = rest.slice(0, boundary.index);
    rest = rest.slice(boundary.index + boundary.length);
    const event = normalizedSseEvent(raw);
    if (event) onEvent(event);
  }
  return rest;
}

async function readSseBody(body, onEvent) {
  const decoder = new TextDecoder();
  let buffer = '';
  const consume = (chunk) => {
    buffer += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    buffer = parseSseChunk(buffer, onEvent);
  };
  if (body?.getReader) {
    const reader = body.getReader();
    let finished = false;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          finished = true;
          break;
        }
        if (value) consume(value);
      }
    } finally {
      if (!finished) {
        try {
          const cancelling = reader.cancel?.();
          if (cancelling && typeof cancelling.catch === 'function') await cancelling.catch(() => {});
        } catch {}
      }
      try {
        reader.releaseLock?.();
      } catch {}
    }
  } else if (body?.[Symbol.asyncIterator]) {
    for await (const chunk of body) consume(chunk);
  }
  buffer += decoder.decode();
  if (buffer) parseSseChunk(`${buffer}\n\n`, onEvent);
}

async function throwBriefError(res) {
  const body = await res.json().catch(() => ({}));
  const message = typeof body.error === 'string' && body.error
    ? body.error
    : typeof body.error?.message === 'string' && body.error.message
      ? body.error.message
      : `AI brief request failed (${res.status})`;
  const err = new Error(message);
  err.status = res.status;
  const code = body.code ?? body.error?.code ?? body.error?.type;
  if (typeof code === 'string' && code) err.code = code;
  if (typeof body.tier === 'string' && body.tier) err.tier = body.tier;
  if (typeof body.period === 'string' && body.period) err.period = body.period;
  err.remaining = Number.isFinite(body.remaining) ? body.remaining : undefined;
  err.required = Number.isFinite(body.required) ? body.required : undefined;
  err.packAvailable = body.packAvailable === true;
  throw err;
}

function splitSystem(messages) {
  const system = messages[0]?.role === 'system' ? messages[0].content : '';
  return { system, conversation: messages.slice(system ? 1 : 0) };
}

// Anthropic requires alternating user/assistant turns and a user first. A stored brief starts the follow-up context
// as an assistant answer, so a tiny context turn is added before it; repeated same-role turns are joined.
function anthropicTurns(conversation) {
  const turns = [];
  for (const message of conversation) {
    const role = message.role === 'assistant' ? 'assistant' : 'user';
    const content = String(message.content || '');
    if (!content) continue;
    if (!turns.length && role === 'assistant') turns.push({ role: 'user', content: 'Use the following conversation as context.' });
    if (turns.at(-1)?.role === role) turns.at(-1).content += `\n\n${content}`;
    else turns.push({ role, content });
  }
  return turns;
}

function geminiTurns(conversation) {
  const turns = [];
  for (const message of conversation) {
    const role = message.role === 'assistant' ? 'model' : 'user';
    const content = String(message.content || '');
    if (!content) continue;
    if (!turns.length && role === 'model') turns.push({ role: 'user', parts: [{ text: 'Use the following conversation as context.' }] });
    if (turns.at(-1)?.role === role) turns.at(-1).parts[0].text += `\n\n${content}`;
    else turns.push({ role, parts: [{ text: content }] });
  }
  return turns;
}

// OpenAI's reasoning-style models reject max_tokens and temperature; they take the completion-token cap and a low
// reasoning effort instead. Model names may carry a router prefix such as openai/gpt-6-luna.
const usesCompletionTokens = (model) => /(?:^|\/)(?:gpt-[56]|o[134])(?:$|[-.])/i.test(model);
const skipsReasoningEffort = (model) => /(?:^|\/)o1-(?:mini|preview)(?:$|[-.])/i.test(model);

function byokRequest(direct, messages, { maxTokens = 1200, temperature = 0.3 } = {}) {
  const { system, conversation } = splitSystem(messages);
  if (direct.protocol === 'anthropic') {
    return {
      url: `${direct.baseUrl}/messages`,
      init: {
        method: 'POST',
        headers: {
          'x-api-key': direct.apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: direct.model,
          system,
          messages: anthropicTurns(conversation),
          max_tokens: maxTokens,
          temperature,
          stream: true,
        }),
      },
    };
  }
  if (direct.protocol === 'gemini') {
    return {
      url: `${direct.baseUrl}/models/${encodeURIComponent(direct.model.replace(/^models\//, ''))}:streamGenerateContent?alt=sse`,
      init: {
        method: 'POST',
        headers: { 'x-goog-api-key': direct.apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: geminiTurns(conversation),
          generationConfig: { temperature, maxOutputTokens: maxTokens },
        }),
      },
    };
  }
  if (direct.protocol === 'openai_responses') {
    const body = {
      model: direct.model,
      instructions: system,
      input: conversation.map((message) => ({
        role: message.role === 'assistant' ? 'assistant' : 'user',
        content: String(message.content || ''),
      })),
      max_output_tokens: maxTokens,
      stream: true,
    };
    if (usesCompletionTokens(direct.model)) body.reasoning = { effort: 'low' };
    else body.temperature = temperature;
    return {
      url: `${direct.baseUrl}/responses`,
      init: {
        method: 'POST',
        headers: { Authorization: `Bearer ${direct.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
    };
  }
  const body = {
    model: direct.model,
    messages,
    stream: true,
  };
  if (usesCompletionTokens(direct.model)) {
    body.max_completion_tokens = maxTokens;
    if (!skipsReasoningEffort(direct.model)) body.reasoning_effort = 'low';
  } else {
    body.max_tokens = maxTokens;
    body.temperature = temperature;
  }
  return {
    url: `${direct.baseUrl}/chat/completions`,
    init: {
      method: 'POST',
      headers: { Authorization: `Bearer ${direct.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  };
}

export async function runByokMessages(directConfig, messages, { signal, fetchImpl = fetch, maxTokens = 1200, temperature = 0.3, onDelta } = {}) {
  const direct = resolveByokConfig(directConfig);
  if (!direct) throw new Error('A valid BYOK configuration is required.');
  const { url, init } = byokRequest(direct, messages, { maxTokens, temperature });
  if (signal) init.signal = signal;
  const res = await fetchImpl(url, init);
  if (!res.ok) await throwBriefError(res);
  let text = '';
  await readSseBody(res.body, (event) => {
    if (event.error) {
      const err = new Error(event.error);
      err.fromSse = true;
      throw err;
    }
    if (typeof event.delta === 'string' && event.delta.length) {
      text += event.delta;
      if (typeof onDelta === 'function') onDelta(event.delta, text);
    }
  });
  if (!text.trim()) throw new Error('AI brief returned an empty response.');
  return { text };
}

export async function requestBrief({
  id,
  mode = 'brief',
  lang = 'en',
  stackName = '',
  sources = [],
  question = '',
  history = [],
  byok = null,
  apiBase = 'https://nexuscortex.dev/api/tabdial',
  onDelta,
  signal,
  fetchImpl = fetch,
} = {}) {
  const direct = resolveByokConfig(byok);
  const provider = direct ? 'byok' : 'cloud';
  const cleanSources = sanitizeBriefSources(sources);
  const input = sanitizeBriefInput({ stackName, question, lang, history });
  const messages = buildByokMessages({ ...input, sources: cleanSources, mode });
  if (direct) {
    const { text } = await runByokMessages(direct, messages, { signal, fetchImpl, maxTokens: 1200, temperature: 0.3, onDelta });
    return { text, remaining: null, tier: null, period: null, provider };
  }
  const init = {
    method: 'POST',
    // A plain string is sent as text/plain, so this simple request causes no CORS preflight.
    body: JSON.stringify({ id, mode, lang: input.lang, stackName: input.stackName, sources: cleanSources, question: input.question, history: input.history }),
  };
  const url = `${String(apiBase).replace(/\/+$/, '')}/brief`;
  if (signal) init.signal = signal;

  const res = await fetchImpl(url, init);
  if (!res.ok) await throwBriefError(res);
  const headerRemaining = Number.parseInt(res.headers?.get?.('x-tabdial-remaining') || '', 10);
  const headerTier = res.headers?.get?.('x-tabdial-tier');
  const headerPeriod = res.headers?.get?.('x-tabdial-period');
  let remaining = Number.isFinite(headerRemaining) ? headerRemaining : null;
  let tier = typeof headerTier === 'string' && headerTier ? headerTier : null;
  let period = typeof headerPeriod === 'string' && headerPeriod ? headerPeriod : null;
  let limit = null;
  let packAvailable = null;
  let text = '';
  await readSseBody(res.body, (event) => {
    if (event.error) {
      const err = new Error(event.error);
      err.fromSse = true;
      throw err;
    }
    if (typeof event.delta === 'string' && event.delta.length) {
      text += event.delta;
      if (typeof onDelta === 'function') onDelta(event.delta, text);
    }
    if (event.done === true && (typeof event.remaining === 'number' || event.remaining === null)) remaining = event.remaining ?? null;
    if (event.done === true && typeof event.tier === 'string' && event.tier) tier = event.tier;
    if (event.done === true && typeof event.period === 'string' && event.period) period = event.period;
    if (event.done === true && Number.isFinite(event.limit)) limit = event.limit;
    if (event.done === true && typeof event.packAvailable === 'boolean') packAvailable = event.packAvailable;
  });
  if (!text.trim()) throw new Error('AI brief returned an empty response.');
  return { text, remaining, tier, period, provider, ...(limit !== null ? { limit } : {}), ...(packAvailable !== null ? { packAvailable } : {}) };
}

const blank = (line) => /^\s*$/.test(line);

function headingOf(line) {
  const match = /^(#{1,6})[ \t]+(.+?)\s*$/.exec(line);
  if (!match) return null;
  return { level: match[1].length, text: match[2].replace(/[ \t]+#+\s*$/, '').trim() };
}

function listItemOf(line) {
  const match = /^[ \t]{0,3}(?:[-*+][ \t]+|\d{1,9}[.)][ \t]+)(.*)$/.exec(line);
  return match ? match[1].trim() : null;
}

function endsWithUnescapedPipe(text) {
  if (!text.endsWith('|')) return false;
  let slashes = 0;
  for (let at = text.length - 2; at >= 0 && text[at] === '\\'; at--) slashes++;
  return slashes % 2 === 0;
}

function splitTableRow(line) {
  let text = line.trim();
  if (text.startsWith('|')) text = text.slice(1);
  if (endsWithUnescapedPipe(text)) text = text.slice(0, -1);
  const cells = [];
  let cell = '';
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      cell += char === '|' ? '|' : `\\${char}`;
      escaped = false;
    } else if (char === '\\') {
      escaped = true;
    } else if (char === '|') {
      cells.push(cell.trim());
      cell = '';
    } else {
      cell += char;
    }
  }
  if (escaped) cell += '\\';
  cells.push(cell.trim());
  return cells;
}

function tableDivider(line) {
  if (!line.includes('|')) return false;
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.replace(/\s+/g, '')));
}

function tableStart(lines, at) {
  return at + 1 < lines.length && lines[at].includes('|') && !blank(lines[at]) && tableDivider(lines[at + 1]);
}

function nextStepsHeading(text) {
  const plain = text.replace(/[*_`]/g, '').trim().toLowerCase().replace(/[:：]$/, '');
  return plain === 'next steps' || plain === '下一步';
}

function tableRow(line, width) {
  const cells = splitTableRow(line).slice(0, width);
  while (cells.length < width) cells.push('');
  return cells;
}

// A small, safe Markdown subset as data: headings, paragraphs, dash/bullet/numbered lists and pipe tables. Inline
// markup stays inside the strings for tokenizeCitations(); nothing here is HTML or executable markup.
export function parseBriefBlocks(markdown) {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let at = 0;
  let inNextSteps = false;
  while (at < lines.length) {
    if (blank(lines[at])) {
      at++;
      continue;
    }
    const heading = headingOf(lines[at]);
    if (heading) {
      inNextSteps = nextStepsHeading(heading.text);
      blocks.push({ type: 'heading', level: heading.level, text: heading.text });
      at++;
      continue;
    }
    if (tableStart(lines, at)) {
      const headers = splitTableRow(lines[at]);
      const rows = [];
      at += 2;
      while (at < lines.length && !blank(lines[at]) && lines[at].includes('|')) {
        rows.push(tableRow(lines[at], headers.length));
        at++;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }
    if (listItemOf(lines[at]) !== null) {
      const items = [];
      while (at < lines.length && listItemOf(lines[at]) !== null) {
        items.push(listItemOf(lines[at]));
        at++;
      }
      blocks.push({ type: 'list', items, isNextSteps: inNextSteps });
      continue;
    }
    const parts = [];
    while (at < lines.length && !blank(lines[at]) && !headingOf(lines[at]) && listItemOf(lines[at]) === null && !tableStart(lines, at)) {
      parts.push(lines[at].trim());
      at++;
    }
    if (parts.length) blocks.push({ type: 'paragraph', text: parts.join('\n') });
  }
  return blocks;
}

// Inline text as safe tokens. [1], [2]… become citation tokens (positive canonical integers only), while **bold**
// and `code` lose only their delimiters; unrecognized or unclosed markup remains plain text.
export function tokenizeCitations(text) {
  const input = String(text ?? '');
  const tokens = [];
  let plain = '';
  const flush = () => {
    if (!plain) return;
    if (tokens.at(-1)?.type === 'text') tokens.at(-1).value += plain;
    else tokens.push({ type: 'text', value: plain });
    plain = '';
  };
  let at = 0;
  while (at < input.length) {
    let consumed = false;
    if (input[at] === '`') {
      const end = input.indexOf('`', at + 1);
      if (end > at + 1) {
        flush();
        tokens.push({ type: 'code', value: input.slice(at + 1, end) });
        at = end + 1;
        consumed = true;
      }
    }
    if (!consumed) {
      for (const marker of ['**', '__']) {
        if (!input.startsWith(marker, at)) continue;
        const end = input.indexOf(marker, at + marker.length);
        if (end > at + marker.length) {
          flush();
          tokens.push({ type: 'bold', value: input.slice(at + marker.length, end) });
          at = end + marker.length;
          consumed = true;
        }
        break;
      }
    }
    if (consumed) continue;
    if (input[at] === '[') {
      const citation = /^\[([1-9]\d*)\](?!\()/.exec(input.slice(at));
      if (citation) {
        flush();
        tokens.push({ type: 'cite', index: Number(citation[1]) });
        at += citation[0].length;
        continue;
      }
    }
    plain += input[at];
    at++;
  }
  flush();
  return tokens;
}

// Decides whether a follow-up can reuse the readable sources already extracted for the same card tabs in this
// session, or inherit title-only mode from an existing title-only brief, without re-triggering a zero-body gate.
export function resolveFollowupContext({
  stack,
  previousRun = null,
  question = '',
  options = {},
  urlKeyOf = (url) => String(url || ''),
} = {}) {
  const allowTitleOnly = options?.allowTitleOnly === true;
  const reopenMissing = options?.reopenMissing === true;
  if (!question || reopenMissing || allowTitleOnly) {
    return { allowTitleOnly, reuseSources: null };
  }
  const tabs = (Array.isArray(stack?.tabs) ? stack.tabs : []).filter((tab) => isHttpUrl(tab?.url));
  const prevSources = Array.isArray(previousRun?.sources) ? previousRun.sources : [];
  const sameTabs = tabs.length > 0
    && prevSources.length === tabs.length
    && prevSources.every((source, index) => urlKeyOf(source?.url) === urlKeyOf(tabs[index]?.url));
  const hasReadableCached = sameTabs && prevSources.some(
    (source) => !source?.partial && typeof source?.text === 'string' && source.text.trim().length > 0,
  );
  if (hasReadableCached) {
    return { allowTitleOnly: false, reuseSources: prevSources.map((source) => ({ ...source })) };
  }
  const savedSources = Array.isArray(stack?.brief?.sources) ? stack.brief.sources : [];
  const savedTitleOnly = Boolean(stack?.brief?.text) && (
    previousRun?.titleOnly === true
    || (savedSources.length > 0 && savedSources.every((source) => source?.partial === true))
  );
  if (savedTitleOnly) {
    return { allowTitleOnly: true, reuseSources: null };
  }
  return { allowTitleOnly: false, reuseSources: null };
}
