// Busca instantânea nos endereços dos pontos da SPTrans (sem depender da internet)
import { metros } from './geo.js';

const TROCAS = { r: 'rua', av: 'avenida', al: 'alameda', pc: 'praca', pca: 'praca', trav: 'travessa', tv: 'travessa', estr: 'estrada', est: 'estrada', term: 'terminal', jd: 'jardim', vl: 'vila', dr: 'doutor', dra: 'doutora', prof: 'professor', profa: 'professora', eng: 'engenheiro', mal: 'marechal', gen: 'general', cel: 'coronel', cap: 'capitao', sen: 'senador', dep: 'deputado', pres: 'presidente', pe: 'padre', sto: 'santo', sta: 'santa', cde: 'conde', bar: 'barao', vsc: 'visconde', brig: 'brigadeiro', ver: 'vereador', gov: 'governador', com: 'comendador', des: 'desembargador', dq: 'duque', vdto: 'viaduto', pte: 'ponte' };
const LIGACOES = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);

export const palavras = (texto) => String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .split(/[^a-z0-9]+/).filter(Boolean).map((p) => TROCAS[p] || p).filter((p) => !LIGACOES.has(p));

/** "praça da sé" não deve trazer "Praça Sérgio": palavra curta vale inteira, se alguma rua a tiver assim */
export function semSobras(achadas, termos) {
  const curtas = termos.filter((t) => t.length <= 2);
  if (!curtas.length) return;
  const exata = (a) => curtas.every((t) => a.rua.tokens.includes(t));
  if (achadas.some(exata)) achadas.splice(0, achadas.length, ...achadas.filter(exata));
}

const indices = new WeakMap();
function indice(rede) {
  if (indices.has(rede)) return indices.get(rede);
  const ruas = new Map();
  const juntar = (texto, p) => {
    const m = texto.match(/^(.*?)(?:,\s*(\d+))?\s*$/);
    const nome = m[1].trim(), tokens = palavras(nome);
    if (!tokens.length) return;
    const chave = tokens.join(' ');
    if (!ruas.has(chave)) ruas.set(chave, { nome, tokens, pontos: [] });
    ruas.get(chave).pontos.push({ numero: Number(m[2]) || null, lat: p[2], lon: p[3], ref: (p[4].split(/ref\.?:/i)[1] || '').trim() });
  };
  for (const p of rede.paradas) {
    juntar(p[1], p);
    // paradas de corredor guardam o endereço na descrição
    const endereco = p[4].split(/ref\.?:/i)[0].trim();
    if (/,\s*\d+$/.test(endereco)) juntar(endereco, p);
  }
  const lista = [...ruas.values()];
  indices.set(rede, lista);
  return lista;
}

export function buscarEnderecos(rede, texto, maximo = 5) {
  const numero = Number(texto.match(/[\s,]+(\d{1,5})\s*$/)?.[1]) || null;
  const termos = palavras(numero ? texto.replace(/[\s,]+\d{1,5}\s*$/, '') : texto);
  if (termos.join('').length < 3) return [];
  const achadas = [];
  for (const rua of indice(rede)) {
    if (!termos.every((t) => rua.tokens.some((p) => p.startsWith(t)))) continue;
    const inteiras = termos.filter((t) => rua.tokens.includes(t)).length;
    // menos palavras sobrando e mais pontos = rua mais provável
    const nota = inteiras * 20 - (rua.tokens.length - termos.length) * 5 + Math.min(rua.pontos.length, 30) / 3;
    achadas.push({ rua, nota });
  }
  achadas.sort((a, b) => b.nota - a.nota);
  semSobras(achadas, termos);

  const out = [];
  for (const { rua } of achadas) {
    let escolhidos;
    if (numero) {
      const comNumero = rua.pontos.filter((p) => p.numero != null).sort((a, b) => Math.abs(a.numero - numero) - Math.abs(b.numero - numero));
      escolhidos = comNumero.slice(0, 1);
    } else {
      // um resultado por trecho: pontos a mais de 1,5 km um do outro
      escolhidos = [];
      for (const p of [...rua.pontos].sort((a, b) => (a.numero ?? 1e9) - (b.numero ?? 1e9))) {
        if (escolhidos.every((e) => metros(e.lat, e.lon, p.lat, p.lon) > 1500)) escolhidos.push(p);
        if (escolhidos.length === (achadas.length > 2 ? 2 : 4)) break;
      }
    }
    for (const p of escolhidos) {
      const resto = [p.numero ? `ponto no nº ${p.numero}` : 'ponto de ônibus', p.ref && `perto de ${p.ref}`].filter(Boolean).join(' · ');
      out.push({ nome: numero ? `${rua.nome}, ${numero}` : rua.nome, resto, lat: p.lat, lon: p.lon, ponto: true });
      if (out.length === maximo) return out;
    }
  }
  return out;
}
