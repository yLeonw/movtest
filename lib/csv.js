/** Separa os campos de uma linha CSV, com ou sem aspas */
export function campos(linha, separador = ',') {
  if (linha.endsWith('\r')) linha = linha.slice(0, -1);
  if (!linha.includes('"')) return linha.split(separador);
  const out = [];
  let campo = '', aspas = false;
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i];
    if (aspas) {
      if (c !== '"') campo += c;
      else if (linha[i + 1] === '"') { campo += '"'; i++; }
      else aspas = false;
    } else if (c === '"') aspas = true;
    else if (c === separador) { out.push(campo); campo = ''; }
    else campo += c;
  }
  out.push(campo);
  return out;
}
