
export const KIND_CANAL_MUDO = "canal_mudo_sem_numero" as const;

export const DIAS_ATE_AVISAR = 3;

export interface CanalParaAvaliar {
  id: string;
  organization_id: string;
  status: string | null;
  archived_at: string | null;
  last_status_change_at: string | null;
  metadata: Record<string, unknown> | null;
}

export type DesfechoDoCanal =
  | { acao: "avisar"; diasMudo: number }
  | { acao: "resolver"; motivo: MotivoDaResolucao }
  | { acao: "aguardar" };

export type MotivoDaResolucao =
  | "ganhou_numero"
  | "saiu_do_modo_de_teste"
  | "canal_arquivado";

export function numerosAutorizados(metadata: Record<string, unknown> | null): string[] {
  const raw = metadata?.["ai_test_phone_numbers"];
  if (!Array.isArray(raw)) return [];
  return raw.filter((n): n is string => typeof n === "string" && n.trim() !== "");
}

export function emModoDeTeste(metadata: Record<string, unknown> | null): boolean {
  return metadata?.["ai_gate"] === "allowlist";
}

export function avaliarCanal(channel: CanalParaAvaliar, now: Date): DesfechoDoCanal {
  if (channel.archived_at !== null) return { acao: "resolver", motivo: "canal_arquivado" };
  if (!emModoDeTeste(channel.metadata))
    return { acao: "resolver", motivo: "saiu_do_modo_de_teste" };
  if (numerosAutorizados(channel.metadata).length > 0)
    return { acao: "resolver", motivo: "ganhou_numero" };
  if (channel.status !== "WORKING") return { acao: "aguardar" };

  const since = channel.last_status_change_at;
  if (since === null) return { acao: "aguardar" };
  const start = new Date(since).getTime();
  if (Number.isNaN(start)) return { acao: "aguardar" };

  const daysMuted = Math.floor((now.getTime() - start) / 86_400_000);
  return daysMuted >= DIAS_ATE_AVISAR ? { acao: "avisar", diasMudo: daysMuted } : { acao: "aguardar" };
}
