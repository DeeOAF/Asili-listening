// Offline-first shell (NFR1). App files are cached on install and served cache-first, refreshed in
// the background. API calls are never cached: the app's own sync queue handles them.
const VERSION = 'gl-app-v0.1.0';
const SHELL = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'assets/tupande-by-oaf-horizontal.png',
  'config/app-config.json', 'config/flags.json', 'config/status-rules.json', 'config/task-types.json', 'config/yield-factors.json',
  'i18n/sw.json', 'i18n/en.json',
  'fixtures/register.json', 'fixtures/members.json', 'fixtures/workplan.json', 'fixtures/content.json', 'fixtures/advice.json',
  'src/app.js', 'src/core/crypto.js', 'src/core/i18n.js', 'src/core/log.js', 'src/core/measure.js', 'src/core/photo.js',
  'src/core/rules.js', 'src/core/session.js', 'src/core/store.js', 'src/core/sync.js', 'src/core/time.js', 'src/core/training.js',
  'src/core/voice.js', 'src/core/yieldcalc.js',
  'src/services/backend.js', 'src/services/interfaces.js', 'src/services/mocks.js', 'src/services/speech.js', 'src/services/transport.js',
  'src/ui/dom.js', 'src/ui/components.js', 'src/ui/screens/home.js', 'src/ui/screens/members.js', 'src/ui/screens/msaidizi.js',
  'src/ui/screens/reports.js', 'src/ui/screens/settings.js', 'src/ui/screens/trainings.js', 'src/ui/screens/yield.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'gl-fonts').map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.pathname.includes('/api')) return;
  if (url.host.includes('fonts.g')) { // fonts: cache when first seen, so they work offline later
    e.respondWith(caches.open('gl-fonts').then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { c.put(e.request, r.clone()); return r; })));
    return;
  }
  if (url.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => hit);
    return hit || net;
  }));
});
