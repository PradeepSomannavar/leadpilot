


export const INTERVALO_POR_CONTATO_MAX_HORAS = 720;


export const INTERVALO_POR_CONTATO_MIN_HORAS = 1;


export function horasDoIntervalo(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < INTERVALO_POR_CONTATO_MIN_HORAS || value > INTERVALO_POR_CONTATO_MAX_HORAS) {
    return null;
  }
  return value;
}


export function horasDoIntervaloNaConfig(config: unknown): number | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  return horasDoIntervalo((config as Record<string, unknown>).repetir_apos_horas);
}


export function horasDoIntervaloDaTela(
  text: string,
  oncePerContact: boolean,
): number | null {
  if (oncePerContact) return null;
  const clean = text.trim();
  if (!/^\d+$/.test(clean)) return null;
  return horasDoIntervalo(Number(clean));
}
