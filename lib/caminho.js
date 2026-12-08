// Caminhada pelas ruas (servidor público da FOSSGIS, dados do OpenStreetMap).
// Regra de uso deles: no máximo 1 pedido por segundo e identificação do programa.
const BASE = () => process.env.CAMINHO_BASE || 'https://routing.openstreetmap.de/routed-foot/route/v1/driving';
const PAUSA = () => Number(process.env.CAMINHO_PAUSA ?? 1100);
const memoria = new Map();
let fila = Promise.resolve(), ultimo = 0, esperando = 0;

async function pedir(de, para) {
  const falta = ultimo + PAUSA() - Date.now();
  if (falta > 0) await new Promise((ok) => setTimeout(ok, falta));
  ultimo = Date.now();
  const r = await fetch(`${BASE()}/${de.lon},${de.lat};${para.lon},${para.lat}?overview=full&geometries=geojson`, {
    headers: { 'user-agent': 'MovTest/1.0 (uso pessoal)' }, signal: AbortSignal.timeout(7000),
  });
  if (!r.ok) throw new Error(`rota a pé respondeu HTTP ${r.status}`);
  const rota = (await r.json()).routes?.[0];
  if (!rota) throw new Error('sem rota a pé');
  const pontos = rota.geometry.coordinates.map(([lon, lat]) => [lat, lon]);
  return { metros: Math.round(rota.distance), pontos: [[de.lat, de.lon], ...pontos, [para.lat, para.lon]] };
}

export function caminhar(de, para) {
  const chave = [de.lat, de.lon, para.lat, para.lon].map((x) => x.toFixed(5)).join(',');
  if (memoria.has(chave)) return memoria.get(chave);
  if (esperando >= 20) return Promise.reject(new Error('muitos pedidos de rota a pé'));
  esperando++;
  const resposta = fila.then(() => pedir(de, para)).finally(() => { esperando--; });
  fila = resposta.catch(() => {});
  if (memoria.size > 500) memoria.clear();
  memoria.set(chave, resposta);
  resposta.catch(() => memoria.delete(chave));
  return resposta;
}
