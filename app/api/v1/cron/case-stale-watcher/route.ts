/** THE CASE NO ONE OPENED ASKS FOR A HANDOFF AGAIN. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { translate } from "@/lib/i18n/dicionario";
import { normalizeLanguage, type Idioma } from "@/lib/i18n/idiomas";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { authorizeCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** One row from `fn_stalled_cases_due_for_reminder` (migration 0766). */
interface StaleCase {
  id: string;
  organization_id: string;
  title: string;
  opened_at: string;
  followup_attempts: number;
  cobrancas_na_espera: number;
  teto: number;
}

/**
  * How long a HANDOFF can go without anyone taking ownership before the first
  * alert. The case branch no longer uses this constant:
 */
const SILENCE_BEFORE_CHARGING_MS = 24 * 60 * 60 * 1000;

/** Cap for the HANDOFF branch. The case cap is `organizations.lembrete_caso_teto`. */
const MAXIMUM_CHARGES = 3;

/** Per-run cap. Runs hourly; anything left is picked up next time. */
const SCAN_LIMIT = 200;

function describeAgo(hours: number): string {
  const days = Math.floor(hours / 24);
  if (days >= 1) return days === 1 ? "a day ago" : `${days} days ago`;
  return `${Math.max(1, Math.round(hours))} hours ago`;
}

/** The SAME "N days ago", assembled from TRANSLATABLE PARTS. */
function waitInWords(hours: number, t: (text: string) => string): string {
  const days = Math.floor(hours / 24);
  if (days >= 1) return t("{tempo} ago").replace("{tempo}", `${days} ${days === 1 ? t("day") : t("days")}`);
  const h = Math.max(1, Math.round(hours));
  return t("{tempo} ago").replace("{tempo}", `${h} ${h === 1 ? t("hour") : t("hours")}`);
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!authorizeCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = Date.now();
  const cutoff = new Date(now - SILENCE_BEFORE_CHARGING_MS).toISOString();

    // The overdue calculation combines the case with the organization's cadence, so it
    // lives in the database:
  const { data, error } = await admin.rpc("fn_stalled_cases_due_for_reminder", {
    p_limite: SCAN_LIMIT,
  });

  if (error) {
    logger.error("[case-stale-watcher] consulta falhou", { error: error.message, requestId });
    return fail("internal_error", "Failed to fetch stalled cases.", 500, { requestId });
  }

  const cases = (data ?? []) as StaleCase[];
  let avisados = 0;
  let alreadyAlerted = 0;

  for (const staleCase of cases) {
    const hours = (now - Date.parse(staleCase.opened_at)) / 3_600_000;
    const attempt = staleCase.cobrancas_na_espera + 1;

        // One OPEN alert per case: while the previous one is unresolved, no
        // new one is created.
    const { data: alreadyOpen } = await admin
      .from("agent_inbox_items")
      .select("id")
      .eq("organization_id", staleCase.organization_id)
      .eq("kind", "case_stale")
      .eq("ref_id", staleCase.id)
      .eq("status", "open")
      .maybeSingle();

    if (alreadyOpen) {
      alreadyAlerted += 1;
      continue;
    }

    const { error: noticeError } = await admin.from("agent_inbox_items").insert({
      organization_id: staleCase.organization_id,
      kind: "case_stale",
            // `warn`, not `critical`: a customer is waiting, but nothing is broken. Red
            // is for outages — using it here devalues it.
      severity: "warn",
      title: `A conversation is waiting for a decision ${describeAgo(hours)}`,
      body:
        `"${staleCase.title}" has been waiting for someone from the team since it was opened, and the customer is still on the other side. Open the case and say what to do — complete it, ask the customer for information or hand it to a person.${(attempt >= staleCase.teto
          ? " This is the last automatic warning about it."
          : "")}`,
      ref_kind: "agent_case",
      ref_id: staleCase.id,
    });

    if (noticeError) {
      logger.error("[case-stale-watcher] aviso não foi aberto", {
        case_id: staleCase.id,
        organization_id: staleCase.organization_id,
        error: noticeError.message,
        requestId,
      });
      continue;
    }

        // BOTH counters increment: `cobrancas_na_espera` enforces the cap for this
        // wait, while `followup_attempts` remains the case's lifetime total, which …
    const { error: counterError } = await admin
      .from("agent_cases")
      .update({ followup_attempts: staleCase.followup_attempts + 1, reminders_while_waiting: attempt })
      .eq("id", staleCase.id)
      .eq("organization_id", staleCase.organization_id)
      .eq("status", "awaiting_human");

    if (counterError) {
      logger.error("[case-stale-watcher] contador não subiu", {
        case_id: staleCase.id,
        error: counterError.message,
        requestId,
      });
    }
    avisados += 1;
  }

    // A run that alerted nobody is NOT a mutation and isn't audited (CLAUDE.md §Audit
    // log, covered by `cron-audita-so-quando-ha-efeito.test.ts`).
  if (avisados > 0) {
    await audit({
      action: "ai.caso_parado_cobrado",
      resourceType: "agent_case",
      requestId,
      metadata: { avisados, examinados: cases.length },
    });
  }

  const handoffs = await chargeForgottenHandoffs(admin, cutoff, requestId);

  if (handoffs.cobradas > 0) {
    await audit({
      action: "ai.passagem_parada_cobrada",
      resourceType: "conversation",
      requestId,
      metadata: { cobradas: handoffs.cobradas, examinadas: handoffs.examinadas },
    });
  }

  return ok(
    {
      examinados: cases.length,
      avisados,
      ja_avisados: alreadyAlerted,
      passagens_examinadas: handoffs.examinadas,
      passagens_cobradas: handoffs.cobradas,
    },
    { requestId },
  );
}

