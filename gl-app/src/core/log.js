// Structured logging (NFR8) that never writes PINs, tokens, codes or farmer data (AC1.7, DoD).
// Callers pass ids only; anything sensitive that slips in is redacted by field name.
const SENSITIVE = /^(pin|newpin|pinhash|salt|token|authorization|code|activationcode|datakey|wrappedkey|password|secret|adminkey|phone|name|text|note|audio|photo|photos|gps|body|reply)$/i;

export function redact(value, depth = 0) {
  if (depth > 6 || value == null) return value;
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? '[redacted]' : redact(v, depth + 1);
    return out;
  }
  if (typeof value === 'string' && value.startsWith('data:')) return '[data-url]';
  return value;
}

export function createLogger(sink = (line) => console.log(line), base = {}) {
  const write = (level, event, data = {}) => sink(JSON.stringify({ ts: new Date().toISOString(), level, event, ...redact(base), ...redact(data) }));
  return {
    info: (e, d) => write('info', e, d),
    warn: (e, d) => write('warn', e, d),
    error: (e, d) => write('error', e, d),
  };
}
