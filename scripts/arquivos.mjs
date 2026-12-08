// Leitura de .zip e CSV em partes, para arquivos grandes não estourarem a memória
import { createReadStream, openSync, readSync, closeSync, fstatSync } from 'node:fs';
import { createInflateRaw } from 'node:zlib';
import { campos } from '../lib/csv.js';

export { campos };

/** Fluxo com o conteúdo de um arquivo dentro do zip (o primeiro cujo nome passa no filtro), ou null */
export function abrirNoZip(arquivo, serve) {
  const fd = openSync(arquivo, 'r');
  try {
    const tamanho = fstatSync(fd).size;
    const ler = (pos, n) => { const b = Buffer.alloc(n); readSync(fd, b, 0, n, pos); return b; };
    const fim = ler(Math.max(0, tamanho - 65557), Math.min(tamanho, 65557));
    const e = fim.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (e < 0) throw new Error('o arquivo não é um .zip completo');
    const itens = fim.readUInt16LE(e + 10);
    let pos = fim.readUInt32LE(e + 16);
    for (let i = 0; i < itens; i++) {
      const c = ler(pos, 46);
      const metodo = c.readUInt16LE(10), comprimido = c.readUInt32LE(20);
      const nNome = c.readUInt16LE(28), nExtra = c.readUInt16LE(30), nComentario = c.readUInt16LE(32);
      const cabecalho = c.readUInt32LE(42);
      const nome = ler(pos + 46, nNome).toString();
      pos += 46 + nNome + nExtra + nComentario;
      if (!serve(nome)) continue;
      const l = ler(cabecalho, 30);
      const inicio = cabecalho + 30 + l.readUInt16LE(26) + l.readUInt16LE(28);
      const bruto = createReadStream(arquivo, { start: inicio, end: inicio + comprimido - 1, highWaterMark: 1 << 20 });
      if (metodo === 0) return bruto;
      const inflar = createInflateRaw();
      bruto.on('error', (erro) => inflar.destroy(erro));
      return bruto.pipe(inflar);
    }
    return null;
  } finally { closeSync(fd); }
}

const utf8 = new TextDecoder('utf-8', { fatal: true });
const decodificar = (b) => { try { return utf8.decode(b); } catch { return b.toString('latin1'); } };

export async function* linhas(fluxo) {
  let resto = Buffer.alloc(0);
  for await (const parte of fluxo) {
    const junto = resto.length ? Buffer.concat([resto, parte]) : parte;
    const corte = junto.lastIndexOf(10);
    if (corte < 0) { resto = junto; continue; }
    resto = Buffer.from(junto.subarray(corte + 1));
    yield* decodificar(junto.subarray(0, corte)).split('\n');
  }
  if (resto.length) yield decodificar(resto);
}

/** Percorre um CSV com cabeçalho: chama cadaLinha(valor('coluna')) */
export async function percorrerCsv(fluxo, cadaLinha, separador = ',') {
  let col = null;
  for await (const linha of linhas(fluxo)) {
    if (!linha.trim()) continue;
    const v = campos(linha, separador);
    if (!col) { col = new Map(v.map((nome, i) => [nome.replace(/^﻿/, '').trim(), i])); continue; }
    cadaLinha((nome) => v[col.get(nome)] ?? '', col);
  }
  return col;
}
