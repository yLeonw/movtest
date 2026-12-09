// O "motor" do app Android: guarda as linhas e faz o que o servidor fazia, separado da tela
// para ela não travar. Fala com a página por mensagens.
import { ligarChaves } from './ambiente.js';
import { HOSTS } from './hosts.js';
import { montar } from './montar.js';
import { usar } from '../lib/rede.js';
import planejar from '../api/planejar.js';
import aovivo from '../api/aovivo.js';
import paradas from '../api/paradas.js';
import enderecos from '../api/enderecos.js';
import caminho from '../api/caminho.js';
import transito from '../api/transito.js';
import linha from '../api/linha.js';

const SPTRANS = 'https://www.sptrans.com.br/umbraco/Surface/PerfilDesenvolvedor/BaixarGTFS?memberName=sptrans';
const PAGINA_ARTESP = 'https://dadosabertos.artesp.sp.gov.br/dataset/gtfs';
const ARTESP = 'https://dadosabertos.artesp.sp.gov.br/dataset/92e8bb31-df66-4700-ad9a-42a48f04fb7f/resource/061f18c6-e294-42ca-92ce-52d3030ee12d/download/artesp_gtfs.zip';
const SEMANA = 7 * 24 * 3600000;

/* ---------- pedidos à página ---------- */
const esperando = new Map();
let numero = 0;
function aPagina(tipo, dados) {
  return new Promise((ok, falha) => {
    const id = ++numero;
    esperando.set(id, { ok, falha });
    postMessage({ tipo, id, ...dados });
  });
}

