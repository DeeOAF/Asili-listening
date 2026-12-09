// GL App shell: boot, mode (mock-in-browser or server), session, sync, router, inactivity lock.
import { createI18n } from './core/i18n.js';
import { createLogger } from './core/log.js';
import { IdbKV, MemoryKV } from './core/store.js';
import { Session, MetaStore } from './core/session.js';
import { SyncEngine } from './core/sync.js';
import { mergeFlags, statusOf, memberFacts } from './core/rules.js';
import { Backend } from './services/backend.js';
import { LocalTransport, HttpTransport, ApiClient } from './services/transport.js';
import { BrowserSpeechService } from './services/speech.js';
import { h, icon, clear } from './ui/dom.js';
import { toast } from './ui/components.js';
import { loginScreen, lockScreen, consentScreen, welcomeScreen } from './ui/screens/home.js';
import { membersScreen } from './ui/screens/members.js';
import { yieldScreen } from './ui/screens/yield.js';
import { msaidiziScreen, adviceFlowScreen } from './ui/screens/msaidizi.js';
import { trainingsScreen, cropScreen, lessonScreen, testScreen, trainingPhotoScreen } from './ui/screens/trainings.js';
import { reportsScreen, newReportScreen, threadScreen } from './ui/screens/reports.js';
import { settingsScreen, demoScreen } from './ui/screens/settings.js';

const json = (p) => fetch(p).then(r => { if (!r.ok) throw new Error(p); return r.json(); });
const DEMO_ADMIN_KEY = 'demo-admin-key-not-a-secret';
const CONSENT_VERSION = 1;

// Routes: pattern -> { screen, tab, live (re-render after a sync), title key }
const ROUTES = [
  ['home', { screen: welcomeScreen, tab: 'home', live: true, title: 'nav.home' }],
  ['members', { screen: membersScreen, tab: 'members', live: true, title: 'members.title' }],
  ['yield', { screen: yieldScreen, tab: 'yield', title: 'yield.title' }],
  ['msaidizi', { screen: msaidiziScreen, tab: 'msaidizi', title: 'msaidizi.title' }],
  ['msaidizi/problem', { screen: adviceFlowScreen, tab: 'msaidizi', title: 'advice.title' }],
  ['trainings', { screen: trainingsScreen, tab: 'trainings', title: 'trainings.title' }],
  ['trainings/photo', { screen: trainingPhotoScreen, tab: 'trainings', title: 'tphoto.title' }],
  ['trainings/:crop', { screen: cropScreen, tab: 'trainings', title: 'trainings.guide' }],
  ['trainings/:crop/lesson/:lesson', { screen: lessonScreen, tab: 'trainings', title: 'trainings.lesson' }],
  ['trainings/:crop/test', { screen: testScreen, tab: 'trainings', title: 'test.title' }],
  ['reports', { screen: reportsScreen, tab: 'home', live: true, title: 'reports.title' }],
  ['reports/new', { screen: newReportScreen, tab: 'home', title: 'reports.new' }],
  ['reports/:id', { screen: threadScreen, tab: 'home', live: true, title: 'reports.thread' }],
  ['settings', { screen: settingsScreen, tab: null, live: true, title: 'settings.title' }],
  ['demo', { screen: demoScreen, tab: null, title: 'demo.title', open: true }],
];

function match(full) {
  const [path, query = ''] = full.split('?');
  const qs = Object.fromEntries(new URLSearchParams(query));
  const parts = path.split('/').filter(Boolean);
  for (const [pat, def] of ROUTES) {
    const pp = pat.split('/');
    if (pp.length !== parts.length) continue;
    const params = {};
    if (pp.every((p, i) => (p.startsWith(':') ? ((params[p.slice(1)] = decodeURIComponent(parts[i])), true) : p === parts[i]))) return { def, params: { ...qs, ...params } };
  }
  return { def: ROUTES[0][1], params: qs };
}

