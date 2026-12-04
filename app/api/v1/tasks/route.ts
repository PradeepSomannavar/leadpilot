import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET  /api/v1/tasks — the organization's tasks, ordered by due date.
 * POST /api/v1/tasks — creates a task.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { ifDepartmentsDisabled } from "@/lib/atendimento/setores-modulo";
import { requireRole } from "@/lib/auth/require-role";
import { organizationTimeZone } from "@/lib/automation/cron-de-data";
import { traduzir } from "@/lib/i18n/dicionario";
import { portaDaAplicacao } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";
import { registraAtividadeDaTarefa } from "@/lib/tarefas/atividade";
import { conferirDemanda } from "@/lib/tarefas/demanda";
import { normalizarRegra, proximaOcorrencia, regraDeRecorrenciaSchema, regraParaGravar } from "@/lib/tarefas/recorrencia";
import { conferirResponsavel } from "@/lib/tarefas/responsavel";
import {
  PRIORIDADES_DA_TAREFA,
  SITUACOES_ABERTAS_DA_TAREFA,
  SITUACOES_DA_TAREFA,
  type Tarefa,
} from "@/lib/tarefas/tipos";

export const dynamic = "force-dynamic";

/**
 * The list cap — and the maximum `?limite=` accepts. It is named because it now
 * has two readers (the `.limit()` default and the parameter validation):
 */
const MAX_LIMIT = 500;

/** The columns the UI reads. Explicit so `select *` does not leak a new column. */
const COLUMNS =
  "id, organization_id, title, description, due_date, priority, status, lead_id, contact_id, demanda_id, assigned_to, created_by, recurrence, created_at, updated_at, lead:crm_leads(id, title)";

/**
 * With the pipeline filter `lead` becomes an INNER JOIN: PostgREST only filters by a column of an
 * embedded resource if the embedded one is mandatory;
 */
const COLUMNS_WITH_PIPELINE = COLUMNS.replace("lead:crm_leads(", "lead:crm_leads!inner(");

const creationSchema = z.object({
  title: z.string().trim().min(1).max(255),
  description: z.string().max(5000).nullable().optional(),
  due_date: z.string().datetime({ offset: true }).nullable().optional(),
  priority: z.enum(PRIORIDADES_DA_TAREFA).default("medium"),
  status: z.enum(SITUACOES_DA_TAREFA).default("pending"),
  lead_id: z.string().uuid().nullable().optional(),
  contact_id: z.string().uuid().nullable().optional(),
  // The link to the request's SUBJECT (#2818): it is what makes a task
  // created from inside the conversation come back to the screen of whoever must fulfil it. …
  demanda_id: z.string().uuid().nullable().optional(),
  assigned_to: z.string().uuid().nullable().optional(),
  /**
   * The SERIES (#4595). Absent/null = a one-off task, exactly as before.
   * `dias` is the weekday in the ORGANIZATION's timezone and `hora` is wall-clock time.
   */
  recurrence: regraDeRecorrenciaSchema.nullable().optional(),
});

