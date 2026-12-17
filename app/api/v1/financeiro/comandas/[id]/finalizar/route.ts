/** CLOSE the tab — the six things in a single transaction. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { finalizeSchema } from "@/lib/finance/service-order";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** The database error becomes a named response. */
function translateError(message: string): { code: string; status: number; texto: string } | null {
  if (message.includes("comanda_forbidden")) {
    return { code: "forbidden", status: 403, texto: "No permission to close tabs." };
  }
  if (message.includes("comanda_nao_encontrada")) {
    return { code: "not_found", status: 404, texto: "Tab not found." };
  }
  if (message.includes("comanda_cancelada")) {
    return { code: "conflict", status: 409, texto: "A canceled tab can't be closed." };
  }
  if (message.includes("forma_sem_conta")) {
    return {
      code: "validation_failed",
      status: 422,
      texto:
        "This payment method doesn't have a destination account yet. Set it in Settings › Finance.",
    };
  }
  if (message.includes("forma_de_pagamento_invalida")) {
    return { code: "validation_failed", status: 422, texto: "Invalid payment method." };
  }
  return null;
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = finalizeSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data, error } = await supabase.rpc("fn_finalizar_comanda", {
    p_org: authz.org.orgId,
    p_sale: id,
    p_payment_method: parsed.data.payment_method_id,
    p_loyalty_points: parsed.data.loyalty_points,
  });

  if (error) {
    const translated = translateError(error.message);
    if (translated) {
      return fail(translated.code as never, translated.texto, translated.status as never, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  const outcome = (data ?? {}) as { sale_id?: string; ja_finalizada?: boolean };

  // Auditing the REPEATED call would count the same billing twice for
  // whoever reads the audit later. The function says which of the two happened.
  if (!outcome.ja_finalizada) {
    await audit({
      action: "comanda.finalizada",
      resourceType: "sale",
      resourceId: id,
      requestId,
      metadata: {
        payment_method_id: parsed.data.payment_method_id,
        loyalty_points: parsed.data.loyalty_points,
      },
    });
  }

  return ok(outcome, { requestId });
}
