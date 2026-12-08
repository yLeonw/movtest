// Pequenas ajudas para montar a tela
import { ICONES } from './vendor/icones.js';

export const $ = (id) => document.getElementById(id);
export const el = (tag, classe, ...filhos) => {
  const e = document.createElement(tag);
  if (classe) e.className = classe;
  e.append(...filhos.filter((x) => x != null && x !== false && x !== ''));
  return e;
};
export const botao = (classe, ...filhos) => Object.assign(el('button', classe, ...filhos), { type: 'button' });
export function icone(nome, classe = '') {
  const molde = document.createElement('template');
  // o conteúdo vem só do arquivo de ícones gerado pelo próprio app
  molde.innerHTML = `<svg class="ic ${classe}" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true">${ICONES[nome] || ICONES.aviso}</svg>`;
  return molde.content.firstChild;
}
export const preencherIcones = (raiz = document) => {
  for (const e of raiz.querySelectorAll('[data-icone]')) e.prepend(icone(e.dataset.icone));
};
export const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
export const ler = (k, padrao) => { try { return JSON.parse(localStorage.getItem(k)) ?? padrao; } catch { return padrao; } };

export const relogio = (quando) => new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
export const duracao = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`);

// nos corredores o nome é só "Parada 1": o endereço vem na descrição
export const nomeParada = (p) => {
  const endereco = /^parada \d+$/i.test(p.nome) && p.desc?.split(/ref\.?:/i)[0].trim();
  return endereco ? `${endereco} (${p.nome.toLowerCase()})` : p.nome;
};
const claro = (hex) => { const n = parseInt(hex, 16); return 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 190; };
const hexOk = (hex, padrao) => (/^[0-9a-f]{6}$/i.test(hex || '') ? hex : padrao);
export const corDaLinha = (t) => { const c = hexOk(t.cor, '1d4ed8'); return claro(c) ? '#232227' : `#${c}`; };
export const iconeDoModo = (t) => (t.modo === 'metro' ? 'metro' : t.modo === 'trem' ? 'trem' : 'onibus');
export function selo(t) {
  const s = el('span', 'selo', icone(iconeDoModo(t)), t.codigo);
  s.style.background = `#${hexOk(t.cor, '1d4ed8')}`;
  s.style.color = `#${hexOk(t.corTexto, 'ffffff')}`;
  return s;
}

export const AVISOS = {
  acidente: 'Acidente', engarrafado: 'Trânsito parado', buraco: 'Buraco', alagamento: 'Alagamento',
  obra: 'Obra', interditado: 'Rua fechada', lotado: 'Ônibus lotado', aviso: 'Atenção',
};
export const haQuanto = (quando) => {
  const min = Math.max(0, Math.round((Date.now() - quando) / 60000));
  return min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.round(min / 60)} h`;
};
