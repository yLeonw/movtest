// Junta numa pasta o site inteiro que vai dentro do APK:  node app/montar-www.mjs destino
import { cpSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { prepararSite } from '../scripts/preparar-site.mjs';

const aqui = dirname(fileURLToPath(import.meta.url));
const destino = process.argv[2];
if (!destino) throw new Error('diga a pasta de destino');

prepararSite();
mkdirSync(destino, { recursive: true });
cpSync(join(aqui, '..', 'public'), destino, { recursive: true });
for (const f of ['sw.js', 'manifest.webmanifest']) rmSync(join(destino, f), { force: true });

const falsos = {
  name: 'node-falso',
  setup(b) { b.onResolve({ filter: /^node:(fs|path|crypto)$/ }, (a) => ({ path: join(aqui, 'falsos', `${a.path.slice(5)}.js`) })); },
};
const comum = { bundle: true, target: 'chrome90', charset: 'utf8', legalComments: 'none', plugins: [falsos], logLevel: 'warning' };
await build({ ...comum, entryPoints: [join(aqui, 'nucleo.js')], format: 'esm', outfile: join(destino, 'nucleo.js') });
await build({ ...comum, entryPoints: [join(aqui, 'motor.js')], format: 'iife', outfile: join(destino, 'motor.js') });

const pagina = join(destino, 'index.html');
const html = readFileSync(pagina, 'utf8');
const antes = '<script type="module" src="app.js"></script>';
if (!html.includes(antes)) throw new Error('index.html mudou: não achei onde ligar o núcleo');
writeFileSync(pagina, html.replace(antes, '<script type="module" src="nucleo.js"></script>').replace('<link rel="manifest" href="manifest.webmanifest">\n', ''));
