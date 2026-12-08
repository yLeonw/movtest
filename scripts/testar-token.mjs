// Testa o token de dois jeitos (pelo app e pelo curl do Windows), sem mostrar o token
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { lerToken } from '../lib/env.js';
import { entrar, urlLogin } from '../lib/olhovivo.js';

const token = lerToken();
if (!token) {
  console.log('Não achei o token. Cole no token.txt usando o COLOCAR-TOKEN.bat e salve com Ctrl+S.');
  process.exit(1);
}
console.log(`Token lido: ${token.length} caracteres (normalmente são 64).`);
if (!/^[0-9a-f]+$/i.test(token)) console.log('ATENÇÃO: o token costuma ter só números e letras de A a F. Há outro caractere no seu.');

async function peloApp() {
  try {
    const r = await entrar(token);
    return { aceito: r.aceito, texto: `HTTP ${r.status} ${r.corpo}`, recusou: r.status === 200 && r.corpo === 'false' };
  } catch (e) {
    return { texto: `sem conexão (${e.cause?.code || e.name})` };
  }
}

// programa separado do app: se ele também for recusado, o problema não é o código daqui
async function peloCurl() {
  try {
    const { stdout } = await promisify(execFile)('curl', ['-sS', '-m', '15', '-X', 'POST', '-d', '', '-w', '\n%{http_code}', urlLogin(token)]);
    const linhas = stdout.trim().split('\n');
    const status = linhas.pop(), corpo = linhas.join(' ').trim().slice(0, 120).replaceAll(token, '***');
    return { aceito: status === '200' && corpo === 'true', texto: `HTTP ${status} ${corpo}`, recusou: status === '200' && corpo === 'false' };
  } catch (e) {
    // a mensagem de erro traz o endereço com o token, por isso só mostra o código
    return { texto: e.code === 'ENOENT' ? 'curl não encontrado neste PC' : `falhou (código ${e.code})` };
  }
}

const app = await peloApp(), curl = await peloCurl();
console.log(`\nPelo app:  ${app.texto}\nPelo curl: ${curl.texto}\n`);
console.log(app.aceito ? 'Token ACEITO. Feche a janela preta do app e abra o INICIAR.bat de novo.'
  : app.recusou && curl.recusou ? 'A SPTrans recusa essa chave também fora do app. Crie um aplicativo novo em "Meus Aplicativos" e teste a chave nova.'
  : curl.aceito ? 'O curl entrou e o app não: o erro é do app. Mande um print desta janela no chat.'
  : 'Resultado diferente do esperado. Mande um print desta janela no chat.');
