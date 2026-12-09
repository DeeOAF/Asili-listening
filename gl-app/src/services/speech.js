// SpeechService (FR5). Kiswahili speech-to-text quality is a known risk, so the provider sits
// behind this small interface: isAvailable(), start({lang, onPartial, onFinal, onError}) -> {stop()}.
// Transcripts are only ever placed in an editable field; nothing is auto-sent (AC5.3).
const LOCALES = { sw: 'sw-KE', en: 'en-KE' };

export class BrowserSpeechService {
  constructor(win = globalThis) { this.Rec = win.SpeechRecognition || win.webkitSpeechRecognition; this.win = win; }
  isAvailable() { return !!this.Rec && this.win.navigator?.onLine !== false; }
  start({ lang = 'sw', onPartial, onFinal, onError, onEnd }) {
    const rec = new this.Rec();
    rec.lang = LOCALES[lang] || lang; rec.interimResults = true; rec.continuous = true;
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) onFinal?.(r[0].transcript.trim()); else interim += r[0].transcript;
      }
      onPartial?.(interim);
    };
    rec.onerror = (e) => onError?.(e.error || 'error');
    rec.onend = () => onEnd?.();
    try { rec.start(); } catch (err) { onError?.('start_failed'); }
    return { stop: () => { try { rec.stop(); } catch {} } };
  }
}

/** Deterministic stand-in for tests and for providers under evaluation. */
export class MockSpeechService {
  constructor(script = [], available = true) { this.script = script; this.available = available; }
  isAvailable() { return this.available; }
  start({ onFinal, onEnd, onError }) {
    if (!this.available) { onError?.('unavailable'); return { stop() {} }; }
    const t = setTimeout(() => { for (const s of this.script) onFinal?.(s); onEnd?.(); }, 10);
    return { stop: () => clearTimeout(t) };
  }
}

/** Optional audio kept with the report (AC5.4): compressed Opus, size and time capped. */
export class AudioKeeper {
  constructor({ maxSeconds, maxBytes }) { this.maxSeconds = maxSeconds; this.maxBytes = maxBytes; this.chunks = []; this.rec = null; }
  static supported() { return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia; }
  async start() {
    if (!AudioKeeper.supported()) return false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm'].find(m => MediaRecorder.isTypeSupported?.(m));
      this.rec = new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 16000 });
      this.chunks = []; this.size = 0;
      this.rec.ondataavailable = (e) => { if (this.size + e.data.size <= this.maxBytes) { this.chunks.push(e.data); this.size += e.data.size; } else this.stop(); };
      this.rec.start(1000);
      this.timer = setTimeout(() => this.stop(), this.maxSeconds * 1000);
      return true;
    } catch { return false; }
  }
  stop() {
    return new Promise((res) => {
      clearTimeout(this.timer);
      if (!this.rec || this.rec.state === 'inactive') return res(this.result());
      this.rec.onstop = () => { this.rec.stream.getTracks().forEach(t => t.stop()); res(this.result()); };
      this.rec.stop();
    });
  }
  async result() {
    if (!this.chunks?.length) return null;
    const blob = new Blob(this.chunks, { type: this.chunks[0].type });
    return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
  }
}
