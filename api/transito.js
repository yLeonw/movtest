import { temTransito, incidentes, quadrado } from '../lib/transito.js';

// ?quadro=z/x/y  -> imagem das cores do trânsito
// sem parâmetro  -> lista de acidentes, obras e vias paradas
export default async function handler(req, res) {
  const quadro = new URL(req.url, 'http://x').searchParams.get('quadro');
  try {
    if (quadro !== null) {
      const imagem = /^\d{1,2}\/\d{1,6}\/\d{1,6}$/.test(quadro) ? await quadrado(...quadro.split('/').map(Number)) : null;
      if (!imagem) { res.statusCode = 404; return res.end(); }
      res.setHeader('content-type', 'image/png');
      // guardado na borda: muita gente vendo o mesmo lugar gasta um pedido só
      res.setHeader('cache-control', 'public, max-age=120, s-maxage=300');
      return res.end(imagem);
    }
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.setHeader('cache-control', 'public, max-age=120, s-maxage=600');
    const itens = (await incidentes()).filter((x) => x.tipo !== 'engarrafado' || x.atraso >= 180)
      .slice(0, 400).map(({ tipo, texto, lat, lon, de, ate }) => ({ tipo, texto, lat, lon, de, ate }));
    res.end(JSON.stringify({ disponivel: temTransito(), itens }));
  } catch (e) {
    console.error(e);
    res.statusCode = 502;
    res.end();
  }
}
