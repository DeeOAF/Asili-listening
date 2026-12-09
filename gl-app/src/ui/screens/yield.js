// Quick yield estimate (AC-Y1..Y6). Always labelled "Estimate". Factors come from config.
import { h, icon } from '../dom.js';
import { sheet, seg, field, select, emptyState } from '../components.js';
import { estimate, groupEstimate, compareActuals } from '../../core/yieldcalc.js';

let state = { crop: null, view: 'total' };

function overrides(app) {
  const o = {};
  for (const i of app.cache.yield?.inputs || []) o[`${i.memberId}:${i.crop}`] = i;
  for (const e of app.cache.outbox || []) if (e.type === 'yield_input' && !e.failed) o[`${e.payload.memberId}:${e.payload.crop}`] = e.payload;
  return o;
}
function actuals(app, memberId, crop) {
  const list = [...(app.cache.yield?.actuals || []), ...(app.cache.outbox || []).filter(e => e.type === 'yield_actual' && !e.failed).map(e => ({ ...e.payload, at: e.createdAt, pending: true }))];
  return list.filter(a => a.memberId === memberId && a.crop === crop);
}

export async function yieldScreen(app) {
  const table = app.rules.yieldFactors;
  const members = app.cache.members?.members || [];
  const region = app.session.profile?.region;
  const crops = Object.keys(table.crops);
  if (!state.crop) state.crop = crops.find(c => members.some(m => m.crops.some(p => p.crop === c))) || crops[0];
  const g = groupEstimate(table, members, state.crop, region, overrides(app));
  const unit = app.t(`unit.${g.unit}`);
  const perAcre = state.view === 'per_acre';
  const fmt = (v) => app.i18n.num(v, v < 10 ? 1 : 0);
  const main = perAcre ? g.perAcre : g.total;
  const lo = perAcre ? (g.acres ? g.low / g.acres : 0) : g.low;
  const hi = perAcre ? (g.acres ? g.high / g.acres : 0) : g.high;
  const max = Math.max(1, ...g.rows.map(r => (perAcre ? r.perAcre : r.total)));
  const fictional = /FICTIONAL/.test(table._label || '');
  const harvests = table.crops[state.crop].harvests;

  const cropSwitch = h('div', { class: 'chips scroll', role: 'tablist', 'aria-label': app.t('yield.crop') },
    crops.map(c => h('button', { type: 'button', role: 'tab', class: 'chip-btn', 'aria-selected': String(c === state.crop), onClick: () => { state.crop = c; app.rerender(); } }, app.t(`crop.${c}`))));

  return h('div', { class: 'yield' },
    h('section', { class: 'band' }, h('div', { class: 'wrap' },
      h('div', { class: 'band-top' }, h('span', { class: 'estimate-label' }, icon('info', 'ic sm'), app.t('yield.estimate')), fictional ? h('span', { class: 'chip fixture' }, app.t('yield.fixture')) : null),
      cropSwitch,
      h('div', { class: 'big-figure' },
        h('small', {}, app.t(perAcre ? 'yield.group_per_acre' : 'yield.group_total', { crop: app.t(`crop.${state.crop}`) })),
        h('b', { class: 'num' }, g.rows.length ? fmt(main) : '—', ' ', h('span', { class: 'unit' }, unit)),
        g.rows.length ? h('span', { class: 'range num' }, app.t('yield.range', { low: fmt(lo), high: fmt(hi), unit })) : null,
        harvests > 1 ? h('span', { class: 'range' }, app.t('yield.harvests', { n: harvests })) : null),
      seg([['total', app.t('yield.total')], ['per_acre', app.t('yield.per_acre')]], state.view, (v) => { state.view = v; app.rerender(); }, app.t('yield.view')))),
    h('div', { class: 'wrap' },
      h('p', { class: 'info-box' }, icon('info'), app.t('yield.disclaimer')),
      g.rows.length ? h('ol', { class: 'ranked' }, g.rows.map((r, i) => h('li', {},
        h('button', { type: 'button', onClick: () => memberYieldSheet(app, r.member, state.crop) },
          h('span', { class: 'rank num' }, String(i + 1)),
          h('span', { class: 'rk-main' },
            h('b', {}, r.member.name),
            h('small', { class: 'muted' }, `${r.variety || app.t('yield.variety_unknown')} · ${app.t('yield.acres_n', { n: app.i18n.num(r.acres, 2) })}`),
            h('span', { class: 'rk-bar' }, h('span', { style: { width: `${((perAcre ? r.perAcre : r.total) / max) * 100}%` } }))),
          h('span', { class: 'rk-val num' }, fmt(perAcre ? r.perAcre : r.total), h('small', {}, unit)))))) :
        emptyState(app.t('yield.no_members', { crop: app.t(`crop.${state.crop}`) })),
      h('p', { class: 'hint pad-b' }, app.t('yield.factor_version', { v: table.version }))));
}

