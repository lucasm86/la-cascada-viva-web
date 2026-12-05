// Service worker de La Cascada Viva (PWA).
// - La página (HTML) va primero a la red y, sin conexión, usa la última copia.
// - Los archivos con hash (assets/index-*.js, *.css) se guardan la primera vez
//   que se piden y después salen del caché. Los que no tienen hash (mapa base,
//   mosaicos, íconos) salen del caché pero se actualizan por detrás.
// - Nada de otros sitios (el clima) pasa por acá: sin conexión, el clima usa
//   su modo simulado como siempre.
const VERSION = "v1";
const PAGES = `cascada-pages-${VERSION}`;
const STATIC = `cascada-static-${VERSION}`;
const CORE = [
  "./manifest.webmanifest",
  "./favicon.svg",
  "./icons/icon-192.png",
  "./assets/maps/base-isometric.webp",
];
const HASHED = /-[A-Za-z0-9_-]{8}\.(js|css)$/;
// Tope de mosaicos de alta resolución guardados (para no llenar el teléfono).
const MAX_TILES = 160;

self.addEventListener("install", (event) => {
  event.waitUntil(
    Promise.all([
      caches.open(PAGES).then((c) => c.add("./")),
      caches.open(STATIC).then((c) => c.addAll(CORE)),
    ]).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (k) => k.startsWith("cascada-") && k !== PAGES && k !== STATIC,
            )
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trimTiles(cache) {
  const keys = (await cache.keys()).filter((r) => r.url.includes("/tiles/"));
  for (let i = 0; i < keys.length - MAX_TILES; i++) await cache.delete(keys[i]);
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Página: red primero, caché si no hay conexión.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(PAGES).then((c) => c.put("./", copy));
          }
          return res;
        })
        .catch(() =>
          caches
            .match("./", { cacheName: PAGES })
            .then((r) => r || Response.error()),
        ),
    );
    return;
  }

  // Archivos estáticos: caché primero; los que no tienen hash se refrescan por detrás.
  if (
    url.pathname.includes("/assets/") ||
    url.pathname.includes("/icons/") ||
    url.pathname.endsWith(".svg") ||
    url.pathname.endsWith(".webmanifest")
  ) {
    event.respondWith(
      caches.open(STATIC).then(async (cache) => {
        const hit = await cache.match(req);
        const refresh = () =>
          fetch(req)
            .then(async (res) => {
              if (res.ok && res.type === "basic") {
                await cache.put(req, res.clone());
                if (url.pathname.includes("/tiles/")) await trimTiles(cache);
              }
              return res;
            })
            .catch(() => undefined);
        if (hit) {
          if (!HASHED.test(url.pathname)) event.waitUntil(refresh());
          return hit;
        }
        return (await refresh()) || Response.error();
      }),
    );
  }
});
