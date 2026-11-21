/** Ação `apply_task_plan` — aplicar um PLANO de tarefas ao negócio (#1752). */
import { registerAction } from "@/lib/automation/actions";
import { portaDaAplicacao } from "@/lib/db";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { aplicarPlanoDeTarefas } from "@/lib/tarefas/plano";

async function execute(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const planoId = typeof config.plano_id === "string" ? config.plano_id.trim() : "";

  const lead = ctx.context.lead as { id: string } | undefined;

  if (!planoId) {
    return { type: "apply_task_plan", status: "skipped", detail: { reason: "missing_input" } };
  }
  if (!lead) {
    return { type: "apply_task_plan", status: "skipped", detail: { reason: "no_target" } };
  }

  const resultado = await aplicarPlanoDeTarefas(portaDaAplicacao(), {
    organizationId: ctx.organizationId,
    leadId: lead.id,
    planoId,
    origem: `automation:${ctx.ruleId}`,
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {
    // Mesma régua do `create_task`: falha de INSERT/leitura é `failed` (infra,
    // reenviar adianta);
    if (resultado.codigo === "falha") {
      return { type: "apply_task_plan", status: "failed", error: resultado.erro ?? "falha" };
    }
    return {
      type: "apply_task_plan",
      status: "skipped",
      detail: { reason: resultado.codigo },
    };
  }

  return {
    type: "apply_task_plan",
    status: "success",
    detail: {
      plano_id: planoId,
      ja_aplicado: resultado.ja_aplicado,
      tarefas: resultado.tarefa_ids.length,
      task_ids: resultado.tarefa_ids,
    },
  };
}

registerAction({ type: "apply_task_plan", execute });
