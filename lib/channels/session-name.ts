
export const WAHA_SESSION_NAME_LIMIT = 54;

const DEFAULT_NAME_OF_SESSION_WAHA = /^[a-zA-Z0-9_-]+$/;

export function shortSessionName(organizationId: string): string {
  return `org_${organizationId.slice(0, 8)}`;
}

export function sessionNameFitsWaha(name: string): boolean {
  return name.length <= WAHA_SESSION_NAME_LIMIT && DEFAULT_NAME_OF_SESSION_WAHA.test(name);
}

export function newSessionName(organizationId: string, unique = crypto.randomUUID()): string {
  return `org_${organizationId.replaceAll("-", "").slice(0, 8)}_${unique.replaceAll("-", "")}`;
}

export function canRenameWahaSession(
  canal: { phone_number?: string | null; status?: string | null },
): boolean {
  return (canal.phone_number ?? null) === null && canal.status !== "WORKING";
}
