// A tela da linha: horários, onde estão os carros e o que passa perto
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { indexar } from '../lib/rede.js';
import { achar, ficha, situar, linhasPerto, rotuloDias } from '../lib/linhas.js';
import { planejar } from '../lib/planejador.js';

const paradas = Array.from({ length: 5 }, (_, i) => [String(i + 1), `P${i}`, -23.55, -46.65 + i * 0.006, '']);
const base = { s: [0, 1, 2, 3, 4], t: [0, 120, 240, 360, 480], dias: 62, g: null };
const rede = indexar({
  rotas: { 'A-10': { nome: 'Um - Dois', cor: '112233', texto: 'ffffff' }, '123': { codigo: '123', op: 'emtu' }, L1: { modo: 'metro' } },
  paradas,
  padroes: [
    { ...base, r: 'A-10', d: 0, h: 'Dois', f: [[18000, 21600, 600], [21600, 25200, 600], [25200, 28800, 300]] },
    { ...base, r: 'A-10', d: 1, h: 'Um', s: [4, 3, 2, 1, 0], f: [[0, 86340, 900]] },
    { ...base, r: '123', d: 0, h: 'Longe', p: [[62, [21600, 22500]], [64, [28800]]], f: [] },
    { ...base, r: 'L1', d: 0, h: 'Estação', f: [[0, 86340, 120]] },
  ],
});
const segunda = { dia: 1, seg: 20000 };

test('ficha da capital: faixas iguais e seguidas viram uma só', () => {
  const f = ficha(rede, 0, segunda);
  assert.equal(f.duracao, 8);
  assert.deepEqual(f.sentidos.map((s) => [s.d, s.destino]), [[0, 'Dois'], [1, 'Um']]);
  assert.deepEqual(f.horarios, { tipo: 'intervalos', dias: 'Segunda a sexta', faixas: [{ de: '05:00', ate: '07:00', cada: 10 }, { de: '07:00', ate: '08:00', cada: 5 }] });
  assert.deepEqual(f.paradas.map((p) => p.min), [0, 2, 4, 6, 8]);
});

test('ficha metropolitana: horários exatos por dia', () => {
  const f = ficha(rede, 2, segunda);
  assert.deepEqual(f.horarios.grupos, [{ dias: 'Segunda a sexta', saidas: ['06:00', '06:15'] }, { dias: 'Sábado', saidas: ['08:00'] }]);
  assert.equal(rotuloDias(127), 'Todos os dias');
});

test('trajeto pedido que não é da linha cai no principal', () => {
  assert.equal(achar(rede, 'A-10', 1, 0), 1);
  assert.equal(achar(rede, 'A-10', 0, -1), 0);
  assert.equal(achar(rede, 'nada', 0, -1), null);
});

test('situa os carros: quem chega primeiro no seu ponto vem na frente', () => {
  const em = (prefixo, lon, extra = {}) => ({ prefixo, lat: -23.55, lon, ...extra });
  const lista = situar(rede, 0, [
    em('passou', -46.629), em('longe', -46.649), em('perto', -46.641),
    em('fora', -46.64, { lat: -23.60 }), em('velho', -46.645, { atualizado: '2000-01-01T00:00:00Z' }),
  ], '3');
  assert.deepEqual(lista.map((v) => v.prefixo), ['perto', 'longe', 'passou']); // 'fora' some
  assert.equal(lista[0].paraSeuPonto, 1);
  assert.equal(lista[0].perto, 'P2');
  assert.equal(lista[2].paraSeuPonto, null);
  assert.equal(lista.find((v) => v.prefixo === 'longe').noInicio, false);
  assert.equal(situar(rede, 0, [em('parado', -46.65)], '1')[0].noInicio, true);
});

