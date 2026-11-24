/** One entry: pay it, or delete it while it isn't money yet. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const updateSchema = z.object({
  /** The only path of change: pending becomes paid. Never the other way around. */
  pay: z.literal(true),
});

export async function PATCH(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = updateSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", "It can only be marked as paid.", 422, { requestId });
  }

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data: current } = await supabase
    .from("financial_entries")
    .select("id, status, origin, amount_cents, direction")
    .eq("id", id)
    .maybeSingle();
  if (!current) return fail("not_found", "Entry not found.", 404, { requestId });

  if (current.status === "paid") {
    // It isn't the user's error: they clicked twice. Returning the same outcome is
    // better than a 409 the screen would have to explain.
    return ok({ id, status: "paid", ja_pago: true }, { requestId });
  }

  const { error } = await supabase
    .from("financial_entries")
    .update({ status: "paid", paid_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "financeiro.lancamento_pago",
    resourceType: "financial_entry",
    resourceId: id,
    requestId,
    metadata: { amount_cents: current.amount_cents, direction: current.direction },
  });

  return ok({ id, status: "paid" }, { requestId });
}

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const { id } = await ctx.params;
  const supabase = await createClient();

  const { data: current } = await supabase
    .from("financial_entries")
    .select("id, status, origin, amount_cents")
    .eq("id", id)
    .maybeSingle();
  if (!current) return fail("not_found", "Entry not found.", 404, { requestId });

  if (current.status === "paid") {
    return fail(
      "conflict",
      "A paid entry isn't deleted. To undo it, record an opposite entry.",
      409,
      { requestId },
    );
  }
  if (current.origin !== "manual") {
    return fail(
      "conflict",
      "This entry came from a tab. To undo it, reverse the tab.",
      409,
      { requestId },
    );
  }

  const { error } = await supabase.from("financial_entries").delete().eq("id", id);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "financeiro.lancamento_removido",
    resourceType: "financial_entry",
    resourceId: id,
    requestId,
    metadata: { amount_cents: current.amount_cents },
  });

  return ok({ id, removed: true }, { requestId });
}
