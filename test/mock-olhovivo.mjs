// Imitação da API Olho Vivo, só para testes (dados inventados).
import { createServer } from 'node:http';
import { rede } from '../lib/rede.js';

export function iniciarMock(porta = 0) {
  const r = rede();
  const codigos = new Map();
  const cl = (linha, d) => {
    const k = `${linha}|${d}`;
    if (!codigos.has(k)) codigos.set(k, 1000 + codigos.size);
    return codigos.get(k);
  };
  const hhmm = (min) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(Date.now() + min * 60000);
  const frota = (pi, ate) => {
    const p = r.padroes[pi];
    return [2, 6, 11].map((atras, n) => {
      const k = Math.max(0, ate - atras), s = r.paradas[p.s[k]];
      return { p: `${pi}0${n}`, a: n !== 1, ta: new Date().toISOString(), py: s[2], px: s[3] };
    });
  };
  const ultimaParada = new Map();
  const estado = { logins: 0, expirar: false };
  const servidor = createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (x, s = 200) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
    if (u.pathname === '/Login/Autenticar') {
      if (req.method !== 'POST' || u.searchParams.get('token') !== 'token-teste') return json(false);
      estado.logins++;
      res.setHeader('set-cookie', 'apiCredentials=ok; path=/');
      return json(true);
    }
    if (!String(req.headers.cookie).includes('apiCredentials=ok') || estado.expirar) {
      estado.expirar = false;
      return json({ Message: 'Authorization has been denied for this request.' }, 401);
    }
    if (u.pathname === '/Previsao/Parada') {
      const id = u.searchParams.get('codigoParada');
      const si = r.paradas.findIndex((p) => p[0] === id);
      if (si < 0) return json({ hr: hhmm(0), p: null });
      const linhas = r.porParada[si].map(([pi, pos], n) => {
        const p = r.padroes[pi];
        ultimaParada.set(pi, pos);
        const vs = frota(pi, pos).map((v, i) => ({ ...v, t: hhmm([3, 9, 17][i] + (n * 2) % 11) }));
        return { c: p.r, cl: cl(p.r, p.d), sl: p.d + 1, lt0: p.h, lt1: p.h, qv: vs.length, vs };
      });
      return json({ hr: hhmm(0), p: { cp: Number(id), np: r.paradas[si][1], l: linhas } });
    }
    if (u.pathname === '/Linha/Buscar') {
      const termo = u.searchParams.get('termosBusca');
      return json(r.padroes.filter((p) => p.r.startsWith(termo + '-')).map((p) => ({ cl: cl(p.r, p.d), lt: p.r.split('-')[0], tl: Number(p.r.split('-')[1]), sl: p.d + 1 })));
    }
    if (u.pathname === '/Posicao/Linha') {
      const alvo = Number(u.searchParams.get('codigoLinha'));
      const achado = [...codigos].find(([, c]) => c === alvo);
      if (!achado) return json({ hr: hhmm(0), vs: [] });
      const [linha, d] = achado[0].split('|');
      const pi = r.porLinha.get(`${linha}|${d}`);
      return json({ hr: hhmm(0), vs: frota(pi, ultimaParada.get(pi) ?? 8) });
    }
    json({}, 404);
  });
  return new Promise((ok) => servidor.listen(porta, () => ok({ servidor, estado, url: `http://localhost:${servidor.address().port}` })));
}

if (process.argv[1].endsWith('mock-olhovivo.mjs')) iniciarMock(4100).then((m) => console.log('mock em', m.url));