test('perto: uma linha por sentido, sem metrô e sem o ponto final', () => {
  const lista = linhasPerto(rede, -23.55, -46.644, segunda);
  assert.deepEqual(lista.map((x) => `${x.codigo}/${x.d}`).sort(), ['123/0', 'A-10/0', 'A-10/1']);
  assert.equal(lista.find((x) => x.codigo === 'A-10' && x.d === 0).paradaId, '2');
});

test('busca por número ou nome, sem acento e sem traço', async () => {
  const { procurarLinhas } = await import('../lib/linhas.js');
  assert.deepEqual(procurarLinhas(rede, 'a10', segunda).map((x) => `${x.codigo}/${x.d}`), ['A-10/0', 'A-10/1']);
  assert.equal(procurarLinhas(rede, 'estacao', segunda)[0].codigo, 'L1');
  assert.deepEqual(procurarLinhas(rede, 'x', segunda), []);
});

test('ponto: linhas que passam, sem a que termina ali, e a próxima parada do carro', async () => {
  const { fichaPonto, paradaPorId } = await import('../lib/linhas.js');
  const f = fichaPonto(rede, paradaPorId(rede, '5'), segunda);
  assert.deepEqual(f.itens.map((x) => `${x.codigo}/${x.d}`), ['A-10/1']);
  const [v] = situar(rede, 0, [{ prefixo: 'x', lat: -23.55, lon: -46.641 }], '4');
  assert.equal(v.proxima.nome, 'P2');
});

test('trânsito do horário: pico deixa o ônibus mais lento e a viagem mais longa', async () => {
  const { fatorDaTabela } = await import('../lib/transito.js');
  assert.ok(fatorDaTabela(1, 8 * 3600) > fatorDaTabela(1, 14 * 3600));
  assert.ok(fatorDaTabela(1, 18 * 3600) > fatorDaTabela(6, 18 * 3600));
  const livre = planejar(rede, { lat: -23.55, lon: -46.65 }, { lat: -23.55, lon: -46.626 }, segunda, { trafego: 1 }).opcoes[0];
  const pico = planejar(rede, { lat: -23.55, lon: -46.65 }, { lat: -23.55, lon: -46.626 }, segunda, { trafego: 1.5 }).opcoes[0];
  assert.ok(pico.trechos[0].minutosViagem > livre.trechos[0].minutosViagem);
  assert.ok(pico.total > livre.total);
});

test('trânsito médio pela TomTom: compara tempo típico com tempo livre; sem a chave usa a tabela', async () => {
  const { createServer } = await import('node:http');
  const { fatorMedio } = await import('../lib/transito.js');
  let pedido = '';
  const srv = createServer((req, res) => {
    pedido = req.url;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ routes: [{ summary: { noTrafficTravelTimeInSeconds: 600, historicTrafficTravelTimeInSeconds: 1035 } }] }));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const antes = { ...process.env };
  const de = { lat: -23.55, lon: -46.65 }, para = { lat: -23.56, lon: -46.64 };
  try {
    process.env.TOMTOM_BASE = `http://127.0.0.1:${srv.address().port}`; process.env.TOMTOM_KEY = 'k';
    const r = await fetchMedio(fatorMedio, de, para);
    assert.equal(r.fonte, 'tomtom');
    assert.ok(Math.abs(r.fator - 1.5) < 1e-9); // 1035 / 600 / 1,15
    assert.match(pedido, /departAt=2026-12-09T08%3A30%3A00/);
    delete process.env.TOMTOM_KEY;
    assert.equal((await fatorMedio(de, para, { dia: 3, seg: 8 * 3600, data: '2026-12-09' })).fonte, 'tabela');
  } finally { srv.close(); process.env = antes; }
});
const fetchMedio = (f, de, para) => f(de, para, { dia: 3, seg: 8.5 * 3600, data: '2026-12-09' });

