// Busca por rua e número no cadastro de endereços do Censo 2022 (IBGE)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { palavras, semSobras } from './enderecos.js';
import { metros } from './geo.js';

const cache = new Map();
export function carregar(pasta = process.env.CNEFE_SAIDA || join(process.cwd(), 'data')) {
  if (cache.has(pasta)) return cache.get(pasta);
  const json = join(pasta, 'enderecos.json'), bin = join(pasta, 'enderecos.bin');
  if (!existsSync(json) || !existsSync(bin)) return null;
  const { ruas, bairros } = JSON.parse(readFileSync(json, 'utf8'));
  const b = readFileSync(bin);
  const dados = new Int32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const base = { ruas: ruas.map(([nome, inicio, qtd]) => ({ nome, inicio, qtd, tokens: palavras(nome) })), bairros, dados };
  cache.set(pasta, base);
  return base;
}

export function buscarOficial(base, texto, maximo = 6) {
  const numero = Number(texto.match(/[\s,]+(\d{1,5})\s*$/)?.[1]) || null;
  const termos = palavras(numero ? texto.replace(/[\s,]+\d{1,5}\s*$/, '') : texto);
  if (termos.join('').length < 3) return [];
  const achadas = [];
  for (const rua of base.ruas) {
    if (!termos.every((t) => rua.tokens.some((p) => p.startsWith(t)))) continue;
    const inteiras = termos.filter((t) => rua.tokens.includes(t)).length;
    achadas.push({ rua, nota: inteiras * 20 - (rua.tokens.length - termos.length) * 5 + Math.min(rua.qtd, 300) / 60 });
  }
  achadas.sort((a, b) => b.nota - a.nota);
  semSobras(achadas, termos);

  const ler = (i) => ({
    numero: base.dados[i * 4], lat: base.dados[i * 4 + 1] / 1e5, lon: base.dados[i * 4 + 2] / 1e5, bairro: base.bairros[base.dados[i * 4 + 3]],
  });
  const out = [];
  for (const { rua } of achadas.slice(0, 12)) {
    const todos = Array.from({ length: rua.qtd }, (_, k) => ler(rua.inicio + k));
    let candidatos;
    if (numero) {
      candidatos = todos.filter((p) => p.numero > 0).sort((a, b) => Math.abs(a.numero - numero) - Math.abs(b.numero - numero));
      if (!candidatos.length) candidatos = todos;
    } else {
      // sem número: um ponto no meio de cada bairro por onde a rua passa
      const porBairro = new Map();
      for (const p of todos) porBairro.set(p.bairro, [...(porBairro.get(p.bairro) || []), p]);
      candidatos = [...porBairro.values()].sort((a, b) => b.length - a.length).map((l) => l[Math.floor(l.length / 2)]);
    }
    const escolhidos = [];
    const melhor = candidatos[0] && numero ? Math.abs(candidatos[0].numero - numero) : 0;
    for (const p of candidatos) {
      // ruas com o mesmo nome em lugares diferentes aparecem separadas
      if (numero && Math.abs(p.numero - numero) > melhor + 30) break;
      if (escolhidos.every((e) => metros(e.lat, e.lon, p.lat, p.lon) > 800)) escolhidos.push(p);
      if (escolhidos.length === 3) break;
    }
    for (const p of escolhidos) {
      const exato = Boolean(numero) && p.numero === numero;
      const aviso = !numero || exato ? '' : p.numero ? `aproximado, o mais perto é o nº ${p.numero}` : 'aproximado, rua sem numeração no cadastro';
      out.push({
        nome: numero ? `${rua.nome}, ${numero}` : rua.nome, resto: [p.bairro, aviso].filter(Boolean).join(', '),
        lat: p.lat, lon: p.lon, oficial: true, exato,
      });
    }
    if (out.length >= maximo * 2) break;
  }
  // número exato primeiro, mantendo a ordem de relevância
  return out.sort((a, b) => b.exato - a.exato).slice(0, maximo);
}
