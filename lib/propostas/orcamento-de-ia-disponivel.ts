// lib/propostas/orcamento-de-ia-disponivel.ts
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  decidirOrcamento,
  normalizarModoDeOrcamento,
  LIMIAR_PADRAO_PCT,
  type ChaveDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";

export interface OrcamentoDeIaDisponivel {
  disponivel: boolean;
  motivo: string | null;
}

/**
 * N5 — checagem SÓ DE LEITURA do orçamento de IA (nunca abre aviso na
 * Central;
 */
export async function orcamentoDeIaDisponivel(
  db: SupabaseClient,
  organizationId: string,
  chave: ChaveDeOrcamento = "on",
  purpose = "proposal_assistant",
): Promise<OrcamentoDeIaDisponivel> {
  try {
    const { data: orcamento } = await db
      .from("ai_budgets")
      .select("monthly_limit_cents, enforcement_mode, enforcement_effective_at, alarm_threshold_pct")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (!orcamento) return { disponivel: true, motivo: null };

    const modo = normalizarModoDeOrcamento(
      (orcamento as { enforcement_mode?: string | null }).enforcement_mode ?? null,
    );
    // 'off' resolve para 'seguir' sem precisar de mais nada — e poupa o rpc.
    if (modo === "off") return { disponivel: true, motivo: null };

    const { data: gasto } = await db.rpc("fn_gasto_de_ia_do_mes", { p_org: organizationId });

    const agora = new Date();
    const inicioDoMes = new Date(agora.getFullYear(), agora.getMonth(), 1).toISOString();
    const { data: avisos } = await db
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("kind", "budget_warning")
      .gte("created_at", inicioDoMes)
      .limit(1);

    const o = orcamento as {
      monthly_limit_cents?: number | string | null;
      enforcement_effective_at?: string | null;
      alarm_threshold_pct?: number | null;
    };
    const veredito = decidirOrcamento({
      modo,
      tetoCents: Number(o.monthly_limit_cents ?? 0),
      gastoCents: Number(gasto ?? 0),
      efetivoEm: o.enforcement_effective_at ? new Date(o.enforcement_effective_at) : null,
      agora,
      purpose,
      chave,
      limiarPct: o.alarm_threshold_pct ?? LIMIAR_PADRAO_PCT,
      avisadoNesteMes: (avisos?.length ?? 0) > 0,
    });

    if (veredito.acao === "bloquear") {
      return {
        disponivel: false,
        motivo:
          "This organization's monthly AI budget has been reached. Adjust the limit in AI usage › Budget, or wait for the month to roll over.",
      };
    }
    return { disponivel: true, motivo: null };
  } catch {
    return { disponivel: true, motivo: null };
  }
}
