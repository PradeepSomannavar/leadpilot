/** THE CONTACT'S BIRTHDAY — a saved date that used to trigger nothing. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { partesNoFuso } from "@/lib/agenda/fuso";
import { ok, fail } from "@/lib/api/wrappers";
import {
  aniversarioDoAviso,
  anoDoAniversario,
  aniversariosAlvo,
  configDoAniversario,
} from "@/lib/automation/aniversario-do-contato";
import { audit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { autorizaCron } from "@/lib/auth/cron-auth";

export const dynamic = "force-dynamic";

/** The organization's wall clock for sending birthday wishes. */
export const HORA_DE_PARABENIZAR = 9;

/** Timezone for anyone who hasn't set one — the product-wide default. */
const DEFAULT_TIMEZONE = "America/Sao_Paulo";

/** Maximum contacts an organization can congratulate per run. */
const CAP_PER_ORGANIZATION = 200;

/** PostgREST builds the `in` list into the URL, and URLs have a limit. */
const BATCH_SIZE = 100;

/** Which birthday days this organization congratulates RIGHT NOW. */
export function diasDeAniversarioAgora(now: Date, timezone: string): number[] {
  return diasDeAniversarioEm(now, timezone, 0);
}

/** The same days, for a rule with N days' notice (#3726). */
export function diasDeAniversarioEm(now: Date, timezone: string, daysAhead: number): number[] {
  const { ano: year, mes: month, dia: day, hora: hour } = partesNoFuso(now, timezone);
  if (hour !== HORA_DE_PARABENIZAR) return [];

  const twoDigits = (n: number) => String(n).padStart(2, "0");
  return aniversariosAlvo(`${year}-${twoDigits(month)}-${twoDigits(day)}`, daysAhead);
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const now = new Date();

  const { data: rules, error: rulesError } = await admin
    .from("automation_rules")
    .select("id, organization_id, trigger_config")
    .eq("trigger_event", "contact.birthday")
    .eq("is_active", true);

  if (rulesError) {
    logger.error("[contact-birthdays] consulta de regras falhou", {
      error: rulesError.message,
      requestId,
    });
    return fail("internal_error", "Failed to fetch rules.", 500, { requestId });
  }

  const allRules = rules ?? [];
  if (allRules.length === 0) {
    return ok(
      { organizacoes: 0, regras: 0, examinados: 0, emitidos: 0, pulados: {} },
      { requestId },
    );
  }

  const organizationsWithRule = [...new Set(allRules.map((r) => r.organization_id as string))];
  const { data: organizations } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", organizationsWithRule.slice(0, BATCH_SIZE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const skip = (motivo: string, count = 1) => {
    pulados[motivo] = (pulados[motivo] ?? 0) + count;
  };

  for (const organization of organizations ?? []) {
    const org = organization.id as string;
    const timezone = (organization.timezone as string | null) ?? DEFAULT_TIMEZONE;

    let parede: ReturnType<typeof partesNoFuso>;
    try {
      parede = partesNoFuso(now, timezone);
    } catch {
            // `partesNoFuso` intentionally throws for an invalid timezone. An organization
            // with a mistyped field must not bring down the scan for others.
      skip("fuso_invalido");
      continue;
    }
        // Outside the configured hour, the entire organization is skipped — this is what makes the
        // hourly scan run once per day in each timezone.
    if (parede.hora !== HORA_DE_PARABENIZAR) continue;

    const twoDigits = (n: number) => String(n).padStart(2, "0");
    const dataLocal = `${parede.ano}-${twoDigits(parede.mes)}-${twoDigits(parede.dia)}`;
        // The run can reach the configured hour TWICE on the day the timezone
        // moves backward (end of daylight saving time).
    const since = new Date(now.getTime() - 26 * 3_600_000).toISOString();

    for (const rule of allRules) {
      if (rule.organization_id !== org) continue;
      const ruleId = rule.id as string;

      const config = configDoAniversario(rule.trigger_config);
      if (!config) {
                // Malformed row (manually populated, or from before the screen existed) matches
                // nothing and doesn't prevent the others from running.
        skip("config_invalida");
        continue;
      }

      const days = aniversariosAlvo(dataLocal, config.dias_antecedencia);
      const birthdayDate = aniversarioDoAviso(dataLocal, config.dias_antecedencia);
      const noticeYear = anoDoAniversario(birthdayDate);
      if (days.length === 0 || noticeYear === null) {
        skip("config_invalida");
        continue;
      }

      const { data: contacts, error } = await admin
        .from("contacts")
        .select("id")
        .eq("organization_id", org)
        .in("birthday_md", days)
        .eq("is_blocked", false)
        .not("phone_number", "is", null)
        .limit(CAP_PER_ORGANIZATION);

      if (error) {
        logger.error("[contact-birthdays] consulta de contatos falhou", {
          organization_id: org,
          rule_id: ruleId,
          error: error.message,
          requestId,
        });
        skip("consulta_falhou");
        continue;
      }
      if (!contacts?.length) continue;
      examinados += contacts.length;

      const ids = contacts.map((c) => c.id as string);
      const jaEmitidos = new Set<string>();

            // The YEARLY lock: same contact, SAME RULE, SAME birthday.
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const batch = ids.slice(i, i + BATCH_SIZE);
        const { data: previousRows } = await admin
          .from("event_log")
          .select("entity_id")
          .eq("organization_id", org)
          .eq("event_type", "contact.birthday")
          .eq("payload->>rule_id", ruleId)
          .eq("payload->>ano_do_aniversario", String(noticeYear))
          .in("entity_id", batch);
        for (const previousRow of previousRows ?? []) jaEmitidos.add(previousRow.entity_id as string);
      }

            // The LEGACY lock, for someone already congratulated today by a version that
            // didn't stamp `rule_id`:
      for (let i = 0; i < ids.length; i += BATCH_SIZE) {
        const batch = ids.slice(i, i + BATCH_SIZE);
        const { data: recentes } = await admin
          .from("event_log")
          .select("entity_id, payload")
          .eq("organization_id", org)
          .eq("event_type", "contact.birthday")
          .in("entity_id", batch)
          .gte("created_at", since);
        for (const recent of recentes ?? []) {
                    // `Json` → object: the `event_log` payload has no schema, and the
                    // double assertion is what the generated type requires to read a key.
          const loaded = (recent.payload ?? null) as unknown as Record<string, unknown> | null;
          if (loaded && typeof loaded.rule_id === "string") continue;
          jaEmitidos.add(recent.entity_id as string);
        }
      }

      for (const contact of contacts) {
        const id = contact.id as string;
        if (jaEmitidos.has(id)) {
          skip("ja_emitido");
          continue;
        }
        const { error: eventError } = await admin.rpc("emit_event" as never, {
                    // Intentional literal: `tests/unit/aniversario-oferece-condicao-que-
                    // funciona.test.ts` reads the emitter FROM SOURCE and compares it …
          p_event_type: "contact.birthday",
          p_entity_kind: "contact",
          p_entity_id: id,
                    // The LOCAL date goes in the payload because that's what the organization sees:
          p_payload: {
            rule_id: ruleId,
            dias_antecedencia: config.dias_antecedencia,
            data_do_aniversario: birthdayDate,
            ano_do_aniversario: noticeYear,
            local_date: dataLocal,
          },
          p_metadata: { actor_kind: "system", source: "cron/contact-birthdays" },
          p_organization_id: org,
        });
        if (eventError) {
          logger.error("[contact-birthdays] emit_event falhou", {
            organization_id: org,
            rule_id: ruleId,
            contact_id: id,
            error: eventError.message,
            requestId,
          });
          skip("emissao_falhou");
          continue;
        }
        emitidos += 1;
      }
    }
  }

    // A run that emitted nothing is NOT a mutation, so it isn't audited — the rule is in
    // CLAUDE.md §Audit log, and `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` …
  if (emitidos > 0) {
    await audit({
      action: "contact.aniversario_emitido",
      resourceType: "contact",
      metadata: { emitidos, examinados, pulados },
      requestId,
    });
  }

  return ok(
    {
      organizacoes: (organizations ?? []).length,
      regras: allRules.length,
      examinados,
      emitidos,
      pulados,
    },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
