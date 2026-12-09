// Login (FR1), PIN lock (AC1.5), consent (NFR4), Welcome and priorities (FR2, FR8).
import { h, icon } from '../dom.js';
import { toast, sheet, statusChip, progressBar, arc, field, voiceField, photoPicker } from '../components.js';
import { completionMeasure } from '../../core/measure.js';
import { evidenceFor, evidenceSatisfied } from '../../core/rules.js';
import { parseStatusUtterance } from '../../core/voice.js';
import { weekStartOf, addDays } from '../../core/time.js';

const ERR = { auth_failed: 'login.err.auth', locked: 'login.err.locked', network: 'login.err.network', activation_failed: 'login.err.activation', deactivated: 'login.deactivated' };

function pinInput(app, id = 'pin') {
  return h('input', { id, type: 'password', inputmode: 'numeric', pattern: '[0-9]{4}', maxlength: '4', autocomplete: 'current-password', required: true, class: 'pin', 'aria-label': app.t('login.pin') });
}

function brandHead(app) {
  return h('div', { class: 'login-brand' },
    h('img', { src: 'assets/tupande-by-oaf-horizontal.png', alt: 'Tupande by One Acre Fund', width: '900', height: '267', class: 'logo' }));
}

export async function loginScreen(app) {
  const phone = h('input', { id: 'phone', type: 'tel', inputmode: 'tel', autocomplete: 'tel', required: true, placeholder: '07XX XXX XXX' });
  const pin = pinInput(app);
  const code = h('input', { id: 'code', type: 'text', inputmode: 'numeric', maxlength: '8', autocomplete: 'one-time-code' });
  const codeField = field(app.t('login.code'), code, app.t('login.code_hint'));
  codeField.hidden = true;
  const err = h('p', { class: 'form-err', role: 'alert' });
  const submit = h('button', { class: 'btn btn-green btn-block', type: 'submit' }, app.t('login.submit'));
  let needCode = false;
  const form = h('form', { class: 'login-card', novalidate: true, onSubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!/^\d{4}$/.test(pin.value)) { err.textContent = app.t('login.err.pin_format'); pin.focus(); return; }
    submit.disabled = true; submit.textContent = app.t('common.wait');
    const r = needCode ? await app.session.activate(phone.value, pin.value, code.value) : await app.session.login(phone.value, pin.value);
    submit.disabled = false; submit.textContent = app.t(needCode ? 'login.activate' : 'login.submit');
    if (r.ok) { pin.value = ''; return app.startSession(); }
    if (r.error === 'activation_required') {
      needCode = true; codeField.hidden = false; code.focus();
      submit.textContent = app.t('login.activate');
      err.textContent = app.t('login.need_code');
      return;
    }
    err.textContent = app.t(ERR[r.error] || 'login.err.auth');
    pin.value = '';
  } },
    field(app.t('login.phone'), phone),
    field(app.t('login.pin'), pin),
    codeField,
    err, submit,
    h('p', { class: 'forgot' }, icon('info'), app.t('login.forgot')));

  return h('div', { class: 'login' },
    brandHead(app),
    h('section', { class: 'poster login-poster' },
      h('div', { class: 'wrap' },
        h('span', { class: 'kicker' }, app.t('login.kicker')),
        h('h1', {}, app.t('login.title_a'), ' ', arc(app.t('login.title_b'))),
        h('p', { class: 'lede' }, app.t('login.lede')))),
    h('div', { class: 'wrap narrow' }, form, demoLink(app)));
}

function demoLink(app) {
  if (!app.flagDefaults.demo_controls) return null;
  return h('p', { class: 'demo-link' }, h('a', { href: '#/demo' }, icon('gear'), app.t('demo.open')));
}

