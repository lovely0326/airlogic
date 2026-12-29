// Service worker: network-first for shell files so updates reach every device automatically.
const CACHE = "airlogic-field-v1.2zzn";
const SHELL = ["./mobile.html", "./airlogic-ds.css", "./field.html", "./quote-calc.js", "./sync.js", "./pdf-readings.js", "./vendor/supabase.js", "./vendor/591.supabase.js", "./vendor/pdf.min.mjs", "./vendor/pdf.worker.min.mjs", "./field.js", "./manifest.webmanifest", "./icon.svg", "./logo-arc.png", "./logo-needle.png", "./logo-word.png","./logo-dark-arc.png", "./logo-dark-word.png", "./logo.png", "./emblem.png", "./icon-192.png", "./config.js"];
const CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/dist/umd/supabase.js";

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map((u) => cache.add(u).catch(() => {})));
    await cache.add(new Request(CDN, { mode: "no-cors" })).catch(() => {});
    self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
    // Tell all open pages to reload so they get the new version immediately.
    const clients = await self.clients.matchAll({ type: "window" });
    clients.forEach((c) => c.postMessage({ type: "SW_UPDATED" }));
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Live data (Supabase) always goes to the network.
  if (url.hostname.endsWith("supabase.co")) return;

  const isShell = SHELL.some((s) => url.pathname.endsWith(s.replace("./", "/")));

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);

    if (isShell && navigator.onLine) {
      // Network-first for shell files: always try to get the latest version.
      try {
        const res = await fetch(req);
        if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
        return res;
      } catch (e) {
        return (await cache.match(req, { ignoreSearch: true })) || Response.error();
      }
    }

    // Cache-first for everything else (CDN, icons, etc.).
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && (res.ok || res.type === "opaque")) cache.put(req, res.clone()).catch(() => {});
      return res;
    } catch (e) {
      if (req.mode === "navigate") return (await cache.match("./mobile.html")) || (await cache.match("./field.html")) || Response.error();
      return Response.error();
    }
  })());
});
