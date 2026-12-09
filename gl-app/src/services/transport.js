// Client side of the API. LocalTransport calls the in-browser mock backend (static demo);
// HttpTransport calls server.js (or, later, the real backend over TLS). Both report bytes moved.
import { NetworkError, ApiError } from '../core/sync.js';

export class LocalTransport {
  constructor(backend, { online = () => true, latencyMs = 120 } = {}) { this.backend = backend; this.online = online; this.latencyMs = latencyMs; }
  async send(op, payload, auth) {
    if (!auth.adminKey && !this.online()) throw new NetworkError(); // "simulate offline" is the GL's phone; the office side stays online
    const body = JSON.stringify({ op, payload });
    if (this.latencyMs) await new Promise(r => setTimeout(r, this.latencyMs));
    const res = await this.backend.handle(op, JSON.parse(body).payload, { ...auth });
    const out = JSON.stringify(res);
    return { res: JSON.parse(out), bytes: body.length + out.length };
  }
}

export class HttpTransport {
  constructor(base = './api') { this.base = base; }
  async send(op, payload, auth) {
    const body = JSON.stringify({ op, payload });
    let r;
    try {
      r = await fetch(this.base, {
        method: 'POST', body,
        headers: { 'content-type': 'application/json', ...(auth.token ? { authorization: `Bearer ${auth.token}` } : {}), ...(auth.adminKey ? { 'x-admin-key': auth.adminKey } : {}) },
      });
    } catch { throw new NetworkError(); }
    const text = await r.text();
    let res; try { res = JSON.parse(text); } catch { throw new NetworkError('bad_response'); }
    return { res, bytes: body.length + text.length };
  }
}

export class ApiClient {
  constructor(transport) { this.transport = transport; this.token = null; this.adminKey = null; }
  async call(op, payload = {}, { admin = false } = {}) {
    const { res, bytes } = await this.transport.send(op, payload, admin ? { adminKey: this.adminKey } : { token: this.token });
    if (!res.ok) throw new ApiError(res.error);
    return { data: res.data, bytes };
  }
}
