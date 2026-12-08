import { rede } from '../lib/rede.js';

// pontos dentro da área visível do mapa: ?area=sul,oeste,norte,leste
export default function handler(req, res) {
  const area = (new URL(req.url, 'http://x').searchParams.get('area') || '').split(',').map(Number);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  const [s, o, n, l] = area;
  if (area.length !== 4 || !area.every(Number.isFinite) || n - s > 0.1 || l - o > 0.1) {
    res.statusCode = 400;
    return res.end('[]');
  }
  const r = rede(), out = [];
  for (let i = 0; i < r.paradas.length && out.length < 200; i++) {
    const [, nome, lat, lon, desc] = r.paradas[i];
    if (lat < s || lat > n || lon < o || lon > l) continue;
    const porSentido = new Map();
    for (const [pi] of r.porParada[i]) {
      const p = r.padroes[pi], rota = r.rotas[p.r];
      if (!porSentido.has(`${p.r}|${p.d}`)) porSentido.set(`${p.r}|${p.d}`, { r: p.r, d: p.d, p: pi, codigo: rota.codigo || p.r, cor: rota.cor, corTexto: rota.texto });
    }
    const itens = [...porSentido.values()];
    out.push({ id: r.paradas[i][0], nome, desc, lat, lon, linhas: [...new Set(itens.map((x) => x.codigo))], itens });
  }
  res.end(JSON.stringify(out));
}
