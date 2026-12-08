// Avisos feitos pelas próprias pessoas (acidente, buraco, alagamento...).
// Guarda no Redis da Upstash quando configurado (Vercel); no computador, num arquivo.
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { metros } from './geo.js';

// quanto tempo (minutos) cada aviso fica no mapa
export const TIPOS = { acidente: 120, engarrafado: 60, buraco: 4320, alagamento: 180, obra: 1440, interditado: 360, lotado: 30 };
const AREA = { sul: -23.88, norte: -23.1, oeste: -47.25, leste: -45.65 };
const CHAVE = 'movtest:alertas';
const MAXIMO = 2000;

const redisUrl = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const redisToken = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

async function comando(...partes) {
  const r = await fetch(redisUrl(), {
    method: 'POST', body: JSON.stringify(partes), signal: AbortSignal.timeout(5000),
    headers: { authorization: `Bearer ${redisToken()}`, 'content-type': 'application/json' },
  });
  if (!r.ok) throw new Error(`banco de avisos respondeu HTTP ${r.status}`);
  return (await r.json()).result;
}

const redis = {
  async todos() {
    const lista = (await comando('HGETALL', CHAVE)) || [];
    const out = [];
    for (let i = 1; i < lista.length; i += 2) out.push(JSON.parse(lista[i]));
    return out;
  },
  salvar: (a) => comando('HSET', CHAVE, a.id, JSON.stringify(a)),
  apagar: (...ids) => comando('HDEL', CHAVE, ...ids),
  async contar(quem) {
    const chave = `movtest:limite:${quem}`;
    const n = await comando('INCR', chave);
    if (n === 1) await comando('EXPIRE', chave, 600);
    return n;
  },
};

const arquivo = () => process.env.ALERTAS_ARQUIVO || join(process.cwd(), 'data-local', 'alertas.json');
let memoria = null, memoriaDe = null;
const contagem = new Map();
const local = {
  async todos() {
    if (memoriaDe !== arquivo()) {
      memoriaDe = arquivo();
      try { memoria = new Map(JSON.parse(readFileSync(arquivo(), 'utf8')).map((a) => [a.id, a])); } catch { memoria = new Map(); }
    }
    return [...memoria.values()].map((a) => ({ ...a, quem: [...a.quem] }));
  },
  gravar() { mkdirSync(dirname(arquivo()), { recursive: true }); writeFileSync(arquivo(), JSON.stringify([...memoria.values()])); },
  async salvar(a) { memoria.set(a.id, a); this.gravar(); },
  async apagar(...ids) { for (const id of ids) memoria.delete(id); this.gravar(); },
  async contar(quem) {
    const agora = Date.now(), x = contagem.get(quem);
    if (!x || agora > x.ate) { contagem.set(quem, { n: 1, ate: agora + 600000 }); return 1; }
    return ++x.n;
  },
};

// na Vercel cada pedido pode cair num servidor diferente: sem banco, os avisos sumiriam
const banco = () => (redisUrl() && redisToken() ? redis : process.env.VERCEL ? null : local);
export const temAlertas = () => Boolean(banco());

/** Guarda só um resumo embaralhado do endereço de internet, para não votar duas vezes */
const embaralhar = (ip) => createHash('sha256').update(`movtest|${redisToken() || ''}|${ip}`).digest('hex').slice(0, 16);
const publico = ({ id, tipo, lat, lon, criado, sim }) => ({ id, tipo, lat, lon, criado, confirmacoes: sim });
export class Recusado extends Error { constructor(mensagem, status = 400) { super(mensagem); this.status = status; } }

async function vivos(b) {
  const agora = Date.now(), todos = await b.todos();
  const velhos = todos.filter((a) => a.expira <= agora).map((a) => a.id);
  if (velhos.length) await b.apagar(...velhos);
  return todos.filter((a) => a.expira > agora);
}

export async function listar() {
  const b = banco();
  return b ? (await vivos(b)).map(publico) : [];
}

async function confirmar(b, a, quem, aindaEsta) {
  if (a.quem.includes(quem)) return publico(a);
  a.quem.push(quem);
  const dura = TIPOS[a.tipo] * 60000;
  if (aindaEsta) {
    a.sim++;
    a.expira = Math.min(a.criado + dura * 3, Math.max(a.expira, Date.now() + dura / 2));
  } else {
    a.nao++;
    if (a.nao >= 2 && a.nao >= a.sim) { await b.apagar(a.id); return null; }
  }
  await b.salvar(a);
  return publico(a);
}

async function limitar(b, quem) {
  if ((await b.contar(quem)) > 10) throw new Recusado('Muitos avisos em pouco tempo. Espere alguns minutos.', 429);
}

export async function criar({ tipo, lat, lon }, ip) {
  const b = banco();
  if (!b) throw new Recusado('Os avisos ainda não estão ligados neste app.', 503);
  if (!Object.hasOwn(TIPOS, tipo)) throw new Recusado('Tipo de aviso desconhecido.');
  if (typeof lat !== 'number' || typeof lon !== 'number' || !(lat >= AREA.sul && lat <= AREA.norte && lon >= AREA.oeste && lon <= AREA.leste)) {
    throw new Recusado('Esse lugar fica fora da área do app.');
  }
  const quem = embaralhar(ip);
  await limitar(b, quem);
  const atuais = await vivos(b);
  // o mesmo problema avisado de novo vira confirmação
  const igual = atuais.find((a) => a.tipo === tipo && metros(a.lat, a.lon, lat, lon) < 80);
  if (igual) return confirmar(b, igual, quem, true);
  if (atuais.length >= MAXIMO) throw new Recusado('Há avisos demais no momento.', 503);
  const agora = Date.now();
  const novo = { id: randomUUID(), tipo, lat: Math.round(lat * 1e5) / 1e5, lon: Math.round(lon * 1e5) / 1e5, criado: agora, expira: agora + TIPOS[tipo] * 60000, sim: 1, nao: 0, quem: [quem] };
  await b.salvar(novo);
  return publico(novo);
}

export async function votar({ id, aindaEsta }, ip) {
  const b = banco();
  if (!b) throw new Recusado('Os avisos ainda não estão ligados neste app.', 503);
  const quem = embaralhar(ip);
  await limitar(b, quem);
  const a = (await vivos(b)).find((x) => x.id === id);
  return a ? confirmar(b, a, quem, Boolean(aindaEsta)) : null;
}
