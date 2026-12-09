import { lotacaoDe } from '../lib/lotacao.js';
import { rede } from '../lib/rede.js';
import { achar, ficha, carrosAgora, linhasPerto, procurarLinhas, paradaPorId, fichaPonto, pontoAgora } from '../lib/linhas.js';
import { temToken } from '../lib/olhovivo.js';
import { emtuLigada } from '../lib/emtu.js';

// ?perto=lat,lon                    linhas que passam por ali
// ?r=linha&d=0|1[&p=trajeto]        horários, duração e paradas
// ...&vivo=1[&parada=id]            onde estão os carros agora
// ?busca=texto                      linhas pelo número ou nome
// ?ponto=id[&vivo=1]                as linhas de um ponto e quando chegam
export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // horários, paradas e busca de linha mudam pouco: guardados por 10 min na CDN
  res.setHeader('cache-control', 'public, max-age=60, s-maxage=600');
  const responder = (corpo, status = 200) => { res.statusCode = status; res.end(JSON.stringify(corpo)); };
  try {
    const perto = q.get('perto');
    if (perto !== null) {
      const [lat, lon] = perto.split(',').map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) return responder({ erro: 'Lugar inválido.' }, 400);
      return responder({ itens: linhasPerto(rede(), lat, lon) });
    }
    if (q.get('busca') !== null) return responder({ itens: procurarLinhas(rede(), q.get('busca').slice(0, 60)) });
    const ponto = q.get('ponto');
    if (ponto !== null) {
      const si = /^[\w.-]{1,32}$/.test(ponto) ? paradaPorId(rede(), ponto) : null;
      if (si == null) return responder({ erro: 'Ponto não encontrado.' }, 404);
      if (!q.get('vivo')) return responder(fichaPonto(rede(), si));
      res.setHeader('cache-control', 'public, max-age=0, s-maxage=8, stale-while-revalidate=6');
      const capital = temToken(), emtu = emtuLigada();
      if (!capital && !emtu) return responder({ linhas: [], desligado: true });
      return responder(await pontoAgora(rede(), si, { capital, emtu }));
    }
    const r = q.get('r') || '', d = Number(q.get('d') || 0);
    const pi = /^[\w.-]{1,40}$/.test(r) ? achar(rede(), r, d, Number(q.get('p') ?? -1)) : null;
    if (pi == null) return responder({ erro: 'Linha não encontrada.' }, 404);
    if (!q.get('vivo')) return responder(ficha(rede(), pi));
    res.setHeader('cache-control', 'public, max-age=0, s-maxage=8, stale-while-revalidate=6');
    const emtu = rede().rotas[rede().padroes[pi].r].op === 'emtu';
    if (emtu ? !emtuLigada() : !temToken()) return responder({ veiculos: [], desligado: true });
    const parada = /^[\w.-]{1,32}$/.test(q.get('parada') || '') ? q.get('parada') : null;
    try {
      const p = rede().padroes[pi];
      const [veiculos, lotacao] = await Promise.all([carrosAgora(rede(), pi, parada), lotacaoDe(p.r, p.d)]);
      return responder({ veiculos, lotacao });
    } catch (e) {
      console.warn(e.message);
      return responder({ veiculos: [], erro: e.message });
    }
  } catch (e) {
    console.error(e);
    return responder({ erro: 'Não consegui abrir essa linha agora.' }, 500);
  }
}
