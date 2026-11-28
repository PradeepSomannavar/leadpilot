/** THE PIPELINE DATE NOTIFIES WHEN N DAYS ARE LEFT (issue #989) — the sweep. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  TAMANHO_DO_LOTE,
  TETO_POR_ORGANIZACAO,
  diaLocal,
  eHoraDaVarredura,
  fusoDaOrganizacao,
} from "@/lib/automation/cron-de-data";
import {
  GATILHO_DE_DATA_DO_FUNIL,
  casaNaData,
  chaveDeDisparo,
  chaveDeDisparoComValor,
  configDoGatilhoDeData,
  diaAlvo,
  diaBrasileiro,
} from "@/lib/automation/gatilho-de-data-do-funil";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** The raw shape of `crm_leads.custom_fields` — jsonb with no declared schema. */
type DealFields = Record<string, unknown> | null;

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
    .eq("trigger_event", GATILHO_DE_DATA_DO_FUNIL)
    .eq("is_active", true);

  if (rulesError) {
    logger.error("[lead-date-field-due] consulta de regras falhou", {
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

  const orgsWithRule = [...new Set(allRules.map((r) => r.organization_id as string))];
  const { data: organizations } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", orgsWithRule.slice(0, TAMANHO_DO_LOTE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const skip = (reason: string, howMany = 1) => {
    pulados[reason] = (pulados[reason] ?? 0) + howMany;
  };

  for (const organization of organizations ?? []) {
    const org = organization.id as string;
    const timezone = fusoDaOrganizacao(organization.timezone as string | null);

    let localToday: string;
    try {
      // `partesNoFuso` throws on a nonexistent time zone, on purpose: an organization
      // with the field typed wrong can't take down the sweep for the others.
      if (!eHoraDaVarredura(now, timezone)) continue;
      localToday = diaLocal(now, timezone);
    } catch {
      skip("fuso_invalido");
      continue;
    }

    for (const rule of allRules) {
      if (rule.organization_id !== org) continue;

      const config = configDoGatilhoDeData(rule.trigger_config);
      if (!config) {
        // A crooked row (filled in by hand, or from before the screen existed) matches
        // nothing, and doesn't stop its sisters from running.
        skip("config_invalida");
        continue;
      }

      const target = diaAlvo(localToday, config.dias);
      if (!target) {
        skip("config_invalida");
        continue;
      }

      const { data: candidates, error } = await admin
        .from("crm_leads")
        .select("id, custom_fields")
        .eq("organization_id", org)
        .eq("pipeline_id", config.pipeline_id)
        // Only OPEN DEALS (#1540): advancing a won/lost deal's date
        // prompted the team to follow up with people already out of the pipeline. This is the default;
        // alerts for closed deals require a new rule when that capability exists.
        .eq("status", "open")
        // SQL NARROWS; TypeScript DECIDES. Both forms the product
        // stores — ISO from the form (and timestamps received through the API) and
        // `dd/mm/aaaa` from imports — form a superset here, while
        // `casaNaData` (the same function exercised by the pure-logic tests)
        // makes the final decision. Without `or`, every pipeline deal would enter
        // memory on every run; with it, the cap below counts what
        // matters.
        .or(
          `custom_fields->>${config.campo}.like.*${target}*,custom_fields->>${config.campo}.like.*${diaBrasileiro(target)}*`,
        )
        // Deterministic order: the cap drops the oldest LAST, rather than
        // in whatever order the database chooses.
        .order("created_at", { ascending: true })
        .limit(TETO_POR_ORGANIZACAO);

      if (error) {
        logger.error("[lead-date-field-due] consulta de negócios falhou", {
          organization_id: org,
          rule_id: rule.id,
          error: error.message,
          requestId,
        });
        skip("consulta_falhou");
        continue;
      }

      const matches = (candidates ?? []).filter((lead) =>
        casaNaData(
          (lead.custom_fields as DealFields)?.[config.campo],
          localToday,
          config.dias,
        ),
      );
      if (matches.length === 0) continue;
      examinados += matches.length;

      // Whoever already fired THIS rule WITH THIS VALUE doesn't fire again (#1540):
      const jaEmitidos = new Set<string>();
      for (let i = 0; i < matches.length; i += TAMANHO_DO_LOTE) {
        const batch = matches.slice(i, i + TAMANHO_DO_LOTE).map((l) => l.id as string);
        const { data: previousRows } = await admin
          .from("event_log")
          .select("entity_id, payload")
          .eq("organization_id", org)
          .eq("event_type", GATILHO_DE_DATA_DO_FUNIL)
          .eq("payload->>rule_id", rule.id)
          .in("entity_id", batch);
        for (const previous of previousRows ?? []) {
          const value = (previous.payload as { valor?: unknown } | null)?.valor;
          const leadId = previous.entity_id as string;
          if (value === undefined || value === null) {
            // A row older than #1540: with no value there is no way to rearm, and DESERTING
            // the old lock would re-emit the notice for every pair already notified in the …
            jaEmitidos.add(chaveDeDisparo(rule.id, leadId));
            continue;
          }
          jaEmitidos.add(chaveDeDisparoComValor(rule.id, leadId, value));
        }
      }

      const fresh = matches
        .filter(
          (lead) =>
            !jaEmitidos.has(
              chaveDeDisparoComValor(
                rule.id,
                lead.id as string,
                (lead.custom_fields as DealFields)?.[config.campo],
              ),
            ) &&
            !jaEmitidos.has(chaveDeDisparo(rule.id, lead.id as string)),
        )
        .map((lead) => ({
          id: lead.id as string,
          valor: (lead.custom_fields as DealFields)?.[config.campo] ?? null,
        }));
      if (fresh.length < matches.length) skip("ja_emitido", matches.length - fresh.length);

      for (const candidate of fresh) {
        const { error: eventError } = await admin.rpc("emit_event" as never, {
          p_event_type: GATILHO_DE_DATA_DO_FUNIL,
          p_entity_kind: "crm_lead",
          p_entity_id: candidate.id,
          // `rule_id` is what makes the event valid only for the rule that asked for it:
          // without it, the sister rule with a different `dias` would run along with it.
          p_payload: {
            rule_id: rule.id,
            pipeline_id: config.pipeline_id,
            campo: config.campo,
            dias: config.dias,
            local_date: localToday,
            date: target,
            // The VALUE that matched — it is the one that goes into the lock and allows the rearm
            // when the date changes (#1540).
            valor: candidate.valor,
          },
          p_metadata: { actor_kind: "system", source: "cron/lead-date-field-due" },
          p_organization_id: org,
        });
        if (eventError) {
          logger.error("[lead-date-field-due] emit_event falhou", {
            organization_id: org,
            rule_id: rule.id,
            lead_id: candidate.id,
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

  // A run that emitted nothing is NOT a mutation, and doesn't audit — the law is in
  // CLAUDE.md §Audit log, and `tests/unit/cron-audita-so-quando-ha-efeito.test.ts` …
  if (emitidos > 0) {
    await audit({
      action: "lead.data_do_funil_emitida",
      resourceType: "automation_rule",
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
