// Servidor local: npm start  (na Vercel este arquivo não é usado)
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import planejar from './api/planejar.js';
import aovivo from './api/aovivo.js';
import enderecos from './api/enderecos.js';
import paradas from './api/paradas.js';
import rotaAPe from './api/caminho.js';
import { carregar, buscarOficial } from './lib/cnefe.js';
import { lerToken, lerApilib, lerTomtom } from './lib/env.js';
import tokenLocal from './lib/token-local.js';
import { rede } from './lib/rede.js';
import { buscarEnderecos } from './lib/enderecos.js';
import locais, { temLocais } from './api/locais.js';
import transito from './api/transito.js';
import alertas from './api/alertas.js';
import linha from './api/linha.js';
import saude from './api/saude.js';
import lotacao from './api/lotacao.js';

const token = lerToken();
if (token) process.env.SPTRANS_TOKEN = token;
const apilib = lerApilib();
if (apilib) Object.assign(process.env, { APILIB_KEY: apilib.key, APILIB_SECRET: apilib.secret });
const tomtom = lerTomtom();
if (tomtom) process.env.TOMTOM_KEY = tomtom;
const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const publico = join(process.cwd(), 'public');

// carrega os dados já na partida, para a primeira busca não demorar
let emtu = false;
try { buscarEnderecos(rede(), 'avenida'); emtu = Boolean(rede().emtu); } catch (e) { console.error('Rode "npm run build" antes:', e.message); }
const oficial = carregar();
if (oficial) buscarOficial(oficial, 'avenida');

createServer(async (req, res) => {
  let caminho;
  // endereço malformado (ex.: "//") não pode derrubar o servidor
  try { caminho = new URL(req.url, 'http://x').pathname; } catch { res.statusCode = 400; return res.end(); }
  if (caminho === '/api/planejar') return planejar(req, res);
  if (caminho === '/api/aovivo') return aovivo(req, res);
  if (caminho === '/api/enderecos') return enderecos(req, res);
  if (caminho === '/api/paradas') return paradas(req, res);
  if (caminho === '/api/caminho') return rotaAPe(req, res);
  if (caminho === '/api/locais') return locais(req, res);
  if (caminho === '/api/transito') return transito(req, res);
  if (caminho === '/api/alertas') return alertas(req, res);
  if (caminho === '/api/linha') return linha(req, res);
  if (caminho === '/api/saude') return saude(req, res);
  if (caminho === '/api/lotacao') return lotacao(req, res);
  if (caminho === '/api/token') return tokenLocal(req, res);
  const arquivo = normalize(join(publico, caminho === '/' ? 'index.html' : caminho));
  if (!arquivo.startsWith(publico + sep)) { res.statusCode = 403; return res.end(); }
  try {
    const corpo = await readFile(arquivo);
    res.setHeader('content-type', tipos[extname(arquivo)] || 'application/octet-stream');
    res.end(corpo);
  } catch { res.statusCode = 404; res.end('Não encontrado'); }
})
  .on('error', (e) => {
    console.error(e.code === 'EADDRINUSE'
      ? 'O app já está aberto em outra janela preta. Feche todas elas e abra o INICIAR.bat de novo.'
      : e.message);
    process.exit(1);
  })
  .listen(process.env.PORT || 3000, process.env.HOST || undefined, () => console.log([
    `Aberto em http://localhost:${process.env.PORT || 3000} (chaves: ${apilib ? 'APILIB' : token ? 'token antigo' : 'nenhuma'})`,
    `Ônibus da EMTU: ${emtu ? 'incluídos' : 'não incluídos (rode "npm run build")'}`,
    `Busca por número: ${oficial ? 'pronta (IBGE)' : 'desligada (rode "npm run enderecos")'}`,
    `Locais perto: ${temLocais() ? 'prontos' : 'desligados (rode "npm run locais")'}`,
    `Trânsito: ${tomtom || process.env.TOMTOM_KEY ? 'ligado (TomTom)' : 'desligado (cole a chave no arquivo tomtom.txt)'}`,
  ].join('\n')));
