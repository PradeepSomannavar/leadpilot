/** Hide an inbound message only in the CRM, without promising deletion on the customer's WhatsApp. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { audit } from "@/lib/audit";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { lerMencoesDeGrupo, textoComMencoesResolvidas } from "@/lib/messaging/mencoes-de-grupo";
import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";
import { createClient } from "@/lib/supabase/server";

interface Ctx { params: Promise<{ id: string }> }

async function updateVisibility(req: NextRequest, ctx: Ctx, hide: boolean): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id } = await ctx.params;
  if (!z.string().uuid().safeParse(id).success) {
    return fail("validation_failed", t("Invalid data."), 422, { requestId });
  }
  const supabase = await createClient();
  const { data: message, error } = await supabase.from("messages")
    .select("id, organization_id, conversation_id, direction, body, type, metadata, revoked_at")
    .eq("id", id).eq("organization_id", authz.org.orgId).maybeSingle();
  if (error) return fail("internal_error", t("Error fetching message."), 500, { requestId });
  if (!message) return fail("not_found", t("Message not found."), 404, { requestId });
  if (message.direction !== "inbound" || message.revoked_at) {
    return fail("forbidden", t("This message can't be hidden."), 403, { requestId });
  }
  const previousMetadata = (message.metadata ?? {}) as Record<string, unknown>;
  const metadata = { ...previousMetadata };
  if (hide) {
    metadata.crm_hidden_at = new Date().toISOString();
    metadata.crm_hidden_by = authz.user.id;
  } else {
    delete metadata.crm_hidden_at;
    delete metadata.crm_hidden_by;
  }
  const { data: updated, error: updateError } = await supabase.from("messages")
    .update({ metadata }).eq("id", id).eq("organization_id", authz.org.orgId)
    .select("id, metadata").maybeSingle();
  if (updateError || !updated) {
    return fail("internal_error", t("Couldn't update the message."), 500, { requestId });
  }

  // The denormalized preview in the side panel can't keep exposing the
  // hidden text. We only change it if this is still the last message of the conversation.
  const { data: latest } = await supabase.from("messages").select("id")
    .eq("organization_id", authz.org.orgId).eq("conversation_id", message.conversation_id)
    .order("sent_at", { ascending: false }).limit(1).maybeSingle();
  if (latest?.id === id) {
    // The filter rule is the SAME one that wrote the column: in a group, ingestion writes
    // the preview with the mention already resolved (`@Maria`, #3566).
    const previousPreview = previaDaMensagem(
      textoComMencoesResolvidas(message.body, lerMencoesDeGrupo(message.metadata)),
      message.type,
    );
    await supabase.from("conversations").update({
      last_message_preview: hide ? "Message hidden in the CRM" : previousPreview,
    }).eq("id", message.conversation_id).eq("organization_id", authz.org.orgId)
      .eq("last_message_preview", hide ? previousPreview : "Message hidden in the CRM");
  }
  await audit({
    action: hide ? "message.hidden_in_crm" : "message.restored_in_crm",
    actorUserId: authz.user.id, organizationId: authz.org.orgId,
    resourceType: "message", resourceId: id, requestId,
    metadata: { conversation_id: message.conversation_id },
  });
  return ok(updated, { requestId });
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return updateVisibility(req, ctx, true);
}

export async function DELETE(req: NextRequest, ctx: Ctx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  return updateVisibility(req, ctx, false);
}
