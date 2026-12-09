// Trainings (FR9): progress ring, crops (region first), season guide from content data, lessons
// (offline once downloaded), tests with score and topics to revisit, and photo evidence.
import { h, icon } from '../dom.js';
import { ring, field, select, voiceField, photoPicker, getGps, toast, emptyState } from '../components.js';
import { scoreTest, canRetake, progress } from '../../core/training.js';

const lessonsDone = async (app) => (await app.store.get('learn:done', {})) || {};
const cropPackage = (app, id) => app.store.get(`content:${id}`);

async function ensureCrop(app, cropId) {
  let c = await cropPackage(app, cropId);
  if (!c && app.online()) {
    try { c = (await app.api.call('content.crop', { cropId })).data; await app.store.set(`content:${cropId}`, c); } catch {}
  }
  return c;
}

export async function trainingsScreen(app) {
  const cat = app.cache.catalog;
  if (!cat) return h('div', { class: 'wrap pad' }, emptyState(app.t('trainings.none_yet')));
  const done = await lessonsDone(app);
  const tests = app.cache.tests || [];
  const pending = (app.cache.outbox || []).filter(e => e.type === 'test_result').map(e => ({ ...e.payload, glId: 'me' }));
  const allTests = [...tests, ...pending];
  const share = progress(cat, done);
  const downloaded = new Set();
  for (const c of cat.crops) if (await cropPackage(app, c.id)) downloaded.add(c.id);
  const cropCard = (c) => {
    const ids = c.stages.flatMap(s => s.lessons.map(l => l.id));
    const n = ids.filter(id => done[id]).length;
    const passed = allTests.some(t => t.crop === c.id && t.passed);
    return h('li', {}, h('a', { class: 'crop-card', href: `#/trainings/${c.id}` },
      h('span', { class: 'cc-ic' }, icon('leaf')),
      h('span', { class: 'cc-main' }, h('b', {}, app.pick(c.name)), h('small', { class: 'muted num' }, app.t('trainings.lessons_n', { n, of: ids.length }))),
      h('span', { class: 'cc-side' },
        passed ? h('span', { class: 'chip st-on_track' }, app.t('test.passed')) : null,
        downloaded.has(c.id) ? h('small', { class: 'muted' }, icon('download', 'ic sm'), app.t('trainings.offline_ok')) : null)));
  };
  const mine = cat.crops.filter(c => c.inRegion), others = cat.crops.filter(c => !c.inRegion);
  const photos = [...(app.cache.photos || []), ...(app.cache.outbox || []).filter(e => e.type === 'training_photo' && !e.failed).map(e => ({ ...e.payload, status: 'saved' }))];
  return h('div', { class: 'trainings' },
    h('section', { class: 'band' }, h('div', { class: 'wrap band-row' },
      ring(share, `${Math.round(share * 100)}%`, app.t('trainings.progress')),
      h('div', {}, h('span', { class: 'kicker' }, app.t('trainings.progress')), h('h1', {}, app.t('trainings.title')),
        h('p', {}, app.t('trainings.tests_passed', { n: new Set(allTests.filter(t => t.passed).map(t => t.crop)).size }))))),
    h('div', { class: 'wrap' },
      h('section', { class: 'sec' }, h('h2', {}, app.t('trainings.your_crops')), h('ul', { class: 'crop-list' }, mine.map(cropCard))),
      others.length ? h('section', { class: 'sec' }, h('h2', {}, app.t('trainings.other_crops')), h('ul', { class: 'crop-list' }, others.map(cropCard))) : null,
      h('section', { class: 'sec' },
        h('div', { class: 'sh' }, h('h2', {}, app.t('tphoto.title'))),
        h('p', {}, app.t('tphoto.intro')),
        h('a', { class: 'btn btn-yellow', href: '#/trainings/photo' }, icon('camera'), app.t('tphoto.add')),
        photos.length ? h('ul', { class: 'photo-list' }, photos.slice().reverse().map(p => h('li', {},
          h('b', {}, `${app.t(`crop.${p.crop}`)} · ${app.t(`tphoto.loc.${p.locationType}`)}`),
          h('small', { class: 'muted' }, `${app.i18n.date(p.date || p.at)} · ${app.t(`tphoto.status.${p.status}`)}`)))) : null)));
}

