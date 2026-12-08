// Sugestões de endereço enquanto digita (Photon / OpenStreetMap)
const ABREVIADOS = { r: 'rua', av: 'avenida', al: 'alameda', pç: 'praça', pc: 'praça', trav: 'travessa', tv: 'travessa', estr: 'estrada', term: 'terminal', jd: 'jardim', vl: 'vila' };

export const expandir = (texto) => texto.trim().replace(/\s+/g, ' ')
  .replace(/(^|\s)(r|av|al|pç|pc|trav|tv|estr|term|jd|vl)(\.\s*|\s+)/gi, (_, antes, a) => `${antes}${ABREVIADOS[a.toLowerCase()]} `);

/** Organiza a resposta do Photon: nome, complemento e sem trechos repetidos da mesma rua */
export function formatar(features, texto, maximo = 7) {
  const numero = texto.match(/[\s,]+(\d{1,5})\s*$/)?.[1];
  const vistos = new Set(), out = [];
  for (const f of features) {
    const p = f.properties || {};
    const rua = [p.street, p.housenumber].filter(Boolean).join(', ');
    let nome = p.name || rua;
    if (!nome) continue;
    const cidade = p.city || p.county;
    const resto = [p.name ? rua : null, p.district || p.locality, cidade].filter((x) => x && x !== nome).join(' · ');
    const chave = `${nome}|${p.district || p.locality || ''}|${cidade || ''}`.toLowerCase();
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    // o mapa aberto nem sempre tem o número: avisa que o ponto é na rua, não na porta
    const semNumero = Boolean(numero) && p.osm_key === 'highway';
    out.push({ nome, resto, semNumero, rua: p.osm_key === 'highway', capital: cidade === 'São Paulo', lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] });
    if (out.length === maximo) break;
  }
  return out;
}

const memoria = new Map();
export async function procurar(texto, perto = { lat: -23.55, lon: -46.63 }, sinal) {
  const consulta = expandir(texto);
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(consulta)}&limit=10&lang=default`
    + `&lat=${perto.lat.toFixed(3)}&lon=${perto.lon.toFixed(3)}&bbox=-47.25,-23.88,-45.65,-23.1`;
  if (memoria.has(url)) return memoria.get(url);
  let lista = [];
  try {
    // o servidor público do mapa aberto às vezes cai ou fica lento: 4 s e parte para a reserva
    const tempo = AbortSignal.timeout(4000);
    const r = await fetch(url, { signal: sinal && AbortSignal.any ? AbortSignal.any([sinal, tempo]) : sinal || tempo });
    if (!r.ok) throw new Error(`busca respondeu HTTP ${r.status}`);
    lista = formatar((await r.json()).features, consulta);
  } catch (e) {
    if (sinal?.aborted) throw e;
  }
  if (!lista.length) {
    const r = await fetch(`/api/enderecos?fora=1&q=${encodeURIComponent(consulta)}&perto=${perto.lat.toFixed(3)},${perto.lon.toFixed(3)}`, { signal: sinal });
    if (r.ok) lista = await r.json();
  }
  if (memoria.size > 100) memoria.clear();
  memoria.set(url, lista);
  return lista;
}

const simples = (x) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Junta o cadastro do app com o mapa: na capital, o número oficial vale mais que a rua sem número */
export function juntar(doApp, doMapa) {
  const temOficial = doApp.some((x) => x.oficial);
  const vistos = new Set(doApp.map((x) => simples(x.nome)));
  return doMapa.filter((x) => !(temOficial && x.rua && x.capital) && !vistos.has(simples(x.nome)));
}

/** Endereços respondidos pelo próprio app (IBGE ou pontos de ônibus) */
export async function procurarPontos(texto, sinal) {
  const r = await fetch(`/api/enderecos?q=${encodeURIComponent(texto)}`, { signal: sinal });
  return r.ok ? r.json() : [];
}
