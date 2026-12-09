/** THE APPOINTMENTS THAT HAPPENED AND WERE LEFT WITHOUT A TAB. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isModuleEnabled } from "@/lib/installation/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** How many appointments the list shows. The billing batch has its own ceiling. */
const CEILING = 100;

/** How many days back the sweep looks, when nobody said. */
const DEFAULT_WINDOW_DAYS = 30;

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  // #1907 item 4 — a tab is a TABLE MODULE: without `modulos_instalados` the
  // active row, the five tables don't exist and the route doesn't exist.
  const admin = createAdminClient();
  if (!(await isModuleEnabled(admin, "financeiro"))) return fail("not_found", "Not found", 404, { requestId });
  const authz = await requireRole("agent", { requestId, resource: "financeiro" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const now = new Date();
  const from =
    url.searchParams.get("de") ??
    new Date(now.getTime() - DEFAULT_WINDOW_DAYS * 86_400_000).toISOString();

  const supabase = await createClient();

  const { data: appointments, error } = await supabase
    .from("calendar_appointments")
    .select(
      "id, title, starts_at, contact_id, event_type_id, status, calendar_event_types(name, default_price_cents)",
    )
    .in("status", ["confirmed", "completed"])
    .gte("starts_at", from)
    .lt("starts_at", now.toISOString())
    .order("starts_at", { ascending: true })
    .limit(CEILING);

  if (error) return fail("internal_error", error.message, 500, { requestId });
  if (!appointments?.length) return ok([], { requestId });

  // Which ones already have a tab. One query only, not one per appointment: the second
  // form works in development and brings the screen down with thirty appointments.
  const ids = appointments.map((a) => a.id);
  const { data: tabs } = await supabase
    .from("sales")
    .select("appointment_id")
    .in("appointment_id", ids)
    .neq("status", "cancelled");

  const alreadyBilled = new Set((tabs ?? []).map((c) => c.appointment_id as string));

  const pending = appointments
    .filter((a) => !alreadyBilled.has(a.id))
    .map((a) => {
      const eventType = Array.isArray(a.calendar_event_types)
        ? a.calendar_event_types[0]
        : a.calendar_event_types;
      return {
        appointment_id: a.id,
        title: a.title,
        starts_at: a.starts_at,
        contact_id: a.contact_id,
        event_type_id: a.event_type_id,
        service_name: eventType?.name ?? null,
        // Null when the type has no default price. The screen shows that as
        // "no price" and the batch refuses the row, instead of billing a value …
        suggested_price_cents: eventType?.default_price_cents ?? null,
      };
    });

  return ok(pending, { requestId });
}
