import { avisarLotacao, lotacaoDe, Invalido } from '../lib/lotacao.js';

async function corpo(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
  let texto = '';
  for await (const parte of req) { texto += parte; if (texto.length > 500) throw new Invalido('Pedido grande demais.', 413); }
  return JSON.parse(texto);
}

// GET ?linha=&sentido=  → como está o ônibus agora; POST {linha, sentido, nivel: lotado|livre}
export default async function handler(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method !== 'POST') {
      const q = new URL(req.url, 'http://x').searchParams;
      return res.end(JSON.stringify({ lotacao: await lotacaoDe(q.get('linha') || '', q.get('sentido')) }));
    }
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new Invalido('Envie em JSON.', 415);
    let dados;
    try { dados = await corpo(req); } catch (e) { throw e instanceof Invalido ? e : new Invalido('Pedido inválido.'); }
    const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    res.end(JSON.stringify({ lotacao: await avisarLotacao(dados || {}, ip) }));
  } catch (e) {
    if (!(e instanceof Invalido)) console.error(e);
    res.statusCode = e.status || 502;
    res.end(JSON.stringify({ erro: e instanceof Invalido ? e.message : 'Não deu para registrar agora.' }));
  }
}
