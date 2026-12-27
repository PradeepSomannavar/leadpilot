
export const MUTED_CHANNEL_KIND = "canal_mudo_sem_numero" as const;

export const DAYS_BEFORE_NOTICE = 3;

export interface ChannelForEvaluation {
  id: string;
  organization_id: string;
  status: string | null;
  archived_at: string | null;
  last_status_change_at: string | null;
  metadata: Record<string, unknown> | null;
}

export type ChannelOutcome =
  | { acao: "avisar"; diasMudo: number }
  | { acao: "resolver"; motivo: ResolutionReason }
  | { acao: "aguardar" };

export type ResolutionReason =
  | "ganhou_numero"
  | "saiu_do_modo_de_teste"
  | "canal_arquivado";

export function authorizedNumbers(metadata: Record<string, unknown> | null): string[] {
  const raw = metadata?.["ai_test_phone_numbers"];
  if (!Array.isArray(raw)) return [];
  return raw.filter((n): n is string => typeof n === "string" && n.trim() !== "");
}

export function inTestMode(metadata: Record<string, unknown> | null): boolean {
  return metadata?.["ai_gate"] === "allowlist";
}

export function evaluateChannel(channel: ChannelForEvaluation, now: Date): ChannelOutcome {
  if (channel.archived_at !== null) return { acao: "resolver", motivo: "canal_arquivado" };
  if (!inTestMode(channel.metadata))
    return { acao: "resolver", motivo: "saiu_do_modo_de_teste" };
  if (authorizedNumbers(channel.metadata).length > 0)
    return { acao: "resolver", motivo: "ganhou_numero" };
  if (channel.status !== "WORKING") return { acao: "aguardar" };

  const since = channel.last_status_change_at;
  if (since === null) return { acao: "aguardar" };
  const start = new Date(since).getTime();
  if (Number.isNaN(start)) return { acao: "aguardar" };

  const daysMuted = Math.floor((now.getTime() - start) / 86_400_000);
  return daysMuted >= DAYS_BEFORE_NOTICE ? { acao: "avisar", diasMudo: daysMuted } : { acao: "aguardar" };
}
