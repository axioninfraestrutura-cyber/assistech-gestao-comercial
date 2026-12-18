// Service worker do app dos técnicos: só deixa o app instalável e mostra um aviso sem internet.
// Não guarda dados em cache (os chamados vêm sempre atualizados do servidor).
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:sans-serif;background:#1e1a78;color:#fff;display:grid;place-items:center;height:100vh;margin:0;text-align:center"><div><h2>Sem internet</h2><p>Verifique a conexão e tente de novo.</p><button onclick="location.reload()" style="padding:12px 24px;border-radius:10px;border:0;font-size:16px">Tentar de novo</button></div>',
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});

// toque numa notificação: abre (ou traz para frente) o app no chamado
self.addEventListener('notificationclick', ev => {
  ev.notification.close();
  const url = ev.notification.data?.url || './';
  ev.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(lista => {
    for (const c of lista) if (c.url.includes('/assisprint/app/')) { c.navigate(url); return c.focus(); }
    return clients.openWindow(url);
  }));
});
