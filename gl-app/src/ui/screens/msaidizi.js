// Ask Msaidizi (FR7, April, behind ai_advice_enabled). Advice comes only from approved content,
// labelled with its version. With no approved answer the only action is "Send to TA" (NFR6).
import { h, icon } from '../dom.js';
import { voiceField, photoPicker, field, select, getGps, toast, emptyState } from '../components.js';
import { isUnlocked } from '../../core/rules.js';
import { randomId } from '../../core/crypto.js';

const CROPS = ['maize', 'beans', 'soyabean', 'sunflower', 'chia', 'groundnuts', 'chilli'];
let chat = [];

function comingSoon(app) {
  return h('div', { class: 'msaidizi' },
    h('section', { class: 'poster soon' }, h('div', { class: 'wrap' },
      h('span', { class: 'kicker' }, app.t('msaidizi.title')),
      h('h1', {}, app.t('msaidizi.soon_title')),
      h('p', { class: 'lede' }, app.t('msaidizi.soon_text')))),
    h('div', { class: 'wrap pad' },
      h('div', { class: 'card' },
        h('h2', {}, app.t('msaidizi.meanwhile')),
        h('p', {}, app.t('msaidizi.meanwhile_text')),
        h('a', { class: 'btn btn-yellow', href: '#/reports/new?type=question' }, icon('send'), app.t('msaidizi.escalate')))));
}

function speak(app, text) {
  if (!('speechSynthesis' in window)) return;
  const u = new SpeechSynthesisUtterance(text); u.lang = app.i18n.lang === 'sw' ? 'sw-KE' : 'en-KE';
  speechSynthesis.cancel(); speechSynthesis.speak(u);
}

/** The reply card: approved advice with its version, or "no approved answer" with Send to TA only. */
function adviceCard(app, res, { farmerPhone } = {}) {
  const actions = h('div', { class: 'row-actions' });
  const act = async (action) => {
    await app.enqueue('advice_action', { caseId: res.caseId, action }, action === 'send_to_ta' ? 'advice.sent_ta' : 'advice.shared');
    actions.replaceChildren(h('p', { class: 'ok-line' }, icon('tick'), app.t(action === 'send_to_ta' ? 'advice.sent_ta' : 'advice.shared')));
    if (action === 'share_with_farmer' && farmerPhone) {
      const body = [app.pick(res.advice.diagnosis), ...res.advice.steps.map(s => '- ' + app.pick(s))].join('\n');
      location.href = `sms:${farmerPhone}?body=${encodeURIComponent(body)}`;
    }
  };
  if (res.status !== 'ok') {
    actions.append(h('button', { type: 'button', class: 'btn btn-yellow', onClick: () => act('send_to_ta') }, icon('send'), app.t('advice.send_ta')));
    return h('div', { class: 'bubble bot no-answer' }, h('b', {}, app.t('advice.no_answer')), h('p', {}, app.t('advice.no_answer_text')), actions);
  }
  const text = [app.pick(res.advice.diagnosis), ...res.advice.steps.map(s => app.pick(s))].join('. ');
  actions.append(
    h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => act('send_to_ta') }, icon('send'), app.t('advice.send_ta')),
    h('button', { type: 'button', class: 'btn btn-green', onClick: () => act('share_with_farmer') }, icon('people'), app.t('advice.share')));
  return h('div', { class: 'bubble bot' },
    h('span', { class: 'approved' }, icon('tick', 'ic sm'), app.t('advice.approved', { v: res.contentVersion })),
    h('b', {}, app.pick(res.advice.diagnosis)),
    h('ol', {}, res.advice.steps.map(s => h('li', {}, app.pick(s)))),
    app.flags().msaidizi_read_aloud ? h('button', { type: 'button', class: 'btn-link', onClick: () => speak(app, text) }, icon('sound'), app.t('advice.listen')) : null,
    h('p', { class: 'hint' }, app.t('advice.ta_sees')),
    actions);
}

