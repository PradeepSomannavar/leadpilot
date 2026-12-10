


export const MAX_PER_CONTACT_INTERVAL_HOURS = 720;


export const MIN_PER_CONTACT_INTERVAL_HOURS = 1;


export function intervalHours(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isInteger(value)) return null;
  if (value < MIN_PER_CONTACT_INTERVAL_HOURS || value > MAX_PER_CONTACT_INTERVAL_HOURS) {
    return null;
  }
  return value;
}


export function configIntervalHours(config: unknown): number | null {
  if (!config || typeof config !== "object" || Array.isArray(config)) return null;
  return intervalHours((config as Record<string, unknown>).repetir_apos_horas);
}


export function screenIntervalHours(
  text: string,
  oncePerContact: boolean,
): number | null {
  if (oncePerContact) return null;
  const clean = text.trim();
  if (!/^\d+$/.test(clean)) return null;
  return intervalHours(Number(clean));
}
