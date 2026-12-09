/** Remove an item from the tab. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; itemId: string }> };

export async function DELETE(_req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const { id, itemId } = await ctx.params;
  const supabase = await createClient();

  const { data: tab } = await supabase
    .from("sales")
    .select("id, status, number")
    .eq("id", id)
    .maybeSingle();
  if (!tab) return fail("not_found", "Tab not found.", 404, { requestId });
  if (tab.status !== "open") {
    return fail(
      "conflict",
      tab.status === "finalized"
        ? "Tab already closed. To undo it, use the reversal."
        : "A canceled tab can't be changed.",
      409,
      { requestId },
    );
  }

  // `sale_id` in the filter besides `id`: without it, an itemId from ANOTHER tab of
  // the same organization would be deleted by this route, and RLS wouldn't see a problem …
  const { data, error } = await supabase
    .from("sale_items")
    .delete()
    .eq("id", itemId)
    .eq("sale_id", id)
    .select("id")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!data) return fail("not_found", "Item not found in this tab.", 404, { requestId });

  await audit({
    action: "comanda.item_removido",
    resourceType: "sale",
    resourceId: id,
    requestId,
    metadata: { number: tab.number, item_id: itemId },
  });

  return ok({ id: itemId, removed: true }, { requestId });
}