/* THE SECOND BRANCH — a handoff no one acknowledged */

/** The ORGANIZATION's locale, cached per run. */
async function organizationLocale(
  admin: ReturnType<typeof createAdminClient>,
  organizationId: string,
  cache: Map<string, Idioma>,
): Promise<Idioma> {
  const cached = cache.get(organizationId);
  if (cached !== undefined) return cached;
  let locale: Idioma = "en";
  try {
    const { data } = await admin
      .from("organizations")
      .select("locale")
      .eq("id", organizationId)
      .maybeSingle();
    locale = normalizeLanguage((data as { locale?: string | null } | null)?.locale ?? null);
  } catch {
    locale = "en";
  }
  cache.set(organizationId, locale);
  return locale;
}

/** SCAN UNACKNOWLEDGED HANDOFFS AND BRING THE ALERT BACK. */
async function chargeForgottenHandoffs(
  admin: ReturnType<typeof createAdminClient>,
  cutoff: string,
  requestId: string,
): Promise<{ examinadas: number; cobradas: number }> {
  const { data, error } = await admin
    .from("customer_service_handoffs")
    .select("id, organization_id, conversation_id, created_at, reminder_count")
    .is("acknowledged_at", null)
    .lt("created_at", cutoff)
    .lt("reminder_count", MAXIMUM_CHARGES)
    .order("created_at", { ascending: true })
    .limit(SCAN_LIMIT);

  if (error) {
    logger.error("[case-stale-watcher] varredura de passagens falhou", {
      error: error.message,
      requestId,
    });
    return { examinadas: 0, cobradas: 0 };
  }

  const handoffs = data ?? [];
  const locales = new Map<string, Idioma>();
  const now = Date.now();
  let cobradas = 0;

  for (const p of handoffs) {
    const organizationId = p.organization_id as string;
    const conversationId = p.conversation_id as string;
    const attempt = (p.reminder_count as number) + 1;
    const hours = (now - Date.parse(p.created_at as string)) / 3_600_000;
    const locale = await organizationLocale(admin, organizationId, locales);
    const t = (text: string) => translate(text, locale);

    const title = `${t("Someone requested support and no one took over")} — ${waitInWords(hours, t)}`;
    const body =
      t(
        "The AI handed this conversation to a person and no one has taken over since. Open the conversation: the context of what's already been said is there.",
      ) +
      (attempt >= MAXIMUM_CHARGES
        ? ` ${t("This is the last automatic alert about this conversation.")}`
        : "");

        // The latest alert for that conversation, in ANY state: one resolved
        // without anyone taking ownership matters most — it disappeared from the screen …
    const { data: existing } = await admin
      .from("agent_inbox_items")
      .select("id, status")
      .eq("organization_id", organizationId)
      .eq("kind", "handoff")
      .eq("ref_kind", "conversation")
      .eq("ref_id", conversationId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const alertError = existing
      ? (
          await admin
            .from("agent_inbox_items")
            .update({ status: "open", resolved_at: null, severity: "warn", title: title, body: body })
            .eq("id", (existing as { id: string }).id)
            .eq("organization_id", organizationId)
        ).error
      : (
          await admin.from("agent_inbox_items").insert({
            organization_id: organizationId,
            kind: "handoff",
            severity: "warn",
            title: title,
            body: body,
            ref_kind: "conversation",
            ref_id: conversationId,
          })
        ).error;

    if (alertError) {
      logger.error("[case-stale-watcher] cobrança da passagem não foi aberta", {
        passagem_id: p.id,
        organization_id: organizationId,
        error: alertError.message,
        requestId,
      });
      continue;
    }

        // Increment the counter AFTER the alert: incrementing first would make a failed insert
        // consume one of the three attempts without alerting anyone.
    const { error: counterError } = await admin
      .from("customer_service_handoffs")
      .update({ reminder_count: attempt })
      .eq("id", p.id as string)
      .eq("organization_id", organizationId);

    if (counterError) {
      logger.error("[case-stale-watcher] contador da passagem não subiu", {
        passagem_id: p.id,
        error: counterError.message,
        requestId,
      });
    }
    cobradas += 1;
  }

  return { examinadas: handoffs.length, cobradas };
}

export const GET = handle;
export const POST = handle;
