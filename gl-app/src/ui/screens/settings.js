// Settings (language, sync, data usage, consent, lock) and the demo controls page, which stands in
// for the admin interface (section 3) and the TA side of the queue while those are mocks.
import { h, icon } from '../dom.js';
import { seg, toast, confirmSheet, field, select } from '../components.js';

export async function settingsScreen(app) {
  const st = await app.sync.status();
  const usage = (await app.store.get('usage')) || { total: 0, syncs: [] };
  const failed = (app.cache.outbox || []).filter(e => e.failed);
  const c = app.consent() || {};
  const kb = (b) => app.i18n.num(b / 1024, 1);
  const toggle = (key, label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!c[key], onChange: (e) => app.saveConsent({ data: true, photos: c.photos, location: c.location, [key]: e.target.checked }) }), h('span', {}, h('b', {}, label)));
  return h('div', { class: 'wrap pad settings' },
    h('section', { class: 'card' },
      h('h2', {}, app.t('settings.language')),
      seg([['sw', 'Kiswahili'], ['en', 'English']], app.i18n.lang, (v) => app.setLang(v), app.t('settings.language'))),
    h('section', { class: 'card' },
      h('h2', {}, app.t('settings.sync')),
      h('dl', { class: 'kvs' },
        h('div', { class: 'kv' }, h('dt', {}, app.t('settings.network')), h('dd', {}, app.t(app.online() ? 'settings.online' : 'settings.offline'))),
        h('div', { class: 'kv' }, h('dt', {}, app.t('settings.last_sync')), h('dd', { class: 'num' }, st.lastPull ? `${app.i18n.date(st.lastPull)} ${app.i18n.time(st.lastPull)}` : '—')),
        h('div', { class: 'kv' }, h('dt', {}, app.t('settings.waiting')), h('dd', { class: 'num' }, String(st.pending))),
        h('div', { class: 'kv' }, h('dt', {}, app.t('settings.data_used')), h('dd', { class: 'num' }, `${kb(usage.total)} KB`))),
      failed.length ? h('div', { class: 'warn-box col' }, h('b', {}, app.t('settings.failed', { n: failed.length })),
        h('ul', {}, failed.map(e => h('li', {}, `${app.t(`event.${e.type}`)} · ${app.t(`error.${e.failed}`)}`))),
        h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: async () => { await app.store.update('outbox', [], q => q.filter(x => !x.failed)); await app.loadCache(); app.rerender(); } }, app.t('settings.clear_failed'))) : null,
      h('button', { type: 'button', class: 'btn btn-green', onClick: async () => {
        if (!app.online()) return toast(app.t('sync.offline_now'), 'warn');
        const r = await app.sync.syncAll(); await app.loadCache();
        toast(app.t(r.ok ? 'sync.done' : 'sync.failed'), r.ok ? 'ok' : 'warn'); app.rerender();
      } }, icon('sync'), app.t('settings.sync_now')),
      usage.syncs.length ? h('details', {}, h('summary', {}, app.t('settings.usage_detail')),
        h('ul', { class: 'usage num' }, usage.syncs.slice(-10).reverse().map(s => h('li', {}, `${app.i18n.date(s.at)} ${app.i18n.time(s.at)} · ${app.t(`settings.kind.${s.kind}`)} · ${kb(s.bytes)} KB`)))) : null),
    h('section', { class: 'card' },
      h('h2', {}, app.t('consent.title')),
      h('p', { class: 'hint' }, app.t('consent.change_later')),
      toggle('photos', app.t('consent.photos')), toggle('location', app.t('consent.location'))),
    h('section', { class: 'card' },
      h('h2', {}, app.t('settings.account')),
      h('p', {}, `${app.session.profile?.name || ''} · ${app.session.profile?.groupName || ''}`),
      h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => app.logoutLock() }, icon('lock'), app.t('settings.lock')),
        h('button', { type: 'button', class: 'btn btn-danger', onClick: async () => {
          const ok = await confirmSheet(app, { title: app.t('settings.switch'), text: app.t(st.pending ? 'settings.switch_warn_pending' : 'settings.switch_warn', { n: st.pending }), yes: app.t('settings.switch'), danger: true });
          if (ok) app.switchAccount();
        } }, app.t('settings.switch')))),
    app.flagDefaults.demo_controls ? h('p', { class: 'demo-link' }, h('a', { href: '#/demo' }, icon('gear'), app.t('demo.open'))) : null,
    h('p', { class: 'hint center' }, app.t('settings.about', { mode: app.t(`settings.mode.${app.mode}`) })));
}

