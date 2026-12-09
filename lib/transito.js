import { lembrar } from './compartilhado.js';
// Trânsito em tempo real (TomTom). Sem a chave TOMTOM_KEY, o app funciona normal, só sem trânsito.
import { metros, projetar } from './geo.js';

const BASE = () => process.env.TOMTOM_BASE || 'https://api.tomtom.com';
// capital e vizinhas (o limite da TomTom é 10 mil km² por pedido)
const AREA = { oeste: -47.05, sul: -23.85, leste: -46.15, norte: -23.3 };
// a cota grátis é de 2.500 consultas por dia: 1 a cada 15 min (96 por dia) sobra
const VALE_POR = () => (Number(process.env.TRANSITO_MINUTOS) || 15) * 60000;

export const temTransito = () => Boolean(process.env.TOMTOM_KEY);

const TIPOS = { 1: 'acidente', 6: 'engarrafado', 7: 'interditado', 8: 'interditado', 9: 'obra', 11: 'alagamento' };
const NOMES = { acidente: 'Acidente', engarrafado: 'Trânsito parado', interditado: 'Via interditada', obra: 'Obra na via', alagamento: 'Alagamento', aviso: 'Atenção na via' };

export function converter(resposta) {
  return (resposta?.incidents || []).map((x) => {
    const g = x.geometry || {}, p = x.properties || {};
    const pares = g.type === 'Point' ? [g.coordinates] : g.coordinates || [];
    const linha = pares.filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1])).map(([lon, lat]) => [lat, lon]);
    if (!linha.length) return null;
    const tipo = TIPOS[p.iconCategory] || 'aviso';
    return {
      id: String(p.id || linha[0].join()), tipo, texto: NOMES[tipo], atraso: Math.max(0, Number(p.delay) || 0),
      lat: linha[0][0], lon: linha[0][1], linha, de: p.from || '', ate: p.to || '',
    };
  }).filter(Boolean);
}

let cache = { quando: 0, itens: [] }, pedindo = null;
export async function incidentes() {
  if (!temTransito()) return [];
  if (Date.now() - cache.quando < VALE_POR()) return cache.itens;
  if (!pedindo) {
    const campos = '{incidents{geometry{type,coordinates},properties{id,iconCategory,delay,from,to}}}';
    const url = `${BASE()}/traffic/services/5/incidentDetails?key=${encodeURIComponent(process.env.TOMTOM_KEY)}`
      + `&bbox=${AREA.oeste},${AREA.sul},${AREA.leste},${AREA.norte}&fields=${encodeURIComponent(campos)}&language=pt-PT&timeValidityFilter=present`;
    pedindo = (async () => {
      try {
        // dividido entre todos os servidores do site: no máximo 1 consulta a cada 15 min
        const itens = await lembrar('acidentes', VALE_POR() / 1000, async () => {
          const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
          if (!r.ok) throw new Error(`TomTom respondeu HTTP ${r.status}`);
          return converter(await r.json());
        });
        cache = { quando: Date.now(), itens };
      } catch (e) {
        // não repete a cada busca quando a chave está errada ou a cota acabou
        console.error('Trânsito:', e.message);
        cache = { quando: Date.now() - VALE_POR() + 120000, itens: [] };
      } finally { pedindo = null; }
    })();
  }
  await pedindo;
  return cache.itens;
}
export const limparCache = () => { cache = { quando: 0, itens: [] }; };

/** Imagem do trânsito (cores nas ruas) de um quadradinho do mapa, ou null se não for de SP */
export async function quadrado(z, x, y) {
  if (!temTransito() || ![z, x, y].every(Number.isInteger) || z < 9 || z > 18) return null;
  const n = 2 ** z;
  const lon = (i) => (i / n) * 360 - 180;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / n))) * 180) / Math.PI;
  if (lon(x + 1) < AREA.oeste || lon(x) > AREA.leste || lat(y) < AREA.sul || lat(y + 1) > AREA.norte) return null;
  const r = await fetch(`${BASE()}/traffic/map/4/tile/flow/relative0/${z}/${x}/${y}.png?key=${encodeURIComponent(process.env.TOMTOM_KEY)}`, { signal: AbortSignal.timeout(6000) });
  return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
}

const caixa = (linha, folga = 0.001) => linha.reduce((c, [la, lo]) => [Math.min(c[0], la - folga), Math.min(c[1], lo - folga), Math.max(c[2], la + folga), Math.max(c[3], lo + folga)], [90, 180, -90, -180]);
const dentro = (c, lat, lon) => lat >= c[0] && lat <= c[2] && lon >= c[1] && lon <= c[3];

