/**
 * POST /api/v1/messages/[id]/texto-retido — reveal the text of a message
 * the CONTACT deleted (#4500).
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

  // EFFECT fence of the administrative follow-along: revealing is a trail
  // write (and hands over content), so `support_readonly` doesn't get past here — the
  const support = await requireSupportWrite();
  if (support) return support;

  const authz = await requireRole("viewer", { requestId, resource: "messages" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (text: string) => traduzir(text, user.idioma ?? "pt-BR");

  const supabase = await createClient();

  // The row WITHOUT the body: id, conversation and state are enough to decide and to
  // audit.
  const { data: row, error: rowError } = await supabase
    .from("messages")
    .select("id, conversation_id, direction, revoked_at")
    .eq("id", messageId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (rowError) {
    return fail("internal_error", t("We couldn't check the message."), 500, { requestId });
  }

  const conversationId = (row as LinhaDaMensagem | null)?.conversation_id ?? null;

  const auditClick = async (result: ResultadoDoClique) => {
    await audit({
      action: ACAO_POR_RESULTADO[result],
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "message",
      resourceId: messageId,
      requestId,
      metadata: {
        conversation_id: conversationId,
        message_id: messageId,
        role: org.role,
        result: result,
      },
    });
  };

  // 1st fence: the ROLE. The list starts empty and is independent per organization
  // (`perfisDoTextoRetido`); no role gets in by default, not even `admin`.
  const { data: organization, error: organizationError } = await supabase
    .from("organizations")
    .select("settings")
    .eq("id", org.orgId)
    .maybeSingle();
  if (organizationError) {
    return fail("internal_error", t("We couldn't check the permission."), 500, { requestId });
  }
  const settings = (organization as { settings?: unknown } | null)?.settings ?? null;
  if (!podeVerTextoRetido(settings, org.role)) {
    await auditClick("negado");
    // The sentence is the SAME one the button shows; the body has nothing beyond it.
    return fail(
      "forbidden_role",
      t("You don't have permission to see this text."),
      403,
      { requestId },
    );
  }

  // 2nd fence: the message must be one deleted BY THE CONTACT.
  if (!row || row.direction !== "inbound" || !row.revoked_at) {
    await auditClick("indisponivel");
    return fail("texto_indisponivel", t("Text not available."), 409, { requestId });
  }

  // Only NOW is the content read from the database.
  const { data: body, error: bodyError } = await supabase
    .from("messages")
    .select("body")
    .eq("id", messageId)
    .eq("organization_id", org.orgId)
    .maybeSingle();
  if (bodyError) {
    return fail("internal_error", t("We couldn't read the text."), 500, { requestId });
  }
  const text = (body as { body?: string | null } | null)?.body ?? null;
  if (!text || !text.trim()) {
    await auditClick("indisponivel");
    return fail("texto_indisponivel", t("Text not available."), 409, { requestId });
  }

  await auditClick("revelado");
  return ok({ texto: text }, { requestId });
}
