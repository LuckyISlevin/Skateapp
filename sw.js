/*
 * Service Worker: App offline startbar machen.
 * Strategie "Netz zuerst, Cache als Rückfall": online kommt immer die neueste Version
 * (wichtig, weil wir oft ändern), offline läuft die zuletzt geladene.
 * Die Seite selbst wird immer beim Server geprüft (no-cache), sonst hält der HTTP-Cache alte Versionen fest.
 * version.json (Update-Prüfung) und Anfragen an die GitHub-API (Log-Upload) werden nicht angefasst.
 */
const CACHE = 'flipphone-v0.19';
const SHELL = ['./', 'index.html', 'style.css', 'game.css', 'engine.js', 'sim.js', 'viz.js', 'app.js', 'game.js',
  'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.endsWith('/version.json')) return;
  e.respondWith(
    (req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache' }) : fetch(req))
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match('index.html')))
  );
});
