/** INSTALLMENTS of a fee agreement — the payment schedule. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { organizationCurrency } from "@/lib/catalogo/moeda-da-org";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const MODULE_NOT_INSTALLED =
  "The fees module isn't installed on this installation. Ask the administrator to install it in Installation settings › Modules.";

function moduleNotInstalled(error: { code?: string } | null): boolean {
  return error?.code === "42P01";
}

const createSchema = z.object({
  numero: z.number().int().min(1),
  vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Invalid date."),
  valor_cents: z.number().int().min(1),
});

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "honorarios_parcelas" });
  if (!authz.ok) return authz.response;
  const { id: contractId } = await ctx.params;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("honorarios_parcelas")
    .select("id, contrato_id, numero, vencimento, valor_cents, currency, financial_entry_id, status")
    .eq("contrato_id", contractId)
    .order("numero", { ascending: true });

  if (error) {
    if (moduleNotInstalled(error)) {
      return fail("module_not_installed", MODULE_NOT_INSTALLED, 409, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  return ok(data ?? [], { requestId });
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("manager", { requestId, resource: "honorarios_parcelas" });
  if (!authz.ok) return authz.response;
  const { id: contractId } = await ctx.params;

  const parsedBody = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsedBody.success) {
    return fail("validation_failed", parsedBody.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();

  // `honorarios_parcelas` got its own column (`currency`, migration 0770)
  // instead of inheriting currency at READ time:
  const currency = await organizationCurrency(supabase, authz.org.orgId);

  const { data, error } = await supabase
    .from("honorarios_parcelas")
    .insert({
      organization_id: authz.org.orgId,
      contrato_id: contractId,
      numero: parsedBody.data.numero,
      vencimento: parsedBody.data.vencimento,
      valor_cents: parsedBody.data.valor_cents,
      currency: currency,
    })
    .select("id, contrato_id, numero, vencimento, valor_cents, currency, status")
    .single();

  if (error) {
    if (moduleNotInstalled(error)) {
      return fail("module_not_installed", MODULE_NOT_INSTALLED, 409, { requestId });
    }
    // 23503: the contract does not exist. 42501: it exists in another organization — RLS from
    // migration 0480 denies the installment that references it (`manager` was required above).
    if (error.code === "23503" || error.code === "42501") {
      return fail("validation_failed", "Invalid contract for this organization.", 422, {
        requestId,
      });
    }
    if (error.code === "23505") {
      return fail("validation_failed", "There's already an installment with this number.", 422, {
        requestId,
      });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  await audit({
    action: "honorarios.parcela_criada",
    resourceType: "honorarios_parcela",
    resourceId: data.id,
    requestId,
    metadata: { contrato_id: contractId, numero: data.numero, valor_cents: data.valor_cents },
  });

  return ok(data, { requestId });
}
