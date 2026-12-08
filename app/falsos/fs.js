// No app Android não há arquivos do Node: quem precisa deles fica desligado
export const existsSync = () => false;
export const readFileSync = () => { throw new Error('sem arquivos no app'); };
export const writeFileSync = () => {};
export const mkdirSync = () => {};
