/**
 * POST /api/v1/conversations/[id]/pagamentos — RECORD a payment for the
 * conversation and return its NOTIFICATION URL (issue #3509, step 1).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { env } from "@/lib/env";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { urlDoAviso } from "@/lib/pagamentos/assinatura";
import { registrarRecebimento } from "@/lib/pagamentos/registrar";
import { PROVEDORES_DE_RECEBIMENTO, VALOR_MAXIMO_CENTS } from "@/lib/pagamentos/vocabulario";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const requestBodySchema = z.strictObject({
  provedor: z.enum(PROVEDORES_DE_RECEBIMENTO),
  /** Value in CENTS (the entire repository uses cents). This is what the notification must include. */
  valor_cents: z.number().int().positive().max(VALOR_MAXIMO_CENTS),
  /** The only provider (InfinitePay) charges in BRL; another currency is a 400, not a link that can never match. */
  moeda: z.enum(["BRL"]).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, ctx: RouteContext) {
  const requestId = randomUUID();
  const { id: conversationId } = await ctx.params;

  // Administrative support is READ-ONLY by design: recording a payment on the
  // customer's behalf during support is a write, so the write guard applies …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "pagamento_recebimentos" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  // Validate the ID after authorization so users without permission receive
  // the role denial, not the ID validation result.
  if (!z.string().uuid().safeParse(conversationId).success) {
    return fail("validation_failed", t("Invalid conversation."), 400, { requestId });
  }

  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "link_de_pagamento"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }

  const parsedBody = requestBodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) {
    return fail("validation_failed", t("Invalid request."), 400, {
      requestId,
      details: parsedBody.error.flatten(),
    });
  }
  const data = parsedBody.data;

  // Before writing: without a public address, the notification would never
  // arrive and the payment would remain pending indefinitely.
  const baseUrl = env.NEXT_PUBLIC_APP_URL ?? "";
  if (urlDoAviso(baseUrl, data.provedor, "00000000-0000-4000-8000-000000000000", "x") === null) {
    return fail("unavailable", t("This installation has no public https address to receive the payment notice."), 503, {
      requestId,
      details: { falta: "NEXT_PUBLIC_APP_URL" },
    });
  }

  // Use the REQUEST client, never admin: a payment can only be recorded for a
  // conversation visible to the requester.
  const supabase = await createClient();
  const { data: visible, error: readError } = await supabase
    .from("conversations")
    .select("id")
    .eq("id", conversationId)
    .eq("organization_id", authz.org.orgId)
    .maybeSingle();
  if (readError) {
    logger.error("[pagamentos.registrar] conversa ilegível pela sessão", {
      requestId,
      organization_id: authz.org.orgId,
      codigo: readError.code ?? null,
    });
    return fail("internal_error", t("Couldn't read the conversation."), 500, { requestId });
  }
  if (!visible) return fail("not_found", t("Conversation not found."), 404, { requestId });

  const result = await registrarRecebimento(admin, {
    organizationId: authz.org.orgId,
    conversationId,
    provedor: data.provedor,
    valorCents: data.valor_cents,
    ...(data.moeda === undefined ? {} : { moeda: data.moeda }),
  });

  if (result.ok) {
    logger.info("[pagamentos.registrar] recebimento registrado na conversa", {
      requestId,
      organization_id: authz.org.orgId,
      conversation_id: conversationId,
      provedor: data.provedor,
    });
    await audit({
      action: "pagamento.link_registrado",
      actorUserId: authz.user.id,
      organizationId: authz.org.orgId,
      resourceType: "pagamento_recebimento",
      resourceId: result.recebimento.id,
      requestId,
      metadata: {
        conversation_id: conversationId,
        provedor: data.provedor,
        valor_cents: result.recebimento.valor_cents,
        moeda: result.recebimento.moeda,
      },
    });
    return ok(
      {
        recebimento_id: result.recebimento.id,
        status: result.recebimento.status,
        valor_cents: result.recebimento.valor_cents,
        moeda: result.recebimento.moeda,
        lead_id: result.recebimento.lead_id,
        // Shown once: its secret is not stored in the database.
        url_do_aviso: urlDoAviso(baseUrl, result.recebimento.provedor, result.recebimento.id, result.token),
      },
      { requestId, status: 201, headers: { "Cache-Control": "no-store" } },
    );
  }

  return fail(result.code, t(result.message), result.status, {
    requestId,
    ...(result.details === undefined ? {} : { details: result.details }),
  });
}