async function boot() {
  const [appConfig, flagDefaults, statusRules, taskTypes, yieldFactors, sw, en] = await Promise.all([
    json('config/app-config.json'), json('config/flags.json'), json('config/status-rules.json'),
    json('config/task-types.json'), json('config/yield-factors.json'), json('i18n/sw.json'), json('i18n/en.json'),
  ]);
  const meta = new MetaStore(localStorage);
  const i18n = createI18n({ sw, en }, meta.get('lang', 'sw'));
  document.documentElement.lang = i18n.lang;
  const log = createLogger((l) => console.debug(l), { app: 'gl-app' });
  const demo = { offline: meta.get('demoOffline', false) };
  const online = () => navigator.onLine && !demo.offline;

  // Mode: if server.js answers on ./api, use it; otherwise run the mock backend in the browser.
  let mode = 'local', transport, backend = null;
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 1500);
    const r = await fetch('api/health', { signal: ctl.signal, cache: 'no-store' });
    if (r.ok && (await r.json()).data?.status === 'ok') mode = 'http';
  } catch {}
  if (mode === 'http') {
    const http = new HttpTransport('api');
    transport = { send: (op, p, a) => { if (!a.adminKey && !online()) throw Object.assign(new Error('network'), { code: 'network' }); return http.send(op, p, a); } };
  } else {
    const [register, members, workplan, content, advice] = await Promise.all(['register', 'members', 'workplan', 'content', 'advice'].map(f => json(`fixtures/${f}.json`)));
    let saveT;
    const state = JSON.parse(localStorage.getItem('glapp.mockserver') || 'null') || undefined;
    backend = new Backend({ register, members, workplan, content, advice, flags: flagDefaults, appConfig, taskTypes }, {
      state, adminKey: DEMO_ADMIN_KEY, log,
      onChange: (db) => { clearTimeout(saveT); saveT = setTimeout(() => localStorage.setItem('glapp.mockserver', JSON.stringify(db)), 300); },
    });
    transport = new LocalTransport(backend, { online, latencyMs: 250 });
  }
  const api = new ApiClient(transport);
  if (mode === 'local') api.adminKey = DEMO_ADMIN_KEY;
  let kv;
  try { kv = new IdbKV('gl-app'); await kv.keys(); } catch { kv = new MemoryKV(); }
  const session = new Session({ meta, kv, api, cfg: appConfig });

  const app = {
    mode, backend, api, session, meta, i18n, log, demo, online,
    cfg: appConfig, rules: { statusRules, taskTypes, yieldFactors }, flagDefaults,
    t: i18n.t, pick: i18n.pick,
    sync: null, cache: {},
    speech: new BrowserSpeechService(window),
    get store() { return session.store; },
    flags: () => mergeFlags(flagDefaults, app.cache.flags || {}),
    consent: () => app.cache.consent,
    statusColour: (s) => statusRules.colours[s] || '#5A6461',
    memberStatus: (m) => statusOf(memberFacts(m, appConfig.VISITS_PER_SEASON, seasonProgress()), statusRules),
    go: (path) => { if (location.hash === `#/${path}`) render(); else location.hash = `#/${path}`; },
    back: () => (history.length > 1 ? history.back() : app.go('home')),
    rerender: () => render(),
    toast,
    setLang: (l) => { i18n.setLang(l); meta.set('lang', l); document.documentElement.lang = l; render(); },
    async enqueue(type, payload, msgKey = 'sync.saved') {
      const ev = await app.sync.enqueue(type, payload);
      await app.loadCache(); // so the next screen already shows it as "saved"
      toast(app.t(online() ? msgKey : 'sync.saved_offline'));
      return ev;
    },
    async loadCache() {
      for (const k of ['plan', 'members', 'threads', 'flags', 'catalog', 'profile', 'tests', 'photos', 'yield']) app.cache[k] = await session.store.get(`cache:${k}`);
      app.cache.consent = await session.store.get('consent');
      app.cache.outbox = await app.sync.outbox();
      app.cache.syncStatus = await app.sync.status();
      if (app.cache.profile) session.profile = app.cache.profile;
    },
    async startSession() {
      app.sync?.stop();
      app.sync = new SyncEngine({ store: session.store, api, cfg: appConfig, log });
      app.sync.on(async (type) => {
        if (type === 'deactivated') return onDeactivated();
        if (type === 'unauthorized') return; // token expired: next unlock refreshes it
        if (type === 'pushed') app.sync.pull(); // fetch thread ids and statuses for what was just sent
        await app.loadCache(); drawChrome();
        if (type === 'pulled' && current?.def.live && !document.querySelector('.sheet')) render();
      });
      await app.loadCache();
      lastActive = Date.now();
      render();
      if (online()) app.sync.syncAll();
    },
    async logoutLock() { session.lock(); app.sync?.stop(); render(); },
    async switchAccount() { await session.wipe(); app.sync?.stop(); app.sync = null; app.cache = {}; render(); },
    async saveConsent(scopes) {
      const c = { ...scopes, version: CONSENT_VERSION, at: new Date().toISOString() };
      await session.store.set('consent', c); app.cache.consent = c;
      await app.sync.enqueue('consent', { scopes, version: CONSENT_VERSION });
      render();
    },
    setDemoOffline(v) { demo.offline = v; meta.set('demoOffline', v); drawChrome(); if (!v && app.sync) app.sync.syncAll(); },
  };
  window.__glapp = app; // for the Playwright smoke test and debugging

  function seasonProgress() { return 0.67; } // TO CONFIRM: comes with the season calendar (status rules use it)

  async function onDeactivated() {
    await session.wipe(); app.sync?.stop(); app.sync = null; app.cache = {};
    render(); toast(app.t('login.deactivated'), 'warn');
  }

  // ---------- chrome ----------
  const root = document.getElementById('app');
  let current = null;
  const top = h('header', { class: 'topbar' });
  const main = h('main', { id: 'main', tabindex: '-1' });
  const nav = h('nav', { class: 'tabbar', 'aria-label': 'Main' });
  root.append(top, main, nav);

  function drawChrome() {
    const shell = session.unlocked && app.cache.consent;
    document.body.classList.toggle('shell', !!shell);
    clear(top); clear(nav);
    const off = !online();
    const st = app.cache.syncStatus || {};
    const syncState = off ? 'offline' : st.pending ? 'pending' : st.stale ? 'stale' : 'ok';
    const isHome = !current || current.def.tab === 'home' && current.def.screen === welcomeScreen;
    top.append(
      shell && !isHome ? h('button', { class: 'icon-btn', type: 'button', 'aria-label': app.t('common.back'), onClick: app.back }, icon('back')) : h('span', { class: 'brandmark' }, 'Tupande'),
      h('h1', { class: 'top-title' }, shell && current && !isHome ? app.t(current.def.title) : ''),
      h('div', { class: 'top-actions' },
        h('button', { type: 'button', class: 'lang', 'aria-label': app.t('settings.language'), onClick: () => app.setLang(i18n.lang === 'sw' ? 'en' : 'sw') },
          h('b', { class: i18n.lang === 'sw' ? 'on' : '' }, 'SW'), h('span', {}, '·'), h('b', { class: i18n.lang === 'en' ? 'on' : '' }, 'EN')),
        shell ? h('button', { type: 'button', class: `sync-pill s-${syncState}`, onClick: () => app.go('settings'), 'aria-label': app.t(`sync.state.${syncState}`) },
          h('i', { class: 'dot' }), h('span', {}, st.pending && !off ? app.t('sync.pending_n', { n: st.pending }) : app.t(`sync.state.${syncState}`))) : null));
    if (shell) {
      const tabs = [['home', 'home', 'nav.home'], ['members', 'people', 'nav.members'], ['yield', 'chart', 'nav.yield'], ['msaidizi', 'chat', 'nav.msaidizi'], ['trainings', 'book', 'nav.trainings']];
      for (const [r, ic, key] of tabs) {
        nav.append(h('a', { href: `#/${r}`, class: 'tab', 'aria-current': current?.def.tab === r ? 'page' : null }, icon(ic), h('span', {}, app.t(key))));
      }
    }
  }

  async function render() {
    const path = location.hash.replace(/^#\/?/, '');
    current = match(path || 'home');
    let view;
    try {
      if (current.def.open && !session.unlocked) view = await current.def.screen(app, current.params);
      else if (!session.unlocked) view = session.hasLocalAccount ? await lockScreen(app) : await loginScreen(app);
      else if (!app.cache.consent) view = await consentScreen(app);
      else view = await current.def.screen(app, current.params);
    } catch (err) {
      log.error('render_failed', { route: path, message: err.message });
      view = h('div', { class: 'wrap pad' }, h('p', { class: 'warn-box' }, app.t('common.error')));
    }
    drawChrome();
    clear(main).append(view);
    main.scrollTop = 0; window.scrollTo(0, 0);
  }

  window.addEventListener('hashchange', render);
  window.addEventListener('online', () => { drawChrome(); app.sync?.syncAll(); });
  window.addEventListener('offline', drawChrome);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && session.unlocked && online()) app.sync?.syncAll(); });
  setInterval(() => { if (session.unlocked && online()) app.sync?.syncAll(); }, appConfig.SYNC_INTERVAL_MS);

  // Inactivity timeout (AC1.5): after N minutes without a touch, lock and ask for the PIN.
  let lastActive = Date.now();
  for (const e of ['pointerdown', 'keydown', 'touchstart']) document.addEventListener(e, () => { lastActive = Date.now(); }, { passive: true });
  setInterval(() => {
    if (session.unlocked && Date.now() - lastActive > appConfig.SESSION_TIMEOUT_MINUTES * 60e3) {
      document.querySelectorAll('.sheet').forEach(s => s.remove());
      app.logoutLock();
    }
  }, 15000);

  await render();
  document.getElementById('boot')?.remove();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot().catch((err) => {
  const b = document.getElementById('boot');
  if (b) b.textContent = 'Imeshindwa kufungua programu. Failed to start: ' + err.message;
});
