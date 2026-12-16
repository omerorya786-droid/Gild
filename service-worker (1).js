// Bump CACHE_VERSION whenever you change any file, so phones pick up the update.
const CACHE_VERSION = "gold-ledger-v11";
const SETTINGS_CACHE = "gold-settings";
const FILES = [
  "./",
  "./index.html",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./maskable-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE_VERSION).then((c) =>
      Promise.all(FILES.map((f) => c.add(new Request(f, { cache: "reload" }))))
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_VERSION && k !== SETTINGS_CACHE)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  // Never touch other sites (price APIs must always go to the network).
  if (new URL(req.url).origin !== self.location.origin) return;
  const isPage = req.mode === "navigate";
  e.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      if (isPage) return caches.match("./index.html");
      return fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then((c) => c.put(req, copy));
        return res;
      }).catch(() => caches.match("./index.html"));
    })
  );
});

// ---- notifications ----
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ("focus" in c) return c.focus();
      }
      return self.clients.openWindow("./index.html");
    })
  );
});

// ---- background price check (works only where the browser allows periodic sync) ----
self.addEventListener("periodicsync", (e) => {
  if (e.tag === "gold-check") e.waitUntil(bgCheck());
});

async function bgCheck() {
  const store = await caches.open(SETTINGS_CACHE);
  const saved = await store.match("settings.json");
  if (!saved) return;
  const s = await saved.json();
  if (!s.notify) return;
  const cur = (s.cur || "USD").toUpperCase();
  const [g, fx] = await Promise.all([
    fetch("https://api.gold-api.com/price/XAU", { cache: "no-store" }).then((r) => r.json()),
    cur === "USD"
      ? Promise.resolve({ rates: { USD: 1 } })
      : fetch("https://open.er-api.com/v6/latest/USD", { cache: "no-store" }).then((r) => r.json())
  ]);
  const oz = Number(g && g.price);
  const rate = fx && fx.rates ? Number(fx.rates[cur]) : NaN;
  if (!(oz > 0) || !(rate > 0)) return;
  const price = (oz / 31.1034768) * ((Number(s.karat) || 21) / 24) * rate * (1 + (Number(s.adj) || 0) / 100);
  const now = Date.now();
  s.alert = s.alert || {};
  const fmt = (n) => Math.round(n).toLocaleString("en-US");
  const jobs = [];
  if (s.tSell > 0 && price >= s.tSell && now - (s.alert.sell || 0) > 6 * 36e5) {
    s.alert.sell = now;
    jobs.push(self.registration.showNotification("وقت فروش 🔔", {
      body: "قیمت " + fmt(price) + " به هدف فروش (" + fmt(s.tSell) + ") رسید.",
      icon: "icon-192.png", badge: "icon-192.png", tag: "gold-alert", renotify: true, lang: "fa", dir: "rtl"
    }));
  }
  if (s.tBuy > 0 && price <= s.tBuy && now - (s.alert.buy || 0) > 6 * 36e5) {
    s.alert.buy = now;
    jobs.push(self.registration.showNotification("وقت خرید 🔔", {
      body: "قیمت " + fmt(price) + " به هدف خرید (" + fmt(s.tBuy) + ") رسید.",
      icon: "icon-192.png", badge: "icon-192.png", tag: "gold-alert", renotify: true, lang: "fa", dir: "rtl"
    }));
  }
  if (jobs.length) {
    await Promise.all(jobs);
    await store.put("settings.json", new Response(JSON.stringify(s), { headers: { "Content-Type": "application/json" } }));
  }
}
