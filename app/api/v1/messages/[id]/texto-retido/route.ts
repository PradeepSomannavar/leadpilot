/**
 * POST /api/v1/messages/[id]/texto-retido — revelar o texto de uma mensagem
 * que o CONTATO apagou (#4500).
 */
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { traduzir } from "@/lib/i18n/dicionario";
import { podeVerTextoRetido } from "@/lib/messaging/texto-retido";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

type ResultadoDoClique = "revelado" | "negado" | "indisponivel";

const ACAO_POR_RESULTADO = {
  revelado: "message.retained_text_revealed",
  negado: "message.retained_text_denied",
  indisponivel: "message.retained_text_unavailable",
} as const;

interface LinhaDaMensagem {
  id: string;
  conversation_id: string;
  direction: string | null;
  revoked_at: string | null;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: messageId } = await ctx.params;

  // Cerca de EFEITO do acompanhamento administrativo: revelar é escrita de
  // trilha (e entrega conteúdo), então `support_readonly` não passa daqui — a …
  const support = await requireSupportWrite();
  if (support) return support;

  const authz = await requireRole("viewer", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma ?? "pt-BR");

  const supabase = await createClient();

  // A linha SEM o corpo: id, conversa e estado bastam para decidir e para
  // auditar.
  const { data: linha, error: erroDaLinha } = await supabase
    .from("messages")
    .select("id, conversation_id, direction, revoked_at")
    .eq("id", messageId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (erroDaLinha) {
    return fail("internal_error", t("We couldn't check the message."), 500, { requestId });
  }

  const conversaId = (linha as LinhaDaMensagem | null)?.conversation_id ?? null;

  const auditar = async (resultado: ResultadoDoClique) => {
    await audit({
      action: ACAO_POR_RESULTADO[resultado],
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message",
      resourceId: messageId,
      requestId,
      metadata: {
        conversation_id: conversaId,
        message_id: messageId,
        role: org.role,
        result: resultado,
      },
    });
  };

  // 1º cercado: o PERFIL. A lista nasce vazia e é independente por organização
  // (`perfisDoTextoRetido`); nenhum papel entra por padrão, nem `admin`.
  const { data: organizacao, error: erroDaOrg } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (erroDaOrg) {
    return fail("internal_error", t("We couldn't check the permission."), 500, { requestId });
  }
  const settings = (organizacao as { settings?: unknown } | null)?.settings ?? null;
  if (!podeVerTextoRetido(settings, org.role)) {
    await auditar("negado");
    // A frase é a MESMA que o botão mostra; o corpo não tem nada além dela.
    return fail(
      "forbidden_role",
      t("You don't have permission to see this text."),
      403,
      { requestId },
    );
  }

  // 2º cercado: a mensagem precisa ser uma apagada PELO CONTATO.
  if (!linha || linha.direction !== "inbound" || !linha.revoked_at) {
    await auditar("indisponivel");
    return fail("texto_indisponivel", t("Text not available."), 409, { requestId });
  }

  // Só AGORA o conteúdo é lido do banco.
  const { data: corpo, error: erroDoCorpo } = await supabase
    .from("messages")
    .select("body")
    .eq("id", messageId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (erroDoCorpo) {
    return fail("internal_error", t("We couldn't read the text."), 500, { requestId });
  }
  const texto = (corpo as { body?: string | null } | null)?.body ?? null;
  if (!texto || !texto.trim()) {
    await auditar("indisponivel");
    return fail("texto_indisponivel", t("Text not available."), 409, { requestId });
  }

  await auditar("revelado");
  return ok({ texto }, { requestId });
}
