import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * PATCH  /api/v1/tasks/[id] — edits a task.
 * DELETE /api/v1/tasks/[id] — deletes a task.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { applicationPort } from "@/lib/db";
import { createClient } from "@/lib/supabase/server";
import { recordTaskActivity } from "@/lib/tasks/activity";
import { checkRequest } from "@/lib/tasks/request";
import { normalizeRule, recurrenceRuleSchema, ruleToSave } from "@/lib/tasks/recurrence";
import { checkAssignee } from "@/lib/tasks/assignee";
import { TASK_PRIORITIES, TASK_STATUSES, type Task } from "@/lib/tasks/types";

export const dynamic = "force-dynamic";

const COLUMNS =
  "id, organization_id, title, description, due_date, priority, status, lead_id, contact_id, request_id, assigned_to, created_by, recurrence, created_at, updated_at, lead:crm_leads(id, title)";

const editSchema = z
  .object({
    title: z.string().trim().min(1).max(255).optional(),
    description: z.string().max(5000).nullable().optional(),
    due_date: z.string().datetime({ offset: true }).nullable().optional(),
    priority: z.enum(TASK_PRIORITIES).optional(),
    status: z.enum(TASK_STATUSES).optional(),
    lead_id: z.string().uuid().nullable().optional(),
    contact_id: z.string().uuid().nullable().optional(),
    /** Link (`<uuid>`) and unlink (`null`) the request of the conversation (#2818). */
    demanda_id: z.string().uuid().nullable().optional(),
    assigned_to: z.string().uuid().nullable().optional(),
    /**
     * The SERIES (#4595). `null` TURNS OFF the repetition — the series stops generating and the
     * occurrences already born stay in the list, as history.
     */
    recurrence: recurrenceRuleSchema.nullable().optional(),
  })
  // An empty PATCH would save only the `updated_at` and return 200: the UI would say
  // "saved" about an edit that never happened.
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to change." });

interface Contexto {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, ctx: Contexto): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "crm_tasks" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const parsed = editSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid data."), 422, {
      requestId,
      details: parsed.error.flatten().fieldErrors as Record<string, unknown>,
    });
  }

  if (parsed.data.assigned_to) {
    // The `assigned_to` foreign key only points at `auth.users`: without this check, an id from
    // another organization (or from someone who left the team) would save without error.
    const verdict = await checkAssignee(
      applicationPort(),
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
    // another organization would save without error. The rule lives in `lib/tasks/request.ts`.
    const verdict = await checkRequest(
      applicationPort(),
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

  // The status BEFORE the edit decides whether this is the time the task closed.
  const { data: previous, error: readError } = await supabase
    .from("crm_tasks")
    .select("status")
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();

  if (readError) {
    return fail("internal_error", t("Error saving the task."), 500, { requestId });
  }

  // ═══ THE SERIES: turning it off means saving `null` (#4595) ═══
  const { demanda_id, ...restPatch } = parsed.data;
  const patch: Record<string, unknown> = {
    ...restPatch,
    ...(demanda_id !== undefined ? { request_id: demanda_id } : {}),
  };
  if (parsed.data.recurrence !== undefined) {
    if (parsed.data.recurrence === null) {
      patch.recurrence = null;
    } else {
      const rule = normalizeRule(parsed.data.recurrence);
      if (!rule) {
        return fail("validation_failed", t("Choose at least one day of the week and a time."), 422, {
          requestId,
        });
      }
      patch.recurrence = ruleToSave(rule);
    }
  }

  const { data, error } = await supabase
    .from("crm_tasks")
    .update(patch)
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select(COLUMNS)
    .single();

  if (error) {
    if (error.code === "PGRST116") {
      return fail("not_found", t("Task not found."), 404, { requestId });
    }
    if (error.code === "23503") {
      return fail("validation_failed", t("The linked deal, contact or request doesn't exist."), 422, {
        requestId,
      });
    }
    return fail("internal_error", t("Error saving the task."), 500, { requestId });
  }

  const task = data as unknown as Task;

  /* The TRANSITION, when there was one (#4028). */
  const transition =
    parsed.data.status !== undefined
      ? { de: (previous as { status?: string } | null)?.status ?? null, para: task.status }
      : {};

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "crm_task.updated",
    resourceType: "crm_tasks",
    resourceId: task.id,
    requestId,
    metadata: { campos: Object.keys(parsed.data), ...transition },
  });

  const closedNow =
    task.status === "done" && (previous as { status?: string } | null)?.status !== "done";
  if (closedNow) {
    await recordTaskActivity(applicationPort(), {
      organizationId: authz.org.orgId,
      tarefa: task,
      tipo: "task_completed",
      actor: { type: "user", id: authz.user.id },
    });
  }

  return ok({ task: task }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Contexto): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id } = await ctx.params;

  const authz = await requireRole("agent", { requestId, resource: "crm_tasks" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const supabase = await createClient();
  // `.select()` on the delete to know whether ANY row left. Without it, deleting a
  // task from another organization would return 200 — and the UI would drop the row …
  const { data, error } = await supabase
    .from("crm_tasks")
    .delete()
    .eq("id", id)
    .eq("organization_id", authz.org.orgId)
    .select("id");

  if (error) {
    return fail("internal_error", t("Error deleting the task."), 500, { requestId });
  }
  if (!data || data.length === 0) {
    return fail("not_found", t("Task not found."), 404, { requestId });
  }

  await audit({
    organizationId: authz.org.orgId,
    actorUserId: authz.user.id,
    action: "crm_task.deleted",
    resourceType: "crm_tasks",
    resourceId: id,
    requestId,
  });

  return ok({ deleted: true }, { requestId });
}