export async function msaidiziScreen(app) {
  if (!app.flags().ai_advice_enabled) return comingSoon(app); // AC3.3, AC7.1
  if (!isUnlocked('msaidizi', app.cfg.unlock_rules, app.cache.tests || [])) return h('div', { class: 'wrap pad' }, emptyState(app.t('msaidizi.locked')));
  const log = h('div', { class: 'chat', 'aria-live': 'polite' });
  const draw = () => log.replaceChildren(...(chat.length ? chat.map(m => (m.node ? m.node : h('div', { class: 'bubble me' }, m.text, m.photo ? h('img', { src: m.photo, alt: '' }) : null))) : [h('p', { class: 'hint center' }, app.t('msaidizi.intro'))]));
  const input = voiceField(app, { label: app.t('msaidizi.ask'), rows: 2, keepAudio: false });
  const photo = photoPicker(app, { max: 1, label: app.t('msaidizi.photo') });
  const crop = select([['', app.t('msaidizi.crop_any')], ...CROPS.map(c => [c, app.t(`crop.${c}`)])], '');
  const send = async (text) => {
    text = (text ?? input.value).trim();
    if (!text && !photo.photos[0]) return input.textarea.focus();
    chat.push({ text, photo: photo.photos[0] }); input.value = '';
    const ph = photo.photos.splice(0); photo.el.querySelector('.thumbs').replaceChildren();
    photo.el.querySelector('button.btn').hidden = false;
    if (!app.online()) {
      chat.push({ node: h('div', { class: 'bubble bot' }, h('p', {}, app.t('advice.offline')), h('button', { type: 'button', class: 'btn btn-yellow', onClick: async (e) => {
        await app.enqueue('report', { clientId: randomId('r_'), type: 'question', crop: crop.value || null, text, photos: ph, gps: null }, 'reports.saved');
        e.target.replaceWith(h('p', { class: 'ok-line' }, icon('tick'), app.t('advice.sent_ta')));
      } }, icon('send'), app.t('advice.send_ta'))) });
      return draw();
    }
    const wait = { node: h('div', { class: 'bubble bot' }, app.t('common.wait')) };
    chat.push(wait); draw();
    try {
      const { data } = await app.api.call('advice.get', { crop: crop.value || null, area: app.session.profile?.region || '', photo: ph[0] || null, note: text });
      wait.node = adviceCard(app, data);
    } catch (err) {
      wait.node = h('div', { class: 'bubble bot' }, app.t(err.code === 'flag_off' ? 'msaidizi.soon_short' : 'advice.error'));
    }
    draw();
  };
  draw();
  return h('div', { class: 'msaidizi wrap' },
    h('div', { class: 'ms-top' },
      h('a', { class: 'btn btn-green', href: '#/msaidizi/problem' }, icon('leaf'), app.t('msaidizi.problem')),
      h('a', { class: 'btn btn-quiet', href: '#/reports/new?type=question' }, icon('send'), app.t('msaidizi.escalate'))),
    h('div', { class: 'chips' }, [1, 2, 3].map(n => h('button', { type: 'button', class: 'chip-btn', onClick: () => send(app.t(`msaidizi.suggest.${n}`)) }, app.t(`msaidizi.suggest.${n}`)))),
    log,
    h('form', { class: 'composer card', onSubmit: (e) => { e.preventDefault(); send(); } },
      field(app.t('msaidizi.crop'), crop), input.el, photo.el,
      h('button', { class: 'btn btn-green btn-block', type: 'submit' }, icon('send'), app.t('msaidizi.send'))));
}

