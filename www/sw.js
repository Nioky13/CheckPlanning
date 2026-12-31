// Réseau d'abord : une mise à jour s'affiche tout de suite, le cache ne sert que hors-ligne.
const CACHE = 'security-planning-v6';
const ASSETS = ['./', './style.css', './engine.js', './parser.js', './app.js', './manifest.json', './icons/logo.svg', './icons/icon-192.png', './vendor/pdf.min.js', './vendor/pdf.worker.min.js'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil((async () => {
  const old = (await caches.keys()).filter(k => k !== CACHE);
  await Promise.all(old.map(k => caches.delete(k)));
  await self.clients.claim();
  // Première ouverture après la v5 : son cache affichait encore l'ancienne page, on la recharge.
  if (old.length) (await self.clients.matchAll({ type: 'window' })).forEach(c => c.navigate(c.url));
})()));
self.addEventListener('fetch', e => {
  if (e.request.method === 'GET') e.respondWith(fetch(e.request).catch(async () => (await caches.match(e.request)) || Response.error()));
});
