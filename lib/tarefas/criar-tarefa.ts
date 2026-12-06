import type { Db } from "@/lib/db";

import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { contactName } from "@/lib/contacts/rotulo-do-contato";
import { truncate } from "@/lib/notifications/push_payload";
import { sendPushToUser } from "@/lib/notifications/web_push";
import { recordTaskActivity } from "@/lib/tarefas/atividade";
import { MY_TASKS_HREF, TASK_PRIORITIES, type TaskPriority } from "@/lib/tarefas/tipos";

export type TaskAssignment = "dono_do_lead" | { usuario_id: string };

export interface TaskRequest {
  organizationId: string;
  titulo: string;
  venceEmDias: number;
  atribuirA: TaskAssignment;
  prioridade: TaskPriority;
  leadId?: string | null;
  contactId?: string | null;
  descricao?: string | null;
  origem: string;
  requestId?: string;
  agora?: Date;
}

export type TaskResult =
  | { ok: true; tarefa_id: string; assigned_to: string | null }
  | { ok: false; codigo: "sem_alvo" | "sem_dono" | "titulo_vazio" | "falha"; erro?: string };

export type RequestLead = {
  id: string;
  title?: string | null;
  contact_id?: string | null;
  owner_user_id?: string | null;
};

export type RequestContact = {
  id: string;
  name?: string | null;
  display_name?: string | null;
};

export function interpolateTitle(
  titleLocal: string,
  values: { lead?: RequestLead | null; contact?: RequestContact | null },
): string {
  const leadTitle = values.lead?.title?.trim() ?? "";
  const contactNameValue = contactName(values.contact) ?? "";
  return titleLocal
    .replaceAll("{{lead.title}}", leadTitle)
    .replaceAll("{{contact.name}}", contactNameValue)
    .trim();
}

export function configRejection(
  assignA: TaskAssignment,
  titleLocal2: string,
  valuesLocal: { lead?: RequestLead | null; contact?: RequestContact | null },
): "sem_dono" | "titulo_vazio" | null {
  const assigned =
    typeof assignA === "object" ? assignA.usuario_id : (valuesLocal.lead?.owner_user_id ?? null);
  if (!assigned) return "sem_dono";
  if (!interpolateTitle(titleLocal2, valuesLocal)) return "titulo_vazio";
  return null;
}

async function readRow<T>(
  db: Db,
  sql: string,
  parameters: readonly unknown[],
): Promise<T | null> {
  try {
    return await db.queryOne<T>(sql, parameters);
  } catch {
    return null;
  }
}

function messageOfError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export async function createInternalTask(
  db: Db,
  request: TaskRequest,
): Promise<TaskResult> {
  const now = request.agora ?? new Date();

  const lead = request.leadId
    ? await readRow<RequestLead>(
        db,
        `select id, title, contact_id, owner_user_id
           from crm_leads
          where id = $1
            and organization_id = $2
          limit 1`,
        [request.leadId, request.organizationId],
      )
    : null;

  const contactId = request.contactId ?? lead?.contact_id ?? null;
  const contact = contactId
    ? await readRow<RequestContact>(
        db,
        `select id, name, display_name
           from contacts
          where id = $1
            and organization_id = $2
          limit 1`,
        [contactId, request.organizationId],
      )
    : null;

  if (!lead && !contact) {
    return { ok: false, codigo: "sem_alvo" };
  }

  const rejection = configRejection(request.atribuirA, request.titulo, { lead, contact });
  if (rejection) return { ok: false, codigo: rejection };

  const assignedTo =
    typeof request.atribuirA === "object" ? request.atribuirA.usuario_id : (lead?.owner_user_id ?? null);
  const titleLocal3 = interpolateTitle(request.titulo, { lead, contact });

  const dueDate = new Date(now.getTime() + request.venceEmDias * 86_400_000).toISOString();

  let taskId: string;
  try {
    const createdItems = await db.query<{ id: string }>(
      `insert into crm_tasks
         (organization_id, title, description, due_date, priority, status,
          lead_id, contact_id, assigned_to, created_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       returning id`,
      [
        request.organizationId,
        titleLocal3,
        request.descricao ?? null,
        dueDate,
        request.prioridade,
        "pending",
        lead?.id ?? null,
        contactId,
        assignedTo,
        null,
      ],
    );

    const created = createdItems[0];
    if (!created) return { ok: false, codigo: "falha" };
    taskId = created.id;
  } catch (err) {
    return { ok: false, codigo: "falha", erro: messageOfError(err) };
  }

  await audit({
    action: "crm_task.created",
    resourceType: "crm_task",
    resourceId: taskId,
    organizationId: request.organizationId,
    metadata: {
      origem: request.origem,
      lead_id: lead?.id ?? null,
      contact_id: contactId,
      assigned_to: assignedTo,
      prioridade: request.prioridade,
      vence_em_dias: request.venceEmDias,
    },
    ...(request.requestId ? { requestId: request.requestId } : {}),
  });

  await recordTaskActivity(db, {
    organizationId: request.organizationId,
    tarefa: {
      id: taskId,
      title: titleLocal3,
      due_date: dueDate,
      priority: request.prioridade,
      lead_id: lead?.id ?? null,
      contact_id: contactId,
    },
    tipo: "task_created",
    actor: { type: "webhook_source", id: request.origem },
  });

  if (assignedTo) {
    try {
      await sendPushToUser(request.organizationId, assignedTo, {
        title: "New task",
        body: truncate(titleLocal3),
        tag: `task:${taskId}`,
        href: MY_TASKS_HREF,
      });
    } catch (err) {
      logger.warn("task_push_failed", {
        organization_id: request.organizationId,
        task_id: taskId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { ok: true, tarefa_id: taskId, assigned_to: assignedTo };
}

export function resultReason(result: TaskResult): string | null {
  return result.ok ? null : result.codigo;
}

export function isValidPriority(v: unknown): v is TaskPriority {
  return typeof v === "string" && (TASK_PRIORITIES as readonly string[]).includes(v);
}
