// Imitação do gateway APILIB, só para testes. Como no relato usado de referência, só /Posicao é liberado.
import { createServer } from 'node:http';

export function iniciarGateway(onibus, porta = 0) {
  const estado = { assinou: true, falhar500: 0, vencer: false, tokens: 0 };
  let atual = null;
  const servidor = createServer(async (req, res) => {
    const json = (x, s = 200) => { res.statusCode = s; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(x)); };
    let corpo = '';
    for await (const parte of req) corpo += parte;
    if (req.url === '/token') {
      const certo = req.headers.authorization === `Basic ${Buffer.from('chave:segredo').toString('base64')}`;
      if (req.method !== 'POST' || !certo || corpo !== 'grant_type=client_credentials') return json({ error: 'invalid_client' }, 401);
      atual = `bearer-${++estado.tokens}`;
      return json({ access_token: atual, expires_in: 3600 });
    }
    if (estado.vencer) { estado.vencer = false; atual = null; }
    if (req.headers.authorization !== `Bearer ${atual}`) return json({ fault: 'invalid token' }, 401);
    if (!estado.assinou || req.url !== '/sptrans/olhovivo/v2.1/Posicao') return json({ fault: { code: 900908 } }, 403);
    if (estado.falhar500 > 0) { estado.falhar500--; return json({}, 500); }
    const veiculo = (p) => ({ p, a: true, ta: new Date().toISOString(), py: onibus.lat, px: onibus.lon });
    json({ hr: '12:00', l: [
      { c: onibus.linha, cl: 1, sl: onibus.sentido + 1, qv: 1, vs: [veiculo(100)] },
      { c: onibus.linha, cl: 2, sl: 2 - onibus.sentido, qv: 1, vs: [veiculo(200)] },
    ] });
  });
  return new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok({ servidor, estado, url: `http://127.0.0.1:${servidor.address().port}` })));
}
