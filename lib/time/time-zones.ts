
export const OFFERED_TIME_ZONES: { codigo: string; rotulo: string }[] = [
  { codigo: "Asia/Kolkata", rotulo: "India (IST — Mumbai, Delhi, Bengaluru)" },
  { codigo: "UTC", rotulo: "UTC" },
  { codigo: "America/New_York", rotulo: "New York (USA — Eastern)" },
  { codigo: "America/Chicago", rotulo: "Chicago (USA — Central)" },
  { codigo: "America/Los_Angeles", rotulo: "Los Angeles (USA — Pacific)" },
  { codigo: "Europe/London", rotulo: "London (UK)" },
  { codigo: "Europe/Berlin", rotulo: "Berlin / Paris (Central Europe)" },
  { codigo: "Asia/Dubai", rotulo: "Dubai (UAE)" },
  { codigo: "Asia/Singapore", rotulo: "Singapore" },
  { codigo: "Asia/Tokyo", rotulo: "Tokyo (Japan)" },
  { codigo: "Australia/Sydney", rotulo: "Sydney (Australia)" },
  { codigo: "America/Toronto", rotulo: "Toronto (Canada)" },
  { codigo: "America/Sao_Paulo", rotulo: "São Paulo (Brazil)" },
  { codigo: "America/Mexico_City", rotulo: "Mexico City (Mexico)" },
];

export const ONBOARDING_TIME_ZONES: { id: string; cidade: string }[] = [
  { id: "Asia/Kolkata", cidade: "India (IST — Mumbai, Delhi, Bengaluru)" },
  { id: "UTC", cidade: "UTC (Universal Time)" },
  { id: "America/New_York", cidade: "New York (US Eastern)" },
  { id: "America/Chicago", cidade: "Chicago (US Central)" },
  { id: "America/Los_Angeles", cidade: "Los Angeles (US Pacific)" },
  { id: "Europe/London", cidade: "London (UK)" },
  { id: "Europe/Berlin", cidade: "Berlin / Paris (Central Europe)" },
  { id: "Asia/Dubai", cidade: "Dubai (UAE)" },
  { id: "Asia/Singapore", cidade: "Singapore" },
  { id: "Asia/Tokyo", cidade: "Tokyo" },
  { id: "Australia/Sydney", cidade: "Sydney" },
  { id: "America/Toronto", cidade: "Toronto" },
  { id: "America/Sao_Paulo", cidade: "São Paulo" },
  { id: "America/Mexico_City", cidade: "Mexico City" },
];

export const DEFAULT_TIME_ZONE = "Asia/Kolkata";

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
