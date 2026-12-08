// Acompanhamento da viagem: quais são os passos e quando passar para o próximo
const metros = (a, b) => {
  const x = (b.lon - a.lon) * Math.cos(((a.lat + b.lat) / 2) * Math.PI / 180);
  return Math.hypot(x, b.lat - a.lat) * 111195;
};

/** Ponto de uma linha [[lat,lon]] mais perto de p: distância até ela e distância percorrida nela */
export function aoLongo(linha, p) {
  const kx = Math.cos(p.lat * Math.PI / 180) * 111195, ky = 111195;
  let andado = 0, melhor = { fora: Infinity, ao: 0 };
  for (let i = 1; i < linha.length; i++) {
    const ax = (linha[i - 1][1] - p.lon) * kx, ay = (linha[i - 1][0] - p.lat) * ky;
    const dx = (linha[i][1] - p.lon) * kx - ax, dy = (linha[i][0] - p.lat) * ky - ay;
    const len = Math.hypot(dx, dy);
    const f = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0;
    const fora = Math.hypot(ax + f * dx, ay + f * dy);
    if (fora < melhor.fora) melhor = { fora, ao: andado + f * len };
    andado += len;
  }
  return melhor;
}

export function passos(opcao, destino) {
  const out = [];
  opcao.trechos.forEach((t, n) => {
    if (t.peAntes > 0 || n === 0) out.push({ tipo: 'andar', n, ate: t.embarque, minutos: t.peAntes });
    out.push({ tipo: 'esperar', n, ate: t.embarque });
    out.push({ tipo: 'viajar', n, ate: t.desembarque });
  });
  out.push({ tipo: 'andar', n: opcao.trechos.length - 1, ate: destino, minutos: opcao.peFim, fim: true });
  out.push({ tipo: 'chegou', ate: destino });
  return out;
}

/** Paradas que faltam até descer, pela posição atual */
export function restantes(trecho, p) {
  const aqui = aoLongo(trecho.tracado, p);
  const faltam = trecho.lista.filter((s, k) => k > 0 && aoLongo(trecho.tracado, s).ao > aqui.ao + 40);
  return { quantas: faltam.length, proxima: faltam[0] || trecho.desembarque, fora: aqui.fora };
}

/** Decide, pela posição do aparelho, se já dá para ir ao próximo passo. precisao em metros */
export function avancar(lista, i, opcao, p, precisao = 20) {
  const passo = lista[i];
  if (!passo || passo.tipo === 'chegou' || precisao > 120) return i;
  if (passo.tipo === 'andar') return metros(p, passo.ate) <= Math.max(45, Math.min(precisao, 70)) ? i + 1 : i;
  const t = opcao.trechos[passo.n];
  if (passo.tipo === 'esperar') {
    // entrou no ônibus: se afastou do ponto seguindo o caminho da linha
    const x = aoLongo(t.tracado, p);
    return x.fora < 60 && x.ao > 180 && metros(p, t.embarque) > 160 ? i + 1 : i;
  }
  return metros(p, passo.ate) <= 70 ? i + 1 : i;
}

/** Quais avisos mandar sobre o ônibus que está vindo. feitos evita repetir o mesmo aviso */
export function avisosDeEspera(chegada, peInicio, codigo, ponto, feitos) {
  if (!chegada || chegada.minutos == null) return [];
  const { minutos } = chegada;
  const quando = minutos <= 0 ? 'agora' : `em ${minutos} min`;
  const carro = `chegando-${chegada.prefixo || chegada.horario || codigo}`;
  if (peInicio > 2 && !feitos.has('sair') && minutos <= peInicio + 3 && minutos >= peInicio - 1) {
    feitos.add('sair');
    return [{ titulo: 'Hora de sair', texto: `O ${codigo} passa ${quando} e o ponto fica a ${peInicio} min a pé.` }];
  }
  if (minutos <= 3 && !feitos.has(carro)) {
    feitos.add(carro);
    return [{ titulo: `${codigo} chegando`, texto: `Passa ${quando} em ${ponto}.` }];
  }
  return [];
}
