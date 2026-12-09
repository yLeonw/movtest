// Diz o que está ligado no servidor (sem mostrar chave nenhuma): ajuda a conferir a configuração da Vercel
import { temBanco, lembrar } from '../lib/compartilhado.js';
import { testarGateway } from '../lib/olhovivo.js';

export default async function handler(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  let banco = temBanco() ? 'configurado' : 'não configurado';
  if (temBanco()) {
    try { await lembrar('saude', 5, async () => Date.now()); banco = 'funcionando'; } catch { banco = 'configurado, mas sem resposta'; }
  }
  res.end(JSON.stringify({
    banco,
    rastreamentoCapital: Boolean(process.env.APILIB_KEY || process.env.SPTRANS_TOKEN),
    transito: Boolean(process.env.TOMTOM_KEY),
    // ?testar=1 mede o login e a frota na APILIB
    ...(new URL(req.url, 'http://x').searchParams.get('testar') && { apilib: await testarGateway() }),
  }));
}
