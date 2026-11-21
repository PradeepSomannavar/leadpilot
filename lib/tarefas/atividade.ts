import type { Db } from "@/lib/db";

import type { Actor } from "@/lib/api/handlers/types";
import {
  buildLeadActivityRow,
  type EmitLeadActivityInput,
} from "@/lib/leads/activity-emitter";
import type { Tarefa } from "@/lib/tarefas/tipos";

/** O LAÇO DE RETORNO DA TAREFA (invariante 7 do Sistema Vivo). */

/** O INSERT de uma linha em `crm_lead_activities` — nunca lança. */
export async function insereAtividadeDoLead(
  db: Db,
  input: EmitLeadActivityInput,
): Promise<{ ok: boolean; error?: string }> {
  const linha = buildLeadActivityRow(input);

  try {
    await db.query(
      `insert into crm_lead_activities
         (organization_id, lead_id, contact_id, type, source_module, source_id,
          actor_kind, actor_agent_id, performed_by_user_id, reason, evidence, payload)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        linha.organization_id,
        linha.lead_id,
        linha.contact_id,
        linha.type,
        linha.source_module,
        linha.source_id,
        linha.actor_kind,
        linha.actor_agent_id,
        linha.performed_by_user_id,
        linha.reason,
        linha.evidence,
        linha.payload,
      ],
    );

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function registraAtividadeDaTarefa(
  db: Db,
  args: {
    organizationId: string;
    tarefa: Pick<Tarefa, "id" | "title" | "due_date" | "priority" | "lead_id" | "contact_id">;
    tipo: "task_created" | "task_completed";
    actor: Actor;
  },
): Promise<{ ok: boolean; error?: string }> {
  // Sem negócio não há linha do tempo onde escrever: `crm_lead_activities.lead_id`
  // é `not null`.
  if (!args.tarefa.lead_id) return { ok: true };

  return insereAtividadeDoLead(db, {
    organizationId: args.organizationId,
    leadId: args.tarefa.lead_id,
    contactId: args.tarefa.contact_id,
    type: args.tipo,
    sourceModule: "tarefas",
    sourceId: args.tarefa.id,
    actor: args.actor,
    // O título é texto que o operador escreveu SOBRE ESTE negócio — a mesma
    // classe do `reason` que a Agenda já grava.
    reason: args.tarefa.title.slice(0, 200),
    payload: {
      due_date: args.tarefa.due_date,
      priority: args.tarefa.priority,
    },
  });
}
