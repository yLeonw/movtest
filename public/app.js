import { $, el, botao, icone, preencherIcones, guardar, ler, relogio, duracao, nomeParada, corDaLinha, iconeDoModo, selo, AVISOS, haQuanto } from './ui.js';
import { criarMapa } from './mapa.js';
import { ordenar, resumo } from './ordenar.js';
import { passos, avancar, restantes, avisosDeEspera } from './navegacao.js';
import { app, pedirAvisos, notificar, compartilhar, abrirFora, montarLink, lerLink, ONDE_ESTOU } from './aparelho.js';
import { procurar, procurarPontos, juntar, expandir } from './busca.js';

preencherIcones();
const celular = matchMedia('(max-width: 799px)');
const pontos = { de: null, para: null };
const caminhos = new Map();
let mapa = null;               // fica null até carregar (ou se o aparelho não desenhar o mapa)
let verPontos = ler('verPontos', true);
let verTransito = ler('verTransito', false);
let viagem = null, opcoes = [], vivos = new Map(), escolhida = null, modo = 'melhor';
let timer = null, rodada = 0, atualizado = null, planejadoEm = 0, minhaPosicao = null;
let nav = null;                // acompanhamento em andamento
let vigia = null;              // "me avise quando o ônibus estiver chegando"

/* ---------- telas (o botão voltar do celular funciona) ---------- */
let tela = 'inicio';
function mostrar(nova) {
  if (tela === 'linha' && nova !== 'linha') fecharLinha();
  if (tela === 'ponto' && nova !== 'ponto') fecharPonto();
  tela = nova;
  document.body.dataset.tela = nova;
  $('rolagem').scrollTop = 0;
  fecharFlutuantes();
  mapa?.fecharBalao();
  // na rota e na linha o painel fica mais baixo, para o mapa aparecer
  if (celular.matches) porFolha(['detalhe', 'linha', 'ponto'].includes(nova) ? 'meia' : 'media');
  desenhar(true);
}
function ir(nova) {
  if (nova === tela) return;
  history.pushState({ tela: nova }, '');
  mostrar(nova);
}
history.replaceState({ tela: 'inicio' }, '');
addEventListener('popstate', (e) => {
  if (!$('waze').hidden) fecharWaze();
  if (nav) encerrar(false);
  let nova = e.state?.tela || 'inicio';
  if (nova === 'navegando') nova = 'detalhe';
  if (!viagem && (nova === 'rotas' || nova === 'detalhe')) nova = 'inicio';
  mostrar(nova);
  if (nova === 'linha') carregarLinha(e.state.linha);
  if (nova === 'ponto') carregarPonto(e.state.ponto);
});
for (const b of document.querySelectorAll('.voltar')) b.onclick = () => history.back();
$('resumo-viagem').onclick = () => history.back();

/* ---------- painel que sobe e desce (celular) ---------- */
const alturas = () => ({ baixa: 150, meia: Math.round(innerHeight * 0.45), media: Math.round(innerHeight * 0.6), alta: innerHeight - 8 });
let folha = 'media';
function porFolha(estado) {
  folha = estado;
  document.documentElement.style.setProperty('--folha', `${alturas()[estado]}px`);
  if (estado === 'baixa') $('rolagem').scrollTop = 0;
}
let arrasto = null;
$('puxador').addEventListener('pointerdown', (e) => {
  arrasto = { y: e.clientY, h: $('painel').offsetHeight, moveu: false };
  $('puxador').setPointerCapture(e.pointerId);
  $('painel').classList.add('arrastando');
});
$('puxador').addEventListener('pointermove', (e) => {
  if (!arrasto) return;
  const h = Math.min(innerHeight - 8, Math.max(110, arrasto.h + arrasto.y - e.clientY));
  if (Math.abs(e.clientY - arrasto.y) > 6) arrasto.moveu = true;
  document.documentElement.style.setProperty('--folha', `${h}px`);
});
const soltar = () => {
  if (!arrasto) return;
  $('painel').classList.remove('arrastando');
  const h = $('painel').offsetHeight, a = alturas();
  const proxima = { baixa: 'meia', meia: 'alta', media: 'alta', alta: 'baixa' }[folha];
  porFolha(arrasto.moveu ? Object.keys(a).sort((x, y) => Math.abs(a[x] - h) - Math.abs(a[y] - h))[0] : proxima);
  arrasto = null;
  // o painel mudou de tamanho: a rota volta para o meio do que sobrou de mapa
  if (folha !== 'alta') centralizar(false);
};
$('puxador').addEventListener('pointerup', soltar);
$('puxador').addEventListener('pointercancel', soltar);
$('puxador').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); porFolha(folha === 'alta' ? 'media' : 'alta'); }
});
addEventListener('resize', () => porFolha(folha));
porFolha('media');

// deixa o que interessa fora de trás do painel
function margens() {
  if (nav) return { top: 140, bottom: 160, left: 40, right: 70 };
  if (celular.matches) return { top: 76, left: 40, right: 92, bottom: alturas()[folha] + 20 };
  return { top: 70, bottom: 60, left: $('painel').offsetWidth + 70, right: 110 };
}
const enquadrar = (lista, zoom) => mapa?.enquadrar(lista, margens(), zoom);

// o que o botão "ver a rota inteira" mostra
let areaRota = [];
const comRota = () => areaRota.length > 0 && ['rotas', 'detalhe', 'linha', 'ponto'].includes(tela);
const marcarBotaoRota = () => { $('botao-rota').hidden = !comRota(); };
function centralizar(baixar = true) {
  if (!comRota() || nav) return;
  if (baixar && celular.matches && folha === 'alta') porFolha('meia');
  enquadrar(areaRota, 17);
}
$('botao-rota').onclick = () => centralizar();
$('detalhe-topo').onclick = () => centralizar();

let apagarDica;
function dica(texto, tempo = 5000) {
  clearTimeout(apagarDica);
  $('dica').textContent = texto;
  $('dica').hidden = !texto;
  if (texto && tempo) apagarDica = setTimeout(() => dica(''), tempo);
}
const estado = (texto, erro = false) => {
  for (const id of ['status-inicio', 'status', 'status-detalhe']) {
    // recados sobre os ônibus de uma busca pronta não sobram na tela inicial
    $(id).textContent = id === 'status-inicio' && opcoes.length ? '' : texto || '';
    $(id).classList.toggle('erro', erro);
  }
};

/* ---------- origem e destino ---------- */
const pinos = {};
function desenharPino(qual) {
  const p = pontos[qual];
  if (!mapa) return;
  if (!p) { pinos[qual]?.remove(); delete pinos[qual]; return; }
  if (!pinos[qual]) {
    const e = el('div', 'pino-caixa', el('div', `pino ${qual === 'de' ? 'origem' : 'destino'}`, icone(qual === 'de' ? 'lugar' : 'bandeira')));
    e.title = qual === 'de' ? 'Saída' : 'Destino';
    // o pino não arrasta: encostar nele sem querer ao dar zoom mudava o lugar
    pinos[qual] = mapa.marcador(e, p, { anchor: 'bottom' });
  } else pinos[qual].setLngLat([p.lon, p.lat]);
}

function limparResultados() {
  rodada++;
  clearTimeout(timer);
  viagem = null; opcoes = []; escolhida = null; vivos = new Map();
  desligarVigia();
  limparDesenho();
  $('lista').replaceChildren(); $('detalhe').replaceChildren();
  estado('');
}

function definir(qual, ponto, { mover = true } = {}) {
  if (viagem) limparResultados();
  pontos[qual] = ponto;
  $(qual).value = ponto?.nome || '';
  $(`sug-${qual}`).replaceChildren();
  cancelar[qual]?.();
  desenharPino(qual);
  if (!ponto || !mover) return;
  if (pontos.de && pontos.para) return enquadrar([pontos.de, pontos.para], 16);
  if (celular.matches) porFolha('media');
  enquadrar([ponto], 16.5);
  dica('Confira o pino. Se estiver errado, segure o dedo no lugar certo do mapa.', 7000);
}

/* ---------- sugestões enquanto digita ---------- */
const semAcento = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function destacar(nome, texto) {
  const termo = semAcento(expandir(texto).replace(/[\s,]+\d+$/, ''));
  const i = semAcento(nome).indexOf(termo);
  if (!termo || i < 0 || semAcento(nome).length !== nome.length) return el('span', null, nome);
  return el('span', null, nome.slice(0, i), el('b', null, nome.slice(i, i + termo.length)), nome.slice(i + termo.length));
}

const cancelar = {};
for (const qual of ['de', 'para']) {
  const campo = $(qual), caixa = $(`sug-${qual}`);
  let espera, pequena, controle, marcado = -1;
  const aviso = (texto) => caixa.replaceChildren(el('li', 'aviso', texto));
  cancelar[qual] = () => { clearTimeout(espera); clearTimeout(pequena); controle?.abort(); };

  function sugerir() {
    pontos[qual] = null;
    desenharPino(qual);
    cancelar[qual]();
    marcado = -1;
    const texto = campo.value.trim();
    if (texto.length < 3) return caixa.replaceChildren();
    if (!caixa.querySelector('button')) aviso('Procurando...');
    controle = new AbortController();
    const { signal } = controle;
    let doApp = [], doMapa = [], falhou = false, esperandoMapa = true;

    const item = (s) => {
      const b = botao(null, icone(s.ponto ? 'ponto' : 'lugar'), destacar(s.nome, texto),
        el('small', null, [s.resto, s.semNumero ? 'sem o número exato' : ''].filter(Boolean).join(', ')));
      b.onclick = () => {
        definir(qual, s);
        if (qual === 'de' && !pontos.para && !celular.matches) $('para').focus();
      };
      return el('li', null, b);
    };
    // o cadastro do app aparece primeiro; o que vem do mapa entra embaixo, sem mexer na ordem
    const listar = () => {
      if (signal.aborted) return;
      const itens = [...doApp, ...juntar(doApp, doMapa)].slice(0, 8).map(item);
      if (esperandoMapa) itens.push(el('li', 'aviso', itens.length ? 'Procurando mais...' : 'Procurando...'));
      else if (!itens.length) itens.push(el('li', 'aviso', falhou ? 'A busca falhou. Confira a internet ou segure o dedo no mapa.' : 'Nada encontrado. Confira o nome ou segure o dedo no mapa.'));
      caixa.replaceChildren(...itens);
      caixa.querySelectorAll('button')[marcado]?.classList.add('marcado');
    };

    // pequenas pausas evitam um pedido a cada letra, o que importa com muita gente usando
    pequena = setTimeout(() => procurarPontos(texto, signal).then((l) => { doApp = l; if (l.length) listar(); }).catch(() => {}), 150);
    espera = setTimeout(async () => {
      try { doMapa = (await procurar(texto, minhaPosicao || undefined, signal)).slice(0, 5); } catch { falhou = true; }
      esperandoMapa = false;
      listar();
    }, 250);
  }
  campo.addEventListener('input', sugerir);
  campo.addEventListener('focus', () => {
    campo.select();
    if (celular.matches) porFolha('alta');
    if (!pontos[qual] && campo.value.trim().length >= 3) sugerir();
  });
  campo.addEventListener('keydown', (e) => {
    const botoes = [...caixa.querySelectorAll('button')];
    if (e.key === 'Escape') { cancelar[qual](); return caixa.replaceChildren(); }
    if (e.key === 'Tab') return caixa.replaceChildren();
    if (!botoes.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      marcado = (marcado + (e.key === 'ArrowDown' ? 1 : -1) + botoes.length) % botoes.length;
      botoes.forEach((b, i) => b.classList.toggle('marcado', i === marcado));
      botoes[marcado].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && !pontos[qual]) {
      e.preventDefault();
      botoes[Math.max(marcado, 0)].click();
      if (qual === 'de') $('para').focus();
    }
  });
}
const fecharSugestoes = () => { for (const q of ['de', 'para']) { cancelar[q](); $(`sug-${q}`).replaceChildren(); } };
document.addEventListener('click', (e) => { if (!e.target.closest('.campo')) fecharSugestoes(); });

/* ---------- onde estou, ao vivo ---------- */
let marcaEu = null, relogioGps = null, precisaoGps = null, jaPreencheu = false, gpsNegado = false;
function marcarEu(p) {
  minhaPosicao = p;
  if (!mapa) return;
  if (!marcaEu) marcaEu = mapa.marcador(el('div', 'eu'), p);
  else marcaEu.setLngLat([p.lon, p.lat]);
}
const longe = (a, b) => Math.hypot((a.lat - b.lat) * 111195, (a.lon - b.lon) * 102000);
const meuPonto = () => ({ nome: ONDE_ESTOU, lat: minhaPosicao.lat, lon: minhaPosicao.lon });

