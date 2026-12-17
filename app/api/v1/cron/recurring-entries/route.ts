/** Generates the entries for the recurring templates. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { authorizeCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** This month's accrual date for a template. */
export function monthAccountingPeriod(year: number, month: number, dayOfMonth: number): string {
  // Day 0 of the following month is this month's last day. `Date.UTC` because the
  // accrual is a civil date, not an instant:
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const day = Math.min(dayOfMonth, lastDay);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
  * Does the accrual still fit the contract? `ends_on` null = no deadline (every template
  * typed by hand); with a date, the accrual after it doesn't get created.
 */
export function isWithinDeadline(accrualDate: string, endsOn: string | null | undefined): boolean {
  return !endsOn || accrualDate <= endsOn;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth() + 1;

  const { data: templates, error } = await admin
    .from("recurring_entries")
    .select(
      "id, organization_id, account_id, account_plan_id, direction, amount_cents, currency, name, day_of_month, ends_on",
    )
    .eq("is_active", true);

  if (error) {
    logger.error("[recurring-entries] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch recurrences.", 500, { requestId });
  }

  let generated = 0;
  let alreadyExisted = 0;
  let failed = 0;

  for (const template of templates ?? []) {
    const accrualDate = monthAccountingPeriod(year, month, template.day_of_month as number);

    // Only generates once the date has arrived. Without this, on day 1 the twelve
    // bills of the whole month would be born and the pending screen would turn into a list of things …
    if (accrualDate > now.toISOString().slice(0, 10)) continue;
    // The contract ended (`ends_on`, written by the deal being won from
    // `recurring_months`): the accrual after the last month doesn't get created.
    if (!isWithinDeadline(accrualDate, template.ends_on as string | null)) continue;

    const { error: insertError } = await admin.from("financial_entries").insert({
      organization_id: template.organization_id,
      account_id: template.account_id,
      account_plan_id: template.account_plan_id,
      direction: template.direction,
      amount_cents: template.amount_cents,
      currency: template.currency,
      description: template.name,
      entry_date: accrualDate,
      status: "pending",
      origin: "recurring",
      recurring_entry_id: template.id,
    });

    if (!insertError) {
      generated += 1;
      continue;
    }
    // 23505 = the unique index caught it. It's the expected outcome on every run after
    // the first of the month, and it isn't an error.
    if (insertError.code === "23505") {
      alreadyExisted += 1;
      continue;
    }
    failed += 1;
    logger.error("[recurring-entries] insert falhou", {
      recurring_entry_id: template.id,
      organization_id: template.organization_id,
      error: insertError.message,
      requestId,
    });
  }

  // A run that generated nothing is NOT a mutation, and doesn't audit — the law is in
  // CLAUDE.md §Audit log, and `tests/unit/cron-audita-only-when-ha-effect.test.ts` …
  if (generated > 0) {
    await audit({
      action: "financeiro.recorrencia_gerada",
      resourceType: "financial_entry",
      requestId,
      metadata: { gerados: generated, ja_existiam: alreadyExisted, falharam: failed },
    });
  }

  return ok(
    { moldes: (templates ?? []).length, gerados: generated, ja_existiam: alreadyExisted, falharam: failed },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
