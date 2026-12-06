// Permite abrir la app sin señal. Guarda solo las pantallas (nunca datos ni /api).
const CACHE = 'checador-pantallas-v1';

/** Guarda la página y los archivos que usa, para que la copia sin señal siempre esté completa. */
async function guardar(respuesta) {
  const html = await respuesta.clone().text();
  const archivos = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
  const c = await caches.open(CACHE);
  await Promise.all(archivos.map(async (a) => { if (!await c.match(a)) await c.add(a); }));
  await c.put('/', respuesta);
  for (const k of await c.keys()) {
    const p = new URL(k.url).pathname;
    if (p.startsWith('/assets/') && !archivos.includes(p)) await c.delete(k);
  }
}

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(fetch('/', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error('sin página'); return guardar(r); }));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request);
        if (r.ok && (r.headers.get('content-type') ?? '').includes('html')) e.waitUntil(guardar(r.clone()).catch(() => {}));
        return r;
      } catch (err) {
        const copia = await caches.match('/');
        if (copia) return copia;
        throw err;
      }
    })());
  } else if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(e.request).then((r) => r ?? fetch(e.request)));
  }
});

// Avisos de Mi checador (Web Push). El texto no lleva horas ni datos sensibles: al tocarlo se abre la app.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data?.json() ?? {}; } catch { d = { cuerpo: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Codiwork', {
    body: d.cuerpo || 'Tienes un aviso en Mi checador.',
    icon: '/icono-192.png',
    badge: '/icono-192.png',
    data: { url: d.url || '/#/mi' },
    tag: 'codiwork-aviso',
    renotify: true,
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/#/mi', self.location.origin).href;
  e.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = abiertas.find((c) => new URL(c.url).origin === self.location.origin);
    if (app) { await app.focus(); return app.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
