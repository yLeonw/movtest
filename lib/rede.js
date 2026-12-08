import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { metros } from './geo.js';

const CELULA = 0.005;
let cache;

export function indexar(dados) {
  const grade = new Map(), porParada = dados.paradas.map(() => []), porLinha = new Map();
  dados.paradas.forEach((p, i) => {
    const k = `${Math.floor(p[2] / CELULA)},${Math.floor(p[3] / CELULA)}`;
    if (!grade.has(k)) grade.set(k, []);
    grade.get(k).push(i);
  });
  dados.padroes.forEach((p, pi) => {
    // sem letreiro nos dados: o destino é o nome do ponto final
    if (!p.h) p.h = dados.paradas[p.s.at(-1)]?.[1] || dados.rotas[p.r]?.nome || '';
    p.s.forEach((si, pos) => porParada[si].push([pi, pos]));
    porLinha.set(`${p.r}|${p.d}`, pi);
  });
  function perto(lat, lon, raio) {
    const n = Math.ceil(raio / 500), a = Math.floor(lat / CELULA), b = Math.floor(lon / CELULA), out = [];
    for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) {
      for (const si of grade.get(`${a + i},${b + j}`) || []) {
        const p = dados.paradas[si], d = metros(lat, lon, p[2], p[3]);
        if (d <= raio) out.push([si, d]);
      }
    }
    return out.sort((x, y) => x[1] - y[1]);
  }
  return { ...dados, porParada, porLinha, perto };
}

export function rede() {
  if (!cache) cache = indexar(JSON.parse(readFileSync(join(process.cwd(), 'data', 'rede.json'), 'utf8')));
  return cache;
}

/** No app Android a rede é montada no celular e entregue pronta */
export function usar(dados) {
  cache = indexar(dados);
}
