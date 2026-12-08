// Partes do Mov Test: rota com várias trocas, trânsito, avisos, acompanhamento e link da rota
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { indexar } from '../lib/rede.js';
import { planejar } from '../lib/planejador.js';
import { converter, aplicar } from '../lib/transito.js';
import { criar, listar, votar, Recusado } from '../lib/alertas.js';
import { lerTomtom } from '../lib/env.js';
import { passos, avancar, avisosDeEspera } from '../public/navegacao.js';
import { montarLink, lerLink, ONDE_ESTOU } from '../public/aparelho.js';

// 10 paradas numa reta, 600 m entre elas, e três linhas que só se encontram nas pontas
const paradas = Array.from({ length: 10 }, (_, i) => [String(i + 1), `P${i}`, -23.55, -46.65 + i * 0.006, '']);
const padrao = (r, s, extra = {}) => ({ r, d: 0, h: 'fim', dias: 127, s, t: s.map((_, i) => i * 120), f: [[0, 86340, 600]], g: null, ...extra });
const tres = indexar({ rotas: { 'A-10': {}, 'B-10': {}, 'C-10': {} }, paradas, padroes: [padrao('A-10', [0, 1, 2, 3]), padrao('B-10', [3, 4, 5, 6]), padrao('C-10', [6, 7, 8, 9])] });
const ponto = (i) => ({ lat: paradas[i][2], lon: paradas[i][3] });
const meioDia = { dia: 1, seg: 43200 };

test('chega de ônibus até o fim, mesmo precisando de três', () => {
  const o = planejar(tres, ponto(0), ponto(9), meioDia).opcoes[0];
  assert.deepEqual(o.trechos.map((t) => t.linha), ['A-10', 'B-10', 'C-10']);
  assert.equal(o.trocas, 2);
  assert.equal(o.peFim, 0);
});

const trecho = { modo: 'onibus', tracado: [[-23.55, -46.65], [-23.55, -46.64], [-23.55, -46.63]] };
const rota = (custo, extra = {}) => ({ total: custo, custo, trechos: [{ ...trecho, ...extra }] });

test('trânsito atrasa só o ônibus que vai no mesmo sentido, e reordena', () => {
  const lista = converter({ incidents: [
    { geometry: { type: 'LineString', coordinates: [[-46.648, -23.55], [-46.642, -23.55], [-46.636, -23.55]] }, properties: { id: 'x', iconCategory: 6, delay: 600 } },
    { geometry: { type: 'Point', coordinates: [null, null] }, properties: {} },
  ] });
  assert.equal(lista.length, 1);
  assert.equal(lista[0].tipo, 'engarrafado');
  const volta = rota(25, { tracado: [...trecho.tracado].reverse() });
  const [primeira, segunda] = aplicar([rota(20), volta], lista);
  assert.equal(primeira, volta);
  assert.equal(primeira.atraso, 0);
  assert.equal(segunda.atraso, 10);
  assert.equal(segunda.total, 30);
});

test('aviso de pessoa no caminho aparece na rota', () => {
  const [o] = aplicar([rota(20)], [], [{ tipo: 'acidente', lat: -23.55, lon: -46.64 }, { tipo: 'buraco', lat: -23.57, lon: -46.64 }]);
  assert.deepEqual(o.trechos[0].alertas.map((a) => a.tipo), ['acidente']);
  assert.equal(o.custo, 25);
});

test('avisos: cria, junta repetido, apaga com dois "já saiu" e limita abuso', async () => {
  process.env.ALERTAS_ARQUIVO = join(mkdtempSync(join(tmpdir(), 'avisos-')), 'a.json');
  const onde = { tipo: 'buraco', lat: -23.55, lon: -46.64 };
  const a = await criar(onde, '1.1.1.1');
  const b = await criar(onde, '2.2.2.2');
  assert.equal(b.id, a.id);
  assert.equal(b.confirmacoes, 2);
  assert.equal(b.quem, undefined);
  await votar({ id: a.id, aindaEsta: false }, '3.3.3.3');
  await votar({ id: a.id, aindaEsta: false }, '4.4.4.4');
  assert.equal((await listar()).length, 0);
  await assert.rejects(criar({ ...onde, lat: -10 }, '5.5.5.5'), Recusado);
  await assert.rejects(criar({ ...onde, tipo: '__proto__' }, '5.5.5.5'), Recusado);
  await assert.rejects(async () => { for (let i = 0; i < 12; i++) await criar(onde, '6.6.6.6'); }, /Muitos avisos/);
});

test('acompanhamento passa de passo pela posição', () => {
  const opcao = planejar(tres, ponto(0), ponto(3), meioDia).opcoes[0];
  const lista = passos(opcao, ponto(3));
  assert.deepEqual(lista.map((p) => p.tipo), ['andar', 'esperar', 'viajar', 'andar', 'chegou']);
  assert.equal(avancar(lista, 0, opcao, ponto(0)), 1);
  assert.equal(avancar(lista, 1, opcao, ponto(0)), 1); // parado no ponto
  assert.equal(avancar(lista, 1, opcao, ponto(1)), 2); // andou junto com a linha
  assert.equal(avancar(lista, 2, opcao, ponto(3)), 3);
  assert.equal(avancar(lista, 2, opcao, ponto(3), 500), 2); // GPS ruim não decide nada
});

test('avisa a hora de sair e o ônibus chegando, sem repetir', () => {
  const feitos = new Set();
  const titulos = (minutos) => avisosDeEspera({ minutos, prefixo: '7' }, 6, '100', 'Ponto', feitos).map((a) => a.titulo);
  assert.deepEqual(titulos(20), []);
  assert.deepEqual(titulos(8), ['Hora de sair']);
  assert.deepEqual(titulos(7), []);
  assert.deepEqual(titulos(2), ['100 chegando']);
  assert.deepEqual(titulos(1), []);
  assert.deepEqual(avisosDeEspera(null, 6, '100', 'Ponto', feitos), []);
});

test('link da rota não leva a posição de quem enviou', () => {
  const para = { nome: 'Rua A, 10', lat: -23.56, lon: -46.65 };
  const link = montarLink('https://x.app/?velho=1', { nome: ONDE_ESTOU, lat: -23.5, lon: -46.6 }, para);
  assert.ok(!link.includes('de=') && !link.includes('velho'));
  assert.deepEqual(lerLink(new URL(link).search), { de: null, para });
  assert.equal(lerLink('?para=abc'), null);
  assert.equal(lerLink('?para=48.85,2.35,Paris'), null);
});

test('chave do trânsito: lê do tomtom.txt ou do .env', () => {
  const nada = '/nao-existe';
  const env = join(mkdtempSync(join(tmpdir(), 'env-')), '.env');
  assert.equal(lerTomtom(nada, env), '');
  writeFileSync(env, 'TOMTOM_KEY= "abc" \n');
  assert.equal(lerTomtom(nada, env), 'abc');
});