test('ônibus fora do trajeto somem; quem já passou do seu ponto vai para o fim', async () => {
  const { separar } = await import('../lib/aovivo.js');
  const em = (prefixo, lon, lat = -23.55) => ({ prefixo, lat, lon });
  const lista = separar(rede, rede.padroes[0], '3', [em('passou', -46.632), em('longe', -46.649), em('perto', -46.641), em('fora', -46.64, -23.56)]);
  assert.deepEqual(lista.map((v) => [v.prefixo, v.vindo]), [['perto', true], ['longe', true], ['passou', false]]);
});

test('atraso medido no caminho do ônibus: compara o trânsito de agora com o típico', async () => {
  const { createServer } = await import('node:http');
  const { medirAtrasos, aplicar } = await import('../lib/transito.js');
  let pedidos = 0;
  const srv = createServer((req, res) => {
    pedidos++;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ routes: [{ summary: { travelTimeInSeconds: 900, liveTrafficIncidentsTravelTimeInSeconds: 900, historicTrafficTravelTimeInSeconds: 600 } }] }));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const antes = { ...process.env };
  try {
    process.env.TOMTOM_BASE = `http://127.0.0.1:${srv.address().port}`; process.env.TOMTOM_KEY = 'k';
    const trecho = () => ({ modo: 'onibus', linha: 'X', sentido: 0, embarque: { id: 'a' }, desembarque: { id: 'b' }, minutosViagem: 20, tracado: [[-23.55, -46.65], [-23.55, -46.6]] });
    const opcoes = [{ total: 30, custo: 30, trechos: [trecho()] }];
    await medirAtrasos(opcoes);
    aplicar(opcoes, [], []);
    assert.equal(opcoes[0].trechos[0].atraso, 10); // 20 min × (900/600 − 1)
    assert.equal(opcoes[0].total, 40);
    await medirAtrasos([{ trechos: [trecho()] }]); // o mesmo trecho logo depois não gasta outra consulta
    assert.equal(pedidos, 1);
  } finally { srv.close(); process.env = antes; }
});

test('previsão muito diferente da posição no mapa: vale a conta pelo GPS', async () => {
  const { juntar } = await import('../lib/aovivo.js');
  const lista = juntar(
    [{ prefixo: 'A', minutos: 60, fonte: 'sptrans' }, { prefixo: 'B', minutos: 12, fonte: 'sptrans' }, { prefixo: 'Z', minutos: 200, fonte: 'sptrans' }],
    [{ prefixo: 'A', minutos: 7, fonte: 'estimativa' }, { prefixo: 'B', minutos: 10, fonte: 'estimativa' }, { prefixo: 'C', minutos: 25, fonte: 'estimativa' }],
  );
  assert.deepEqual(lista.map((x) => [x.prefixo, x.minutos, x.fonte]), [['A', 7, 'estimativa'], ['B', 12, 'sptrans'], ['C', 25, 'estimativa']]);
});

test('reserva da busca de endereços pela TomTom', async () => {
  const { converterTomtom } = await import('../lib/busca-tomtom.js');
  const lista = converterTomtom({ results: [
    { type: 'Point Address', position: { lat: -23.56, lon: -46.65 }, address: { streetName: 'Rua Augusta', streetNumber: '1500', municipalitySubdivision: 'Consolação', municipality: 'São Paulo' } },
    { type: 'POI', position: { lat: -23.561, lon: -46.656 }, poi: { name: 'MASP' }, address: { streetName: 'Avenida Paulista', streetNumber: '1578', municipality: 'São Paulo' } },
    { type: 'Street', position: {}, address: { streetName: 'Sem posição' } },
  ] });
  assert.deepEqual(lista.map((x) => [x.nome, x.resto]), [['Rua Augusta, 1500', 'Consolação · São Paulo'], ['MASP', 'Avenida Paulista, 1578 · São Paulo']]);
});

