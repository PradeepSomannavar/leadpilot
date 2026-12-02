import type { Db } from "@/lib/db";

import type { Actor } from "@/lib/api/handlers/types";
import {
  buildLeadActivityRow,
  type EmitLeadActivityInput,
} from "@/lib/leads/activity-emitter";
import type { Tarefa } from "@/lib/tarefas/tipos";


export async function insereAtividadeDoLead(
  db: Db,
  input: EmitLeadActivityInput,
): Promise<{ ok: boolean; error?: string }> {
  const row = buildLeadActivityRow(input);

  try {
    await db.query(
      `insert into crm_lead_activities
         (organization_id, lead_id, contact_id, type, source_module, source_id,
          actor_kind, actor_agent_id, performed_by_user_id, reason, evidence, payload)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        row.organization_id,
        row.lead_id,
        row.contact_id,
        row.type,
        row.source_module,
        row.source_id,
        row.actor_kind,
        row.actor_agent_id,
        row.performed_by_user_id,
        row.reason,
        row.evidence,
        row.payload,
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
  if (!args.tarefa.lead_id) return { ok: true };

  return insereAtividadeDoLead(db, {
    organizationId: args.organizationId,
    leadId: args.tarefa.lead_id,
    contactId: args.tarefa.contact_id,
    type: args.tipo,
    sourceModule: "tarefas",
    sourceId: args.tarefa.id,
    actor: args.actor,
    reason: args.tarefa.title.slice(0, 200),
    payload: {
      due_date: args.tarefa.due_date,
      priority: args.tarefa.priority,
    },
  });
}
