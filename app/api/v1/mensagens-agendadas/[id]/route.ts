/**
 * PATCH  /api/v1/mensagens-agendadas/[id] — edits a pending scheduled message
 * (text, time, and what to do if the number is offline). …
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { audit } from "@/lib/audit";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { editScheduledMessageSchema, isTimeInFuture } from "@/lib/agendamento-mensagem/schema";

export const dynamic = "force-dynamic";

/**
 * UPDATE filter: the cron does not currently hold the scheduled message. Editing or
 * canceling mid-send would leave the row and the sent message out of sync.
 */
function notSending(): string {
  return `claimed_until.is.null,claimed_until.lt.${new Date().toISOString()}`;
}

/** Does the scheduled message exist, belong to this organization, and have a conversation visible to the session? */
async function visibleToSession(id: string, orgId: string): Promise<boolean | "erro"> {
  const sessionClient = await createClient();
  const { data, error } = await sessionClient
    .from("mensagens_agendadas")
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (error) return "erro";
  return data !== null;
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "invalid id.", 422, { requestId });

  const parsed = editScheduledMessageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", "Check the scheduling fields.", 422, {
      requestId,
      details: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    });
  }
  const v = parsed.data;
  if (!isTimeInFuture(v.scheduled_at)) {
    return fail("validation_failed", "Choose a time in the future.", 422, { requestId, details: { motivo: "horario_no_passado" } });
  }

  const orgId = auth.org.orgId;
  const visible = await visibleToSession(id, orgId);
  if (visible === "erro") return fail("internal_error", "Error reading the scheduled message.", 500, { requestId });
  if (!visible) return fail("not_found", "Scheduled message not found, already finished or going out now.", 404, { requestId });

  const { data, error } = await createAdminClient()
    .from("mensagens_agendadas")
    .update({
      title: v.title ?? null,
      body: v.body,
      scheduled_at: v.scheduled_at,
      se_desconectado: v.se_desconectado,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "agendada")
    .or(notSending())
    .select("id, scheduled_at, status")
    .maybeSingle();
  if (error) return fail("internal_error", "Couldn't save the edit.", 500, { requestId });
  if (!data) return fail("not_found", "Scheduled message not found, already finished or going out now.", 404, { requestId });

  void audit({
    action: "scheduled_message.updated",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: id,
    requestId,
    metadata: { scheduled_at: v.scheduled_at },
  });
  return ok(data, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) return fail("validation_failed", "invalid id.", 422, { requestId });

  const orgId = auth.org.orgId;
  const visible = await visibleToSession(id, orgId);
  if (visible === "erro") return fail("internal_error", "Error reading the scheduled message.", 500, { requestId });
  if (!visible) return fail("not_found", "Scheduled message not found, already finished or going out now.", 404, { requestId });

  const { data, error } = await createAdminClient()
    .from("mensagens_agendadas")
    .update({ status: "cancelada", motivo: "cancelada_pelo_atendente", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("organization_id", orgId)
    .eq("status", "agendada")
    .or(notSending())
    .select("id");
  if (error) return fail("internal_error", "I couldn't cancel the schedule.", 500, { requestId });
  if (!data?.length) return fail("not_found", "Scheduled message not found, already finished or going out now.", 404, { requestId });

  void audit({
    action: "scheduled_message.cancelled",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: id,
    requestId,
  });
  return ok({ id, status: "cancelada" }, { requestId });
}
