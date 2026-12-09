// GPS dos ônibus metropolitanos (EMTU).
// É o serviço da empresa de rastreamento (Noxxon Sat), aberto e sem chave, mas sem documentação nem
// garantia oficial: pode mudar ou parar sem aviso. Se falhar, o app mostra o horário programado.
// A verificação do certificado HTTPS fica sempre ligada.
import { metros } from './geo.js';

const BASE = () => process.env.EMTU_AOVIVO_BASE || 'https://rest-emtu.noxxonsat.com.br/rest';
export const emtuLigada = () => process.env.EMTU_AOVIVO !== '0';

const memoria = new Map();
export function linhaEmtu(codigo) {
  const guardado = memoria.get(codigo);
  if (guardado && Date.now() - guardado.quando < 15000) return guardado.resposta;
  const resposta = (async () => {
    let r;
    try {
      r = await fetch(`${BASE()}/lineDetails?linha=${encodeURIComponent(codigo)}`, {
        headers: { 'user-agent': 'MovTest/1.0' }, signal: AbortSignal.timeout(7000),
      });
    } catch (e) {
      const causa = e.cause?.code || e.name;
      throw new Error(/CERT|SIGNATURE/.test(causa) ? 'O certificado de segurança do servidor da EMTU não conferiu' : 'O rastreamento da EMTU não respondeu');
    }
    if (!r.ok) throw new Error(`O rastreamento da EMTU respondeu HTTP ${r.status}`);
    const linhas = (await r.json())?.linhas || [];
    return linhas.find((l) => String(l.codigo) === codigo) || linhas[0] || null;
  })();
  if (memoria.size > 300) memoria.clear();
  memoria.set(codigo, { quando: Date.now(), resposta });
  resposta.catch(() => memoria.delete(codigo));
  return resposta;
}

/** Descobre se o trajeto é a "ida" ou a "volta" comparando as pontas, e devolve os carros desse sentido */
export function carrosDoSentido(linha, inicio, fim, sentidoGtfs = 0) {
  const distancia = (rota) => {
    const p = [...(rota.pontos || [])].sort((a, b) => a.sequencia - b.sequencia);
    if (!p.length) return Infinity;
    return metros(inicio[0], inicio[1], p[0].latitude, p[0].longitude) + metros(fim[0], fim[1], p.at(-1).latitude, p.at(-1).longitude);
  };
  const preferido = sentidoGtfs ? 'volta' : 'ida';
  const rota = [...(linha?.rotas || [])].sort((a, b) => distancia(a) - distancia(b) || (a.sentido === preferido ? -1 : 1))[0];
  const sentido = rota?.sentido || preferido;
  return (linha?.veiculos || [])
    .filter((v) => v.sentidoLinha === sentido && Number.isFinite(v.latitude) && Number.isFinite(v.longitude) && v.dentroRota !== false)
    .map((v) => ({
      prefixo: String(v.prefixo), lat: v.latitude, lon: v.longitude, acessivel: v.acessibilidade === 'sim',
      atualizado: horaSP(v.dataUltimaTransmissao),
    }));
}

/** Quando a hora do GPS vem sem fuso (a EMTU manda assim), ela é de São Paulo */
export function horaSP(texto) {
  if (!texto) return null;
  if (typeof texto === 'number' || /^\d{10,}$/.test(String(texto))) return new Date(Number(texto)).toISOString();
  const s = String(texto).trim().replace(' ', 'T');
  const d = new Date(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}-03:00`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
