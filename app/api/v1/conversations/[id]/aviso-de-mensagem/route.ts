/**
 * GET /api/v1/conversations/[id]/aviso-de-mensagem — "should THIS person be
 * notified about the message that just arrived?" → `{ avisar, conteudo, canal }`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { channelBrand } from "@/lib/channels/presentation";
import { translate } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import {
  carregarDestinatariosDaMensagem,
  usuarioRecebeAviso,
} from "@/lib/notifications/destinatarios-da-mensagem";
import { lerTelaBloqueada } from "@/lib/notifications/tela-bloqueada";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteParameters {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParameters): Promise<Response> {
  const requestId = randomUUID();
  // viewer+: every member receives real-time messages, so every member must
  // be able to check whether to notify them.
  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);
  const { org, user } = authz;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: conversation } = await supabase
    .from("conversations")
    .select("id, channel_sessions:channel_session_id (provider, social_platform:metadata->>social_platform)")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  try {
    const recipients = await carregarDestinatariosDaMensagem(createAdminClient(), org.orgId, id);
    // `null` means the conversation disappeared between reads. Without a known
    // owner, treat it as queued and notify, as before.
    const notify = recipients === null ? true : usuarioRecebeAviso(recipients, user.id);
    // The server decides what the system tray may show, using the same
    // setting as the push notification flow.
    const { modo: mode } = await lerTelaBloqueada(createAdminClient(), org.orgId);
    // The type sees a list, but the FK returns a single embedded object.
    const session = conversation.channel_sessions;
    const channel = channelBrand(Array.isArray(session) ? session[0] : session);
    return ok({ avisar: notify, conteudo: mode, canal: channel }, { requestId });
  } catch (error) {
    logger.error("[aviso-de-mensagem] leitura falhou", {
      conversation_id: id,
      organization_id: org.orgId,
      error: error instanceof Error ? error.message : String(error),
      requestId,
    });
    return fail("internal_error", t("Couldn't decide the message's notification."), 500, { requestId });
  }
}
