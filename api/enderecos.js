import { rede } from '../lib/rede.js';
import { buscarEnderecos } from '../lib/enderecos.js';
import { carregar, buscarOficial } from '../lib/cnefe.js';

export default function handler(req, res) {
  const q = (new URL(req.url, 'http://x').searchParams.get('q') || '').slice(0, 80);
  res.setHeader('content-type', 'application/json; charset=utf-8');
  try {
    const base = carregar();
    const oficiais = base ? buscarOficial(base, q) : [];
    // sem o cadastro do IBGE (ou sem resultado), usa os endereços dos pontos de ônibus
    res.end(JSON.stringify(oficiais.length ? oficiais : buscarEnderecos(rede(), q)));
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    res.end('[]');
  }
}
