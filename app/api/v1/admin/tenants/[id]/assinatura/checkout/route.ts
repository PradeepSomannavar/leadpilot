/**
 * POST /api/v1/admin/tenants/[id]/assinatura/checkout — "Generate payment link"
 * (reseller billing spec §7g, D-15).
 */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { chaveDaRequisicao } from "@/lib/api/idempotency";
import { fail, ok } from "@/lib/api/wrappers";
import {
  falhaDaEscritaDePlatformAdmin,
  requirePlatformAdminEscrita,
  type PlatformAdminContext,
} from "@/lib/auth/requirePlatformAdmin";
import { gerarLinkDePagamento } from "@/lib/cobranca/checkout";
import { emailDoAdminDaEmpresa } from "@/lib/cobranca/emails";
import { urlDoPainelDaEmpresa } from "@/lib/cobranca/url";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

const bodySchema = z.strictObject({
  /** Payer's CPF or CNPJ, with or without formatting. Sent directly to the provider and NOT stored (spec §2.3, LGPD). */
  documento: z.string().max(32).optional(),
});

/** Core messages address the company ("contact your system administrator"); these address the owner. */
const OWNER_MESSAGES: Record<string, string> = {
  not_found: "This company is exempt: assign a plan before generating the link.",
  provedor_nao_conectado: "Connect the payment provider in Billing › Connection before generating the link.",
  sem_link_de_pagamento: "The company already has a subscription, but there's no open charge right now. It needs to update the card in Plan and billing.",
  provedor_recusou: "The payment provider rejected the request. Check the key in Billing › Connection and try again; the reason appears in the provider's dashboard.",
};

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id: tenantId } = await params;
  const supportDenied = await requireSupportWrite(tenantId);
  if (supportDenied) return supportDenied;
  const requestId = randomUUID();

  let adminCtx: PlatformAdminContext;
  try {
    adminCtx = await requirePlatformAdminEscrita();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "cobranca")) || !z.string().uuid().safeParse(tenantId).success) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const idempotencyKey = chaveDaRequisicao(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }
  const body = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!body.success) return fail("validation_failed", "Invalid request.", 400, { requestId, details: body.error.flatten() });

  let email: string | null;
  try {
    email = await emailDoAdminDaEmpresa(admin, tenantId);
  } catch (e) {
    // The message carries only the PostgREST/Auth error code, never the email address (`lib/cobranca/emails.ts`).
    logger.error("cobranca: admins da empresa ilegíveis no link do dono", {
      requestId,
      organizationId: tenantId,
      motivo: e instanceof Error ? e.message : "desconhecido",
    });
    return fail("internal_error", "We couldn't read the company's administrators.", 500, { requestId });
  }

  const r = await gerarLinkDePagamento(admin, {
    orgId: tenantId,
    documentoBruto: body.data.documento,
    email,
    chaveIdempotencia: idempotencyKey ?? randomUUID(),
    urlDeVolta: urlDoPainelDaEmpresa(),
    actorUserId: adminCtx.user.id,
    requestId,
    comoDono: true,
  });
  if (r.ok) return ok({ url: r.url }, { requestId });
  const vivo = (r.details as { link_de_pagamento?: unknown } | undefined)?.link_de_pagamento;
  if (r.code === "pagamento_em_andamento" && typeof vivo === "string") return ok({ url: vivo }, { requestId });
  return fail(r.code, OWNER_MESSAGES[r.code] ?? r.message, r.status, {
    requestId,
    ...(r.details === undefined ? {} : { details: r.details }),
    ...(r.headers === undefined ? {} : { headers: r.headers }),
  });
}
