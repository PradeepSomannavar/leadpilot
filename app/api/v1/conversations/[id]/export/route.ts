// app/api/v1/conversations/[id]/export/route.ts
import { randomUUID } from "node:crypto";

import { type NextRequest } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import {
  COLUNAS_DA_MENSAGEM,
  LIMITE_DE_MENSAGENS,
  mensagensEmOrdemCronologica,
  montarPdfDaConversa,
  type ConversaParaPdf,
  type MensagemParaPdf,
} from "@/lib/conversas/exporta-pdf";
import { traduzir } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

// Rendering is the expensive part: it uses CPU and memory in the same process
// that serves the entire CRM. The per-user limit blocks repeated clicks;
const USER_LIMIT = 5;
const ORGANIZATION_LIMIT = 20;
const WINDOW_SECONDS = 60;

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteContext): Promise<Response> {
  const requestId = randomUUID();

  // Scope first: role, organization, and language come from the JWT, not the path.
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return fail("not_found", t("Conversation not found."), 404, { requestId });
  }

  // Return 422 for an unknown format instead of sending PDF to someone who asked
  // for CSV. Silently ignoring the invalid request is how an operator discovers the URL changed.
  const format = new URL(req.url).searchParams.get("formato") ?? "pdf";
  if (format !== "pdf") {
    return fail("validation_failed", t("Format not supported: use ?formato=pdf."), 422, { requestId });
  }

  // The organization limit counts only requests the user was allowed to make:
  // someone repeatedly clicking the button exhausts their own minute, not their colleagues'.
  const userLimit = await checkRateLimit(`conversa-export:${authz.user.id}`, USER_LIMIT, WINDOW_SECONDS);
  const rateLimit = userLimit.allowed
    ? await checkRateLimit(`conversa-export-org:${authz.org.orgId}`, ORGANIZATION_LIMIT, WINDOW_SECONDS)
    : userLimit;
  if (!rateLimit.allowed) {
    return fail("rate_limited", t("Too many exports in a row. Try again in a minute."), 429, {
      requestId,
      headers: {
        "Retry-After": String(WINDOW_SECONDS),
        "X-RateLimit-Limit": String(rateLimit.limit),
        "X-RateLimit-Remaining": String(Math.max(0, rateLimit.limit - rateLimit.count)),
      },
    });
  }

  const supabase = await createClient();

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .select("id, contact_id, channel, status, created_at")
    .eq("organization_id", authz.org.orgId)
    .eq("id", id)
    .maybeSingle();
  if (conversationError) {
    return fail("internal_error", t("Error reading the conversation."), 500, { requestId });
  }
  if (!conversation) return fail("not_found", t("Conversation not found."), 404, { requestId });

  // An imported message may have been recorded long after it was sent. Each
  // region returns up to limit + 1 candidates based on the timestamp shown in the PDF.
  const conversationMessages = () =>
    supabase
      .from("messages")
      .select(COLUNAS_DA_MENSAGEM)
      .eq("organization_id", authz.org.orgId)
      .eq("conversation_id", id);
  const [contact, unsentMessages] = await Promise.all([
    conversation.contact_id
      ? supabase
          .from("contacts")
          .select("name, display_name, phone_number")
          .eq("organization_id", authz.org.orgId)
          .eq("id", conversation.contact_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    conversationMessages()
      .is("sent_at", null)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(LIMITE_DE_MENSAGENS + 1),
  ]);
  if (contact.error) {
    return fail("internal_error", t("Error reading the contact."), 500, { requestId });
  }
  if (unsentMessages.error) {
    return fail("internal_error", t("Error reading the messages."), 500, { requestId });
  }

  // Send confirmation may move a row from one region to another.
  // Read sent messages afterward and keep one copy per ID, preferring the confirmed one.
  const sentMessages = await conversationMessages()
    .not("sent_at", "is", null)
    .order("sent_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(LIMITE_DE_MENSAGENS + 1);
  if (sentMessages.error) {
    return fail("internal_error", t("Error reading the messages."), 500, { requestId });
  }
  const candidates = [
    ...(unsentMessages.data ?? []),
    ...(sentMessages.data ?? []),
  ] as unknown as MensagemParaPdf[];
  const uniqueMessages = new Map(candidates.map((message) => [message.id, message]));
  const orderedMessages = mensagensEmOrdemCronologica([...uniqueMessages.values()]);
  const truncated = orderedMessages.length > LIMITE_DE_MENSAGENS;
  const messages = truncated ? orderedMessages.slice(-LIMITE_DE_MENSAGENS) : orderedMessages;

  // One read per DISTINCT user ID (the helper deduplicates). Sender names are
  // not stored on the message row, and "Agent" in the sample PDF is the …
  const userNames = await nomesDosAtendentes(
    authz.org.orgId,
    messages.map((message) => message.sent_by_user_id),
  );

  const conversationForPdf: ConversaParaPdf = {
    id,
    channel: (conversation.channel as string | null) ?? null,
    status: (conversation.status as string | null) ?? null,
    created_at: (conversation.created_at as string | null) ?? null,
    contato: (contact.data as ConversaParaPdf["contato"]) ?? null,
  };

  const pdf = await montarPdfDaConversa(supabase, authz.org.orgId, conversationForPdf, messages, {
    t,
    idioma: authz.user.idioma,
    exportadoPor: authz.user.full_name ?? authz.user.email ?? null,
    nomesDosUsuarios: userNames,
    truncada: truncated,
  });
  if (!pdf.ok) return fail("internal_error", pdf.motivo, 500, { requestId });

  // Audit without PII: which conversation was exported, by whom, and how many rows.
  void audit({
    action: "conversation.exported",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "conversation",
    resourceId: id,
    requestId,
    metadata: { mensagens: messages.length, formato: "pdf" },
  });

  return comIdDaRequisicao(new Response(new Uint8Array(pdf.buffer), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${pdf.nomeDoArquivo}"`,
      "Cache-Control": "no-store",
      "X-Request-Id": requestId,
    },
  }), requestId);
}
