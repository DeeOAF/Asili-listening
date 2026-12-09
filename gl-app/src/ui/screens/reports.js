// Reports to the TA (FR6): question or progress, text and/or voice, photos, GPS; statuses
// saved -> sent -> seen -> answered; the TA's reply comes back to the same thread.
import { h, icon } from '../dom.js';
import { voiceField, photoPicker, field, select, getGps, seg, emptyState } from '../components.js';
import { randomId } from '../../core/crypto.js';

const CROPS = ['maize', 'beans', 'soyabean', 'sunflower', 'chia', 'groundnuts', 'chilli'];

export function allThreads(app) {
  const sent = app.cache.threads || [];
  const known = new Set(sent.map(t => t.clientId));
  const saved = (app.cache.outbox || []).filter(e => e.type === 'report' && !known.has(e.payload.clientId))
    .map(e => ({ ...e.payload, threadId: null, status: e.failed ? 'failed' : 'saved', at: e.createdAt, replies: [], photos: (e.payload.photos || []).length, hasAudio: !!e.payload.audio }));
  return [...saved, ...sent].sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

const farmerName = (app, id) => (app.cache.members?.members || []).find(m => m.id === id)?.name;

export async function reportsScreen(app) {
  const list = allThreads(app);
  return h('div', { class: 'wrap pad' },
    h('div', { class: 'sh' }, h('h2', {}, app.t('reports.title')), h('a', { class: 'btn btn-yellow', href: '#/reports/new' }, icon('send'), app.t('reports.new'))),
    list.length ? h('ul', { class: 'threads' }, list.map(t => h('li', {}, h('a', { href: `#/reports/${t.threadId || t.clientId}`, class: `thread st-${t.status}` },
      h('span', { class: 'th-top' }, h('span', { class: 'chip' }, app.t(`reports.type.${t.type}`)), h('span', { class: `chip rs-${t.status}` }, app.t(`reports.status.${t.status}`))),
      h('b', {}, t.text || app.t('reports.voice_only')),
      h('small', { class: 'muted' }, [farmerName(app, t.farmerId), t.crop && app.t(`crop.${t.crop}`), app.i18n.date(t.at)].filter(Boolean).join(' · ')),
      t.replies?.length ? h('span', { class: 'reply-peek' }, icon('chat', 'ic sm'), t.replies.at(-1).text) : null)))) :
      emptyState(app.t('reports.none'), h('a', { class: 'btn btn-yellow', href: '#/reports/new' }, app.t('reports.new'))));
}

export async function newReportScreen(app, params = {}) {
  const members = app.cache.members?.members || [];
  const cat = app.cache.catalog?.crops || [];
  let type = params.type === 'question' ? 'question' : params.type === 'progress' ? 'progress' : 'question';
  const pre = members.find(m => m.id === params.farmer);
  const farmer = select([['', app.t('reports.no_farmer')], ...members.map(m => [m.id, m.name])], pre?.id || '');
  const crop = select([['', '—'], ...CROPS.map(c => [c, app.t(`crop.${c}`)])], pre?.crops?.[0]?.crop || '');
  const stage = select([['', '—']], '');
  const fillStages = () => {
    const c = cat.find(x => x.id === crop.value);
    stage.replaceChildren(h('option', { value: '' }, '—'), ...(c?.stages || []).map(s => h('option', { value: s.id, selected: s.id === pre?.crops?.[0]?.stage }, app.pick(s.name))));
  };
  crop.addEventListener('change', fillStages); fillStages();
  farmer.addEventListener('change', () => { const m = members.find(x => x.id === farmer.value); if (m?.crops?.[0]) { crop.value = m.crops[0].crop; fillStages(); stage.value = m.crops[0].stage; } });
  const text = voiceField(app, { label: app.t('reports.text'), rows: 5, placeholder: app.t('reports.text_ph') });
  const photos = photoPicker(app, { max: 3, label: app.t('reports.photos') });
  const err = h('p', { class: 'form-err', role: 'alert' });
  const submit = h('button', { class: 'btn btn-green btn-block', type: 'submit' }, icon('send'), app.t('reports.send'));
  return h('div', { class: 'wrap pad' }, h('form', { class: 'card report-form', onSubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    submit.disabled = true;
    const audio = await text.audio();
    if (!text.value.trim() && !audio) { err.textContent = app.t('reports.need_text'); submit.disabled = false; return text.textarea.focus(); }
    const gps = await getGps(app);
    const clientId = randomId('r_');
    await app.enqueue('report', { clientId, type, farmerId: farmer.value || null, crop: crop.value || null, stage: stage.value || null, text: text.value.trim(), audio, photos: photos.photos, gps }, 'reports.saved');
    app.go(`reports/${clientId}`);
  } },
    h('span', { class: 'lab' }, app.t('reports.kind')),
    seg([['question', app.t('reports.type.question')], ['progress', app.t('reports.type.progress')]], type, (v) => { type = v; }, app.t('reports.kind')),
    h('p', { class: 'hint' }, app.t('reports.to_ta', { ta: app.session.profile?.taName || 'TA' })),
    field(app.t('reports.farmer'), farmer),
    h('div', { class: 'two' }, field(app.t('reports.crop'), crop), field(app.t('reports.stage'), stage)),
    text.el, photos.el,
    h('p', { class: 'hint' }, app.consent()?.location ? app.t('reports.gps_on') : app.t('consent.location_off')),
    err, submit));
}

export async function threadScreen(app, { id }) {
  const t = allThreads(app).find(x => x.threadId === id || x.clientId === id);
  if (!t) return h('div', { class: 'wrap pad' }, emptyState(app.t('reports.not_found')));
  const steps = ['saved', 'sent', 'seen', 'answered'];
  const at = steps.indexOf(t.status);
  return h('div', { class: 'wrap pad thread-view' },
    h('ol', { class: 'status-steps' }, steps.map((s, i) => h('li', { class: i <= at ? 'done' : '' }, h('i', {}), app.t(`reports.status.${s}`)))),
    t.status === 'failed' ? h('p', { class: 'warn-box' }, app.t('reports.failed')) : null,
    h('div', { class: 'chat' },
      h('div', { class: 'bubble me' },
        h('small', { class: 'muted' }, [app.t(`reports.type.${t.type}`), farmerName(app, t.farmerId), t.crop && app.t(`crop.${t.crop}`), `${app.i18n.date(t.at)} ${app.i18n.time(t.at)}`].filter(Boolean).join(' · ')),
        h('p', {}, t.text || app.t('reports.voice_only')),
        t.hasAudio ? h('small', {}, icon('mic', 'ic sm'), app.t('reports.has_audio')) : null,
        t.photos ? h('small', {}, icon('camera', 'ic sm'), app.t('reports.n_photos', { n: t.photos })) : null),
      (t.replies || []).map(r => h('div', { class: 'bubble ta' }, h('small', { class: 'muted' }, `${app.t('reports.from_ta')} · ${app.i18n.date(r.at)} ${app.i18n.time(r.at)}`), h('p', {}, r.text)))),
    t.status !== 'answered' ? h('p', { class: 'hint' }, app.t('reports.wait_reply')) : null,
    h('a', { class: 'btn btn-quiet', href: '#/reports' }, app.t('reports.all')));
}
