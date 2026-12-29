const CACHE = "airlogic-admin-v12-59";   // own cache name, so it never clears the stable admin's cache
const SHELL = ["./", "./index.html", "./airlogic-ds.css", "../config.js", "../icon.svg", "./logo.png", "./emblem.png", "./logo-dark-arc.png", "./logo-needle.png"];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => cache.add(u).catch(() => {})));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("airlogic-admin-v12") && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach((c) => c.postMessage({ type: "SW_UPDATED" }));
  })());
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.hostname.endsWith("supabase.co")) return;

  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (navigator.onLine) {
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch {}
    }
    return (await cache.match(req, { ignoreSearch: true })) || Response.error();
  })());
});
