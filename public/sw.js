// Guarda só a "casca" do app (rede primeiro). Dados ao vivo e mapa nunca são guardados aqui.
const NOME = 'movtest-v14';
const CASCA = ['./', 'estilo.css', 'app.js', 'ui.js', 'mapa.js', 'navegacao.js', 'ordenar.js', 'busca.js', 'aparelho.js', 'icone.svg',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/icones.js', 'vendor/poppins-400.woff2', 'vendor/poppins-500.woff2', 'vendor/poppins-600.woff2', 'vendor/poppins-800.woff2'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(NOME).then((c) => c.addAll(CASCA)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((nomes) => Promise.all(nomes.filter((n) => n !== NOME).map((n) => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); caches.open(NOME).then((c) => c.put(e.request, copia)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
// tocar na notificação volta para o app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((abas) => (abas[0] ? abas[0].focus() : self.clients.openWindow('./'))));
});