export async function lockScreen(app) {
  const pin = pinInput(app, 'unlock-pin');
  const err = h('p', { class: 'form-err', role: 'alert' });
  const form = h('form', { class: 'login-card', onSubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    const r = await app.session.unlock(pin.value);
    pin.value = '';
    if (r.ok) return app.startSession();
    if (r.error === 'deactivated') { toast(app.t('login.deactivated'), 'warn'); return app.rerender(); }
    err.textContent = app.t(r.error === 'locked' ? 'lock.locked' : 'login.err.auth');
    if (r.error === 'locked') { await app.session.wipe(); setTimeout(() => app.rerender(), 2500); }
  } },
    h('div', { class: 'lock-icon' }, icon('lock', 'ic big')),
    h('h2', {}, app.t('lock.title')),
    h('p', {}, app.t('lock.text')),
    field(app.t('login.pin'), pin),
    err,
    h('button', { class: 'btn btn-green btn-block', type: 'submit' }, app.t('lock.unlock')),
    h('p', { class: 'forgot' }, icon('info'), app.t('login.forgot')),
    h('button', { type: 'button', class: 'btn-link', onClick: async () => { await app.session.wipe(); app.rerender(); } }, app.t('lock.other')));
  return h('div', { class: 'login' }, brandHead(app), h('div', { class: 'wrap narrow' }, form, demoLink(app)));
}

export async function consentScreen(app) {
  const data = h('input', { type: 'checkbox', id: 'c-data', required: true });
  const photos = h('input', { type: 'checkbox', id: 'c-photos', checked: true });
  const loc = h('input', { type: 'checkbox', id: 'c-loc' });
  const err = h('p', { class: 'form-err', role: 'alert' });
  const row = (input, title, text) => h('label', { class: 'check', for: input.id }, input, h('span', {}, h('b', {}, title), h('small', {}, text)));
  return h('div', { class: 'wrap narrow pad' },
    h('form', { class: 'card consent', onSubmit: (e) => {
      e.preventDefault();
      if (!data.checked) { err.textContent = app.t('consent.need_data'); return; }
      app.saveConsent({ data: true, photos: photos.checked, location: loc.checked });
    } },
      h('h2', {}, app.t('consent.title')),
      h('p', {}, app.t('consent.intro')),
      h('ul', { class: 'ticks' }, ['consent.p1', 'consent.p2', 'consent.p3', 'consent.p4'].map(k => h('li', {}, icon('tick'), app.t(k)))),
      row(data, app.t('consent.data'), app.t('consent.data_text')),
      row(photos, app.t('consent.photos'), app.t('consent.photos_text')),
      row(loc, app.t('consent.location'), app.t('consent.location_text')),
      err,
      h('button', { class: 'btn btn-green btn-block', type: 'submit' }, app.t('consent.agree')),
      h('p', { class: 'hint' }, app.t('consent.change_later'))));
}

// ---------------- Welcome and priorities ----------------
const pendingCompletions = (app) => {
  const m = new Map();
  for (const e of app.cache.outbox || []) if (e.type === 'completion' && !e.failed) m.set(e.payload.itemId, e.payload.status);
  return m;
};

export function planItems(app) {
  const plan = app.cache.plan;
  if (!plan) return [];
  const pend = pendingCompletions(app);
  let items = plan.items.map(i => ({ ...i, status: pend.get(i.id) || i.status, pending: pend.has(i.id) }));
  if (app.cfg.PRIORITIES_PER_WEEK) items = items.slice(0, app.cfg.PRIORITIES_PER_WEEK); // AC2.5
  return items;
}

function weekLabel(app, week) {
  const s = weekStartOf(week), e = addDays(s, 6);
  return app.t('home.week', { from: app.i18n.date(s, { day: 'numeric', month: 'short', timeZone: 'UTC' }), to: app.i18n.date(e, { day: 'numeric', month: 'short', timeZone: 'UTC' }) });
}

