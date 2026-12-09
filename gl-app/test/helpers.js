import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Backend } from '../src/services/backend.js';
import { LocalTransport, ApiClient } from '../src/services/transport.js';
import { Session, MetaStore, MemoryBacking } from '../src/core/session.js';
import { MemoryKV } from '../src/core/store.js';
import { SyncEngine } from '../src/core/sync.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const readJson = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

export function loadFixtures({ fast = true } = {}) {
  const appConfig = readJson('config/app-config.json');
  if (fast) Object.assign(appConfig, { PIN_HASH_ITERATIONS: 1000, LOCAL_KEY_ITERATIONS: 1000 });
  return {
    register: readJson('fixtures/register.json'), members: readJson('fixtures/members.json'),
    workplan: readJson('fixtures/workplan.json'), content: readJson('fixtures/content.json'),
    advice: readJson('fixtures/advice.json'), flags: readJson('config/flags.json'),
    taskTypes: readJson('config/task-types.json'), appConfig,
    statusRules: readJson('config/status-rules.json'), yieldFactors: readJson('config/yield-factors.json'),
  };
}

export const ADMIN = 'test-admin-key';
export const NOW = new Date('2026-12-09T09:00:00Z'); // a Wednesday, week 2026-W50

export function makeWorld({ now = () => NOW, state } = {}) {
  const fx = loadFixtures();
  const backend = new Backend(fx, { adminKey: ADMIN, now, state });
  return { fx, backend, cfg: fx.appConfig };
}

/** A device: its own API client, local stores and sync engine, talking to `backend`. */
export function makeDevice(world, { online = { v: true } } = {}) {
  const api = new ApiClient(new LocalTransport(world.backend, { online: () => online.v, latencyMs: 0 }));
  const meta = new MetaStore(new MemoryBacking());
  const kv = new MemoryKV();
  const session = new Session({ meta, kv, api, cfg: world.cfg });
  const fakeTimers = { setTimeout: () => 0, clearTimeout: () => {} };
  const device = { api, meta, kv, session, online, sync: null };
  device.startSync = () => (device.sync = new SyncEngine({ store: session.store, api, cfg: world.cfg, timers: fakeTimers, now: world.backend.now }));
  return device;
}

export async function adminCall(world, op, payload = {}) {
  return world.backend.handle(op, payload, { adminKey: ADMIN });
}

/** Activate and log in GL 1 on a fresh device. */
export async function loggedIn(world, gl = world.fx.register.gls[0], opts) {
  const d = makeDevice(world, opts);
  const r = await d.session.activate(gl.phone, gl.pin, gl.activationCode);
  if (!r.ok) throw new Error('activation failed: ' + r.error);
  d.startSync();
  return d;
}
