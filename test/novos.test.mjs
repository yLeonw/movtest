import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { indexar } from '../lib/rede.js';
import { planejar, proximasPassagens } from '../lib/planejador.js';
import { aoVivo } from '../lib/aovivo.js';
import { carregar, buscarOficial } from '../lib/cnefe.js';

const rodar = promisify(execFile);
const pasta = mkdtempSync(join(tmpdir(), 'busao-novos-'));
const servidor = async (responder) => {
  const s = createServer(responder);
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  return { s, url: `http://127.0.0.1:${s.address().port}` };
};
const zip = (nome, arquivos) => {
  const caminho = join(pasta, nome);
  writeFileSync(caminho, zipSync(Object.fromEntries(Object.entries(arquivos).map(([n, l]) => [n, strToU8(l.join('\r\n') + '\r\n')]))));
  return caminho;
};
const chamar = async (handler, url) => {
  const res = { statusCode: 200, setHeader() {}, end(x) { this.corpo = JSON.parse(x); } };
  await handler({ url }, res);
  return res;
};

// paradas numa reta na região de Santo André, 600 m entre elas
const lon = (i) => (-46.55 + i * 0.006).toFixed(6);
const gtfs = (extra) => zip(`${extra.nome}.zip`, {
  'routes.txt': ['route_id,route_short_name,route_long_name,route_type,route_color,route_text_color', extra.rota],
  'calendar.txt': ['service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday', 'WD,1,1,1,1,1,0,0'],
  'trips.txt': ['route_id,service_id,trip_id,trip_headsign,direction_id,shape_id', ...extra.viagens],
  'stops.txt': ['stop_id,stop_name,stop_desc,stop_lat,stop_lon', ...extra.paradas],
  'stop_times.txt': ['trip_id,arrival_time,departure_time,stop_id,stop_sequence', ...extra.horarios],
  ...(extra.freq && { 'frequencies.txt': ['trip_id,start_time,end_time,headway_secs', extra.freq] }),
});

let dados;
test('preparação junta SPTrans e EMTU, e deixa de fora linha de outra região', async () => {
  const sp = gtfs({
    nome: 'sp', rota: '"100A-10","100A-10","Linha Municipal",3,"509E2F","FFFFFF"',
    viagens: ['100A-10,WD,t1,Centro,0,'], freq: 't1,00:00:00,23:59:00,600',
    paradas: [0, 1, 2].map((i) => `${i + 1},"Ponto ${i}, esquina",,-23.600000,${lon(i)}`),
    horarios: [0, 1, 2].map((i) => `t1,07:0${i * 2}:00,07:0${i * 2}:00,${i + 1},${i + 1}`),
  });
  const saidas = ['12:10:00', '12:30:00', '12:50:00'];
  const emtu = gtfs({
    nome: 'artesp', rota: '"R287","287","Santo André - Diadema",3,,',
    viagens: [...saidas.map((_, v) => `R287,WD,v${v},Diadema,0,`), 'R287,WD,longe,Campinas,1,'],
    paradas: [...[0, 1, 2, 3].map((i) => `${i + 1},Metropolitano ${i},,-23.650000,${lon(i)}`), '8,Campinas A,,-22.900000,-47.060000', '9,Campinas B,,-22.910000,-47.070000'],
    horarios: [
      ...saidas.flatMap((h, v) => [0, 1, 2, 3].map((i) => `v${v},${h.slice(0, 3)}${Number(h.slice(3, 5)) + i * 2}:00,,${i + 1},${i + 1}`)),
      'longe,10:00:00,,8,1', 'longe,10:10:00,,9,2',
    ],
  });
  const { stdout } = await rodar(process.execPath, [resolve('scripts/build-data.mjs'), sp], { env: { ...process.env, EMTU_GTFS: emtu, REDE_SAIDA: pasta } });
  assert.match(stdout, /EMTU: 1 linhas, 1 trajetos, 4 paradas/);
  dados = indexar(JSON.parse(readFileSync(join(pasta, 'rede.json'), 'utf8')));
  assert.equal(dados.emtu, true);
  assert.equal(dados.rotas.ER287.codigo, '287');
  assert.equal(dados.paradas[0][1], 'Ponto 0, esquina');
  assert.deepEqual(dados.padroes.find((p) => p.r === 'ER287').p, [[62, [43800, 45000, 46200]]]);
});

