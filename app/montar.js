// Monta a rede de ônibus no próprio celular, a partir dos .zip da SPTrans e da EMTU.
import { Inflate } from 'fflate';
import { campos } from '../lib/csv.js';
import { juntar, novaRede } from '../lib/montar-rede.js';
/** Onde cada arquivo começa dentro do .zip */
function indice(zip) {
  const v = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let e = zip.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('o arquivo baixado não é um .zip completo');
  const itens = new Map();
  let pos = v.getUint32(e + 16, true);
  for (let i = 0; i < v.getUint16(e + 10, true); i++) {
    const nNome = v.getUint16(pos + 28, true), cabecalho = v.getUint32(pos + 42, true);
    const nome = new TextDecoder().decode(zip.subarray(pos + 46, pos + 46 + nNome));
    const inicio = cabecalho + 30 + v.getUint16(cabecalho + 26, true) + v.getUint16(cabecalho + 28, true);
    itens.set(nome.split('/').pop(), { metodo: v.getUint16(pos + 10, true), inicio, tamanho: v.getUint32(pos + 20, true) });
    pos += 46 + nNome + v.getUint16(pos + 30, true) + v.getUint16(pos + 32, true);
  }
  return itens;
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const latim = new TextDecoder('windows-1252');
const decodificar = (b) => { try { return utf8.decode(b); } catch { return latim.decode(b); } };

function tabelas(zip) {
  const itens = indice(zip);
  return async (nome, cadaLinha, obrigatorio = true) => {
    const item = itens.get(nome);
    if (!item) { if (obrigatorio) throw new Error(`GTFS sem o arquivo ${nome}`); return; }
    let col = null, resto = new Uint8Array(0);
    const linha = (texto) => {
      if (!texto.trim()) return;
      const v = campos(texto);
      if (!col) { col = new Map(v.map((n, i) => [n.replace(/^﻿/, '').trim(), i])); return; }
      cadaLinha((n) => v[col.get(n)] ?? '', col);
    };
    // em pedaços, para um arquivo grande não estourar a memória do celular
    const pedaco = (parte) => {
      const junto = new Uint8Array(resto.length + parte.length);
      junto.set(resto);
      junto.set(parte, resto.length);
      const corte = junto.lastIndexOf(10);
      if (corte < 0) { resto = junto; return; }
      resto = junto.slice(corte + 1);
      for (const x of decodificar(junto.subarray(0, corte)).split('\n')) linha(x);
    };
    const dados = zip.subarray(item.inicio, item.inicio + item.tamanho);
    if (item.metodo === 0) pedaco(dados);
    else {
      const inflar = new Inflate(pedaco);
      for (let i = 0; i < dados.length; i += 65536) inflar.push(dados.subarray(i, i + 65536), i + 65536 >= dados.length);
    }
    if (resto.length) linha(decodificar(resto));
  };
}

/** semTracado: pula o desenho das ruas (o arquivo mais pesado) para o app ficar pronto antes */
export async function montar(sptrans, emtu, { semTracado = false } = {}) {
  const rede = novaRede();
  const ler = tabelas(new Uint8Array(sptrans));
  const capital = semTracado ? (nome, ...resto) => (nome === 'shapes.txt' ? Promise.resolve() : ler(nome, ...resto)) : ler;
  await juntar(rede, capital, { prefixo: '', porHorario: false, op: 'sptrans' });
  if (Object.values(rede.rotas).some((r) => r.modo)) rede.trilhos = true;
  let erroEmtu = null;
  if (emtu) {
    // a EMTU é um extra: se falhar, o app continua com a capital
    const copia = { rotas: { ...rede.rotas }, paradas: rede.paradas.length, padroes: rede.padroes.length };
    try {
      await juntar(rede, tabelas(new Uint8Array(emtu)), { prefixo: 'E', porHorario: true, op: 'emtu' });
      rede.emtu = true;
    } catch (e) {
      erroEmtu = e.message;
      rede.rotas = copia.rotas; rede.paradas.length = copia.paradas; rede.padroes.length = copia.padroes;
    }
  }
  return { rede, erroEmtu };
}
