// Pure JS cryptographic, CID, compression, and text/plain framing primitives (Layer 0, zero internal deps).
// Compatible with Node 22+ and Chrome/Firefox 140+ (no Uint8Array.prototype.toBase64/fromBase64 reliance).

const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32: no I, L, O, U
const LINK_BASE = 'https://nexuscortex.dev/tabdial/join/#';
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) B64_LUT[B64_CHARS.charCodeAt(i)] = i;

const INFO_CREDENTIAL = 'Tabdial sync credential';
const INFO_LEGACY_KEY = 'Tabdial sync key';
const INFO_V2_STATE_KEY = 'Tabdial sync v2 state key';
const INFO_V2_BLOB_KEY = 'Tabdial sync v2 blob key';
const INFO_V2_CID_KEY = 'Tabdial sync v2 cid key';
const IV_BYTES = 12;
const MIN_CIPHER_BYTES = IV_BYTES + 16; // 12B IV + 16B GCM tag
const CID_BYTES = 24;
const DEFAULT_MAX_DECOMPRESS_BYTES = 16 * 1024 * 1024;
const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

const asUint8 = (input) => {
  if (input instanceof Uint8Array) return input;
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  throw new TypeError('Expected Uint8Array or ArrayBuffer');
};
const equalBytes = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
};
const bytesToHex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
const requireString = (v, label) => { if (typeof v !== 'string' || !v) throw new TypeError(`Invalid ${label}`); };

// ---------- Base64 / Base64url ----------

export function bytesToBase64(input) {
  const bytes = asUint8(input);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const hasB = i + 1 < bytes.length;
    const hasC = i + 2 < bytes.length;
    const b = hasB ? bytes[i + 1] : 0;
    const c = hasC ? bytes[i + 2] : 0;
    out += B64_CHARS[a >> 2] + B64_CHARS[((a & 3) << 4) | (b >> 4)]
      + (hasB ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : '=')
      + (hasC ? B64_CHARS[c & 63] : '=');
  }
  return out;
}

export function base64ToBytes(b64) {
  if (typeof b64 !== 'string') throw new TypeError('Expected base64 string');
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (clean.length % 4 !== 0) throw new Error('Invalid base64 length');
  const pad = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((clean.length >> 2) * 3 - pad);
  const val = (code, isPad) => (isPad ? 0 : (code < 128 ? B64_LUT[code] : -1));
  for (let i = 0, j = 0; i < clean.length; i += 4) {
    const end = i + 4 === clean.length;
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const v0 = val(clean.charCodeAt(i), false);
    const v1 = val(clean.charCodeAt(i + 1), false);
    const v2 = val(c2, end && c2 === 61);
    const v3 = val(c3, end && c3 === 61);
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) throw new Error('Invalid base64 character');
    out[j++] = (v0 << 2) | (v1 >> 4);
    if (c2 !== 61) out[j++] = ((v1 & 15) << 4) | (v2 >> 2);
    if (c3 !== 61) out[j++] = ((v2 & 3) << 6) | v3;
  }
  return out;
}

export const bytesToBase64Url = (input) => bytesToBase64(input).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function base64UrlToBytes(b64url) {
  if (typeof b64url !== 'string') throw new TypeError('Expected base64url string');
  if (!b64url) return new Uint8Array(0);
  if (!/^[A-Za-z0-9_-]*={0,2}$/.test(b64url)) throw new Error('Invalid base64url character');
  const unpadded = b64url.replace(/=+$/, '');
  const rem = unpadded.length % 4;
  if (rem === 1) throw new Error('Invalid base64url length');
  return base64ToBytes(unpadded.replace(/-/g, '+').replace(/_/g, '/') + (rem === 2 ? '==' : rem === 3 ? '=' : ''));
}

// ---------- Sync Code & HKDF Key Derivation ----------

export function generateCode() {
  return Array.from(crypto.getRandomValues(new Uint8Array(25)), (b) => LETTERS[b & 31]).join('').match(/.{5}/g).join('-');
}

