// Cálculo de rotas no estilo RAPTOR (rodadas: 1 ônibus, depois 2, depois 3), da porta até o destino.
import { metros } from './geo.js';

const VEL_PE = 80;          // metros por minuto
const FATOR_RUA = 1.3;      // a pé não se anda em linha reta
const RAIOS = [900, 1500, 2500];
const RAIO_TROCA = 400;     // distância máxima a pé entre dois pontos numa troca
const MAX_ONIBUS = 3;
// pesos só para escolher a melhor rota (não entram no tempo mostrado):
const PESO_PE = 0.6;        // 1 min andando "vale" 1,6 min
const PESO_TROCA = 5;       // cada troca "vale" 5 min a mais
const minPe = (m) => (m * FATOR_RUA) / VEL_PE;
// trânsito médio do horário agendado: multiplica o tempo dentro do ônibus (1 = o da tabela). Definido a cada busca.
let TRAFEGO = 1;

/** Dia da semana e segundos do dia no horário de São Paulo */
export function agoraSP(data = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(data).map((x) => [x.type, x.value]));
  return { dia: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), seg: Number(p.hour) * 3600 + Number(p.minute) * 60 };
}

/** Próximas passagens pela tabela (minutos a partir de agora), para linhas com horário de cada viagem (EMTU) */
export function proximasPassagens(padrao, quando, desloc = 0, ate = 180) {
  const out = new Set();
  const ontem = (quando.dia + 6) % 7;
  for (const [dia, seg] of [[quando.dia, quando.seg], [ontem, quando.seg + 86400]]) {
    for (const [mascara, saidas] of padrao.p || []) {
      if (!(mascara & (1 << dia))) continue;
      for (const saida of saidas) {
        const min = Math.round((saida + desloc - seg) / 60);
        if (min >= 0 && min <= ate) out.add(min);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Intervalo programado agora (min) ou null se, pela tabela, a linha não está rodando */
export function intervaloAgora(padrao, quando, desloc = 0) {
  if (padrao.p) {
    const prox = proximasPassagens(padrao, quando, desloc).slice(0, 4);
    if (!prox.length || prox[0] > 90) return null;
    return prox.length > 1 ? Math.max(1, Math.round((prox.at(-1) - prox[0]) / (prox.length - 1))) : 60;
  }
  const ontem = (quando.dia + 6) % 7;
  for (const [dia, seg] of [[quando.dia, quando.seg], [ontem, quando.seg + 86400]]) {
    if (!(padrao.dias & (1 << dia))) continue;
    // o GTFS fecha cada faixa em :59, por isso a folga de 60 s
    const f = padrao.f.find(([ini, fim]) => seg >= ini && seg <= fim + 60);
    if (f) return Math.max(1, Math.round(f[2] / 60));
  }
  return null;
}

/** Quando cada trajeto roda, calculado uma vez por busca */
function horarios(rede, quando) {
  const memoria = new Map();
  return (pi) => {
    let h = memoria.get(pi);
    if (h !== undefined) return h;
    const p = rede.padroes[pi];
    if (p.p) {
      // saídas do primeiro ponto, em minutos a partir de agora (negativo = já saiu e ainda está na rua)
      const saidas = new Set();
      for (const [dia, seg] of [[quando.dia, quando.seg], [(quando.dia + 6) % 7, quando.seg + 86400]]) {
        for (const [mascara, lista] of p.p) {
          if (!(mascara & (1 << dia))) continue;
          for (const s of lista) {
            const m = (s - seg) / 60;
            if (m >= -240 && m <= 240) saidas.add(m);
          }
        }
      }
      h = saidas.size ? { saidas: [...saidas].sort((a, b) => a - b) } : null;
    } else {
      const intervalo = intervaloAgora(p, quando);
      h = intervalo == null ? null : { intervalo };
    }
    memoria.set(pi, h);
    return h;
  };
}

/** Primeiro horário de saída que ainda passa no ponto a partir do minuto "pronto" */
function proximaSaida(saidas, pronto, desloc) {
  let a = 0, b = saidas.length;
  while (a < b) {
    const meio = (a + b) >> 1;
    if (saidas[meio] + desloc >= pronto) b = meio; else a = meio + 1;
  }
  return a < saidas.length && saidas[a] + desloc - pronto <= 90 ? saidas[a] : null;
}

function vizinhos(rede, si) {
  if (!rede.vizinhosCache) rede.vizinhosCache = new Map();
  let v = rede.vizinhosCache.get(si);
  if (!v) {
    const p = rede.paradas[si];
    v = rede.perto(p[2], p[3], RAIO_TROCA).filter(([outro]) => outro !== si);
    rede.vizinhosCache.set(si, v);
  }
  return v;
}

const ehTrilho = (rede, p) => { const m = rede.rotas[p.r]?.modo; return m === 'metro' || m === 'trem'; };

/**
 * Uma busca completa. Devolve candidatos que chegam perto do destino.
 * "rotulo" = melhor forma conhecida de estar numa parada: t (minuto real), c (custo para comparar), como chegou.
 */
function buscar(rede, hora, origem, destino, { proibidas, trilhos }) {
  const chegadaFinal = new Map(destino.map(([s, d]) => [s, d]));
  const melhor = new Map();               // parada -> menor custo já visto
  const candidatos = [];
  let anterior = new Map();               // rótulos da rodada anterior
  let limite = Infinity;                  // custo do melhor caminho completo até agora

  for (const [s, d] of origem) {
    const t = minPe(d);
    anterior.set(s, { t, c: t * (1 + PESO_PE), pe: d });
  }

  for (let rodada = 1; rodada <= MAX_ONIBUS && anterior.size; rodada++) {
    // para cada trajeto que passa num ponto alcançado, guarda a primeira posição
    const fila = new Map();
    for (const s of anterior.keys()) {
      for (const [pi, pos] of rede.porParada[s]) {
        if (!fila.has(pi) || pos < fila.get(pi)) fila.set(pi, pos);
      }
    }
    const atual = new Map();
    for (const [pi, inicio] of fila) {
      const p = rede.padroes[pi];
      if (proibidas.has(p.r) || (!trilhos && ehTrilho(rede, p))) continue;
      const h = hora(pi);
      if (!h) continue;
      let dentro = null;                  // embarque em uso: baseT + t[k] = hora de passar em k
      for (let k = inicio; k < p.s.length; k++) {
        const si = p.s[k], desloc = (p.t[k] / 60) * TRAFEGO;
        if (dentro) {
          const t = dentro.baseT + desloc, c = t + dentro.extra;
          if (c < (melhor.get(si) ?? Infinity) && c < limite) {
            melhor.set(si, c);
            atual.set(si, { t, c, onibus: { pi, i: dentro.i, j: k, espera: dentro.espera }, de: dentro.de });
          }
        }
        const antes = anterior.get(si);
        if (!antes || k === p.s.length - 1) continue;
        if (antes.rota === p.r || antes.de?.rota === p.r) continue;
        const pronto = antes.t, penalidade = rodada > 1 ? PESO_TROCA : 0;
        let baseT, espera;
        if (h.saidas) {
          const saida = proximaSaida(h.saidas, pronto, desloc);
          if (saida == null) continue;
          baseT = saida; espera = saida + desloc - pronto;
        } else {
          espera = h.intervalo / 2;
          baseT = pronto + espera - desloc;
        }
        const extra = antes.c - antes.t + penalidade;
        if (!dentro || baseT + extra < dentro.baseT + dentro.extra) dentro = { baseT, extra, i: k, espera, de: antes };
      }
    }
    for (const r of atual.values()) r.rota = rede.padroes[r.onibus.pi].r;

    // quem chegou perto do destino
    for (const [si, r] of atual) {
      const d = chegadaFinal.get(si);
      if (d === undefined) continue;
      const t = r.t + minPe(d), c = r.c + minPe(d) * (1 + PESO_PE);
      candidatos.push({ t, c, ultimo: r, peFim: d });
      if (c < limite) limite = c;
    }

    // trocas: dá para andar até um ponto vizinho
    const proximo = new Map(atual);
    for (const [si, r] of atual) {
      for (const [viz, d] of vizinhos(rede, si)) {
        const andando = minPe(d) + 1;
        const c = r.c + andando + minPe(d) * PESO_PE;
        if (c < (melhor.get(viz) ?? Infinity) && c < limite) {
          melhor.set(viz, c);
          proximo.set(viz, { t: r.t + andando, c, pe: d, de: r, rota: r.rota });
        }
      }
    }
    anterior = proximo;
  }
  return candidatos;
}

/** Reconstrói as pernas de um candidato, do começo para o fim */
function reconstruir(candidato) {
  const pernas = [];
  let r = candidato.ultimo;
  while (r?.onibus) {
    let antes = r.de;
    const pe = antes?.pe ?? 0;
    pernas.unshift({ ...r.onibus, pe });
    // um rótulo de caminhada aponta para o ônibus anterior; o de acesso não aponta para nada
    r = antes?.onibus ? antes : antes?.de;
  }
  return pernas;
}

/** Linhas que vão direto: é a lista de "quais ônibus servem este caminho" */
function diretas(rede, origem, destino, trilhos) {
  const no = new Map(origem.map(([s, d]) => [s, d])), nd = new Map(destino.map(([s, d]) => [s, d]));
  const padroes = new Set();
  for (const [s] of origem) for (const [pi] of rede.porParada[s]) padroes.add(pi);
  const out = [];
  for (const pi of padroes) {
    const p = rede.padroes[pi];
    if (!trilhos && ehTrilho(rede, p)) continue;
    let emb = null, melhor = null;
    p.s.forEach((si, k) => {
      if (emb && nd.has(si)) {
        const custo = emb.valor + (p.t[k] / 60) * TRAFEGO + minPe(nd.get(si)) * (1 + PESO_PE);
        if (!melhor || custo < melhor.custo) melhor = { custo, i: emb.i, j: k, pe: emb.d, peFim: nd.get(si) };
      }
      if (no.has(si)) {
        const valor = minPe(no.get(si)) * (1 + PESO_PE) - (p.t[k] / 60) * TRAFEGO;
        if (!emb || valor < emb.valor) emb = { valor, i: k, d: no.get(si) };
      }
    });
    if (melhor) out.push({ pi, ...melhor });
  }
  return out;
}

const nomeParada = (s) => ({ id: s[0], nome: s[1], desc: s[4], lat: s[2], lon: s[3] });

function recortar(rede, p, i, j) {
  const ponto = (si) => [rede.paradas[si][2], rede.paradas[si][3]];
  if (!p.g) return p.s.slice(i, j + 1).map(ponto);
  const maisPerto = (alvo, desde) => {
    let melhor = desde, d = Infinity;
    for (let k = desde; k < p.g.length; k++) {
      const x = metros(alvo[0], alvo[1], p.g[k][0], p.g[k][1]);
      if (x < d) { d = x; melhor = k; }
    }
    return melhor;
  };
  const a = maisPerto(ponto(p.s[i]), 0), b = maisPerto(ponto(p.s[j]), a);
  return p.g.slice(a, b + 1);
}

function trecho(rede, pi, i, j, quando, peAntes) {
  const p = rede.padroes[pi], r = rede.rotas[p.r];
  const parada = (si) => nomeParada(rede.paradas[si]);
  return {
    padrao: pi, linha: p.r, codigo: r.codigo || p.r, operadora: r.op || 'sptrans', modo: r.modo || 'onibus',
    sentido: p.d, destino: p.h, nome: r.nome, cor: r.cor, corTexto: r.texto,
    peAntes: Math.round(minPe(peAntes)),
    embarque: parada(p.s[i]), desembarque: parada(p.s[j]),
    paradas: j - i, minutosViagem: Math.max(1, Math.round(((p.t[j] - p.t[i]) / 60) * TRAFEGO)),
    intervalo: intervaloAgora(p, quando, p.t[i]),
    programados: p.p ? proximasPassagens(p, quando, p.t[i]).slice(0, 6) : null,
    tracado: recortar(rede, p, i, j),
    lista: p.s.slice(i, j + 1).map((si) => { const { id, nome, desc, lat, lon } = parada(si); return { id, nome, desc, lat, lon }; }),
  };
}

function montar(rede, quando, pernas, peFim, tempo, parada = false) {
  const trechos = pernas.map((x) => trecho(rede, x.pi, x.i, x.j, quando, x.pe));
  const peInicio = trechos[0].peAntes, fim = Math.round(minPe(peFim));
  const peTroca = trechos.slice(1).reduce((n, t) => n + t.peAntes, 0);
  const pe = peInicio + peTroca + fim, trocas = trechos.length - 1;
  const total = Math.max(1, Math.round(tempo));
  return {
    trechos, peInicio, peTroca, peFim: fim, pe, trocas, total,
    espera: Math.round(pernas[0].espera ?? 45),
    custo: Math.round(total + pe * PESO_PE + trocas * PESO_TROCA),
    ...(parada && { parada: true }),
  };
}

/** Tempo de porta a porta de uma linha direta */
function montarDireta(rede, hora, quando, d) {
  const p = rede.padroes[d.pi], h = hora(d.pi), pronto = minPe(d.pe), desloc = (p.t[d.i] / 60) * TRAFEGO;
  let espera = null;
  if (h?.saidas) {
    const saida = proximaSaida(h.saidas, pronto, desloc);
    if (saida != null) espera = saida + desloc - pronto;
  } else if (h) espera = h.intervalo / 2;
  const total = pronto + (espera ?? 45) + ((p.t[d.j] - p.t[d.i]) / 60) * TRAFEGO + minPe(d.peFim);
  return montar(rede, quando, [{ pi: d.pi, i: d.i, j: d.j, pe: d.pe, espera: espera ?? 45 }], d.peFim, total, espera == null);
}

const assinatura = (o) => o.trechos.map((t) => t.linha).join('>');

function escolher(opcoes, maximo = 8) {
  const unicas = new Map();
  for (const o of opcoes) {
    const k = assinatura(o);
    if (!unicas.has(k) || o.custo < unicas.get(k).custo) unicas.set(k, o);
  }
  const ordenadas = [...unicas.values()].sort((a, b) => a.custo - b.custo);
  if (!ordenadas.length) return [];
  const teto = ordenadas[0].custo * 1.6 + 12;
  const direta = new Map(ordenadas.filter((o) => !o.trocas).map((o) => [o.trechos[0].linha, o.total]));
  const usos = new Map(), out = [];
  for (const o of ordenadas) {
    if (o.custo > teto) continue;
    if (o.trocas) {
      // se uma das linhas já vai direto, a troca só entra se economizar pelo menos 5 min
      if (o.trechos.some((t) => direta.has(t.linha) && o.total > direta.get(t.linha) - 5)) continue;
      const primeira = o.trechos[0].linha, ultima = o.trechos.at(-1).linha;
      if ((usos.get(`i${primeira}`) || 0) >= 2 || (usos.get(`f${ultima}`) || 0) >= 2) continue;
      usos.set(`i${primeira}`, (usos.get(`i${primeira}`) || 0) + 1);
      usos.set(`f${ultima}`, (usos.get(`f${ultima}`) || 0) + 1);
    }
    out.push(o);
    if (out.length === maximo) break;
  }
  return out;
}

export function planejar(rede, de, para, quando = agoraSP(), { trilhos = false, trafego = 1 } = {}) {
  TRAFEGO = Math.min(2, Math.max(0.7, Number(trafego) || 1));
  try { return planejarAgora(rede, de, para, quando, trilhos); } finally { TRAFEGO = 1; }
}

function planejarAgora(rede, de, para, quando, trilhos) {
  const distancia = metros(de.lat, de.lon, para.lat, para.lon);
  const base = { peDireto: Math.round(minPe(distancia)), emtu: Boolean(rede.emtu), trilhos: Boolean(rede.trilhos), opcoes: [] };
  if (distancia < 250) return { ...base, aviso: 'Os dois lugares são muito perto. Vá a pé.' };
  // não vale a pena se a caminhada for quase igual a ir a pé o caminho todo
  const vale = (o) => o.pe <= 0.75 * base.peDireto;
  const hora = horarios(rede, quando);

  let achadas = [], paradas = [], temPonto = false;
  for (const raio of RAIOS) {
    const origem = rede.perto(de.lat, de.lon, raio), destino = rede.perto(para.lat, para.lon, raio);
    if (!origem.length || !destino.length) continue;
    temPonto = true;

    const linhasDiretas = diretas(rede, origem, destino, trilhos).map((d) => montarDireta(rede, hora, quando, d)).filter(vale);
    achadas = linhasDiretas.filter((o) => !o.parada);
    paradas = linhasDiretas.filter((o) => o.parada);

    // 1ª busca livre; as seguintes tiram uma linha já usada para achar caminhos diferentes
    const proibicoes = [new Set()];
    for (let n = 0; n < proibicoes.length && n < 7; n++) {
      const candidatos = buscar(rede, hora, origem, destino, { proibidas: proibicoes[n], trilhos }).sort((a, b) => a.c - b.c);
      const vistos = new Set();
      for (const c of candidatos) {
        const pernas = reconstruir(c);
        if (!pernas.length) continue;
        const k = pernas.map((x) => rede.padroes[x.pi].r).join('>');
        if (vistos.has(k)) continue;
        vistos.add(k);
        const o = montar(rede, quando, pernas, c.peFim, c.t);
        if (vale(o)) achadas.push(o);
        if (n === 0 && vistos.size <= 3) {
          for (const x of pernas) proibicoes.push(new Set([rede.padroes[x.pi].r]));
        }
        if (vistos.size >= 8) break;
      }
    }
    if (achadas.length) break;
  }

  if (!temPonto) return { ...base, aviso: 'Não achei ponto de ônibus perto de um dos lugares. O app cobre a capital e cidades vizinhas.' };
  let opcoes = escolher(achadas);
  // sem nada rodando agora, ainda mostra quais linhas fazem o caminho
  if (!opcoes.length) opcoes = escolher(paradas, 5);
  let aviso = null;
  if (!opcoes.length) aviso = 'Não achei caminho de ônibus entre esses dois lugares agora.';
  else if (opcoes.every((o) => o.parada)) aviso = 'Nenhum ônibus rodando agora neste caminho. Estas são as linhas que fazem o trajeto em outros horários.';
  return { ...base, opcoes, aviso };
}
