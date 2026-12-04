
import { registerAction } from "@/lib/automation/actions";
import { portaDaAplicacao } from "@/lib/db";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { aplicarPlanoDeTarefas } from "@/lib/tarefas/plano";

async function execute(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const planId = typeof config.plano_id === "string" ? config.plano_id.trim() : "";

  const lead = ctx.context.lead as { id: string } | undefined;

  if (!planId) {
    return { type: "apply_task_plan", status: "skipped", detail: { reason: "missing_input" } };
  }
  if (!lead) {
    return { type: "apply_task_plan", status: "skipped", detail: { reason: "no_target" } };
  }

  const resultado = await aplicarPlanoDeTarefas(portaDaAplicacao(), {
    organizationId: ctx.organizationId,
    leadId: lead.id,
    planoId: planId,
    origem: `automation:${ctx.ruleId}`,
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {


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
      plano_id: planId,
      ja_aplicado: resultado.ja_aplicado,
      tarefas: resultado.tarefa_ids.length,
      task_ids: resultado.tarefa_ids,
    },
  };
}

registerAction({ type: "apply_task_plan", execute });
