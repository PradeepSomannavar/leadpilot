/** Generates the entries for the recurring templates. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** This month's accrual date for a template. */
export function competenciaDoMes(ano: number, mes: number, diaDoMes: number): string {
  // Day 0 of the following month is this month's last day. `Date.UTC` because the
  // accrual is a civil date, not an instant:
  const ultimoDia = new Date(Date.UTC(ano, mes, 0)).getUTCDate();
  const dia = Math.min(diaDoMes, ultimoDia);
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

/**
  * Does the accrual still fit the contract? `ends_on` null = no deadline (every template
  * typed by hand); with a date, the accrual after it doesn't get created.
 */
export function dentroDoPrazo(competencia: string, endsOn: string | null | undefined): boolean {
  return !endsOn || competencia <= endsOn;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();
  const ano = agora.getUTCFullYear();
  const mes = agora.getUTCMonth() + 1;

  const { data: moldes, error } = await admin
    .from("recurring_entries")
    .select(
      "id, organization_id, account_id, account_plan_id, direction, amount_cents, currency, name, day_of_month, ends_on",
    )
    .eq("is_active", true);

  if (error) {
    logger.error("[recurring-entries] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch recurrences.", 500, { requestId });
  }

  let gerados = 0;
  let jaExistiam = 0;
  let falharam = 0;

  for (const molde of moldes ?? []) {
    const competencia = competenciaDoMes(ano, mes, molde.day_of_month as number);

    // Only generates once the date has arrived. Without this, on day 1 the twelve
    // bills of the whole month would be born and the pending screen would turn into a list of things …
    if (competencia > agora.toISOString().slice(0, 10)) continue;
    // The contract ended (`ends_on`, written by the deal being won from
    // `recurring_months`): the accrual after the last month doesn't get created.
    if (!dentroDoPrazo(competencia, molde.ends_on as string | null)) continue;

    const { error: erroInsert } = await admin.from("financial_entries").insert({
      organization_id: molde.organization_id,
      account_id: molde.account_id,
      account_plan_id: molde.account_plan_id,
      direction: molde.direction,
      amount_cents: molde.amount_cents,
      currency: molde.currency,
      description: molde.name,
      entry_date: competencia,
      status: "pending",
      origin: "recurring",
      recurring_entry_id: molde.id,
    });

    if (!erroInsert) {
      gerados += 1;
      continue;
    }
    // 23505 = the unique index caught it. It's the expected outcome on every run after
    // the first of the month, and it isn't an error.
    if (erroInsert.code === "23505") {
      jaExistiam += 1;
      continue;
    }
    falharam += 1;
    logger.error("[recurring-entries] insert falhou", {
      recurring_entry_id: molde.id,
      organization_id: molde.organization_id,
      error: erroInsert.message,
      requestId,
    });
  }

  // A run that generated nothing is NOT a mutation, and doesn't audit — the law is in
  // CLAUDE.md §Audit log, and `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` …
  if (gerados > 0) {
    await audit({
      action: "financeiro.recorrencia_gerada",
      resourceType: "financial_entry",
      requestId,
      metadata: { gerados, ja_existiam: jaExistiam, falharam },
    });
  }

  return ok(
    { moldes: (moldes ?? []).length, gerados, ja_existiam: jaExistiam, falharam },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
