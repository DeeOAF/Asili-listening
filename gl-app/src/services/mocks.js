// Mock adapters for the external systems. They keep their state in `db` (a plain object that the
// mock backend persists), so the whole demo survives reloads. Methods starting with _ are mock-only
// hooks for the demo TA console; real adapters do not have them.
import { normalisePhone } from './interfaces.js';
import { weekStartOf, addDays } from '../core/time.js';
import { randomId } from '../core/crypto.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const iso = (d) => new Date(d).toISOString();
const maxIso = (...xs) => xs.filter(Boolean).sort().pop();

export class MockGlRegistry {
  constructor(register, db) {
    this.base = register.gls.map(({ pin, activationCode, ...g }) => g);
    this.tas = register.tas; this.db = db;
    db.registry ??= { status: {}, added: [] };
  }
  all() { return [...this.base, ...this.db.registry.added].map(g => ({ ...g, status: this.db.registry.status[g.id] ?? g.status })); }
  async list() { return this.all(); }
  async get(id) { return this.all().find(g => g.id === id) ?? null; }
  async findByPhone(phone) { const p = normalisePhone(phone); return this.all().find(g => normalisePhone(g.phone) === p) ?? null; }
  async setStatus(id, status) { this.db.registry.status[id] = status; }
  async _add(gl) { this.db.registry.added.push(gl); }
  taName(taId) { return this.tas.find(t => t.id === taId)?.name ?? taId; }
}

export class MockGroupDataService {
  constructor(membersFx, groups, db, now) { this.members = membersFx.members; this.groups = groups; this.db = db; this.now = now; db.groupData ??= { updatedAt: {} }; }
  async getGroup(groupId) {
    const group = this.groups.find(g => g.id === groupId);
    if (!group) return null;
    return {
      group: clone(group),
      members: clone(this.members.filter(m => m.groupId === groupId)),
      updatedAt: this.db.groupData.updatedAt[groupId] ?? '2026-12-01T00:00:00.000Z',
    };
  }
}

export class MockWorkplanService {
  constructor(workplanFx, membersFx, groups, db, now) {
    this.plans = workplanFx.plans; this.members = membersFx.members; this.groups = groups; this.db = db; this.now = now;
    db.workplan ??= { patches: {}, added: {}, completions: [], changedAt: {} };
  }
  groupMemberIds(glId) {
    const g = this.groups.find(x => x.glId === glId)?.id;
    return this.members.filter(m => m.groupId === g).map(m => m.id);
  }
  async getWeeklyPlan(glId, week) {
    const start = weekStartOf(week);
    const base = [...(this.plans[glId] || []), ...(this.db.workplan.added[glId] || [])];
    const comps = this.db.workplan.completions.filter(c => c.glId === glId && c.week === week);
    const latest = {};
    for (const c of comps) if (!latest[c.itemId] || c.at >= latest[c.itemId].at) latest[c.itemId] = c;
    const items = base.map(it => ({ ...it, ...(this.db.workplan.patches[`${glId}:${it.id}`] || {}) }))
      .filter(p => !p.removed).map(p => ({
        id: p.id, task: p.task, taskType: p.taskType, weight: p.weight ?? 1,
        farmerIds: p.farmerIds === 'all' ? this.groupMemberIds(glId) : (p.farmerIds || []),
        due: iso(addDays(start, p.dueDay ?? 4)),
        status: latest[p.id]?.status ?? 'open',
      }));
    const lastComp = comps.map(c => c.receivedAt).sort().pop();
    return {
      glId, week, approvedAt: iso(start),
      updatedAt: maxIso(iso(start), this.db.workplan.changedAt[glId], lastComp),
      items,
    };
  }
  async submitCompletion(ev) {
    this.db.workplan.completions.push({ ...ev, receivedAt: this.now().toISOString() });
    return { accepted: true };
  }
  async _updateItem(glId, itemId, patch) {
    const k = `${glId}:${itemId}`;
    this.db.workplan.patches[k] = { ...(this.db.workplan.patches[k] || {}), ...patch };
    this.db.workplan.changedAt[glId] = this.now().toISOString();
  }
  async _addItem(glId, item) {
    (this.db.workplan.added[glId] ??= []).push({ id: randomId('p-'), weight: 1, dueDay: 4, farmerIds: [], ...item });
    this.db.workplan.changedAt[glId] = this.now().toISOString();
  }
}

export class MockTaQueueService {
  constructor(db, now) { this.db = db; this.now = now; db.taQueue ??= { threads: {}, cases: {} }; }
  async submitReport(report) {
    const threadId = randomId('th_');
    const at = this.now().toISOString();
    this.db.taQueue.threads[threadId] = { ...report, threadId, status: 'sent', replies: [], receivedAt: at, updatedAt: at };
    return { threadId, status: 'sent' };
  }
  async getReplies(threadId) {
    const t = this.db.taQueue.threads[threadId];
    if (!t) return null;
    return { status: t.status, replies: clone(t.replies), updatedAt: t.updatedAt };
  }
  async submitEscalation(c) {
    const caseId = c.caseId || randomId('case_');
    this.db.taQueue.cases[caseId] = { ...(this.db.taQueue.cases[caseId] || {}), ...c, caseId, updatedAt: this.now().toISOString() };
    return { caseId };
  }
  // ---- demo TA console hooks ----
  async _list(taId) {
    return {
      threads: Object.values(this.db.taQueue.threads).filter(t => !taId || t.taId === taId).sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
      cases: Object.values(this.db.taQueue.cases).filter(c => !taId || c.taId === taId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    };
  }
  async _markSeen(threadId) {
    const t = this.db.taQueue.threads[threadId]; if (!t) return false;
    if (t.status === 'sent') { t.status = 'seen'; t.updatedAt = this.now().toISOString(); }
    return true;
  }
  async _reply(threadId, text, by) {
    const t = this.db.taQueue.threads[threadId]; if (!t) return false;
    const at = this.now().toISOString();
    t.replies.push({ id: randomId('r_'), text, at, by }); t.status = 'answered'; t.updatedAt = at;
    return true;
  }
}

export class MockLearningService {
  constructor(content, db) { this.content = content; this.db = db; db.learning ??= { results: [] }; }
  async getCatalog(region) {
    const crops = this.content.crops.map(c => ({
      id: c.id, name: c.name, regions: c.regions, inRegion: c.regions.includes(region),
      stages: c.stages.map(s => ({ id: s.id, order: s.order, name: s.name, lessons: s.lessons.map(({ body, ...l }) => l) })),
      questions: c.test.questions.length,
    }));
    crops.sort((a, b) => Number(b.inRegion) - Number(a.inRegion)); // region's crops first (AC9.1)
    return { version: this.content.version, crops };
  }
  async getCrop(cropId) {
    const c = this.content.crops.find(x => x.id === cropId);
    return c ? { ...clone(c), version: this.content.version } : null;
  }
  async submitTestResult(r) { this.db.learning.results.push(r); return { accepted: true }; }
}

export class MockAdviceService {
  constructor(adviceFx) { this.fx = adviceFx; }
  async getAdvice({ crop, area, photo, note }) {
    const e = this.fx.entries[crop];
    if (!e || !photo) return { status: 'no_answer', contentVersion: this.fx.contentVersion };
    return { status: 'ok', advice: { diagnosis: e.diagnosis, steps: e.steps }, contentVersion: this.fx.contentVersion, confidence: e.confidence };
  }
  suggested() { return this.fx.suggestedQuestions; }
}
