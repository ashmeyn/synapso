/* Caches only the public, versioned teaching shell. Never cache requests with a session or learner content. */
'use strict';
const scope = new URL(self.registration.scope);
const build = '__SYN_CACHE_VERSION__';
const prefix = 'synapso-shell:' + scope.href + ':';
const cacheName = prefix + build;
const hashes = __SYN_ASSET_HASHES__;
const urls = Object.keys(hashes).map(file => new URL(file, scope).href);
const entry = new URL('index.html', scope).href;
const staticAssets = new Set(urls.filter(url => url !== entry));

async function hexSha(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    n => n.toString(16).padStart(2, '0')).join('');
}
const cached = url => caches.match(url,{cacheName});
async function complete() {
  return (await Promise.all(urls.map(cached))).every(Boolean);
}
let populating;
function populate() {
  if (populating) return populating;
  populating = (async () => {
    if (await complete()) return;
    // Pages can be between releases. Validate every public asset before writing any of them.
    const assets = await Promise.all(Object.entries(hashes).map(async ([file,hash]) => {
      const url = new URL(file, scope).href;
      const response = await fetch(url,{cache:'reload',credentials:'omit',redirect:'error'});
      if (!response.ok || await hexSha(await response.clone().arrayBuffer()) !== hash) {
        throw new Error('Public asset unavailable or version changed: ' + file);
      }
      return [url,response];
    }));
    const cache = await caches.open(cacheName);
    try {
      for (const [url,response] of assets) await cache.put(url,response);
    } catch (error) {
      // Only remove this incomplete release, not the last activated build.
      await caches.delete(cacheName);
      throw error;
    }
  })().finally(() => { populating = undefined; });
  return populating;
}
self.addEventListener('install', event => event.waitUntil(populate()));
self.addEventListener('activate', event => event.waitUntil((async () => {
  const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName);
  await Promise.all(old.map(key => caches.delete(key)));
  await self.clients.claim();
})()));

self.addEventListener('message', event => {
  const port = event.ports[0], type = event.data?.type;
  if (!port || (type !== 'synapso:offline-status' && type !== 'synapso:offline-repair')) return;
  event.waitUntil((async () => {
    let ready = false;
    try {
      if (type === 'synapso:offline-repair' && event.data.build === build) await populate();
      ready = await complete();
    } catch (_) {}
    port.postMessage({build,complete:ready});
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== scope.origin || url.search || req.headers.has('Authorization')) return;
  // WebKit can include #phone/#next in a navigation request. Ignore the fragment for this
  // exact cache lookup only; fetch the original Request and leave the browser's URL intact.
  const navigation = req.mode === 'navigate' ? url.href.split('#', 1)[0] : null;
  if (navigation === scope.href || navigation === entry) {
    event.respondWith((async () => {
      let online;
      try {
        online = await fetch(req);
        if (online.status < 500) return online;
      } catch (_) {}
      return await cached(entry).catch(() => undefined) || online ||
        new Response('Офлайн-копия ещё не сохранена. Открой Synapso со связью.', {
          status:503, headers:{'Content-Type':'text/plain; charset=utf-8'}
        });
    })());
  } else if (staticAssets.has(url.href)) {
    event.respondWith((async () => (await cached(url.href).catch(() => undefined)) || fetch(req))());
  }
});
