import { caminhar } from '../lib/caminho.js';
import { metros } from '../lib/geo.js';

const ponto = (txt) => {
  const [lat, lon] = String(txt || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
};

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const de = ponto(q.get('de')), para = ponto(q.get('para'));
  res.setHeader('content-type', 'application/json; charset=utf-8');
  if (!de || !para || metros(de.lat, de.lon, para.lat, para.lon) > 5000) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ erro: 'Trecho a pé inválido.' }));
  }
  try {
    res.end(JSON.stringify(await caminhar(de, para)));
  } catch (e) {
    res.statusCode = 502;
    res.end(JSON.stringify({ erro: e.message }));
  }
}
