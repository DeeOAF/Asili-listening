// Local mock server: serves the app and runs the mock backend over HTTP (POST /api), with a
// health endpoint (GET /api/health, NFR8). For development and pilot rehearsal only: there is
// no TLS here and no production deploy until written Technology sign-off (decision 11).
//
//   ADMIN_KEY=choose-a-key PORT=8080 node server.js
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Backend } from './src/services/backend.js';
import { createLogger } from './src/core/log.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const STATE = path.join(ROOT, 'data', 'state.json');
const MAX_BODY = 12 * 1024 * 1024; // photos and audio arrive base64-encoded
const log = createLogger((l) => process.stdout.write(l + '\n'), { svc: 'gl-app-mock' });
const read = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));

const fx = {
  register: read('fixtures/register.json'), members: read('fixtures/members.json'), workplan: read('fixtures/workplan.json'),
  content: read('fixtures/content.json'), advice: read('fixtures/advice.json'), flags: read('config/flags.json'),
  appConfig: read('config/app-config.json'), taskTypes: read('config/task-types.json'),
};
let state;
try { state = JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { state = undefined; }
let saveTimer;
const backend = new Backend(fx, {
  state, adminKey: process.env.ADMIN_KEY || undefined, log,
  onChange: (db) => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      fs.mkdirSync(path.dirname(STATE), { recursive: true });
      fs.writeFileSync(STATE + '.tmp', JSON.stringify(db));
      fs.renameSync(STATE + '.tmp', STATE); // atomic replace
    }, 200);
  },
});

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.md': 'text/plain; charset=utf-8' };
const SECURITY = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex, nofollow' };
const PUBLIC = /^\/(index\.html|styles\.css|sw\.js|manifest\.webmanifest|icon\.svg|(assets|config|fixtures|i18n|src)\/[\w\-./]+)$/;

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...SECURITY });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/health') return send(res, 200, JSON.stringify(await backend.handle('health')));
    if (url.pathname === '/api') {
      if (req.method !== 'POST') return send(res, 405, '{"ok":false,"error":"method"}');
      let size = 0; const chunks = [];
      for await (const c of req) { size += c.length; if (size > MAX_BODY) return send(res, 413, '{"ok":false,"error":"too_large"}'); chunks.push(c); }
      let body; try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(res, 400, '{"ok":false,"error":"bad_json"}'); }
      const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || undefined;
      const r = await backend.handle(String(body.op || ''), body.payload, { token, adminKey: req.headers['x-admin-key'] });
      log.info('api', { op: body.op, ok: r.ok, error: r.ok ? undefined : r.error, ms: Date.now() - t0, bytesIn: size });
      return send(res, 200, JSON.stringify(r));
    }
    let p = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
    if (!PUBLIC.test(p) || p.includes('..')) return send(res, 404, 'Not found', 'text/plain');
    const file = path.join(ROOT, p);
    const data = await fs.promises.readFile(file);
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...SECURITY });
    res.end(data);
  } catch (err) {
    if (err.code === 'ENOENT') return send(res, 404, 'Not found', 'text/plain');
    log.error('http_error', { path: url.pathname, message: err.message });
    send(res, 500, '{"ok":false,"error":"server_error"}');
  }
});

server.listen(PORT, () => {
  log.info('listening', { port: PORT, admin: process.env.ADMIN_KEY ? 'enabled' : 'disabled (set ADMIN_KEY)' });
});
