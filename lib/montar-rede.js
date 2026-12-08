// Transforma as tabelas do GTFS na rede que o app usa. Serve para o computador (scripts/build-data.mjs)
// e para o app Android, que monta a rede no próprio celular.
// tabela(nome, cadaLinha, obrigatorio) percorre um arquivo do GTFS; cadaLinha recebe valor('coluna').

// região da capital e cidades vizinhas
const AREA = { sul: -23.88, norte: -23.1, oeste: -47.25, leste: -45.65 };
const naArea = (lat, lon) => lat >= AREA.sul && lat <= AREA.norte && lon >= AREA.oeste && lon <= AREA.leste;

const segundos = (h) => { const [a, b, c] = h.split(':').map(Number); return a * 3600 + b * 60 + (c || 0); };
const arred = (x) => Math.round(Number(x) * 1e5) / 1e5;
const DIAS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

// Simplifica o traçado (Douglas-Peucker, tolerância ~8 m)
function simplificar(p, tol = 0.00008) {
  if (p.length < 3) return p;
  const manter = new Uint8Array(p.length); manter[0] = manter[p.length - 1] = 1;
  const pilha = [[0, p.length - 1]];
  while (pilha.length) {
    const [a, b] = pilha.pop();
    let max = 0, idx = -1;
    const [ax, ay] = p[a], dx = p[b][0] - ax, dy = p[b][1] - ay, len = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const t = len ? Math.max(0, Math.min(1, ((p[i][0] - ax) * dx + (p[i][1] - ay) * dy) / len)) : 0;
      const d = Math.hypot(p[i][0] - ax - t * dx, p[i][1] - ay - t * dy);
      if (d > max) { max = d; idx = i; }
    }
    if (max > tol) { manter[idx] = 1; pilha.push([a, idx], [idx, b]); }
  }
  return p.filter((_, i) => manter[i]);
}

export const novaRede = () => ({ rotas: {}, paradas: [], padroes: [] });

/** Soma uma operadora à rede. porHorario = true quando o arquivo traz o horário de cada viagem (EMTU) */
export async function juntar(rede, tabela, { prefixo, porHorario, op }) {
  // metrô e trem vêm no arquivo da SPTrans; o app só usa se a pessoa pedir
  const MODOS = { 1: 'metro', 2: 'trem', 3: 'onibus' };
  const rotas = new Map();
  await tabela('routes.txt', (v) => {
    const modo = MODOS[v('route_type')];
    if (!modo || (porHorario && modo !== 'onibus')) return;
    rotas.set(v('route_id'), {
      nome: v('route_long_name'), codigo: v('route_short_name') || v('route_id'), op, ...(modo !== 'onibus' && { modo }),
      cor: v('route_color') || (op === 'emtu' ? '1f5fbf' : '1d4ed8'), texto: v('route_text_color') || 'ffffff',
    });
  });

  const calendario = new Map();
  await tabela('calendar.txt', (v) => calendario.set(v('service_id'), DIAS.reduce((m, d, i) => m | (v(d) === '1' ? 1 << i : 0), 0)));

  const viagens = new Map();
  await tabela('trips.txt', (v) => {
    if (!rotas.has(v('route_id'))) return;
    viagens.set(v('trip_id'), {
      r: v('route_id'), d: Number(v('direction_id') || 0), h: v('trip_headsign'),
      servico: v('service_id'), forma: v('shape_id'), p: [], f: [],
    });
  });

  const todas = new Map();
  await tabela('stops.txt', (v) => todas.set(v('stop_id'), [v('stop_id'), v('stop_name'), arred(v('stop_lat')), arred(v('stop_lon')), v('stop_desc')]));

  const ids = [...todas.keys()], numero = new Map(ids.map((id, i) => [id, i]));
  await tabela('stop_times.txt', (v) => {
    const viagem = viagens.get(v('trip_id')), parada = numero.get(v('stop_id'));
    const hora = v('arrival_time') || v('departure_time');
    if (viagem && parada !== undefined && hora) viagem.p.push(Number(v('stop_sequence')), parada, segundos(hora));
  });
  await tabela('frequencies.txt', (v) => {
    viagens.get(v('trip_id'))?.f.push([segundos(v('start_time')), segundos(v('end_time')), Number(v('headway_secs'))]);
  }, false);

  // junta as viagens que passam pelas mesmas paradas
  const padroes = new Map();
  for (const [id, viagem] of viagens) {
    const passos = [];
    for (let i = 0; i < viagem.p.length; i += 3) passos.push([viagem.p[i], viagem.p[i + 1], viagem.p[i + 2]]);
    viagem.p = null;
    if (passos.length < 2) continue;
    passos.sort((a, b) => a[0] - b[0]);
    if (porHorario) {
      const dentro = passos.filter(([, k]) => naArea(todas.get(ids[k])[2], todas.get(ids[k])[3])).length;
      if (dentro < passos.length * 0.8) continue;
    }
    const chave = porHorario ? `${viagem.r}|${viagem.d}|${passos.map((x) => x[1]).join(',')}` : id;
    let padrao = padroes.get(chave);
    if (!padrao) {
      const t0 = passos[0][2];
      padroes.set(chave, padrao = { viagem, paradas: passos.map((x) => ids[x[1]]), t: passos.map((x) => x[2] - t0), saidas: new Map() });
    }
    if (porHorario) {
      const mascara = calendario.get(viagem.servico) ?? 127;
      if (!padrao.saidas.has(mascara)) padrao.saidas.set(mascara, new Set());
      padrao.saidas.get(mascara).add(passos[0][2]);
    }
  }
  if (!padroes.size) throw new Error('nenhuma linha de ônibus encontrada no GTFS');

  const usadas = new Set([...padroes.values()].map((p) => p.viagem.forma).filter(Boolean));
  const formas = new Map();
  await tabela('shapes.txt', (v) => {
    const id = v('shape_id');
    if (!usadas.has(id)) return;
    if (!formas.has(id)) formas.set(id, []);
    formas.get(id).push([Number(v('shape_pt_sequence')), arred(v('shape_pt_lat')), arred(v('shape_pt_lon'))]);
  }, false);
  for (const [id, f] of formas) formas.set(id, simplificar(f.sort((a, b) => a[0] - b[0]).map((p) => [p[1], p[2]])));

  const indice = new Map();
  for (const { viagem, paradas, t, saidas } of padroes.values()) {
    const s = paradas.map((id) => {
      if (!indice.has(id)) {
        const p = todas.get(id);
        indice.set(id, rede.paradas.length);
        rede.paradas.push([prefixo + p[0], p[1], p[2], p[3], p[4]]);
      }
      return indice.get(id);
    });
    const rota = rotas.get(viagem.r);
    rede.rotas[prefixo + viagem.r] = rota;
    rede.padroes.push({
      r: prefixo + viagem.r, d: viagem.d, h: viagem.h || rota.nome, s, t, f: viagem.f, g: formas.get(viagem.forma) || null,
      dias: porHorario ? 127 : calendario.get(viagem.servico) ?? 127,
      ...(porHorario && { p: [...saidas].map(([mascara, horas]) => [mascara, [...horas].sort((a, b) => a - b)]) }),
    });
  }
  return { linhas: new Set([...padroes.values()].map((p) => p.viagem.r)).size, sentidos: padroes.size, paradas: indice.size };
}
