/** BLOCK A DAY — the missing entry point for a table already being respected. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { exceptionsTimeZone, exceptionInstants } from "@/lib/calendar/fechamentos-na-grade";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";
import { isUsableTimeZone } from "@/lib/time/time-zones";

export const dynamic = "force-dynamic";

const COLUMNS = "id, user_id, exception_date, is_unavailable, start_minute, end_minute, reason";

const createSchema = z
  .object({
    exception_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a date in YYYY-MM-DD"),
    /** Missing = the user themselves. Manager+ may specify someone else (RLS decides). */
    user_id: z.string().uuid().optional(),
    is_unavailable: z.boolean().default(true),
    start_minute: z.number().int().min(0).max(1440).default(0),
    end_minute: z.number().int().min(0).max(1440).default(1440),
    reason: z.string().trim().max(200).optional(),
  })
  .refine((v) => v.end_minute > v.start_minute, {
    message: "The end must be after the start.",
    path: ["end_minute"],
  });

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;

  const url = new URL(req.url);
  const de = url.searchParams.get("de");
  const through = url.searchParams.get("ate");

  const supabase = await createClient();
  let q = supabase
    .from("calendar_availability_exceptions")
    .select(COLUMNS)
    .eq("organization_id", authz.org.orgId)
    .order("exception_date", { ascending: true })
    .limit(500);
  // Without a window, return today onward: the list is for checking what's
  // coming up, and last year's holiday would only make the screen longer.
  if (de) q = q.gte("exception_date", de);
  else q = q.gte("exception_date", new Date().toISOString().slice(0, 10));
  if (through) q = q.lte("exception_date", through);

  const { data, error } = await q;
  if (error) return fail("internal_error", error.message, 500, { requestId });
  const rows = (data ?? []) as ListedRow[];
  if (rows.length === 0) return ok([], { requestId });

  // `comeca`/`termina` are ADDITIVE, so the Calendar grid can paint the blocked
  // range without recalculating the engine's result (`lib/calendar/fechamentos-na-grade.ts`). …
  const timezones = await personTimezones(supabase, authz.org.orgId, [
    ...new Set(rows.map((l) => l.user_id)),
  ]);
  return ok(
    rows.map((l) => ({
      ...l,
      ...exceptionInstants(l, timezones.daPessoa.get(l.user_id) ?? timezones.daOrganizacao),
    })),
    { requestId },
  );
}

type ListedRow = {
  id: string;
  user_id: string;
  exception_date: string;
  is_unavailable: boolean;
  start_minute: number;
  end_minute: number;
  reason: string | null;
};

/**
 * The timezone the ENGINE uses to read each person's exceptions — their
 * schedule's timezone, or the organization's if no readable schedule exists.
 */
async function personTimezones(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  ids: string[],
): Promise<{ daOrganizacao: string; daPessoa: Map<string, string> }> {
  const [disponibilidades, organization] = await Promise.all([
    supabase
      .from("attendant_availability")
      .select("user_id, schedule")
      .eq("organization_id", orgId)
      .in("user_id", ids),
    supabase.from("organizations").select("timezone").eq("id", orgId).maybeSingle(),
  ]);
  const organizationTimezone = isUsableTimeZone(
    (organization.data as { timezone?: string | null } | null)?.timezone,
  );
  const daPessoa = new Map<string, string>();
  for (const d of (disponibilidades.data ?? []) as Array<{ user_id: string; schedule: unknown }>) {
    daPessoa.set(d.user_id, exceptionsTimeZone(d.schedule, organizationTimezone));
  }
  return { daOrganizacao: organizationTimezone, daPessoa };
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const readResult = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) {
    return fail("validation_failed", t(readResult.error.issues[0]?.message ?? "invalid body"), 422, {
      requestId,
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendar_availability_exceptions")
    .insert({
      organization_id: authz.org.orgId,
      user_id: readResult.data.user_id ?? authz.user.id,
      exception_date: readResult.data.exception_date,
      is_unavailable: readResult.data.is_unavailable,
      start_minute: readResult.data.start_minute,
      end_minute: readResult.data.end_minute,
      reason: readResult.data.reason ?? null,
    })
    .select(COLUMNS)
    .single();

  if (error) {
    // 23505 is the UNIQUE constraint (same person, day, and time range): an
    // expected rejection, not a system error.
    if (error.code === "23505") {
      return fail("conflict", t("There's already a block for this day and time."), 409, {
        requestId,
      });
    }
    if (error.code === "42501") {
      return fail("forbidden", t("You can only change your own calendar."), 403, { requestId });
    }
    return fail("internal_error", error.message, 500, { requestId });
  }

  void audit({
    action: readResult.data.is_unavailable ? "agenda.dia_bloqueado" : "agenda.dia_aberto",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "calendar_availability_exception",
    resourceId: data.id,
    requestId,
    metadata: {
      exception_date: readResult.data.exception_date,
      dono: readResult.data.user_id ?? authz.user.id,
      dia_inteiro: readResult.data.start_minute === 0 && readResult.data.end_minute === 1440,
    },
  });

  return ok(data, { requestId, status: 201 });
}

const deleteSchema = z.object({ id: z.string().uuid() });

export async function DELETE(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "agenda" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  const readResult = deleteSchema.safeParse(await req.json().catch(() => ({})));
  if (!readResult.success) return fail("validation_failed", t("invalid id."), 422, { requestId });

  // ⚠️ This is a real DELETE and a deliberate exception to CLAUDE.md's
  // "nothing is deleted" rule. A block is not historical data:
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("calendar_availability_exceptions")
    .delete()
    .eq("id", readResult.data.id)
    .eq("organization_id", authz.org.orgId)
    .select("id, exception_date")
    .maybeSingle();

  if (error) return fail("internal_error", error.message, 500, { requestId });
  // No row means either it does not exist or RLS hid it. Both return 404 —
  // saying "it exists, but isn't yours" would disclose another user's calendar.
  if (!data) return fail("not_found", t("Block not found."), 404, { requestId });

  void audit({
    action: "agenda.bloqueio_removido",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "calendar_availability_exception",
    resourceId: data.id,
    requestId,
    metadata: { exception_date: data.exception_date },
  });

  return ok({ id: data.id }, { requestId });
}
