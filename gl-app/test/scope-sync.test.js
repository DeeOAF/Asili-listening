// AC1.4 scoping at the API layer, M2 offline sync core, FR2 priorities, FR8 completions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, adminCall, loggedIn } from './helpers.js';
import { backoffDelay } from '../src/core/sync.js';
import { completionMeasure } from '../src/core/measure.js';

test('AC1.4: a GL can read only their own group, plan and threads (API layer)', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  const call = (op, p) => w.backend.handle(op, p, { token: d.api.token });
  assert.equal((await call('group.members', { groupId: 'grp-001' })).ok, true);
  assert.deepEqual(await call('group.members', { groupId: 'grp-002' }), { ok: false, error: 'forbidden' });
  assert.equal((await call('plan.get', { glId: 'gl-001' })).ok, true);
  assert.deepEqual(await call('plan.get', { glId: 'gl-003' }), { ok: false, error: 'forbidden' });
  const members = (await call('group.members', { groupId: 'grp-001' })).data.members;
  assert.ok(members.every(m => m.groupId === 'grp-001'));
  // events about another group's farmer are rejected
  const r = await call('sync.push', { events: [{ key: 'k1', type: 'contact', payload: { memberId: 'm-201', kind: 'call' } }] });
  assert.equal(r.data.acks[0].ok, false);
  // a pull returns only own data
  const pull = (await call('sync.pull', {})).data;
  assert.equal(pull.plan.glId, 'gl-001');
  assert.ok(pull.members.members.every(m => m.groupId === 'grp-001'));
  // another GL's thread is not readable
  const d3 = await loggedIn(w, w.fx.register.gls[2]);
  await d3.sync.enqueue('report', { type: 'question', text: 'swali', clientId: 'c1' });
  await d3.sync.flush();
  const t = (await w.backend.handle('sync.pull', {}, { token: d3.api.token })).data.threads[0];
  assert.deepEqual(await call('thread.get', { threadId: t.threadId }), { ok: false, error: 'forbidden' });
  assert.equal((await w.backend.handle('sync.pull', {}, {})).error, 'unauthorized');
});

test('AC2.1-AC2.3: weekly plan items are tagged and carry task, farmers, due date, status; TA changes arrive on next sync', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.pull();
  const plan = await d.session.store.get('cache:plan');
  assert.equal(plan.week, '2026-W50');
  assert.equal(plan.items.length, 4);
  for (const it of plan.items) {
    assert.ok(it.task && it.due && it.status && Array.isArray(it.farmerIds));
  }
  assert.equal(plan.items.find(i => i.id === 'p-2').farmerIds.length, 8, '"all" resolves to the group');
  const firstPull = (await d.sync.status()).lastPull;
  assert.ok(firstPull);
  // nothing changed: the delta pull leaves the plan out
  const before = (await d.session.store.get('usage')).total;
  await w.backend.handle('sync.pull', { since: (await d.session.store.get('syncMeta')).serverTime }, { token: d.api.token }).then(r => assert.equal(r.data.plan, undefined));
  // TA changes a priority
  w.backend.now = () => new Date('2026-12-09T10:00:00Z');
  await adminCall(w, 'ta.updatePlanItem', { glId: 'gl-001', itemId: 'p-1', patch: { task: { sw: 'Imebadilishwa', en: 'Changed' } } });
  await d.sync.pull();
  assert.equal((await d.session.store.get('cache:plan')).items.find(i => i.id === 'p-1').task.en, 'Changed');
  assert.ok((await d.session.store.get('usage')).total > before, 'data usage is tracked per sync (NFR2)');
});

test('AC2.4 + AC2.6: offline, the last good list stays with a stale warning, never empty', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.pull();
  d.online.v = false;
  const r = await d.sync.pull();
  assert.equal(r.ok, false);
  assert.equal(r.error, 'network');
  assert.ok(r.retryIn > 0, 'retry is scheduled with backoff');
  const st = await d.sync.status();
  assert.equal(st.stale, true);
  assert.equal((await d.session.store.get('cache:plan')).items.length, 4);
});

