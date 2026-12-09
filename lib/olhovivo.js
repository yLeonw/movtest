import { lembrarRapido } from './compartilhado.js';
// Cliente da API Olho Vivo v2.1. As chaves ficam só no servidor.
// Dois caminhos oficiais:
//   APILIB (gateway da Prefeitura): Consumer Key + Consumer Secret viram um token Bearer
//   antigo (api.olhovivo.sptrans.com.br): token da SPTrans e cookie de sessão
// Se as chaves da APILIB existirem, ela é usada.
import { limpar } from './env.js';

const BASE = () => process.env.OLHOVIVO_BASE || 'https://api.olhovivo.sptrans.com.br/v2.1';
const GATEWAY = () => process.env.APILIB_BASE || 'https://gateway.apilib.prefeitura.sp.gov.br';
const AGENTE = 'Mozilla/5.0 (compatible; MovTest/1.0)';
let cookie = null, entrando = null;
let bearer = null, pedindo = null;
const memoria = new Map();
const semAcesso = new Map(); // consultas que o gateway negou (403): não insiste por um tempo

const token = () => limpar(process.env.SPTRANS_TOKEN);
const chaves = () => ({ key: limpar(process.env.APILIB_KEY), secret: limpar(process.env.APILIB_SECRET) });
export const modoGateway = () => Boolean(chaves().key && chaves().secret);
export const temToken = () => modoGateway() || Boolean(token());

export const urlLogin = (chave) => `${BASE()}/Login/Autenticar?token=${encodeURIComponent(chave)}`;

/** Tenta o login antigo com um token e devolve o que a SPTrans respondeu */
export async function entrar(chave) {
  // formulário vazio: vai com Content-Length: 0 e o mesmo tipo que navegador e curl usam
  const r = await fetch(urlLogin(chave), {
    method: 'POST', body: new URLSearchParams(), signal: AbortSignal.timeout(8000),
  });
  const corpo = (await r.text()).trim().slice(0, 120).replaceAll(chave, '***');
  const aceito = r.ok && corpo === 'true';
  if (aceito) {
    cookie = r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    memoria.clear();
  }
  return { aceito, status: r.status, corpo };
}

