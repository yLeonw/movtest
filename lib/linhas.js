// A ficha de uma linha (horários, duração, paradas), os carros dela agora e as linhas que passam perto.
import { agoraSP, intervaloAgora, proximasPassagens } from './planejador.js';
import { projetar } from './geo.js';
import * as api from './olhovivo.js';
import { linhaEmtu, carrosDoSentido } from './emtu.js';
import { estimar, minutosAte, juntar, adiantar, VELHO } from './aovivo.js';

const relogio = (seg) => {
  const m = Math.round(seg / 60) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

const NOMES_DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export function rotuloDias(mascara) {
  if (mascara === 127) return 'Todos os dias';
  if (mascara === 62) return 'Segunda a sexta';
  if (mascara === 64) return 'Sábado';
  if (mascara === 1) return 'Domingo';
  if (mascara === 65) return 'Sábado e domingo';
  if (mascara === 126) return 'Segunda a sábado';
  return NOMES_DIAS.filter((_, i) => mascara & (1 << i)).join(', ');
}

const codigoDe = (rede, p) => rede.rotas[p.r].codigo || p.r;
const peso = (p) => (p.p ? p.p.reduce((n, [, horas]) => n + horas.length, 0) : p.f.length);

// índices montados uma vez por rede: trajeto principal de cada linha e número de cada parada
const indices = new WeakMap();
function indice(rede) {
  let x = indices.get(rede);
  if (x) return x;
  const principal = new Map(); // r -> Map(d -> pi)
  rede.padroes.forEach((p, pi) => {
    if (!principal.has(p.r)) principal.set(p.r, new Map());
    const m = principal.get(p.r), atual = m.get(p.d);
    if (atual === undefined || peso(p) > peso(rede.padroes[atual])) m.set(p.d, pi);
  });
  const parada = new Map(rede.paradas.map((p, si) => [p[0], si]));
  x = { principal, parada };
  indices.set(rede, x);
  return x;
}

/** Um trajeto por sentido; quando há vários (EMTU), o que tem mais viagens */
function sentidosDe(rede, r) {
  return [...(indice(rede).principal.get(r) || [])].sort((a, b) => a[0] - b[0]);
}

export const paradaPorId = (rede, id) => indice(rede).parada.get(id) ?? null;

/** Escolhe o trajeto: o número pedido, se for mesmo dessa linha e sentido, senão o principal */
export function achar(rede, r, d, pi) {
  const p = rede.padroes[pi];
  if (p && p.r === r && p.d === d) return pi;
  return sentidosDe(rede, r).find(([x]) => x === d)?.[1] ?? null;
}

function horarios(p) {
  if (p.p) {
    return {
      tipo: 'saidas',
      grupos: p.p.map(([mascara, horas]) => ({ dias: rotuloDias(mascara), saidas: [...new Set(horas.map(relogio))].sort() })),
    };
  }
  // a tabela da capital diz de quanto em quanto tempo sai, não o minuto de cada saída
  const faixas = [];
  for (const [ini, fim, cada] of [...p.f].sort((a, b) => a[0] - b[0])) {
    const min = Math.max(1, Math.round(cada / 60)), ultima = faixas.at(-1);
    if (ultima && ultima.cada === min && ini - ultima.fimSeg <= 120) { ultima.fimSeg = fim; ultima.ate = relogio(fim); }
    else faixas.push({ de: relogio(ini), ate: relogio(fim), cada: min, fimSeg: fim });
  }
  return { tipo: 'intervalos', dias: rotuloDias(p.dias), faixas: faixas.map(({ de, ate, cada }) => ({ de, ate, cada })) };
}

export function ficha(rede, pi, quando = agoraSP()) {
  const p = rede.padroes[pi], rota = rede.rotas[p.r];
  const paradas = p.s.map((si, k) => {
    const [id, nome, lat, lon] = rede.paradas[si];
    return { id, nome, lat, lon, min: Math.round(p.t[k] / 60) };
  });
  return {
    r: p.r, d: p.d, p: pi, codigo: codigoDe(rede, p), nome: rota.nome, cor: rota.cor, corTexto: rota.texto,
    operadora: rota.op || 'sptrans', modo: rota.modo || 'onibus', destino: p.h,
    sentidos: sentidosDe(rede, p.r).map(([d, i]) => ({ d, p: i, destino: rede.padroes[i].h })),
    duracao: Math.max(1, Math.round(p.t.at(-1) / 60)),
    intervalo: intervaloAgora(p, quando),
    proximas: p.p ? proximasPassagens(p, quando).slice(0, 6) : null,
    horarios: horarios(p),
    paradas,
    tracado: p.g || paradas.map((x) => [x.lat, x.lon]),
  };
}

const carro = (v) => ({ prefixo: String(v.p), lat: v.py, lon: v.px, acessivel: Boolean(v.a), atualizado: v.ta });

async function carrosCrus(rede, p) {
  const rota = rede.rotas[p.r];
  if (rota.op === 'emtu') {
    const ponta = (si) => [rede.paradas[si][2], rede.paradas[si][3]];
    return carrosDoSentido(await linhaEmtu(rota.codigo || p.r), ponta(p.s[0]), ponta(p.s.at(-1)), p.d);
  }
  if (api.modoGateway()) {
    const geral = await api.posicaoGeral();
    return (geral?.l || []).filter((x) => x.c === p.r && x.sl === p.d + 1).flatMap((x) => x.vs || []).map(carro);
  }
  const cl = await api.codigoLinha(p.r, p.d);
  return cl == null ? [] : ((await api.posicaoLinha(cl))?.vs || []).map(carro);
}

/** Onde cada carro está no trajeto: próxima parada, minutos até o fim e até o ponto escolhido */
export function situar(rede, pi, veiculos, parada, agora = Date.now()) {
  const p = rede.padroes[pi];
  const linha = p.g || p.s.map((si) => [rede.paradas[si][2], rede.paradas[si][3]]);
  let desde = 0;
  const marcos = p.s.map((si, k) => {
    const x = rede.paradas[si], pr = projetar(linha, x[2], x[3], desde);
    desde = pr.ao;
    return { ao: pr.ao, t: p.t[k], si };
  });
  const alvo = parada ? p.s.findIndex((si) => rede.paradas[si][0] === parada) : -1;
  const out = [];
  for (const v of veiculos) {
    if (v.atualizado && agora - Date.parse(v.atualizado) > VELHO) continue; // GPS velho
    const { ao, fora } = projetar(linha, v.lat, v.lon);
    let k = marcos.findIndex((m) => m.ao > ao);
    if (k < 0) k = marcos.length - 1;
    const antes = marcos[Math.max(0, k - 1)], depois = marcos[k];
    const parte = depois.ao > antes.ao ? Math.min(1, Math.max(0, (ao - antes.ao) / (depois.ao - antes.ao))) : 0;
    const tempo = antes.t + parte * (depois.t - antes.t);
    if (fora > 150) continue; // fora do trajeto: outro sentido, garagem ou GPS errado
    const naRota = true;
    const seguinte = rede.paradas[depois.si];
    out.push({
      ...v,
      // parado no começo da linha: ainda não dá para saber a hora que sai
      noInicio: naRota && ao <= marcos[0].ao + 20,
      passo: naRota ? k : null,
      perto: naRota ? seguinte[1] : null,
      proxima: naRota ? { nome: seguinte[1], lat: seguinte[2], lon: seguinte[3] } : null,
      paraOFim: naRota ? Math.max(0, Math.round((p.t.at(-1) - tempo) / 60)) : null,
      paraSeuPonto: naRota && alvo >= 0 && ao <= marcos[alvo].ao ? Math.max(0, Math.round((marcos[alvo].t - tempo) / 60)) : null,
    });
  }
  // quem está chegando no seu ponto primeiro; depois, pela ordem no trajeto
  const ordem = (x) => (x.paraSeuPonto ?? 10000 + (x.paraOFim ?? 10000));
  return out.sort((a, b) => ordem(a) - ordem(b));
}

export async function carrosAgora(rede, pi, parada) {
  return situar(rede, pi, adiantar(rede, rede.padroes[pi], await carrosCrus(rede, rede.padroes[pi])), parada);
}

/** Linhas que passam perto de um lugar, cada uma com o ponto mais próximo */
export function linhasPerto(rede, lat, lon, quando = agoraSP(), maximo = 30) {
  const vistas = new Map();
  for (const [si, metros] of rede.perto(lat, lon, 600)) {
    for (const [pi, pos] of rede.porParada[si]) {
      const p = rede.padroes[pi], chave = `${p.r}|${p.d}`;
      if (vistas.has(chave) || pos === p.s.length - 1) continue; // ali é o fim: não dá para embarcar
      const rota = rede.rotas[p.r];
      if (rota.modo) continue;
      const proximas = p.p ? proximasPassagens(p, quando, p.t[pos]) : null;
      vistas.set(chave, {
        r: p.r, d: p.d, p: pi, codigo: rota.codigo || p.r, destino: p.h, cor: rota.cor, corTexto: rota.texto,
        parada: rede.paradas[si][1], paradaId: rede.paradas[si][0], lat: rede.paradas[si][2], lon: rede.paradas[si][3],
        metros: Math.round(metros), intervalo: intervaloAgora(p, quando, p.t[pos]), proxima: proximas?.[0] ?? null,
      });
    }
  }
  // as que estão rodando primeiro, depois as mais perto
  return [...vistas.values()].sort((a, b) => (a.intervalo == null) - (b.intervalo == null) || a.metros - b.metros).slice(0, maximo);
}

/* ---------- busca por número ou nome ---------- */
const normal = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function procurarLinhas(rede, texto, quando = agoraSP(), maximo = 40) {
  const q = normal(texto).trim(), qc = q.replace(/[\s-]/g, '');
  if (qc.length < 2) return [];
  const achadas = [];
  for (const [r, sentidos] of indice(rede).principal) {
    const rota = rede.rotas[r], codigo = rota.codigo || r, c = normal(codigo).replace(/[\s-]/g, '');
    const nomes = normal([rota.nome, ...[...sentidos.values()].map((pi) => rede.padroes[pi].h)].join(' '));
    const nota = c === qc ? 0 : c.startsWith(qc) ? 1 : c.includes(qc) ? 2 : nomes.includes(q) ? 3 : -1;
    if (nota < 0) continue;
    for (const [d, pi] of sentidos) {
      const p = rede.padroes[pi];
      achadas.push({
        nota, r, d, p: pi, codigo, nome: rota.nome, destino: p.h, cor: rota.cor, corTexto: rota.texto,
        modo: rota.modo || 'onibus', intervalo: intervaloAgora(p, quando),
      });
    }
  }
  return achadas.sort((a, b) => a.nota - b.nota || a.codigo.localeCompare(b.codigo, 'pt') || a.d - b.d)
    .slice(0, maximo).map(({ nota, ...x }) => x);
}

/* ---------- um ponto: as linhas que passam e quando chegam ---------- */
function linhasDoPonto(rede, si) {
  const vistas = new Map();
  for (const [pi, pos] of rede.porParada[si]) {
    const p = rede.padroes[pi], k = `${p.r}|${p.d}`;
    if (pos === p.s.length - 1) continue; // ali o ônibus termina
    // prefere o trajeto principal da linha, se ele passa aqui
    if (vistas.has(k) && indice(rede).principal.get(p.r)?.get(p.d) !== pi) continue;
    vistas.set(k, { pi, pos });
  }
  return [...vistas.values()];
}

export function fichaPonto(rede, si, quando = agoraSP()) {
  const [id, nome, lat, lon, desc] = rede.paradas[si];
  const itens = linhasDoPonto(rede, si).map(({ pi, pos }) => {
    const p = rede.padroes[pi], rota = rede.rotas[p.r];
    return {
      r: p.r, d: p.d, p: pi, codigo: rota.codigo || p.r, destino: p.h, cor: rota.cor, corTexto: rota.texto,
      modo: rota.modo || 'onibus', operadora: rota.op || 'sptrans',
      intervalo: intervaloAgora(p, quando, p.t[pos]),
      programados: p.p ? proximasPassagens(p, quando, p.t[pos]).slice(0, 3) : null,
    };
  });
  // as que estão rodando primeiro
  itens.sort((a, b) => (a.intervalo == null) - (b.intervalo == null) || a.codigo.localeCompare(b.codigo, 'pt'));
  return { id, nome, desc, lat, lon, itens };
}

/**
 * Chegadas ao vivo de todas as linhas do ponto. Na capital usa uma consulta só:
 * a previsão do ponto (se liberada) ou a frota inteira, que o app já guarda por alguns segundos.
 */
export async function pontoAgora(rede, si, { capital = true, emtu = true } = {}) {
  const id = rede.paradas[si][0];
  const lista = linhasDoPonto(rede, si).map((x) => ({ ...x, padrao: rede.padroes[x.pi], rota: rede.rotas[rede.padroes[x.pi].r] }));
  const daCapital = lista.filter((x) => !x.rota.modo && x.rota.op !== 'emtu');
  const erros = [];
  let previsao = null, geral = null;
  if (capital && daCapital.length) {
    const pedido = api.modoGateway() ? Promise.race([api.previsaoParada(id), new Promise((_, n) => setTimeout(() => n(new Error('previsão lenta')), 4000))]) : api.previsaoParada(id);
    try { previsao = await pedido; } catch (e) { if (!api.modoGateway()) erros.push(e.message); }
    if (api.modoGateway()) { try { geral = await api.posicaoGeral(); } catch (e) { erros.push(e.message); } }
  }
  const metropolitanas = emtu ? lista.filter((x) => x.rota.op === 'emtu').slice(0, 8) : [];
  const carrosEmtu = new Map(await Promise.all(metropolitanas.map(async (x) => {
    try { return [x, await carrosCrus(rede, x.padrao)]; } catch { return [x, []]; }
  })));

  const linhas = [];
  for (const x of lista) {
    let chegadas = [];
    if (daCapital.includes(x)) {
      const l = previsao?.p?.l?.find((y) => y.c === x.padrao.r && y.sl === x.padrao.d + 1);
      if (l) chegadas = l.vs.map((v) => ({ ...carro(v), minutos: minutosAte(v.t, previsao.hr), fonte: 'sptrans' }));
      if (geral && x.pos > 0) {
        const vs = (geral.l || []).filter((y) => y.c === x.padrao.r && y.sl === x.padrao.d + 1).flatMap((y) => y.vs || []).map(carro);
        chegadas = juntar(chegadas, estimar(rede, x.padrao, x.pos, adiantar(rede, x.padrao, vs)));
      } else if (l && x.pos > 0) {
        // sem a frota inteira: confere a previsão com a posição que veio junto com ela
        chegadas = juntar(chegadas, estimar(rede, x.padrao, x.pos, chegadas.filter((c) => c.lat != null)));
      }
    } else if (carrosEmtu.has(x) && x.pos > 0) chegadas = estimar(rede, x.padrao, x.pos, adiantar(rede, x.padrao, carrosEmtu.get(x)));
    chegadas.sort((a, b) => a.minutos - b.minutos);
    linhas.push({
      r: x.padrao.r, d: x.padrao.d,
      chegadas: chegadas.slice(0, 3).map((c) => ({ prefixo: c.prefixo, lat: c.lat, lon: c.lon, minutos: c.minutos, fonte: c.fonte, acessivel: c.acessivel })),
    });
  }
  return { linhas, erro: erros[0] || null };
}