function chegouPosicao(pos) {
  const p = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  precisaoGps = pos.coords.accuracy;
  gpsNegado = false;
  const primeira = !minhaPosicao;
  marcarEu(p);
  if (nav) return posicaoNova(p, precisaoGps);
  if (viagem || tela !== 'inicio') return;
  // na tela inicial, a saída já vem preenchida e acompanha quem está andando
  if (!jaPreencheu && !pontos.de && !$('de').value) {
    jaPreencheu = true;
    definir('de', meuPonto(), { mover: false });
    if (primeira && !pontos.para) mapa?.seguir(p, 15.5, [0, celular.matches ? -alturas()[folha] / 2 : 0]);
  } else if (pontos.de?.nome === ONDE_ESTOU && longe(pontos.de, p) > 15) {
    pontos.de = meuPonto();
    desenharPino('de');
  }
}
function ligarGps() {
  if (relogioGps != null || !navigator.geolocation) return;
  relogioGps = navigator.geolocation.watchPosition(chegouPosicao, (e) => {
    if (e.code !== 1) return; // sem sinal por um momento: continua tentando
    gpsNegado = true;
    desligarGps();
    if (nav) dica('Sem localização. Use o botão para passar de passo.');
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
}
function desligarGps() {
  if (relogioGps == null) return;
  navigator.geolocation.clearWatch(relogioGps);
  relogioGps = null;
}

const lerPosicao = () => new Promise((ok, falha) => {
  if (minhaPosicao && relogioGps != null) return ok({ ...minhaPosicao, precisao: precisaoGps });
  if (!navigator.geolocation) return falha(new Error('sem localização'));
  navigator.geolocation.getCurrentPosition(
    (p) => ok({ lat: p.coords.latitude, lon: p.coords.longitude, precisao: p.coords.accuracy }),
    falha, { enableHighAccuracy: true, timeout: 10000 },
  );
});
const SEM_GPS = 'Não consegui saber onde você está. Libere a localização ou digite o endereço.';
$('gps').onclick = async () => {
  estado('Procurando onde você está...');
  try {
    const p = await lerPosicao();
    marcarEu(p);
    jaPreencheu = true;
    definir('de', { nome: ONDE_ESTOU, lat: p.lat, lon: p.lon });
    estado('');
    ligarGps();
    if (p.precisao > 60) dica(`Seu aparelho informou a posição com erro de até ${Math.round(p.precisao)} m. Se o pino estiver errado, segure o dedo no lugar certo do mapa.`, 8000);
  } catch { estado(SEM_GPS, true); }
};
$('botao-eu').onclick = async () => {
  try {
    const p = await lerPosicao();
    marcarEu(p);
    ligarGps();
    mapa?.seguir(p, 16.5, [0, celular.matches && !nav ? -alturas()[folha] / 2 : 0]);
    if (nav) nav.seguindo = true;
  } catch { dica(SEM_GPS); }
};
$('inverter').onclick = () => {
  const { de, para } = pontos;
  const [textoDe, textoPara] = [$('de').value, $('para').value];
  definir('de', para, { mover: false }); definir('para', de, { mover: false });
  if (!para) $('de').value = textoPara;
  if (!de) $('para').value = textoDe;
};

/* ---------- trajetos recentes ---------- */
function mostrarRecentes() {
  const lista = ler('recentes', []);
  $('recentes').replaceChildren(...(lista.length ? [el('h2', null, 'Seus últimos trajetos')] : []), ...lista.map((r) => {
    const b = botao(null, icone('relogio'), el('span', null, r.para.nome, el('small', null, `saindo de ${r.de.nome}`)), icone('adiante'));
    b.onclick = () => { definir('de', r.de, { mover: false }); definir('para', r.para, { mover: false }); buscar(); };
    return b;
  }));
}

/* ---------- buscar rotas ---------- */
async function completar(qual) {
  // sem escolher na lista, usa o primeiro resultado
  const texto = $(qual).value.trim();
  if (pontos[qual] || texto.length < 3) return;
  try {
    const doApp = await procurarPontos(texto);
    const achado = doApp[0] || (await procurar(texto, minhaPosicao || undefined))[0];
    if (achado) definir(qual, achado, { mover: false });
  } catch {}
}

async function buscar() {
  fecharSugestoes();
  await completar('de'); await completar('para');
  // quem sai de "onde estou" sai de onde está agora, não de onde estava
  if (pontos.de?.nome === ONDE_ESTOU) {
    // posição de antena (erro de centenas de metros) põe a saída no lugar errado: espera o GPS firmar
    if (precisaoGps == null || precisaoGps > 80) {
      ligarGps();
      estado('Confirmando onde você está...');
      for (let k = 0; k < 16 && (precisaoGps == null || precisaoGps > 80); k++) await new Promise((ok) => setTimeout(ok, 250));
    }
    if (minhaPosicao) { pontos.de = meuPonto(); desenharPino('de'); }
  }
  const { de, para } = pontos;
  if (!de || !para) return estado('Preencha de onde você sai e para onde vai.', true);
  limparResultados();
  const meu = rodada;
  estado(preparo && !preparo.pronta && preparo.texto ? preparo.texto : 'Calculando as melhores rotas...');
  $('ver').disabled = true;
  dica('');
  try {
    const hora = quandoEscolhido();
    if (hora === false) return estado('Escolha o dia e a hora em que você vai sair.', true);
    calcular(true); calcPasso(1);
    const passo2 = setTimeout(() => calcPasso(2), 900);
    const r = await fetch(`/api/planejar?de=${de.lat},${de.lon}&para=${para.lat},${para.lon}${$('trilhos').checked ? '&trilhos=1' : ''}${hora ? `&quando=${hora}` : ''}`);
    const d = await r.json();
    clearTimeout(passo2);
    if (meu !== rodada) return;
    if (!r.ok) throw new Error(d.erro);
    if (!d.opcoes.length) { calcular(false); enquadrar([de, para], 16); return estado(d.aviso); }
    // viagem agendada: as horas na tela contam a partir do horário escolhido
    const agendada = hora ? new Date(hora).getTime() : null;
    document.body.dataset.agendado = hora ? '1' : '0';
    viagem = { de, para, aviso: d.aviso, peDireto: d.peDireto, agendada, media: d.agendado }; opcoes = d.opcoes; planejadoEm = Date.now(); atualizado = null;
    const novos = [{ de, para }, ...ler('recentes', []).filter((x) => x.de.nome !== de.nome || x.para.nome !== para.nome)];
    guardar('recentes', novos.slice(0, 4)); mostrarRecentes();
    $('resumo-viagem').replaceChildren(el('span', null, para.nome), el('small', null, `saindo de ${de.nome}`));
    $('sugerir-trilhos').hidden = !d.ganhoComTrilhos;
    if (d.ganhoComTrilhos) $('sugerir-trilhos').replaceChildren(icone('metro'), el('span', null, `Com metrô e trem você chega cerca de ${duracao(d.ganhoComTrilhos)} antes`), el('b', null, 'Ver'));
    calcPasso(3);
    estado(d.aviso || '');
    // espera os ônibus ao vivo (até 7 s) antes de mostrar: assim a lista não fica trocando de ordem
    await Promise.race([atualizar(meu), new Promise((ok) => setTimeout(ok, 7000))]);
    if (meu !== rodada) return;
    calcular(false);
    viagem.ordem = ordenar(opcoes, dadosDe, modo).map((x) => x.i); viagem.ordemModo = modo;
    if (tela === 'inicio') ir('rotas'); else desenhar(true);
  } catch (e) {
    if (meu === rodada) estado(e.message === 'Failed to fetch' ? 'Sem conexão. Confira a internet e tente de novo.' : e.message, true);
  } finally { $('ver').disabled = false; if (meu === rodada) calcular(false); }
}

/** Janela "Calculando a melhor rota", com as etapas marcadas conforme andam */
function calcular(ligar) {
  $('calculando').hidden = !ligar;
  if (ligar) for (const li of $('calculando').querySelectorAll('li')) li.className = '';
}
function calcPasso(n) {
  for (const li of $('calculando').querySelectorAll('li')) {
    const k = Number(li.dataset.passo);
    li.className = k < n ? 'feito' : k === n ? 'agora' : '';
  }
}
$('busca').onsubmit = (e) => { e.preventDefault(); document.activeElement.blur(); buscar(); };
$('sugerir-trilhos').onclick = () => { $('trilhos').checked = true; guardar('trilhos', true); buscar(); };

/* ---------- tempo real ---------- */
const chave = (t) => (t.operadora === 'emtu' ? `E~${t.padrao}~${t.embarque.id}~${t.codigo}` : `${t.linha}~${t.sentido}~${t.embarque.id}`);

/** Quem usa não precisa saber de qual serviço veio o erro; o código ajuda a descobrir o motivo */
function semNomes(erro) {
  console.warn(erro);
  if (/timeout|aborted|demorou/i.test(erro)) return 'O ônibus ao vivo demorou a responder. Tentando de novo em instantes.';
  if (/^Carregando/.test(erro)) return `${erro}.`;
  if (/failed to fetch|network|sem conexão/i.test(erro)) return 'Sem conexão. Tentando de novo em instantes.';
  if (!/APILIB|SPTrans|autenticar/i.test(erro)) return `${erro.replace(/\.$/, '')}.`;
  const codigo = /HTTP (\d+)/.exec(erro)?.[1];
  return `Ônibus ao vivo indisponível agora${codigo ? ` (código ${codigo})` : ''}.`;
}

/** GPS quando há; na EMTU, sem GPS, entra o horário programado */
const saida = () => viagem?.agendada || Date.now();

/* ---------- agendar a saída ---------- */
const doisDigitos = (n) => String(n).padStart(2, '0');
const paraCampo = (d) => `${d.getFullYear()}-${doisDigitos(d.getMonth() + 1)}-${doisDigitos(d.getDate())}T${doisDigitos(d.getHours())}:${doisDigitos(d.getMinutes())}`;
/** null = agora; false = escolheu agendar mas não preencheu; senão "AAAA-MM-DDTHH:mm" */
function quandoEscolhido() {
  if ($('quando-modo').value !== 'depois') return null;
  return $('quando').value || false;
}
$('quando-modo').onchange = () => {
  const depois = $('quando-modo').value === 'depois';
  $('quando').hidden = !depois;
  if (depois) {
    const agora = new Date(), maximo = new Date(Date.now() + 7 * 86400000);
    $('quando').min = paraCampo(agora); $('quando').max = paraCampo(maximo);
    if (!$('quando').value) $('quando').value = paraCampo(new Date(Date.now() + 3600000));
  }
  if (viagem) limparResultados();
};
$('quando').onchange = () => { if (viagem) limparResultados(); };

function dadosDe(t) {
  if (t.modo !== 'onibus') return undefined;
  const vivo = vivos.get(chave(t));
  if (vivo?.chegadas.length || !t.programados) return vivo;
  const base = viagem?.agendada || planejadoEm;
  const passou = viagem?.agendada ? 0 : (Date.now() - planejadoEm) / 60000;
  const chegadas = t.programados.map((m) => ({ minutos: Math.round(m - passou), horario: relogio(base + m * 60000), fonte: 'programado' }))
    .filter((c) => c.minutos >= 0);
  return { veiculos: vivo?.veiculos || [], chegadas, lotacao: vivo?.lotacao };
}

async function atualizar(meu) {
  clearTimeout(timer);
  if (meu !== rodada || !opcoes.length) return;
  // agendada: não há ônibus ao vivo para um horário que ainda não chegou
  if (viagem.agendada) {
    desenhar();
    const quando = new Date(viagem.agendada).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const m = viagem.media;
    estado(`Saindo ${quando}. Horários pela tabela${m ? m.fonte === 'tomtom' ? ' e trânsito típico desse horário' : ' e trânsito médio estimado para o horário' : ''}: é uma previsão.${m && m.fator >= 1.15 ? ' Horário de pico, o ônibus tende a demorar mais.' : ''}`);
    return;
  }
  const daEscolhida = [escolhida, vigia?.i].filter((i) => i != null).flatMap((i) => opcoes[i].trechos);
  // a rota escolhida vai primeiro, para nunca ficar de fora do limite
  const trechos = [...daEscolhida, ...opcoes.map((o) => o.trechos[0])].filter((t) => t.modo === 'onibus');
  const chaves = [...new Set(trechos.map(chave))].slice(0, 16);
  let falhaSp = null, falhaEmtu = null, semToken = false;
  try {
    if (chaves.length) {
      const r = await fetch('/api/aovivo?' + chaves.map((c) => 'i=' + encodeURIComponent(c)).join('&'));
      const d = await r.json();
      if (meu !== rodada) return;
      if (!r.ok) throw new Error(d.erro);
      semToken = Boolean(d.semToken);
      for (const x of d.itens) {
        if (x.erro) { if (x.operadora === 'emtu') falhaEmtu = x.erro; else falhaSp = x.erro; } else vivos.set(x.chave, x);
      }
    }
    atualizado = new Date();
  } catch (e) { falhaSp = e.message === 'Failed to fetch' ? 'Sem conexão' : e.message; }
  if (meu !== rodada) return;
  desenhar();
  const temSp = trechos.some((t) => t.operadora === 'sptrans');
  const hora = atualizado?.toLocaleTimeString('pt-BR');
  const partes = [];
  if (viagem.aviso) partes.push(viagem.aviso);
  if (falhaSp) partes.push(`${semNomes(falhaSp)}${hora ? ` Dados de ${hora}.` : ''}`);
  if (falhaEmtu) partes.push('Sem o GPS dos metropolitanos agora: vale o horário programado.');
  if (semToken && temSp) partes.push('Rastreamento da capital desligado: mostrando o intervalo da tabela.');
  if (!partes.length) partes.push(`Ao vivo. Atualizado às ${hora}.`);
  estado(partes.join(' '), Boolean(falhaSp) && !/^Carregando/.test(falhaSp));
  checarVigia();
  timer = setTimeout(() => { if (!document.hidden || nav || vigia) atualizar(meu); }, 15000);
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) {
    if (!nav && !vigia) desligarGps(); // poupa a bateria
    return;
  }
  if (!gpsNegado) ligarGps();
  if (opcoes.length) atualizar(rodada);
  if (nav) { try { nav.tela = await navigator.wakeLock?.request('screen'); } catch {} }
});

