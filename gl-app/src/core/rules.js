// Config-driven rules: member status (AC4.5), evidence (AC8.4), unlocks (AC9.4), flags.
const OPS = {
  lt: (a, b) => a < b, lte: (a, b) => a <= b, gt: (a, b) => a > b, gte: (a, b) => a >= b,
  eq: (a, b) => a === b, in: (a, b) => Array.isArray(b) && b.includes(a),
};
const test = (facts, c) => (OPS[c.op] ? OPS[c.op](facts[c.field], c.value) : false);

/** Facts the status rules can refer to. */
export function memberFacts(m, visitsPerSeason = 3, seasonProgress = 0.5) {
  const expected = Math.floor(visitsPerSeason * seasonProgress);
  return {
    daysSinceVisit: m.lastVisitDaysAgo ?? 999,
    repaidPct: m.repaidPct ?? 0,
    visits: m.visits ?? 0,
    visitsBehind: Math.max(0, expected - (m.visits ?? 0)),
  };
}

export function statusOf(facts, cfg) {
  for (const r of cfg.rules || []) {
    const any = r.any ? r.any.some(c => test(facts, c)) : true;
    const all = r.all ? r.all.every(c => test(facts, c)) : true;
    if ((r.any || r.all) && any && all) return r.status;
  }
  return cfg.default;
}

export const EVIDENCE = ['none', 'photo', 'note', 'photo_or_note'];
export function evidenceFor(taskType, cfg) {
  const e = cfg.types?.[taskType]?.evidence ?? cfg.default ?? 'none';
  return EVIDENCE.includes(e) ? e : 'none';
}
/** Evidence only gates 'done'. Partly done and not done never need evidence. */
export function evidenceSatisfied(rule, status, { photo, note } = {}) {
  if (status !== 'done') return true;
  const hasPhoto = !!photo, hasNote = !!(note && note.trim());
  if (rule === 'photo') return hasPhoto;
  if (rule === 'note') return hasNote;
  if (rule === 'photo_or_note') return hasPhoto || hasNote;
  return true;
}

/**
 * unlock_rules example: { "msaidizi": { "requiresPassed": ["maize"] } }.
 * Default config is {} so nothing is gated (AC9.4).
 */
export function isUnlocked(feature, unlockRules = {}, testResults = []) {
  const rule = unlockRules[feature];
  if (!rule) return true;
  const passed = new Set(testResults.filter(r => r.passed).map(r => r.crop));
  return (rule.requiresPassed || []).every(c => passed.has(c));
}

export function mergeFlags(defaults, overrides = {}) {
  const out = {};
  for (const [k, v] of Object.entries(defaults)) if (!k.startsWith('_')) out[k] = v;
  for (const [k, v] of Object.entries(overrides)) if (k in out && typeof v === 'boolean') out[k] = v;
  return out;
}
