// AC3.2 / AC5.2: every user-visible string is in sw and en; Kiswahili is the default.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, readJson } from './helpers.js';
import { createI18n, DEFAULT_LANG } from '../src/core/i18n.js';

const sw = readJson('i18n/sw.json'), en = readJson('i18n/en.json');
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const uiFiles = [path.join(ROOT, 'src/app.js'), ...walk(path.join(ROOT, 'src/ui'))];
const namespaces = new Set(Object.keys(sw).map(k => k.split('.')[0]));

test('sw and en have exactly the same keys, none empty', () => {
  assert.deepEqual(Object.keys(sw).sort(), Object.keys(en).sort());
  for (const [k, v] of [...Object.entries(sw), ...Object.entries(en)]) assert.ok(String(v).trim(), k);
});

test('placeholders match between languages', () => {
  const ph = (s) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  for (const k of Object.keys(sw)) assert.equal(ph(sw[k]), ph(en[k]), k);
});

test('every key literal in the UI exists', () => {
  const missing = [];
  for (const f of uiFiles) {
    const src = fs.readFileSync(f, 'utf8');
    for (const m of src.matchAll(/'([a-z]+(?:\.[a-z0-9_]+)+)'/g)) {
      const k = m[1];
      if (!namespaces.has(k.split('.')[0]) || /\.(js|json|png|svg)$/.test(k)) continue;
      if (!(k in sw)) missing.push(`${path.basename(f)}: ${k}`);
    }
  }
  assert.deepEqual(missing, []);
});

test('dynamic keys exist for every value they can take', () => {
  const flags = Object.keys(readJson('config/flags.json')).filter(k => !k.startsWith('_'));
  const units = [...new Set(Object.values(readJson('config/yield-factors.json').crops).map(c => c.unit))];
  const crops = readJson('fixtures/content.json').crops.map(c => c.id);
  const statuses = [readJson('config/status-rules.json').default, ...readJson('config/status-rules.json').rules.map(r => r.status)];
  const evidence = ['none', 'photo', 'note', 'photo_or_note'];
  const keys = [
    ...flags.map(f => `flag.${f}`), ...units.map(u => `unit.${u}`), ...crops.map(c => `crop.${c}`), ...statuses.map(s => `status.${s}`),
    ...evidence.map(e => `evidence.${e}`), ...['open', 'done', 'partly_done', 'not_done'].map(s => `task.${s}`),
    ...['saved', 'sent', 'seen', 'answered', 'failed'].map(s => `reports.status.${s}`), 'reports.type.question', 'reports.type.progress',
    ...['ok', 'pending', 'stale', 'offline'].map(s => `sync.state.${s}`),
    ...['completion', 'report', 'contact', 'training_photo', 'test_result', 'yield_input', 'yield_estimate', 'yield_actual', 'advice_action', 'consent'].map(e => `event.${e}`),
    ...['invalid', 'evidence_required', 'unauthorized', 'forbidden', 'network', 'server_error', 'flag_off', 'locked', 'deactivated'].map(e => `error.${e}`),
    'tphoto.loc.demo_plot', 'tphoto.loc.farmer_farm', 'tphoto.status.saved', 'tphoto.status.submitted', 'settings.kind.push', 'settings.kind.pull',
    'settings.mode.local', 'settings.mode.http', 'demo.st.active', 'demo.st.deactivated', 'msaidizi.suggest.1', 'msaidizi.suggest.2', 'msaidizi.suggest.3',
    'advice.step1', 'advice.step2', 'advice.step3', 'advice.step4', 'voice.words.done', 'voice.words.partly_done', 'voice.words.not_done',
  ];
  assert.deepEqual(keys.filter(k => !(k in sw)), []);
});

test('Kiswahili is the default; English is selectable; content objects pick the language', () => {
  assert.equal(DEFAULT_LANG, 'sw');
  const i = createI18n({ sw, en });
  assert.equal(i.lang, 'sw');
  assert.equal(i.t('nav.home'), 'Nyumbani');
  i.setLang('en'); assert.equal(i.t('nav.home'), 'Home');
  assert.equal(i.pick({ sw: 'a', en: 'b' }), 'b');
  assert.equal(i.t('home.greeting', { name: 'X' }), 'Hello, X');
  assert.equal(createI18n({ sw, en }, 'fr').lang, 'sw');
});

test('no hard-coded user text in screen markup (heuristic: h() text children are t()/data, not literals)', () => {
  const bad = [];
  for (const f of uiFiles) {
    const src = fs.readFileSync(f, 'utf8');
    // h('tag', {...}, 'Literal words') — a quoted string with a space and a capital or Swahili/English word
    for (const m of src.matchAll(/h\('(?:p|b|h1|h2|h3|span|small|button|a|label|li|th|td|legend)',\s*\{[^}]*\},\s*'([^']*[A-Za-z]{3,}[^']*)'/g)) bad.push(`${path.basename(f)}: ${m[1]}`);
  }
  const allowed = ['Tupande', 'GL App', 'Kiswahili', 'English', 'SW', 'EN', 'Arm'];
  assert.deepEqual(bad.filter(b => !allowed.some(a => b.endsWith(`: ${a}`)) && !/: [a-z]+(\.[a-z0-9_]+)+$/.test(b)), []);
});
