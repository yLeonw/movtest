export function metros(a, b, c, d) {
  const x = (d - b) * Math.cos(((a + c) / 2) * Math.PI / 180);
  return Math.hypot(x, c - a) * 111195;
}

/** Projeta um ponto numa linha: devolve distância até a linha e distância percorrida nela. */
export function projetar(linha, lat, lon, desde = 0) {
  const kx = Math.cos(lat * Math.PI / 180) * 111195, ky = 111195;
  let acumulado = 0, melhor = { fora: Infinity, ao: 0 };
  for (let i = 1; i < linha.length; i++) {
    const ax = (linha[i - 1][1] - lon) * kx, ay = (linha[i - 1][0] - lat) * ky;
    const dx = (linha[i][1] - lon) * kx - ax, dy = (linha[i][0] - lat) * ky - ay;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (len * len))) : 0;
    const fora = Math.hypot(ax + t * dx, ay + t * dy), ao = acumulado + t * len;
    if (ao >= desde && fora < melhor.fora) melhor = { fora, ao };
    acumulado += len;
  }
  return melhor;
}

/** O ponto que fica a "ao" metros do começo da linha (o inverso de projetar) */
export function pontoEm(linha, ao) {
  let acumulado = 0;
  for (let i = 1; i < linha.length; i++) {
    const len = metros(linha[i - 1][0], linha[i - 1][1], linha[i][0], linha[i][1]);
    if (acumulado + len >= ao && len > 0) {
      const t = (ao - acumulado) / len;
      return [linha[i - 1][0] + t * (linha[i][0] - linha[i - 1][0]), linha[i - 1][1] + t * (linha[i][1] - linha[i - 1][1])];
    }
    acumulado += len;
  }
  return linha.at(-1);
}