function memberNames(app, ids) {
  const all = app.cache.members?.members || [];
  if (ids.length && ids.length === all.length) return app.t('home.all_members');
  const names = ids.map(id => all.find(m => m.id === id)?.name).filter(Boolean);
  if (!names.length) return app.t('home.no_farmers');
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} ${app.t('home.and_more', { n: names.length - 3 })}` : names.join(', ');
}

export async function welcomeScreen(app) {
  const p = app.session.profile || {};
  const plan = app.cache.plan;
  const items = planItems(app);
  const m = completionMeasure(items, items.filter(i => i.status !== 'open').map(i => ({ itemId: i.id, status: i.status, at: '' })), app.cfg.PARTLY_DONE_CREDIT);
  const doneCount = items.filter(i => i.status === 'done').length;
  const st = app.cache.syncStatus || {};
  const first = (p.name || '').split(' ')[0];

  const syncLine = !plan
    ? h('p', { class: 'warn-box' }, icon('sync'), app.t(app.online() ? 'home.loading' : 'home.never_synced'))
    : st.stale || !app.online()
      ? h('p', { class: 'warn-box' }, icon('alert'), app.t('home.stale', { time: st.lastPull ? `${app.i18n.date(st.lastPull)} ${app.i18n.time(st.lastPull)}` : '—' }))
      : h('p', { class: 'updated' }, icon('sync'), app.t('home.updated', { time: app.i18n.time(st.lastPull) }));

  const list = h('ol', { class: 'sheet-list' }, items.map(it => h('li', { class: `pl st-${it.status}` },
    h('button', { type: 'button', class: 'pl-btn', onClick: () => markSheet(app, it, plan.week) },
      h('span', { class: `tick-badge st-${it.status}` }, icon(it.status === 'done' ? 'tick' : it.status === 'partly_done' ? 'half' : it.status === 'not_done' ? 'x' : 'circle')),
      h('span', { class: 'pl-main' },
        h('span', { class: 'tag' }, app.t('home.from_ta')),
        h('b', { class: 'pl-task' }, app.pick(it.task)),
        h('span', { class: 'pl-meta' }, icon('people', 'ic sm'), memberNames(app, it.farmerIds)),
        h('span', { class: 'pl-meta' }, icon('calendar', 'ic sm'), app.t('home.due', { date: app.i18n.date(it.due, { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' }) }))),
      h('span', { class: 'pl-side' }, h('span', { class: `chip st-${it.status}` }, app.t(`task.${it.status}`)), it.pending ? h('small', { class: 'pending' }, app.t('sync.not_sent')) : null)))));

  const tile = (route, ic, key, sub) => h('a', { class: `tile t-${route}`, href: `#/${route}` }, h('span', { class: 'tile-ic' }, icon(ic)), h('b', {}, app.t(key)), h('small', {}, sub));
  const members = app.cache.members?.members || [];
  const threads = app.cache.threads || [];
  const unread = threads.filter(t => t.status === 'answered').length;

  return h('div', { class: 'home' },
    h('section', { class: 'poster' },
      h('div', { class: 'wrap' },
        h('span', { class: 'kicker' }, plan ? weekLabel(app, plan.week) : app.t('home.this_week')),
        h('h1', {}, app.t('home.greeting', { name: first })),
        h('p', { class: 'lede' }, app.t('home.lede_a'), ' ', arc(app.t('home.lede_b'))),
        plan ? h('div', { class: 'po-progress' },
          progressBar(m.share, app.t('home.progress_label')),
          h('span', { class: 'num' }, app.t('home.progress', { done: doneCount, total: items.length, pct: Math.round(m.share * 100) }))) : null),
      h('svg', { class: 'leaf-bg', viewBox: '0 0 100 100', 'aria-hidden': 'true', html: '<path d="M20 85 C20 40 50 15 88 12 C85 50 60 80 20 85 Z M20 85 L70 35"/>' })),
    h('div', { class: 'wrap home-grid' },
      h('section', { class: 'sec prio' },
        h('div', { class: 'sh' }, h('h2', {}, app.t('home.priorities')), syncLine),
        items.length ? list : plan ? h('p', { class: 'empty-line' }, app.t('home.no_items')) : null,
        h('div', { class: 'row-actions' },
          h('a', { class: 'btn btn-yellow', href: '#/reports/new' }, icon('send'), app.t('home.report')),
          h('a', { class: 'btn btn-quiet', href: '#/reports' }, icon('chat'), app.t('home.my_reports'), unread ? h('span', { class: 'count' }, String(unread)) : null))),
      h('section', { class: 'sec tiles' },
        h('h2', { class: 'sr-only' }, app.t('home.tiles')),
        tile('members', 'people', 'nav.members', app.t('home.tile_members', { n: members.length })),
        tile('yield', 'chart', 'nav.yield', app.t('home.tile_yield')),
        tile('msaidizi', 'chat', 'nav.msaidizi', app.flags().ai_advice_enabled ? app.t('home.tile_msaidizi') : app.t('msaidizi.soon_short')),
        tile('trainings', 'book', 'nav.trainings', app.t('home.tile_trainings')))));
}

