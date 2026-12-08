// Precisa rodar antes do resto: imita o pouco do Node que o código do servidor usa.
// As chaves de verdade NÃO passam por aqui: o Java troca estes nomes por elas na hora do pedido.
globalThis.process = { env: { VERCEL: '1' /* "sem arquivo para guardar avisos" */ }, cwd: () => '/' };
globalThis.Buffer = {
  from(dado) {
    if (typeof dado !== 'string') return new Uint8Array(dado);
    return { toString: () => btoa(String.fromCharCode(...new TextEncoder().encode(dado))) };
  },
};

export function ligarChaves(lista) {
  const tem = String(lista || '').split(',');
  if (tem.includes('apilib')) Object.assign(process.env, { APILIB_KEY: 'chave-no-cofre', APILIB_SECRET: 'segredo-no-cofre' });
  if (tem.includes('token')) process.env.SPTRANS_TOKEN = 'token-no-cofre';
  if (tem.includes('tomtom')) process.env.TOMTOM_KEY = 'tomtom-no-cofre';
}
