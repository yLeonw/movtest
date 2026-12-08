// Prepara data/rede.json com os ônibus da SPTrans (capital) e da EMTU (Grande São Paulo).
// Uso: npm run build            -> usa ./gtfs.zip e ./emtu.zip se existirem, senão baixa
//      npm run build -- pasta/  -> usa uma pasta com os .txt da SPTrans já extraídos
// Variáveis: GTFS_URL, EMTU_GTFS (zip ou pasta), EMTU_URL, SEM_EMTU=1
import { writeFileSync, existsSync, mkdirSync, statSync, createReadStream, renameSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirNoZip, percorrerCsv } from './arquivos.mjs';
import { prepararSite } from './preparar-site.mjs';
import { juntar, novaRede } from '../lib/montar-rede.js';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const SAIDA = process.env.REDE_SAIDA || join(raiz, 'data');
const URL_SPTRANS = process.env.GTFS_URL ||
  'https://www.sptrans.com.br/umbraco/Surface/PerfilDesenvolvedor/BaixarGTFS?memberName=sptrans';
// dados abertos da ARTESP (licença CC BY), que hoje cuida das linhas da antiga EMTU
const PAGINA_ARTESP = 'https://dadosabertos.artesp.sp.gov.br/dataset/gtfs';
const URL_ARTESP = 'https://dadosabertos.artesp.sp.gov.br/dataset/92e8bb31-df66-4700-ad9a-42a48f04fb7f/resource/061f18c6-e294-42ca-92ce-52d3030ee12d/download/artesp_gtfs.zip';
async function baixar(url, destino) {
  const r = await fetch(url, { signal: AbortSignal.timeout(300000), headers: { 'user-agent': 'MovTest/1.0' } });
  if (!r.ok) throw new Error(`download respondeu HTTP ${r.status}`);
  const bytes = Buffer.from(await r.arrayBuffer());
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error('o download não veio como .zip');
  writeFileSync(`${destino}.parte`, bytes);
  renameSync(`${destino}.parte`, destino);
}

/** Devolve uma função que abre um arquivo do GTFS como fluxo (ou null se não existir) */
function fonte(caminho) {
  if (statSync(caminho).isDirectory()) {
    return (nome) => (existsSync(join(caminho, nome)) ? createReadStream(join(caminho, nome)) : null);
  }
  return (nome) => abrirNoZip(caminho, (n) => n === nome || n.endsWith('/' + nome));
}

async function fonteSptrans() {
  const arg = process.argv[2];
  if (arg) return fonte(arg);
  const local = join(raiz, 'gtfs.zip');
  if (existsSync(local)) { console.log('Usando', local); return fonte(local); }
  console.log('Baixando o GTFS da SPTrans...');
  try { await baixar(URL_SPTRANS, local); } catch (e) {
    throw new Error(`${e.message}. Baixe o GTFS no portal de desenvolvedores da SPTrans e salve como gtfs.zip na pasta do projeto.`);
  }
  const abrir = fonte(local);
  process.on('exit', () => { try { rmSync(local, { force: true }); } catch {} }); // baixa de novo na próxima vez
  return abrir;
}

async function enderecoArtesp() {
  if (process.env.EMTU_URL) return process.env.EMTU_URL;
  try {
    const html = await (await fetch(PAGINA_ARTESP, { signal: AbortSignal.timeout(30000) })).text();
    const achado = html.match(/https:\/\/dadosabertos\.artesp\.sp\.gov\.br\/dataset\/[\w-]+\/resource\/[\w-]+\/download\/artesp_gtfs\.zip/i);
    if (achado) return achado[0];
  } catch {}
  return URL_ARTESP;
}

async function fonteEmtu() {
  if (process.env.SEM_EMTU) return null;
  if (process.env.EMTU_GTFS) return fonte(process.env.EMTU_GTFS);
  // ao apontar uma pasta ou .zip da SPTrans na mão, não baixa a EMTU sozinho
  const local = join(raiz, 'emtu.zip');
  if (existsSync(local)) { console.log('Usando', local); return fonte(local); }
  if (process.argv[2]) return null;
  console.log('Baixando os ônibus da EMTU (dados abertos da ARTESP)...');
  await baixar(await enderecoArtesp(), local);
  const abrir = fonte(local);
  process.on('exit', () => { try { rmSync(local, { force: true }); } catch {} });
  return abrir;
}

const rede = novaRede();
const tabelas = (abrir) => async (nome, cadaLinha, obrigatorio = true) => {
  const fluxo = abrir(nome);
  if (!fluxo) { if (obrigatorio) throw new Error(`GTFS sem o arquivo ${nome}`); return; }
  await percorrerCsv(fluxo, cadaLinha);
};

const sp = await juntar(rede, tabelas(await fonteSptrans()), { prefixo: '', porHorario: false, op: 'sptrans' });
console.log(`SPTrans: ${sp.linhas} linhas, ${sp.sentidos} sentidos, ${sp.paradas} paradas.`);
const trilhos = Object.values(rede.rotas).filter((r) => r.modo).length;
if (trilhos) { rede.trilhos = true; console.log(`Metrô e trem: ${trilhos} linhas.`); }

// a EMTU é um extra: se falhar, o app continua com a SPTrans
const copia = { rotas: { ...rede.rotas }, paradas: rede.paradas.length, padroes: rede.padroes.length };
try {
  const abrir = await fonteEmtu();
  if (abrir) {
    const e = await juntar(rede, tabelas(abrir), { prefixo: 'E', porHorario: true, op: 'emtu' });
    console.log(`EMTU: ${e.linhas} linhas, ${e.sentidos} trajetos, ${e.paradas} paradas.`);
    rede.emtu = true;
  }
} catch (e) {
  rede.rotas = copia.rotas; rede.paradas.length = copia.paradas; rede.padroes.length = copia.padroes;
  console.log(`\nNão deu para incluir a EMTU: ${e.cause?.code || e.message}`);
  console.log(`O app funciona só com a SPTrans. Para tentar na mão, baixe o .zip em ${PAGINA_ARTESP}`);
  console.log('salve como emtu.zip nesta pasta e rode "npm run build" de novo.\n');
}

mkdirSync(SAIDA, { recursive: true });
const saida = JSON.stringify({ geradoEm: new Date().toISOString(), ...rede });
writeFileSync(join(SAIDA, 'rede.json'), saida);

prepararSite();

console.log(`OK: ${rede.padroes.length} trajetos, ${rede.paradas.length} paradas, ${(saida.length / 1e6).toFixed(1)} MB`);
