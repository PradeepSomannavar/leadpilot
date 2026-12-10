/** THE TAB — open and list. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { organizationCurrency } from "@/lib/catalog/org-currency";
import { openOrderTicketSchema } from "@/lib/finance/service-order";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const authz = await requireRole("viewer", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const limit = Math.min(Number(url.searchParams.get("limit")) || DEFAULT_LIMIT, MAX_LIMIT);

  const supabase = await createClient();
  let q = supabase
    .from("sales")
    // SINGLE literal, not concatenation: supabase-js infers the result type
    // from the select TEXT, and a `+` in the middle reduces it to `string`
    // — the `sale_items(...)` embed stops existing for TypeScript.
    .select(
      "id, number, status, contact_id, attendant_user_id, appointment_id, discount_cents, total_cents, currency, payment_method_id, notes, finalized_at, cancelled_at, reversed_at, created_at, sale_items(id, description, quantity, unit_price_cents, discount_cents, total_cents, commission_percent, attendant_user_id, event_type_id)",
    )
    .order("number", { ascending: false })
    .limit(limit);

  if (status === "open" || status === "finalized" || status === "cancelled") {
    q = q.eq("status", status);
  }

  const { data, error } = await q;
  if (error) return fail("internal_error", error.message, 500, { requestId });

  // An OPEN tab's total is always derived from the items. `total_cents` is only
  // written on closing, and reading the column before that would show zero on a …
  const tabs = (data ?? []).map((c) => {
    const items = (c.sale_items ?? []) as Array<{ total_cents: number }>;
    const sum = items.reduce((acc, i) => acc + Number(i.total_cents), 0);
    return {
      ...c,
      total_cents:
        c.status === "open" ? Math.max(sum - Number(c.discount_cents ?? 0), 0) : c.total_cents,
    };
  });

  return ok(tabs, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const parsed = openOrderTicketSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return fail("validation_failed", parsed.error.issues[0]?.message ?? "invalid body", 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const org = authz.org.orgId;

  // IDEMPOTENCY PER APPOINTMENT, before any write.
  if (parsed.data.appointment_id) {
    const { data: existing } = await supabase
      .from("sales")
      .select("id, number, status")
      .eq("organization_id", org)
      .eq("appointment_id", parsed.data.appointment_id)
      .neq("status", "cancelled")
      .maybeSingle();
    if (existing) return ok({ ...existing, ja_existia: true }, { requestId });
  }

  const { data: nextNumber, error: numberError } = await supabase.rpc("fn_proximo_numero_de_comanda", {
    p_org: org,
  });
  if (numberError) return fail("internal_error", numberError.message, 500, { requestId });

  // THE CURRENCY COMES FROM THE ORGANIZATION, never from the body and never from the column default.
  const currency = await organizationCurrency(supabase, org);

  const { data, error } = await supabase
    .from("sales")
    .insert({
      organization_id: org,
      number: nextNumber as number,
      contact_id: parsed.data.contact_id ?? null,
      appointment_id: parsed.data.appointment_id ?? null,
      attendant_user_id: authz.user.id,
      created_by_user_id: authz.user.id,
      notes: parsed.data.notes ?? null,
      currency: currency,
    })
    .select("id, number, status")
    .single();

  if (error) {
    // 23505 = the race the unique index caught: the number was taken between the
    // sequence call and the insert, or the appointment already had a tab.
    if (error.code === "23505") {
      return fail("conflict", "This tab has already been opened.", 409, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  await audit({
    action: "comanda.aberta",
    resourceType: "sale",
    resourceId: data.id,
    requestId,
    metadata: { number: data.number, appointment_id: parsed.data.appointment_id ?? null },
  });

  return ok(data, { requestId });
}
