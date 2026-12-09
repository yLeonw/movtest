import { lotacaoDe } from './lotacao.js';
import * as api from './olhovivo.js';
import { projetar, pontoEm } from './geo.js';
import { linhaEmtu, carrosDoSentido } from './emtu.js';

const hm = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

/** Minutos entre o horário de referência (hr) e a chegada prevista (t), ambos "HH:mm" */
export function minutosAte(t, hr) {
  let d = (hm(t) - hm(hr) + 1440) % 1440;
  // nos exemplos da documentação, "t" vem em UTC (3 h à frente de "hr"); ônibus a mais de 2h50 não existe aqui
  if (d >= 170 && d < 300) d = Math.max(0, d - 180);
  return d > 720 ? 0 : d;
}

/** Horário local de chegada: horário de referência + minutos */
export function horarioDe(hr, minutos) {
  const total = (hm(hr) + minutos) % 1440;
  return [Math.floor(total / 60), total % 60].map((n) => String(n).padStart(2, '0')).join(':');
}

const veiculo = (v) => ({ prefixo: String(v.p), lat: v.py, lon: v.px, acessivel: Boolean(v.a), atualizado: v.ta });

/** Tempo programado (s) correspondente a uma distância percorrida no traçado */
function tempoEm(marcos, ao) {
  for (let k = 1; k < marcos.length; k++) {
    if (ao <= marcos[k].ao) {
      const a = marcos[k - 1], b = marcos[k], f = b.ao > a.ao ? (ao - a.ao) / (b.ao - a.ao) : 0;
      return a.t + Math.max(0, f) * (b.t - a.t);
    }
  }
  return marcos.at(-1).t;
}

// GPS com mais de 3 min não diz mais onde o ônibus está
export const VELHO = 3 * 60000;


/**
 * O GPS dos ônibus chega com atraso (a SPTrans atualiza a cada 30 a 60 s, e ainda guardamos alguns segundos).
 * Para o ônibus não aparecer "para trás", ele é adiantado no trajeto pelo tempo que passou desde a leitura,
 * no ritmo da tabela. Até 3 min; quem está parado no ponto inicial fica onde está.
 */
export function adiantar(rede, padrao, veiculos, agora = Date.now()) {
  if (!padrao) return veiculos;
  const linha = padrao.g || padrao.s.map((si) => [rede.paradas[si][2], rede.paradas[si][3]]);
  let desde = 0;
  const marcos = padrao.s.map((si, k) => {
    const p = rede.paradas[si], pr = projetar(linha, p[2], p[3], desde);
    desde = pr.ao;
    return { ao: pr.ao, t: padrao.t[k] };
  });
  return veiculos.map((v) => {
    const quando = v.atualizado ? Date.parse(v.atualizado) : NaN;
    if (!Number.isFinite(quando)) return v;
    const idade = (agora - quando) / 1000;
    if (idade < 10 || idade * 1000 > VELHO) return { ...v, idade: Math.round(idade) };
    const pr = projetar(linha, v.lat, v.lon);
    if (pr.fora > 150 || pr.ao <= marcos[0].ao + 30) return { ...v, idade: Math.round(idade) };
    const alvoT = Math.min(padrao.t.at(-1), tempoEm(marcos, pr.ao) + idade * 0.9);
    let k = marcos.findIndex((m) => m.t >= alvoT);
    if (k <= 0) k = Math.max(1, k);
    const a = marcos[k - 1], b = marcos[k];
    const ao = b.t > a.t ? a.ao + ((alvoT - a.t) / (b.t - a.t)) * (b.ao - a.ao) : b.ao;
    const [lat, lon] = pontoEm(linha, Math.max(pr.ao, ao));
    return { ...v, lat, lon, gps: { lat: v.lat, lon: v.lon }, idade: Math.round(idade), adiantado: true };
  });
}

