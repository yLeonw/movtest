import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { iniciarGateway } from './mock-apilib.mjs';
import { indexar } from '../lib/rede.js';
import { aoVivo } from '../lib/aovivo.js';
import tokenLocal from '../lib/token-local.js';
import { temToken } from '../lib/olhovivo.js';
import { lerApilib } from '../lib/env.js';

delete process.env.SPTRANS_TOKEN; delete process.env.APILIB_KEY; delete process.env.APILIB_SECRET;
const paradas = [0, 1, 2, 3].map((i) => [String(i + 1), `P${i}`, -23.55, -46.65 + i * 0.006, '']);
const rede = indexar({ rotas: { 'A-10': {} }, paradas, padroes: [{ r: 'A-10', d: 0, h: 'fim', dias: 127, s: [0, 1, 2, 3], t: [0, 120, 240, 360], f: [], g: null }] });
const gw = await iniciarGateway({ linha: 'A-10', sentido: 0, lat: -23.55, lon: -46.644 });
process.env.APILIB_BASE = gw.url;
const s = createServer((q, r) => tokenLocal(q, r, '/tmp/t-antigo.txt', '/tmp/t-apilib.txt'));
await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
const enviar = async (dados) => (await fetch(`http://127.0.0.1:${s.address().port}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) })).json();
after(() => { s.close(); gw.servidor.close(); rmSync('/tmp/t-apilib.txt', { force: true }); });

test('chave errada não é salva', async () => {
  const r = await enviar({ key: 'chave', secret: 'errada' });
  assert.equal(r.ok, false);
  assert.match(r.mensagem, /HTTP 401/);
  assert.equal(temToken(), false);
});
test('sem assinar a API, avisa o motivo', async () => {
  gw.estado.assinou = false;
  assert.match((await enviar({ key: 'chave', secret: 'segredo' })).mensagem, /assinou/);
  assert.equal(temToken(), false);
  gw.estado.assinou = true;
});
test('chaves certas ligam o rastreamento e são salvas', async () => {
  const r = await enviar({ key: ' chave ', secret: 'segredo\n' });
  assert.equal(r.ok, true);
  assert.equal(readFileSync('/tmp/t-apilib.txt', 'utf8'), 'chave\nsegredo\n');
  assert.deepEqual(lerApilib('/tmp/t-apilib.txt', '/tmp/nao-existe'), { key: 'chave', secret: 'segredo' });
});
test('só com /Posicao: mostra o ônibus e estima a chegada, mesmo com previsão negada e um erro 500', async () => {
  gw.estado.falhar500 = 1;
  const [x] = await aoVivo(rede, [{ linha: 'A-10', sentido: 0, parada: '3' }]);
  assert.equal(x.erro, null);
  assert.equal(x.veiculos.length, 1); // o do outro sentido fica de fora
  assert.equal(x.chegadas[0].fonte, 'estimativa');
  assert.equal(x.chegadas[0].minutos, 2); // o ônibus está no 2º ponto, 2 min antes do seu
});
test('quando o Bearer vence, pede outro', async () => {
  gw.estado.vencer = true;
  const antes = gw.estado.tokens;
  await new Promise((ok) => setTimeout(ok, 14100));
  const [x] = await aoVivo(rede, [{ linha: 'A-10', sentido: 0, parada: '3' }]);
  assert.equal(x.erro, null);
  // a frota guardada responde na hora; a busca nova (com o Bearer novo) acontece por trás
  await new Promise((ok) => setTimeout(ok, 500));
  assert.equal(gw.estado.tokens, antes + 1);
});
test('lê as chaves do .env', () => {
  writeFileSync('/tmp/t.env', 'APILIB_KEY=abc\r\nAPILIB_SECRET="def"\r\n');
  assert.deepEqual(lerApilib('/tmp/nao-existe', '/tmp/t.env'), { key: 'abc', secret: 'def' });
  rmSync('/tmp/t.env');
});
