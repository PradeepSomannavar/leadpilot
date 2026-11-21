/**
 * GET /api/v1/conversations/[id]/aviso-de-mensagem — "devo avisar ESTA pessoa
 * da mensagem que acabou de chegar nesta conversa?" → `{ avisar, conteudo, canal }`.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { channelBrand } from "@/lib/channels/presentation";
import { traduzir } from "@/lib/i18n/dicionario";
import { logger } from "@/lib/logger";
import {
  carregarDestinatariosDaMensagem,
  usuarioRecebeAviso,
} from "@/lib/notifications/destinatarios-da-mensagem";
import { lerTelaBloqueada } from "@/lib/notifications/tela-bloqueada";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function GET(_req: NextRequest, { params }: RouteParams): Promise<Response> {
  const requestId = randomUUID();
  // viewer+: todo membro recebe o realtime de mensagens, então todo membro
  // precisa poder perguntar se deve ser avisado.
  const authz = await requireRole("viewer", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org, user } = authz;
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  const supabase = await createClient();
  const { data: conversa } = await supabase
    .from("conversations")
    .select("id, channel_sessions:channel_session_id (provider, social_platform:metadata->>social_platform)")
    .eq("id", id)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (!conversa) return fail("not_found", t("Conversation not found."), 404, { requestId });

  try {
    const destino = await carregarDestinatariosDaMensagem(createAdminClient(), org.orgId, id);
    // `null` só se a conversa sumiu entre as duas leituras: sem dono conhecido,
    // é fila — avisa, como antes da regra.
    const avisar = destino === null ? true : usuarioRecebeAviso(destino, user.id);
    // O que a bandeja do sistema pode mostrar é decidido aqui, no servidor,
    // pela mesma opção que o funil do push aplica.
    const { modo } = await lerTelaBloqueada(createAdminClient(), org.orgId);
    // O tipo vê o embed como lista; pela FK ele chega como objeto único.
    const sessao = conversa.channel_sessions;
    const canal = channelBrand(Array.isArray(sessao) ? sessao[0] : sessao);
    return ok({ avisar, conteudo: modo, canal }, { requestId });
  } catch (err) {
    logger.error("[aviso-de-mensagem] leitura falhou", {
      conversation_id: id,
      organization_id: org.orgId,
      error: err instanceof Error ? err.message : String(err),
      requestId,
    });
    return fail("internal_error", t("Couldn't decide the message's notification."), 500, { requestId });
  }
}
