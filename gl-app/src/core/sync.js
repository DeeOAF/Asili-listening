// Offline sync core (M2, NFR1, NFR2). Outbox of events, each with an idempotency key;
// retry with exponential backoff and jitter; delta pulls; data usage per sync.
//
// Conflict rules:
//  - Server data (plan, members, threads, flags, content) is authoritative: a pull replaces the cache.
//  - GL events are append-only and idempotent: the server ignores a key it has already processed.
//  - Until a completion is acknowledged, the local status overlays the plan item ("pending").
//  - A failed pull never clears the cache: the last good copy stays, marked stale (AC2.6).
import { randomId } from './crypto.js';

export class NetworkError extends Error { constructor(m = 'network') { super(m); this.code = 'network'; } }
export class ApiError extends Error { constructor(code) { super(code); this.code = code; } }

export function backoffDelay(tries, base, max, rand = Math.random) {
  const exp = Math.min(max, base * 2 ** Math.max(0, tries - 1));
  return Math.round(exp / 2 + rand() * exp / 2); // "equal jitter"
}

const SECTIONS = ['plan', 'members', 'threads', 'flags', 'catalog', 'profile', 'tests', 'photos', 'yield'];

export class SyncEngine {
  constructor({ store, api, cfg, log, timers = globalThis, now = () => new Date() }) {
    Object.assign(this, { store, api, cfg, log, timers, now });
    this.flushing = null; this.retryTimer = null; this.tries = 0; this.listeners = new Set();
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(type, data) { for (const fn of this.listeners) fn(type, data); }

  async outbox() { return this.store.get('outbox', []); }

  /** Save an event locally first ("saved"), then try to send. Returns the event. */
  async enqueue(type, payload) {
    const ev = { key: randomId('ev_'), type, payload, createdAt: this.now().toISOString(), tries: 0 };
    await this.store.update('outbox', [], q => [...q, ev]);
    this.emit('queued', ev);
    this.flush().catch(() => {});
    return ev;
  }

  async status() {
    const meta = await this.store.get('syncMeta', {});
    const q = await this.outbox();
    return { pending: q.filter(e => !e.failed).length, failed: q.filter(e => e.failed).length, ...meta };
  }

  /** One flush at a time; events queued during a flush go out in one follow-up flush. */
  flush() {
    if (this.flushing) {
      this.again ??= this.flushing.then(() => { this.again = null; return this.flush(); });
      return this.again;
    }
    this.flushing = this._flush().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  async _flush() {
    const q = (await this.outbox()).filter(e => !e.failed);
    if (!q.length) return { sent: 0 };
    try {
      const { data, bytes } = await this.api.call('sync.push', { events: q.map(({ key, type, payload, createdAt }) => ({ key, type, payload, createdAt })) });
      const acks = new Map(data.acks.map(a => [a.key, a]));
      await this.store.update('outbox', [], all => all
        .filter(e => !(acks.get(e.key)?.ok))
        .map(e => (acks.has(e.key) && !acks.get(e.key).ok ? { ...e, failed: acks.get(e.key).error } : e)));
      await this.recordUsage('push', bytes);
      this.tries = 0;
      this.emit('pushed', { acks: data.acks });
      return { sent: data.acks.filter(a => a.ok).length };
    } catch (err) {
      return this.handleError(err, 'push');
    }
  }

  async pull() {
    const meta = await this.store.get('syncMeta', {});
    try {
      const { data, bytes } = await this.api.call('sync.pull', { since: meta.serverTime || null });
      for (const s of SECTIONS) if (data[s] !== undefined) await this.store.set(`cache:${s}`, data[s]);
      await this.store.set('syncMeta', { ...meta, serverTime: data.now, lastPull: this.now().toISOString(), stale: false, lastError: null });
      await this.recordUsage('pull', bytes);
      this.emit('pulled', data);
      return { ok: true };
    } catch (err) {
      await this.store.set('syncMeta', { ...meta, stale: true, lastError: err.code || 'error' });
      return this.handleError(err, 'pull');
    }
  }

  async syncAll() { await this.flush(); return this.pull(); }

  async handleError(err, phase) {
    if (err.code === 'deactivated') { this.emit('deactivated'); return { ok: false, error: 'deactivated' }; }
    if (err.code === 'unauthorized') { this.emit('unauthorized'); return { ok: false, error: 'unauthorized' }; }
    this.tries++;
    const delay = backoffDelay(this.tries, this.cfg.SYNC_RETRY_BASE_MS, this.cfg.SYNC_RETRY_MAX_MS);
    this.log?.warn('sync_retry', { phase, code: err.code || 'error', tries: this.tries, delay });
    this.timers.clearTimeout?.(this.retryTimer);
    this.retryTimer = this.timers.setTimeout?.(() => this.syncAll(), delay);
    this.emit('error', { phase, code: err.code });
    return { ok: false, error: err.code || 'error', retryIn: delay };
  }

  async recordUsage(kind, bytes = 0) {
    await this.store.update('usage', { total: 0, syncs: [] }, u => ({
      total: u.total + bytes,
      syncs: [...u.syncs.slice(-49), { at: this.now().toISOString(), kind, bytes }],
    }));
  }

  stop() { this.timers.clearTimeout?.(this.retryTimer); }
}
