// Mapa (MapLibre + OpenFreeMap, sem chave). O resto do app fala em {lat, lon}.
const ESTILO = 'https://tiles.openfreemap.org/styles/liberty';
// se o mapa vetorial não carregar, usa as imagens do OpenStreetMap
const RESERVA = {
  version: 8,
  sources: { osm: { type: 'raster', tileSize: 256, maxzoom: 19, tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' } },
  layers: [{ id: 'fundo', type: 'background', paint: { 'background-color': '#ebe9e3' } }, { id: 'osm', type: 'raster', source: 'osm' }],
};
const vazio = () => ({ type: 'FeatureCollection', features: [] });
const colecao = (features) => ({ type: 'FeatureCollection', features });
export const ll = (p) => [p.lon, p.lat];

// prédios em 3D, relevo e ícones de comércio pesam no celular e não ajudam a pegar ônibus
const aliviar = (e) => ({ ...e, layers: e.layers.filter((l) => l.type !== 'fill-extrusion' && l.type !== 'raster' && !/^poi/.test(l.id)) });

async function estilo() {
  try {
    const r = await fetch(ESTILO, { signal: AbortSignal.timeout(6000) });
    if (r.ok) return aliviar(await r.json());
  } catch {}
  return RESERVA;
}

export async function criarMapa(id) {
  const mapa = new maplibregl.Map({
    container: id, style: await estilo(), center: [-46.6333, -23.5505], zoom: 11.5,
    attributionControl: false, dragRotate: false, pitchWithRotate: false, maxZoom: 19,
    // menos pontinhos para desenhar e nada de esmaecer: o mapa fica bem mais leve
    pixelRatio: Math.min(devicePixelRatio || 1, 1.5), fadeDuration: 0, refreshExpiredTiles: false,
  });
  // os créditos do mapa são obrigatórios: ficam recolhidos num "i" pequeno
  mapa.addControl(new maplibregl.AttributionControl({ compact: true }), matchMedia('(max-width: 799px)').matches ? 'top-left' : 'bottom-right');
  const recolher = () => {
    const c = mapa.getContainer().querySelector('.maplibregl-ctrl-attrib');
    c?.classList.remove('maplibregl-compact-show');
    c?.removeAttribute('open');
  };
  setTimeout(recolher, 5000);
  mapa.touchZoomRotate.disableRotation();
  // o estilo já veio pronto, então não precisa esperar os quadradinhos para desenhar a rota
  await new Promise((ok) => { if (mapa.isStyleLoaded()) ok(); else mapa.once('style.load', ok); });

  mapa.addSource('rota', { type: 'geojson', data: vazio() });
  mapa.addSource('paradas-rota', { type: 'geojson', data: vazio() });
  mapa.addSource('pontos', { type: 'geojson', data: vazio() });
  mapa.addSource('rastro', { type: 'geojson', data: vazio() });
  const redondo = { 'line-cap': 'round', 'line-join': 'round' };
  mapa.addLayer({ id: 'rota-borda', type: 'line', source: 'rota', filter: ['!', ['in', ['get', 'tipo'], ['literal', ['pe', 'destaque']]]], layout: redondo, paint: { 'line-color': '#fff', 'line-width': 11 } });
  mapa.addLayer({ id: 'rota-linha', type: 'line', source: 'rota', filter: ['!', ['in', ['get', 'tipo'], ['literal', ['pe', 'destaque']]]], layout: redondo, paint: { 'line-color': ['get', 'cor'], 'line-width': 6.5 } });
  // o trajeto do ônibus escolhido: faixa grossa grafite com miolo limão, bem diferente das linhas comuns
  mapa.addLayer({ id: 'destaque-borda', type: 'line', source: 'rota', filter: ['==', ['get', 'tipo'], 'destaque'], layout: redondo, paint: { 'line-color': '#232227', 'line-width': 13 } });
  mapa.addLayer({ id: 'destaque-linha', type: 'line', source: 'rota', filter: ['==', ['get', 'tipo'], 'destaque'], layout: redondo, paint: { 'line-color': '#eeff00', 'line-width': 6 } });
  mapa.addLayer({ id: 'rota-pe-borda', type: 'line', source: 'rota', filter: ['==', ['get', 'tipo'], 'pe'], layout: redondo, paint: { 'line-color': '#fff', 'line-width': 9, 'line-dasharray': [0, 1.7] } });
  mapa.addLayer({ id: 'rota-pe', type: 'line', source: 'rota', filter: ['==', ['get', 'tipo'], 'pe'], layout: redondo, paint: { 'line-color': '#2563eb', 'line-width': 5.5, 'line-dasharray': [0, 2.8] } });
  // o caminho que a pessoa já andou na viagem acompanhada, em roxo por cima da rota
  mapa.addLayer({ id: 'rastro-borda', type: 'line', source: 'rastro', layout: redondo, paint: { 'line-color': '#fff', 'line-width': 10 } });
  mapa.addLayer({ id: 'rastro', type: 'line', source: 'rastro', layout: redondo, paint: { 'line-color': '#7c3aed', 'line-width': 6 } });
  mapa.addLayer({ id: 'paradas-rota', type: 'circle', source: 'paradas-rota', paint: { 'circle-radius': ['case', ['get', 'ponta'], 7, 3.5], 'circle-color': '#fff', 'circle-stroke-color': ['get', 'cor'], 'circle-stroke-width': ['case', ['get', 'ponta'], 4, 2] } });
  mapa.addLayer({ id: 'pontos', type: 'circle', source: 'pontos', minzoom: 14.5, paint: { 'circle-radius': 6, 'circle-color': '#ffc800', 'circle-stroke-color': '#232227', 'circle-stroke-width': 2 } });

  const dados = (nome, features) => mapa.getSource(nome).setData(colecao(features));
  const ponto = (p, props) => ({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: ll(p) } });

  // apertar e segurar (ou botão direito no computador)
  let relogio = null, comecou = null, segurou = 0, preso = false, quandoSegurar = null;
  const soltar = () => { clearTimeout(relogio); if (preso) { preso = false; segurou = Date.now(); } };
  const disparar = (e) => {
    clearTimeout(relogio);
    if (!quandoSegurar || Date.now() - segurou < 900) return;
    segurou = Date.now();
    preso = true;
    navigator.vibrate?.(30);
    quandoSegurar({ lat: e.lngLat.lat, lon: e.lngLat.lng });
  };
  const apertar = (e) => {
    clearTimeout(relogio);
    if (e.originalEvent.target?.closest?.('.maplibregl-marker')) return; // em cima de um ônibus ou pino
    if (e.originalEvent.touches?.length > 1 || e.originalEvent.button > 0) return;
    comecou = e.point;
    relogio = setTimeout(() => disparar(e), 500);
  };
  const mexer = (e) => { if (comecou && Math.hypot(e.point.x - comecou.x, e.point.y - comecou.y) > 10) clearTimeout(relogio); };
  mapa.on('touchstart', apertar); mapa.on('mousedown', apertar);
  mapa.on('touchmove', mexer); mapa.on('mousemove', mexer);
  for (const ev of ['touchend', 'touchcancel', 'mouseup', 'dragstart', 'zoomstart']) mapa.on(ev, soltar);
  mapa.on('contextmenu', disparar);
  let janela = null;

  return {
    mapa,
    aoSegurar(f) { quandoSegurar = f; },
    segurouAgora: () => preso || Date.now() - segurou < 700,
    fecharBalao() { janela?.remove(); janela = null; },
    /** O que da rota ou dos pontos está embaixo do dedo */
    tocados(ponto, camadas, folga = 10) {
      return mapa.queryRenderedFeatures([[ponto.x - folga, ponto.y - folga], [ponto.x + folga, ponto.y + folga]], { layers: camadas });
    },
    rota(linhas, paradas) {
      dados('rota', linhas.map((l) => ({ type: 'Feature', properties: { cor: l.cor || '#2563eb', tipo: l.tipo }, geometry: { type: 'LineString', coordinates: l.pontos.map(([la, lo]) => [lo, la]) } })));
      dados('paradas-rota', paradas.map((p) => ponto(p, { cor: p.cor, ponta: Boolean(p.ponta), id: p.id || '', nome: p.nome || '', desc: p.desc || '' })));
    },
    pontos(lista) { dados('pontos', lista.map((p, i) => ponto(p, { i }))); },
    /** Marcador com um elemento HTML próprio */
    marcador(elemento, p, opcoes = {}) {
      return new maplibregl.Marker({ element: elemento, ...opcoes }).setLngLat(ll(p)).addTo(mapa);
    },
    balao(p, conteudo) {
      janela?.remove();
      janela = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, maxWidth: '260px' }).setLngLat(ll(p)).setDOMContent(conteudo).addTo(mapa);
      return janela;
    },
    enquadrar(lista, margem, zoomMaximo = 16.5) {
      if (!lista.length) return;
      const caixa = new maplibregl.LngLatBounds();
      for (const p of lista) caixa.extend(ll(p));
      // margem maior que a tela faria o mapa ignorar o pedido
      const { clientWidth: w, clientHeight: h } = mapa.getContainer();
      const folga = { ...margem };
      if (folga.left + folga.right > w - 80) folga.left = folga.right = 30;
      if (folga.top + folga.bottom > h - 80) { folga.top = 40; folga.bottom = Math.max(40, h - 200); }
      mapa.fitBounds(caixa, { padding: folga, maxZoom: zoomMaximo, duration: 500 });
    },
    seguir(p, zoom, deslocamento = [0, 0]) { mapa.easeTo({ center: ll(p), zoom, offset: deslocamento, duration: 700 }); },
    centro() { const c = mapa.getCenter(); return { lat: c.lat, lon: c.lng }; },
    rastro(lista) {
      mapa.getSource('rastro')?.setData(colecao(lista.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: lista.map((p) => [p.lon, p.lat]) } }] : []));
    },
    limites() { const b = mapa.getBounds(); return [b.getSouth(), b.getWest(), b.getNorth(), b.getEast()]; },
    transito(ligado) {
      if (mapa.getLayer('transito')) mapa.removeLayer('transito');
      if (mapa.getSource('transito')) mapa.removeSource('transito');
      if (!ligado) return;
      mapa.addSource('transito', { type: 'raster', tileSize: 256, minzoom: 9, maxzoom: 18, tiles: [`${location.origin}/api/transito?quadro={z}/{x}/{y}`], attribution: 'Trânsito © TomTom' });
      mapa.addLayer({ id: 'transito', type: 'raster', source: 'transito', paint: { 'raster-opacity': 0.85 } }, 'rota-borda');
    },
  };
}
