import { existsSync, readFileSync } from 'node:fs';

/** Tira espaços, aspas e caracteres invisíveis que vêm junto ao colar */
export const limpar = (t) => String(t || '').replace(/[\s"'\u0000\u0016​﻿�]/g, '').replace(/^SPTRANS_TOKEN=/i, '');

const abrir = (arquivo) => (existsSync(arquivo) ? readFileSync(arquivo, 'utf8') : '');

/** Chaves da APILIB: apilib.txt (Consumer Key na 1ª linha, Secret na 2ª) ou .env */
export function lerApilib(txt = 'apilib.txt', env = '.env') {
  const [a, b] = abrir(txt).split(/\r?\n/).map(limpar).filter(Boolean);
  if (a && b) return { key: a, secret: b };
  const doEnv = (nome) => {
    const linha = abrir(env).split(/\r?\n/).find((l) => new RegExp(`^\\uFEFF?\\s*${nome}\\s*=`).test(l));
    return limpar(linha?.slice(linha.indexOf('=') + 1));
  };
  const key = doEnv('APILIB_KEY'), secret = doEnv('APILIB_SECRET');
  return key && secret ? { key, secret } : null;
}

/** Lê o token.txt (Bloco de Notas) e, se estiver vazio, o .env */
export function lerToken(txt = 'token.txt', env = '.env') {
  const doTxt = limpar(abrir(txt));
  if (doTxt) return doTxt;
  const linha = abrir(env).split(/\r?\n/).find((l) => /^﻿?\s*SPTRANS_TOKEN\s*=/.test(l));
  const token = limpar(linha?.slice(linha.indexOf('=') + 1));
  return token === 'cole_seu_token_aqui' ? '' : token;
}

/** Chave do trânsito (TomTom): tomtom.txt ou variável TOMTOM_KEY */
export function lerTomtom(txt = 'tomtom.txt', env = '.env') {
  const linha = abrir(env).split(/\r?\n/).find((l) => /^\uFEFF?\s*TOMTOM_KEY\s*=/.test(l));
  return limpar(abrir(txt) || linha?.slice(linha.indexOf('=') + 1)).replace(/^TOMTOM_KEY=/i, '');
}
