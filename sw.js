const CACHE = "gastos-pwa-v24";
// Keep the script versions in sync with index.html when releasing a new shell.
const ASSETS = [
  "./", "./index.html", "./finance.js?v=24", "./storage.js?v=24", "./variants.js?v=24", "./photos.js?v=24", "./app.js?v=24",
  "./styles.css?v=24", "./fonts/dm-sans.woff2", "./fonts/archivo-black.woff2",
  "./manifest.json", "./icon-192.png", "./icon-512.png"
];
const scope = self.registration.scope;
const files = new Set(ASSETS.map(path => new URL(path, scope).href));

self.addEventListener("install", event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS.map(path => new Request(new URL(path, scope), { cache: "reload" })));
  })());
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith("gastos-pwa-") && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const { request } = event;
  if (request.method !== "GET" || request.cache === "no-store") return;
  const url = new URL(request.url);
  if (request.mode === "navigate") url.search = "";
  if (!files.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    return (await cache.match(url.href)) || fetch(request);
  })());
});
