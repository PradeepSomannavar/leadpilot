/** Ação `create_task` — o lembrete interno da automação (#1540). */
import { registerAction } from "@/lib/automation/actions";
import { portaDaAplicacao } from "@/lib/db";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import { criarTarefaInterna, type AtribuicaoDaTarefa } from "@/lib/tarefas/criar-tarefa";

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  const titulo = typeof config.titulo === "string" ? config.titulo : "";
  const venceEmDias = typeof config.vence_em_dias === "number" ? config.vence_em_dias : null;
  const prioridade = typeof config.prioridade === "string" ? config.prioridade : null;
  const atribuirA = atribuicao(config.atribuir_a);

  const lead = ctx.context.lead as { id: string } | undefined;
  const contact = ctx.context.contact as { id: string } | undefined;

  if (!titulo || venceEmDias === null || !atribuirA || !prioridade) {
    return { type: "create_task", status: "skipped", detail: { reason: "missing_input" } };
  }
  if (!lead && !contact) {
    return { type: "create_task", status: "skipped", detail: { reason: "no_target" } };
  }

  const resultado = await criarTarefaInterna(portaDaAplicacao(), {
    organizationId: ctx.organizationId,
    titulo,
    venceEmDias,
    atribuirA,
    prioridade: prioridade as "low" | "medium" | "high" | "urgent",
    leadId: lead?.id ?? null,
    contactId: contact?.id ?? null,
    descricao: `Regra: ${ctx.ruleName}`,
    origem: `automation:${ctx.ruleId}`,
    requestId: ctx.requestId,
  });

  if (!resultado.ok) {
    // `sem_dono`/`titulo_vazio` são recusa de CONFIGURAÇÃO e não falha de
    // infra:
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

/** `dono_do_lead` (nominal) ou `{ usuario_id }` — o resto é configuração torta. */
function atribuicao(bruto: unknown): AtribuicaoDaTarefa | null {
  if (bruto === "dono_do_lead") return "dono_do_lead";
  if (bruto && typeof bruto === "object" && !Array.isArray(bruto)) {
    const usuarioId = (bruto as { usuario_id?: unknown }).usuario_id;
    if (typeof usuarioId === "string" && usuarioId.trim()) {
      return { usuario_id: usuarioId.trim() };
    }
  }
  return null;
}

registerAction({ type: "create_task", execute });