function memberYieldSheet(app, m, crop) {
  const table = app.rules.yieldFactors;
  const c = table.crops[crop];
  const plot = m.crops.find(p => p.crop === crop) || {};
  const o = overrides(app)[`${m.id}:${crop}`] || {};
  const varieties = [['', app.t('yield.variety_unknown')], ...new Set([...Object.keys(c.varieties || {}), ...Object.values(c.regions || {}).flatMap(r => Object.keys(r.varieties || {})), plot.variety].filter(Boolean))].map(v => (Array.isArray(v) ? v : [v, v]));
  const variety = select(varieties, o.variety ?? plot.variety ?? '');
  const acresIn = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '0.25', value: String(o.acres ?? plot.acres ?? '') });
  const out = h('div', { class: 'est-out', 'aria-live': 'polite' });
  const unit = app.t(`unit.${c.unit}`);
  const region = app.session.profile?.region;
  const calc = () => estimate(table, { crop, region, variety: variety.value, acres: Number(acresIn.value) });
  const draw = () => {
    const e = calc();
    out.replaceChildren(e ? h('div', {}, h('span', { class: 'estimate-label' }, app.t('yield.estimate')),
      h('b', { class: 'num' }, `${app.i18n.num(e.total, 1)} ${unit}`),
      h('small', { class: 'num' }, app.t('yield.range', { low: app.i18n.num(e.low, 1), high: app.i18n.num(e.high, 1), unit }))) : h('p', { class: 'hint' }, app.t('yield.need_acres')));
  };
  variety.addEventListener('change', draw); acresIn.addEventListener('input', draw);
  draw();

  const est = calc();
  const acts = actuals(app, m.id, crop);
  const cmp = compareActuals(est, acts);
  const harvestRows = (est?.harvests || [{ n: 1, estimate: 0 }]).map(hv => {
    const latest = acts.filter(a => a.harvest === hv.n).sort((a, b) => String(a.at).localeCompare(String(b.at))).at(-1);
    const input = h('input', { type: 'number', inputmode: 'decimal', min: '0', step: '1', 'aria-label': app.t('yield.actual_n', { n: hv.n }), placeholder: unit });
    return h('div', { class: 'harvest' },
      h('span', {}, h('b', {}, app.t('yield.harvest_n', { n: hv.n })), h('small', { class: 'muted num' }, app.t('yield.est_short', { v: app.i18n.num(hv.estimate, 1), unit }))),
      latest ? h('span', { class: 'num' }, `${app.i18n.num(latest.amount, 1)} ${unit}`, h('small', { class: 'muted' }, ` · ${app.t(latest.recordedBy === 'ta' ? 'yield.by_ta' : 'yield.by_gl')}${latest.pending ? ' · ' + app.t('sync.not_sent') : ''}`)) : null,
      h('span', { class: 'inline-form' }, input, h('button', { type: 'button', class: 'btn btn-quiet btn-sm', onClick: async () => {
        if (!(Number(input.value) >= 0) || input.value === '') return input.focus();
        await app.enqueue('yield_actual', { memberId: m.id, crop, harvest: hv.n, amount: Number(input.value), unit: c.unit });
        await app.loadCache(); close(); memberYieldSheet(app, m, crop);
      } }, app.t('yield.record'))));
  });

  const close = sheet(app, {
    title: `${m.name} · ${app.t(`crop.${crop}`)}`,
    body: h('div', { class: 'yield-detail' },
      h('div', { class: 'two' }, field(app.t('yield.variety'), variety), field(app.t('yield.acres'), acresIn)),
      out,
      h('button', { type: 'button', class: 'btn btn-green btn-block', onClick: async () => {
        const e = calc();
        await app.enqueue('yield_input', { memberId: m.id, crop, variety: variety.value, acres: Number(acresIn.value) });
        if (e) await app.sync.enqueue('yield_estimate', { memberId: m.id, crop, variety: variety.value, acres: e.acres, total: e.total, low: e.low, high: e.high, harvests: e.harvests, unit: e.unit, factorVersion: e.factorVersion });
        await app.loadCache(); close(); app.rerender();
      } }, app.t('yield.save_inputs')),
      h('h3', { class: 'mt' }, app.t('yield.actuals')),
      h('p', { class: 'hint' }, app.t(c.harvests > 1 ? 'yield.actuals_multi' : 'yield.actuals_hint', { n: c.harvests })),
      harvestRows,
      acts.length && est ? h('p', { class: 'info-box' }, app.t('yield.compare', { actual: app.i18n.num(cmp.actualTotal, 1), est: app.i18n.num(est.total, 1), unit, n: cmp.harvestsRecorded, of: est.harvests.length })) : null),
  });
}
