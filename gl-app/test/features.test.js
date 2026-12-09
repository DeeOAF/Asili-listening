// FR4 status rules, FR5 voice parsing, FR6 reports, FR7 advice, FR9 training, yield estimate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, adminCall, loggedIn, readJson } from './helpers.js';
import { statusOf, memberFacts, evidenceFor, evidenceSatisfied, isUnlocked, mergeFlags } from '../src/core/rules.js';
import { parseStatusUtterance } from '../src/core/voice.js';
import { estimate, groupEstimate, compareActuals, perAcreFactor } from '../src/core/yieldcalc.js';
import { scoreTest } from '../src/core/training.js';
import { fitWithin } from '../src/core/photo.js';
import { redact, createLogger } from '../src/core/log.js';

test('AC4.5: member status comes from config rules', () => {
  const rules = readJson('config/status-rules.json');
  const s = (m) => statusOf(memberFacts(m, 3, 0.67), rules);
  assert.equal(s({ lastVisitDaysAgo: 45, repaidPct: 80, visits: 2 }), 'needs_visit');
  assert.equal(s({ lastVisitDaysAgo: 5, repaidPct: 50, visits: 2 }), 'watch');
  assert.equal(s({ lastVisitDaysAgo: 5, repaidPct: 90, visits: 0 }), 'watch');
  assert.equal(s({ lastVisitDaysAgo: 5, repaidPct: 90, visits: 2 }), 'on_track');
  assert.equal(statusOf({ x: 1 }, { rules: [{ status: 'a', all: [{ field: 'x', op: 'eq', value: 1 }] }], default: 'b' }), 'a');
});

test('AC8.4: evidence rules', () => {
  const tt = readJson('config/task-types.json');
  assert.equal(evidenceFor('demo_plot_photo', tt), 'photo');
  assert.equal(evidenceFor('unknown_type', tt), 'none');
  assert.equal(evidenceSatisfied('photo', 'done', {}), false);
  assert.equal(evidenceSatisfied('photo', 'partly_done', {}), true);
  assert.equal(evidenceSatisfied('photo_or_note', 'done', { note: 'ok' }), true);
  assert.equal(evidenceSatisfied('note', 'done', { note: '  ' }), false);
});

test('AC9.4: unlock rules default to no gating', () => {
  assert.equal(isUnlocked('msaidizi', {}, []), true);
  const rules = { msaidizi: { requiresPassed: ['maize'] } };
  assert.equal(isUnlocked('msaidizi', rules, [{ crop: 'maize', passed: false }]), false);
  assert.equal(isUnlocked('msaidizi', rules, [{ crop: 'maize', passed: true }]), true);
});

test('flags: defaults with typed overrides; AI advice is off by default (AC7.1)', () => {
  const f = mergeFlags(readJson('config/flags.json'), { ai_advice_enabled: true, bogus: true, keep_voice_audio: 'yes' });
  assert.equal(f.ai_advice_enabled, true); assert.equal('bogus' in f, false); assert.equal(f.keep_voice_audio, true);
  assert.equal(readJson('config/flags.json').ai_advice_enabled, false);
});

test('AC8.1: voice phrases propose a status in Kiswahili and English', () => {
  const sw = readJson('i18n/sw.json'), en = readJson('i18n/en.json');
  const words = {};
  for (const k of ['done', 'partly_done', 'not_done']) words[k] = [...sw[`voice.words.${k}`].split(','), ...en[`voice.words.${k}`].split(',')];
  assert.equal(parseStatusUtterance('Nimemaliza kazi hii', words), 'done');
  assert.equal(parseStatusUtterance('nimefanya nusu', words), 'partly_done');
  assert.equal(parseStatusUtterance('bado sijafanya', words), 'not_done');
  assert.equal(parseStatusUtterance('It is not done yet', words), 'not_done');
  assert.equal(parseStatusUtterance('Done!', words), 'done');
  assert.equal(parseStatusUtterance('habari za asubuhi', words), null);
});

test('AC6.1-AC6.3: a report goes to the TA queue; status saved -> sent -> seen -> answered; the reply returns to the thread', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  d.online.v = false;
  await d.sync.enqueue('report', { clientId: 'c-1', type: 'question', farmerId: 'm-102', crop: 'maize', stage: 'ipm', text: 'Swali la mfano', photos: [], gps: null });
  assert.equal((await d.sync.status()).pending, 1, 'saved locally');
  d.online.v = true;
  await d.sync.flush(); await d.sync.pull();
  let th = (await d.session.store.get('cache:threads'))[0];
  assert.equal(th.status, 'sent'); assert.equal(th.clientId, 'c-1');
  const q = (await adminCall(w, 'ta.queue', { taId: 'ta-01' })).data.threads;
  assert.equal(q.length, 1); assert.equal(q[0].farmerId, 'm-102'); assert.equal(q[0].type, 'question');
  w.backend.now = () => new Date('2026-12-09T09:05:00Z');
  await adminCall(w, 'ta.seen', { threadId: th.threadId });
  await d.sync.pull();
  assert.equal((await d.session.store.get('cache:threads'))[0].status, 'seen');
  w.backend.now = () => new Date('2026-12-09T09:10:00Z');
  await adminCall(w, 'ta.reply', { threadId: th.threadId, text: 'Jibu la mfano' });
  await d.sync.pull();
  th = (await d.session.store.get('cache:threads'))[0];
  assert.equal(th.status, 'answered'); assert.equal(th.replies[0].text, 'Jibu la mfano');
});