test('NFR1: backoff grows and is capped', () => {
  const mid = () => 0.5;
  assert.equal(backoffDelay(1, 2000, 300000, mid), 1500);
  assert.equal(backoffDelay(3, 2000, 300000, mid), 6000);
  assert.equal(backoffDelay(30, 2000, 300000, mid), 225000);
});

test('AC6.4 / AC8.3: events queue offline, send when the network returns, and never duplicate', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  d.online.v = false;
  await d.sync.enqueue('completion', { itemId: 'p-2', week: '2026-W50', status: 'done' });
  await d.sync.flushing;
  assert.equal((await d.sync.status()).pending, 1);
  d.online.v = true;
  const ev = (await d.sync.outbox())[0];
  await d.sync.flush();
  assert.equal((await d.sync.status()).pending, 0);
  // the response was lost and the device resends the same event: still one completion
  const again = await w.backend.handle('sync.push', { events: [ev] }, { token: d.api.token });
  assert.equal(again.data.acks[0].duplicate, true);
  assert.equal(w.backend.db.workplan.completions.length, 1);
});

test('AC8.1 + AC8.2 + AC8.4: mark done / partly / not done; evidence rule is per task type', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('completion', { itemId: 'p-1', week: '2026-W50', status: 'done' });
  await d.sync.enqueue('completion', { itemId: 'p-3', week: '2026-W50', status: 'partly_done', note: 'nusu' });
  await d.sync.enqueue('completion', { itemId: 'p-4', week: '2026-W50', status: 'done' }); // demo_plot_photo needs a photo
  await d.sync.enqueue('completion', { itemId: 'p-x', week: '2026-W50', status: 'done' }); // not in plan
  await d.sync.flush();
  const q = await d.sync.outbox();
  assert.deepEqual(q.map(e => e.failed).sort(), ['evidence_required', 'invalid']);
  await d.sync.enqueue('completion', { itemId: 'p-4', week: '2026-W50', status: 'done', photo: 'data:image/jpeg;base64,AAAA' });
  await d.sync.flush();
  await d.sync.pull();
  const plan = await d.session.store.get('cache:plan');
  const st = Object.fromEntries(plan.items.map(i => [i.id, i.status]));
  assert.deepEqual(st, { 'p-1': 'done', 'p-2': 'open', 'p-3': 'partly_done', 'p-4': 'done' });
  const c = w.backend.db.workplan.completions.find(x => x.itemId === 'p-1');
  assert.equal(c.taId, 'ta-01'); assert.deepEqual(c.farmerIds, ['m-103', 'm-105']); // against TA plan, GL and farmers
});

test('AC8.5: priority-weighted completion measure and the MEL export', async () => {
  const items = [{ id: 'a', weight: 3 }, { id: 'b', weight: 2 }, { id: 'c', weight: 1 }];
  const m = completionMeasure(items, [{ itemId: 'a', status: 'done', at: '1' }, { itemId: 'b', status: 'partly_done', at: '1' }, { itemId: 'c', status: 'done', at: '1' }, { itemId: 'c', status: 'not_done', at: '2' }], 0.5);
  assert.equal(m.share, 4 / 6);
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('completion', { itemId: 'p-1', week: '2026-W50', status: 'done' });
  await d.sync.flush();
  const mel = await adminCall(w, 'mel.completion', { week: '2026-W50' });
  assert.equal(mel.data.rows.find(r => r.glId === 'gl-001').share, 3 / 8);
  assert.equal(mel.data.target, 0.7);
  assert.equal((await w.backend.handle('mel.completion', {}, { token: d.api.token })).error, 'unauthorized', 'MEL is read-only for admins');
  const ex = (await adminCall(w, 'mel.export')).data;
  assert.equal(ex.completions.length, 1);
  assert.ok(ex.usage['gl-001'].bytes > 0);
});

test('AC4.4: contact attempts are logged (member, type, time) and nothing else', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('contact', { memberId: 'm-103', kind: 'call' });
  await d.sync.enqueue('contact', { memberId: 'm-103', kind: 'sms' });
  await d.sync.flush();
  assert.deepEqual(w.backend.db.contacts.map(c => Object.keys(c).sort()), [['at', 'glId', 'kind', 'memberId'], ['at', 'glId', 'kind', 'memberId']]);
});
