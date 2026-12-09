// The app's backend, running on mocks. It owns auth (FR1), per-GL scoping (AC1.4), idempotent
// event intake (NFR1), the audit trail (NFR5), usage tracking (NFR2) and the MEL export (AC8.5),
// and talks to the external systems only through the section 7 interfaces.
//
// The same class runs in the browser (static demo, persisted to localStorage) and in Node
// (server.js, persisted to data/state.json). handle(op, payload, ctx) is the whole API.
import { hashPin, verifyPin, randomId, randomDigits, newDataKeyRaw, toHex } from '../core/crypto.js';
import { isoWeek } from '../core/time.js';
import { mergeFlags, evidenceFor, evidenceSatisfied } from '../core/rules.js';
import { completionMeasure } from '../core/measure.js';
import { normalisePhone } from './interfaces.js';
import { MockGlRegistry, MockGroupDataService, MockWorkplanService, MockTaQueueService, MockLearningService, MockAdviceService } from './mocks.js';

const fail = (error) => ({ ok: false, error });
const ok = (data = {}) => ({ ok: true, data });
const STATUSES = ['done', 'partly_done', 'not_done'];
const sha256 = async (s) => toHex(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

export function createAdapters(fx, db, now) {
  return {
    registry: new MockGlRegistry(fx.register, db),
    groupData: new MockGroupDataService(fx.members, fx.register.groups, db, now),
    workplan: new MockWorkplanService(fx.workplan, fx.members, fx.register.groups, db, now),
    taQueue: new MockTaQueueService(db, now),
    learning: new MockLearningService(fx.content, db),
    advice: new MockAdviceService(fx.advice),
  };
}

export class Backend {
  /**
   * fx: { register, members, workplan, content, advice, flags, appConfig, taskTypes }
   * opts: { state, adminKey, now, onChange, log, adapters }
   */
  constructor(fx, opts = {}) {
    this.fx = fx;
    this.cfg = fx.appConfig;
    this.now = opts.now || (() => new Date());
    this.adminKey = opts.adminKey;
    this.onChange = opts.onChange || (() => {});
    this.log = opts.log;
    this.db = opts.state || {};
    const d = this.db;
    d.creds ??= {}; d.attempts ??= {}; d.devices ??= {}; d.activation ??= {}; d.sessions ??= {};
    d.processed ??= {}; d.flags ??= {}; d.flagsUpdatedAt ??= null; d.audit ??= []; d.usage ??= {};
    d.contacts ??= []; d.trainingPhotos ??= []; d.yieldActuals ??= []; d.yieldEstimates ??= []; d.yieldInputs ??= {};
    d.consents ??= []; d.threadIndex ??= {}; d.tests ??= []; d.changedAt ??= {};
    this.a = opts.adapters || createAdapters(fx, d, () => this.now());
    this.ready = this.seedCredentials();
  }

  /** Fixture PINs are hashed on first load; plaintext PINs never enter the state. */
  async seedCredentials() {
    for (const g of this.fx.register.gls) {
      if (!this.db.creds[g.id]) this.db.creds[g.id] = await hashPin(g.pin, this.cfg.PIN_HASH_ITERATIONS);
      if (!(g.id in this.db.activation) && !this.db.devices[g.id]) this.db.activation[g.id] = g.activationCode;
    }
    this.dummy = await hashPin('0000', this.cfg.PIN_HASH_ITERATIONS);
  }

  flags() { return mergeFlags(this.fx.flags, this.db.flags); }
  iso() { return this.now().toISOString(); }
  audit(actor, op, target) { this.db.audit.push({ at: this.iso(), actor, op, target }); if (this.db.audit.length > 5000) this.db.audit.splice(0, 1000); }
  touch(section, glId = '*') { this.db.changedAt[`${section}:${glId}`] = this.iso(); }
  changed(section, glId) { return [this.db.changedAt[`${section}:*`], this.db.changedAt[`${section}:${glId}`]].filter(Boolean).sort().pop() || null; }

  async handle(op, payload = {}, ctx = {}) {
    await this.ready;
    const fn = OPS[op];
    if (!fn) return fail('unknown_op');
    let res;
    try { res = await fn.call(this, payload || {}, ctx); }
    catch (err) { this.log?.error('backend_error', { op, message: err.message }); res = fail('server_error'); }
    if (ctx.glId) this.trackUsage(ctx.glId, op, payload, res);
    if (!op.startsWith('ta.queue') && !op.startsWith('mel.') && !['admin.list', 'admin.audit', 'admin.flags', 'health'].includes(op)) this.onChange(this.db);
    return res;
  }

  trackUsage(glId, op, payload, res) {
    const bytes = JSON.stringify(payload || {}).length + JSON.stringify(res || {}).length;
    const u = (this.db.usage[glId] ??= { bytes: 0, calls: 0, syncs: 0 });
    u.bytes += bytes; u.calls++; if (op.startsWith('sync.')) u.syncs++;
  }

  // ---------- auth helpers ----------
  async session(ctx) {
    if (!ctx.token) return { error: 'unauthorized' };
    const s = this.db.sessions[await sha256(ctx.token)];
    if (!s) return { error: 'unauthorized' };
    const gl = await this.a.registry.get(s.glId);
    const deviceOk = (this.db.devices[s.glId] || []).some(d => d.deviceId === s.deviceId);
    if (!gl || gl.status !== 'active' || s.revoked || !deviceOk) return { error: 'deactivated' };
    if (Date.parse(s.issuedAt) + this.cfg.SERVER_TOKEN_TTL_HOURS * 3600e3 < this.now().getTime()) return { error: 'unauthorized' };
    s.lastSeen = this.iso();
    ctx.glId = gl.id;
    return { gl, s };
  }
  isAdmin(ctx) { return !!this.adminKey && ctx.adminKey === this.adminKey; }

  async checkPin(phone, pin) {
    const p = normalisePhone(phone);
    const max = this.cfg.MAX_PIN_ATTEMPTS;
    if ((this.db.attempts[p] || 0) >= max) return { error: 'locked' };
    const gl = await this.a.registry.findByPhone(p);
    const cred = gl && this.db.creds[gl.id];
    const good = cred ? await verifyPin(String(pin || ''), cred) : (await verifyPin(String(pin || ''), this.dummy), false);
    if (!good || gl.status !== 'active') {
      // Unknown and known numbers fail the same way and lock the same way (AC1.2, AC1.3).
      this.db.attempts[p] = (this.db.attempts[p] || 0) + 1;
      if (gl) this.audit(`gl:${gl.id}`, 'login_failed', null);
      return { error: this.db.attempts[p] >= max ? 'locked' : 'auth_failed' };
    }
    this.db.attempts[p] = 0;
    return { gl };
  }

  async issueSession(gl, deviceId) {
    const token = randomId('tok_') + randomId();
    this.db.sessions[await sha256(token)] = { glId: gl.id, deviceId, issuedAt: this.iso(), lastSeen: this.iso() };
    const dev = this.db.devices[gl.id].find(d => d.deviceId === deviceId);
    const group = (await this.a.groupData.getGroup(gl.groupId))?.group;
    this.audit(`gl:${gl.id}`, 'login', deviceId);
    return ok({ token, dataKey: dev.dataKey, profile: this.profile(gl, group), flags: this.flags() });
  }

  profile(gl, group) {
    return { id: gl.id, name: gl.name, arm: gl.arm, taId: gl.taId, taName: this.a.registry.taName(gl.taId), groupId: gl.groupId, groupName: group?.name, region: group?.region };
  }

  // ---------- event intake ----------
  async processEvent(gl, ev) {
    const p = ev.payload || {};
    const at = ev.createdAt || this.iso();
    const group = await this.a.groupData.getGroup(gl.groupId);
    const memberIds = new Set(group.members.map(m => m.id));
    const ownFarmer = (id) => id == null || id === '' || memberIds.has(id);
    switch (ev.type) {
      case 'completion': {
        if (!STATUSES.includes(p.status)) return fail('invalid');
        const plan = await this.a.workplan.getWeeklyPlan(gl.id, p.week);
        const item = plan.items.find(i => i.id === p.itemId);
        if (!item) return fail('invalid');
        const rule = evidenceFor(item.taskType, this.fx.taskTypes);
        if (!evidenceSatisfied(rule, p.status, { photo: p.photo, note: p.note })) return fail('evidence_required');
        await this.a.workplan.submitCompletion({ key: ev.key, glId: gl.id, taId: gl.taId, week: p.week, itemId: p.itemId, farmerIds: item.farmerIds, status: p.status, note: p.note || '', hasPhoto: !!p.photo, at });
        return ok({ itemId: p.itemId });
      }
      case 'report': {
        if (!['question', 'progress'].includes(p.type) || !ownFarmer(p.farmerId)) return fail('invalid');
        if (!(p.text && p.text.trim()) && !p.audio) return fail('invalid');
        const r = await this.a.taQueue.submitReport({ glId: gl.id, taId: gl.taId, farmerId: p.farmerId || null, crop: p.crop || null, stage: p.stage || null, text: p.text || '', audio: p.audio || null, photos: p.photos || [], gps: p.gps || null, type: p.type, at, clientId: p.clientId });
        (this.db.threadIndex[gl.id] ??= []).push({ threadId: r.threadId, clientId: p.clientId });
        this.touch('threads', gl.id);
        return ok({ threadId: r.threadId, clientId: p.clientId });
      }
      case 'contact': {
        if (!['call', 'sms'].includes(p.kind) || !memberIds.has(p.memberId)) return fail('invalid');
        this.db.contacts.push({ glId: gl.id, memberId: p.memberId, kind: p.kind, at });
        return ok();
      }
      case 'training_photo': {
        if (!['farmer_farm', 'demo_plot'].includes(p.locationType) || !p.photo || !ownFarmer(p.farmerId)) return fail('invalid');
        this.db.trainingPhotos.push({ id: ev.key, glId: gl.id, taId: gl.taId, crop: p.crop, stage: p.stage, locationType: p.locationType, farmerId: p.farmerId || null, gps: p.gps || null, date: p.date || at, note: p.note || '', photo: p.photo, status: 'submitted', at });
        this.touch('photos', gl.id);
        return ok({ id: ev.key, status: 'submitted' });
      }
      case 'test_result': {
        if (typeof p.score !== 'number' || typeof p.total !== 'number') return fail('invalid');
        const r = { glId: gl.id, crop: p.crop, testId: p.testId, score: p.score, total: p.total, pct: p.total ? p.score / p.total : 0, passed: !!p.passed, topicsToRevisit: p.topicsToRevisit || [], attempt: p.attempt, at };
        this.db.tests.push(r);
        await this.a.learning.submitTestResult(r);
        this.touch('tests', gl.id);
        return ok();
      }
      case 'yield_input': {
        if (!memberIds.has(p.memberId)) return fail('invalid');
        this.db.yieldInputs[`${gl.id}:${p.memberId}:${p.crop}`] = { memberId: p.memberId, crop: p.crop, variety: p.variety, acres: p.acres, at };
        this.touch('yield', gl.id);
        return ok();
      }
      case 'yield_estimate': {
        if (!memberIds.has(p.memberId)) return fail('invalid');
        this.db.yieldEstimates.push({ glId: gl.id, ...p, at });
        return ok();
      }
      case 'yield_actual': {
        if (!memberIds.has(p.memberId) || !(p.harvest >= 1) || !(Number(p.amount) >= 0)) return fail('invalid');
        this.db.yieldActuals.push({ id: ev.key, glId: gl.id, memberId: p.memberId, crop: p.crop, harvest: p.harvest, amount: Number(p.amount), unit: p.unit, recordedBy: 'gl', at });
        this.touch('yield', gl.id);
        return ok();
      }
      case 'advice_action': {
        if (!['send_to_ta', 'share_with_farmer'].includes(p.action)) return fail('invalid');
        const c = this.db.taQueue.cases[p.caseId];
        if (!c || c.glId !== gl.id) return fail('invalid');
        if (p.action === 'share_with_farmer' && c.result?.status !== 'ok') return fail('invalid'); // no answer: only "Send to TA"
        await this.a.taQueue.submitEscalation({ caseId: p.caseId, action: p.action, actionAt: at, note: p.note ?? c.note });
        return ok();
      }
      case 'consent': {
        this.db.consents.push({ glId: gl.id, scopes: p.scopes || {}, version: p.version, at });
        this.audit(`gl:${gl.id}`, 'consent', JSON.stringify(p.scopes || {}));
        return ok();
      }
      default: return fail('invalid');
    }
  }

  async threadsFor(gl) {
    const out = [];
    for (const { threadId, clientId } of this.db.threadIndex[gl.id] || []) {
      const t = this.db.taQueue.threads[threadId];
      const r = await this.a.taQueue.getReplies(threadId);
      if (t && r) out.push({ threadId, clientId, type: t.type, farmerId: t.farmerId, crop: t.crop, stage: t.stage, text: t.text, hasAudio: !!t.audio, photos: (t.photos || []).length, at: t.at, ...r });
    }
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }
  threadsChanged(gl) {
    return (this.db.threadIndex[gl.id] || []).map(x => this.db.taQueue.threads[x.threadId]?.updatedAt).filter(Boolean).sort().pop() || null;
  }
}

// >= : a change in the same millisecond as the last pull is sent again rather than missed.
const newer = (ts, since) => !since || (ts && ts >= since);

const OPS = {
  async health() { return ok({ status: 'ok', time: this.iso(), mode: 'mock' }); },

  // ---------- FR1 ----------
  async 'auth.login'({ phone, pin, deviceId }) {
    const r = await this.checkPin(phone, pin);
    if (r.error) return fail(r.error);
    const known = (this.db.devices[r.gl.id] || []).some(d => d.deviceId === deviceId);
    if (!known) return fail('activation_required'); // AC1.8
    return this.issueSession(r.gl, deviceId);
  },

  async 'auth.activate'({ phone, pin, code, deviceId }) {
    if (!deviceId) return fail('invalid');
    const r = await this.checkPin(phone, pin);
    if (r.error) return fail(r.error === 'locked' ? 'locked' : 'activation_failed');
    const expected = this.db.activation[r.gl.id];
    if (!expected || String(code || '').trim() !== expected) {
      const p = normalisePhone(phone);
      this.db.attempts[p] = (this.db.attempts[p] || 0) + 1;
      return fail(this.db.attempts[p] >= this.cfg.MAX_PIN_ATTEMPTS ? 'locked' : 'activation_failed');
    }
    this.db.activation[r.gl.id] = null; // one-time
    (this.db.devices[r.gl.id] ??= []).push({ deviceId, dataKey: await newDataKeyRaw(), activatedAt: this.iso() });
    this.audit(`gl:${r.gl.id}`, 'device_activated', deviceId);
    return this.issueSession(r.gl, deviceId);
  },

  async 'auth.logout'(_, ctx) {
    const s = await this.session(ctx);
    if (s.s) s.s.revoked = true;
    return ok();
  },

  // ---------- data (all scoped to the session's GL; AC1.4) ----------
  async 'group.members'({ groupId }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    if (groupId !== gl.groupId) { this.audit(`gl:${gl.id}`, 'forbidden', `group:${groupId}`); return fail('forbidden'); }
    return ok(await this.a.groupData.getGroup(gl.groupId));
  },

  async 'plan.get'({ glId, week }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    if (glId !== gl.id) { this.audit(`gl:${gl.id}`, 'forbidden', `plan:${glId}`); return fail('forbidden'); }
    return ok(await this.a.workplan.getWeeklyPlan(gl.id, week || isoWeek(this.now())));
  },

  async 'thread.get'({ threadId }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    const t = (await this.threadsFor(gl)).find(x => x.threadId === threadId);
    return t ? ok(t) : fail('forbidden');
  },

  async 'content.crop'({ cropId }, ctx) {
    const { error } = await this.session(ctx); if (error) return fail(error);
    const c = await this.a.learning.getCrop(cropId);
    return c ? ok(c) : fail('invalid');
  },

  async 'advice.get'({ crop, area, photo, note }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    if (!this.flags().ai_advice_enabled) return fail('flag_off'); // AC7.1
    const raw = await this.a.advice.getAdvice({ crop, area, photo, note });
    // Never guess (NFR6): below the confidence bar the answer is treated as "no approved answer".
    const result = raw.status === 'ok' && raw.confidence >= this.cfg.ADVICE_MIN_CONFIDENCE ? raw : { status: 'no_answer', contentVersion: raw.contentVersion, confidence: raw.confidence ?? null };
    const { caseId } = await this.a.taQueue.submitEscalation({ glId: gl.id, taId: gl.taId, crop, area, photo, note: note || '', result, contentVersion: result.contentVersion, action: null, createdAt: this.iso() });
    this.audit(`gl:${gl.id}`, 'advice_case', caseId);
    return ok({ caseId, ...result });
  },

  async 'sync.push'({ events = [] }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    const acks = [];
    for (const ev of events.slice(0, 200)) {
      if (!ev?.key) { acks.push({ key: ev?.key, ok: false, error: 'invalid' }); continue; }
      const k = `${gl.id}:${ev.key}`;
      if (this.db.processed[k]) { acks.push({ key: ev.key, ...this.db.processed[k], duplicate: true }); continue; } // idempotent
      const r = await this.processEvent(gl, ev);
      const ack = r.ok ? { ok: true, result: r.data } : { ok: false, error: r.error };
      this.db.processed[k] = ack;
      this.audit(`gl:${gl.id}`, `event:${ev.type}`, r.ok ? 'ok' : r.error);
      acks.push({ key: ev.key, ...ack });
    }
    return ok({ acks });
  },

  async 'sync.pull'({ since }, ctx) {
    const { gl, error } = await this.session(ctx); if (error) return fail(error);
    const week = isoWeek(this.now());
    const out = { now: this.iso() };
    const group = await this.a.groupData.getGroup(gl.groupId);
    out.profile = this.profile(gl, group.group);
    if (newer(this.db.flagsUpdatedAt, since)) out.flags = this.flags();
    const plan = await this.a.workplan.getWeeklyPlan(gl.id, week);
    if (newer(plan.updatedAt, since)) out.plan = plan;
    if (newer(group.updatedAt, since)) out.members = group;
    if (newer(this.threadsChanged(gl), since)) out.threads = await this.threadsFor(gl);
    if (newer(this.changed('catalog', gl.id) || '2026-01-01T00:00:00.000Z', since)) out.catalog = await this.a.learning.getCatalog(group.group.region);
    if (newer(this.changed('tests', gl.id), since)) out.tests = this.db.tests.filter(t => t.glId === gl.id);
    if (newer(this.changed('photos', gl.id), since)) out.photos = this.db.trainingPhotos.filter(p => p.glId === gl.id).map(({ photo, ...m }) => m);
    if (newer(this.changed('yield', gl.id), since)) {
      out.yield = {
        inputs: Object.entries(this.db.yieldInputs).filter(([k]) => k.startsWith(gl.id + ':')).map(([, v]) => v),
        actuals: this.db.yieldActuals.filter(a => a.glId === gl.id),
      };
    }
    if (!since) out.flags = this.flags();
    return ok(out);
  },

  // ---------- TA queue interface (demo TA console; real TAs use the workplanning tool) ----------
  async 'ta.queue'({ taId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    return ok(await this.a.taQueue._list(taId));
  },
  async 'ta.seen'({ threadId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    await this.a.taQueue._markSeen(threadId); this.touchThread(threadId);
    return ok();
  },
  async 'ta.reply'({ threadId, text, by }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    if (!text?.trim()) return fail('invalid');
    await this.a.taQueue._reply(threadId, text.trim(), by || 'TA'); this.touchThread(threadId);
    this.audit('ta', 'reply', threadId);
    return ok();
  },
  async 'ta.updatePlanItem'({ glId, itemId, patch }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    await this.a.workplan._updateItem(glId, itemId, patch || {});
    this.audit('ta', 'plan_update', `${glId}:${itemId}`);
    return ok();
  },
  async 'ta.addPlanItem'({ glId, item }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    await this.a.workplan._addItem(glId, item || {});
    this.audit('ta', 'plan_add', glId);
    return ok();
  },
  async 'ta.correctYield'({ glId, memberId, crop, harvest, amount, unit }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    this.db.yieldActuals.push({ id: randomId('ya_'), glId, memberId, crop, harvest, amount: Number(amount), unit, recordedBy: 'ta', at: this.iso() });
    this.touch('yield', glId);
    this.audit('ta', 'yield_correct', `${glId}:${memberId}`);
    return ok();
  },

  // ---------- admin (project team) ----------
  async 'admin.list'(_, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    const gls = await this.a.registry.list();
    return ok(gls.map(g => ({
      id: g.id, name: g.name, phone: g.phone, arm: g.arm, taId: g.taId, groupId: g.groupId, status: g.status,
      locked: (this.db.attempts[normalisePhone(g.phone)] || 0) >= this.cfg.MAX_PIN_ATTEMPTS,
      devices: (this.db.devices[g.id] || []).length,
      activationPending: !!this.db.activation[g.id],
      activationCode: this.db.activation[g.id] || null,
    })));
  },
  async 'admin.register'({ gl, pin }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    if (!gl?.id || !gl.phone || !/^\d{4}$/.test(String(pin))) return fail('invalid');
    if (await this.a.registry.findByPhone(gl.phone)) return fail('invalid');
    await this.a.registry._add({ ...gl, status: 'active' });
    this.db.creds[gl.id] = await hashPin(String(pin), this.cfg.PIN_HASH_ITERATIONS);
    this.db.activation[gl.id] = randomDigits(6);
    this.audit('admin', 'register', gl.id);
    return ok({ activationCode: this.db.activation[gl.id] });
  },
  async 'admin.deactivate'({ glId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    await this.a.registry.setStatus(glId, 'deactivated');
    for (const s of Object.values(this.db.sessions)) if (s.glId === glId) s.revoked = true;
    this.audit('admin', 'deactivate', glId);
    return ok();
  },
  async 'admin.reactivate'({ glId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    await this.a.registry.setStatus(glId, 'active');
    this.db.devices[glId] = []; // the old device was wiped; it must be activated again
    this.db.activation[glId] = randomDigits(6);
    this.audit('admin', 'reactivate', glId);
    return ok({ activationCode: this.db.activation[glId] });
  },
  async 'admin.unlock'({ glId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    const gl = await this.a.registry.get(glId); if (!gl) return fail('invalid');
    this.db.attempts[normalisePhone(gl.phone)] = 0;
    this.audit('admin', 'unlock', glId);
    return ok();
  },
  async 'admin.resetPin'({ glId, newPin }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    const gl = await this.a.registry.get(glId);
    if (!gl || !/^\d{4}$/.test(String(newPin))) return fail('invalid');
    this.db.creds[glId] = await hashPin(String(newPin), this.cfg.PIN_HASH_ITERATIONS);
    this.db.attempts[normalisePhone(gl.phone)] = 0;
    this.audit('admin', 'reset_pin', glId);
    return ok();
  },
  async 'admin.issueActivation'({ glId }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    if (!(await this.a.registry.get(glId))) return fail('invalid');
    this.db.activation[glId] = randomDigits(6);
    this.audit('admin', 'issue_activation', glId);
    return ok({ activationCode: this.db.activation[glId] });
  },
  async 'admin.setFlag'({ flag, value }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    if (!(flag in this.fx.flags) || flag.startsWith('_') || typeof value !== 'boolean') return fail('invalid');
    this.db.flags[flag] = value; this.db.flagsUpdatedAt = this.iso();
    this.audit('admin', 'set_flag', `${flag}=${value}`);
    return ok({ flags: this.flags() });
  },
  async 'admin.flags'(_, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    return ok(this.flags());
  },
  async 'admin.audit'({ limit = 100 }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    return ok(this.db.audit.slice(-limit).reverse());
  },

  // ---------- MEL (read-only) ----------
  async 'mel.completion'({ week }, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    week ||= isoWeek(this.now());
    const rows = [];
    let planned = 0, completed = 0;
    for (const gl of await this.a.registry.list()) {
      const plan = await this.a.workplan.getWeeklyPlan(gl.id, week);
      const comps = this.db.workplan.completions.filter(c => c.glId === gl.id && c.week === week);
      const m = completionMeasure(plan.items, comps, this.cfg.PARTLY_DONE_CREDIT);
      planned += m.planned; completed += m.completed;
      rows.push({ glId: gl.id, taId: gl.taId, arm: gl.arm, ...m });
    }
    return ok({ week, target: this.cfg.COMPLETION_TARGET, overall: planned ? completed / planned : 0, rows });
  },
  async 'mel.export'(_, ctx) {
    if (!this.isAdmin(ctx)) return fail('unauthorized');
    return ok({
      generatedAt: this.iso(),
      completions: this.db.workplan.completions.map(({ note, ...c }) => c),
      contacts: this.db.contacts,
      trainingPhotos: this.db.trainingPhotos.map(({ photo, note, gps, ...p }) => p),
      tests: this.db.tests,
      yieldEstimates: this.db.yieldEstimates,
      yieldActuals: this.db.yieldActuals,
      adviceCases: Object.values(this.db.taQueue.cases).map(({ photo, note, ...c }) => c),
      usage: this.db.usage,
    });
  },
};

Backend.prototype.touchThread = function (threadId) {
  for (const [glId, list] of Object.entries(this.db.threadIndex)) if (list.some(x => x.threadId === threadId)) this.touch('threads', glId);
};

export const API_OPS = Object.keys(OPS);