test('GPS atrasado: o ônibus anda no trajeto pelo tempo que passou; hora da EMTU sem fuso é de São Paulo', async () => {
  const { adiantar } = await import('../lib/aovivo.js');
  const { horaSP } = await import('../lib/emtu.js');
  const agora = Date.parse('2026-12-08T12:00:00Z');
  const ha = (s) => new Date(agora - s * 1000).toISOString();
  const [andou, novo, parado] = adiantar(rede, rede.padroes[0], [
    { prefixo: 'a', lat: -23.55, lon: -46.6440, atualizado: ha(60) },
    { prefixo: 'b', lat: -23.55, lon: -46.6440, atualizado: ha(5) },
    { prefixo: 'c', lat: -23.55, lon: -46.65, atualizado: ha(60) },
  ], agora);
  assert.ok(andou.lon > -46.6440 && andou.adiantado); // seguiu para o lado do destino
  assert.equal(novo.lon, -46.6440);
  assert.equal(parado.lon, -46.65); // no ponto inicial, esperando sair
  assert.equal(horaSP('2026-12-08 21:40:00'), '2026-12-09T00:40:00.000Z');
  assert.equal(horaSP('2026-12-08T21:40:00Z'), '2026-12-08T21:40:00.000Z');
});

test('banco compartilhado: só um busca, os outros reaproveitam; sem banco passa direto', async () => {
  const { createServer } = await import('node:http');
  const { lembrar } = await import('../lib/compartilhado.js');
  const banco = new Map();
  const srv = createServer((req, res) => {
    let corpo = '';
    req.on('data', (d) => { corpo += d; });
    req.on('end', () => {
      const [cmd, k, v, ...resto] = JSON.parse(corpo);
      let result = null;
      if (cmd === 'GET') result = banco.get(k) ?? null;
      else if (cmd === 'SET') { if (resto.includes('NX') && banco.has(k)) result = null; else { banco.set(k, v); result = 'OK'; } }
      else if (cmd === 'DEL') { banco.delete(k); result = 1; }
      res.end(JSON.stringify({ result }));
    });
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const antes = { ...process.env };
  let buscas = 0;
  const buscar = async () => { buscas++; return { n: buscas }; };
  try {
    assert.deepEqual(await lembrar('x', 10, buscar), { n: 1 }); // sem banco
    process.env.KV_REST_API_URL = `http://127.0.0.1:${srv.address().port}`; process.env.KV_REST_API_TOKEN = 't';
    const a = await lembrar('frota', 10, buscar);
    const b = await lembrar('frota', 10, buscar);
    assert.deepEqual([a, b, buscas], [{ n: 2 }, { n: 2 }, 2]);
  } finally { srv.close(); process.env = antes; }
});

test('ônibus parado no ponto inicial não ganha previsão inventada', async () => {
  const { estimar } = await import('../lib/aovivo.js');
  const lista = estimar(rede, rede.padroes[0], 3, [{ prefixo: 'terminal', lat: -23.55, lon: -46.65 }, { prefixo: 'andando', lat: -23.55, lon: -46.641 }]);
  assert.deepEqual(lista.map((x) => x.prefixo), ['andando']);
});

test('frota rápida: devolve a leitura guardada e atualiza por trás; falha usa a última boa', async () => {
  const { lembrarRapido } = await import('../lib/compartilhado.js');
  let n = 0;
  const lenta = () => new Promise((ok) => setTimeout(() => ok(++n), 50));
  assert.equal(await lembrarRapido('t1', 0.05, 5, lenta), 1); // primeira vez espera
  await new Promise((ok) => setTimeout(ok, 80));
  const t = Date.now();
  assert.equal(await lembrarRapido('t1', 0.05, 5, lenta), 1); // velha: responde na hora
  assert.ok(Date.now() - t < 30);
  await new Promise((ok) => setTimeout(ok, 80));
  assert.equal(await lembrarRapido('t1', 0.05, 5, lenta), 2); // já atualizou por trás
  assert.equal(await lembrarRapido('t2', 0, 0, () => Promise.reject(new Error('x'))).catch((e) => e.message), 'x');
});