/** Mark a priority done / partly / not done, by tap or by voice (AC8.1). */
function markSheet(app, item, week) {
  const rule = evidenceFor(item.taskType, app.rules.taskTypes);
  let status = item.status === 'open' ? null : item.status;
  const opts = ['done', 'partly_done', 'not_done'].map(s => h('button', { type: 'button', class: `opt st-${s}`, 'aria-pressed': String(status === s), onClick: () => choose(s) },
    icon(s === 'done' ? 'tick' : s === 'partly_done' ? 'half' : 'x'), h('span', {}, app.t(`task.${s}`))));
  const choose = (s) => { status = s; opts.forEach((b, i) => b.setAttribute('aria-pressed', String(['done', 'partly_done', 'not_done'][i] === s))); err.textContent = ''; };
  const err = h('p', { class: 'form-err', role: 'alert' });
  const voiceMsg = h('p', { class: 'voice-msg', 'aria-live': 'polite' });
  const words = {};
  for (const s of ['done', 'partly_done', 'not_done']) words[s] = app.i18n.all(`voice.words.${s}`).join(',').split(',').map(w => w.trim()).filter(Boolean);
  const sayBtn = h('button', { type: 'button', class: 'btn btn-quiet' }, icon('mic'), app.t('task.say'));
  sayBtn.addEventListener('click', () => {
    if (!app.speech.isAvailable()) { voiceMsg.textContent = app.t('voice.unavailable_tap'); return; }
    voiceMsg.textContent = app.t('voice.listening');
    const rec = app.speech.start({
      lang: app.i18n.lang,
      onFinal: (t) => {
        rec?.stop();
        const s = parseStatusUtterance(t, words);
        if (s) { choose(s); voiceMsg.textContent = app.t('task.heard', { text: t, status: app.t(`task.${s}`) }); }
        else voiceMsg.textContent = app.t('task.not_understood', { text: t });
      },
      onError: () => { voiceMsg.textContent = app.t('voice.unavailable_tap'); },
    });
  });
  const note = voiceField(app, { label: app.t(rule === 'note' || rule === 'photo_or_note' ? 'task.note_req' : 'task.note'), rows: 2, keepAudio: false });
  const photo = photoPicker(app, { max: 1, label: app.t(rule === 'photo' || rule === 'photo_or_note' ? 'task.photo_req' : 'task.photo') });
  const close = sheet(app, {
    title: app.pick(item.task),
    body: h('div', { class: 'mark' },
      h('p', { class: 'tag' }, app.t('home.from_ta')),
      rule !== 'none' ? h('p', { class: 'info-box' }, icon('info'), app.t(`evidence.${rule}`)) : null,
      h('div', { class: 'opts' }, opts),
      h('div', { class: 'say' }, sayBtn, voiceMsg),
      note.el, photo.el, err),
    actions: [
      h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => close() }, app.t('common.cancel')),
      h('button', { type: 'button', class: 'btn btn-green', onClick: async () => {
        if (!status) { err.textContent = app.t('task.choose'); return; }
        const payload = { itemId: item.id, week, status, note: note.value.trim(), photo: photo.photos[0] || null };
        if (!evidenceSatisfied(rule, status, payload)) { err.textContent = app.t(`evidence.${rule}`); return; }
        close();
        await app.enqueue('completion', payload, 'task.saved');
        await app.loadCache(); app.rerender();
      } }, app.t('common.save')),
    ],
  });
}