/* ---------- caminhada pelas ruas ---------- */
function pernas(opcao) {
  const lista = opcao.trechos.map((t, n) => ({ n, de: n ? opcao.trechos[n - 1].desembarque : viagem.de, para: t.embarque }));
  lista.push({ n: 'fim', de: opcao.trechos.at(-1).desembarque, para: viagem.para });
  return lista.map((p) => ({ ...p, id: [p.de.lat, p.de.lon, p.para.lat, p.para.lon].join() }));
}

async function medirCaminhada(meu, i) {
  const opcao = opcoes[i];
  if (!opcao || opcao.medida) return;
  opcao.medida = true;
  for (const perna of pernas(opcao)) {
    const antes = perna.n === 'fim' ? opcao.peFim : opcao.trechos[perna.n].peAntes;
    if (!antes) continue;
    if (!caminhos.has(perna.id)) {
      try {
        const r = await fetch(`/api/caminho?de=${perna.de.lat},${perna.de.lon}&para=${perna.para.lat},${perna.para.lon}`);
        if (!r.ok) continue; // fica a linha reta e o tempo aproximado
        if (caminhos.size > 200) caminhos.clear();
        caminhos.set(perna.id, await r.json());
      } catch { continue; }
    }
    if (meu !== rodada) return;
    const minutos = Math.round(caminhos.get(perna.id).metros / 80), dif = minutos - antes;
    if (perna.n === 'fim') opcao.peFim = minutos; else opcao.trechos[perna.n].peAntes = minutos;
    if (perna.n === 0) opcao.peInicio = minutos; else if (perna.n !== 'fim') opcao.peTroca += dif;
    opcao.pe += dif; opcao.total += dif; opcao.custo += dif;
    desenhar();
  }
}

/* ---------- cartões das rotas ---------- */
function esperaTexto(t, pegavel) {
  if (t.modo !== 'onibus') return { principal: t.intervalo != null ? `a cada ${t.intervalo} min` : 'fechado agora' };
  if (pegavel) {
    const quando = pegavel.minutos <= 0 ? 'agora' : `em ${pegavel.minutos} min`;
    if (pegavel.fonte === 'sptrans') return { principal: `Passa ${quando}`, fonte: 'ao vivo', vivo: true };
    if (pegavel.fonte === 'estimativa') return { principal: `Passa ${quando}`, fonte: 'pelo GPS', vivo: true };
    return { principal: `Passa ${quando}`, fonte: `programado ${pegavel.horario}` };
  }
  if (t.intervalo != null) return { principal: `A cada ${t.intervalo} min`, fonte: 'pela tabela' };
  return { principal: 'Sem ônibus neste horário' };
}

function blocoEspera(t, pegavel) {
  const x = esperaTexto(t, pegavel);
  return el('span', `espera${x.vivo ? ' vivo' : ''}`, x.vivo && icone('aoVivo'), el('b', null, x.principal), x.fonte && el('small', null, x.fonte));
}

/** Sequência da rota: andar, linha, linha... */
function sequencia(opcao) {
  const s = el('div', 'sequencia');
  const pe = (min) => { if (min > 0) s.append(el('span', 'andar', icone('pe'), String(min)), icone('adiante', 'sep')); };
  opcao.trechos.forEach((t, n) => {
    pe(t.peAntes);
    s.append(selo(t));
    if (n < opcao.trechos.length - 1) s.append(icone('adiante', 'sep'));
  });
  if (opcao.peFim > 0) s.append(icone('adiante', 'sep'), el('span', 'andar', icone('pe'), String(opcao.peFim)));
  return s;
}

function avisosDaRota(opcao) {
  const todos = opcao.trechos.flatMap((t) => t.alertas || []);
  const out = el('div', 'etiquetas');
  if (opcao.atraso > 0) out.append(el('span', 'etiqueta ruim', icone('transito'), `Trânsito: +${opcao.atraso} min`));
  const cheio = opcao.trechos.find((t) => vivos.get(chave(t))?.lotacao?.nivel === 'lotado');
  if (cheio) out.append(el('span', 'etiqueta ruim', icone('lotado'), `${cheio.codigo} lotado agora`));
  for (const tipo of new Set(todos.map((a) => a.tipo))) {
    if (tipo !== 'engarrafado' || !opcao.atraso) out.append(el('span', 'etiqueta', icone(tipo), AVISOS[tipo] || AVISOS.aviso));
  }
  return out.childNodes.length ? out : null;
}

function cartao({ opcao, i, pegavel, total }, marcas) {
  const t = opcao.trechos[0];
  const c = botao(`cartao${i === escolhida ? ' sel' : ''}${opcao.parada && !pegavel ? ' parada' : ''}`);
  c.dataset.foco = `cartao-${i}`;
  const tempo = el('span', 'tempo', el('b', null, duracao(total)), el('small', null, `chega ${relogio(saida() + total * 60000)}`));
  c.append(
    marcas.length ? el('span', 'marcas', ...marcas.map((m) => el('span', null, m))) : '',
    el('div', 'linha1', sequencia(opcao), opcao.parada && !pegavel ? el('span', 'tempo', el('small', null, 'fora do horário')) : tempo),
    el('div', 'linha2', blocoEspera(t, pegavel), el('span', 'onde', icone('ponto'), curtoParada(t.embarque))),
    el('div', 'resumo-cartao',
      el('span', null, icone('pe'), `${opcao.pe} min a pé`),
      el('span', null, icone('onibus'), `${opcao.trechos.reduce((n, x) => n + x.minutosViagem, 0)} min no ônibus`),
      el('span', null, icone('troca'), opcao.trocas ? `${opcao.trocas} ${opcao.trocas > 1 ? 'trocas' : 'troca'}` : 'sem troca')),
    avisosDaRota(opcao) || '',
  );
  c.onclick = () => abrirOpcao(i);
  return c;
}
function abrirOpcao(i) {
  escolhida = i;
  ir('detalhe');
  marcarVigia(); marcarSalva();
  medirCaminhada(rodada, i);
  atualizar(rodada);
}

/* ---------- detalhe da rota ---------- */
const abertas = new Set();
function detalhe(opcao, info) {
  const lista = el('ol', 'viagem');
  const passo = (classe, ...filhos) => { const li = el('li', classe, ...filhos); lista.append(li); return li; };
  passo('no inicio', el('strong', null, viagem.de.nome), el('span', null, 'Saída'));
  opcao.trechos.forEach((t, n) => {
    if (t.peAntes > 0) passo('pe', icone('pe'), el('span', null, `Ande ${t.peAntes} min até o ponto`));
    passo('no', el('strong', null, nomeParada(t.embarque)), el('span', null, n ? 'Troque aqui' : 'Pegue o ônibus aqui'), botaoRua(t.embarque));

    const dados = dadosDe(t);
    const pegavel = n === 0 ? info.pegavel : dados?.chegadas?.[0] || null;
    const topo = t.modo === 'onibus'
      ? botao('bloco-linha ver-linha', selo(t), el('span', 'sentido', `sentido ${t.destino}`, el('small', null, 'Horários e ônibus no mapa')), icone('adiante'))
      : el('div', 'bloco-linha', selo(t), el('span', 'sentido', `sentido ${t.destino}`));
    if (t.modo === 'onibus') {
      topo.dataset.foco = `linha-${n}`;
      topo.onclick = () => abrirLinha({ r: t.linha, d: t.sentido, p: t.padrao, parada: t.embarque.id });
    }
    const bloco = el('div', 'bloco', topo, blocoEspera(t, pegavel));
    const proximos = (dados?.chegadas || []).filter((x) => x !== pegavel && (n || x.minutos + 1 >= opcao.peInicio)).slice(0, 3);
    if (proximos.length) bloco.append(el('p', 'depois', `Depois: ${proximos.map((x) => `${x.minutos} min`).join(', ')}`));
    if (!n && pegavel && pegavel.minutos <= opcao.peInicio + 1) bloco.append(el('p', 'urgente', 'Saia agora para pegar este ônibus'));
    if (!n && info.perdidos) bloco.append(el('p', 'urgente', `${info.perdidos === 1 ? '1 ônibus passa' : `${info.perdidos} ônibus passam`} antes de você chegar no ponto (são ${opcao.peInicio} min a pé). Por isso o tempo acima é do próximo que dá para pegar.`));
    if (t.atraso > 0) bloco.append(el('p', 'urgente', `Trânsito neste trecho: pode atrasar ${t.atraso} min`));
    if (t.modo === 'onibus') bloco.append(blocoLotacao(t.linha, t.sentido, dados?.lotacao));
    for (const a of t.alertas || []) {
      const b = botao('alerta-rota', icone(a.tipo), `${AVISOS[a.tipo] || AVISOS.aviso} no caminho`, el('small', null, a.fonte === 'pessoas' ? 'avisado por usuários' : 'informado agora'));
      b.onclick = () => { if (celular.matches) porFolha('baixa'); enquadrar([a], 16.5); };
      bloco.append(b);
    }
    const k = `${escolhida}-${n}`, aberta = abertas.has(k);
    const ver = botao(`ver-paradas${aberta ? ' aberta' : ''}`, `${t.paradas} ${t.paradas === 1 ? 'parada' : 'paradas'}, cerca de ${t.minutosViagem} min`, icone('seta'));
    ver.dataset.foco = `paradas-${k}`;
    ver.setAttribute('aria-expanded', String(aberta));
    ver.onclick = () => { if (aberta) abertas.delete(k); else abertas.add(k); desenhar(); };
    bloco.append(ver);
    if (aberta) {
      bloco.append(el('ol', 'paradas', ...t.lista.slice(1, -1).map((p) => {
        const b = botao(null, nomeParada(p));
        b.onclick = () => { if (celular.matches) porFolha('baixa'); enquadrar([p], 17); };
        return el('li', null, b);
      })));
    }
    const li = passo('onibus-trecho', bloco);
    li.style.setProperty('--cor', corDaLinha(t));
    passo('no', el('strong', null, nomeParada(t.desembarque)), el('span', null, 'Desça aqui'), botaoRua(t.desembarque));
  });
  if (opcao.peFim > 0) passo('pe', icone('pe'), el('span', null, `Ande ${opcao.peFim} min até o destino`));
  passo('no fim', el('strong', null, viagem.para.nome), el('span', null, 'Chegada'));
  return lista;
}

/* ---------- desenhar a tela e o mapa ---------- */
function desenhar(mover = false) {
  // nas telas de linha o mapa é delas
  if (tela === 'linha' || tela === 'ponto') return marcarBotaoRota();
  if (!viagem || !opcoes.length || tela === 'linhas') { limparDesenho(); areaRota = []; return marcarBotaoRota(); }
  let itens = ordenar(opcoes, dadosDe, modo);
  // depois de mostrar, a ordem não muda sozinha a cada atualização (só se a pessoa trocar o critério)
  if (viagem.ordem && viagem.ordemModo === modo) {
    const pos = new Map(viagem.ordem.map((i, k) => [i, k]));
    itens = [...itens].sort((a, b) => (pos.get(a.i) ?? 99) - (pos.get(b.i) ?? 99));
  } else if (viagem.ordem) { viagem.ordem = itens.map((x) => x.i); viagem.ordemModo = modo; }
  const foco = document.activeElement?.dataset?.foco;
  const naLista = tela === 'rotas' || tela === 'inicio';
  const mostrada = naLista || escolhida == null ? itens[0].i : escolhida;

  const rapida = Math.min(...itens.map((x) => x.total)), menosPe = Math.min(...opcoes.map((o) => o.pe));
  // só monta o que está na tela
  if (naLista) {
    const cartoes = itens.map((x, n) => {
      const marcas = [];
      if (!x.opcao.parada) {
        if (n === 0 && modo === 'melhor') marcas.push('Melhor rota');
        if (x.total === rapida) marcas.push('Mais rápida');
        else if (x.opcao.pe === menosPe) marcas.push('Menos a pé');
      }
      return cartao(x, marcas.slice(0, 2));
    });
    // trajeto curto: às vezes andando chega antes de esperar o ônibus
    const pe = viagem.peDireto;
    if (pe && pe <= 30 && pe <= rapida + 5) {
      if (pe < rapida) cartoes.unshift(cartaoPe(pe, true)); else cartoes.push(cartaoPe(pe, false));
    }
    $('lista').replaceChildren(...cartoes);
  }

  if (!naLista && escolhida != null) {
    const opcao = opcoes[escolhida], info = resumo(opcao, dadosDe(opcao.trechos[0]));
    $('detalhe-topo').replaceChildren(el('b', null, duracao(info.total)), el('small', null, `chega ${relogio(saida() + info.total * 60000)}`));
    $('detalhe').replaceChildren(detalhe(opcao, info));
  }
  // a atualização automática não pode tirar o foco de quem usa o teclado
  if (foco) document.querySelector(`[data-foco="${foco}"]`)?.focus({ preventScroll: true });
  desenharMapa(mostrada, mover && !nav);
  marcarBotaoRota();
  if (nav) desenharPasso();
}

