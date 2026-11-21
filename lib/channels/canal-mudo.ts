/** O CANAL QUE NASCE MUDO NÃO PODE FICAR MUDO EM SILÊNCIO (doc 11, decisão B). */

/** O kind do aviso em `agent_inbox_items` (vocabulário fechado por CHECK). */
export const KIND_CANAL_MUDO = "canal_mudo_sem_numero" as const;

/** Quantos dias de canal ligado e mudo antes de avisar. */
export const DIAS_ATE_AVISAR = 3;

/** O que o cron lê de cada conexão. Só isto, e nada de PII. */
export interface CanalParaAvaliar {
  id: string;
  organization_id: string;
  status: string | null;
  archived_at: string | null;
  last_status_change_at: string | null;
  metadata: Record<string, unknown> | null;
}

export type DesfechoDoCanal =
  /** Ligado, em modo de teste, sem número e assim há dias: o aviso é devido. */
  | { acao: "avisar"; diasMudo: number }
  /** Não é (ou deixou de ser) o caso: aviso aberto deste canal se resolve. */
  | { acao: "resolver"; motivo: MotivoDaResolucao }
  /** Ainda é cedo — ou o canal nem está de pé. Não avisa nem resolve. */
  | { acao: "aguardar" };

/**
 * Por que o aviso deixou de valer. O motivo entra no registro da resolução: sem
 * ele, "o operador resolveu" e "o sistema viu que acabou" ficam iguais.
 */
export type MotivoDaResolucao =
  | "ganhou_numero"
  | "saiu_do_modo_de_teste"
  | "canal_arquivado";

/** Os números de teste autorizados, tolerando metadata malformada. */
export function numerosAutorizados(metadata: Record<string, unknown> | null): string[] {
  const bruto = metadata?.["ai_test_phone_numbers"];
  if (!Array.isArray(bruto)) return [];
  return bruto.filter((n): n is string => typeof n === "string" && n.trim() !== "");
}

/** O canal está no modo de teste? É o `ai_gate` que decide, como no runtime. */
export function emModoDeTeste(metadata: Record<string, unknown> | null): boolean {
  return metadata?.["ai_gate"] === "allowlist";
}

/** A decisão, para UM canal, num instante. */
export function avaliarCanal(canal: CanalParaAvaliar, agora: Date): DesfechoDoCanal {
  if (canal.archived_at !== null) return { acao: "resolver", motivo: "canal_arquivado" };
  if (!emModoDeTeste(canal.metadata))
    return { acao: "resolver", motivo: "saiu_do_modo_de_teste" };
  if (numerosAutorizados(canal.metadata).length > 0)
    return { acao: "resolver", motivo: "ganhou_numero" };
  if (canal.status !== "WORKING") return { acao: "aguardar" };

  const desde = canal.last_status_change_at;
  if (desde === null) return { acao: "aguardar" };
  const inicio = new Date(desde).getTime();
  if (Number.isNaN(inicio)) return { acao: "aguardar" };

  const diasMudo = Math.floor((agora.getTime() - inicio) / 86_400_000);
  return diasMudo >= DIAS_ATE_AVISAR ? { acao: "avisar", diasMudo } : { acao: "aguardar" };
}
