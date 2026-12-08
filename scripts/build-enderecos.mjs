// Endereços com número: Censo 2022 do IBGE (CNEFE), cidade de São Paulo.
// Uso: node scripts/build-enderecos.mjs            -> usa ./enderecos.zip se existir, senão baixa (~177 MB)
// Gera data/enderecos.bin e data/enderecos.json
import { createWriteStream, existsSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { abrirNoZip, linhas } from './arquivos.mjs';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const ENDERECO_IBGE = process.env.CNEFE_URL ||
  'https://ftp.ibge.gov.br/Cadastro_Nacional_de_Enderecos_para_Fins_Estatisticos/Censo_Demografico_2022/Arquivos_CNEFE/CSV/Municipio/35_SP/3550308_SAO_PAULO.zip';
const saida = process.env.CNEFE_SAIDA || join(raiz, 'data');
const local = process.argv[2] || join(raiz, 'enderecos.zip');

async function baixar(destino) {
  console.log('Baixando os endereços do IBGE (cerca de 177 MB, só na primeira vez)...');
  const r = await fetch(ENDERECO_IBGE);
  if (!r.ok) throw new Error(`o IBGE respondeu HTTP ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0;
  let feito = 0, aviso = 10;
  const origem = Readable.fromWeb(r.body);
  origem.on('data', (c) => {
    feito += c.length;
    if (total && (feito * 100) / total >= aviso) { console.log(`  ${aviso}%`); aviso += 10; }
  });
  await pipeline(origem, createWriteStream(`${destino}.parte`));
  renameSync(`${destino}.parte`, destino);
}

const MINUSCULAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
const capitular = (t) => t.toLowerCase().split(/\s+/).filter(Boolean)
  .map((p, i) => (i && MINUSCULAS.has(p) ? p : p[0].toUpperCase() + p.slice(1))).join(' ');

async function converter(arquivo) {
  console.log('Preparando a busca por número (pode levar alguns minutos)...');
  const ruas = new Map(), bairros = [''], indiceBairro = new Map([['', 0]]);
  let col = null, lidas = 0;
  const fluxo = abrirNoZip(arquivo, (nome) => /\.csv$/i.test(nome));
  if (!fluxo) throw new Error('não há arquivo .csv dentro do zip');
  for await (const bruta of linhas(fluxo)) {
    const campos = bruta.replace(/\r$/, '').split(';').map((x) => x.replace(/^"|"$/g, '').trim());
    if (!col) {
      col = Object.fromEntries(campos.map((c, i) => [c.replace(/^﻿/, '').toUpperCase(), i]));
      for (const c of ['NOM_SEGLOGR', 'NUM_ENDERECO', 'LATITUDE', 'LONGITUDE']) {
        if (!(c in col)) throw new Error(`o arquivo do IBGE veio sem a coluna ${c}`);
      }
      continue;
    }
    const de = (c) => (c in col ? campos[col[c]] || '' : '');
    const nivel = Number(de('NV_GEO_COORD')) || 1;
    const lat = Number(de('LATITUDE').replace(',', '.')), lon = Number(de('LONGITUDE').replace(',', '.'));
    // níveis 5 e 6 são o meio do bairro ou do setor: longe demais para servir de endereço
    if (nivel > 4 || !lat || !lon) continue;
    const nome = [de('NOM_TIPO_SEGLOGR'), de('NOM_TITULO_SEGLOGR'), de('NOM_SEGLOGR')].filter(Boolean).join(' ');
    if (!nome || /^(sem denominacao|sem nome)/i.test(de('NOM_SEGLOGR'))) continue;
    const bairro = de('DSC_LOCALIDADE');
    let b = indiceBairro.get(bairro);
    if (b === undefined) { b = bairros.push(capitular(bairro)) - 1; indiceBairro.set(bairro, b); }
    const numero = /^SN$/i.test(de('DSC_MODIFICADOR')) ? 0 : Math.min(Number(de('NUM_ENDERECO')) || 0, 1e7);
    let rua = ruas.get(nome);
    if (!rua) ruas.set(nome, rua = new Map());
    const chave = numero * 100000 + b;
    const antes = rua.get(chave);
    if (!antes || nivel < antes[4]) rua.set(chave, [numero, Math.round(lat * 1e5), Math.round(lon * 1e5), b, nivel]);
    if (++lidas % 1000000 === 0) console.log(`  ${lidas / 1000000} milhão(ões) de endereços lidos`);
  }
  if (!ruas.size) throw new Error('nenhum endereço encontrado no arquivo');

  let total = 0;
  for (const r of ruas.values()) total += r.size;
  const dados = new Int32Array(total * 4), indice = [];
  let n = 0;
  for (const [nome, rua] of ruas) {
    const lista = [...rua.values()].sort((a, b) => a[0] - b[0]);
    indice.push([capitular(nome), n, lista.length]);
    for (const x of lista) { dados.set(x.slice(0, 4), n * 4); n++; }
  }
  mkdirSync(saida, { recursive: true });
  writeFileSync(join(saida, 'enderecos.bin'), new Uint8Array(dados.buffer));
  // o .json é escrito por último: ele marca que a conversão terminou
  writeFileSync(join(saida, 'enderecos.json'), JSON.stringify({ ruas: indice, bairros }));
  console.log(`OK: ${indice.length} ruas e ${total} números prontos para busca.`);
}

let baixado = false;
try {
  if (!existsSync(local)) { await baixar(local); baixado = true; }
  await converter(local);
  if (baixado) rmSync(local);
} catch (e) {
  rmSync(`${local}.parte`, { force: true });
  console.log(`\nNão deu para preparar os endereços: ${e.cause?.code || e.message}`);
  console.log('O app funciona mesmo assim, mas sem busca exata por número.');
  console.log(`Para tentar na mão: baixe ${ENDERECO_IBGE}\nsalve nesta pasta com o nome enderecos.zip e rode de novo.`);
  process.exit(1);
}
