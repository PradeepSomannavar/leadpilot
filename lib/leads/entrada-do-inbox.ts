/**
 * A ENTRADA DAS CONVERSAS DO INBOX (#3011) — o ajuste do funil lido por UMA
 * régua só.
 */
import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";

export interface EntradaDoInboxDeclarada {
  /**
   * Só o `true` EXPLÍCITO liga — a régua de `settings.crm.cliente_pela_agenda`.
   * Ausente, `false` ou qualquer outro valor é o comportamento de sempre:
   */
  ativa: boolean;
  /** A etapa declarada, mesmo com o ajuste DESLIGADO. */
  stage_id: string | null;
}

/** Lê o bloco `entrada_do_inbox` das configurações de um funil. Nunca lança. */
export function entradaDoInboxDeclarada(settings: unknown): EntradaDoInboxDeclarada {
  const bruto = (settings as { entrada_do_inbox?: unknown } | null | undefined)?.entrada_do_inbox;
  const lido = pipelineConfigPatchSchema.shape.entrada_do_inbox.safeParse(bruto);
  if (!lido.success || !lido.data) return { ativa: false, stage_id: null };
  const stageId = lido.data.stage_id;
  return {
    ativa: lido.data.ativa === true,
    stage_id: typeof stageId === "string" && stageId !== "" ? stageId : null,
  };
}
