import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expandir, formatar } from '../public/busca.js';

const f = (properties) => ({ properties, geometry: { coordinates: [-46.6, -23.5] } });
test('expande abreviações de rua', () => {
  assert.equal(expandir('r. augusta'), 'rua augusta');
  assert.equal(expandir('av paulista 900'), 'avenida paulista 900');
  assert.equal(expandir('Vila Mariana'), 'Vila Mariana');
});
test('junta trechos repetidos e avisa quando falta o número', () => {
  const rua = { name: 'Rua Augusta', district: 'Consolação', city: 'São Paulo', osm_key: 'highway' };
  const r = formatar([f(rua), f(rua), f({ ...rua, district: 'Jardins' })], 'rua augusta 1500');
  assert.equal(r.length, 2);
  assert.equal(r[0].semNumero, true);
  assert.equal(r[0].resto, 'Consolação · São Paulo');
});
