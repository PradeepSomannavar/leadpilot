/** LOYALTY — a customer's balance and statement. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const STATEMENT_LIMIT = 100;

const movementSchema = z.object({
  contact_id: z.string().uuid(),
  /**
   * Signed: earning is positive, redeeming is negative. Zero is refused because a
   * movement that moves nothing only pollutes the statement that explains the balance.
   */
  points: z.number().int().min(-100_000).max(100_000).refine((v) => v !== 0, {
    message: "The movement must add or subtract some points.",
  }),
  reason: z.string().min(3).max(200),
});

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 — `loyalty_ledger` is a table of the `financeiro` module: without it installed the
  // route doesn't exist (404), same shape as the tab routes.
  if (!(await isModuleEnabled(createAdminClient(), "financeiro"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const authz = await requireRole("viewer", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const contactId = new URL(req.url).searchParams.get("contact_id");
  if (!contactId) {
    return fail("validation_failed", "Informe o contato.", 422, { requestId });
  }

  const supabase = await createClient();

  const { data: balance, error: balanceError } = await supabase.rpc("fn_saldo_de_fidelidade", {
    p_org: authz.org.orgId,
    p_contact: contactId,
  });
  if (balanceError) return fail("internal_error", balanceError.message, 500, { requestId });

  const { data: statement, error } = await supabase
    .from("loyalty_ledger")
    .select("id, points, reason, sale_id, created_at")
    .eq("contact_id", contactId)
    .order("created_at", { ascending: false })
    .limit(STATEMENT_LIMIT);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  return ok({ contact_id: contactId, saldo: balance ?? 0, extrato: statement ?? [] }, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 — `loyalty_ledger` is a table of the `financeiro` module: without it installed the
  // route doesn't exist (404), same shape as the tab routes.
  if (!(await isModuleEnabled(createAdminClient(), "financeiro"))) {
    return fail("not_found", "Not found", 404, { requestId });
  }
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = movementSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("loyalty_ledger")
    .insert({
      organization_id: authz.org.orgId,
      contact_id: parsed.data.contact_id,
      points: parsed.data.points,
      reason: parsed.data.reason,
      created_by_user_id: authz.user.id,
    })
    .select("id, points, reason, created_at")
    .single();

  if (error) {
    if (error.code === "23503") {
      return fail("validation_failed", "Invalid contact.", 422, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  // ⚠️ THE REASON DOES NOT GO INTO THE AUDIT, and here the line is even more direct than in
  // the reversal:
  await audit({
    action: parsed.data.points > 0 ? "fidelidade.ponto_dado" : "fidelidade.ponto_resgatado",
    resourceType: "contact",
    resourceId: parsed.data.contact_id,
    requestId,
    metadata: {
      points: parsed.data.points,
      motivo_informado: true,
      motivo_chars: parsed.data.reason.length,
    },
  });

  return ok(data, { requestId });
}
