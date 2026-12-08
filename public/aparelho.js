// O que depende do aparelho: notificações, compartilhar e abrir links fora do app.
// No app Android, window.MovTestApp faz o trabalho nativo (a janela do app não tem a API Notification).
export const app = () => globalThis.window?.MovTestApp || null;

/** 'sim', 'nao' ou 'pedindo' (o Android responde depois) */
export async function pedirAvisos() {
  const n = app();
  if (n) {
    if (n.podeNotificar()) return 'sim';
    n.pedirNotificacao();
    return 'pedindo';
  }
  if (!('Notification' in window)) return 'nao';
  try { if (Notification.permission === 'default') await Notification.requestPermission(); } catch {}
  return Notification.permission === 'granted' ? 'sim' : 'nao';
}

export async function notificar(id, titulo, texto) {
  navigator.vibrate?.([300, 150, 300]);
  const n = app();
  if (n) return n.notificar(id, titulo, texto);
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opcoes = { body: texto, tag: id, renotify: true, icon: 'icone-192.png' };
  try {
    const registro = await navigator.serviceWorker?.getRegistration();
    if (registro) await registro.showNotification(titulo, opcoes);
    else new Notification(titulo, opcoes);
  } catch {}
}

/** Devolve o texto a mostrar depois, se precisar */
export async function compartilhar(titulo, url) {
  const n = app();
  if (n) { n.compartilhar(`${titulo}\n${url}`); return ''; }
  if (navigator.share) {
    try { await navigator.share({ title: titulo, url }); return ''; } catch (e) { if (e.name === 'AbortError') return ''; }
  }
  try { await navigator.clipboard.writeText(url); return 'Link copiado.'; } catch { return url; }
}

export function abrirFora(url) {
  const n = app();
  if (n) n.abrir(url);
  else window.open(url, '_blank', 'noopener');
}

/* ---------- link da rota ---------- */
export const ONDE_ESTOU = 'Onde estou';
const texto = (p) => `${p.lat.toFixed(5)},${p.lon.toFixed(5)},${p.nome}`;

/** A posição de quem envia ("Onde estou") não vai no link: quem recebe sai de onde estiver */
export function montarLink(base, de, para) {
  const u = new URL(base);
  // no APK sem site não há link do app para enviar: vai o do Google Maps, que abre em qualquer celular
  if (u.hostname === 'movtest.local') {
    const g = new URL('https://www.google.com/maps/dir/?api=1&travelmode=transit');
    if (de && de.nome !== ONDE_ESTOU) g.searchParams.set('origin', `${de.lat.toFixed(5)},${de.lon.toFixed(5)}`);
    g.searchParams.set('destination', `${para.lat.toFixed(5)},${para.lon.toFixed(5)}`);
    return g.toString();
  }
  u.search = '';
  u.hash = '';
  if (de && de.nome !== ONDE_ESTOU) u.searchParams.set('de', texto(de));
  u.searchParams.set('para', texto(para));
  return u.toString();
}

export function lerLink(busca) {
  const q = new URLSearchParams(busca);
  const ponto = (valor) => {
    const m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(.{1,120})$/.exec(valor || '');
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    // só aceita pontos no estado de São Paulo
    return lat > -25.5 && lat < -19.5 && lon > -53.5 && lon < -44 ? { nome: m[3], lat, lon } : null;
  };
  const para = ponto(q.get('para'));
  return para ? { de: ponto(q.get('de')), para } : null;
}