let marcas = [], marcasOnibus = [], desenhoAtual = '';
function limparDesenho() {
  mapa?.rota([], []);
  for (const m of [...marcas, ...marcasOnibus]) m.remove();
  marcas = []; marcasOnibus = []; desenhoAtual = '';
}

function desenharMapa(i, mover) {
  const opcao = opcoes[i];
  if (!mapa || !opcao) return;
  // a rota e os rótulos só mudam quando muda a opção, o caminho a pé ou a camada de pontos
  const assinatura = [rodada, i, verPontos, ...pernas(opcao).map((p) => caminhos.has(p.id))].join('|');
  const refazer = assinatura !== desenhoAtual;
  if (refazer) { limparDesenho(); desenhoAtual = assinatura; }
  for (const m of marcasOnibus) m.remove();
  marcasOnibus = [];
  const linhas = [], paradas = [], area = [viagem.de, viagem.para];
  for (const perna of pernas(opcao)) {
    const antes = perna.n === 'fim' ? opcao.peFim : opcao.trechos[perna.n].peAntes;
    if (antes) linhas.push({ tipo: 'pe', pontos: caminhos.get(perna.id)?.pontos || [[perna.de.lat, perna.de.lon], [perna.para.lat, perna.para.lon]] });
  }
  opcao.trechos.forEach((t, n) => {
    const cor = corDaLinha(t);
    linhas.push({ tipo: 'onibus', cor, pontos: t.tracado });
    area.push(...t.tracado.map(([lat, lon]) => ({ lat, lon })));
    t.lista.forEach((p, k) => {
      const ponta = k === 0 || k === t.lista.length - 1;
      if (ponta || verPontos) paradas.push({ ...p, cor, ponta });
    });
    for (const [p, texto] of [[t.embarque, n ? `Pegue ${t.codigo}` : 'Embarque'], [t.desembarque, n < opcao.trechos.length - 1 ? 'Troque' : 'Desça']]) {
      if (!refazer || (n && p === t.embarque && !t.peAntes)) continue;
      marcas.push(mapa.marcador(el('div', 'rotulo-parada', texto), p, { anchor: 'bottom', offset: [0, -10] }));
    }
    const dados = dadosDe(t);
    if (!dados) return;
    const proximo = dados.chegadas.find((c) => c.prefixo && c.minutos + 1 >= (n ? 0 : opcao.peInicio))?.prefixo;
    // o ônibus que você vai pegar entra no enquadramento, se já estiver perto (longe, afastaria demais o mapa)
    const vindo = !n && dados.veiculos.find((v) => v.prefixo === proximo);
    if (vindo && Math.hypot(vindo.lat - t.embarque.lat, vindo.lon - t.embarque.lon) < 0.012) area.push(vindo);
    // poucos carros no mapa: os que têm previsão primeiro
    const previstos = new Set(dados.chegadas.map((c) => c.prefixo));
    // só quem ainda vem para o seu ponto (o servidor já tirou quem está fora do trajeto)
    // quem vem para o seu ponto: com os minutos e a bolinha verde; os outros, em cinza, só mostram onde estão
    const vem = dados.veiculos.filter((v) => v.vindo !== false).sort((a, b) => previstos.has(b.prefixo) - previstos.has(a.prefixo)).slice(0, 5);
    const passaram = dados.veiculos.filter((v) => v.vindo === false).slice(0, 3);
    for (const bus of [...vem, ...passaram]) {
      const eta = bus.vindo !== false && dados.chegadas.find((c) => c.prefixo === bus.prefixo);
      // no primeiro ônibus: chega antes de você conseguir andar até o ponto?
      const naoDa = eta && !n && eta.minutos + 1 < opcao.peInicio;
      const marca = el('div', `onibus${bus.prefixo === proximo ? ' proximo' : ''}${eta ? (naoDa ? ' nao-da' : ' chegando') : ' so-posicao'}`, icone('onibus'),
        eta && !naoDa && el('i', 'pisca'), eta && el('span', null, naoDa ? `${eta.minutos} min · não dá tempo` : eta.minutos <= 0 ? 'agora' : `${eta.minutos} min`));
      marca.title = `${t.codigo}, carro ${bus.prefixo}${eta ? `, chega no seu ponto em ${eta.minutos} min${naoDa ? `, antes de você chegar lá (${opcao.peInicio} min a pé)` : ''}` : bus.vindo === false ? ', já passou do seu ponto' : ''}${bus.acessivel ? ', com acesso para cadeira de rodas' : ''}`;
      marca.style.zIndex = bus.prefixo === proximo ? '3' : '2';
      marca.onclick = () => {
        if (nav) return mapa.balao(bus, el('div', 'balao-carro', el('b', null, `${t.codigo}, carro ${bus.prefixo}`), el('small', null, marca.title)));
        abrirLinha({ r: t.linha, d: t.sentido, p: t.padrao, parada: t.embarque.id, foco: bus.prefixo });
      };
      marcasOnibus.push(mapa.marcador(marca, bus));
    }
  });
  if (refazer) mapa.rota(linhas, paradas);
  if (!opcao.medida) medirCaminhada(rodada, i);
  areaRota = area;
  if (mover) enquadrar(area, 17);
}

for (const b of document.querySelectorAll('#ordem button')) {
  b.onclick = () => {
    modo = b.dataset.ordem;
    for (const x of document.querySelectorAll('#ordem button')) x.setAttribute('aria-pressed', String(x === b));
    desenhar(true);
  };
}

/* ---------- acompanhar a viagem ---------- */
async function iniciar() {
  if (escolhida == null) return;
  const opcao = opcoes[escolhida];
  desligarVigia(); // a viagem acompanhada já avisa sozinha
  dica('');
  nav = { opcao, lista: passos(opcao, viagem.para), i: 0, seguindo: true, tela: null, vibrou: null, feitos: new Set(), rastro: minhaPosicao ? [minhaPosicao] : [], volta: null };
  // saindo de "onde estou", o pino da saída some: quem marca você é a bolinha azul, que anda junto
  if (viagem.de.nome === ONDE_ESTOU) { pinos.de?.remove(); delete pinos.de; }
  $('navegacao').hidden = false;
  history.pushState({ tela: 'navegando' }, '');
  tela = 'navegando';
  document.body.dataset.tela = 'navegando';
  desenharMapa(escolhida, false);
  desenharPasso();
  ligarGps();
  pedirAvisos();
  try { nav.tela = await navigator.wakeLock?.request('screen'); } catch {}
  app()?.manterTelaLigada(true);
  mapa?.seguir(minhaPosicao || viagem.de, 16.5);
}

function posicaoNova(p, precisao) {
  // guarda o caminho andado (só posições boas, a cada 5 m ou mais)
  const ultimo = nav.rastro.at(-1);
  if ((precisao == null || precisao <= 60) && (!ultimo || longe(ultimo, p) >= 5)) {
    nav.rastro.push(p);
    if (nav.rastro.length > 3000) nav.rastro.splice(0, 1000);
    mapa?.rastro(nav.rastro);
  }
  const i = avancar(nav.lista, nav.i, nav.opcao, p, precisao);
  const mudou = i !== nav.i;
  if (mudou) { nav.i = i; navigator.vibrate?.(200); }
  desenharPasso();
  if (mudou && (document.hidden || nav.lista[i].tipo === 'chegou')) notificar('passo', $('nav-titulo').textContent, $('nav-sub').textContent);
  if (nav.seguindo) mapa?.seguir(p, Math.max(15.5, mapa.mapa.getZoom()));
}

/** O que dá para dizer agora do ônibus que a pessoa espera */
function textoAoVivo(t, dados) {
  const vivo = dados?.chegadas?.find((c) => c.fonte === 'sptrans' || c.fonte === 'estimativa');
  if (vivo) {
    const quando = vivo.minutos <= 0 ? 'chegando agora' : `chega em ${vivo.minutos} min`;
    const depois = dados.chegadas.filter((c) => c !== vivo && (c.fonte === 'sptrans' || c.fonte === 'estimativa')).slice(0, 1).map((c) => `, o próximo em ${c.minutos} min`).join('');
    return `🟢 Ao vivo: ${quando} (carro ${vivo.prefixo})${depois}`;
  }
  const rodando = dados?.veiculos?.filter((v) => v.vindo !== false).length || 0;
  const programado = dados?.chegadas?.[0];
  if (programado) return `Pela tabela: passa em ${programado.minutos} min${rodando ? `. ${rodando} no trajeto` : ', sem ônibus ao vivo'}`;
  if (rodando) return `${rodando} ${rodando === 1 ? 'ônibus no trajeto' : 'ônibus no trajeto'}, ainda sem previsão. ${t.intervalo != null ? `Sai a cada ${t.intervalo} min` : ''}`.trim();
  return `Sem ônibus ao vivo agora. ${t.intervalo != null ? `Pela tabela, a cada ${t.intervalo} min` : 'Fora do horário da tabela'}`;
}

function desenharPasso() {
  const passo = nav.lista[nav.i], opcao = nav.opcao;
  const t = opcao.trechos[passo.n] || opcao.trechos.at(-1);
  let nomeIcone = 'pe', titulo = '', sub = '', acao = 'Próximo passo';
  if (passo.tipo === 'andar') {
    titulo = passo.fim ? 'Ande até o destino' : 'Ande até o ponto';
    sub = passo.fim ? viagem.para.nome : `${nomeParada(t.embarque)}. Linha ${t.codigo}`;
    acao = passo.fim ? 'Cheguei' : 'Estou no ponto';
  } else if (passo.tipo === 'esperar') {
    const dados = dadosDe(t);
    nomeIcone = iconeDoModo(t);
    titulo = `Pegue ${t.codigo} sentido ${t.destino}`;
    sub = textoAoVivo(t, dados);
    acao = 'Já entrei';
    for (const a of avisosDeEspera(dados?.chegadas?.[0], 0, t.codigo, nomeParada(t.embarque), nav.feitos)) notificar('onibus', a.titulo, a.texto);
  } else if (passo.tipo === 'viajar') {
    nomeIcone = iconeDoModo(t);
    const r = minhaPosicao ? restantes(t, minhaPosicao) : null;
    if (r && r.fora < 150) {
      titulo = r.quantas <= 1 ? 'Desça na próxima parada' : `Faltam ${r.quantas} paradas`;
      sub = r.quantas <= 1 ? nomeParada(t.desembarque) : `Desça em ${nomeParada(t.desembarque)}`;
      if (r.quantas <= 1 && nav.vibrou !== passo.n) { nav.vibrou = passo.n; notificar('descer', 'Desça na próxima parada', nomeParada(t.desembarque)); }
    } else {
      titulo = `Desça em ${nomeParada(t.desembarque)}`;
      sub = `${t.paradas} paradas, cerca de ${t.minutosViagem} min`;
    }
    acao = 'Já desci';
  } else {
    nomeIcone = 'certo';
    titulo = 'Você chegou';
    sub = viagem.para.nome;
    acao = 'Concluir';
  }
  // esperando ou dentro do ônibus: dá para avisar se está lotado
  const comOnibus = (passo.tipo === 'esperar' || passo.tipo === 'viajar') && t.modo === 'onibus';
  $('nav-lotacao').hidden = !comOnibus;
  if (comOnibus) { $('nav-lotacao').dataset.linha = t.linha; $('nav-lotacao').dataset.sentido = t.sentido; }
  $('nav-icone').replaceChildren(icone(nomeIcone));
  $('nav-titulo').textContent = titulo;
  $('nav-sub').textContent = sub;
  $('nav-proximo').textContent = acao;
  const info = resumo(opcao, dadosDe(opcao.trechos[0]));
  $('nav-chegada').textContent = passo.tipo === 'chegou' ? 'Boa viagem concluída' : `Chega por volta de ${relogio(Date.now() + info.total * 60000)}`;
  $('nav-passo').textContent = `Passo ${nav.i + 1} de ${nav.lista.length}`;
}

function encerrar(voltarHistorico = true) {
  if (!nav) return;
  nav.tela?.release().catch(() => {});
  app()?.manterTelaLigada(false);
  clearTimeout(nav.volta);
  nav = null;
  mapa?.rastro([]);
  desenharPino('de');
  $('navegacao').hidden = true;
  if (voltarHistorico) history.back();
}
$('iniciar').onclick = iniciar;
for (const b of document.querySelectorAll('#nav-lotacao [data-nivel]')) {
  b.onclick = () => avisarLotacao($('nav-lotacao').dataset.linha, Number($('nav-lotacao').dataset.sentido), b.dataset.nivel);
}
$('nav-sair').onclick = () => encerrar();
$('nav-proximo').onclick = () => {
  if (nav.i >= nav.lista.length - 1) return encerrar();
  nav.i++;
  desenharPasso();
};