export function parseCode(text) {
  const s = String(text ?? '').trim().replace(/^https?:[^#]*#/, '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 25 && [...s].every((c) => LETTERS.includes(c)) ? s.match(/.{5}/g).join('-') : null;
}

export const codeLink = (code) => `${LINK_BASE}${code}`;

export async function sha256Bytes(input) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', typeof input === 'string' ? enc.encode(input) : asUint8(input)));
}

export async function sha256Hex(input) {
  return bytesToHex(await sha256Bytes(input));
}

async function importCodeSecret(code) {
  const parsed = parseCode(code);
  if (!parsed) throw new Error('Invalid sync code');
  return crypto.subtle.importKey('raw', enc.encode(parsed.replaceAll('-', '')), 'HKDF', false, ['deriveBits']);
}

const hkdfBits = async (secret, info) => new Uint8Array(await crypto.subtle.deriveBits(
  { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: enc.encode(info) },
  secret,
  256,
));

export async function deriveLegacyKeys(code) {
  const secret = await importCodeSecret(code);
  const credential = bytesToBase64Url(await hkdfBits(secret, INFO_CREDENTIAL));
  const key = bytesToBase64Url(await hkdfBits(secret, INFO_LEGACY_KEY));
  return { credential, credentialHash: await sha256Hex(credential), key };
}

export async function deriveV2Keys(code) {
  const secret = await importCodeSecret(code);
  const [credBytes, stateRaw, blobRaw, cidRaw] = await Promise.all([
    hkdfBits(secret, INFO_CREDENTIAL),
    hkdfBits(secret, INFO_V2_STATE_KEY),
    hkdfBits(secret, INFO_V2_BLOB_KEY),
    hkdfBits(secret, INFO_V2_CID_KEY),
  ]);
  const credential = bytesToBase64Url(credBytes);
  const [credentialHash, stateKey, blobKey, cidKey] = await Promise.all([
    sha256Hex(credential),
    crypto.subtle.importKey('raw', stateRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', blobRaw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    crypto.subtle.importKey('raw', cidRaw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']),
  ]);
  return { credential, credentialHash, stateKey, blobKey, cidKey };
}

// ---------- AES-GCM with Strict AAD & Legacy Open ----------

const isCryptoKey = (k) => typeof CryptoKey !== 'undefined' && k instanceof CryptoKey;
const asAesKey = async (key, usages) => (isCryptoKey(key) ? key : crypto.subtle.importKey('raw', typeof key === 'string' ? base64UrlToBytes(key) : asUint8(key), 'AES-GCM', false, usages));
const asHmacKey = async (key) => (isCryptoKey(key) ? key : crypto.subtle.importKey('raw', typeof key === 'string' ? base64UrlToBytes(key) : asUint8(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));

const stateAad = (credentialHash, version) => {
  requireString(credentialHash, 'credentialHash');
  if (!Number.isSafeInteger(version) || version < 0) throw new RangeError('Invalid state version');
  return enc.encode(`v2|state|${credentialHash}|${version}`);
};
const blobAad = (credentialHash, remoteCid) => {
  requireString(credentialHash, 'credentialHash');
  requireString(remoteCid, 'remoteCid');
  return enc.encode(`v2|blob|${credentialHash}|${remoteCid}`);
};

async function gcmSeal(key, aad, plainBytes) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, await asAesKey(key, ['encrypt']), asUint8(plainBytes));
  const out = new Uint8Array(IV_BYTES + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), IV_BYTES);
  return out;
}

async function gcmOpen(key, aad, cipherBytes) {
  const raw = asUint8(cipherBytes);
  if (raw.byteLength < MIN_CIPHER_BYTES) throw new Error('Ciphertext too short');
  const params = aad ? { name: 'AES-GCM', iv: raw.subarray(0, IV_BYTES), additionalData: aad } : { name: 'AES-GCM', iv: raw.subarray(0, IV_BYTES) };
  return new Uint8Array(await crypto.subtle.decrypt(params, await asAesKey(key, ['decrypt']), raw.subarray(IV_BYTES)));
}

export const sealState = async (stateKey, credentialHash, version, plainBytes) => bytesToBase64Url(await gcmSeal(stateKey, stateAad(credentialHash, version), plainBytes));
export const openState = (stateKey, credentialHash, version, sealedB64) => gcmOpen(stateKey, stateAad(credentialHash, version), base64UrlToBytes(sealedB64));
export const sealBlob = (blobKey, credentialHash, remoteCid, plainBytes) => gcmSeal(blobKey, blobAad(credentialHash, remoteCid), plainBytes);
export const openBlob = (blobKey, credentialHash, remoteCid, cipherBytes) => gcmOpen(blobKey, blobAad(credentialHash, remoteCid), cipherBytes);
export const openLegacyPayload = async (legacyKey, sealedB64) => JSON.parse(dec.decode(await gcmOpen(legacyKey, null, base64UrlToBytes(sealedB64))));

// ---------- CID & Data URL Conversion ----------

export const localCidOf = async (bytes) => bytesToBase64Url((await sha256Bytes(asUint8(bytes))).subarray(0, CID_BYTES));

export async function remoteCidOf(cidKey, localCid) {
  requireString(localCid, 'localCid');
  return bytesToBase64Url(new Uint8Array(await crypto.subtle.sign('HMAC', await asHmacKey(cidKey), enc.encode(localCid))).subarray(0, CID_BYTES));
}

