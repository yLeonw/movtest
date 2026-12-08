import { rede } from '../lib/rede.js';
import { planejar } from '../lib/planejador.js';
import { incidentes, temTransito, aplicar, fatorMedio, medirAtrasos } from '../lib/transito.js';
import { listar } from '../lib/alertas.js';
import { agoraSP } from '../lib/planejador.js';

const ponto = (txt) => {
  const [lat, lon] = String(txt || '').split(',').map(Number);
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
};

/** "2026-12-09T08:30", horário de São Paulo, de agora até 7 dias */
function lerQuando(texto) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(texto || '');
  if (!m) return null;
  const [a, mes, d, h, min] = m.slice(1).map(Number);
  const dia = new Date(Date.UTC(a, mes - 1, d));
  if (dia.getUTCMonth() !== mes - 1 || h > 23 || min > 59) return null;
  const agora = agoraSP(), hoje = new Date(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date())}T00:00:00Z`);
  const dias = Math.round((dia - hoje) / 86400000);
  if (dias < 0 || dias > 7 || (dias === 0 && h * 60 + min < Math.floor(agora.seg / 60) - 5)) return null;
  return { dia: dia.getUTCDay(), seg: h * 3600 + min * 60, data: `${a}-${String(mes).padStart(2, '0')}-${String(d).padStart(2, '0')}` };
}

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const de = ponto(q.get('de')), para = ponto(q.get('para'));
  res.setHeader('content-type', 'application/json; charset=utf-8');
  if (!de || !para) { res.statusCode = 400; return res.end(JSON.stringify({ erro: 'Informe origem e destino.' })); }
  try {
    const trilhos = q.get('trilhos') === '1';
    const agendado = q.get('quando') ? lerQuando(q.get('quando')) : null;
    if (q.get('quando') && !agendado) { res.statusCode = 400; return res.end(JSON.stringify({ erro: 'Escolha um horário daqui até 7 dias, que ainda não passou.' })); }
    const media = agendado ? await fatorMedio(de, para, agendado) : null;
    const resposta = planejar(rede(), de, para, agendado || undefined, { trilhos, trafego: media?.fator });
    // se de metrô ou trem for bem mais rápido, avisa a pessoa
    if (!trilhos && resposta.trilhos && resposta.opcoes.length) {
      const melhor = (lista) => Math.min(...lista.filter((o) => !o.parada).map((o) => o.total));
      const ganho = melhor(resposta.opcoes) - melhor(planejar(rede(), de, para, agendado || undefined, { trilhos: true, trafego: media?.fator }).opcoes);
      if (Number.isFinite(ganho) && ganho >= 15) resposta.ganhoComTrilhos = ganho;
    }
    if (resposta.opcoes.length && !agendado) {
      // trânsito e avisos são um extra: se falharem, a rota sai mesmo assim
      const [lista, avisos] = await Promise.all([incidentes().catch(() => []), listar().catch(() => []), medirAtrasos(resposta.opcoes).catch(() => {})]);
      aplicar(resposta.opcoes, lista, avisos);
    }
    res.end(JSON.stringify({ ...resposta, transito: temTransito(), ...(media && { agendado: { fator: Math.round(media.fator * 100) / 100, fonte: media.fonte } }) }));
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.end(JSON.stringify({ erro: 'Erro ao calcular o trajeto. Os dados dos ônibus foram baixados (npm run build)?' }));
  }
}
