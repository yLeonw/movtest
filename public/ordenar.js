// Regras de qual ônibus dá para pegar e como ordenar as rotas
export function resumo(opcao, vivo) {
  const t = opcao.trechos[0];
  const chegadas = vivo?.chegadas || [];
  // folga de 1 min: ônibus que passa antes de você chegar no ponto não conta
  const pegavel = chegadas.find((c) => c.minutos + 1 >= opcao.peInicio) || null;
  const noPonto = pegavel ? pegavel.minutos : null;
  let total = opcao.total;
  if (pegavel) {
    // troca a espera prevista no plano pela espera real no ponto (a caminhada já está no total)
    const prevista = opcao.espera ?? (t.intervalo == null ? 45 : t.intervalo / 2);
    total = Math.max(1, Math.round(opcao.total - prevista + Math.max(0, pegavel.minutos - opcao.peInicio)));
  }
  return { pegavel, noPonto, total, perdidos: chegadas.filter((c) => c.minutos + 1 < opcao.peInicio).length };
}

export function ordenar(opcoes, dados, modo = 'melhor') {
  const itens = opcoes.map((opcao, i) => ({ opcao, i, ...resumo(opcao, dados(opcao.trechos[0])) }));
  const parada = (x) => (x.opcao.parada || x.opcao.trechos.some((t) => t.intervalo == null)) && !x.pegavel ? 1 : 0;
  const nota = (x) => (x.opcao.custo || 0) + x.total - x.opcao.total; // custo do cálculo, corrigido pelo GPS
  const criterio = {
    melhor: (a, b) => nota(a) - nota(b),
    destino: () => 0,
    ponto: (a, b) => (a.noPonto ?? 1e9) - (b.noPonto ?? 1e9),
    pe: (a, b) => a.opcao.pe - b.opcao.pe,
  }[modo];
  return itens.sort((a, b) => parada(a) - parada(b) || criterio(a, b) || a.total - b.total);
}
