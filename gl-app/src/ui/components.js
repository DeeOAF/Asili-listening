// Shared UI pieces: voice-or-type field (FR5), photo picker (AC6.5), sheets, chips, rings.
import { h, icon } from './dom.js';
import { compressImage, dataUrlBytes } from '../core/photo.js';
import { AudioKeeper } from '../services/speech.js';

export function toast(msg, kind = 'ok') {
  const host = document.getElementById('toasts');
  const el = h('div', { class: `toast ${kind}`, role: 'status' }, msg);
  host.append(el);
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3100);
}

/** Modal sheet: bottom sheet on phones, centred dialog on tablets. Returns close(). */
export function sheet(app, { title, body, actions = [], onClose }) {
  const prev = document.activeElement;
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey); onClose?.(); prev?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const panel = h('div', { class: 'sheet-panel', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('div', { class: 'sheet-hd' },
      h('h2', {}, title),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': app.t('common.close'), onClick: close }, icon('x'))),
    h('div', { class: 'sheet-bd' }, body),
    actions.length ? h('div', { class: 'sheet-ft' }, actions) : null);
  const wrap = h('div', { class: 'sheet', onClick: (e) => { if (e.target === wrap) close(); } }, panel);
  document.body.append(wrap);
  document.addEventListener('keydown', onKey);
  requestAnimationFrame(() => panel.querySelector('input, textarea, select, button:not(.icon-btn)')?.focus());
  return close;
}

export function confirmSheet(app, { title, text, yes, danger }) {
  return new Promise((res) => {
    let answered = false;
    const close = sheet(app, {
      title, body: h('p', {}, text),
      onClose: () => { if (!answered) res(false); },
      actions: [
        h('button', { class: 'btn btn-quiet', type: 'button', onClick: () => close() }, app.t('common.cancel')),
        h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-green'}`, type: 'button', onClick: () => { answered = true; res(true); close(); } }, yes),
      ],
    });
  });
}

export function statusChip(app, status) {
  return h('span', { class: `chip st-${status}` }, h('i', { class: 'dot', style: { background: app.statusColour(status) } }), app.t(`status.${status}`));
}

export function progressBar(share, label) {
  const pct = Math.round(Math.max(0, Math.min(1, share)) * 100);
  return h('div', { class: 'bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(pct), 'aria-label': label },
    h('span', { style: { width: `${pct}%` } }));
}

export function ring(share, centre, label) {
  const r = 26, c = 2 * Math.PI * r, pct = Math.max(0, Math.min(1, share));
  const svg = h('svg', { class: 'ring', viewBox: '0 0 64 64', role: 'img', 'aria-label': label });
  svg.innerHTML = `<circle cx="32" cy="32" r="${r}" class="ring-bg"/><circle cx="32" cy="32" r="${r}" class="ring-fg" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 32 32)"/>`;
  return h('div', { class: 'ring-wrap' }, svg, h('b', { class: 'num' }, centre));
}

export function seg(options, value, onChange, label) {
  const el = h('div', { class: 'seg', role: 'group', 'aria-label': label });
  for (const [v, text] of options) {
    el.append(h('button', { type: 'button', 'aria-pressed': String(v === value), onClick: () => { for (const b of el.children) b.setAttribute('aria-pressed', 'false'); el.querySelector(`[data-v="${v}"]`).setAttribute('aria-pressed', 'true'); onChange(v); }, 'data-v': v }, text));
  }
  return el;
}

/** The yellow arc under one key phrase (brand device; once per screen). */
export function arc(text) {
  const s = h('span', { class: 'arc' }, text);
  const svg = h('svg', { viewBox: '0 0 100 12', preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  svg.innerHTML = '<path d="M2 9 Q50 1 98 8"/>';
  s.append(svg);
  return s;
}

export function field(label, control, hint) {
  const id = control.id || (control.id = 'f' + Math.random().toString(36).slice(2, 8));
  return h('div', { class: 'field' }, h('label', { for: id }, label), control, hint ? h('small', { class: 'hint' }, hint) : null);
}

export function select(options, value, attrs = {}) {
  return h('select', attrs, options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
}

/**
 * Free-text input that takes typing or voice (AC5.1). The GL can switch at any time, even
 * mid-entry; speech is inserted at the cursor and stays editable (AC5.3). If speech is not
 * available the GL is told to type, and nothing is blocked (AC5.5).
 */
export function voiceField(app, { label, value = '', rows = 4, placeholder = '', required = false, keepAudio = true }) {
  const ta = h('textarea', { rows, placeholder, required, value });
  const msg = h('p', { class: 'voice-msg', 'aria-live': 'polite' });
  const interim = h('span', { class: 'interim' });
  let listening = null, keeper = null, audio = null;
  const btn = h('button', { type: 'button', class: 'mic', 'aria-pressed': 'false', 'aria-label': app.t('voice.speak') }, icon('mic'), h('span', {}, app.t('voice.speak')));

  const insert = (text) => {
    const s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? ta.value.length;
    const before = ta.value.slice(0, s), after = ta.value.slice(e);
    const pad = before && !/\s$/.test(before) ? ' ' : '';
    ta.value = before + pad + text + after;
    const pos = (before + pad + text).length; ta.setSelectionRange(pos, pos);
  };
  const stop = async () => {
    listening?.stop(); listening = null; interim.textContent = '';
    btn.setAttribute('aria-pressed', 'false'); btn.classList.remove('on');
    btn.lastChild.textContent = app.t('voice.speak');
    if (keeper) { const a = await keeper.stop(); keeper = null; if (a) { audio = a; msg.textContent = app.t('voice.audio_kept', { kb: Math.round(dataUrlBytes(a) / 1024) }); } }
  };
  btn.addEventListener('click', async () => {
    if (listening) return stop();
    if (!app.speech.isAvailable()) { msg.textContent = app.t('voice.unavailable'); ta.focus(); return; }
    msg.textContent = app.t('voice.listening');
    btn.setAttribute('aria-pressed', 'true'); btn.classList.add('on'); btn.lastChild.textContent = app.t('voice.stop');
    if (keepAudio && app.flags().keep_voice_audio && AudioKeeper.supported()) {
      keeper = new AudioKeeper({ maxSeconds: app.cfg.AUDIO_MAX_SECONDS, maxBytes: app.cfg.AUDIO_MAX_BYTES });
      if (!(await keeper.start())) keeper = null;
    }
    listening = app.speech.start({
      lang: app.i18n.lang,
      onPartial: (t) => { interim.textContent = t; },
      onFinal: (t) => { if (t) insert(t); interim.textContent = ''; },
      onError: (code) => { msg.textContent = code === 'not-allowed' ? app.t('voice.denied') : app.t('voice.unavailable'); stop(); ta.focus(); },
      onEnd: () => { if (listening) stop(); },
    });
  });
  const el = h('div', { class: 'field voice' },
    h('label', {}, label),
    h('div', { class: 'voice-row' }, ta, btn),
    interim, msg,
    h('small', { class: 'hint' }, app.t('voice.hint')));
  ta.id = 'v' + Math.random().toString(36).slice(2, 8);
  el.querySelector('label').setAttribute('for', ta.id);
  return { el, textarea: ta, get value() { return ta.value; }, set value(v) { ta.value = v; }, audio: async () => { if (listening) await stop(); return audio; }, stop };
}

/** Camera / gallery picker. Photos are compressed on the phone before they are queued. */
export function photoPicker(app, { max = 1, label }) {
  const photos = [];
  const list = h('div', { class: 'thumbs' });
  const input = h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'sr-only', multiple: max > 1 });
  const btn = h('button', { type: 'button', class: 'btn btn-quiet' }, icon('camera'), h('span', {}, label || app.t('photo.add')));
  const msg = h('small', { class: 'hint', 'aria-live': 'polite' });
  const draw = () => {
    list.replaceChildren(...photos.map((p, i) => h('figure', {}, h('img', { src: p, alt: app.t('photo.thumb', { n: i + 1 }) }),
      h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': app.t('photo.remove'), onClick: () => { photos.splice(i, 1); draw(); } }, icon('x')))));
    btn.hidden = photos.length >= max;
  };
  btn.addEventListener('click', () => {
    if (!app.consent()?.photos) { msg.textContent = app.t('consent.photos_off'); return; }
    input.click();
  });
  input.addEventListener('change', async () => {
    for (const f of [...input.files].slice(0, max - photos.length)) {
      msg.textContent = app.t('photo.compressing');
      try {
        photos.push(await compressImage(f, { maxEdge: app.cfg.PHOTO_MAX_EDGE_PX, quality: app.cfg.PHOTO_JPEG_QUALITY }));
        msg.textContent = app.t('photo.ready', { kb: Math.round(dataUrlBytes(photos.at(-1)) / 1024) });
      } catch { msg.textContent = app.t('photo.failed'); }
    }
    input.value = ''; draw();
  });
  const el = h('div', { class: 'field photos' }, h('span', { class: 'lab' }, label || app.t('photo.add')), list, btn, input, msg);
  draw();
  return { el, photos };
}

/** GPS only when the GL allowed location (NFR4); never blocks if it fails. */
export function getGps(app, timeout = 8000) {
  if (!app.consent()?.location || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((res) => {
    navigator.geolocation.getCurrentPosition(
      (p) => res({ lat: +p.coords.latitude.toFixed(5), lng: +p.coords.longitude.toFixed(5), acc: Math.round(p.coords.accuracy) }),
      () => res(null), { enableHighAccuracy: false, timeout, maximumAge: 300000 });
  });
}

export function emptyState(text, action) {
  return h('div', { class: 'empty' }, icon('leaf', 'ic big'), h('p', {}, text), action);
}
