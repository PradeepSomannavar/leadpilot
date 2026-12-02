


export const INTERVALO_DO_SINAL_SEGUNDOS = 60;


export const PRESENCA_EXPIRA_SEGUNDOS = 180;


export function estaPresente(
  lastSignalAt: string | Date | null | undefined,
  now: Date,
): boolean {
  if (lastSignalAt === null || lastSignalAt === undefined) return false;
  const instant = lastSignalAt instanceof Date ? lastSignalAt : new Date(lastSignalAt);
  const ms = instant.getTime();


  if (Number.isNaN(ms)) return false;


  return now.getTime() - ms <= PRESENCA_EXPIRA_SEGUNDOS * 1000;
}


export function deveEmitirSinal(input: { ultimoEnvioEm: Date | null; now: Date }): boolean {
  if (!input.ultimoEnvioEm) return true;
  return (
    input.now.getTime() - input.ultimoEnvioEm.getTime() >= INTERVALO_DO_SINAL_SEGUNDOS * 1000
  );
}