export async function cropScreen(app, { crop }) {
  const meta = app.cache.catalog?.crops.find(c => c.id === crop);
  if (!meta) return h('div', { class: 'wrap pad' }, emptyState(app.t('trainings.none_yet')));
  const pkg = await cropPackage(app, crop);
  const done = await lessonsDone(app);
  const attempts = [...(app.cache.tests || []), ...(app.cache.outbox || []).filter(e => e.type === 'test_result').map(e => e.payload)].filter(t => t.crop === crop);
  const dl = h('button', { type: 'button', class: 'btn btn-quiet', onClick: async () => {
    if (!app.online()) return toast(app.t('trainings.need_network'), 'warn');
    dl.disabled = true; dl.textContent = app.t('common.wait');
    const c = await ensureCrop(app, crop);
    toast(app.t(c ? 'trainings.downloaded' : 'common.error')); app.rerender();
  } }, icon('download'), app.t('trainings.download'));
  return h('div', { class: 'crop' },
    h('section', { class: 'band' }, h('div', { class: 'wrap' },
      h('span', { class: 'kicker' }, app.t('trainings.guide')), h('h1', {}, app.pick(meta.name)),
      h('div', { class: 'row-actions' },
        pkg ? h('span', { class: 'chip light' }, icon('download', 'ic sm'), app.t('trainings.offline_ok')) : dl,
        h('a', { class: 'btn btn-yellow', href: `#/trainings/${crop}/test` }, icon('tick'), attempts.length ? app.t('test.retake') : app.t('test.take'))))),
    h('div', { class: 'wrap' },
      h('ol', { class: 'guide' }, [...meta.stages].sort((a, b) => a.order - b.order).map(s => h('li', {},
        h('div', { class: 'g-stage' }, h('b', { class: 'num g-n' }, String(s.order)), h('h2', {}, app.pick(s.name))),
        h('ul', { class: 'lessons' }, s.lessons.map(l => h('li', {}, h('a', { href: `#/trainings/${crop}/lesson/${l.id}` },
          icon(done[l.id] ? 'tick' : 'book', 'ic sm'), h('span', {}, app.pick(l.title)), h('small', { class: 'muted num' }, app.t('trainings.minutes', { n: l.minutes }))))))))),
      attempts.length ? h('section', { class: 'sec' }, h('h2', {}, app.t('test.history')), h('ul', { class: 'attempts' }, attempts.map((a, i) => h('li', {},
        h('b', { class: 'num' }, `${a.score}/${a.total}`), ' ', h('span', { class: `chip ${a.passed ? 'st-on_track' : 'st-watch'}` }, app.t(a.passed ? 'test.passed' : 'test.not_passed')),
        h('small', { class: 'muted' }, ` ${app.t('test.attempt_n', { n: i + 1 })}`))))) : null,
      h('p', { class: 'hint pad-b' }, app.t('trainings.content_version', { v: pkg?.version || app.cache.catalog.version }))));
}

export async function lessonScreen(app, { crop, lesson }) {
  const pkg = await ensureCrop(app, crop);
  const l = pkg?.stages.flatMap(s => s.lessons.map(x => ({ ...x, stage: s }))).find(x => x.id === lesson);
  if (!l) return h('div', { class: 'wrap pad' }, emptyState(app.t('trainings.need_download')));
  await app.store.update('learn:done', {}, d => ({ ...d, [lesson]: new Date().toISOString() }));
  return h('div', { class: 'wrap pad lesson' },
    h('article', { class: 'card notebook' },
      h('span', { class: 'kicker' }, app.pick(l.stage.name)),
      h('h2', {}, app.pick(l.title)),
      h('p', {}, app.pick(l.body))),
    h('a', { class: 'btn btn-quiet', href: `#/trainings/${crop}` }, app.t('common.back')));
}

