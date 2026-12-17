/** THE REQUEST NOBODY DECIDED FREES THE SLOT. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { expirationPatch } from "@/lib/calendar/patch-de-expiracao";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { calendarSettingsSchema } from "@/lib/schemas/settings";
import { createAdminClient } from "@/lib/supabase/admin";
import { afterSlotReleased, sweepExpiredOffers } from "@/lib/calendar/waitlist-offer-supabase";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** Cap per run. The sweep runs every 15 min; whatever is left comes back on the next one. */
const SWEEP_LIMIT = 500;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = new Date();

  // The slot-fit offer has its own deadline, shorter than the pending one. With the
  // module off this call doesn't touch the table.
  const encaixes = await sweepExpiredOffers(admin, { agora: now });

  // The deadline is PER ORGANIZATION, so the sweep can't use a single `created_at`
  // cut in SQL.
  const { data, error } = await admin
    .from("calendar_appointments")
    .select("id, organization_id, created_at, starts_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(SWEEP_LIMIT);

  if (error) {
    logger.error("[agenda-expira-pendentes] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch pending items.", 500, { requestId });
  }

  const rows = data ?? [];
  if (rows.length === 0) {
    return ok(
      { examinados: 0, expirados: 0, mantidos: 0, encaixes: encaixes.vencidas, reoferecidos: encaixes.reoferecidas },
      { requestId },
    );
  }

  // One SELECT per organization present, not one per row.
  const orgs = [...new Set(rows.map((l) => l.organization_id))];
  const { data: configs } = await admin
    .from("organizations")
    .select("id, settings")
    .in("id", orgs);

  const deadlineByOrg = new Map<string, number>();
  for (const o of configs ?? []) {
    const s = (o.settings as { agenda?: unknown } | null)?.agenda;
    deadlineByOrg.set(o.id, calendarSettingsSchema.parse(s ?? {}).pending_expires_after_minutes);
  }

  const expired: string[] = [];
  let kept = 0;
  for (const row of rows) {
    const deadline = deadlineByOrg.get(row.organization_id);
    if (deadline === undefined) {
      // An organization that vanished between the two queries: nothing is decided for it.
      kept += 1;
      continue;
    }
    const createdAt = Date.parse(row.created_at);
    if (Number.isNaN(createdAt) || createdAt + deadline * 60_000 > now.getTime()) {
      kept += 1;
      continue;
    }
    expired.push(row.id);
  }

  if (expired.length === 0) {
    return ok(
      { examinados: rows.length, expirados: 0, mantidos: kept, encaixes: encaixes.vencidas, reoferecidos: encaixes.reoferecidas },
      { requestId },
    );
  }

  // `.eq("status","pending")` again: if someone confirmed between the read and
  // here, the UPDATE doesn't reach the row — and that is what we want.
  const { data: efetivados, error: updateError } = await admin
    .from("calendar_appointments")
    .update(expirationPatch(now))
    .in("id", expired)
    .eq("status", "pending")
    .select("id");

  if (updateError) {
    logger.error("[agenda-expira-pendentes] update falhou", {
      error: updateError.message,
      tentados: expired.length,
      requestId,
    });
    return fail("internal_error", "Failed to expire pending items.", 500, { requestId });
  }

  const howMany = efetivados?.length ?? 0;

  // A pending item that expired is a slot that opened, and the held slot from the
  // waitlist also falls here if the organization's deadline is shorter than the offer's.
  for (const { id } of efetivados ?? []) {
    const organizationId = rows.find((l) => l.id === id)?.organization_id;
    if (organizationId) await afterSlotReleased({ organizationId, appointmentId: id, agora: now });
  }

  // A run that expired nothing is NOT a mutation and doesn't audit — the law is in
  // CLAUDE.md §Audit log, and `cron-audita-so-quando-ha-efeito.test.ts` sweeps the …
  if (howMany > 0) {
    await audit({
      action: "agenda.pendente_expirado",
      resourceType: "calendar_appointment",
      requestId,
      metadata: { expirados: howMany, examinados: rows.length },
    });
  }

  return ok(
    {
      examinados: rows.length,
      expirados: howMany,
      mantidos: kept,
      encaixes: encaixes.vencidas,
      reoferecidos: encaixes.reoferecidas,
    },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