const listSchema = z.object({
  status: z.enum(SITUACOES_DA_TAREFA).optional(),
  priority: z.enum(PRIORIDADES_DA_TAREFA).optional(),
  lead_id: z.string().uuid().optional(),
  contact_id: z.string().uuid().optional(),
  /** The tasks of ONE request — the inbox's "Tasks of this request" section. */
  demanda_id: z.string().uuid().optional(),
  due_from: z.string().datetime({ offset: true }).optional(),
  due_to: z.string().datetime({ offset: true }).optional(),
  /** "abertas" = what still needs action. It is the UI default. */
  aberto: z.enum(["true", "false"]).optional(),
  /**
   * WHOSE task it is: `me` (the session user, resolved here), `ninguem`
   * (no assignee) or a member's id.
   */
  assigned_to: z.union([z.literal("me"), z.literal("ninguem"), z.string().uuid()]).optional(),
  /**
   * Only the tasks of deals in THIS pipeline (`crm_leads.pipeline_id`). The task has no pipeline
   * of its own:
   */
  pipeline_id: z.string().uuid().optional(),
  /**
   * Only the tasks assigned to members of THIS sector (`attendant_sectors`).
   * It lets the tax, accounting, HR and IT teams filter their own queue.
   */
  sector_id: z.string().uuid().optional(),
  /**
   * Row cap for this search (#4028). It exists because the BOARD view draws
   * every column at once and would ask for the whole base:
   */
  limite: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("viewer", { requestId, resource: "crm_tasks" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = listSchema.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid parameters."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }
  const filters = parsed.data;

  const supabase = await createClient();
  // ⚠️ `organization_id` by hand even with RLS on: it is the CLAUDE.md rule, and
  // it is not redundant — the day this route switches to the admin client …
  let query = supabase
    .from("crm_tasks")
    .select(filters.pipeline_id ? COLUMNS_WITH_PIPELINE : COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("due_date", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .limit(filters.limite ?? MAX_LIMIT);

  if (filters.status) query = query.eq("status", filters.status);
  if (filters.priority) query = query.eq("priority", filters.priority);
  if (filters.lead_id) query = query.eq("lead_id", filters.lead_id);
  if (filters.contact_id) query = query.eq("contact_id", filters.contact_id);
  if (filters.demanda_id) query = query.eq("demanda_id", filters.demanda_id);
  if (filters.due_from) query = query.gte("due_date", filters.due_from);
  if (filters.due_to) query = query.lte("due_date", filters.due_to);
  if (filters.aberto === "true") query = query.in("status", [...SITUACOES_ABERTAS_DA_TAREFA]);
  if (filters.assigned_to === "me") query = query.eq("assigned_to", authz.user.id);
  else if (filters.assigned_to === "ninguem") query = query.is("assigned_to", null);
  else if (filters.assigned_to) query = query.eq("assigned_to", filters.assigned_to);
  if (filters.pipeline_id) query = query.eq("lead.pipeline_id", filters.pipeline_id);

  if (filters.sector_id) {
    // Sectors is an optional module (doc 213): turned off, the filter does not exist —
    // the same response as the sector routes, instead of filtering by data the …
    const disabled = await ifDepartmentsDisabled(requestId);
    if (disabled) return disabled;
    const { data: sectorMembers, error: sectorError } = await supabase
      .from("attendant_sector_members")
      .select("user_id")
      .eq("sector_id", filters.sector_id)
      .eq("organization_id", authz.org.orgId);
    if (sectorError) {
      return fail("internal_error", t("Error listing the tasks."), 500, { requestId });
    }
    const ids = (sectorMembers ?? []).map((m: { user_id: string }) => m.user_id);
    // Sector with nobody in it: no task belongs to it.
    if (ids.length === 0) return ok({ tasks: [] as Tarefa[] }, { requestId });
    query = query.in("assigned_to", ids);
  }

  const { data, error } = await query;
  if (error) {
    return fail("internal_error", t("Error listing the tasks."), 500, { requestId });
  }

  return ok({ tasks: (data ?? []) as unknown as Tarefa[] }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // `agent` and not `manager`: creating a task is the gesture of whoever SERVES, every day.
  const authz = await requireRole("agent", { requestId, resource: "crm_tasks" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const parsed = creationSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  if (parsed.data.assigned_to) {
    // The `assigned_to` foreign key only points at `auth.users`: without this check, an id from
    // another organization (or from someone who left the team) would save without error.
    const verdict = await conferirResponsavel(
      portaDaAplicacao(),
      authz.org.orgId,
      parsed.data.assigned_to,
    );
    if (verdict === "falha_na_consulta") {
      return fail("internal_error", t("Error saving the task."), 500, { requestId });
    }
    if (verdict === "fora_da_equipe") {
      return fail("validation_failed", t("The chosen assignee is not on the team."), 422, {
        requestId,
      });
    }
  }

  const supabase = await createClient();

  if (parsed.data.demanda_id) {
    // The foreign key does not go through RLS: without this check, a request from
    // another organization would save without error. The rule lives in `lib/tarefas/demanda.ts`.
    const verdict = await conferirDemanda(
      portaDaAplicacao(),
      authz.org.orgId,
      parsed.data.demanda_id,
    );
    if (verdict === "falha_na_consulta") {
      return fail("internal_error", t("Error saving the task."), 500, { requestId });
    }
    if (verdict === "fora_da_organizacao") {
      return fail("validation_failed", t("The linked deal, contact or request doesn't exist."), 422, {
        requestId,
      });
    }
    if (verdict === "encerrada") {
      return fail("state_conflict", t("This request has already been closed. Create the task in a request that's in progress."), 409, {
        requestId,
      });
    }
  }

  // ═══ THE REPEATING SERIES (#4595) ═══
  let recurrence: ReturnType<typeof regraParaGravar> | null = null;
  let dueDate = parsed.data.due_date ?? null;
  if (parsed.data.recurrence) {
    const rule = normalizarRegra(parsed.data.recurrence);
    if (!rule) {
      return fail("validation_failed", t("Choose at least one day of the week and a time."), 422, {
        requestId,
      });
    }
    recurrence = regraParaGravar(rule);
    if (!dueDate) {
      const [organization] = await portaDaAplicacao().query<{ timezone: string | null }>(
        "select timezone from organizations where id = $1 limit 1",
        [authz.org.orgId],
      );
      const next = proximaOcorrencia(rule, new Date(), organizationTimeZone(organization?.timezone));
      dueDate = next ? next.toISOString() : null;
    }
  }

  const { data, error } = await supabase
    .from("crm_tasks")
    .insert({
      ...parsed.data,
      due_date: dueDate,
      recurrence,
      organization_id: authz.org.orgId,
      created_by: authz.user.id,
    })
    .select(COLUMNS)
    .single();

  if (error) {
    // 23503 = deal, contact or request deleted in between, between the choice and
    // the save. The refusal names the fields because the reader is the one who chose in the UI.
    if (error.code === "23503") {
      return fail("validation_failed", t("The linked deal, contact or request doesn't exist."), 422, {
        requestId,
      });
    }
    return fail("internal_error", t("Error saving the task."), 500, { requestId });
  }

  const task = data as unknown as Tarefa;

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "crm_task.created",
    resourceType: "crm_tasks",
    resourceId: task.id,
    requestId,
    metadata: { due_date: task.due_date, priority: task.priority },
  });

  // The return loop: a task attached to a deal shows up on its timeline.
  await registraAtividadeDaTarefa(portaDaAplicacao(), {
    organizationId: authz.org.orgId,
    tarefa: task,
    tipo: "task_created",
    actor: { type: "user", id: authz.user.id },
  });

  return ok({ task: task }, { requestId, status: 201 });
}
