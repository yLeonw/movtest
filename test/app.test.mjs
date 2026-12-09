import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rede, indexar } from '../lib/rede.js';
import { planejar, intervaloAgora } from '../lib/planejador.js';
import { minutosAte, horarioDe, estimar, aoVivo } from '../lib/aovivo.js';
import { resumo, ordenar } from '../public/ordenar.js';
import { iniciarMock } from './mock-olhovivo.mjs';

// rede pequena e controlada: 6 paradas numa reta, 600 m entre elas
const paradas = [0, 1, 2, 3, 4, 5].map((i) => [String(i + 1), `P${i}`, -23.55, -46.65 + i * 0.006, '']);
const padrao = (r, d, s) => ({ r, d, h: 'fim', dias: 127, s, t: s.map((_, i) => i * 120), f: [[0, 86340, 600]], g: null });
const mini = indexar({ rotas: { 'A-10': {}, 'B-10': {} }, paradas, padroes: [padrao('A-10', 0, [0, 1, 2, 3]), padrao('B-10', 0, [3, 4, 5])] });
const ponto = (i) => ({ lat: paradas[i][2], lon: paradas[i][3] });
const meioDia = { dia: 1, seg: 43200 };

test('linha direta, no sentido certo', () => {
  const r = planejar(mini, ponto(0), ponto(3), meioDia);
  assert.equal(r.opcoes[0].trechos[0].linha, 'A-10');
  assert.equal(r.opcoes[0].trechos.length, 1);
});
test('não oferece linha no sentido contrário', () => {
  assert.equal(planejar(mini, ponto(3), ponto(0), meioDia).opcoes.length, 0);
});
test('monta baldeação quando não há direta', () => {
  const r = planejar(mini, ponto(0), ponto(5), meioDia);
  const o = r.opcoes.find((x) => x.trechos.length === 2);
  assert.deepEqual(o.trechos.map((t) => t.linha), ['A-10', 'B-10']);
});
test('intervalo respeita dia e horário', () => {
  const p = { dias: 0b0111110, f: [[3600, 7140, 900]] };
  assert.equal(intervaloAgora(p, { dia: 1, seg: 3600 }), 15);
  assert.equal(intervaloAgora(p, { dia: 0, seg: 3600 }), null);
  assert.equal(intervaloAgora(p, { dia: 1, seg: 40000 }), null);
});
test('minutos até a chegada, inclusive virando a meia-noite', () => {
  assert.equal(minutosAte('23:58', '23:50'), 8);
  assert.equal(minutosAte('00:05', '23:55'), 10);
  assert.equal(minutosAte('10:00', '10:01'), 0);
  // exemplo da documentação oficial: hr 20:20 e t 23:22
  assert.equal(minutosAte('23:22', '20:20'), 2);
  assert.equal(horarioDe('20:20', 2), '20:22');
  assert.equal(horarioDe('23:59', 3), '00:02');
});
test('estimativa pelo GPS ignora quem já passou e GPS velho', () => {
  const v = (i, atraso = 0) => ({ prefixo: String(i), lat: paradas[i][2], lon: paradas[i][3], atualizado: new Date(Date.now() - atraso).toISOString() });
  const r = estimar(mini, mini.padroes[0], 2, [v(0), v(1), v(3), v(1, 600000)]);
  // v(0) está parado no ponto inicial: sem previsão inventada
  assert.deepEqual(r.map((x) => x.prefixo), ['1']);
});
test('descarta ônibus que passa antes de você chegar no ponto', () => {
  const o = { peInicio: 8, total: 30, trechos: [{ intervalo: 10 }] };
  const r = resumo(o, { chegadas: [{ minutos: 2 }, { minutos: 12 }] });
  assert.equal(r.noPonto, 12);
  assert.equal(r.perdidos, 1);
  // 30 - 5 de espera média + 4 de espera real (a caminhada não conta duas vezes)
  assert.equal(r.total, 29);
});
test('ordenações diferentes', () => {
  const a = { peInicio: 0, total: 60, trechos: [{ intervalo: 10, k: 'a' }] };
  const b = { peInicio: 0, total: 25, trechos: [{ intervalo: 10, k: 'b' }] };
  const vivo = (t) => ({ chegadas: [{ minutos: t.k === 'a' ? 2 : 9 }] });
  assert.equal(ordenar([a, b], vivo, 'ponto')[0].opcao, a);
  assert.equal(ordenar([a, b], vivo, 'destino')[0].opcao, b);
});
test('tempo real contra a API imitada, com relogin e token errado', async () => {
  const m = await iniciarMock();
  process.env.OLHOVIVO_BASE = m.url;
  process.env.SPTRANS_TOKEN = 'token-teste';
  const r = rede();
  const o = planejar(r, { lat: -23.5505, lon: -46.6333 }, { lat: -23.5614, lon: -46.6559 }, { dia: 1, seg: 64800 }).opcoes[0].trechos[0];
  const item = { linha: o.linha, sentido: o.sentido, parada: o.embarque.id };
  const [x] = await aoVivo(r, [item]);
  assert.equal(x.erro, null);
  assert.ok(x.chegadas.length && x.veiculos.length);
  assert.equal(x.chegadas[0].fonte, 'sptrans');
  m.estado.expirar = true;
  const [y] = await aoVivo(r, [{ ...item, parada: r.paradas[100][0] }]);
  assert.equal(y.erro, null);
  assert.equal(m.estado.logins, 2);
  process.env.SPTRANS_TOKEN = 'errado';
  m.estado.expirar = true;
  const [z] = await aoVivo(r, [{ ...item, parada: r.paradas[200][0] }]);
  assert.match(z.erro, /recusou o token/);
  m.servidor.close();
});

test('linha com um dígito no final também recebe tempo real', async () => {
  const { default: handler } = await import('../api/aovivo.js');
  process.env.SPTRANS_TOKEN = 'token-teste';
  const mock = await iniciarMock();
  process.env.OLHOVIVO_BASE = mock.url;
  let corpo;
  await handler({ url: '/api/aovivo?i=875C-1~0~123' }, { setHeader() {}, end: (x) => { corpo = JSON.parse(x); } });
  assert.equal(corpo.itens.length, 1);
  mock.servidor.close();
});
