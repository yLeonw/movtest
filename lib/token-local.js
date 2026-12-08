// Campo "colar token" do site. SÓ existe no servidor local (server.mjs), nunca na Vercel.
import { writeFileSync } from 'node:fs';
import { limpar } from './env.js';
import { entrar, pedirBearer, pedirGateway, usarChaves, temToken } from './olhovivo.js';

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const DE_CASA = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** Testa o par de chaves da APILIB com uma consulta de verdade antes de salvar */
async function testarApilib(key, secret, arquivo) {
  const novo = await pedirBearer(key, secret);
  if (!novo.valor) {
    return { ok: false, mensagem: `A APILIB recusou as chaves (HTTP ${novo.status}). Confira se copiou a Consumer Key e a Consumer Secret de produção.` };
  }
  const r = await pedirGateway('/Posicao', novo.valor);
  await r.body?.cancel();
  if (r.status === 403) return { ok: false, mensagem: 'As chaves entraram, mas a consulta deu HTTP 403. Confira se o aplicativo assinou a API "OlhoVivo v2.1".' };
  if (!r.ok) return { ok: false, mensagem: `As chaves entraram, mas a consulta respondeu HTTP ${r.status}. Tente de novo em instantes.` };
  usarChaves(key, secret, novo);
  writeFileSync(arquivo, `${key}\n${secret}\n`);
  return { ok: true, mensagem: 'Chaves aceitas! O rastreamento está ligado.' };
}

export default async function tokenLocal(req, res, arquivo = 'token.txt', arquivoApilib = 'apilib.txt') {
  const responder = (status, corpo) => {
    res.statusCode = status;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(corpo));
  };
  // só aceita pedido vindo do próprio PC e da própria página
  const origem = req.headers.origin;
  if (!DE_CASA.has(req.socket.remoteAddress) || !LOCAL.test(req.headers.host || '')
    || (origem && origem !== `http://${req.headers.host}`)) return responder(403, { mensagem: 'Só no próprio PC.' });
  if (req.method === 'GET') return responder(200, { temToken: temToken() });
  if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) return responder(405, {});

  let corpo = '';
  for await (const parte of req) {
    corpo += parte;
    if (corpo.length > 2000) return responder(413, { mensagem: 'Texto grande demais.' });
  }
  let token, key, secret;
  try {
    const dados = JSON.parse(corpo);
    token = limpar(dados.token); key = limpar(dados.key); secret = limpar(dados.secret);
  } catch {}
  if (key || secret) {
    if (!key || !secret) return responder(400, { mensagem: 'Preencha os dois campos: Consumer Key e Consumer Secret.' });
    try { return responder(200, await testarApilib(key, secret, arquivoApilib)); }
    catch (e) { return responder(200, { ok: false, mensagem: `Não consegui falar com a APILIB (${e.cause?.code || e.message}).` }); }
  }
  if (!token) return responder(400, { mensagem: 'Cole o token no campo.' });
  try {
    const r = await entrar(token);
    if (!r.aceito) {
      return responder(200, { ok: false, mensagem: `Não aceito. A SPTrans respondeu HTTP ${r.status} "${r.corpo}". O token colado tem ${token.length} caracteres (o normal são 64). Para testar fora do app, abra o COLOCAR-TOKEN.bat.` });
    }
    process.env.SPTRANS_TOKEN = token;
    writeFileSync(arquivo, token);
    responder(200, { ok: true, mensagem: 'Token aceito! O rastreamento está ligado.' });
  } catch (e) {
    responder(200, { ok: false, mensagem: `Não consegui falar com a SPTrans (${e.cause?.code || e.message}).` });
  }
}
