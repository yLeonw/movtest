// Copia para o site o mapa (MapLibre), as letras (Poppins) e os ícones (Phosphor), sem depender de CDN
import { readFileSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const modulos = join(raiz, 'node_modules');

// nome usado no app -> [ícone do Phosphor, estilo]
const ICONES = {
  voltar: ['arrow-left', 'bold'], fechar: ['x', 'bold'], inverter: ['arrows-down-up', 'bold'], seta: ['caret-down', 'bold'], adiante: ['caret-right', 'bold'],
  gps: ['crosshair', 'bold'], eu: ['navigation-arrow', 'fill'], busca: ['magnifying-glass', 'bold'], relogio: ['clock-counter-clockwise', 'regular'],
  onibus: ['bus', 'fill'], metro: ['train-simple', 'fill'], trem: ['train', 'fill'], pe: ['person-simple-walk', 'bold'], ponto: ['signpost', 'duotone'],
  lugar: ['map-pin', 'fill'], bandeira: ['flag-checkered', 'fill'], aoVivo: ['broadcast', 'bold'], iniciar: ['navigation-arrow', 'fill'],
  paradas: ['list-bullets', 'bold'], camadas: ['stack', 'bold'], transito: ['traffic-signal', 'fill'], avisar: ['megaphone', 'fill'],
  acidente: ['car-profile', 'fill'], buraco: ['warning-circle', 'fill'], alagamento: ['waves', 'bold'], obra: ['traffic-cone', 'fill'],
  lotado: ['users-three', 'fill'], engarrafado: ['traffic-signal', 'fill'], interditado: ['prohibit', 'bold'], aviso: ['warning', 'fill'],
  certo: ['check-circle', 'fill'], rota: ['path', 'bold'], troca: ['arrows-left-right', 'bold'], relogio2: ['clock', 'bold'], salvar: ['bookmark-simple', 'fill'], rua: ['image', 'fill'], sino: ['bell-ringing', 'fill'], compartilhar: ['share-network', 'fill'],
  casa: ['house', 'fill'], trabalho: ['briefcase', 'fill'], farmacia: ['first-aid-kit', 'duotone'], mercado: ['shopping-cart', 'duotone'], saude: ['hospital', 'duotone'],
  padaria: ['bread', 'duotone'], banco: ['bank', 'duotone'], perto: ['storefront', 'bold'], acessivel: ['wheelchair', 'bold'], mais: ['plus', 'bold'], menos: ['minus', 'bold'],
};

export function prepararSite() {
  const vendor = join(raiz, 'public', 'vendor');
  mkdirSync(vendor, { recursive: true });
  const mapa = join(modulos, 'maplibre-gl', 'dist');
  for (const f of ['maplibre-gl.js', 'maplibre-gl.css']) copyFileSync(join(mapa, f), join(vendor, f));
  const fontes = join(modulos, '@fontsource', 'poppins', 'files');
  for (const peso of [400, 500, 600, 800]) copyFileSync(join(fontes, `poppins-latin-${peso}-normal.woff2`), join(vendor, `poppins-${peso}.woff2`));

  const simbolos = Object.entries(ICONES).map(([nome, [arquivo, estilo]]) => {
    const sufixo = estilo === 'regular' ? '' : `-${estilo}`;
    const svg = readFileSync(join(modulos, '@phosphor-icons', 'core', 'assets', estilo, `${arquivo}${sufixo}.svg`), 'utf8');
    const miolo = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    return [nome, miolo];
  });
  writeFileSync(join(vendor, 'icones.js'), `// Ícones Phosphor (licença MIT). Gerado por scripts/preparar-site.mjs\nexport const ICONES = ${JSON.stringify(Object.fromEntries(simbolos))};\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) prepararSite();
