export type InvitationStatus = "pendente" | "aceito" | "expirado" | "revogado";

export interface StatusFields {
  accepted_at: string | null;
  revoked_at: string | null;
  expires_at: string;
}

export function invitationStatus(row: StatusFields, now: number = Date.now()): InvitationStatus {
  if (row.revoked_at) return "revogado";
  if (row.accepted_at) return "aceito";
  if (Date.parse(row.expires_at) <= now) return "expirado";
  return "pendente";
}

export function isInvitationOpen(row: StatusFields, now?: number): boolean {
  const s = invitationStatus(row, now);
  return s === "pendente" || s === "expirado";
}
