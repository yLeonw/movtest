import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFileSync, rmSync, writeFileSync, mkdtempSync } from 'node:fs';
import tokenLocal from '../lib/token-local.js';
import { entrar } from '../lib/olhovivo.js';
import { iniciarMock } from './mock-olhovivo.mjs';

test('campo de token: aceita, recusa e bloqueia outros sites', async () => {
  const mock = await iniciarMock();
  process.env.OLHOVIVO_BASE = mock.url;
  delete process.env.SPTRANS_TOKEN;
  const s = createServer((q, r) => tokenLocal(q, r, '/tmp/token-teste.txt'));
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${s.address().port}`;
  const enviar = (token, extra = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...extra }, body: JSON.stringify({ token }) });
  const ruim = await (await enviar('errado')).json();
  assert.equal(ruim.ok, false);
  assert.equal(process.env.SPTRANS_TOKEN, undefined);
  assert.equal((await enviar('token-teste', { origin: 'http://site-qualquer.com' })).status, 403);
  const bom = await (await enviar('  token-teste ')).json();
  assert.equal(bom.ok, true);
  assert.equal(readFileSync('/tmp/token-teste.txt', 'utf8'), 'token-teste');
  rmSync('/tmp/token-teste.txt');
  s.close(); mock.servidor.close();
});

test('login vai como formulário vazio, com Content-Length 0', async () => {
  let h;
  const s = createServer((q, r) => { h = q.headers; r.end('false'); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  process.env.OLHOVIVO_BASE = `http://127.0.0.1:${s.address().port}`;
  const r = await entrar('abc');
  assert.equal(r.aceito, false);
  assert.equal(h['content-length'], '0');
  assert.match(h['content-type'], /^application\/x-www-form-urlencoded/);
  s.close();
});

test('endereço malformado não derruba o servidor', async () => {
  const p = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, PORT: '3977', HOST: '127.0.0.1' } });
  await new Promise((ok) => p.stdout.once('data', ok));
  const status = (caminho) => new Promise((ok, erro) => get({ host: '127.0.0.1', port: 3977, path: caminho, agent: false }, (r) => { r.resume(); ok(r.statusCode); }).on('error', erro));
  try {
    assert.equal(await status('//'), 400);
    assert.equal(await status('/'), 200);
  } finally { p.kill(); }
});

test('teste de token: compara app e curl sem mostrar a chave', async () => {
  const pasta = mkdtempSync(join(tmpdir(), 'busao-'));
  const chave = 'f'.repeat(64);
  writeFileSync(join(pasta, 'token.txt'), chave);
  const s = createServer((q, r) => r.end('false'));
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const { stdout } = await promisify(execFile)(process.execPath, [resolve('scripts/testar-token.mjs')],
    { cwd: pasta, env: { ...process.env, OLHOVIVO_BASE: `http://127.0.0.1:${s.address().port}`, no_proxy: '127.0.0.1', NO_PROXY: '127.0.0.1' } });
  assert.match(stdout, /Pelo app: {2}HTTP 200 false/);
  assert.match(stdout, /Pelo curl: HTTP 200 false/);
  assert.match(stdout, /também fora do app/);
  assert.ok(!stdout.includes(chave));
  s.close(); rmSync(pasta, { recursive: true });
});
