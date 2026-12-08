// Reserva da busca de endereços: quando o mapa aberto (Photon) cai ou não acha, pergunta à TomTom.
// Gasta da mesma cota grátis (2.500 por dia), por isso só entra como reserva, guarda as respostas e tem teto.
const BASE = () => process.env.TOMTOM_BASE || 'https://api.tomtom.com';
const guardadas = new Map();
let gastos = { dia: '', n: 0 };
const TETO = () => Number(process.env.BUSCA_TOMTOM_DIA) || 600;

export const temBuscaTomtom = () => Boolean(process.env.TOMTOM_KEY);

export function converterTomtom(resposta) {
  const out = [], vistos = new Set();
  for (const x of resposta?.results || []) {
    const a = x.address || {}, p = x.position;
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) continue;
    const rua = [a.streetName, a.streetNumber].filter(Boolean).join(', ');
    const nome = x.poi?.name || rua || a.freeformAddress;
    if (!nome) continue;
    const resto = [x.poi?.name ? rua : null, a.municipalitySubdivision, a.municipality].filter((y) => y && y !== nome).join(' · ');
    const chave = `${nome}|${resto}`.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push({ nome, resto, lat: p.lat, lon: p.lon, rua: x.type === 'Street', capital: a.municipality === 'São Paulo' });
  }
  return out.slice(0, 6);
}

export async function buscarTomtom(texto, perto = { lat: -23.55, lon: -46.63 }) {
  if (!temBuscaTomtom() || texto.trim().length < 3) return [];
  const chave = texto.trim().toLowerCase();
  const guardado = guardadas.get(chave);
  if (guardado && Date.now() - guardado.quando < 24 * 3600000) return guardado.lista;
  const hoje = new Date().toISOString().slice(0, 10);
  if (gastos.dia !== hoje) gastos = { dia: hoje, n: 0 };
  if (gastos.n >= TETO()) return [];
  gastos.n++;
  const url = `${BASE()}/search/2/search/${encodeURIComponent(texto.trim())}.json?key=${encodeURIComponent(process.env.TOMTOM_KEY)}`
    + `&countrySet=BR&language=pt-BR&limit=8&typeahead=true&lat=${perto.lat}&lon=${perto.lon}&radius=80000`;
  const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw new Error(`busca respondeu HTTP ${r.status}`);
  const lista = converterTomtom(await r.json());
  if (guardadas.size > 500) guardadas.clear();
  guardadas.set(chave, { quando: Date.now(), lista });
  return lista;
}