/** Structured FR7 flow: crop -> area -> photo (+note) -> approved advice -> action. */
export async function adviceFlowScreen(app) {
  if (!app.flags().ai_advice_enabled) return comingSoon(app);
  const s = { step: 1, crop: null, area: '', gps: null, farmerId: '' };
  const body = h('div', { class: 'flow' });
  const steps = h('ol', { class: 'steps' });
  const members = app.cache.members?.members || [];
  const regionCrops = (app.cache.catalog?.crops || []).filter(c => c.inRegion).map(c => c.id);
  const ordered = [...CROPS].sort((a, b) => Number(regionCrops.includes(b)) - Number(regionCrops.includes(a)));
  const photo = photoPicker(app, { max: 1, label: app.t('advice.photo') });
  const note = voiceField(app, { label: app.t('advice.note'), rows: 3 });
  const drawSteps = () => steps.replaceChildren(...[1, 2, 3, 4].map(n => h('li', { class: n === s.step ? 'on' : n < s.step ? 'done' : '' }, h('b', { class: 'num' }, String(n)), app.t(`advice.step${n}`))));

  const step1 = () => {
    const sayMsg = h('p', { class: 'voice-msg', 'aria-live': 'polite' });
    const say = h('button', { type: 'button', class: 'btn btn-quiet' }, icon('mic'), app.t('advice.say_crop'));
    say.addEventListener('click', () => {
      if (!app.speech.isAvailable()) { sayMsg.textContent = app.t('voice.unavailable_tap'); return; }
      sayMsg.textContent = app.t('voice.listening');
      const rec = app.speech.start({ lang: app.i18n.lang, onFinal: (t) => {
        rec?.stop();
        const low = t.toLowerCase();
        const hit = CROPS.find(c => app.i18n.all(`crop.${c}`).some(n => low.includes(n.toLowerCase())));
        if (hit) { s.crop = hit; s.step = 2; draw(); } else sayMsg.textContent = app.t('task.not_understood', { text: t });
      }, onError: () => { sayMsg.textContent = app.t('voice.unavailable_tap'); } });
    });
    return [h('h2', {}, app.t('advice.q_crop')),
      h('div', { class: 'crop-grid' }, ordered.map(c => h('button', { type: 'button', class: 'crop-btn', 'aria-pressed': String(s.crop === c), onClick: () => { s.crop = c; s.step = 2; draw(); } }, h('b', {}, app.t(`crop.${c}`)), regionCrops.includes(c) ? h('small', {}, app.t('trainings.your_region')) : null))),
      h('div', { class: 'say' }, say, sayMsg)];
  };
  const step2 = () => {
    const area = h('input', { type: 'text', value: s.area, placeholder: app.t('advice.area_ph') });
    const gpsMsg = h('p', { class: 'hint', 'aria-live': 'polite' }, s.gps ? app.t('advice.gps_ok', { acc: s.gps.acc }) : '');
    const farmer = select([['', app.t('reports.no_farmer')], ...members.map(m => [m.id, m.name])], s.farmerId);
    return [h('h2', {}, app.t('advice.q_area')),
      app.consent()?.location ? h('button', { type: 'button', class: 'btn btn-quiet', onClick: async () => { gpsMsg.textContent = app.t('advice.gps_wait'); s.gps = await getGps(app); gpsMsg.textContent = s.gps ? app.t('advice.gps_ok', { acc: s.gps.acc }) : app.t('advice.gps_fail'); } }, icon('pin'), app.t('advice.use_gps')) : h('p', { class: 'hint' }, app.t('consent.location_off')),
      gpsMsg,
      field(app.t('advice.area'), area),
      field(app.t('advice.farmer'), farmer),
      nav(() => { s.area = area.value.trim(); s.farmerId = farmer.value; if (!s.area && !s.gps) { area.focus(); gpsMsg.textContent = app.t('advice.need_area'); return false; } return true; })];
  };
  const step3 = () => [h('h2', {}, app.t('advice.q_photo')), photo.el, note.el,
    nav(() => { if (!photo.photos[0]) { toast(app.t('advice.need_photo'), 'warn'); return false; } return true; }, app.t('advice.get'))];
  const step4 = () => {
    const out = h('div', { class: 'chat' }, h('div', { class: 'bubble bot' }, app.t('common.wait')));
    const area = s.gps ? `${s.area ? s.area + ' ' : ''}(${s.gps.lat}, ${s.gps.lng})` : s.area;
    const farmer = members.find(m => m.id === s.farmerId);
    (async () => {
      const text = note.value.trim();
      const audio = await note.audio();
      if (!app.online()) {
        out.replaceChildren(h('div', { class: 'bubble bot' }, h('p', {}, app.t('advice.offline')), h('button', { type: 'button', class: 'btn btn-yellow', onClick: async (e) => {
          await app.enqueue('report', { clientId: randomId('r_'), type: 'question', farmerId: s.farmerId || null, crop: s.crop, text: text || app.t('advice.photo_only'), audio, photos: photo.photos, gps: s.gps }, 'reports.saved');
          e.target.replaceWith(h('p', { class: 'ok-line' }, icon('tick'), app.t('advice.sent_ta')));
        } }, icon('send'), app.t('advice.send_ta'))));
        return;
      }
      try {
        const { data } = await app.api.call('advice.get', { crop: s.crop, area, photo: photo.photos[0], note: text });
        out.replaceChildren(adviceCard(app, data, { farmerPhone: farmer?.phone }));
      } catch (err) {
        out.replaceChildren(h('div', { class: 'bubble bot' }, app.t('advice.error')));
      }
    })();
    return [h('h2', {}, app.t('advice.result')), h('p', { class: 'muted' }, `${app.t(`crop.${s.crop}`)} · ${area}`), out,
      h('a', { class: 'btn btn-quiet', href: '#/msaidizi' }, app.t('advice.done'))];
  };
  const nav = (validate, nextLabel) => h('div', { class: 'row-actions' },
    h('button', { type: 'button', class: 'btn btn-quiet', onClick: () => { s.step--; draw(); } }, app.t('common.back')),
    h('button', { type: 'button', class: 'btn btn-green', onClick: () => { if (validate()) { s.step++; draw(); } } }, nextLabel || app.t('common.next')));
  const draw = () => { drawSteps(); body.replaceChildren(...[step1, step2, step3, step4][s.step - 1]()); };
  draw();
  return h('div', { class: 'wrap pad advice' }, steps, h('div', { class: 'card' }, body));
}
