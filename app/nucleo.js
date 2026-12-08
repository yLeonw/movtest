// Versão com tudo dentro do APK: a página liga o "motor" (app/motor.js) e abre o app na hora.
// As linhas são preparadas por trás, sem tela de espera.
import { pedir, baixar } from './nativo.js';

const original = window.fetch.bind(window);
const motor = new Worker('motor.js');
const pendentes = new Map();
let numero = 0;

const aoMotor = (id, dados, transferir = []) => motor.postMessage({ tipo: 'resposta', id, ...dados }, transferir);
const falhou = (id, e) => aoMotor(id, { falha: { mensagem: e.message, nome: e.name, codigo: e.codigo || e.name } });

motor.onmessage = async ({ data }) => {
  if (data.tipo === 'api') {
    const x = pendentes.get(data.id);
    if (!x) return;
    pendentes.delete(data.id);
    x(new Response(data.corpo, { status: data.status, headers: data.cabecalhos }));
  } else if (data.tipo === 'rede') {
    try {
      const r = await pedir(original, data.url, data.opcoes);
      aoMotor(data.id, r, [r.corpo]);
    } catch (e) { falhou(data.id, e); }
  } else if (data.tipo === 'arquivo') {
    // com url, baixa; sem url, só lê o que já está no celular
    try {
      if (data.url) await baixar(data.url, data.nome);
      const r = await original(`/dados/${data.nome}`);
      if (!r.ok) throw new Error('não consegui ler o arquivo baixado');
      const corpo = await r.arrayBuffer();
      aoMotor(data.id, { corpo }, [corpo]);
    } catch (e) { falhou(data.id, e); }
  } else if (data.tipo === 'preparo') {
    window.movtestPreparo = data;
    window.dispatchEvent(new CustomEvent('preparo', { detail: data }));
  }
};
motor.onerror = (e) => console.error('motor:', e.message);

window.fetch = (alvo, opcoes) => {
  const url = new URL(typeof alvo === 'string' ? alvo : alvo.url || alvo.href, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return original(alvo, opcoes);
  return new Promise((ok, falha) => {
    const id = ++numero;
    const sinal = opcoes?.signal;
    if (sinal?.aborted) return falha(sinal.reason);
    sinal?.addEventListener('abort', () => { pendentes.delete(id); falha(sinal.reason); }, { once: true });
    pendentes.set(id, ok);
    motor.postMessage({ tipo: 'api', id, url: url.pathname + url.search, method: opcoes?.method || 'GET' });
  });
};

motor.postMessage({ tipo: 'iniciar', chaves: window.MovTestApp?.chaves() || '' });
const app = './app.js'; // fica fora deste pacote
import(app);
