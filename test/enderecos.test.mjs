import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, rmSync } from 'node:fs';
import { buscarEnderecos } from '../lib/enderecos.js';
import { lerToken } from '../lib/env.js';
import { rede } from '../lib/rede.js';

test('acha a rua pelo começo das palavras e pelo número mais próximo', () => {
  const r = buscarEnderecos(rede(), 'rua augus 1500');
  assert.equal(r[0].nome, 'R. Augusta, 1500');
  assert.match(r[0].resto, /nº 14\d\d/);
});
test('ignora acento e entende abreviação', () => {
  assert.match(buscarEnderecos(rede(), 'av paulista')[0].nome, /Av\. Paulista/);
  assert.ok(buscarEnderecos(rede(), 'terminal bandeira').length);
  assert.deepEqual(buscarEnderecos(rede(), 'zzzzzz'), []);
});
test('palavra curta vale inteira: "praça da sé" não traz "Sérgio"', () => {
  const r = buscarEnderecos(rede(), 'praça da sé');
  assert.ok(r.length && r.every((x) => /\bs[eé]\b/i.test(x.nome)), r.map((x) => x.nome).join());
});
test('limpa o token colado com aspas e espaços', () => {
  writeFileSync('/tmp/env-teste', 'SPTRANS_TOKEN= "abc123" \r\n');
  assert.equal(lerToken('/tmp/nao-existe', '/tmp/env-teste'), 'abc123');
  writeFileSync('/tmp/txt-teste', '\uFEFF  def456\r\n');
  assert.equal(lerToken('/tmp/txt-teste', '/tmp/env-teste'), 'def456');
  writeFileSync('/tmp/txt-teste', '');
  assert.equal(lerToken('/tmp/txt-teste', '/tmp/env-teste'), 'abc123');
  rmSync('/tmp/env-teste'); rmSync('/tmp/txt-teste');
});
