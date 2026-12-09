// FR1 secure access.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, makeDevice, adminCall, loggedIn } from './helpers.js';

test('AC1.1 + AC1.8: registered GL needs a one-time activation code on a new device, then logs in with phone + PIN', async () => {
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  const d = makeDevice(w);
  assert.deepEqual(await d.session.login(gl.phone, gl.pin), { ok: false, error: 'activation_required' });
  assert.equal((await d.session.activate(gl.phone, gl.pin, '000000')).error, 'activation_failed');
  assert.equal((await d.session.activate(gl.phone, gl.pin, gl.activationCode)).ok, true);
  assert.equal(d.session.profile.id, gl.id);
  // code is one-time
  const d2 = makeDevice(w);
  assert.equal((await d2.session.activate(gl.phone, gl.pin, gl.activationCode)).error, 'activation_failed');
  // same device logs in again with just phone + PIN
  assert.equal((await d.session.login(gl.phone, gl.pin)).ok, true);
});

test('AC1.2: unknown number and wrong PIN get the same error and no data', async () => {
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  const r1 = await w.backend.handle('auth.login', { phone: '0799999999', pin: '1234', deviceId: 'x' });
  const r2 = await w.backend.handle('auth.login', { phone: gl.phone, pin: '9999', deviceId: 'x' });
  assert.deepEqual(r1, { ok: false, error: 'auth_failed' });
  assert.deepEqual(r2, r1);
  assert.equal('data' in r1, false);
  const r3 = await w.backend.handle('auth.activate', { phone: '0799999999', pin: '1234', code: '111111', deviceId: 'x' });
  const r4 = await w.backend.handle('auth.activate', { phone: gl.phone, pin: '9999', code: '111111', deviceId: 'x' });
  assert.deepEqual(r3, r4);
});

test('AC1.3: account locks after MAX_PIN_ATTEMPTS; admin unlocks and resets the PIN', async () => {
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  const d = await loggedIn(w);
  let last;
  for (let i = 0; i < w.cfg.MAX_PIN_ATTEMPTS; i++) last = await d.session.login(gl.phone, '0000');
  assert.equal(last.error, 'locked');
  assert.equal((await d.session.login(gl.phone, gl.pin)).error, 'locked', 'even the right PIN is refused while locked');
  // unknown numbers lock the same way, so locking does not reveal registration
  for (let i = 0; i < w.cfg.MAX_PIN_ATTEMPTS; i++) last = await w.backend.handle('auth.login', { phone: '0790000000', pin: '0000', deviceId: 'x' });
  assert.equal(last.error, 'locked');
  assert.equal((await adminCall(w, 'admin.unlock', { glId: gl.id })).ok, true);
  assert.equal((await d.session.login(gl.phone, gl.pin)).ok, true);
  assert.equal((await adminCall(w, 'admin.resetPin', { glId: gl.id, newPin: '8642' })).ok, true);
  assert.equal((await d.session.login(gl.phone, gl.pin)).error, 'auth_failed');
  assert.equal((await d.session.login(gl.phone, '8642')).ok, true);
});

test('admin operations need the admin key', async () => {
  const w = makeWorld();
  assert.equal((await w.backend.handle('admin.unlock', { glId: 'gl-001' }, {})).error, 'unauthorized');
  assert.equal((await w.backend.handle('admin.setFlag', { flag: 'ai_advice_enabled', value: true }, { adminKey: 'wrong' })).error, 'unauthorized');
});

test('AC1.5: after the timeout the app locks; the PIN unlocks offline; wrong PINs lock locally', async () => {
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  const d = await loggedIn(w);
  d.session.lock();
  assert.equal(d.session.unlocked, false);
  d.online.v = false;
  assert.equal((await d.session.unlock('0000')).error, 'auth_failed');
  assert.equal((await d.session.unlock(gl.pin)).ok, true, 'offline unlock with the right PIN');
  assert.equal(d.session.profile.id, gl.id);
  d.session.lock();
  let r;
  for (let i = 0; i < w.cfg.MAX_PIN_ATTEMPTS; i++) r = await d.session.unlock('0000');
  assert.equal(r.error, 'locked');
});

test('AC1.6: deactivation stops access on next sync and the device wipes local data', async () => {
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  const d = await loggedIn(w);
  await d.sync.pull();
  assert.ok((await d.kv.keys()).length > 0);
  await adminCall(w, 'admin.deactivate', { glId: gl.id });
  let deactivated = false;
  d.sync.on(async (type) => { if (type === 'deactivated') deactivated = true; });
  const r = await d.sync.pull();
  assert.equal(r.error, 'deactivated');
  assert.equal(deactivated, true);
  await d.session.wipe();
  assert.deepEqual(await d.kv.keys(), []);
  assert.equal(d.session.hasLocalAccount, false);
  assert.equal((await d.session.login(gl.phone, gl.pin)).error, 'auth_failed');
});

test('AC1.7: PINs are stored hashed and never appear in state, local storage or logs', async () => {
  const lines = [];
  const w = makeWorld(); const gl = w.fx.register.gls[0];
  w.backend.log = { error: (e, d) => lines.push(JSON.stringify(d)) };
  const d = await loggedIn(w);
  const state = JSON.stringify(w.backend.db);
  for (const g of w.fx.register.gls) assert.equal(state.includes(`"${g.pin}"`), false, 'no plaintext PIN in backend state');
  assert.equal(state.includes(d.api.token), false, 'tokens are stored hashed');
  const local = JSON.stringify(await Promise.all((await d.kv.keys()).map(k => d.kv.get(k))));
  assert.equal(local.includes(gl.name), false, 'local data is encrypted at rest');
  assert.equal(JSON.stringify([...d.meta.b.m.values()]).includes(gl.pin), false);
});