test('AC6.1: a report needs text or voice and a farmer from the own group', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('report', { clientId: 'a', type: 'progress', text: '' });
  await d.sync.enqueue('report', { clientId: 'b', type: 'progress', text: 'x', farmerId: 'm-301' });
  await d.sync.enqueue('report', { clientId: 'c', type: 'progress', text: '', audio: 'data:audio/webm;base64,AAA' });
  await d.sync.flush();
  assert.equal((await d.sync.outbox()).filter(e => e.failed).length, 2);
});

test('AC7.1-AC7.4: advice is flag-gated, labelled with a content version, every case is stored, and "no answer" only allows Send to TA', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  const call = (op, p) => w.backend.handle(op, p, { token: d.api.token });
  const photo = 'data:image/jpeg;base64,AAAA';
  assert.equal((await call('advice.get', { crop: 'maize', area: 'Village X', photo })).error, 'flag_off');
  await adminCall(w, 'admin.setFlag', { flag: 'ai_advice_enabled', value: true });
  const okr = (await call('advice.get', { crop: 'maize', area: 'Village X', photo, note: 'majani' })).data;
  assert.equal(okr.status, 'ok'); assert.equal(okr.contentVersion, 'fixture-advice-0.1'); assert.ok(okr.caseId);
  for (const crop of ['chia', 'sunflower']) { // no entry; low confidence
    const r = (await call('advice.get', { crop, area: 'Village X', photo })).data;
    assert.equal(r.status, 'no_answer', crop); assert.equal(r.advice, undefined);
  }
  const none = (await call('advice.get', { crop: 'chia', area: 'Village X', photo })).data;
  const push = (events) => call('sync.push', { events }).then(r => r.data.acks[0]);
  assert.equal((await push([{ key: 'x1', type: 'advice_action', payload: { caseId: none.caseId, action: 'share_with_farmer' } }])).ok, false);
  assert.equal((await push([{ key: 'x2', type: 'advice_action', payload: { caseId: none.caseId, action: 'send_to_ta' } }])).ok, true);
  assert.equal((await push([{ key: 'x3', type: 'advice_action', payload: { caseId: okr.caseId, action: 'share_with_farmer' } }])).ok, true);
  const cases = (await adminCall(w, 'ta.queue', { taId: 'ta-01' })).data.cases;
  assert.equal(cases.length, 4, 'every case is visible to the TA, whichever action');
  const c = cases.find(x => x.caseId === okr.caseId);
  assert.equal(c.action, 'share_with_farmer'); assert.equal(c.contentVersion, 'fixture-advice-0.1'); assert.equal(c.crop, 'maize'); assert.equal(c.area, 'Village X');
  assert.ok(c.createdAt && c.actionAt && c.photo);
});

test('AC-Y1-Y6: yield estimate from the factor table, with range, group totals, per acre and chilli harvests', () => {
  const t = readJson('config/yield-factors.json');
  assert.match(t._label, /FICTIONAL/);
  assert.equal(perAcreFactor(t, 'maize', 'Region North', 'Sample variety A'), 13);
  assert.equal(perAcreFactor(t, 'maize', 'Region North', 'Other'), 12);
  assert.equal(perAcreFactor(t, 'maize', 'Region South', 'Sample variety B'), 9);
  assert.equal(perAcreFactor(t, 'maize', 'Region South', ''), 10);
  const e = estimate(t, { crop: 'maize', region: 'Region South', variety: '', acres: 2 });
  assert.equal(e.total, 20); assert.equal(e.low, 15); assert.equal(e.high, 25); assert.equal(e.unit, 'bag_90kg');
  const ch = estimate(t, { crop: 'chilli', region: 'Region South', variety: 'Sample variety D', acres: 1 });
  assert.equal(ch.harvests.length, 3); assert.equal(ch.unit, 'kg_dried');
  assert.ok(Math.abs(ch.harvests.reduce((s, h) => s + h.estimate, 0) - ch.total) < 1e-9);
  const members = readJson('fixtures/members.json').members.filter(m => m.groupId === 'grp-001');
  const g = groupEstimate(t, members, 'maize', 'Region North');
  assert.equal(g.rows.length, 4);
  assert.ok(g.rows[0].total >= g.rows[1].total, 'ranked');
  assert.equal(g.total, g.rows.reduce((s, r) => s + r.total, 0));
  assert.equal(g.perAcre, g.total / g.acres);
  const g2 = groupEstimate(t, members, 'maize', 'Region North', { 'm-103:maize': { acres: 1 } });
  assert.ok(g2.total < g.total, 'GL can change acreage/variety');
  const cmp = compareActuals(ch, [{ harvest: 1, amount: 90, at: '1' }, { harvest: 2, amount: 80, at: '1' }, { harvest: 2, amount: 85, at: '2' }]);
  assert.equal(cmp.actualTotal, 175); assert.equal(cmp.harvestsRecorded, 2); assert.equal(cmp.complete, false);
});