/** Parte do incidente que cai no caminho do ônibus, no mesmo sentido (0 a 1) */
function parteNoCaminho(tracado, area, incidente) {
  const perto = [];
  for (const [lat, lon] of incidente.linha) {
    if (!dentro(area, lat, lon)) continue;
    const p = projetar(tracado, lat, lon);
    if (p.fora <= 35) perto.push(p.ao);
  }
  if (incidente.linha.length === 1) return perto.length;
  // um ponto só de contato é um cruzamento; pontos andando para trás são a pista contrária
  if (perto.length < 2 || perto.at(-1) <= perto[0]) return 0;
  return perto.length / incidente.linha.length;
}

const GRAVES = new Set(['acidente', 'interditado', 'alagamento']);

/** Soma atraso e avisos nas rotas e reordena: a rota com menos problema sobe */
export function aplicar(opcoes, lista = [], alertas = []) {
  for (const o of opcoes) {
    let atraso = 0, penalidade = 0;
    for (const t of o.trechos) {
      if (t.modo !== 'onibus' || t.tracado.length < 2) continue;
      const area = caixa(t.tracado), achados = [];
      let segundos = 0;
      for (const x of lista) {
        const parte = parteNoCaminho(t.tracado, area, x);
        if (!parte) continue;
        segundos += Math.min(x.atraso, 1200) * parte;
        if (x.tipo === 'interditado') penalidade += 15;
        achados.push({ tipo: x.tipo, texto: x.texto, lat: x.lat, lon: x.lon, fonte: 'transito' });
      }
      for (const a of alertas) {
        if (!dentro(area, a.lat, a.lon) || projetar(t.tracado, a.lat, a.lon).fora > 45) continue;
        if (GRAVES.has(a.tipo) && !achados.some((x) => x.tipo === a.tipo && metros(x.lat, x.lon, a.lat, a.lon) < 200)) penalidade += 5;
        achados.push({ tipo: a.tipo, lat: a.lat, lon: a.lon, fonte: 'pessoas' });
      }
      // o tempo medido pela TomTom no próprio caminho do ônibus vale mais que a soma dos incidentes
      const medido = t.atrasoMedido ?? null;
      t.atraso = Math.min(45, Math.round(Math.max(medido ?? 0, segundos / 60)));
      delete t.atrasoMedido;
      t.alertas = achados.slice(0, 5);
      atraso += t.atraso;
    }
    o.atraso = atraso;
    o.total += atraso;
    o.custo += atraso + penalidade;
  }
  return opcoes.sort((a, b) => a.custo - b.custo);
}

/* ---------- trânsito médio de um horário (para rotas agendadas) ---------- */
// Se não houver chave da TomTom, vale esta tabela: quanto o ônibus anda mais devagar que a tabela, por hora.
// São valores aproximados para São Paulo (pico da manhã e da tarde), não medições.
const SEMANA = [0.85, 0.82, 0.82, 0.82, 0.85, 0.92, 1.1, 1.3, 1.35, 1.2, 1.1, 1.1, 1.12, 1.12, 1.1, 1.12, 1.2, 1.3, 1.38, 1.3, 1.12, 1.0, 0.92, 0.88];
const FIM = [0.85, 0.82, 0.82, 0.82, 0.82, 0.85, 0.88, 0.92, 0.95, 1.0, 1.05, 1.08, 1.1, 1.1, 1.08, 1.08, 1.08, 1.08, 1.08, 1.05, 1.0, 0.95, 0.9, 0.88];
export function fatorDaTabela(dia, seg) {
  const hora = Math.floor(seg / 3600) % 24;
  return (dia === 0 || dia === 6 ? FIM : SEMANA)[hora];
}

const medias = new Map();
/**
 * Fator de lentidão do horário. Com a TomTom: compara o tempo de carro "com trânsito típico daquele dia e hora"
 * com o tempo sem trânsito, no mesmo caminho (1 consulta por busca agendada). Sem ela, usa a tabela.
 * A tabela do ônibus já considera um trânsito comum de dia, por isso a conta é relativa a 1,15.
 */
