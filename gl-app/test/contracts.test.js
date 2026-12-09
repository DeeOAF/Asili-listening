// Section 7: each interface has a mock that passes the same contract a real adapter must pass.
// To check a real adapter, add it to ADAPTERS below with a factory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFixtures } from './helpers.js';
import { CONTRACTS } from '../src/services/interfaces.js';
import { createAdapters } from '../src/services/backend.js';
import { MockSpeechService, BrowserSpeechService } from '../src/services/speech.js';

const now = () => new Date('2026-12-09T09:00:00Z');
const ADAPTERS = { mock: () => createAdapters(loadFixtures(), {}, now) };
const isIso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

for (const [name, make] of Object.entries(ADAPTERS)) {
  const a = make();
  const map = { WorkplanService: a.workplan, GroupDataService: a.groupData, TaQueueService: a.taQueue, LearningService: a.learning, AdviceService: a.advice, GlRegistry: a.registry };

  test(`${name}: every interface method exists`, () => {
    for (const [iface, methods] of Object.entries(CONTRACTS)) for (const m of methods) assert.equal(typeof map[iface][m], 'function', `${iface}.${m}`);
  });

  test(`${name}: WorkplanService`, async () => {
    const p = await a.workplan.getWeeklyPlan('gl-001', '2026-W50');
    assert.equal(p.glId, 'gl-001'); assert.equal(p.week, '2026-W50'); assert.ok(isIso(p.updatedAt) && isIso(p.approvedAt));
    for (const it of p.items) {
      assert.ok(it.id && it.task && it.taskType && isIso(it.due) && Array.isArray(it.farmerIds) && typeof it.weight === 'number');
      assert.ok(['open', 'done', 'partly_done', 'not_done'].includes(it.status));
    }
    assert.deepEqual(await a.workplan.submitCompletion({ key: 'k', glId: 'gl-001', week: '2026-W50', itemId: p.items[0].id, status: 'done', at: now().toISOString() }), { accepted: true });
    assert.equal((await a.workplan.getWeeklyPlan('gl-001', '2026-W50')).items[0].status, 'done');
    assert.deepEqual((await a.workplan.getWeeklyPlan('gl-unknown', '2026-W50')).items, []);
  });

  test(`${name}: GroupDataService`, async () => {
    const g = await a.groupData.getGroup('grp-001');
    assert.equal(g.group.id, 'grp-001'); assert.ok(isIso(g.updatedAt));
    for (const m of g.members) {
      assert.equal(m.groupId, 'grp-001');
      for (const k of ['id', 'name', 'phone', 'crops', 'visits', 'repaidPct']) assert.ok(k in m, k);
    }
    assert.equal(await a.groupData.getGroup('nope'), null);
  });

  test(`${name}: TaQueueService`, async () => {
    const r = await a.taQueue.submitReport({ glId: 'gl-001', taId: 'ta-01', type: 'question', text: 'x', at: now().toISOString() });
    assert.ok(r.threadId); assert.equal(r.status, 'sent');
    const rep = await a.taQueue.getReplies(r.threadId);
    assert.equal(rep.status, 'sent'); assert.deepEqual(rep.replies, []);
    assert.ok((await a.taQueue.submitEscalation({ glId: 'gl-001', crop: 'maize' })).caseId);
    assert.equal(await a.taQueue.getReplies('missing'), null);
  });

  test(`${name}: LearningService`, async () => {
    const c = await a.learning.getCatalog('Region North');
    assert.ok(c.version); assert.equal(c.crops.length, 7);
    for (const crop of c.crops) { assert.ok(crop.stages.length > 0); assert.equal(typeof crop.inRegion, 'boolean'); for (const s of crop.stages) assert.equal(s.lessons.every(l => !('body' in l)), true); }
    const full = await a.learning.getCrop('maize');
    assert.ok(full.test.questions.every(q => 'answer' in q && q.topic));
    assert.deepEqual(await a.learning.submitTestResult({ glId: 'gl-001', crop: 'maize', score: 1, total: 5 }), { accepted: true });
  });

  test(`${name}: AdviceService returns approved advice with version and confidence, or no_answer`, async () => {
    const ok = await a.advice.getAdvice({ crop: 'maize', area: 'x', photo: 'data:', note: '' });
    assert.equal(ok.status, 'ok'); assert.ok(ok.contentVersion); assert.equal(typeof ok.confidence, 'number'); assert.ok(ok.advice.diagnosis && Array.isArray(ok.advice.steps));
    const no = await a.advice.getAdvice({ crop: 'chia', area: 'x', photo: 'data:', note: '' });
    assert.equal(no.status, 'no_answer'); assert.equal(no.advice, undefined);
  });

  test(`${name}: GlRegistry`, async () => {
    const all = await a.registry.list();
    assert.equal(all.length, 3);
    for (const g of all) { for (const k of ['id', 'name', 'phone', 'arm', 'taId', 'groupId', 'status']) assert.ok(k in g, k); assert.equal('pin' in g, false); }
    assert.equal((await a.registry.findByPhone('+254 700 000 001')).id, 'gl-001');
    await a.registry.setStatus('gl-002', 'deactivated');
    assert.equal((await a.registry.get('gl-002')).status, 'deactivated');
  });
}

test('SpeechService: mock and browser adapters share the interface; unavailable falls back (AC5.5)', async () => {
  const s = new MockSpeechService(['habari']);
  assert.equal(s.isAvailable(), true);
  const got = await new Promise((res) => s.start({ lang: 'sw', onFinal: res }));
  assert.equal(got, 'habari');
  const off = new MockSpeechService([], false);
  const err = await new Promise((res) => off.start({ onError: res }));
  assert.equal(err, 'unavailable');
  assert.equal(new BrowserSpeechService({ navigator: { onLine: true } }).isAvailable(), false, 'no recogniser: not available');
});