/** Troca Consumer Key + Secret por um token Bearer na APILIB (vale cerca de 1 hora) */
export async function pedirBearer(key, secret) {
  const r = await fetch(`${GATEWAY()}/token`, {
    method: 'POST',
    headers: { authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}`, 'user-agent': AGENTE },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
    signal: AbortSignal.timeout(15000),
  }).catch((e) => { throw new Error(e.name === 'TimeoutError' ? 'o login da SPTrans demorou a responder' : `login da SPTrans: ${e.message}`); });
  let dados = null;
  try { dados = await r.json(); } catch {}
  const valor = r.ok ? dados?.access_token : null;
  // renova 2 min antes de vencer
  const ate = Date.now() + Math.max(60, (Number(dados?.expires_in) || 3600) - 120) * 1000;
  return { status: r.status, valor, ate };
}

/** GET no gateway com um Bearer; o gateway às vezes devolve 500, então tenta até 3 vezes */
export async function pedirGateway(caminho, valor) {
  // a frota da cidade inteira é grande e a APILIB manda devagar: até 45 s para ela, 10 s para o resto
  const grande = caminho.startsWith('/Posicao') && !caminho.includes('?');
  let r, erro;
  const fim = Date.now() + (grande ? 45000 : 25000);
  for (let tentativa = 0; tentativa < 3 && Date.now() < fim - 2000; tentativa++) {
    try {
      r = await fetch(`${GATEWAY()}/sptrans/olhovivo/v2.1${caminho}`, {
        headers: { authorization: `Bearer ${valor}`, 'user-agent': AGENTE }, signal: AbortSignal.timeout(Math.min(grande ? 45000 : 10000, fim - Date.now())),
      });
      erro = null;
      if (r.status < 500) break;
    } catch (e) { erro = e; } // demorou demais: tenta de novo
  }
  if (!r && erro) throw new Error(erro.name === 'TimeoutError' ? 'a SPTrans demorou a responder' : erro.message);
  return r;
}

/** Passa a usar um par de chaves já testado */
export function usarChaves(key, secret, novo) {
  process.env.APILIB_KEY = key;
  process.env.APILIB_SECRET = secret;
  bearer = novo;
  memoria.clear(); semAcesso.clear();
}

async function obterBearer() {
  if (bearer && bearer.ate > Date.now()) return bearer.valor;
  pedindo ??= (async () => {
    const { key, secret } = chaves();
    const r = await pedirBearer(key, secret);
    if (!r.valor) throw new Error(`A APILIB recusou as chaves (HTTP ${r.status})`);
    bearer = r;
    return r.valor;
  })().finally(() => { pedindo = null; });
  return pedindo;
}

async function peloGateway(caminho) {
  const recurso = caminho.split('?')[0];
  if (semAcesso.get(recurso) > Date.now()) throw new Error(`A APILIB não libera ${recurso}`);
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await pedirGateway(caminho, await obterBearer());
    if (r.status === 401) { bearer = null; continue; }
    if (r.status === 403) semAcesso.set(recurso, Date.now() + 10 * 60000);
    if (!r.ok) throw new Error(`A APILIB respondeu HTTP ${r.status} em ${recurso}`);
    // o tempo limite vale também para baixar a resposta: se estourar aqui, a mensagem fica em português
    try { return await r.json(); } catch (e) { throw new Error(e.name === 'TimeoutError' || e.name === 'AbortError' ? 'a SPTrans demorou a responder' : e.message); }
  }
  throw new Error('A APILIB recusou o acesso (HTTP 401)');
}

async function autenticar() {
  entrando ??= (async () => {
    const r = await entrar(token());
    if (r.aceito) return;
    if (r.status !== 200) throw new Error(`O login na SPTrans respondeu HTTP ${r.status}`);
    throw new Error('A SPTrans recusou o token. Tente as chaves da APILIB');
  })().finally(() => { entrando = null; });
  return entrando;
}

async function peloAntigo(caminho) {
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    if (!cookie) await autenticar();
    const r = await fetch(BASE() + caminho, { headers: { cookie }, signal: AbortSignal.timeout(8000) });
    if (r.status === 401) { cookie = null; continue; }
    if (!r.ok) throw new Error(`SPTrans respondeu HTTP ${r.status}`);
    return r.json();
  }
  throw new Error('Não foi possível autenticar na SPTrans');
}

function consultar(caminho, validade) {
  const salvo = memoria.get(caminho);
  if (salvo && salvo.ate > Date.now()) return salvo.valor;
  const valor = modoGateway() ? peloGateway(caminho) : peloAntigo(caminho);
  if (memoria.size > 500) memoria.clear();
  memoria.set(caminho, { valor, ate: Date.now() + validade });
  valor.catch(() => memoria.delete(caminho));
  return valor;
}

export const previsaoParada = async (parada) => consultar(`/Previsao/Parada?codigoParada=${encodeURIComponent(parada)}`, 12000);
export const posicaoLinha = async (cl) => consultar(`/Posicao/Linha?codigoLinha=${encodeURIComponent(cl)}`, 12000);
/** Todos os ônibus da cidade de uma vez (resposta grande, guardada por alguns segundos) */
// só o que o app usa da frota (linha, sentido e cada carro): menor para guardar e dividir
const enxugar = (d) => ({ hr: d?.hr, l: (d?.l || []).map((x) => ({ c: x.c, sl: x.sl, vs: (x.vs || []).map((v) => ({ p: v.p, a: v.a, ta: v.ta, py: v.py, px: v.px })) })) });
// A frota da cidade vem do banco: ninguém espera a SPTrans se houver uma leitura de até 2,5 min
// (ela é atualizada por trás a cada ~12 s). Cada ônibus traz a hora do GPS: o app adianta ou descarta.
export const posicaoGeral = async () => {
  const salvo = memoria.get('frota');
  if (salvo && salvo.ate > Date.now()) return salvo.valor;
  const valor = lembrarRapido('frota', 12, 150, async () => {
    const d = enxugar(await consultar('/Posicao', 12000));
    // às vezes a APILIB responde "certo" mas sem ônibus: isso não pode apagar a última frota boa
    if (!d.l.length) { memoria.delete('/Posicao'); throw new Error('a SPTrans mandou a frota vazia'); }
    return d;
  });
  memoria.set('frota', { valor, ate: Date.now() + 5000 });
  valor.catch(() => memoria.delete('frota'));
  return valor;
};

/** Código interno (cl) de uma linha num sentido. GTFS direction_id 0/1 = sl 1/2 */
export async function codigoLinha(linha, sentido) {
  const lista = await consultar(`/Linha/Buscar?termosBusca=${encodeURIComponent(linha.split('-')[0])}`, 3600000);
  return lista.find((l) => `${l.lt}-${l.tl}` === linha && l.sl === sentido + 1)?.cl ?? null;
}

/** Para o diagnóstico: quanto tempo leva cada passo com a APILIB (sem mostrar chave) */
export async function testarGateway() {
  const passos = [];
  const medir = async (nome, f) => {
    const t = Date.now();
    try { const x = await f(); passos.push({ nome, ok: true, ms: Date.now() - t, ...x }); }
    catch (e) { passos.push({ nome, ok: false, ms: Date.now() - t, erro: e.message }); }
  };
  if (!modoGateway()) return [{ nome: 'APILIB', ok: false, erro: 'sem chaves' }];
  await medir('login', async () => { const v = await obterBearer(); return { token: Boolean(v) }; });
  await medir('frota', async () => {
    const d = await peloGateway('/Posicao');
    return { linhas: d?.l?.length ?? 0, hora: d?.hr, campos: d && typeof d === 'object' ? Object.keys(d).slice(0, 8) : typeof d, amostra: JSON.stringify(d).slice(0, 160) };
  });
  return passos;
}