test('se o arquivo da EMTU falhar, a SPTrans continua', async () => {
  const saida = mkdtempSync(join(tmpdir(), 'busao-so-sp-'));
  const ruim = join(pasta, 'ruim.zip');
  writeFileSync(ruim, 'isto não é um zip');
  const { stdout } = await rodar(process.execPath, [resolve('scripts/build-data.mjs'), join(pasta, 'sp.zip')], { env: { ...process.env, EMTU_GTFS: ruim, REDE_SAIDA: saida } });
  assert.match(stdout, /Não deu para incluir a EMTU/);
  const d = JSON.parse(readFileSync(join(saida, 'rede.json'), 'utf8'));
  assert.equal(d.padroes.length, 1);
  assert.ok(!d.emtu);
  rmSync(saida, { recursive: true });
});

const segundaMeioDia = { dia: 1, seg: 12 * 3600 };
const ponto = (i, lat = -23.65) => ({ lat, lon: Number(lon(i)) });

test('rota com ônibus da EMTU usa o horário programado', () => {
  const o = planejar(dados, ponto(1), ponto(3), segundaMeioDia).opcoes[0];
  const t = o.trechos[0];
  assert.equal(t.operadora, 'emtu');
  assert.equal(t.codigo, '287');
  assert.deepEqual(t.programados, [12, 32, 52]); // sai 12:10 e chega no 2º ponto 2 min depois
  assert.equal(t.intervalo, 20);
  assert.equal(o.total, 12 + 4);
  assert.deepEqual(proximasPassagens(dados.padroes[t.padrao], { dia: 0, seg: 43200 }), []); // domingo não roda
});

test('rastreamento da EMTU: pega o sentido certo pelas pontas do trajeto', async () => {
  const p = (i, seq) => ({ latitude: -23.65, longitude: Number(lon(i)), sequencia: seq });
  const carro = (prefixo, sentidoLinha, i) => ({ prefixo, sentidoLinha, latitude: -23.65, longitude: Number(lon(i)), dataUltimaTransmissao: Date.now(), acessibilidade: 'sim', dentroRota: true });
  let pedidos = 0;
  const m = await servidor((q, r) => {
    pedidos++;
    assert.equal(q.url, '/lineDetails?linha=287');
    // de propósito: a "volta" é que bate com o nosso trajeto
    r.end(JSON.stringify({ linhas: [{ codigo: '287', rotas: [{ sentido: 'ida', pontos: [p(3, 0), p(0, 1)] }, { sentido: 'volta', pontos: [p(0, 0), p(3, 1)] }], veiculos: [carro('1111', 'ida', 2), carro('2222', 'volta', 0)] }] }));
  });
  process.env.EMTU_AOVIVO_BASE = m.url;
  const pi = dados.padroes.findIndex((x) => x.p);
  const parada = dados.paradas[dados.padroes[pi].s[2]][0];
  const item = { operadora: 'emtu', padrao: pi, parada, linha: '287' };
  const [x] = await aoVivo(dados, [item]);
  assert.equal(x.erro, null);
  assert.equal(x.chave, `E~${pi}~${parada}~287`);
  assert.deepEqual(x.veiculos.map((v) => v.prefixo), ['2222']);
  assert.deepEqual(x.chegadas.map((c) => [c.prefixo, c.minutos, c.fonte]), [['2222', 4, 'estimativa']]);
  await aoVivo(dados, [item]);
  assert.equal(pedidos, 1, 'repete da memória por alguns segundos');
  m.s.close();
});

