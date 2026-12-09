// Respostas das APIs guardadas num banco (Upstash/Redis) e divididas entre todos que usam o site.
// Assim a cota das chaves gasta pelo relógio, não pelo número de pessoas: a frota da cidade é consultada
// no máximo 1 vez a cada ~15 s e os acidentes 1 vez a cada 15 min, com 1 ou 1.000 pessoas no app.
// Sem banco configurado (ou no app que roda sozinho no celular), tudo passa direto, como antes.
const url = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const temBanco = () => Boolean(url() && token());

async function comando(...partes) {
  const r = await fetch(url(), {
    method: 'POST', body: JSON.stringify(partes), signal: AbortSignal.timeout(4000),
    headers: { authorization: `Bearer ${token()}`, 'content-type': 'application/json' },
  });
  if (!r.ok) throw new Error(`banco respondeu HTTP ${r.status}`);
  return (await r.json()).result;
}
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

/**
 * Devolve o valor guardado em `chave` se tiver menos de `segundos`; senão um só servidor busca de novo
 * (os outros esperam um pouco e leem o que ele guardou). Qualquer falha do banco: busca direto.
 */
export async function lembrar(chave, segundos, buscar) {
  if (!temBanco()) return buscar();
  const k = `movtest:cache:${chave}`;
  const ler = async () => {
    const bruto = await comando('GET', k);
    if (!bruto) return null;
    const x = JSON.parse(bruto);
    return Date.now() - x.quando < segundos * 1000 ? x : null;
  };
  try {
    let x = await ler();
    if (x) return x.valor;
    const minha = await comando('SET', `${k}:trava`, '1', 'NX', 'EX', String(Math.min(20, segundos)));
    if (!minha) {
      // outro servidor já está buscando: espera até ~2 s pelo resultado
      for (let i = 0; i < 4; i++) { await esperar(500); x = await ler(); if (x) return x.valor; }
    }
  } catch (e) { console.warn('Banco:', e.message); return buscar(); }
  const valor = await buscar();
  try {
    await comando('SET', k, JSON.stringify({ quando: Date.now(), valor }), 'EX', String(Math.max(60, segundos * 4)));
    await comando('DEL', `${k}:trava`);
  } catch (e) { console.warn('Banco:', e.message); }
  return valor;
}

/** Deixa uma tarefa terminar depois da resposta já ter ido (na Vercel; fora dela, só roda) */
function depois(promessa) {
  const ctx = globalThis[Symbol.for('@vercel/request-context')]?.get?.();
  if (ctx?.waitUntil) ctx.waitUntil(promessa); else promessa.catch(() => {});
}

const ultimas = new Map(); // a última boa de cada chave, também na memória deste servidor
/**
 * Como lembrar(), mas quase nunca faz ninguém esperar: com menos de `fresco` segundos devolve direto;
 * até `velho` segundos devolve o que tem na hora e atualiza por trás; só passando disso espera a busca.
 * Se a busca falhar, ainda devolve o último valor bom de até `velho` segundos.
 */
export async function lembrarRapido(chave, fresco, velho, buscar) {
  const k = `movtest:cache:${chave}`;
  const agora = Date.now();
  let x = ultimas.get(chave);
  if (temBanco()) {
    try { const bruto = await comando('GET', k); if (bruto) { const b = JSON.parse(bruto); if (!x || b.quando > x.quando) x = b; } } catch {}
  }
  const idade = x ? (agora - x.quando) / 1000 : Infinity;
  const atualizar = async () => {
    if (temBanco()) {
      try { if (!(await comando('SET', `${k}:trava`, '1', 'NX', 'EX', '20'))) return null; } catch {}
    }
    try {
      const valor = await buscar();
      const novo = { quando: Date.now(), valor };
      ultimas.set(chave, novo);
      if (temBanco()) { try { await comando('SET', k, JSON.stringify(novo), 'EX', String(Math.max(60, velho * 2))); } catch {} }
      return novo;
    } finally {
      if (temBanco()) { try { await comando('DEL', `${k}:trava`); } catch {} }
    }
  };
  if (idade < fresco) return x.valor;
  if (idade < velho) { depois(atualizar()); return x.valor; }
  try {
    // sem nada guardado: espera até 8 s; se a fonte demorar mais, a busca continua por trás e a próxima pergunta já acha
    const busca = atualizar();
    const novo = await Promise.race([busca, esperar(8000).then(() => 'lento')]);
    if (novo === 'lento') {
      depois(busca);
      if (x) return x.valor;
      throw new Error('Carregando os ônibus ao vivo. Em alguns segundos eles aparecem');
    }
    if (novo) return novo.valor;
    // outro servidor já está buscando: espera um pouco pelo resultado dele
    for (let i = 0; i < 6; i++) {
      await esperar(500);
      try { const bruto = temBanco() && await comando('GET', k); if (bruto) return JSON.parse(bruto).valor; } catch {}
    }
    return (await buscar());
  } catch (e) {
    if (x && idade < velho * 2) return x.valor;
    throw e;
  }
}
