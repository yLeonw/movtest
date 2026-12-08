// Escreve Cofre.java com as chaves embaralhadas (AES-GCM):  node app/gerar-cofre.mjs [arquivo] > Cofre.java
// Atenção: isso só dificulta. O app precisa abrir o cofre sozinho, então quem insistir também abre.
import { createCipheriv, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const NOMES = ['APILIB_KEY', 'APILIB_SECRET', 'SPTRANS_TOKEN', 'TOMTOM_KEY'];
const chaves = [];
if (process.argv[2]) {
  for (const linha of readFileSync(process.argv[2], 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z_]+)\s*=\s*(.*)$/.exec(linha);
    const valor = m?.[2].replace(/[\s"']/g, '');
    if (m && NOMES.includes(m[1]) && valor) chaves.push(`${m[1]}=${valor}`);
  }
}

const segredo = randomBytes(32), mascara = randomBytes(32), iv = randomBytes(12);
const cifra = createCipheriv('aes-256-gcm', segredo, iv);
const fechado = Buffer.concat([cifra.update(chaves.join('\n'), 'utf8'), cifra.final(), cifra.getAuthTag()]);
const metade = Buffer.from(segredo.map((b, i) => b ^ mascara[i]));
const java = (b) => `{ ${[...b].map((x) => (x << 24) >> 24).join(', ')} }`;

process.stdout.write(`package app.movtest;

/** Gerado a cada APK. Não guarde no projeto. */
final class Cofre {
    static final byte[] A = ${java(metade)};
    static final byte[] B = ${java(mascara)};
    static final byte[] IV = ${java(iv)};
    static final byte[] DADOS = ${java(fechado)};
}
`);
console.error(chaves.length ? `Cofre com: ${chaves.map((c) => c.split('=')[0]).join(', ')}` : 'Cofre vazio (sem chaves)');