export async function verifyLocalCid(bytes, expectedLocalCid) {
  if (typeof expectedLocalCid !== 'string' || !expectedLocalCid) return false;
  let expected;
  try { expected = base64UrlToBytes(expectedLocalCid); } catch { return false; }
  return expected.length === CID_BYTES && equalBytes((await sha256Bytes(asUint8(bytes))).subarray(0, CID_BYTES), expected);
}

function decodePercentBytes(payload) {
  const out = [];
  for (let i = 0; i < payload.length; i++) {
    if (payload[i] === '%' && i + 2 < payload.length && /^[0-9a-f]{2}$/i.test(payload.slice(i + 1, i + 3))) {
      out.push(parseInt(payload.slice(i + 1, i + 3), 16));
      i += 2;
    } else for (const b of enc.encode(payload[i])) out.push(b);
  }
  return new Uint8Array(out);
}

function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:/i.test(dataUrl)) throw new TypeError('Invalid data URL');
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new TypeError('Malformed data URL');
  const parts = dataUrl.slice(5, comma) ? dataUrl.slice(5, comma).split(';') : [];
  const isBase64 = parts.length > 0 && parts.at(-1).trim().toLowerCase() === 'base64';
  if (isBase64) parts.pop();
  const payload = dataUrl.slice(comma + 1);
  return { mime: parts.join(';') || 'text/plain;charset=US-ASCII', bytes: isBase64 ? base64ToBytes(payload) : decodePercentBytes(payload) };
}

export function dataUrlToBlob(dataUrl) {
  const { mime, bytes } = parseDataUrl(dataUrl);
  return new Blob([bytes], { type: mime });
}

export const localCidOfDataUrl = (dataUrl) => localCidOf(parseDataUrl(dataUrl).bytes);

export async function blobToDataUrl(blob, mime) {
  const type = mime !== undefined ? mime : (blob.type || 'application/octet-stream');
  return `data:${type};base64,${bytesToBase64(new Uint8Array(await blob.arrayBuffer()))}`;
}

// ---------- Deflate-raw Compression ----------

async function runByteStream(stream, bytes, maxOutputBytes = 0) {
  const writer = stream.writable.getWriter();
  const writeDone = writer.write(bytes).then(() => writer.close());
  writeDone.catch(() => {});
  const reader = stream.readable.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (maxOutputBytes > 0 && total > maxOutputBytes) { await reader.cancel(); throw new Error('Decompressed size exceeds limit'); }
      chunks.push(value);
    }
    await writeDone;
  } catch (err) {
    await writer.abort().catch(() => {});
    throw err;
  }
  const out = new Uint8Array(total);
  for (let i = 0, offset = 0; i < chunks.length; offset += chunks[i++].byteLength) out.set(chunks[i], offset);
  return out;
}

export const compressBytes = (bytes) => runByteStream(new CompressionStream('deflate-raw'), asUint8(bytes), 0);
export const decompressBytes = (bytes, maxOutputBytes = DEFAULT_MAX_DECOMPRESS_BYTES) => runByteStream(new DecompressionStream('deflate-raw'), asUint8(bytes), maxOutputBytes);

// ---------- Preflight-free text/plain Framing ----------

export function encodeTextPlainFrame(headerObj, binaryBytes = new Uint8Array(0)) {
  const headerBytes = enc.encode(JSON.stringify(headerObj));
  const prefixBytes = enc.encode(`${headerBytes.byteLength}\n`);
  const body = asUint8(binaryBytes);
  const out = new Uint8Array(prefixBytes.byteLength + headerBytes.byteLength + body.byteLength);
  out.set(prefixBytes, 0);
  out.set(headerBytes, prefixBytes.byteLength);
  out.set(body, prefixBytes.byteLength + headerBytes.byteLength);
  return out;
}

export function decodeTextPlainFrame(buffer) {
  const bytes = asUint8(buffer);
  let nl = -1;
  for (let i = 0; i < Math.min(bytes.byteLength, 16); i++) {
    if (bytes[i] === 0x0A) { nl = i; break; }
    if (bytes[i] < 0x30 || bytes[i] > 0x39) throw new Error('Invalid frame header length');
  }
  if (nl <= 0) throw new Error('Missing frame header length delimiter');
  const headerLen = Number(dec.decode(bytes.subarray(0, nl)));
  const bodyAt = nl + 1 + headerLen;
  if (!Number.isSafeInteger(headerLen) || headerLen < 0 || bodyAt > bytes.byteLength) throw new Error('Truncated frame header');
  const header = JSON.parse(dec.decode(bytes.subarray(nl + 1, bodyAt)));
  if (!header || typeof header !== 'object' || Array.isArray(header)) throw new Error('Frame header must be a JSON object');
  return { header, bytes: bytes.subarray(bodyAt) };
}
