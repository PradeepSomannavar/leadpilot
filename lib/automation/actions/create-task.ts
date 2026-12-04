
import { registerAction } from "@/lib/automation/actions";
import { portaDaAplicacao } from "@/lib/db";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { criarTarefaInterna, type AtribuicaoDaTarefa } from "@/lib/tarefas/criar-tarefa";

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const title = typeof config.titulo === "string" ? config.titulo : "";
  const expiresInDays = typeof config.vence_em_dias === "number" ? config.vence_em_dias : null;
  const priority = typeof config.prioridade === "string" ? config.prioridade : null;
  const assignA = assignment(config.atribuir_a);

  const lead = ctx.context.lead as { id: string } | undefined;
  const contact = ctx.context.contact as { id: string } | undefined;

  if (!title || expiresInDays === null || !assignA || !priority) {
    return { type: "create_task", status: "skipped", detail: { reason: "missing_input" } };
  }
  if (!lead && !contact) {
    return { type: "create_task", status: "skipped", detail: { reason: "no_target" } };
  }

  const resultado = await criarTarefaInterna(portaDaAplicacao(), {
    organizationId: ctx.organizationId,
    titulo: title,
    venceEmDias: expiresInDays,
    atribuirA: assignA,
    prioridade: priority as "low" | "medium" | "high" | "urgent",
    leadId: lead?.id ?? null,
    contactId: contact?.id ?? null,
    descricao: `Regra: ${ctx.ruleName}`,
    origem: `automation:${ctx.ruleId}`,
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {


    if (resultado.codigo === "falha") {
      return { type: "create_task", status: "failed", error: resultado.erro ?? "falha" };
    }
    return {
      type: "create_task",
      status: "skipped",
      detail: { reason: resultado.codigo },
    };
  }

  return {
    type: "create_task",
    status: "success",
    detail: { task_id: resultado.tarefa_id, assigned_to: resultado.assigned_to },
  };
}


function assignment(raw: unknown): AtribuicaoDaTarefa | null {
  if (raw === "dono_do_lead") return "dono_do_lead";
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const userId = (raw as { usuario_id?: unknown }).usuario_id;
    if (typeof userId === "string" && userId.trim()) {
      return { usuario_id: userId.trim() };
    }
  }
  return null;
}

registerAction({ type: "create_task", execute });
