// Offline support. App files: network first, so your edits show up after a reload.
// MediaPipe library: cache first (the version is pinned). Models are cached by models.js.
const APP = 'a50-app-6';
const LIB = 'a50-lib-1.3.0';
const LIB_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0';
const APP_FILES = ['./', 'index.html', 'styles.css', 'app.js', 'advanced.js', 'config.js', 'models.js', 'camera.js', 'tracker.js', 'recognition-core.js', 'live-recognition.js', 'perf.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
const LIB_FILES = ['/vision_bundle.mjs', '/wasm/vision_wasm_internal.js', '/wasm/vision_wasm_internal.wasm'].map(f => LIB_BASE + f);

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    await (await caches.open(APP)).addAll(APP_FILES);
    // About 15 MB. If it fails, the app still installs and caches these on first use.
    try { await (await caches.open(LIB)).addAll(LIB_FILES); } catch (err) { console.warn(err); }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if ((key.startsWith('a50-app-') && key !== APP) || (key.startsWith('a50-lib-') && key !== LIB)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', e => {
  const { request } = e;
  if (request.method !== 'GET') return;
  if (request.url.startsWith(LIB_BASE)) {
    e.respondWith((async () => {
      const cache = await caches.open(LIB);
      const hit = await cache.match(request.url);
      if (hit) return hit;
      const res = await fetch(request.url);
      if (res.ok) await cache.put(request.url, res.clone());
      return res;
    })());
  } else if (new URL(request.url).origin === location.origin) {
    e.respondWith((async () => {
      const cache = await caches.open(APP);
      try {
        const res = await fetch(request);
        if (res.ok) await cache.put(request, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(request, { ignoreSearch: true });
        if (hit) return hit;
        throw err;
      }
    })());
  }
});
