// NFR1: every app file is in the service worker's offline shell; NFR8: health endpoint.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, makeWorld } from './helpers.js';

test('service worker caches every source, config, fixture and i18n file', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
  const files = ['src', 'config', 'fixtures', 'i18n'].flatMap(walk);
  assert.deepEqual(files.filter(f => !sw.includes(`'${f}'`)), []);
});

test('health op answers', async () => {
  const w = makeWorld();
  const r = await w.backend.handle('health');
  assert.equal(r.ok, true); assert.equal(r.data.status, 'ok');
});

test('audit trail records who did what and when, without secrets', async () => {
  const w = makeWorld();
  await w.backend.handle('auth.login', { phone: '0700000001', pin: '0000', deviceId: 'd' });
  await w.backend.handle('admin.unlock', { glId: 'gl-001' }, { adminKey: 'test-admin-key' });
  const a = w.backend.db.audit;
  assert.deepEqual(a.map(x => x.op), ['login_failed', 'unlock']);
  assert.ok(a.every(x => x.at && x.actor));
  assert.equal(JSON.stringify(a).includes('0000'), false);
});
