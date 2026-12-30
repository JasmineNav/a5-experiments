// 更新页面或内置题库资源时，递增缓存版本，避免混用不同版本的文件。
const cacheName = 'a5-mh-shell-v9';
const assets = new Set([
  '/', '/ipad', '/vendor/fflate.js',
  ...['admin.css', 'app.js', 'bank.js', 'session.js', 'storage.js', 'subtraction.js', 'media.js'].map(name => `/r9/${name}`),
  '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/demo/bank.json',
  ...Array.from({ length: 15 }, (_, i) => `/demo/audio/M${String(i + 1).padStart(2, '0')}.wav`),
  ...Array.from({ length: 5 }, (_, i) => `/subtraction/MH-SUB-0${i + 1}.zip`),
]);
self.addEventListener('install', e => e.waitUntil((async () => {
  const cache = await caches.open(cacheName);
  await cache.addAll([...assets]);
  await self.skipWaiting();
})()));
self.addEventListener('activate', e => e.waitUntil((async () => {
  await Promise.all((await caches.keys()).filter(name => name.startsWith('a5-mh-shell-') && name !== cacheName).map(name => caches.delete(name)));
  await self.clients.claim();
})()));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const aliases = { '/admin': '/', '/admin/': '/', '/ipad.html': '/ipad', '/ipad/': '/ipad' };
  const path = aliases[url.pathname] ?? url.pathname;
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !assets.has(path)) return;
  e.respondWith(caches.open(cacheName).then(async cache => await cache.match(path) ?? fetch(e.request)));
});
self.addEventListener('message', e => {
  if (e.data === 'a5-offline-version') e.ports[0]?.postMessage(cacheName);
});
