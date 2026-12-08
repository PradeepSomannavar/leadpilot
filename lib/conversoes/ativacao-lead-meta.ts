const ISO_WITH_ZONE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/;

function microsOfDatabase(value: unknown): bigint | null {
  if (typeof value !== "string") return null;
  const parts = ISO_WITH_ZONE.exec(value);
  if (!parts) return null;
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return null;
  const micros = Number((parts[1] ?? "").padEnd(6, "0"));
  return BigInt(millis) * 1000n + BigInt(micros % 1000);
}

export function metaLeadActivation(valueLocal: unknown): bigint | null {
  return microsOfDatabase(valueLocal);
}

export function leadCreatedAfterActivation(activatedInValue: unknown, createdAt: string): boolean {
  const activatedIn = microsOfDatabase(activatedInValue);
  const createdIn = microsOfDatabase(createdAt);
  return activatedIn !== null && createdIn !== null && createdIn > activatedIn;
}
