// Fala com o Java: a SPTrans e outros serviços não aceitam pedido direto de uma página.
// O Java avisa que respondeu e a página busca o conteúdo em /resposta/<n>: assim uma resposta grande
// (todos os ônibus da cidade) não passa por texto nem trava a tela.
const esperando = new Map();
let numero = 0;
const decodificar = (base64) => new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));

window.__movtest = (id, status, cookies, motivo) => {
  const x = esperando.get(id);
  if (!x) return;
  esperando.delete(id);
  x({ status, cookies, motivo });
};

function chamar(enviar, tempo) {
  return new Promise((ok, falha) => {
    const id = ++numero;
    const limite = setTimeout(() => { esperando.delete(id); falha(Object.assign(new Error('demorou demais'), { name: 'TimeoutError' })); }, tempo);
    esperando.set(id, (r) => {
      clearTimeout(limite);
      // status 0: o Java não conseguiu nem falar com o serviço
      if (!r.status) falha(Object.assign(new TypeError('fetch failed'), { codigo: decodificar(r.motivo) }));
      else ok({ ...r, id });
    });
    enviar(id);
  });
}

/** Devolve { status, cookies, corpo (ArrayBuffer) } */
export async function pedir(original, url, { method = 'GET', linhas = '', body = null }) {
  const r = await chamar((id) => window.MovTestApp.pedir(id, url, method, linhas, body), 30000);
  const resposta = await original(`/resposta/${r.id}`);
  return { status: r.status, cookies: r.cookies ? decodificar(r.cookies).split('\n') : [], corpo: await resposta.arrayBuffer() };
}

/** Baixa um arquivo grande para o celular; depois a página o lê em /dados/nome */
export async function baixar(url, nome) {
  const r = await chamar((id) => window.MovTestApp.baixar(id, url, nome), 10 * 60000);
  if (r.status !== 200) throw new Error(`o download respondeu HTTP ${r.status}`);
}
