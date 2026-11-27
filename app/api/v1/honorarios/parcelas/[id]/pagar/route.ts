/** Mark a fee installment as PAID. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { chaveDaRequisicao, comIdempotencia } from "@/lib/api/idempotency";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** Endpoint tag in the idempotency receipt. */
const ENDPOINT = "/api/v1/honorarios/parcelas/[id]/pagar";

const MODULE_NOT_INSTALLED =
  "The fees module isn't installed on this installation. Ask the administrator to install it in Installation settings › Modules.";

function moduleNotInstalled(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}

const bodySchema = z.object({
  account_id: z.string().uuid(),
  account_plan_id: z.string().uuid().nullish(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "honorarios_parcelas" });
  if (!authz.ok) return authz.response;
  const { id: installmentId } = await ctx.params;

  const parsedBody = bodySchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) {
    return fail("validation_failed", parsedBody.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  // If supplied, Idempotency-Key must be a UUID — the same rule as `message-templates`.
  const idempotencyKey = chaveDaRequisicao(req);
  if (idempotencyKey !== null && !z.string().uuid().safeParse(idempotencyKey).success) {
    return fail("validation_error", "Idempotency-Key deve ser UUID", 400, { requestId });
  }

  const supabase = await createClient();
  // Narrow here: TypeScript does not carry the preceding `if` into `payInstallment()`.
  const orgId = authz.org.orgId;
  const requestBody = parsedBody.data;

  /**
   * The side effect. Throws `Denial` on function denial: the idempotency helper
   * propagates it without saving a receipt, and a retry with the same key runs again …
   */
  async function payInstallment(): Promise<PaidInstallment> {
    const { data, error } = await supabase.rpc("fn_honorarios_parcela_pagar", {
      p_org: orgId,
      p_parcela: installmentId,
      p_account_id: requestBody.account_id,
      p_account_plan_id: requestBody.account_plan_id ?? null,
    });
    if (error) throw new Denial(denialResponse(error, requestId));

    const paidInstallment = data as PaidInstallment;
    await audit({
      action: "honorarios.parcela_paga",
      resourceType: "honorarios_parcela",
      resourceId: installmentId,
      requestId,
      metadata: {
        contrato_id: paidInstallment.contrato_id,
        financial_entry_id: paidInstallment.financial_entry_id,
      },
    });
    return paidInstallment;
  }

  try {
    if (idempotencyKey === null) return ok(await payInstallment(), { requestId });

    // With the key, retrying the SAME request (e.g. a network failure after payment)
    // returns the stored receipt instead of "already paid".
    const outcome = await comIdempotencia({
      db: supabase,
      organizationId: orgId,
      endpoint: ENDPOINT,
      chave: idempotencyKey,
      corpo: { parcela_id: installmentId, ...requestBody },
      executar: async () => ({ resposta: await payInstallment(), status: 200 }),
    });
    if (outcome.tipo === "conflito") {
      return fail(
        "idempotency_conflict",
        "This idempotency key has already been used with different content.",
        409,
        { requestId },
      );
    }
    if (outcome.tipo === "em_curso") {
      return fail(
        "idempotency_in_progress",
        "The same payment is still in progress. Try again in a moment.",
        409,
        { requestId },
      );
    }
    return ok(outcome.resposta, { requestId });
  } catch (paymentError) {
    if (paymentError instanceof Denial) return paymentError.response;
    return fail("internal_error", "Error recording the payment.", 500, { requestId });
  }
}

type PaidInstallment = {
  id: string;
  contrato_id: string;
  numero: number;
  valor_cents: number;
  status: string;
  financial_entry_id: string;
};

/** The function's denial as the corresponding HTTP response. */
class Denial extends Error {
  constructor(readonly response: Response) {
    super("recusa");
  }
}

function denialResponse(error: { message?: string; code?: string }, requestId: string): Response {
  if (moduleNotInstalled(error)) {
    return fail("module_not_installed", MODULE_NOT_INSTALLED, 409, { requestId });
  }
  if (error.message === "honorarios_forbidden") {
    return fail("forbidden_role", "Papel insuficiente.", 403, { requestId });
  }
  if (error.message === "parcela_nao_encontrada") {
    return fail("not_found", "Installment not found.", 404, { requestId });
  }
  if (error.message === "parcela_ja_paga") {
    return fail("validation_failed", "This installment is already paid.", 422, { requestId });
  }
  if (error.message === "conta_invalida" || error.code === "23503") {
    return fail("validation_failed", "Invalid account or chart of accounts.", 422, { requestId });
  }
  return fail("internal_error", "Error recording the payment.", 500, { requestId });
}
