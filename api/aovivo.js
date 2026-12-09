import { rede } from '../lib/rede.js';
import { aoVivo } from '../lib/aovivo.js';
import { temToken } from '../lib/olhovivo.js';
import { emtuLigada } from '../lib/emtu.js';

// formatos: ?i=linha~sentido~parada (SPTrans) e ?i=E~trajeto~parada~linha (EMTU), repetidos
function lerItem(texto) {
  const p = texto.split('~');
  if (p[0] === 'E' && p.length === 4) {
    const [, padrao, parada, linha] = p;
    return /^\d{1,6}$/.test(padrao) && /^E[\w.-]{1,30}$/.test(parada) && /^[\w.-]{1,12}$/.test(linha)
      ? { operadora: 'emtu', padrao: Number(padrao), parada, linha } : null;
  }
  const [linha, sentido, parada] = p;
  return /^[0-9A-Z]{3,5}-\d{1,2}$/i.test(linha || '') && /^[01]$/.test(sentido || '') && /^\d{1,12}$/.test(parada || '')
    ? { operadora: 'sptrans', linha, sentido: Number(sentido), parada } : null;
}

export default async function handler(req, res) {
  res.setHeader('content-type', 'application/json; charset=utf-8');
  // a mesma consulta em poucos segundos sai pronta da CDN, sem chegar ao servidor
  res.setHeader('cache-control', 'public, max-age=0, s-maxage=8, stale-while-revalidate=6');
  const semToken = !temToken();
  const itens = new URL(req.url, 'http://x').searchParams.getAll('i').slice(0, 16).map(lerItem)
    // sem chave da SPTrans ainda dá para rastrear a EMTU
    .filter((x) => x && (x.operadora === 'emtu' ? emtuLigada() : !semToken));
  try {
    res.end(JSON.stringify({ semToken, itens: itens.length ? await aoVivo(rede(), itens) : [], quando: new Date().toISOString() }));
  } catch (e) {
    console.error(e);
    res.statusCode = 502;
    res.end(JSON.stringify({ erro: 'Falha ao consultar os ônibus.' }));
  }
}
