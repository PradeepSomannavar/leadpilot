/** The tab's items. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { itemSchema, totalDoItem } from "@/lib/finance/service-order";
import { itemPercentage } from "@/lib/finance/item-commission";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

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

  const parsed = itemSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const { id } = await ctx.params;
  const supabase = await createClient();
  const org = authz.org.orgId;

  const { data: tab } = await supabase
    .from("sales")
    .select("id, status, number, attendant_user_id, calendar_appointments(owner_user_id)")
    .eq("id", id)
    .maybeSingle();
  if (!tab) return fail("not_found", "Tab not found.", 404, { requestId });
  if (tab.status !== "open") {
    return fail("conflict", "Only an open tab accepts items.", 409, { requestId });
  }

  // Without an attendant in the body, the tab's appointment owner applies and, without that,
  // the tab's (whoever opened it).
  const appointment = Array.isArray(tab.calendar_appointments)
    ? tab.calendar_appointments[0]
    : tab.calendar_appointments;
  const attendant =
    parsed.data.attendant_user_id ?? appointment?.owner_user_id ?? tab.attendant_user_id ?? null;

  const percent = await itemPercentage(supabase, org, {
    attendantUserId: attendant,
    eventTypeId: parsed.data.event_type_id ?? null,
  });

  const total = totalDoItem({
    quantidade: parsed.data.quantity,
    precoUnitarioCents: parsed.data.unit_price_cents,
    descontoCents: parsed.data.discount_cents,
  });

  const { data, error } = await supabase
    .from("sale_items")
    .insert({
      organization_id: org,
      sale_id: id,
      event_type_id: parsed.data.event_type_id ?? null,
      description: parsed.data.description,
      attendant_user_id: attendant,
      quantity: parsed.data.quantity,
      unit_price_cents: parsed.data.unit_price_cents,
      discount_cents: parsed.data.discount_cents,
      total_cents: total,
      commission_percent: percent,
    })
    .select("id, description, quantity, unit_price_cents, discount_cents, total_cents, commission_percent")
    .single();

  if (error) return fail("internal_error", error.message, 500, { requestId });

  await audit({
    action: "comanda.item_incluido",
    resourceType: "sale",
    resourceId: id,
    requestId,
    metadata: { number: tab.number, item_id: data.id, total_cents: total, commission_percent: percent },
  });

  return ok(data, { requestId });
}
