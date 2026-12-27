/**
 * GET  /api/v1/mensagens-agendadas?conversation_id=…  — scheduled messages for the conversation
 * (both pending and resolved), with the status of the sent message. …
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
import { createScheduledMessageSchema, isTimeInFuture } from "@/lib/scheduled-messages/schema";
import { listVisibleScheduledMessages, queryPage, hasMorePages } from "@/lib/scheduled-messages/list";

export const dynamic = "force-dynamic";

const COLUMNS =
  "id, conversation_id, title, body, scheduled_at, status, when_disconnected, reason, created_at, mensagem:messages(status)";

const WHEN_DISCONNECTED_TO_DB = { esperar: "wait", cancelar: "cancel" } as const;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;
  const sessionClient = await createClient();
  const queryParams = req.nextUrl.searchParams;
  const conversationId = queryParams.get("conversation_id");

  // "Show all": with no conversation in the request, list across the company
  // through conversations visible to the session (`mensagens_agendadas` RLS).
  if (conversationId === null) {
    const { limite: limit, deslocamento: offset } = queryPage(queryParams);
    const { linhas: rows, total, erro: readError } = await listVisibleScheduledMessages(sessionClient, {
      organizationId: auth.org.orgId,
      limite: limit,
      deslocamento: offset,
    });
    if (readError) return fail("internal_error", "Error listing scheduled messages.", 500, { requestId });
    return ok(rows, {
      requestId,
      meta: {
        total,
        limit: limit,
        offset: offset,
        has_more: hasMorePages(offset, rows.length, total, limit),
      },
    });
  }

  if (!z.uuid().safeParse(conversationId).success) {
    return fail("validation_failed", "invalid conversation_id.", 422, { requestId });
  }
  const { data, error } = await sessionClient
    .from("scheduled_messages")
    .select(COLUMNS)
    .eq("organization_id", auth.org.orgId)
    .eq("conversation_id", conversationId)
    .order("scheduled_at", { ascending: false })
    .limit(50);
  if (error) return fail("internal_error", "Error listing scheduled messages.", 500, { requestId });
  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const denied = await requireSupportWrite();
  if (denied) return denied;
  const requestId = randomUUID();
  const auth = await requireRole("agent", { requestId, resource: "mensagens_agendadas" });
  if (!auth.ok) return auth.response;

  const parsed = createScheduledMessageSchema.safeParse(await req.json().catch(() => null));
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

  // Can the session see the conversation? `conversations` RLS decides; the
  // contact and number come from here, never the request body.
  const sessionClient = await createClient();
  const { data: conversation, error: convErr } = await sessionClient
    .from("conversations")
    .select("id, contact_id, channel_session_id")
    .eq("id", v.conversation_id)
    .eq("organization_id", orgId)
    .maybeSingle();
  if (convErr) return fail("internal_error", "Error reading the conversation.", 500, { requestId });
  if (!conversation?.contact_id || !conversation.channel_session_id) {
    return fail("not_found", "Conversation not found.", 404, { requestId });
  }

  const { data: created, error } = await createAdminClient()
    .from("scheduled_messages")
    .insert({
      organization_id: orgId,
      conversation_id: conversation.id,
      contact_id: conversation.contact_id,
      channel_session_id: conversation.channel_session_id,
      title: v.title ?? null,
      body: v.body,
      scheduled_at: v.scheduled_at,
      when_disconnected: WHEN_DISCONNECTED_TO_DB[v.se_desconectado],
      created_by_user_id: auth.user.id,
    })
    .select("id, scheduled_at, status")
    .single();
  if (error || !created) return fail("internal_error", "Couldn't create the scheduled message.", 500, { requestId });

  void audit({
    action: "scheduled_message.created",
    organizationId: orgId,
    actorUserId: auth.user.id,
    resourceType: "mensagens_agendadas",
    resourceId: created.id,
    requestId,
    metadata: { conversation_id: conversation.id, scheduled_at: v.scheduled_at },
  });
  return ok(created, { requestId });
}
