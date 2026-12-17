/* Caches only the public, versioned teaching shell. Never cache requests with a session or learner content. */
'use strict';
const scope = new URL(self.registration.scope);
const prefix = 'synapso-shell:' + scope.href + ':';
const cacheName = prefix + '__SYN_CACHE_VERSION__';
const expectedHtml = '__SYN_HTML_SHA256__';
const files = ['index.html','manifest.webmanifest','icon.svg','apple-touch-icon.png','icon-192.png','icon-512.png'];
const urls = files.map(file => new URL(file, scope).href);
const entry = urls[0];
const staticAssets = new Set(urls.slice(1));

async function hexSha(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
}
self.addEventListener('install', event => event.waitUntil((async () => {
  const assets = await Promise.all(urls.map(async url => {
    const response = await fetch(url, {cache:'reload', credentials:'omit', redirect:'error'});
    if (!response.ok) throw new Error('Public asset unavailable: ' + url);
    return response;
  }));
  // Pages can be briefly between deployments. Never promise that a mixed build works offline.
  if (await hexSha(await assets[0].clone().arrayBuffer()) !== expectedHtml) throw new Error('Page version changed during installation');
  const cache = await caches.open(cacheName);
  await Promise.all(urls.map((url,i)=>cache.put(url,assets[i])));
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName);
  await Promise.all(old.map(key => caches.delete(key)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== scope.origin || url.search) return;
  if (req.mode === 'navigate' && (url.href === scope.href || url.href === entry)) {
    event.respondWith((async () => {
      try { return await fetch(req); }
      catch (_) {
        const saved = await (await caches.open(cacheName)).match(entry);
        return saved || new Response('Офлайн-копия ещё не сохранена. Открой Synapso со связью.', {
          status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}
        });
      }
    })());
  } else if (staticAssets.has(url.href)) {
    event.respondWith((async () => (await (await caches.open(cacheName)).match(url.href)) || fetch(req))());
  }
});
