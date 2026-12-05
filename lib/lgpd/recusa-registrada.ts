
export type RejectionPurpose = "marketing" | "transactional" | "profiling";

export function recordedRejection(consent: unknown, purpose: RejectionPurpose = "marketing"): boolean {
  if (!consent || typeof consent !== "object") return false;
  const f = (consent as Record<string, unknown>)[purpose];
  if (!f || typeof f !== "object") return false;
  const r = f as Record<string, unknown>;
  return !!r.declined_at || r.granted === false;
}