/* ---------- me avise quando o ônibus estiver chegando ---------- */
function marcarVigia() {
  const ligado = vigia != null && vigia.i === escolhida;
  $('vigiar').setAttribute('aria-pressed', String(ligado));
  $('vigiar').querySelector('b').textContent = ligado ? 'Aviso ligado' : 'Me avise';
}
function desligarVigia() { vigia = null; marcarVigia(); }
function checarVigia() {
  if (!vigia || !opcoes[vigia.i]) return;
  const opcao = opcoes[vigia.i], t = opcao.trechos[0];
  const { pegavel } = resumo(opcao, dadosDe(t));
  for (const a of avisosDeEspera(pegavel, opcao.peInicio, t.codigo, nomeParada(t.embarque), vigia.feitos)) {
    notificar('onibus', a.titulo, a.texto);
    dica(`${a.titulo}. ${a.texto}`, 12000);
  }
}
$('vigiar').onclick = async () => {
  if (vigia?.i === escolhida) { desligarVigia(); return dica('Aviso desligado.'); }
  const t = opcoes[escolhida].trechos[0];
  if (t.modo !== 'onibus' || !dadosDe(t)?.chegadas.length) return dica('Ainda não há previsão de chegada para este ônibus, então não dá para avisar.', 7000);
  const permissao = await pedirAvisos();
  vigia = { i: escolhida, feitos: new Set() };
  marcarVigia();
  dica(permissao === 'nao'
    ? 'Aviso ligado. As notificações estão bloqueadas, então ele aparece só na tela.'
    : 'Aviso ligado. Deixe o app aberto ou em segundo plano.', 8000);
  checarVigia();
};
$('enviar-rota').onclick = async () => {
  const recado = await compartilhar(`Como chegar de ônibus: ${viagem.para.nome}`, montarLink(location.href, viagem.de, viagem.para));
  if (recado) dica(recado, 8000);
};

/* ---------- foto da rua (Street View, fora do app: não pesa e não precisa de chave) ---------- */
function botaoRua(p) {
  const b = botao('ver-rua', icone('rua'), 'Ver a rua');
  b.onclick = () => abrirFora(`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`);
  return b;
}

/* ---------- rotas salvas ---------- */
const curto = (p) => ({ nome: p.nome, lat: p.lat, lon: p.lon });
const idRota = (r) => [r.de ? `${r.de.lat},${r.de.lon}` : 'aqui', `${r.para.lat},${r.para.lon}`, r.linhas.join('+')].join('|');
function rotaAtual() {
  if (!viagem || escolhida == null) return null;
  return {
    de: viagem.de.nome === ONDE_ESTOU ? null : curto(viagem.de), para: curto(viagem.para),
    linhas: opcoes[escolhida].trechos.map((t) => t.codigo),
  };
}
function marcarSalva() {
  const atual = rotaAtual();
  const salva = Boolean(atual) && ler('salvas', []).some((r) => idRota(r) === idRota(atual));
  $('salvar').setAttribute('aria-pressed', String(salva));
  $('salvar').querySelector('b').textContent = salva ? 'Salva' : 'Salvar';
}
$('salvar').onclick = () => {
  const atual = rotaAtual();
  if (!atual) return;
  const outras = ler('salvas', []).filter((r) => idRota(r) !== idRota(atual));
  const tinha = outras.length < ler('salvas', []).length;
  guardar('salvas', tinha ? outras : [atual, ...outras].slice(0, 20));
  marcarSalva(); mostrarSalvas();
  dica(tinha ? 'Rota tirada das salvas.' : 'Rota salva. Ela aparece na tela inicial.');
};
async function abrirSalva(r) {
  let de = r.de;
  if (!de) {
    try {
      const p = minhaPosicao || await lerPosicao();
      de = { nome: ONDE_ESTOU, lat: p.lat, lon: p.lon };
    } catch { return dica('Preciso da sua localização para sair de onde você está.', 7000); }
  }
  definir('de', de, { mover: false }); definir('para', r.para, { mover: false });
  await buscar();
  const i = opcoes.findIndex((o) => o.trechos.map((t) => t.codigo).join('+') === r.linhas.join('+'));
  if (i >= 0) abrirOpcao(i);
  else if (opcoes.length) dica('Essa combinação de ônibus não aparece agora. Veja as outras opções.', 7000);
}
function mostrarSalvas() {
  const lista = ler('salvas', []);
  $('salvas').replaceChildren(...(lista.length ? [el('h2', null, 'Rotas salvas')] : []), ...lista.map((r) => {
    const abrir = botao('salva', icone('salvar'), el('span', null, r.para.nome,
      el('small', null, `${r.linhas.join(' → ')}, saindo de ${r.de ? r.de.nome : 'onde você estiver'}`)));
    abrir.onclick = () => abrirSalva(r);
    const tirar = botao('tirar', icone('fechar'));
    tirar.setAttribute('aria-label', `Apagar a rota para ${r.para.nome}`);
    tirar.onclick = () => { guardar('salvas', ler('salvas', []).filter((x) => idRota(x) !== idRota(r))); mostrarSalvas(); };
    return el('div', 'favorito', abrir, tirar);
  }));
}

/* ---------- uma linha: horários, duração e os carros no mapa ---------- */
let aberta = null; // a linha na tela
let pedidoLinha = 0;
function abrirLinha(alvo) {
  history.pushState({ tela: 'linha', linha: alvo }, '');
  mostrar('linha');
  carregarLinha(alvo);
}
function fecharLinha() {
  pedidoLinha++;
  if (!aberta) return;
  clearTimeout(aberta.timer);
  for (const m of aberta.marcas.values()) m.remove();
  aberta.proxima?.remove();
  aberta = null;
  limparDesenho();
  areaRota = [];
}
const consultaLinha = (a) => `r=${encodeURIComponent(a.r)}&d=${a.d}&p=${a.p ?? -1}`;

async function carregarLinha(alvo) {
  fecharLinha();
  const meu = ++pedidoLinha;
  $('linha-topo').replaceChildren(); $('linha').replaceChildren();
  $('status-linha').textContent = 'Abrindo a linha...';
  let f;
  try {
    const r = await fetch(`/api/linha?${consultaLinha(alvo)}`);
    f = await r.json();
    if (!r.ok) throw new Error(f.erro);
  } catch (e) {
    if (meu === pedidoLinha) $('status-linha').textContent = e.message || 'Não consegui abrir essa linha.';
    return;
  }
  if (meu !== pedidoLinha) return;
  aberta = { ...alvo, p: f.p, ficha: f, marcas: new Map(), timer: null, foco: alvo.foco || null, moveu: false };
  desenharLinha();
  atualizarCarros(meu);
}

function desenharLinha() {
  const f = aberta.ficha, cor = corDaLinha(f);
  limparDesenho();
  mapa?.rota([{ tipo: 'onibus', cor, pontos: f.tracado }], f.paradas.map((p, k) => ({ ...p, cor, ponta: k === 0 || k === f.paradas.length - 1 })));
  areaRota = f.tracado.map(([lat, lon]) => ({ lat, lon }));
  enquadrar(areaRota, 16);
  marcarBotaoRota();

  $('linha-topo').replaceChildren(selo(f), el('span', 'nome-linha', el('b', null, f.nome || f.destino), el('small', null, `sentido ${f.destino}`)));
  const dado = (rotulo, valor) => el('div', null, el('small', null, rotulo), el('b', null, valor));
  const agora = f.proximas ? (f.proximas.length ? `sai em ${f.proximas.slice(0, 2).join(' e ')} min` : 'sem saída agora')
    : f.intervalo != null ? `a cada ${f.intervalo} min` : 'fora do horário';
  const partes = [el('div', 'resumo-linha', dado('Viagem inteira', `cerca de ${duracao(f.duracao)}`), dado('Agora', agora), dado('Paradas', String(f.paradas.length)))];
  const outro = f.sentidos.find((s) => s.d !== f.d);
  if (outro) {
    const b = botao('faixa', icone('inverter'), el('b', null, `Ver o sentido ${outro.destino}`));
    b.onclick = () => {
      const alvo = { r: f.r, d: outro.d, p: outro.p };
      history.replaceState({ tela: 'linha', linha: alvo }, '');
      carregarLinha(alvo);
    };
    partes.push(b);
  }
  partes.push(el('div', 'lotacao-linha'), el('h2', null, 'Ônibus agora'), el('div', 'carros'));

  partes.push(el('h2', null, 'Horários de saída'));
  const h = f.horarios;
  if (h.tipo === 'intervalos') {
    partes.push(el('p', 'nota', `${h.dias}. A tabela da capital informa de quanto em quanto tempo sai, não o minuto exato.`));
    if (h.faixas.length) partes.push(el('ul', 'faixas', ...h.faixas.map((x) => el('li', null, el('span', null, `${x.de} às ${x.ate}`), el('b', null, `a cada ${x.cada} min`)))));
    else partes.push(el('p', 'nota', 'Sem horários na tabela.'));
  } else {
    const hm = relogio(Date.now());
    for (const g of h.grupos) {
      partes.push(el('p', 'nota', g.dias), el('div', 'saidas', ...g.saidas.map((s) => el('span', s >= hm ? null : 'passou', s))));
    }
  }

  const lista = el('ol', 'paradas', ...f.paradas.map((p) => {
    const b = botao(null, el('span', null, p.nome), el('small', null, p.min ? `+${p.min} min` : 'saída'));
    b.onclick = () => abrirPonto(p);
    return el('li', p.id === aberta.parada ? 'meu' : null, b);
  }));
  const tudo = el('details', 'paradas-linha', el('summary', null, 'Todas as paradas e o tempo até cada uma'), lista);
  partes.push(tudo);
  $('linha').replaceChildren(...partes);
}

/** O carro desliza até a posição nova, para dar para ver ele andando */
function deslizar(marca, v) {
  const de = marca.getLngLat(), comeco = performance.now();
  const passo = (t) => {
    const k = Math.min(1, (t - comeco) / 900);
    marca.setLngLat([de.lng + (v.lon - de.lng) * k, de.lat + (v.lat - de.lat) * k]);
    if (k < 1) requestAnimationFrame(passo);
  };
  requestAnimationFrame(passo);
}

async function atualizarCarros(meu) {
  if (meu !== pedidoLinha || !aberta) return;
  clearTimeout(aberta.timer);
  let d = null;
  if (!document.hidden) {
    try {
      const r = await fetch(`/api/linha?${consultaLinha(aberta)}&vivo=1${aberta.parada ? `&parada=${encodeURIComponent(aberta.parada)}` : ''}`);
      d = await r.json();
      if (!r.ok) throw new Error(d.erro);
    } catch (e) { d = { veiculos: [], erro: e.message || 'Sem conexão' }; }
  }
  if (meu !== pedidoLinha || !aberta) return;
  if (d) desenharCarros(d);
  aberta.timer = setTimeout(() => atualizarCarros(meu), 12000);
}

function desenharCarros(d) {
  const { ficha: f, marcas: marcados } = aberta;
  $('status-linha').textContent = d.erro ? semNomes(d.erro)
    : d.desligado ? 'Esta linha está sem rastreamento ao vivo agora.'
      : d.veiculos.length ? `${d.veiculos.length} ônibus no mapa. Atualizado às ${new Date().toLocaleTimeString('pt-BR')}.`
        : 'Nenhum ônibus desta linha rastreado agora.';
  if (d.erro) return;
  $('linha').querySelector('.lotacao-linha')?.replaceChildren(blocoLotacao(f.r, f.d, d.lotacao));
  const vistos = new Set();
  for (const v of d.veiculos.slice(0, 25)) {
    vistos.add(v.prefixo);
    if (!mapa) break;
    const texto = v.paraSeuPonto != null && !v.noInicio ? `${v.paraSeuPonto} min` : null;
    let marca = marcados.get(v.prefixo);
    if (!marca) {
      marca = mapa.marcador(el('div', 'onibus', icone('onibus'), el('span')), v);
      marcados.set(v.prefixo, marca);
    } else deslizar(marca, v);
    marca.v = v;
    const caixa = marca.getElement();
    caixa.querySelector('span').textContent = texto || '';
    caixa.querySelector('span').hidden = !texto;
    caixa.classList.toggle('chegando', Boolean(texto));
    caixa.classList.toggle('so-posicao', !texto);
    if (texto && !caixa.querySelector('.pisca')) caixa.insertBefore(el('i', 'pisca'), caixa.querySelector('span'));
    if (!texto) caixa.querySelector('.pisca')?.remove();
    caixa.title = `${f.codigo}, carro ${v.prefixo}`;
    caixa.onclick = () => { aberta.foco = v.prefixo; aberta.moveu = false; focarCarro(marca.v); };
  }
  for (const [prefixo, m] of marcados) if (!vistos.has(prefixo)) { m.remove(); marcados.delete(prefixo); }
  // o carro escolhido: balão com a próxima parada, que acompanha o carro
  const escolhido = aberta.foco && d.veiculos.find((v) => v.prefixo === aberta.foco);
  if (escolhido) focarCarro(escolhido);

  $('linha').querySelector('.carros')?.replaceChildren(...d.veiculos.slice(0, 12).map((v) => {
    const chegando = v.paraSeuPonto != null && !v.noInicio;
    const titulo = v.noInicio ? 'No ponto inicial, esperando sair' : chegando ? `Chega no seu ponto em ${v.paraSeuPonto} min`
      : v.perto ? `Indo para ${v.perto}` : 'Fora do trajeto';
    const detalhe = [`carro ${v.prefixo}`, chegando && v.perto ? `agora perto de ${v.perto}` : null,
      v.paraOFim != null && !v.noInicio ? `${v.paraOFim} min até o ponto final` : null].filter(Boolean).join(', ');
    const b = botao('carro', icone('onibus'), el('span', null, titulo, el('small', null, detalhe)));
    b.onclick = () => { aberta.foco = v.prefixo; aberta.moveu = false; focarCarro(v); };
    return b;
  }));
}

