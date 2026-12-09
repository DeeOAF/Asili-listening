// WebCrypto helpers. Same code in the browser and Node 20+ (globalThis.crypto).
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const toHex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
export const fromHex = (hex) => new Uint8Array(hex.match(/../g).map(h => parseInt(h, 16)));
export function toB64(buf) { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); }
export function fromB64(b64) { const s = atob(b64); const a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }

export function randomBytes(n) { const a = new Uint8Array(n); globalThis.crypto.getRandomValues(a); return a; }
export function randomId(prefix = '') { return prefix + toHex(randomBytes(12)); }
export function randomDigits(n) { return [...randomBytes(n)].map(b => String(b % 10)).join(''); }

async function pbkdf2Bits(secret, saltBytes, iterations, bits = 256) {
  const base = await subtle().importKey('raw', enc.encode(secret), 'PBKDF2', false, ['deriveBits']);
  return subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, base, bits);
}

/** Hash a PIN for storage (AC1.7). Returns { salt, hash, iterations }: never the PIN. */
export async function hashPin(pin, iterations, saltHex = toHex(randomBytes(16))) {
  const bits = await pbkdf2Bits(pin, fromHex(saltHex), iterations);
  return { salt: saltHex, hash: toHex(bits), iterations };
}

export async function verifyPin(pin, record) {
  const { hash } = await hashPin(pin, record.iterations, record.salt);
  return timingSafeEqual(hash, record.hash);
}

export function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---- local encryption (NFR5: encrypted local storage) ----
export async function newDataKeyRaw() { return toB64(randomBytes(32)); }
export async function importDataKey(rawB64) {
  return subtle().importKey('raw', fromB64(rawB64), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export async function encryptJson(key, value) {
  const iv = randomBytes(12);
  const ct = await subtle().encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(value)));
  return { iv: toB64(iv), ct: toB64(ct) };
}
export async function decryptJson(key, box) {
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: fromB64(box.iv) }, key, fromB64(box.ct));
  return JSON.parse(dec.decode(pt));
}

/** Wrap the device data key with a key derived from the PIN, so the GL can unlock offline. */
async function pinWrapKey(pin, saltB64, iterations) {
  const bits = await pbkdf2Bits(pin, fromB64(saltB64), iterations);
  return subtle().importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
export async function wrapDataKey(rawB64, pin, iterations) {
  const salt = toB64(randomBytes(16));
  const box = await encryptJson(await pinWrapKey(pin, salt, iterations), rawB64);
  return { salt, iterations, ...box };
}
/** Returns the raw data key, or null when the PIN is wrong. */
export async function unwrapDataKey(wrapped, pin) {
  try { return await decryptJson(await pinWrapKey(pin, wrapped.salt, wrapped.iterations), wrapped); }
  catch { return null; }
}
