import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { metros } from '../lib/geo.js';

const arquivo = () => join(process.env.LOCAIS_SAIDA || join(process.cwd(), 'data'), 'locais.json');
let cache;
export const temLocais = () => existsSync(arquivo());
function itens() {
  const nome = arquivo();
  if (cache?.nome !== nome) cache = { nome, itens: JSON.parse(readFileSync(nome, 'utf8')).itens };
  return cache.itens;
}

// ?tipo=farmacia&perto=lat,lon -> os 8 mais próximos, até 3 km
export default function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const [lat, lon] = String(q.get('perto') || '').split(',').map(Number);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const responder = (status, corpo) => { res.statusCode = status; res.end(JSON.stringify(corpo)); };
  if (!temLocais()) return responder(200, { disponivel: false, itens: [] });
  if (!q.get('tipo')) return responder(200, { disponivel: true, itens: [] });
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !q.get('perto')) return responder(400, { erro: 'Informe o lugar.' });
  const achados = [];
  for (const [tipo, nome, a, b, endereco] of itens()) {
    if (tipo !== q.get('tipo') || Math.abs(a - lat) > 0.03 || Math.abs(b - lon) > 0.035) continue;
    const d = metros(lat, lon, a, b);
    if (d <= 3000) achados.push({ nome, endereco, lat: a, lon: b, metros: Math.round(d) });
  }
  responder(200, { disponivel: true, itens: achados.sort((x, y) => x.metros - y.metros).slice(0, 8) });
}