export async function fatorMedio(de, para, { dia, seg, data }) {
  const tabela = { fator: fatorDaTabela(dia, seg), fonte: 'tabela' };
  if (!temTransito() || !data) return tabela;
  const hora = String(Math.floor(seg / 3600)).padStart(2, '0');
  const chave = [de.lat.toFixed(2), de.lon.toFixed(2), para.lat.toFixed(2), para.lon.toFixed(2), dia, hora].join();
  const guardado = medias.get(chave);
  if (guardado && Date.now() - guardado.quando < 6 * 3600000) return guardado.valor;
  try {
    const url = `${BASE()}/routing/1/calculateRoute/${de.lat},${de.lon}:${para.lat},${para.lon}/json?key=${encodeURIComponent(process.env.TOMTOM_KEY)}`
      + `&departAt=${encodeURIComponent(`${data}T${hora}:${String(Math.floor((seg % 3600) / 60)).padStart(2, '0')}:00`)}`
      + '&traffic=true&computeTravelTimeFor=all&routeType=fastest&travelMode=car';
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = (await r.json())?.routes?.[0]?.summary;
    const livre = s?.noTrafficTravelTimeInSeconds, tipico = s?.historicTrafficTravelTimeInSeconds;
    if (!(livre > 0) || !(tipico > 0)) throw new Error('resposta sem tempos');
    const valor = { fator: Math.min(1.8, Math.max(0.8, tipico / livre / 1.15)), fonte: 'tomtom' };
    if (medias.size > 300) medias.clear();
    medias.set(chave, { quando: Date.now(), valor });
    return valor;
  } catch (e) {
    console.warn('Trânsito médio:', e.message);
    return tabela;
  }
}

/* ---------- atraso medido no caminho do ônibus (Routing da TomTom) ---------- */
// Os incidentes só contam acidentes e engarrafamentos marcados; ruas lentas sem incidente ficavam de fora.
// Aqui a TomTom calcula o tempo de carro pelo mesmo caminho do ônibus, com o trânsito de agora,
// e compara com o trânsito típico desse horário (que a tabela do ônibus já considera).
const medidos = new Map();
let gastosHoje = { dia: '', n: 0 };
// teto diário para não passar da cota grátis (2.500, junto com os incidentes e o trânsito agendado)
const TETO = () => Number(process.env.TRANSITO_ROTAS_DIA) || 1500;

function pontosDoTrecho(tracado, maximo = 12) {
  if (tracado.length <= maximo) return tracado;
  const passo = (tracado.length - 1) / (maximo - 1);
  return Array.from({ length: maximo }, (_, i) => tracado[Math.round(i * passo)]);
}

async function atrasoDoTrecho(t) {
  const chave = `${t.linha}|${t.sentido}|${t.embarque.id}|${t.desembarque.id}`;
  const guardadoAqui = medidos.get(chave);
  if (guardadoAqui && Date.now() - guardadoAqui.quando < 8 * 60000) return guardadoAqui.minutos;
  try {
    const razao = await lembrar(`atraso:${chave}`, 480, () => medirRazao(t));
    if (razao == null) return null;
    const minutos = Math.max(0, t.minutosViagem * (razao - 1));
    medidos.set(chave, { quando: Date.now(), minutos });
    return minutos;
  } catch { return null; }
}

/** Quanto o caminho do ônibus está mais lento que o normal agora (1 = normal), ou null */
async function medirRazao(t) {
  const hoje = new Date().toISOString().slice(0, 10);
  if (gastosHoje.dia !== hoje) gastosHoje = { dia: hoje, n: 0 };
  if (gastosHoje.n >= TETO()) return null;
  gastosHoje.n++;
  const pontos = pontosDoTrecho(t.tracado).map(([la, lo]) => `${la.toFixed(5)},${lo.toFixed(5)}`).join(':');
  const url = `${BASE()}/routing/1/calculateRoute/${pontos}/json?key=${encodeURIComponent(process.env.TOMTOM_KEY)}`
    + '&traffic=true&computeTravelTimeFor=all&routeType=fastest&travelMode=car&routeRepresentation=summaryOnly';
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const s = (await r.json())?.routes?.[0]?.summary;
    const agora = s?.liveTrafficIncidentsTravelTimeInSeconds || s?.travelTimeInSeconds;
    const tipico = s?.historicTrafficTravelTimeInSeconds;
    if (!(agora > 0) || !(tipico > 0)) throw new Error('resposta sem tempos');
    // quanto está mais lento que o normal desse horário (a tabela do ônibus já conta com o normal)
    return agora / tipico;
  } catch (e) {
    console.warn('Trânsito no trecho:', e.message);
    return null;
  }
}

/** Mede o atraso das primeiras opções (as que a pessoa vai ver), sem segurar a busca por mais de 5 s */
export async function medirAtrasos(opcoes, quantas = 4) {
  if (!temTransito()) return;
  const trechos = opcoes.slice(0, quantas).flatMap((o) => o.trechos).filter((t) => t.modo === 'onibus' && t.tracado?.length >= 2 && t.minutosViagem >= 3);
  await Promise.all(trechos.map(async (t) => { const m = await atrasoDoTrecho(t); if (m != null) t.atrasoMedido = m; }));
}
