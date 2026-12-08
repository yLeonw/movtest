// só os avisos entre pessoas usam, e eles ficam desligados sem servidor
export const createHash = () => { throw new Error('sem avisos no app'); };
export const randomUUID = () => globalThis.crypto.randomUUID();