/** Estimativa própria quando a SPTrans não manda previsão: usa o GPS + tempos da tabela */
export function estimar(rede, padrao, posParada, veiculos, agora = Date.now()) {
  const linha = padrao.g || padrao.s.map((si) => [rede.paradas[si][2], rede.paradas[si][3]]);
  let desde = 0;
  const marcos = padrao.s.slice(0, posParada + 1).map((si, k) => {
    const p = rede.paradas[si], pr = projetar(linha, p[2], p[3], desde);
    desde = pr.ao;
    return { ao: pr.ao, t: padrao.t[k] };
  });
  const alvo = marcos.at(-1);
  const out = [];
  for (const v of veiculos) {
    if (v.atualizado && agora - Date.parse(v.atualizado) > VELHO) continue; // GPS velho
    const pr = projetar(linha, v.lat, v.lon);
    if (pr.fora > 120 || pr.ao > alvo.ao) continue; // fora da rota ou já passou
    // parado no ponto inicial: não dá para saber quando sai (a conta daria a viagem inteira, sem a espera)
    if (posParada > 0 && pr.ao <= marcos[0].ao + 30) continue;
    const minutos = Math.round((alvo.t - tempoEm(marcos, pr.ao)) / 60);
    out.push({ ...v, minutos, horario: null, fonte: 'estimativa' });
  }
  return out.sort((a, b) => a.minutos - b.minutos).slice(0, 6);
}

/**
 * Junta a previsão da SPTrans com a conta pelo GPS, ônibus por ônibus.
 * A previsão às vezes vem bem diferente de onde o ônibus está no mapa (ex.: 60 min com ele a 7 min do ponto):
 * nesse caso vale a conta pela posição. Todo ônibus que vem para o ponto ganha um tempo.
 */
export function juntar(previstas, estimadas) {
  const porCarro = new Map(estimadas.map((e) => [e.prefixo, e]));
  const out = [];
  for (const p of previstas) {
    const e = porCarro.get(p.prefixo);
    porCarro.delete(p.prefixo);
    if (e) {
      const longe = Math.abs(p.minutos - e.minutos) > Math.max(8, e.minutos * 0.6);
      out.push(longe ? { ...p, ...e } : { ...e, ...p });
    } else if (p.minutos <= 90) out.push(p);
  }
  out.push(...porCarro.values());
  return out.sort((a, b) => a.minutos - b.minutos);
}

/**
 * Só os ônibus que estão de fato em cima do trajeto (até 150 m), com GPS recente.
 * Marca "vindo" quem ainda não passou do seu ponto. Os que vêm primeiro ficam na frente.
 */
export function separar(rede, padrao, parada, veiculos, agora = Date.now()) {
  if (!padrao) return [];
  const linha = padrao.g || padrao.s.map((si) => [rede.paradas[si][2], rede.paradas[si][3]]);
  const k = padrao.s.findIndex((si) => rede.paradas[si][0] === parada);
  const alvo = k >= 0 ? projetar(linha, rede.paradas[padrao.s[k]][2], rede.paradas[padrao.s[k]][3]).ao : Infinity;
  const out = [];
  for (const v of veiculos) {
    if (v.atualizado && agora - Date.parse(v.atualizado) > VELHO) continue;
    const { ao, fora } = projetar(linha, v.lat, v.lon);
    if (fora > 150) continue; // longe do trajeto: outro sentido, garagem ou GPS errado
    out.push({ ...v, vindo: ao <= alvo + 30, falta: alvo - ao });
  }
  return out.sort((a, b) => (b.vindo - a.vindo) || (a.vindo ? a.falta - b.falta : b.falta - a.falta)).map(({ falta, ...v }) => v);
}

/** O trajeto da linha que passa no ponto (a linha pode ter variantes; a principal às vezes não passa ali) */
export function padraoCom(rede, linha, sentido, parada) {
  const principal = rede.padroes[rede.porLinha.get(`${linha}|${sentido}`)];
  const tem = (p) => p && p.s.some((si) => rede.paradas[si][0] === parada);
  if (tem(principal)) return principal;
  return rede.padroes.find((p) => p.r === linha && p.d === sentido && tem(p)) || principal;
}

