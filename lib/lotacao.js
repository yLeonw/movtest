// "Ônibus lotado" avisado por quem está dentro: vale para a linha e o sentido, por 25 minutos.
// Fica no banco (Upstash) quando ele existe, para todo mundo ver o mesmo; senão, na memória do servidor.
import { temBanco } from './compartilhado.js';

const VALE = 25 * 60000;
const CHAVE = 'movtest:lotacao';
const memoria = new Map();
const porPessoa = new Map();

const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
async function comando(...partes) {
  const r = await fetch(url(), {
    method: 'POST', body: JSON.stringify(partes), signal: AbortSignal.timeout(4000),
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
  });
  if (!r.ok) throw new Error(`banco respondeu HTTP ${r.status}`);
  return (await r.json()).result;
}

export class Invalido extends Error { constructor(m, status = 400) { super(m); this.status = status; } }
const valido = (linha) => typeof linha === 'string' && /^[\w.-]{1,20}$/.test(linha);

async function lerLista(campo) {
  if (!temBanco()) return memoria.get(campo) || [];
  try { return JSON.parse((await comando('HGET', CHAVE, campo)) || '[]'); } catch { return memoria.get(campo) || []; }
}
async function gravarLista(campo, lista) {
  memoria.set(campo, lista);
  if (temBanco()) { try { await comando('HSET', CHAVE, campo, JSON.stringify(lista)); } catch {} }
}

export async function avisarLotacao({ linha, sentido, nivel }, quem = '') {
  if (!valido(linha) || ![0, 1].includes(Number(sentido)) || !['lotado', 'livre'].includes(nivel)) throw new Invalido('Aviso inválido.');
  // no máximo 6 avisos por pessoa a cada 10 min
  const agora = Date.now(), meus = (porPessoa.get(quem) || []).filter((t) => agora - t < 600000);
  if (meus.length >= 6) throw new Invalido('Muitos avisos seguidos. Tente daqui a pouco.', 429);
  porPessoa.set(quem, [...meus, agora]);
  if (porPessoa.size > 5000) porPessoa.clear();
  const campo = `${linha}|${Number(sentido)}`;
  const lista = (await lerLista(campo)).filter((x) => agora - x.quando < VALE);
  lista.push({ nivel, quando: agora });
  await gravarLista(campo, lista.slice(-20));
  return resumo(lista);
}

/** O que vale agora: o aviso mais recente, com quantos concordam */
function resumo(lista) {
  const agora = Date.now(), validos = lista.filter((x) => agora - x.quando < VALE);
  if (!validos.length) return null;
  const ultimo = validos.at(-1);
  return { nivel: ultimo.nivel, minutos: Math.round((agora - ultimo.quando) / 60000), iguais: validos.filter((x) => x.nivel === ultimo.nivel).length };
}

export async function lotacaoDe(linha, sentido) {
  try { return resumo(await lerLista(`${linha}|${Number(sentido)}`)); } catch { return null; }
}
