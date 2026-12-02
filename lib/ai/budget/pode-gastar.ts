
import { getBudgetStatus } from "@/lib/ai/budget/check";
import {
  decidirOrcamento,
  normalizarModoDeOrcamento,
  type RazaoDeSeguir,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export type ConsultaDeOrcamento =
  | {
      pode: true;

      porque: RazaoDeSeguir | "avisar_e_seguir" | "leitura_falhou";
    }
  | { pode: false; porque: "teto_atingido"; gastoCents: number; tetoCents: number };


export async function podeGastarComIa(
  organizationId: string,
  purpose: string,
): Promise<ConsultaDeOrcamento> {
  try {
    const admin = createAdminClient();



    const { data: row, error: rowError } = await admin
      .from("ai_budgets")
      .select("enforcement_mode")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (rowError) {
      logger.warn("ai-budget: modo do orçamento não pôde ser lido — a chamada SEGUE sem teto", {
        organization_id: organizationId,
        purpose,
        causa: rowError.message,
      });
      return { pode: true, porque: "leitura_falhou" };
    }
    const mode = normalizarModoDeOrcamento(
      (row as { enforcement_mode?: string | null } | null)?.enforcement_mode ?? null,
    );
    if (mode === "off") return { pode: true, porque: "modo_desligado" };

    const status = await getBudgetStatus(organizationId);



    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    ).toISOString();
    const { count, error: notificationError } = await admin
      .from("agent_inbox_items")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("kind", "budget_warning")
      .gte("created_at", monthStart);
    if (notificationError) {


      logger.warn("ai-budget: não deu para saber se já houve aviso de orçamento neste mês", {
        organization_id: organizationId,
        purpose,
        causa: notificationError.message,
      });
    }

    const verdict = decidirOrcamento({
      modo: status.enforcement_mode,
      tetoCents: status.monthly_limit_cents,
      gastoCents: status.current_month_consumed_cents,
      efetivoEm:
        status.enforcement_effective_at === null ? null : new Date(status.enforcement_effective_at),
      agora: now,
      purpose,
      chave: status.enforcement_env,
      limiarPct: status.alarm_threshold_pct,
      avisadoNesteMes: !notificationError && (count ?? 0) > 0,
    });

    if (verdict.acao === "seguir") return { pode: true, porque: verdict.porque };
    if (verdict.acao === "avisar_e_seguir") return { pode: true, porque: "avisar_e_seguir" };
    return {
      pode: false,
      porque: "teto_atingido",
      gastoCents: status.current_month_consumed_cents,
      tetoCents: status.monthly_limit_cents,
    };
  } catch (err) {


    logger.warn("ai-budget: consulta do orçamento falhou — a chamada SEGUE sem teto", {
      organization_id: organizationId,
      purpose,
      causa: err instanceof Error ? err.message : String(err),
    });
    return { pode: true, porque: "leitura_falhou" };
  }
}
