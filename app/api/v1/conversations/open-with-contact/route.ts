import { requireSupportWrite } from "@/lib/impersonate/support";
/** POST /api/v1/conversations/open-with-contact */
import { type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { ApiError } from "@/lib/api/types";
import { ok, fail } from "@/lib/api/wrappers";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { openConversationWithContactSchema, validateRequest } from "@/lib/schemas";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";
import { IDIOMA_PADRAO } from "@/lib/i18n/idiomas";
import { assumirConversaComEfeitos } from "@/lib/inbox/assumir-conversa";

export const dynamic = "force-dynamic";

/** #3479 — A CONVERSA QUE "INICIAR CONVERSA" ABRE NASCE DE QUEM CLICOU. */
async function assumirConversaSeLivre(p: {
  supabase: SupabaseClient;
  organizationId: string;
  conversationId: string;
  userId: string;
  role?: string;
  requestId: string;
}): Promise<boolean> {
  try {
    const { conversation, error } = await assumirConversaComEfeitos(p.supabase, {
      organizationId: p.organizationId,
      conversationId: p.conversationId,
      actor: { type: "user", id: p.userId, role: p.role },
      requestId: p.requestId,
    });
    if (error) throw error;
    // Zero linhas = a conversa já tinha dono. É o caminho normal de quem abre
    // uma conversa que já é de outra pessoa: nada a fazer, nada a dizer.
    return conversation !== null;
  } catch (err) {
    console.error(
      "[conversations.open-with-contact] não foi possível assumir a conversa livre",
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();

  // Sessão de navegador OU token de servidor: é o passo que antecede o envio,
  // e quem envia por token precisa poder resolver a conversa pelo telefone.
  const authz = await resolveAuthDual(req, {
    requestId,
    resource: "conversations",
    role: "agent",
    scope: "mcp:write",
  });
  if (!authz.ok) return authz.response;
  // Rota que aceita Bearer (PUBLIC_PATHS): sem estrangulamento a montante, o
  // que não for contado aqui não é contado em lugar nenhum — mesmo teto das …
  const teto = await tetoDeEscritaDoToken(authz, "conversations.open", requestId);
  if (teto) return teto;
  // O ramo do token não carrega idioma de usuário: cai no padrão do produto.
  const t = (texto: string) => traduzir(texto, authz.idioma ?? IDIOMA_PADRAO);

  let input;
  try {
    input = await validateRequest(openConversationWithContactSchema, req);
  } catch (err) {
    if (err instanceof ApiError) {
      return fail(err.code, err.message, err.status, {
        details: err.details as Record<string, unknown> | undefined,
        requestId,
      });
    }
    throw err;
  }

  try {
    const admin = createAdminClient();
    const result = await openSharedContactConversation(admin, authz.organizationId, input);
    // #3479: a conversa que o clique abriu nasce de quem clicou.
    if (authz.via === "session" && authz.actor.type === "user") {
      await assumirConversaSeLivre({
        supabase: authz.supabase,
        organizationId: authz.organizationId,
        conversationId: result.conversation_id,
        userId: authz.actor.id,
        role: authz.actor.role,
        requestId,
      });
    }
    return ok(result, { requestId });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "open_failed";
    if (msg === "contact_not_found") {
      return fail("not_found", t("Contact not found."), 404, { requestId });
    }
    if (msg === "session_not_found") {
      return fail("not_found", t("Channel session not found."), 404, { requestId });
    }
    // #3483: o canal que a tela escolheu existe, mas não serve para abrir —
    // desligado pelo operador ou fora do ar.
    if (msg === "session_unavailable") {
      return fail(
        "state_conflict",
        t("This channel is turned off or down. Reactivate the connection or choose another channel."),
        409,
        { requestId },
      );
    }
    if (msg === "invalid_phone") {
      return fail("validation_error", t("Invalid phone number."), 422, { requestId });
    }
    if (msg === "contact_personal") {
      return fail("forbidden", t("Contact marked as personal."), 403, { requestId });
    }
    return fail("internal_error", msg, 500, { requestId });
  }
}
