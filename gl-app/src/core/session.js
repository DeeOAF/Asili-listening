// Client session (FR1). Online login checks the PIN against the GL register on the server.
// The server hands this device a data key; the app keeps it only wrapped with the PIN, so the GL
// can unlock offline after the inactivity timeout (AC1.5) and nobody can read local data without it.
import { importDataKey, wrapDataKey, unwrapDataKey, randomId } from './crypto.js';
import { SecureStore } from './store.js';

export class MetaStore {
  // Small unencrypted settings: device id, language, wrapped key. Never farmer data.
  constructor(backing) { this.b = backing; }
  get(k, d = null) { const v = this.b.getItem(`glapp.${k}`); return v == null ? d : JSON.parse(v); }
  set(k, v) { this.b.setItem(`glapp.${k}`, JSON.stringify(v)); }
  del(k) { this.b.removeItem(`glapp.${k}`); }
}
export class MemoryBacking { constructor() { this.m = new Map(); } getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); } }

export class Session {
  constructor({ meta, kv, api, cfg }) {
    Object.assign(this, { meta, kv, api, cfg });
    this.store = null; this.profile = null;
    if (!meta.get('deviceId')) meta.set('deviceId', randomId('dev_'));
  }
  get deviceId() { return this.meta.get('deviceId'); }
  /** Has this device been set up for a GL (so a PIN alone can unlock it)? */
  get hasLocalAccount() { return !!this.meta.get('wrapped'); }
  get unlocked() { return !!this.store; }

  async open(rawKey, auth) {
    this.store = new SecureStore(this.kv, await importDataKey(rawKey));
    if (auth) await this.store.set('auth', auth);
    const a = await this.store.get('auth', {});
    this.profile = a.profile; this.api.token = a.token;
  }

  async finishLogin(data, phone, pin) {
    const prevGl = this.meta.get('glId');
    if (prevGl && prevGl !== data.profile.id) await this.kv.clear(); // another GL used this phone before
    this.meta.set('wrapped', await wrapDataKey(data.dataKey, pin, this.cfg.LOCAL_KEY_ITERATIONS));
    this.meta.set('glId', data.profile.id);
    this.meta.set('localFails', 0);
    await this.open(data.dataKey, { token: data.token, phone, profile: data.profile, at: new Date().toISOString() });
    if (data.flags) await this.store.set('cache:flags', data.flags);
    return { ok: true };
  }

  /** Returns {ok:true} | {ok:false, error:'auth_failed'|'locked'|'activation_required'|'network'|...} */
  async login(phone, pin) {
    try {
      const { data } = await this.api.call('auth.login', { phone, pin, deviceId: this.deviceId });
      return this.finishLogin(data, phone, pin);
    } catch (err) {
      return { ok: false, error: err.code || 'error' };
    }
  }

  async activate(phone, pin, code) {
    try {
      const { data } = await this.api.call('auth.activate', { phone, pin, code, deviceId: this.deviceId });
      return this.finishLogin(data, phone, pin);
    } catch (err) {
      return { ok: false, error: err.code || 'error' };
    }
  }

  /** PIN prompt after the timeout. Works offline; refreshes the server token when online. */
  async unlock(pin) {
    const wrapped = this.meta.get('wrapped');
    if (!wrapped) return { ok: false, error: 'no_account' };
    if (this.meta.get('localFails', 0) >= this.cfg.MAX_PIN_ATTEMPTS) return { ok: false, error: 'locked' };
    const raw = await unwrapDataKey(wrapped, pin);
    if (!raw) {
      const n = this.meta.get('localFails', 0) + 1;
      this.meta.set('localFails', n);
      return { ok: false, error: n >= this.cfg.MAX_PIN_ATTEMPTS ? 'locked' : 'auth_failed' };
    }
    this.meta.set('localFails', 0);
    await this.open(raw);
    const auth = await this.store.get('auth', {});
    // Quietly refresh the token if the network is there; offline is fine.
    try {
      const { data } = await this.api.call('auth.login', { phone: auth.phone, pin, deviceId: this.deviceId });
      await this.store.set('auth', { ...auth, token: data.token, profile: data.profile });
      this.api.token = data.token; this.profile = data.profile;
    } catch (err) {
      if (err.code === 'deactivated') { await this.wipe(); return { ok: false, error: 'deactivated' }; }
    }
    return { ok: true };
  }

  /** Inactivity timeout: drop the key from memory; data stays encrypted at rest. */
  lock() { this.store = null; this.api.token = null; }

  /** Remote deactivation (AC1.6) or "switch account": remove all local data and the key. */
  async wipe() {
    await this.kv.clear();
    this.meta.del('wrapped'); this.meta.del('glId'); this.meta.del('localFails');
    this.lock(); this.profile = null;
  }
}