async function itemSptrans(rede, { linha, sentido, parada }) {
  const resposta = { chave: `${linha}~${sentido}~${parada}`, operadora: 'sptrans', linha, sentido, parada, chegadas: [], veiculos: [], erro: null };
  try {
    const gateway = api.modoGateway();
    let previsao = null;
    // na APILIB a previsão pode não estar liberada: aí o app estima pelo GPS
    // na APILIB a previsão por ponto costuma ser lenta ou negada: espera no máximo 4 s e segue pelo GPS
    const previsaoLimite = gateway ? Promise.race([api.previsaoParada(parada), new Promise((_, n) => setTimeout(() => n(new Error('previsão lenta')), 4000))]) : api.previsaoParada(parada);
    try { previsao = await previsaoLimite; } catch (e) { if (!gateway) throw e; }
    const l = previsao?.p?.l?.find((x) => x.c === linha && x.sl === sentido + 1);
    if (l) {
      resposta.chegadas = l.vs
        .map((v) => {
          const minutos = minutosAte(v.t, previsao.hr);
          return { ...veiculo(v), horario: horarioDe(previsao.hr, minutos), minutos, fonte: 'sptrans' };
        })
        .sort((a, b) => a.minutos - b.minutos);
    }
    if (gateway) {
      // /Posicao traz a frota inteira: separa a linha e o sentido daqui
      const geral = await api.posicaoGeral();
      resposta.veiculos = (geral?.l || []).filter((x) => x.c === linha && x.sl === sentido + 1)
        .flatMap((x) => x.vs || []).map(veiculo);
    } else {
      const cl = l?.cl ?? (await api.codigoLinha(linha, sentido));
      if (cl != null) {
        const pos = await api.posicaoLinha(cl);
        resposta.veiculos = (pos?.vs || []).map(veiculo);
      }
    }
    const padrao = padraoCom(rede, linha, sentido, parada);
    resposta.veiculos = separar(rede, padrao, parada, adiantar(rede, padrao, resposta.veiculos));
    const k = padrao ? padrao.s.findIndex((si) => rede.paradas[si][0] === parada) : -1;
    if (k > 0 && resposta.veiculos.length) resposta.chegadas = juntar(resposta.chegadas, estimar(rede, padrao, k, resposta.veiculos)).slice(0, 6);
  } catch (e) {
    resposta.erro = e.message;
  }
  return resposta;
}

async function itemEmtu(rede, { padrao: pi, parada, linha }) {
  const resposta = { chave: `E~${pi}~${parada}~${linha}`, operadora: 'emtu', linha, parada, chegadas: [], veiculos: [], erro: null };
  try {
    const padrao = rede.padroes[pi], rota = padrao && rede.rotas[padrao.r];
    // confere se o trajeto ainda é o mesmo (os dados mudam quando o app é atualizado)
    if (!padrao?.p || (rota.codigo || padrao.r) !== linha) return resposta;
    const ponto = (si) => [rede.paradas[si][2], rede.paradas[si][3]];
    resposta.veiculos = separar(rede, padrao, parada, adiantar(rede, padrao, carrosDoSentido(await linhaEmtu(linha), ponto(padrao.s[0]), ponto(padrao.s.at(-1)), padrao.d)));
    const k = padrao.s.findIndex((si) => rede.paradas[si][0] === parada);
    if (k > 0 && resposta.veiculos.length) resposta.chegadas = estimar(rede, padrao, k, resposta.veiculos);
  } catch (e) {
    resposta.erro = e.message;
  }
  return resposta;
}

const item = (rede, x) => (x.operadora === 'emtu' ? itemEmtu(rede, x) : itemSptrans(rede, x));

export async function aoVivo(rede, itens) {
  const out = [];
  // de 4 em 4 para não sobrecarregar os servidores
  for (let i = 0; i < itens.length; i += 4) out.push(...await Promise.all(itens.slice(i, i + 4).map((x) => item(rede, x))));
  // quem está dentro avisou se está lotado?
  await Promise.all(out.map(async (x) => {
    const linha = x.operadora === 'emtu' ? rede.padroes[x.padrao]?.r : x.linha;
    const sentido = x.operadora === 'emtu' ? rede.padroes[x.padrao]?.d : x.sentido;
    if (linha != null) x.lotacao = await lotacaoDe(linha, sentido);
  }));
  return out;
}
