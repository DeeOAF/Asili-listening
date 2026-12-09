// Local store (NFR1, NFR5). Values are AES-GCM encrypted with the device data key, so a lost
// phone shows nothing without the PIN. Wipe() is used on logout-by-admin and deactivation (AC1.6).
import { encryptJson, decryptJson } from './crypto.js';

export class MemoryKV {
  constructor() { this.m = new Map(); }
  async get(k) { return this.m.get(k); }
  async set(k, v) { this.m.set(k, v); }
  async del(k) { this.m.delete(k); }
  async keys() { return [...this.m.keys()]; }
  async clear() { this.m.clear(); }
}

export class IdbKV {
  constructor(name = 'gl-app') { this.name = name; this.db = null; }
  open() {
    if (this.db) return this.db;
    this.db = new Promise((res, rej) => {
      const r = indexedDB.open(this.name, 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return this.db;
  }
  async tx(mode, fn) {
    const db = await this.open();
    return new Promise((res, rej) => {
      const t = db.transaction('kv', mode); const s = t.objectStore('kv');
      const req = fn(s);
      t.oncomplete = () => res(req?.result); t.onerror = () => rej(t.error);
    });
  }
  get(k) { return this.tx('readonly', s => s.get(k)); }
  set(k, v) { return this.tx('readwrite', s => s.put(v, k)); }
  del(k) { return this.tx('readwrite', s => s.delete(k)); }
  keys() { return this.tx('readonly', s => s.getAllKeys()); }
  clear() { return this.tx('readwrite', s => s.clear()); }
}

export class SecureStore {
  constructor(kv, key) { this.kv = kv; this.key = key; this.chain = Promise.resolve(); }
  async get(k, fallback = null) {
    const box = await this.kv.get(k);
    if (!box) return fallback;
    return decryptJson(this.key, box);
  }
  async set(k, v) { await this.kv.set(k, await encryptJson(this.key, v)); }
  /** Read-modify-write, serialised so concurrent updates (outbox!) never lose each other. */
  update(k, fallback, fn) {
    const run = this.chain.then(async () => { const v = fn(await this.get(k, fallback)); await this.set(k, v); return v; });
    this.chain = run.catch(() => {});
    return run;
  }
  async del(k) { await this.kv.del(k); }
  async wipe() { await this.kv.clear(); }
}