/* ---------- linhas que passam perto e busca por linha ---------- */
let pedidoLinhas = 0, esperaBusca;
function itemLinha(x, detalhe) {
  const b = botao('linha-perto', selo(x), el('span', null, x.destino, el('small', null, detalhe)), icone('adiante'));
  b.onclick = () => abrirLinha({ r: x.r, d: x.d, p: x.p, parada: x.paradaId });
  return b;
}
function abrirLinhas(buscando) {
  ir('linhas');
  $('busca-linha').value = '';
  if (buscando) {
    $('titulo-linhas').textContent = 'Buscar linha'; $('perto-de').textContent = '';
    $('linhas-perto').replaceChildren(); $('status-linhas').textContent = 'Digite o número (ex.: 917H) ou um nome (ex.: Lapa).';
    $('busca-linha').focus();
  } else listarPerto();
}
$('ver-perto-linhas').onclick = () => abrirLinhas(false);
$('buscar-linha').onclick = () => abrirLinhas(true);
$('busca-linha').oninput = () => {
  clearTimeout(esperaBusca);
  const texto = $('busca-linha').value.trim();
  esperaBusca = setTimeout(() => (texto.length >= 2 ? procurarLinha(texto) : listarPerto()), 250);
};
async function procurarLinha(texto) {
  const meu = ++pedidoLinhas;
  $('titulo-linhas').textContent = 'Buscar linha'; $('perto-de').textContent = '';
  try {
    const r = await fetch(`/api/linha?busca=${encodeURIComponent(texto)}`);
    const d = await r.json();
    if (meu !== pedidoLinhas) return;
    if (!r.ok) throw new Error(d.erro);
    $('status-linhas').textContent = d.itens.length ? '' : 'Nenhuma linha com esse número ou nome.';
    $('linhas-perto').replaceChildren(...d.itens.map((x) => itemLinha(x,
      `${x.intervalo == null ? 'fora do horário agora' : `a cada ${x.intervalo} min agora`}${x.nome ? `, ${x.nome}` : ''}`)));
  } catch (e) { if (meu === pedidoLinhas) $('status-linhas').textContent = e.message || 'Não consegui procurar agora.'; }
}
async function listarPerto() {
  const meu = ++pedidoLinhas;
  $('titulo-linhas').textContent = 'Ônibus perto';
  $('linhas-perto').replaceChildren();
  $('status-linhas').textContent = 'Procurando...';
  let onde = minhaPosicao, de = 'de você';
  if (!onde) { try { onde = await lerPosicao(); marcarEu(onde); } catch { onde = mapa?.centro(); de = 'do meio do mapa'; } }
  if (!onde) return void ($('status-linhas').textContent = 'Não sei onde você está.');
  $('perto-de').textContent = `A até 600 m ${de}`;
  try {
    const r = await fetch(`/api/linha?perto=${onde.lat},${onde.lon}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro);
    if (meu !== pedidoLinhas) return;
    $('status-linhas').textContent = d.itens.length ? '' : 'Não achei linhas perto daqui.';
    $('linhas-perto').replaceChildren(...d.itens.map((x) => {
      const quando = x.intervalo == null ? 'fora do horário' : x.proxima != null ? `em ${x.proxima} min pela tabela` : `a cada ${x.intervalo} min`;
      return itemLinha(x, `${x.parada} (${x.metros} m), ${quando}`);
    }));
  } catch (e) { if (meu === pedidoLinhas) $('status-linhas').textContent = e.message || 'Não consegui procurar agora.'; }
}

/* ---------- ônibus lotado (avisado por quem está dentro) ---------- */
function textoLotacao(l) {
  if (!l) return null;
  const quando = l.minutos < 1 ? 'agora há pouco' : `há ${l.minutos} min`;
  const quantos = l.iguais > 1 ? ` por ${l.iguais} pessoas` : '';
  return l.nivel === 'lotado' ? `Lotado, avisado ${quando}${quantos}` : `Com lugar, avisado ${quando}${quantos}`;
}
async function avisarLotacao(linha, sentido, nivel) {
  try {
    const r = await fetch('/api/lotacao', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linha, sentido, nivel }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.erro);
    dica(nivel === 'lotado' ? 'Obrigado! Quem for pegar esta linha vai ver que está lotado.' : 'Obrigado! Quem for pegar esta linha vai ver que tem lugar.');
    return d.lotacao;
  } catch (e) { dica(e.message || 'Não deu para avisar agora.'); return null; }
}
/** Mostra como está o ônibus e deixa quem está dentro avisar */
function blocoLotacao(linha, sentido, lotacao) {
  const caixa = el('div', 'lotacao');
  const desenhar = (l) => {
    const texto = textoLotacao(l);
    caixa.replaceChildren(
      texto ? el('span', `estado-lotacao ${l.nivel}`, icone('lotado'), texto) : el('span', 'estado-lotacao', 'Ninguém avisou se está cheio'),
      el('span', 'perguntar', 'Está nele?'),
      ...[['lotado', 'Lotado'], ['livre', 'Tem lugar']].map(([nivel, rotulo]) => {
        const b = botao('nivel', rotulo);
        b.onclick = async (e) => { e.stopPropagation(); const novo = await avisarLotacao(linha, sentido, nivel); if (novo) desenhar(novo); };
        return b;
      }),
    );
  };
  desenhar(lotacao);
  return caixa;
}

/* ---------- trajeto curto: a pé ---------- */
/** Só a rua e o número do ponto: o resto do endereço (bairro, cidade, CEP) não cabe no cartão */
const curtoParada = (p) => nomeParada(p).split(' - ')[0].split(', São Paulo')[0];
function cartaoPe(minutos, antes) {
  const c = botao('cartao cartao-pe');
  c.append(
    antes ? el('span', 'marcas', el('span', null, 'Mais rápido')) : '',
    el('div', 'linha1', el('div', 'sequencia', el('span', 'andar', icone('pe')), el('b', null, 'A pé')),
      el('span', 'tempo', el('b', null, duracao(minutos)), el('small', null, `chega ${relogio(saida() + minutos * 60000)}`))),
    el('span', 'extra', `${antes ? 'Andando chega antes que esperando o ônibus agora. ' : ''}Toque para ver o caminho no Google Maps.`),
  );
  c.onclick = () => abrirFora(`https://www.google.com/maps/dir/?api=1&origin=${viagem.de.lat},${viagem.de.lon}&destination=${viagem.para.lat},${viagem.para.lon}&travelmode=walking`);
  return c;
}

/* ---------- um ponto: todas as linhas e os ônibus chegando ---------- */
let pontoAberto = null, pedidoPonto = 0;
function abrirPonto(p) {
  const alvo = { id: p.id, nome: p.nome, desc: p.desc, lat: p.lat, lon: p.lon };
  mapa?.fecharBalao();
  history.pushState({ tela: 'ponto', ponto: alvo }, '');
  mostrar('ponto');
  carregarPonto(alvo);
}
function fecharPonto() {
  pedidoPonto++;
  if (!pontoAberto) return;
  clearTimeout(pontoAberto.timer);
  pontoAberto.pino?.remove();
  for (const m of pontoAberto.carros.values()) m.remove();
  pontoAberto = null;
  areaRota = [];
}
async function carregarPonto(p) {
  fecharPonto();
  const meu = ++pedidoPonto;
  // os ônibus da rota saem do mapa: aqui aparecem os que chegam neste ponto
  for (const m of marcasOnibus) m.remove();
  marcasOnibus = [];
  pontoAberto = { ...p, carros: new Map(), timer: null, ficha: null, enquadrou: false };
  $('ponto-topo').replaceChildren(el('b', null, nomeParada(p)), el('small', null, 'Abrindo o ponto...'));
  $('acoes-ponto').replaceChildren(...botoesIr(p), botaoRua(p));
  $('ponto').replaceChildren(); $('status-ponto').textContent = '';
  if (mapa) pontoAberto.pino = mapa.marcador(el('div', 'pino-caixa', el('div', 'pino ponto-pino', icone('ponto'))), p, { anchor: 'bottom' });
  areaRota = [p]; enquadrar([p], 16.5); marcarBotaoRota();
  let f;
  try {
    const r = await fetch(`/api/linha?ponto=${encodeURIComponent(p.id)}`);
    f = await r.json();
    if (!r.ok) throw new Error(f.erro);
  } catch (e) {
    if (meu === pedidoPonto) $('status-ponto').textContent = e.message || 'Não consegui abrir este ponto.';
    return;
  }
  if (meu !== pedidoPonto) return;
  pontoAberto.ficha = f;
  $('ponto-topo').replaceChildren(el('b', null, nomeParada(f)), el('small', null, `${f.itens.length} ${f.itens.length === 1 ? 'linha passa' : 'linhas passam'} aqui`));
  desenharPonto(null);
  atualizarPonto(meu);
}
async function atualizarPonto(meu) {
  if (meu !== pedidoPonto || !pontoAberto) return;
  let d = null;
  if (!document.hidden) {
    try {
      const r = await fetch(`/api/linha?ponto=${encodeURIComponent(pontoAberto.id)}&vivo=1`);
      d = await r.json();
      if (!r.ok) throw new Error(d.erro);
    } catch (e) { d = { linhas: [], erro: e.message || 'Sem conexão' }; }
  }
  if (meu !== pedidoPonto || !pontoAberto) return;
  if (d) desenharPonto(d);
  pontoAberto.timer = setTimeout(() => atualizarPonto(meu), 15000);
}
function desenharPonto(vivo) {
  const f = pontoAberto.ficha;
  const porLinha = new Map((vivo?.linhas || []).map((l) => [`${l.r}|${l.d}`, l.chegadas]));
  const itens = f.itens.map((x) => ({ x, chegadas: porLinha.get(`${x.r}|${x.d}`) || [] }));
  const ordem = ({ x, chegadas }) => chegadas[0]?.minutos ?? (x.programados?.[0] ?? (x.intervalo == null ? 1e5 : 1e4 + x.intervalo));
  itens.sort((a, b) => ordem(a) - ordem(b));
  if (vivo) {
    $('status-ponto').textContent = vivo.erro ? semNomes(vivo.erro)
      : vivo.desligado ? 'Sem ônibus ao vivo agora: veja os horários da tabela.'
        : `Ao vivo. Atualizado às ${new Date().toLocaleTimeString('pt-BR')}.`;
  }
  $('ponto').replaceChildren(...itens.map(({ x, chegadas }) => {
    let principal, detalhe, aoVivo = false;
    if (chegadas.length) {
      aoVivo = true;
      principal = chegadas[0].minutos <= 0 ? 'chegando' : `${chegadas[0].minutos} min`;
      detalhe = chegadas.length > 1 ? `depois ${chegadas.slice(1).map((c) => c.minutos).join(' e ')} min` : (chegadas[0].fonte === 'sptrans' ? 'ao vivo' : 'pelo GPS');
    } else if (x.programados?.length) {
      principal = `${x.programados[0]} min`; detalhe = 'horário programado';
    } else if (x.intervalo != null) {
      principal = `a cada ${x.intervalo} min`; detalhe = 'sem ônibus rastreado perto';
    } else { principal = 'fora do horário'; detalhe = 'não roda agora'; }
    const b = botao(`linha-ponto${!aoVivo && x.intervalo == null ? ' parada' : ''}`, selo(x),
      el('span', null, x.destino, el('small', null, detalhe)), el('span', `chega${aoVivo ? ' vivo' : ''}`, principal));
    b.onclick = () => abrirLinha({ r: x.r, d: x.d, p: x.p, parada: f.id });
    return b;
  }));

  // os ônibus chegando, andando no mapa
  if (!mapa || !vivo) return;
  const carros = itens.flatMap(({ x, chegadas }) => chegadas.filter((c) => c.lat != null).map((c) => ({ ...c, x })))
    .sort((a, b) => a.minutos - b.minutos).slice(0, 15);
  const vistos = new Set();
  for (const c of carros) {
    vistos.add(c.prefixo);
    let marca = pontoAberto.carros.get(c.prefixo);
    if (!marca) {
      const caixa = el('div', 'onibus', icone('onibus'), el('b', 'cod'), el('span'));
      marca = mapa.marcador(caixa, c);
      pontoAberto.carros.set(c.prefixo, marca);
    } else deslizar(marca, c);
    const caixa = marca.getElement();
    caixa.style.borderColor = corDaLinha(c.x);
    caixa.querySelector('.cod').textContent = c.x.codigo.split('-')[0];
    caixa.querySelector('span').textContent = c.minutos <= 0 ? 'agora' : `${c.minutos} min`;
    caixa.classList.add('chegando');
    if (!caixa.querySelector('.pisca')) caixa.insertBefore(el('i', 'pisca'), caixa.querySelector('span'));
    caixa.title = `${c.x.codigo}, carro ${c.prefixo}`;
    caixa.onclick = () => abrirLinha({ r: c.x.r, d: c.x.d, p: c.x.p, parada: f.id, foco: c.prefixo });
  }
  for (const [prefixo, m] of pontoAberto.carros) if (!vistos.has(prefixo)) { m.remove(); pontoAberto.carros.delete(prefixo); }
  if (!pontoAberto.enquadrou && carros.length) {
    pontoAberto.enquadrou = true;
    areaRota = [pontoAberto, ...carros.slice(0, 5)];
    enquadrar(areaRota, 16);
  }
}

/** O trajeto que falta para o ônibus escolhido fica em destaque; o que ele já andou fica cinza */
function realcarCarro(v) {
  const f = aberta.ficha, cor = corDaLinha(f), pts = f.tracado;
  let k = 0, melhor = Infinity;
  pts.forEach(([lat, lon], i) => { const d = (lat - v.lat) ** 2 + (lon - v.lon) ** 2; if (d < melhor) { melhor = d; k = i; } });
  const feito = pts.slice(0, k + 1), falta = [[v.lat, v.lon], ...pts.slice(k + 1)];
  const paradas = f.paradas.map((p, i) => ({ ...p, cor, ponta: i === 0 || i === f.paradas.length - 1 }));
  mapa.rota([
    ...(feito.length > 1 ? [{ tipo: 'onibus', cor: '#b8b5ad', pontos: feito }] : []),
    { tipo: 'onibus', cor, pontos: pts },
    { tipo: 'destaque', cor, pontos: falta },
  ].filter((l) => l.pontos.length > 1), paradas);
  for (const [prefixo, m] of aberta.marcas) m.getElement().classList.toggle('escolhido', prefixo === v.prefixo);
}
function tirarRealce() {
  if (!aberta) return;
  for (const m of aberta.marcas.values()) m.getElement().classList.remove('escolhido');
  const f = aberta.ficha, cor = corDaLinha(f);
  mapa?.rota([{ tipo: 'onibus', cor, pontos: f.tracado }], f.paradas.map((p, k) => ({ ...p, cor, ponta: k === 0 || k === f.paradas.length - 1 })));
}

/** Balão do ônibus escolhido: próxima parada e quanto falta para o seu ponto */
function focarCarro(v) {
  if (!mapa || !aberta) return;
  const f = aberta.ficha;
  const partes = [el('b', null, `${f.codigo} ${f.nome || ''}`.trim()), el('small', null, `sentido ${f.destino}, carro ${v.prefixo}`)];
  if (v.noInicio) partes.push(el('p', null, 'No ponto inicial, esperando sair'));
  else if (v.proxima) partes.push(el('p', null, `Próxima parada: ${v.proxima.nome}`));
  else partes.push(el('p', null, 'Fora do trajeto agora'));
  if (v.paraSeuPonto != null && !v.noInicio) partes.push(el('p', null, `Chega no seu ponto em ${v.paraSeuPonto} min`));
  if (v.acessivel) partes.push(el('small', null, 'Com acesso para cadeira de rodas'));
  if (v.idade != null) partes.push(el('small', null, v.adiantado ? `Posição estimada: o GPS dele é de ${v.idade} s atrás` : `GPS de ${v.idade} s atrás`));
  mapa.balao(v, el('div', 'balao-carro', ...partes));
  realcarCarro(v);
  aberta.proxima?.remove();
  aberta.proxima = v.proxima && !v.noInicio ? mapa.marcador(el('div', 'proxima-parada', 'Próxima parada'), v.proxima, { anchor: 'bottom', offset: [0, -6] }) : null;
  if (!aberta.moveu) {
    aberta.moveu = true;
    if (celular.matches && folha === 'alta') porFolha('meia');
    enquadrar(v.proxima ? [v, v.proxima] : [v], 16);
  }
}

/* ---------- casa e trabalho ---------- */
const FAVORITOS = [['casa', 'Casa'], ['trabalho', 'Trabalho']];
function mostrarFavoritos() {
  const salvos = ler('favoritos', {});
  $('atalhos').replaceChildren(...FAVORITOS.map(([id, nome]) => {
    const lugar = salvos[id];
    const principal = botao('atalho', icone(id), el('span', null, nome, el('small', null, lugar ? lugar.nome : 'Salvar')));
    principal.onclick = () => (lugar ? irAte(lugar) : escolherLugar(id, nome));
    const item = el('div', 'favorito', principal);
    if (lugar) {
      const tirar = botao('tirar', icone('fechar'));
      tirar.setAttribute('aria-label', `Apagar o endereço de ${nome}`);
      tirar.onclick = () => { const resto = { ...salvos }; delete resto[id]; guardar('favoritos', resto); mostrarFavoritos(); };
      const trocar = botao('trocar', 'Trocar');
      trocar.setAttribute('aria-label', `Trocar o endereço de ${nome}`);
      trocar.onclick = () => escolherLugar(id, nome);
      item.append(trocar, tirar);
    }
    return item;
  }));
}

/** Janela para digitar o endereço de Casa ou Trabalho, com sugestões */
function escolherLugar(id, nome) {
  const janela = $('escolher-lugar'), campo = $('lugar-texto'), lista = $('lugar-sugestoes');
  $('lugar-titulo').textContent = `Endereço de ${nome}`;
  campo.value = ''; lista.replaceChildren();
  janela.hidden = false;
  setTimeout(() => campo.focus(), 50);
  let espera, controle;
  const salvar = (s) => {
    guardar('favoritos', { ...ler('favoritos', {}), [id]: { nome: s.nome, lat: s.lat, lon: s.lon } });
    janela.hidden = true;
    mostrarFavoritos();
    dica(`${nome} salvo: ${s.nome}`);
  };
  const mostrarLista = (itens, aviso) => lista.replaceChildren(...(itens.length ? itens.slice(0, 7).map((s) => {
    const b = botao(null, icone(s.ponto ? 'ponto' : 'lugar'), el('span', null, s.nome, el('small', null, s.resto || '')));
    b.onclick = () => salvar(s);
    return el('li', null, b);
  }) : [el('li', 'aviso', aviso)]));
  campo.oninput = () => {
    clearTimeout(espera); controle?.abort();
    const texto = campo.value.trim();
    if (texto.length < 3) return lista.replaceChildren();
    mostrarLista([], 'Procurando...');
    controle = new AbortController();
    const { signal } = controle;
    espera = setTimeout(async () => {
      const [doApp, doMapa] = await Promise.all([
        procurarPontos(texto, signal).catch(() => []),
        procurar(texto, minhaPosicao || undefined, signal).catch(() => []),
      ]);
      if (!signal.aborted) mostrarLista([...doMapa, ...juntar(doMapa, doApp)], 'Nada encontrado. Confira o nome e o número.');
    }, 250);
  };
  $('lugar-aqui').onclick = async () => {
    try { const p = await lerPosicao(); salvar({ nome: `${nome} (onde estou agora)`, lat: p.lat, lon: p.lon }); } catch { dica(SEM_GPS); }
  };
  $('lugar-fechar').onclick = () => { janela.hidden = true; controle?.abort(); };
}

/* ---------- janelinhas do mapa ---------- */
function fecharFlutuantes(menos = null) {
  for (const id of ['camadas', 'perto', 'avisar']) {
    if (id !== menos && !$(id).hidden) { $(id).hidden = true; if (id === 'perto') fecharPerto(); }
  }
  $('botao-camadas').setAttribute('aria-expanded', String(!$('camadas').hidden));
}
function abrirFlutuante(id) {
  fecharFlutuantes(id);
  $(id).hidden = false;
  $('botao-camadas').setAttribute('aria-expanded', String(id === 'camadas'));
}
for (const b of document.querySelectorAll('.flutua [data-fechar]')) b.onclick = () => fecharFlutuantes();
$('botao-camadas').onclick = () => ($('camadas').hidden ? abrirFlutuante('camadas') : fecharFlutuantes());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { fecharFlutuantes(); fecharWaze(); fecharMira(); } });

