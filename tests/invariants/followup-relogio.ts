
export const ATRASO_DO_RELOGIO_DE_TESTE_MS = 250;

export function relogioAncoradoNoBanco(): () => Date {
  return () => new Date(Date.now() - ATRASO_DO_RELOGIO_DE_TESTE_MS);
}
