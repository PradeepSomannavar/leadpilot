
export const OFFERED_TIME_ZONES: { codigo: string; rotulo: string }[] = [
  { codigo: "America/Asuncion", rotulo: "Asunción (Paraguay)" },
  { codigo: "America/Argentina/Buenos_Aires", rotulo: "Buenos Aires (Argentina)" },
  { codigo: "America/Montevideo", rotulo: "Montevideo (Uruguay)" },
  { codigo: "America/Santiago", rotulo: "Santiago (Chile)" },
  { codigo: "America/La_Paz", rotulo: "La Paz (Bolivia)" },
  { codigo: "America/Lima", rotulo: "Lima (Peru)" },
  { codigo: "America/Bogota", rotulo: "Bogotá (Colombia)" },
  { codigo: "America/Guayaquil", rotulo: "Quito and Guayaquil (Ecuador)" },
  { codigo: "America/Mexico_City", rotulo: "Mexico City (Mexico)" },
  { codigo: "America/Sao_Paulo", rotulo: "São Paulo (Brazil)" },
  { codigo: "America/Manaus", rotulo: "Manaus (Brazil)" },
  { codigo: "America/Belem", rotulo: "Belém (Brazil)" },
  { codigo: "America/Recife", rotulo: "Recife (Brazil)" },
  { codigo: "America/Fortaleza", rotulo: "Fortaleza (Brazil)" },
  { codigo: "Africa/Luanda", rotulo: "Luanda (Angola)" },
  { codigo: "Europe/Lisbon", rotulo: "Lisbon (Portugal)" },
  { codigo: "America/Cuiaba", rotulo: "Cuiabá (Brazil)" },
  { codigo: "America/Rio_Branco", rotulo: "Rio Branco (Brazil)" },
  { codigo: "Europe/Madrid", rotulo: "Madrid (Spain)" },
  { codigo: "Europe/Rome", rotulo: "Rome (Italy)" },
  { codigo: "America/New_York", rotulo: "New York (USA)" },
  { codigo: "America/Los_Angeles", rotulo: "Los Angeles (USA)" },
  { codigo: "UTC", rotulo: "UTC" },
];

export const ONBOARDING_TIME_ZONES: { id: string; cidade: string }[] = [
  { id: "America/Sao_Paulo", cidade: "São Paulo, Rio, Brasília, South and Southeast" },
  { id: "America/Recife", cidade: "Recife, Salvador, Fortaleza, and Northeast" },
  { id: "America/Belem", cidade: "Belém and Pará" },
  { id: "America/Manaus", cidade: "Manaus and Amazonas" },
  { id: "America/Cuiaba", cidade: "Cuiabá and Mato Grosso" },
  { id: "America/Rio_Branco", cidade: "Rio Branco and Acre" },
  { id: "America/Asuncion", cidade: "Asunción" },
  { id: "America/Argentina/Buenos_Aires", cidade: "Buenos Aires" },
  { id: "America/Montevideo", cidade: "Montevideo" },
  { id: "America/Santiago", cidade: "Santiago" },
  { id: "America/La_Paz", cidade: "La Paz" },
  { id: "America/Lima", cidade: "Lima" },
  { id: "America/Bogota", cidade: "Bogotá" },
  { id: "America/Guayaquil", cidade: "Quito and Guayaquil" },
  { id: "America/Mexico_City", cidade: "Mexico City" },
  { id: "Europe/Lisbon", cidade: "Lisbon" },
  { id: "Europe/Madrid", cidade: "Madrid" },
  { id: "Europe/Rome", cidade: "Rome" },
  { id: "America/New_York", cidade: "New York" },
  { id: "America/Los_Angeles", cidade: "Los Angeles" },
  { id: "UTC", cidade: "Other (universal time)" },
];

export const DEFAULT_TIME_ZONE = "America/Sao_Paulo";

export function validTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function isUsableTimeZone(...candidates: (string | null | undefined)[]): string {
  for (const raw of candidates) {
    const tz = raw?.trim() ?? "";
    if (tz !== "" && validTimeZone(tz)) return tz;
  }
  return DEFAULT_TIME_ZONE;
}

export function offeredTimeZoneOrDefault(tz: string | null | undefined): string {
  const candidate = tz?.trim() ?? "";
  return OFFERED_TIME_ZONES.some((f) => f.codigo === candidate) ? candidate : DEFAULT_TIME_ZONE;
}

export function timeZoneCity(timezone: string): string {
  const last = timezone.split("/").at(-1) ?? timezone;
  return last.replace(/_/g, " ");
}
