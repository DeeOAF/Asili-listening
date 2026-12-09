#!/usr/bin/env node
// Admin CLI for the project team (section 3): manage the GL register, deactivate accounts,
// unlock and reset PINs, issue activation codes, toggle feature flags, read the MEL export.
// Talks to a running server.js. Usage: ADMIN_KEY=... node admin.js <command> [args]
const BASE = process.env.GL_APP_URL || 'http://localhost:8080';
const KEY = process.env.ADMIN_KEY;
const [cmd, ...args] = process.argv.slice(2);

const HELP = `GL App admin CLI
  list                               GL register with lock and device status
  register <id> <phone> <name> <taId> <groupId> <arm> <pin>
  deactivate <glId>                  remote deactivation; the device wipes on next sync
  reactivate <glId>                  prints a new activation code
  unlock <glId>                      clear failed PIN attempts
  reset-pin <glId> <newPin>
  issue-code <glId>                  one-time activation code for a new device
  flag <name> <true|false>           e.g. flag ai_advice_enabled true
  flags                              show flags
  audit [n]                          last n audit entries
  mel [week]                         priority-weighted completion, e.g. mel 2026-W50
  export                             full MEL export as JSON
Environment: ADMIN_KEY (required), GL_APP_URL (default ${BASE})`;

async function call(op, payload = {}) {
  const r = await fetch(`${BASE}/api`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-admin-key': KEY }, body: JSON.stringify({ op, payload }) });
  const j = await r.json();
  if (!j.ok) { console.error(`error: ${j.error}`); process.exit(1); }
  return j.data;
}

const run = {
  list: async () => console.table((await call('admin.list')).map(({ activationCode, ...g }) => ({ ...g, activationPending: !!activationCode }))),
  register: async (id, phone, name, taId, groupId, arm, pin) => console.log(await call('admin.register', { gl: { id, phone, name, taId, groupId, arm }, pin })),
  deactivate: async (glId) => console.log(await call('admin.deactivate', { glId })),
  reactivate: async (glId) => console.log(await call('admin.reactivate', { glId })),
  unlock: async (glId) => console.log(await call('admin.unlock', { glId })),
  'reset-pin': async (glId, newPin) => console.log(await call('admin.resetPin', { glId, newPin })),
  'issue-code': async (glId) => console.log(await call('admin.issueActivation', { glId })),
  flag: async (flag, v) => console.log((await call('admin.setFlag', { flag, value: v === 'true' })).flags),
  flags: async () => console.log(await call('admin.flags')),
  audit: async (n = 30) => console.table(await call('admin.audit', { limit: Number(n) })),
  mel: async (week) => { const m = await call('mel.completion', { week }); console.log(`week ${m.week}: ${(m.overall * 100).toFixed(1)}% (target ${m.target * 100}%)`); console.table(m.rows); },
  export: async () => console.log(JSON.stringify(await call('mel.export'), null, 1)),
};

if (!cmd || !run[cmd]) { console.log(HELP); process.exit(cmd ? 1 : 0); }
if (!KEY) { console.error('Set ADMIN_KEY (the same value the server was started with).'); process.exit(1); }
run[cmd](...args).catch((e) => { console.error(e.message); process.exit(1); });