// ---------------- Demo controls ----------------
export async function demoScreen(app) {
  if (!app.flagDefaults.demo_controls) return h('div', { class: 'wrap pad' }, h('p', {}, app.t('demo.off')));
  const wrap = h('div', { class: 'wrap pad demo' });
  const admin = (op, p = {}) => app.api.call(op, p, { admin: true }).then(r => r.data);
  const keyIn = h('input', { type: 'password', value: app.api.adminKey || '', placeholder: 'ADMIN_KEY' });
  const draw = async () => {
    const blocks = [h('p', { class: 'warn-box' }, icon('alert'), app.t('demo.banner'))];
    if (app.mode === 'http') blocks.push(h('div', { class: 'card' }, field(app.t('demo.admin_key'), keyIn), h('button', { class: 'btn btn-quiet btn-sm', type: 'button', onClick: () => { app.api.adminKey = keyIn.value; draw(); } }, app.t('common.save'))));
    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.network')),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: app.demo.offline, onChange: (e) => { app.setDemoOffline(e.target.checked); toast(app.t(e.target.checked ? 'demo.now_offline' : 'demo.now_online')); } }), h('span', {}, h('b', {}, app.t('demo.simulate_offline')), h('small', {}, app.t('demo.simulate_offline_text'))))));
    if (!app.api.adminKey) { wrap.replaceChildren(...blocks); return; }
    let gls, flags, queue, mel, audit;
    try {
      [gls, queue, mel, audit, flags] = await Promise.all([admin('admin.list'), admin('ta.queue', {}), admin('mel.completion', {}), admin('admin.audit', { limit: 15 }), admin('admin.flags')]);
    } catch (err) { blocks.push(h('p', { class: 'form-err' }, app.t('demo.need_key'))); wrap.replaceChildren(...blocks); return; }
    const pins = app.mode === 'local' ? Object.fromEntries((await fetch('fixtures/register.json').then(r => r.json())).gls.map(g => [g.id, g.pin])) : {};
    const act = async (op, p, msg) => { try { const r = await admin(op, p); toast(msg || app.t('demo.done')); return r; } catch (e) { toast(app.t(`error.${e.code}`), 'warn'); } finally { draw(); } };

    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.accounts')), h('p', { class: 'hint' }, app.t('demo.accounts_text')),
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, ['demo.gl', 'login.phone', 'login.pin', 'demo.status', 'login.code', ''].map(k => h('th', {}, k ? app.t(k) : '')))),
        h('tbody', {}, gls.map(g => h('tr', {},
          h('td', {}, h('b', {}, g.name), h('br'), h('small', { class: 'muted' }, `${g.id} · ${g.taId}`)),
          h('td', { class: 'num' }, g.phone), h('td', { class: 'num' }, pins[g.id] || '••••'),
          h('td', {}, app.t(`demo.st.${g.status}`), g.locked ? h('span', { class: 'chip st-needs_visit' }, app.t('demo.locked')) : null),
          h('td', { class: 'num' }, g.activationCode || (g.devices ? app.t('demo.devices_n', { n: g.devices }) : '—')),
          h('td', { class: 'acts' },
            g.locked ? h('button', { class: 'btn btn-quiet btn-sm', onClick: () => act('admin.unlock', { glId: g.id }) }, app.t('demo.unlock')) : null,
            h('button', { class: 'btn btn-quiet btn-sm', onClick: () => { const p = prompt(app.t('demo.new_pin')); if (p) act('admin.resetPin', { glId: g.id, newPin: p }); } }, app.t('demo.reset_pin')),
            h('button', { class: 'btn btn-quiet btn-sm', onClick: () => act('admin.issueActivation', { glId: g.id }) }, app.t('demo.new_code')),
            g.status === 'active' ? h('button', { class: 'btn btn-danger btn-sm', onClick: () => act('admin.deactivate', { glId: g.id }) }, app.t('demo.deactivate'))
              : h('button', { class: 'btn btn-quiet btn-sm', onClick: () => act('admin.reactivate', { glId: g.id }) }, app.t('demo.reactivate'))))))))));

    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.flags')),
      Object.entries(flags || {}).map(([k, v]) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: v, onChange: (e) => act('admin.setFlag', { flag: k, value: e.target.checked }, app.t('demo.flag_set')) }), h('span', {}, h('b', { class: 'mono' }, k), h('small', {}, app.t(`flag.${k}`))))),
      h('p', { class: 'hint' }, app.t('demo.flags_text'))));

    const glSel = select(gls.map(g => [g.id, `${g.name} (${g.id})`]), gls[0]?.id);
    const task = h('input', { type: 'text', placeholder: app.t('demo.task_ph') });
    const ttype = select(Object.keys(app.rules.taskTypes.types).map(t => [t, t]), 'farm_visit');
    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.ta_console')), h('p', { class: 'hint' }, app.t('demo.ta_text')),
      h('h3', {}, app.t('demo.threads')),
      queue.threads.length ? h('ul', { class: 'qlist' }, queue.threads.map(t => {
        const reply = h('input', { type: 'text', placeholder: app.t('demo.reply_ph') });
        return h('li', {}, h('div', {}, h('span', { class: `chip rs-${t.status}` }, app.t(`reports.status.${t.status}`)), ' ', h('b', {}, `${t.glId} · ${app.t(`reports.type.${t.type}`)}`), h('p', {}, t.text), t.replies.map(r => h('p', { class: 'muted' }, '↳ ', r.text))),
          h('div', { class: 'inline-form' },
            t.status === 'sent' ? h('button', { class: 'btn btn-quiet btn-sm', onClick: () => act('ta.seen', { threadId: t.threadId }) }, app.t('demo.mark_seen')) : null,
            reply, h('button', { class: 'btn btn-green btn-sm', onClick: () => reply.value.trim() && act('ta.reply', { threadId: t.threadId, text: reply.value }) }, app.t('demo.reply'))));
      })) : h('p', { class: 'muted' }, app.t('demo.no_threads')),
      h('h3', {}, app.t('demo.cases')),
      queue.cases.length ? h('ul', { class: 'qlist' }, queue.cases.map(c => h('li', {}, h('b', {}, `${c.glId} · ${app.t(`crop.${c.crop}`)} · ${c.area}`), h('p', { class: 'muted' }, `${c.result?.status} · ${c.contentVersion} · ${app.t('demo.action')}: ${c.action || '—'}`)))) : h('p', { class: 'muted' }, app.t('demo.no_cases')),
      h('h3', {}, app.t('demo.add_priority')),
      h('div', { class: 'two' }, field(app.t('demo.gl'), glSel), field(app.t('demo.task_type'), ttype)), field(app.t('demo.task'), task),
      h('button', { class: 'btn btn-green btn-sm', onClick: () => task.value.trim() && act('ta.addPlanItem', { glId: glSel.value, item: { task: task.value.trim(), taskType: ttype.value, weight: 2, dueDay: 4 } }, app.t('demo.priority_added')) }, app.t('demo.add_priority'))));

    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.mel')),
      h('p', {}, app.t('demo.mel_overall', { pct: Math.round(mel.overall * 100), target: Math.round(mel.target * 100), week: mel.week })),
      h('div', { class: 'table-wrap' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, app.t('demo.gl')), h('th', {}, 'Arm'), h('th', {}, app.t('demo.items')), h('th', {}, '%'))),
        h('tbody', {}, mel.rows.map(r => h('tr', {}, h('td', {}, r.glId), h('td', {}, r.arm), h('td', { class: 'num' }, String(r.items)), h('td', { class: 'num' }, `${Math.round(r.share * 100)}%`)))))),
      h('button', { class: 'btn btn-quiet btn-sm', onClick: async () => {
        const data = await admin('mel.export');
        const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })), download: `gl-app-mel-export-${data.generatedAt.slice(0, 10)}.json` }); a.click();
      } }, icon('download'), app.t('demo.export'))));

    blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.audit')),
      h('ul', { class: 'audit mono' }, audit.map(a => h('li', {}, `${a.at.slice(5, 16).replace('T', ' ')} ${a.actor} ${a.op}${a.target ? ' ' + a.target : ''}`)))));

    if (app.mode === 'local') blocks.push(h('section', { class: 'card' }, h('h2', {}, app.t('demo.reset')), h('p', { class: 'hint' }, app.t('demo.reset_text')),
      h('button', { class: 'btn btn-danger', onClick: async () => {
        if (!(await confirmSheet(app, { title: app.t('demo.reset'), text: app.t('demo.reset_text'), yes: app.t('demo.reset'), danger: true }))) return;
        localStorage.clear(); await app.session.kv.clear(); location.hash = ''; location.reload();
      } }, app.t('demo.reset'))));
    wrap.replaceChildren(...blocks);
  };
  await draw();
  return wrap;
}
