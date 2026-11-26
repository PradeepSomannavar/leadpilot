/**
 * POST /api/v1/cobranca/assinatura/checkout — the "Subscribe" button (reseller
 * billing spec §7b).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { chaveDaRequisicao } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { gerarLinkDePagamento } from "@/lib/cobranca/checkout";
import { lerIntencaoDeContratacao } from "@/lib/cobranca/contratacao";
import { emailDoAdminDaEmpresa } from "@/lib/cobranca/emails";
import { urlDaContratacao, urlDoHub, urlDoPainelDaEmpresa } from "@/lib/cobranca/url";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const bodySchema = z.strictObject({
  /** Only a named destination (never a free URL: no open redirect). */
  volta: z.enum(["hub", "contratacao"]).optional(),
  /** Auto-continuation only with an intent audited and revalidated in this session/org. */
  continuar_cadastro: z.boolean().optional(),
  /** CPF or CNPJ of the payer, with or without a mask. It goes straight to the provider and is NOT stored (spec §2.3, LGPD). */
  documento: z.string().max(32).optional(),
});

export async function POST(req: NextRequest) {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "cobranca_assinaturas", permiteOrgSuspensa: true });
  if (!authz.ok) return authz.response;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca"))) return fail("not_found", "Not found", 404, { requestId });
  const idempotencyKey = chaveDaRequisicao(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }
  const parsedBody = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) return fail("validation_failed", "Invalid request.", 400, { requestId, details: parsedBody.error.flatten() });

  let intentPlanId: string | undefined;
  if (parsedBody.data.continuar_cadastro === true) {
    try {
      const intent = await lerIntencaoDeContratacao(admin, authz.user.id, authz.org.orgId);
      if (!intent) return fail("state_conflict", "Review your plan and continue to payment.", 409, { requestId });
      intentPlanId = intent.planoId;
    } catch (e) {
      logger.warn("cobranca.checkout.intencao_indisponivel", { requestId, organizationId: authz.org.orgId, erro: e instanceof Error ? e.message : "desconhecido" });
      return fail("unavailable", "We couldn't resume your subscription. Try again.", 503, { requestId });
    }
  }

  let email: string | null;
  try {
    email = await emailDoAdminDaEmpresa(admin, authz.org.orgId);
  } catch (e) {
    // Only the PostgREST/Auth code, never the address (`lib/cobranca/emails.ts`).
    logger.error("cobranca: admins da empresa ilegíveis no Assinar", {
      requestId,
      organizationId: authz.org.orgId,
      motivo: e instanceof Error ? e.message : "desconhecido",
    });
    return fail("internal_error", "We couldn't read the company's administrators.", 500, { requestId });
  }

  const r = await gerarLinkDePagamento(admin, {
    orgId: authz.org.orgId,
    documentoBruto: parsedBody.data.documento,
    email,
    // The intent only PROVES the right to continue; the key is the one from the click
    // (`lib/api/client.ts`).
    chaveIdempotencia: idempotencyKey ?? randomUUID(),
    urlDeVolta: parsedBody.data.volta === "contratacao" ? urlDaContratacao() : parsedBody.data.volta === "hub" ? urlDoHub() : urlDoPainelDaEmpresa(),
    actorUserId: authz.user.id,
    requestId,
    comoDono: false,
    planoEsperado: intentPlanId,
  });
  if (r.ok) return ok({ url: r.url }, { requestId });
  return fail(r.code, r.message, r.status, {
    requestId,
    ...(r.details === undefined ? {} : { details: r.details }),
    ...(r.headers === undefined ? {} : { headers: r.headers }),
  });
}