/* ---------- pontos de ônibus no mapa ---------- */
let pedidoPontos = 0, listaPontos = [];
async function mostrarPontos() {
  if (!mapa) return;
  const meu = ++pedidoPontos;
  if (!verPontos || mapa.mapa.getZoom() < 15.5 || !$('perto').hidden) { listaPontos = []; return mapa.pontos([]); }
  const [s, o, n, l] = mapa.limites();
  try {
    const r = await fetch(`/api/paradas?area=${s},${o},${n},${l}`);
    if (!r.ok || meu !== pedidoPontos) return;
    listaPontos = await r.json();
    if (meu === pedidoPontos) mapa.pontos(listaPontos);
  } catch {}
}
function balaoDoLugar(p, ...extra) {
  const balao = el('div', 'balao', el('b', null, p.nome), ...extra);
  mapa.balao(p, balao);
  balao.append(...botoesIr(p), botaoRua(p));
}
function botoesIr(p) {
  return [['Ir para cá', 'para'], ['Sair daqui', 'de']].map(([rotulo, qual]) => {
    const b = botao(null, rotulo);
    b.onclick = () => {
      mapa?.fecharBalao();
      if (qual === 'de') jaPreencheu = true;
      definir(qual, { nome: nomeParada(p), lat: p.lat, lon: p.lon }, { mover: false });
      if (pontos.de && pontos.para) return buscar();
      if (tela !== 'inicio') ir('inicio');
    };
    return b;
  });
}
const marcarChave = (id, ligado) => $(id).setAttribute('aria-checked', String(ligado));
marcarChave('ligar-pontos', verPontos);
$('ligar-pontos').onclick = () => {
  verPontos = !verPontos; guardar('verPontos', verPontos); marcarChave('ligar-pontos', verPontos);
  desenhar();
  mostrarPontos();
  if (verPontos && mapa && mapa.mapa.getZoom() < 15.5) dica('Aproxime o mapa para ver os pontos de ônibus.');
};

/* ---------- trânsito ---------- */
let temTransito = false, incidentes = [], marcasTransito = [];
function limparTransito() { for (const m of marcasTransito) m.remove(); marcasTransito = []; }
function desenharTransito() {
  limparTransito();
  if (!mapa || !verTransito || mapa.mapa.getZoom() < 12) return;
  const [s, o, n, l] = mapa.limites();
  for (const x of incidentes.filter((a) => a.tipo !== 'engarrafado' && a.lat >= s && a.lat <= n && a.lon >= o && a.lon <= l).slice(0, 60)) {
    const marca = botao(`marca-aviso oficial ${x.tipo}`, icone(x.tipo));
    marca.setAttribute('aria-label', x.texto);
    marca.onclick = (e) => {
      e.stopPropagation();
      mapa.balao(x, el('div', 'balao', el('b', null, x.texto), el('p', null, [x.de, x.ate].filter(Boolean).join(' até '))));
    };
    marcasTransito.push(mapa.marcador(marca, x));
  }
}
async function buscarTransito() {
  try {
    const d = await (await fetch('/api/transito')).json();
    temTransito = Boolean(d.disponivel);
    incidentes = d.itens || [];
  } catch { return; }
  $('ligar-transito').hidden = !temTransito;
  $('legenda-transito').hidden = !(temTransito && verTransito);
  desenharTransito();
}
function ligarTransito(ligado) {
  verTransito = ligado; guardar('verTransito', ligado); marcarChave('ligar-transito', ligado);
  mapa?.transito(ligado && temTransito);
  $('legenda-transito').hidden = !(temTransito && ligado);
  desenharTransito();
}
$('ligar-transito').onclick = () => ligarTransito(!verTransito);

function fecharWaze() { if (!$('waze').hidden) { $('waze').hidden = true; $('waze-mapa').removeAttribute('src'); } }
$('abrir-waze').onclick = () => {
  const c = minhaPosicao || viagem?.de || mapa?.centro() || { lat: -23.5505, lon: -46.6333 };
  fecharFlutuantes();
  if (app()) return abrirFora(`https://waze.com/ul?ll=${c.lat.toFixed(5)},${c.lon.toFixed(5)}&zoom=15`);
  $('waze-mapa').src = `https://embed.waze.com/pt-BR/iframe?zoom=14&lat=${c.lat.toFixed(5)}&lon=${c.lon.toFixed(5)}`;
  $('waze-app').href = `https://waze.com/ul?ll=${c.lat.toFixed(5)},${c.lon.toFixed(5)}&zoom=15`;
  $('waze').hidden = false;
};
$('waze').querySelector('[data-fechar]').onclick = fecharWaze;

