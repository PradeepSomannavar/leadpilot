/** One tab: read, give a discount, cancel. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { updateOrderTicketSchema } from "@/lib/finance/service-order";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const authz = await requireRole("viewer", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sales")
    // Single literal — see the note in `comandas/route.ts`.
    .select(
      "id, number, status, contact_id, attendant_user_id, appointment_id, discount_cents, total_cents, currency, payment_method_id, notes, finalized_at, cancelled_at, cancel_reason, reversed_at, reverse_reason, created_at, sale_items(id, description, quantity, unit_price_cents, discount_cents, total_cents, commission_percent, attendant_user_id, event_type_id, created_at)",
    )
    .eq("id", id)
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", "Tab not found.", 404, { requestId });

  const items = (data.sale_items ?? []) as Array<{ total_cents: number }>;
  const sum = items.reduce((acc, i) => acc + Number(i.total_cents), 0);
  return ok(
    {
      ...data,
      items_total_cents: sum,
      total_cents:
        data.status === "open"
          ? Math.max(sum - Number(data.discount_cents ?? 0), 0)
          : data.total_cents,
    },
    { requestId },
  );
}

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = updateOrderTicketSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data: current } = await supabase
    .from("sales")
    .select("id, status, number")
    .eq("id", id)
    .maybeSingle();
  if (!current) return fail("not_found", "Tab not found.", 404, { requestId });

  if (current.status !== "open") {
    return fail(
      "conflict",
      current.status === "finalized"
        ? "Tab already closed. To undo it, use the reversal."
        : "A canceled tab can't be changed.",
      409,
      { requestId },
    );
  }

  const change: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.discount_cents !== undefined) change.discount_cents = parsed.data.discount_cents;
  if (parsed.data.notes !== undefined) change.notes = parsed.data.notes;
  if (parsed.data.cancel) {
    change.status = "cancelled";
    change.cancelled_at = new Date().toISOString();
  }

  const { error } = await supabase.from("sales").update(change).eq("id", id);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  // ⚠️ NEVER spread the parsed body here. `lib/audit` writes `metadata` RAW into
  // `api_audit_log`, with no sanitizer, with years of retention — and the cascade of …
  await audit({
    action: parsed.data.cancel ? "comanda.cancelada" : "comanda.alterada",
    resourceType: "sale",
    resourceId: id,
    requestId,
    metadata: {
      number: current.number,
      alterou_notes: parsed.data.notes !== undefined,
      discount_cents: parsed.data.discount_cents ?? null,
      cancelada: parsed.data.cancel === true,
    },
  });

  return ok({ id, status: parsed.data.cancel ? "cancelled" : "open" }, { requestId });
}
