// i18n (AC3.2, AC5.2). Kiswahili is the default. Every user-visible string goes through t().
export const LANGS = ['sw', 'en'];
export const DEFAULT_LANG = 'sw';

export function createI18n(dicts, lang = DEFAULT_LANG) {
  let current = LANGS.includes(lang) ? lang : DEFAULT_LANG;
  const locale = () => (current === 'sw' ? 'sw-KE' : 'en-KE');
  const t = (key, vars) => {
    let s = dicts[current]?.[key] ?? dicts[DEFAULT_LANG]?.[key];
    if (s == null) return key; // missing keys are caught by test/i18n.test.js
    if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] ?? m));
    return s;
  };
  /** Content fields from data may be {sw, en} objects or plain strings. */
  const pick = (v) => (v && typeof v === 'object' ? (v[current] ?? v[DEFAULT_LANG] ?? Object.values(v)[0]) : v ?? '');
  const num = (n, digits = 0) => new Intl.NumberFormat(locale(), { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format(n);
  const date = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) => new Intl.DateTimeFormat(locale(), opts).format(new Date(d));
  const time = (d) => new Intl.DateTimeFormat(locale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
  return {
    t, pick, num, date, time,
    /** The same key in every language (voice commands accept both). */
    all: (key) => LANGS.map(l => dicts[l]?.[key]).filter(Boolean),
    get lang() { return current; },
    setLang(l) { if (LANGS.includes(l)) current = l; return current; },
  };
}
