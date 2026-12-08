import { listar, criar, votar, temAlertas, Recusado } from '../lib/alertas.js';

async function corpo(req) {
  if (req.body !== undefined) return typeof req.body === 'string' ? JSON.parse(req.body) : req.body; // Vercel já entrega pronto
  let texto = '';
  for await (const parte of req) {
    texto += parte;
    if (texto.length > 2000) throw new Recusado('Pedido grande demais.', 413);
  }
  return JSON.parse(texto);
}

export default async function handler(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  try {
    if (req.method !== 'POST') return res.end(JSON.stringify({ disponivel: temAlertas(), itens: await listar() }));
    // exigir JSON impede que outro site envie avisos usando um formulário escondido
    if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new Recusado('Envie em JSON.', 415);
    let dados;
    try { dados = await corpo(req); } catch (e) { throw e instanceof Recusado ? e : new Recusado('Pedido inválido.'); }
    const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
    const item = dados?.acao === 'votar' ? await votar(dados, ip) : await criar(dados || {}, ip);
    res.end(JSON.stringify({ item }));
  } catch (e) {
    if (!(e instanceof Recusado)) console.error(e);
    res.statusCode = e.status || 502;
    res.end(JSON.stringify({ erro: e instanceof Recusado ? e.message : 'Não deu para falar com os avisos agora.' }));
  }
}
