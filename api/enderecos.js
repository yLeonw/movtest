import { rede } from '../lib/rede.js';
import { buscarEnderecos } from '../lib/enderecos.js';
import { carregar, buscarOficial } from '../lib/cnefe.js';
import { buscarTomtom } from '../lib/busca-tomtom.js';

export default async function handler(req, res) {
  const busca = new URL(req.url, 'http://x').searchParams;
  const q = (busca.get('q') || '').slice(0, 80);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'public, max-age=3600, s-maxage=86400');
  // ?fora=1: a reserva pela TomTom, quando o mapa aberto não respondeu
  if (busca.get('fora') === '1') {
    const [lat, lon] = (busca.get('perto') || '').split(',').map(Number);
    const perto = Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : undefined;
    try { return res.end(JSON.stringify(await buscarTomtom(q, perto))); } catch (e) { console.warn('Busca TomTom:', e.message); return res.end('[]'); }
  }
  try {
    const base = carregar();
    const oficiais = base ? buscarOficial(base, q) : [];
    // sem o cadastro do IBGE (ou sem resultado), usa os endereços dos pontos de ônibus
    res.end(JSON.stringify(oficiais.length ? oficiais : buscarEnderecos(rede(), q)));
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.end('[]');
  }
}