test('AC-Y5: actuals stored per farmer and harvest; the TA can correct', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('yield_actual', { memberId: 'm-106', crop: 'chilli', harvest: 1, amount: 100, unit: 'kg_dried' });
  await d.sync.enqueue('yield_estimate', { memberId: 'm-106', crop: 'chilli', total: 125, low: 81, high: 169, harvests: [], factorVersion: 'fixture-0.1' });
  await d.sync.flush();
  w.backend.now = () => new Date('2026-12-09T09:30:00Z');
  await adminCall(w, 'ta.correctYield', { glId: 'gl-001', memberId: 'm-106', crop: 'chilli', harvest: 1, amount: 95, unit: 'kg_dried' });
  await d.sync.pull();
  const y = await d.session.store.get('cache:yield');
  assert.deepEqual(y.actuals.map(a => [a.recordedBy, a.amount]), [['gl', 100], ['ta', 95]]);
  assert.equal(w.backend.db.yieldEstimates.length, 1);
});

test('AC9.1-AC9.3, AC9.8: catalog puts region crops first, stages come from content, tests score and list topics', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.pull();
  const cat = await d.session.store.get('cache:catalog');
  assert.equal(cat.crops.length, 7);
  assert.deepEqual(cat.crops.slice(0, 5).map(c => c.inRegion), [true, true, true, true, true]);
  assert.equal(cat.crops.at(-1).inRegion, false);
  const chilli = cat.crops.find(c => c.id === 'chilli');
  assert.deepEqual(chilli.stages.map(s => s.id), ['soil_preparation', 'planting', 'ipm', 'managing_soil_acidity', 'harvesting', 'drying']);
  const crop = (await w.backend.handle('content.crop', { cropId: 'maize' }, { token: d.api.token })).data;
  const answers = Object.fromEntries(crop.test.questions.map((q, i) => [q.id, i < 3 ? q.answer : (q.answer + 1) % 3]));
  const r = scoreTest(crop.test, answers, 0.7);
  assert.equal(r.score, 3); assert.equal(r.total, 5); assert.equal(r.passed, false);
  assert.deepEqual(r.topicsToRevisit, ['managing_soil_acidity', 'harvesting']);
  const all = scoreTest(crop.test, Object.fromEntries(crop.test.questions.map(q => [q.id, q.answer])), 0.7);
  assert.equal(all.passed, true);
  for (const [i, res] of [r, all].entries()) await d.sync.enqueue('test_result', { crop: 'maize', testId: crop.test.id, attempt: i + 1, ...res });
  await d.sync.flush(); await d.sync.pull();
  assert.equal((await d.session.store.get('cache:tests')).length, 2, 'every attempt recorded');
});

test('AC9.5 + AC9.6: training photos carry crop, stage, location type, GPS, date, note; status submitted', async () => {
  const w = makeWorld();
  const d = await loggedIn(w);
  await d.sync.enqueue('training_photo', { crop: 'maize', stage: 'planting', locationType: 'demo_plot', gps: { lat: 0.1, lng: 34.1, acc: 10 }, date: '2026-12-09', note: 'n', photo: 'data:image/jpeg;base64,AAAA' });
  await d.sync.enqueue('training_photo', { crop: 'maize', stage: 'planting', locationType: 'somewhere', photo: 'data:image/jpeg;base64,AAAA' });
  await d.sync.flush(); await d.sync.pull();
  const photos = await d.session.store.get('cache:photos');
  assert.equal(photos.length, 1); assert.equal(photos[0].status, 'submitted'); assert.equal(photos[0].photo, undefined, 'metadata only on pull');
  assert.equal((await d.sync.outbox())[0].failed, 'invalid');
});

test('AC6.5: photos fit within the long edge', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(900, 1200, 1600), { width: 900, height: 1200 });
  assert.deepEqual(fitWithin(1000, 3000, 1600), { width: 533, height: 1600 });
});

test('NFR8 / AC1.7: logs redact PINs, tokens, codes and farmer data', () => {
  const lines = [];
  const log = createLogger(l => lines.push(l));
  log.info('login', { pin: '1234', token: 'tok_abc', glId: 'gl-001', nested: { phone: '0711', name: 'X', photo: 'data:...' } });
  const s = lines.join('');
  for (const secret of ['1234', 'tok_abc', '0711', '"X"']) assert.equal(s.includes(secret), false, secret);
  assert.ok(s.includes('gl-001'));
  assert.equal(redact('data:image/png;base64,xx'), '[data-url]');
});
