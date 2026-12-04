export type StatusConvite = "pendente" | "aceito" | "expirado" | "revogado";

export interface CamposDeStatus {
  accepted_at: string | null;
  revoked_at: string | null;
  expires_at: string;
}

export function statusConvite(row: CamposDeStatus, now: number = Date.now()): StatusConvite {
  if (row.revoked_at) return "revogado";
  if (row.accepted_at) return "aceito";
  if (Date.parse(row.expires_at) <= now) return "expirado";
  return "pendente";
}

export function conviteEstaEmAberto(row: CamposDeStatus, now?: number): boolean {
  const s = statusConvite(row, now);
  return s === "pendente" || s === "expirado";
}