const original = self.fetch.bind(self);
self.fetch = async (alvo, opcoes = {}) => {
  const url = new URL(typeof alvo === 'string' ? alvo : alvo.url || alvo.href, self.location.href);
  if (url.protocol !== 'https:' || !HOSTS.has(url.host)) return original(alvo, opcoes);
  const cabecalhos = new Map(Object.entries(opcoes.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  let body = opcoes.body ?? null;
  if (body instanceof URLSearchParams) {
    cabecalhos.set('content-type', 'application/x-www-form-urlencoded');
    body = body.toString();
  }
  const linhas = [...cabecalhos].flatMap(([k, v]) => [k, String(v).replace(/[\r\n]/g, ' ')]).join('\n');
  const r = await aPagina('rede', { url: url.href, opcoes: { method: opcoes.method || 'GET', linhas, body } });
  const texto = () => new TextDecoder().decode(r.corpo);
  return {
    status: r.status,
    ok: r.status >= 200 && r.status < 300,
    headers: { getSetCookie: () => r.cookies },
    arrayBuffer: async () => r.corpo,
    text: async () => texto(),
    json: async () => JSON.parse(texto()),
  };
};

/* ---------- linhas e paradas ---------- */
function banco(modo, acao) {
  return new Promise((ok, falha) => {
    const abrir = indexedDB.open('movtest', 1);
    abrir.onupgradeneeded = () => abrir.result.createObjectStore('dados');
    abrir.onerror = () => falha(abrir.error);
    abrir.onsuccess = () => {
      const t = abrir.result.transaction('dados', modo);
      const pedido = acao(t.objectStore('dados'));
      t.oncomplete = () => { abrir.result.close(); ok(pedido.result); };
      t.onerror = () => falha(t.error);
    };
  });
}
const guardar = (dados, completa) => banco('readwrite', (loja) => loja.put({ quando: Date.now(), completa, rede: dados }, 'rede'))
  .catch((e) => console.warn(e));

const arquivo = async (url, nome) => (await aPagina('arquivo', { url, nome })).corpo;
const guardado = async (nome) => (await aPagina('arquivo', { nome })).corpo;

async function artesp() {
  try {
    const html = await (await self.fetch(PAGINA_ARTESP)).text();
    return html.match(/https:\/\/dadosabertos\.artesp\.sp\.gov\.br\/dataset\/[\w-]+\/resource\/[\w-]+\/download\/artesp_gtfs\.zip/i)?.[0] || ARTESP;
  } catch { return ARTESP; }
}

const avisar = (dados) => postMessage({ tipo: 'preparo', ...dados });
let pronta = null, completando = null, completa = false;

/** Linhas completas: com o desenho das ruas e os metropolitanos. Roda sem ninguém esperar. */
function completar(capital) {
  completando ??= (async () => {
    const sptrans = capital || await guardado('sptrans.zip').catch(() => arquivo(SPTRANS, 'sptrans.zip'));
    let emtu = null;
    try { emtu = await arquivo(await artesp(), 'emtu.zip'); } catch (e) { console.warn('EMTU:', e.message); }
    const { rede, erroEmtu } = await montar(sptrans, emtu);
    if (erroEmtu) console.warn('EMTU:', erroEmtu);
    usar(rede);
    completa = true;
    // sem os metropolitanos, tenta de novo na próxima abertura
    await guardar(rede, Boolean(rede.emtu));
    avisar({ pronta: true, completa: true });
  })().catch((e) => console.warn('completar:', e.message)).finally(() => { completando = null; });
  return completando;
}

/** Resolve quando já dá para calcular rotas */
function garantir() {
  pronta ??= (async () => {
    const antes = await banco('readonly', (loja) => loja.get('rede')).catch(() => null);
    if (antes) {
      usar(antes.rede);
      completa = antes.completa !== false;
      avisar({ pronta: true });
      // o que falta ou envelheceu é refeito por trás, baixando de novo
      if (!completa || Date.now() - antes.quando > SEMANA) {
        arquivo(SPTRANS, 'sptrans.zip').then(completar).catch((e) => console.warn(e.message));
      }
      return;
    }
    avisar({ texto: 'Preparando as linhas pela primeira vez...' });
    const capital = await arquivo(SPTRANS, 'sptrans.zip');
    avisar({ texto: 'Quase lá: organizando as linhas...' });
    const { rede } = await montar(capital, null, { semTracado: true });
    usar(rede);
    await guardar(rede, false);
    avisar({ pronta: true });
    completar(capital);
  })().catch((e) => {
    pronta = null; // tenta de novo no próximo pedido
    avisar({ erro: String(e.codigo || e.message) });
    throw e;
  });
  return pronta;
}

let temRede = false;
const prontidao = () => garantir().then(() => { temRede = true; });

/* ---------- o que o servidor respondia ---------- */
const fixo = (corpo) => (req, res) => res.end(JSON.stringify(corpo));
const ROTAS = {
  '/api/planejar': planejar, '/api/aovivo': aovivo, '/api/paradas': paradas, '/api/enderecos': enderecos,
  '/api/caminho': caminho, '/api/transito': transito, '/api/linha': linha, '/api/lotacao': fixo({ lotacao: null }),
  // precisam de servidor: avisos entre pessoas e a lista de locais
  '/api/alertas': fixo({ disponivel: false, itens: [] }), '/api/locais': fixo({ disponivel: false }),
};
const ESPERA_REDE = new Set(['/api/planejar', '/api/aovivo', '/api/linha']);
const SEM_ESPERA = new Set(['/api/paradas', '/api/enderecos']);

function rodar(handler, url, method) {
  return new Promise((ok, falha) => {
    const res = {
      statusCode: 200, cabecalhos: {},
      setHeader(k, v) { this.cabecalhos[k] = v; },
      end(corpo) { ok({ status: this.statusCode, cabecalhos: this.cabecalhos, corpo: corpo ?? '' }); },
    };
    Promise.resolve(handler({ url, method, headers: {} }, res)).catch(falha);
  });
}
const json = (status, corpo) => ({ status, cabecalhos: { 'content-type': 'application/json' }, corpo: JSON.stringify(corpo) });

async function responder(url, method) {
  const nome = url.split('?')[0];
  const handler = ROTAS[nome];
  if (!handler) return json(404, {});
  if (SEM_ESPERA.has(nome) && !temRede && !url.includes('fora=1')) return json(200, []);
  if (ESPERA_REDE.has(nome)) {
    try { await prontidao(); } catch (e) {
      return json(503, { erro: `Não consegui baixar as linhas. Confira a internet e tente de novo. (${e.codigo || e.message})` });
    }
  }
  let r = await rodar(handler, url, method);
  // sem rota só com a capital? espera os metropolitanos e calcula de novo
  if (nome === '/api/planejar' && !completa && completando && String(r.corpo).includes('"opcoes":[]')) {
    await completando;
    r = await rodar(handler, url, method);
  }
  return r;
}

onmessage = async ({ data }) => {
  if (data.tipo === 'iniciar') {
    ligarChaves(data.chaves);
    prontidao().catch(() => {});
  } else if (data.tipo === 'api') {
    let r;
    try { r = await responder(data.url, data.method); } catch (e) {
      console.error(e);
      r = json(500, { erro: 'Algo deu errado. Tente de novo.' });
    }
    postMessage({ tipo: 'api', id: data.id, ...r });
  } else if (data.tipo === 'resposta') {
    const x = esperando.get(data.id);
    if (!x) return;
    esperando.delete(data.id);
    if (data.falha) x.falha(Object.assign(new TypeError(data.falha.mensagem), { name: data.falha.nome, codigo: data.falha.codigo, cause: { code: data.falha.codigo } }));
    else x.ok(data);
  }
};