test('busca por número no cadastro do IBGE', async () => {
  const linha = (n, rua, lat, extra = {}) => ['RUA', '', rua, n, extra.mod || '', extra.bairro || 'ITAQUERA', String(lat), '-46.450000', extra.nivel || 1].join(';');
  const arquivo = zip('cnefe.zip', {
    '3550308_SAO_PAULO.csv': ['NOM_TIPO_SEGLOGR;NOM_TITULO_SEGLOGR;NOM_SEGLOGR;NUM_ENDERECO;DSC_MODIFICADOR;DSC_LOCALIDADE;LATITUDE;LONGITUDE;NV_GEO_COORD',
      linha(10, 'DOS XAMBORES', -23.5301), linha(40, 'DOS XAMBORES', -23.5304), linha(120, 'DOS XAMBORES', -23.5312),
      linha(40, 'DOS XAMBORES', -23.6900, { bairro: 'GRAJAU' }), linha(0, 'DOS XAMBORES', -23.5302, { mod: 'SN' }), linha(500, 'DOS XAMBORES', -23.9, { nivel: 6 })],
  });
  const saida = join(pasta, 'cnefe');
  await rodar(process.execPath, [resolve('scripts/build-enderecos.mjs'), arquivo], { env: { ...process.env, CNEFE_SAIDA: saida } });
  const base = carregar(saida);
  const exatos = buscarOficial(base, 'rua dos xamborés, 40');
  assert.equal(exatos[0].nome, 'Rua dos Xambores, 40');
  assert.equal(exatos.length, 2, 'mesmo nome em dois bairros aparece separado');
  assert.ok(exatos.every((x) => x.exato && x.oficial));
  const perto = buscarOficial(base, 'xambores 115')[0];
  assert.match(perto.resto, /aproximado, o mais perto é o nº 120/);
  assert.equal(perto.lat, -23.5312);
  assert.ok(buscarOficial(base, 'xambores 500').every((x) => x.lat !== -23.9), 'coordenada de baixa precisão fica de fora');
});

test('locais perto: baixa uma vez e responde os mais próximos', async () => {
  const m = await servidor((q, r) => r.end(JSON.stringify({ elements: [
    { lat: -23.551, lon: -46.633, tags: { amenity: 'pharmacy', name: 'Farmácia Longe' } },
    { center: { lat: -23.5501, lon: -46.6330 }, tags: { amenity: 'pharmacy', name: 'Farmácia Perto', 'addr:street': 'Rua A', 'addr:housenumber': '5' } },
    { lat: -23.5502, lon: -46.6331, tags: { shop: 'bakery' } },
  ] })));
  await rodar(process.execPath, [resolve('scripts/build-locais.mjs')], { env: { ...process.env, OVERPASS_URL: m.url, LOCAIS_SAIDA: pasta } });
  m.s.close();
  process.env.LOCAIS_SAIDA = pasta;
  const { default: locais } = await import('../api/locais.js');
  const r = await chamar(locais, '/api/locais?tipo=farmacia&perto=-23.55,-46.633');
  assert.deepEqual(r.corpo.itens.map((x) => x.nome), ['Farmácia Perto', 'Farmácia Longe']);
  assert.equal(r.corpo.itens[0].endereco, 'Rua A, 5');
  assert.equal((await chamar(locais, '/api/locais?tipo=padaria&perto=-23.55,-46.633')).corpo.itens[0].nome, 'Padaria');
  assert.equal((await chamar(locais, '/api/locais?tipo=farmacia')).statusCode, 400);
  process.env.LOCAIS_SAIDA = join(pasta, 'nada');
  assert.equal((await chamar(locais, '/api/locais')).corpo.disponivel, false);
});

test('caminho a pé: devolve o traçado e recusa trecho absurdo', async () => {
  const m = await servidor((q, r) => r.end(JSON.stringify({ routes: [{ distance: 321.4, geometry: { coordinates: [[-46.633, -23.55], [-46.634, -23.551]] } }] })));
  Object.assign(process.env, { CAMINHO_BASE: m.url, CAMINHO_PAUSA: '0' });
  const { default: caminho } = await import('../api/caminho.js');
  const r = await chamar(caminho, '/api/caminho?de=-23.5499,-46.6329&para=-23.5511,-46.6341');
  assert.equal(r.corpo.metros, 321);
  assert.equal(r.corpo.pontos.length, 4);
  assert.equal((await chamar(caminho, '/api/caminho?de=-23.5,-46.6&para=-23.9,-46.6')).statusCode, 400);
  m.s.close();
  rmSync(pasta, { recursive: true, force: true });
});
