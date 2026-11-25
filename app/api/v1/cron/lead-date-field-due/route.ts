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
  const { data: organizacoes } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", orgsWithRule.slice(0, TAMANHO_DO_LOTE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const pular = (reason: string, howMany = 1) => {
    pulados[reason] = (pulados[reason] ?? 0) + howMany;
  };

  for (const organization of organizacoes ?? []) {
    const org = organization.id as string;
    const timezone = fusoDaOrganizacao(organization.timezone as string | null);

    let localToday: string;
    try {
      // `partesNoFuso` throws on a nonexistent time zone, on purpose: an organization
      // with the field typed wrong can't take down the sweep for the others.
      if (!eHoraDaVarredura(now, timezone)) continue;
      localToday = diaLocal(now, timezone);
    } catch {
      pular("fuso_invalido");
      continue;
    }

    for (const rule of allRules) {
      if (rule.organization_id !== org) continue;

      const config = configDoGatilhoDeData(rule.trigger_config);
      if (!config) {
        // A crooked row (filled in by hand, or from before the screen existed) matches
        // nothing, and doesn't stop its sisters from running.
        pular("config_invalida");
        continue;
      }

      const target = diaAlvo(localToday, config.dias);
      if (!target) {
        pular("config_invalida");
        continue;
      }

      const { data: candidates, error } = await admin
        .from("crm_leads")
        .select("id, custom_fields")
        .eq("organization_id", org)
        .eq("pipeline_id", config.pipeline_id)
        // Só NEGÓCIOS ABERTOS (#1540): avançar uma data de um ganho ou perdido
        // mandava o time cobrar quem já saiu do funil. É o padrão — quem quiser
        // avisar sobre fechados escreve uma regra nova quando isso existir.
        .eq("status", "open")
        // O SQL ESTREITA; o TypeScript DECIDE. As duas formas que o produto
        // grava — o ISO do formulário (e o timestamp de quem entrou por API) e
        // o `dd/mm/aaaa` da importação — viram um superconjunto aqui, e
        // `casaNaData` (a mesma função que os testes da parte pura exercitam)
        // é quem diz sim ou não. Sem o `or`, toda a carteira do funil viria
        // para a memória a cada rodada; com ele, o teto abaixo conta o que
        // interessa.
        .or(
          `custom_fields->>${config.campo}.like.*${target}*,custom_fields->>${config.campo}.like.*${diaBrasileiro(target)}*`,
        )
        // Ordem determinística: o teto corta os mais antigos por ÚLTIMO, e não
        // em ordem que o banco escolher.
        .order("created_at", { ascending: true })
        .limit(TETO_POR_ORGANIZACAO);

      if (error) {
        logger.error("[lead-date-field-due] consulta de negócios falhou", {
          organization_id: org,
          rule_id: rule.id,
          error: error.message,
          requestId,
        });
        pular("consulta_falhou");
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
          const valor = (previous.payload as { valor?: unknown } | null)?.valor;
          const leadId = previous.entity_id as string;
          if (valor === undefined || valor === null) {
            // A row older than #1540: with no value there is no way to rearm, and DESERTING
            // the old lock would re-emit the notice for every pair already notified in the …
            jaEmitidos.add(chaveDeDisparo(rule.id, leadId));
            continue;
          }
          jaEmitidos.add(chaveDeDisparoComValor(rule.id, leadId, valor));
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
      if (fresh.length < matches.length) pular("ja_emitido", matches.length - fresh.length);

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
          pular("emissao_falhou");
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
      organizacoes: (organizacoes ?? []).length,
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
