// Farmácias, mercados, saúde, padarias e bancos do OpenStreetMap (um pedido só, na preparação).
// Depois disso o próprio app responde: nenhum pedido sai quando as pessoas usam.
// Uso: npm run locais
import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const saida = process.env.LOCAIS_SAIDA || join(raiz, 'data');
const SERVIDOR = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
const AREA = '-23.88,-47.25,-23.25,-46.2';
const consulta = `[out:json][timeout:150];(
  nwr["amenity"~"^(pharmacy|hospital|clinic|bank|atm)$"](${AREA});
  nwr["shop"~"^(supermarket|bakery)$"](${AREA});
);out center tags;`;

const TIPOS = { pharmacy: 'farmacia', hospital: 'saude', clinic: 'saude', bank: 'banco', atm: 'banco', supermarket: 'mercado', bakery: 'padaria' };
const SEM_NOME = { pharmacy: 'Farmácia', hospital: 'Hospital', clinic: 'Clínica', bank: 'Banco', atm: 'Caixa eletrônico', supermarket: 'Mercado', bakery: 'Padaria' };

try {
  console.log('Baixando farmácias, mercados e outros locais (OpenStreetMap)...');
  const r = await fetch(SERVIDOR, {
    method: 'POST', body: new URLSearchParams({ data: consulta }),
    headers: { 'user-agent': 'MovTest/1.0 (preparacao de dados, um pedido por build)' }, signal: AbortSignal.timeout(180000),
  });
  if (!r.ok) throw new Error(`o servidor respondeu HTTP ${r.status}`);
  const itens = [];
  for (const e of (await r.json()).elements || []) {
    const t = e.tags || {}, chave = TIPOS[t.amenity] ? t.amenity : t.shop;
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
    if (!TIPOS[chave] || !lat || !lon || t.access === 'private') continue;
    const endereco = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(', ');
    itens.push([TIPOS[chave], t.name || t.brand || SEM_NOME[chave], Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, endereco]);
  }
  if (!itens.length) throw new Error('não veio nenhum local');
  mkdirSync(saida, { recursive: true });
  writeFileSync(join(saida, 'locais.json'), JSON.stringify({ geradoEm: new Date().toISOString(), itens }));
  console.log(`OK: ${itens.length} locais.`);
} catch (e) {
  console.log(`\nNão deu para baixar os locais: ${e.cause?.code || e.message}`);
  console.log('O app funciona mesmo assim, só sem o botão "Perto". Tente de novo mais tarde com "npm run locais".');
  process.exit(1);
}