/* ---------- avisos das pessoas ---------- */
let avisos = [], marcasAviso = [], tipoNovo = null;
function desenharAvisos() {
  for (const m of marcasAviso) m.remove();
  marcasAviso = [];
  if (!mapa || mapa.mapa.getZoom() < 12) return;
  for (const a of avisos.slice(0, 150)) {
    const marca = botao(`marca-aviso ${a.tipo}`, icone(a.tipo));
    marca.setAttribute('aria-label', AVISOS[a.tipo] || AVISOS.aviso);
    marca.onclick = (e) => { e.stopPropagation(); balaoDoAviso(a); };
    marcasAviso.push(mapa.marcador(marca, a));
  }
}
function balaoDoAviso(a) {
  const balao = el('div', 'balao', el('b', null, AVISOS[a.tipo] || AVISOS.aviso),
    el('p', null, `Avisado ${haQuanto(a.criado)}${a.confirmacoes > 1 ? `, confirmado por ${a.confirmacoes} pessoas` : ''}`));
  const janela = mapa.balao(a, balao);
  for (const [rotulo, aindaEsta] of [['Ainda está aí', true], ['Já saiu', false]]) {
    const b = botao(null, rotulo);
    b.onclick = async () => {
      janela.remove();
      await enviarAviso({ acao: 'votar', id: a.id, aindaEsta }, 'Obrigado por confirmar.');
    };
    balao.append(b);
  }
}
async function buscarAvisos() {
  try {
    const d = await (await fetch('/api/alertas')).json();
    $('botao-avisar').hidden = !d.disponivel;
    avisos = d.itens || [];
    desenharAvisos();
  } catch {}
}
async function enviarAviso(dados, certo) {
  try {
    const r = await fetch('/api/alertas', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) });
    const d = await r.json();
    if (!r.ok) return dica(d.erro);
    dica(certo);
    await buscarAvisos();
  } catch { dica('Sem conexão. Tente de novo.'); }
}
function fecharMira() { $('mira').hidden = true; tipoNovo = null; document.body.classList.remove('mirando'); }
$('botao-avisar').onclick = () => ($('avisar').hidden ? abrirFlutuante('avisar') : fecharFlutuantes());
for (const b of document.querySelectorAll('[data-aviso]')) {
  b.onclick = async () => {
    if (!mapa) return;
    tipoNovo = b.dataset.aviso;
    fecharFlutuantes();
    $('mira').hidden = false;
    document.body.classList.add('mirando');
    try {
      const p = await lerPosicao();
      marcarEu(p);
      if (tipoNovo) mapa.mapa.jumpTo({ center: [p.lon, p.lat], zoom: 17 });
    } catch {}
  };
}
$('mira-cancelar').onclick = fecharMira;
$('mira-confirmar').onclick = async () => {
  const tipo = tipoNovo, p = mapa.centro();
  fecharMira();
  await enviarAviso({ acao: 'criar', tipo, lat: p.lat, lon: p.lon }, 'Aviso enviado. Obrigado!');
};

/* ---------- lugares perto ---------- */
let pedidoPerto = 0, marcasPerto = [];
function referencia() {
  if (minhaPosicao) return [minhaPosicao, 'de você'];
  if (pontos.de) return [pontos.de, 'da saída'];
  return [mapa?.centro() || { lat: -23.5505, lon: -46.6333 }, 'do centro do mapa'];
}
function limparPerto() { for (const m of marcasPerto) m.remove(); marcasPerto = []; }
function fecharPerto() {
  pedidoPerto++;
  $('perto').hidden = true;
  limparPerto();
  for (const b of document.querySelectorAll('.tipos button')) b.setAttribute('aria-pressed', 'false');
  $('perto-lista').replaceChildren();
  mostrarPontos();
}
function irAte(lugar) {
  fecharPerto();
  definir('para', { nome: lugar.nome, lat: lugar.lat, lon: lugar.lon }, { mover: false });
  if (!pontos.de && minhaPosicao) definir('de', meuPonto(), { mover: false });
  if (pontos.de) return buscar();
  estado('Agora diga de onde você sai.');
  $('de').focus();
}
async function procurarLocais(tipo) {
  const meu = ++pedidoPerto;
  const [p, deOnde] = referencia();
  const aviso = (texto) => $('perto-lista').replaceChildren(el('li', 'aviso', texto));
  $('perto-titulo').textContent = `Perto ${deOnde}`;
  limparPerto();
  aviso('Procurando...');
  try {
    const r = await fetch(`/api/locais?tipo=${tipo}&perto=${p.lat},${p.lon}`);
    const d = await r.json();
    if (meu !== pedidoPerto) return;
    if (!r.ok) throw new Error();
    if (!d.itens.length) return aviso('Nada em até 3 km no mapa aberto.');
    $('perto-lista').replaceChildren(...d.itens.map((x) => {
      const ver = botao('ver', x.nome, el('small', null, [`${x.metros < 1000 ? `${x.metros} m` : `${(x.metros / 1000).toFixed(1).replace('.', ',')} km`} em linha reta`, x.endereco].filter(Boolean).join(', ')));
      ver.onclick = () => enquadrar([x], 17);
      const vai = botao('ir', 'Ir');
      vai.setAttribute('aria-label', `Ver rotas até ${x.nome}`);
      vai.onclick = () => irAte(x);
      return el('li', null, ver, vai);
    }));
    if (mapa) marcasPerto = d.itens.map((x) => mapa.marcador(el('div', 'marca-local', icone(tipo)), x));
    enquadrar([p, ...d.itens], 16);
  } catch { if (meu === pedidoPerto) aviso('Não consegui procurar agora. Tente de novo.'); }
}
$('abrir-perto').onclick = () => {
  abrirFlutuante('perto');
  $('perto-titulo').textContent = `Perto ${referencia()[1]}`;
  if (celular.matches) porFolha('baixa');
  mostrarPontos();
};
for (const b of document.querySelectorAll('.tipos button')) {
  b.onclick = () => {
    for (const x of document.querySelectorAll('.tipos button')) x.setAttribute('aria-pressed', String(x === b));
    procurarLocais(b.dataset.tipo);
  };
}
// só aparece se os locais foram preparados
fetch('/api/locais').then((r) => r.json()).then((d) => { $('abrir-perto').hidden = !d.disponivel; }).catch(() => {});

/* ---------- chaves: só no próprio computador, e só enquanto não houver nenhuma ---------- */
fetch('/api/token').then(async (r) => {
  if (!r.ok) return;
  const { temToken } = await r.json();
  $('caixa-token').hidden = temToken;
}).catch(() => {});
async function enviarChaves(dados, campos) {
  $('resposta-token').textContent = 'Testando...';
  try {
    const r = await fetch('/api/token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(dados) });
    const d = await r.json();
    $('resposta-token').textContent = d.mensagem;
    if (d.ok) {
      for (const id of campos) $(id).value = '';
      if (opcoes.length) atualizar(rodada);
    }
  } catch { $('resposta-token').textContent = 'O app parou. A janela preta está aberta?'; }
}
$('form-token').onsubmit = (e) => { e.preventDefault(); enviarChaves({ token: $('token').value }, ['token']); };
$('form-apilib').onsubmit = (e) => {
  e.preventDefault();
  enviarChaves({ key: $('apilib-key').value, secret: $('apilib-secret').value }, ['apilib-key', 'apilib-secret']);
};

/* ---------- partida ---------- */
mostrarRecentes();
mostrarFavoritos();
mostrarSalvas();

// no app Android as linhas são preparadas por trás
let preparo = window.movtestPreparo || null;
addEventListener('preparo', (e) => {
  preparo = e.detail;
  if (preparo.pronta) mostrarPontos();
  else if (preparo.erro) dica('Ainda não consegui baixar as linhas. Confira a internet e busque de novo.', 8000);
  else if ($('ver').disabled) estado(preparo.texto);
});
$('trilhos').checked = ler('trilhos', false);
$('trilhos').onchange = () => { guardar('trilhos', $('trilhos').checked); if (viagem) limparResultados(); };
// no APK com tudo dentro os arquivos já estão no aparelho
if ('serviceWorker' in navigator && location.hostname !== 'movtest.local') navigator.serviceWorker.register('sw.js').catch(() => {});

// rota recebida de outra pessoa
const recebida = lerLink(location.search);
if (recebida) {
  history.replaceState({ tela: 'inicio' }, '', location.pathname);
  jaPreencheu = true;
  definir('para', recebida.para, { mover: false });
  if (recebida.de) { definir('de', recebida.de, { mover: false }); buscar(); }
  else lerPosicao().then((p) => { marcarEu(p); definir('de', { nome: ONDE_ESTOU, lat: p.lat, lon: p.lon }, { mover: false }); buscar(); })
    .catch(() => estado('Diga de onde você sai para ver as rotas.'));
}
ligarGps();

// o app já responde enquanto o mapa carrega
criarMapa('mapa').then((m) => {
  mapa = m;
  const area = mapa.mapa;
  // espera o mapa parar antes de redesenhar por cima
  let parou;
  area.on('moveend', () => { clearTimeout(parou); parou = setTimeout(() => { mostrarPontos(); desenharTransito(); }, 250); });
  area.on('zoomend', desenharAvisos);
  // mexeu no mapa durante a viagem: para de seguir e volta sozinho depois de 12 s parado
  area.on('dragstart', () => { if (nav) { nav.seguindo = false; clearTimeout(nav.volta); } });
  area.on('dragend', () => {
    if (!nav) return;
    clearTimeout(nav.volta);
    nav.volta = setTimeout(() => { if (nav && minhaPosicao) { nav.seguindo = true; mapa.seguir(minhaPosicao, Math.max(15.5, mapa.mapa.getZoom())); } }, 12000);
  });
  // toque simples só fecha janelas, abre um ponto ou volta o zoom na linha da rota
  area.on('click', (e) => {
    if (mapa.segurouAgora() || e.originalEvent?.target?.closest?.('.maplibregl-marker')) return;
    if (!$('camadas').hidden || !$('avisar').hidden) return fecharFlutuantes();
    mapa.fecharBalao();
    if (aberta?.foco) { aberta.foco = null; aberta.proxima?.remove(); aberta.proxima = null; tirarRealce(); }
    if (!$('mira').hidden || nav) return;
    const noPonto = mapa.tocados(e.point, ['pontos'])[0];
    if (noPonto) return abrirPonto(listaPontos[noPonto.properties.i]);
    const daRota = mapa.tocados(e.point, ['paradas-rota'], 8).find((f) => f.properties.id);
    if (daRota) {
      const [lon, lat] = daRota.geometry.coordinates;
      return abrirPonto({ id: daRota.properties.id, nome: daRota.properties.nome, desc: daRota.properties.desc, lat, lon });
    }
    if (mapa.tocados(e.point, ['rota-linha', 'rota-pe'], 16).length) centralizar();
  });
  // apertar e segurar marca um lugar
  mapa.aoSegurar((p) => {
    if (!$('mira').hidden || nav) return;
    fecharFlutuantes();
    balaoDoLugar({ nome: 'Ponto marcado no mapa', ...p });
  });
  if (!ler('viuSegurar', false)) { guardar('viuSegurar', true); dica('Segure o dedo no mapa para marcar um lugar.', 7000); }
  if (minhaPosicao) {
    marcarEu(minhaPosicao);
    if (tela === 'inicio' && !pontos.para) mapa.seguir(minhaPosicao, 15.5, [0, celular.matches ? -alturas()[folha] / 2 : 0]);
  }
  desenharPino('de'); desenharPino('para');
  desenhar(true);
  mostrarPontos();
  buscarTransito().then(() => { if (verTransito) ligarTransito(true); });
  buscarAvisos();
  setInterval(() => { if (!document.hidden) buscarAvisos(); }, 90000);
  setInterval(() => { if (!document.hidden && verTransito) { buscarTransito(); mapa.transito(temTransito); } }, 300000);
}).catch((e) => {
  console.error(e);
  $('mapa').textContent = 'Este aparelho não conseguiu abrir o mapa. A busca de rotas continua funcionando.';
});

/* ---------- diagnóstico: o que está funcionando no aparelho ---------- */
$('testar').onclick = async () => {
  const saida = $('teste-saida');
  saida.hidden = false;
  const linhas = [];
  const mostrar = () => { saida.textContent = linhas.join('\n'); };
  const p = window.movtestPreparo;
  linhas.push(`Versão: ${navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || 'navegador'}`);
  linhas.push(`Linhas: ${!p ? 'site (servidor)' : p.erro ? `ERRO ${p.erro}` : p.completa ? 'prontas' : p.pronta ? 'prontas (completando)' : p.texto || 'baixando'}`);
  mostrar();
  const testar = async (nome, url, ler) => {
    const t = Date.now();
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
      const d = await r.json().catch(() => null);
      linhas.push(`${nome}: ${r.ok ? 'ok' : `HTTP ${r.status}`} ${ler(d)} (${Date.now() - t} ms)`);
    } catch (e) { linhas.push(`${nome}: FALHOU ${e.name} ${e.message}`); }
    mostrar();
  };
  await testar('Endereços dos pontos', '/api/enderecos?q=rua%20augusta', (d) => `${d?.length ?? '?'} achados`);
  await testar('Mapa aberto (Photon)', 'https://photon.komoot.io/api/?q=rua%20augusta%20sao%20paulo&limit=3', (d) => `${d?.features?.length ?? '?'} achados`);
  await testar('Reserva (TomTom)', '/api/enderecos?fora=1&q=rua%20augusta', (d) => `${d?.length ?? '?'} achados`);
  await testar('Trânsito', '/api/transito', (d) => (d?.disponivel ? `${d.itens?.length ?? 0} incidentes` : 'sem chave'));
  linhas.push('Tire um print desta tela e mande para quem cuida do app.');
  mostrar();
};