export async function testScreen(app, { crop }) {
  const pkg = await ensureCrop(app, crop);
  if (!pkg) return h('div', { class: 'wrap pad' }, emptyState(app.t('trainings.need_download')));
  const prior = [...(app.cache.tests || []), ...(app.cache.outbox || []).filter(e => e.type === 'test_result').map(e => e.payload)].filter(t => t.crop === crop);
  if (!canRetake(prior.length, app.cfg.TEST_MAX_ATTEMPTS)) return h('div', { class: 'wrap pad' }, emptyState(app.t('test.no_more')));
  const answers = {};
  const stageName = (id) => app.pick(pkg.stages.find(s => s.id === id)?.name) || id;
  const form = h('form', { class: 'test card', onSubmit: async (e) => {
    e.preventDefault();
    const r = scoreTest(pkg.test, answers, app.cfg.TEST_PASS_MARK);
    await app.enqueue('test_result', { crop, testId: pkg.test.id, attempt: prior.length + 1, ...r }, 'test.saved');
    await app.loadCache();
    form.replaceWith(h('div', { class: 'card result' },
      h('span', { class: 'kicker' }, app.t('test.your_score')),
      h('b', { class: 'num score' }, `${r.score}/${r.total}`),
      h('span', { class: `chip ${r.passed ? 'st-on_track' : 'st-watch'}` }, app.t(r.passed ? 'test.passed' : 'test.not_passed')),
      h('p', {}, app.t('test.pass_mark', { pct: Math.round(app.cfg.TEST_PASS_MARK * 100) })),
      r.topicsToRevisit.length ? h('div', {}, h('h3', {}, app.t('test.revisit')), h('ul', {}, r.topicsToRevisit.map(t => h('li', {}, stageName(t))))) : null,
      h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'btn btn-yellow', onClick: () => app.rerender() }, app.t('test.retake')),
        h('a', { class: 'btn btn-quiet', href: `#/trainings/${crop}` }, app.t('trainings.guide')))));
  } },
    h('p', { class: 'hint' }, app.t('test.intro', { n: pkg.test.questions.length })),
    pkg.test.questions.map((q, i) => h('fieldset', { class: 'q' },
      h('legend', {}, h('b', { class: 'num' }, `${i + 1}. `), app.pick(q.text)),
      q.options.map((o, j) => h('label', { class: 'opt-line' }, h('input', { type: 'radio', name: q.id, value: String(j), required: true, onChange: () => { answers[q.id] = j; } }), h('span', {}, app.pick(o)))))),
    h('button', { class: 'btn btn-green btn-block', type: 'submit' }, app.t('test.submit')));
  return h('div', { class: 'wrap pad' }, h('h2', { class: 'mb' }, `${app.t('test.title')}: ${app.t(`crop.${crop}`)}`), form);
}

export async function trainingPhotoScreen(app) {
  const cat = app.cache.catalog;
  const members = app.cache.members?.members || [];
  const crops = cat?.crops || [];
  const crop = select(crops.map(c => [c.id, app.pick(c.name)]), crops[0]?.id);
  const stage = select([], '');
  const fillStages = () => {
    const c = crops.find(x => x.id === crop.value);
    stage.replaceChildren(...(c?.stages || []).map(s => h('option', { value: s.id }, app.pick(s.name))));
  };
  crop.addEventListener('change', fillStages); fillStages();
  const loc = select([['demo_plot', app.t('tphoto.loc.demo_plot')], ['farmer_farm', app.t('tphoto.loc.farmer_farm')]], 'demo_plot');
  const farmer = select([['', app.t('reports.no_farmer')], ...members.map(m => [m.id, m.name])], '');
  const farmerField = field(app.t('reports.farmer'), farmer); farmerField.hidden = true;
  loc.addEventListener('change', () => { farmerField.hidden = loc.value !== 'farmer_farm'; });
  const date = h('input', { type: 'date', value: new Date().toISOString().slice(0, 10) });
  const note = voiceField(app, { label: app.t('tphoto.note'), rows: 2, keepAudio: false });
  const photo = photoPicker(app, { max: 1, label: app.t('tphoto.photo') });
  const err = h('p', { class: 'form-err', role: 'alert' });
  return h('div', { class: 'wrap pad' }, h('form', { class: 'card', onSubmit: async (e) => {
    e.preventDefault();
    if (!photo.photos[0]) { err.textContent = app.t('tphoto.need_photo'); return; }
    const gps = await getGps(app);
    await app.enqueue('training_photo', { crop: crop.value, stage: stage.value, locationType: loc.value, farmerId: loc.value === 'farmer_farm' ? farmer.value || null : null, gps, date: date.value, note: note.value.trim(), photo: photo.photos[0] }, 'tphoto.saved');
    app.go('trainings');
  } },
    h('p', {}, app.t('tphoto.intro')),
    photo.el,
    h('div', { class: 'two' }, field(app.t('tphoto.crop'), crop), field(app.t('tphoto.stage'), stage)),
    field(app.t('tphoto.where'), loc), farmerField,
    field(app.t('tphoto.date'), date),
    note.el,
    h('p', { class: 'hint' }, app.consent()?.location ? app.t('tphoto.gps_on') : app.t('consent.location_off')),
    err,
    h('button', { class: 'btn btn-green btn-block', type: 'submit' }, icon('send'), app.t('tphoto.submit'))));
}
