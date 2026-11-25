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
type CamposDoNegocio = Record<string, unknown> | null;

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  const { data: regras, error: erroRegras } = await admin
    .from("automation_rules")
    .select("id, organization_id, trigger_config")
    .eq("trigger_event", GATILHO_DE_DATA_DO_FUNIL)
    .eq("is_active", true);

  if (erroRegras) {
    logger.error("[lead-date-field-due] consulta de regras falhou", {
      error: erroRegras.message,
      requestId,
    });
    return fail("internal_error", "Failed to fetch rules.", 500, { requestId });
  }

  const todasAsRegras = regras ?? [];
  if (todasAsRegras.length === 0) {
    return ok(
      { organizacoes: 0, regras: 0, examinados: 0, emitidos: 0, pulados: {} },
      { requestId },
    );
  }

  const orgsComRegra = [...new Set(todasAsRegras.map((r) => r.organization_id as string))];
  const { data: organizacoes } = await admin
    .from("organizations")
    .select("id, timezone")
    .in("id", orgsComRegra.slice(0, TAMANHO_DO_LOTE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const pular = (motivo: string, quantos = 1) => {
    pulados[motivo] = (pulados[motivo] ?? 0) + quantos;
  };

  for (const organizacao of organizacoes ?? []) {
    const org = organizacao.id as string;
    const fuso = fusoDaOrganizacao(organizacao.timezone as string | null);

    let hojeLocal: string;
    try {
      // `partesNoFuso` throws on a nonexistent time zone, on purpose: an organization
      // with the field typed wrong can't take down the sweep for the others.
      if (!eHoraDaVarredura(agora, fuso)) continue;
      hojeLocal = diaLocal(agora, fuso);
    } catch {
      pular("fuso_invalido");
      continue;
    }

    for (const regra of todasAsRegras) {
      if (regra.organization_id !== org) continue;

      const config = configDoGatilhoDeData(regra.trigger_config);
      if (!config) {
        // A crooked row (filled in by hand, or from before the screen existed) matches
        // nothing, and doesn't stop its sisters from running.
        pular("config_invalida");
        continue;
      }

      const alvo = diaAlvo(hojeLocal, config.dias);
      if (!alvo) {
        pular("config_invalida");
        continue;
      }

      const { data: candidatos, error } = await admin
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
          `custom_fields->>${config.campo}.like.*${alvo}*,custom_fields->>${config.campo}.like.*${diaBrasileiro(alvo)}*`,
        )
        // Ordem determinística: o teto corta os mais antigos por ÚLTIMO, e não
        // em ordem que o banco escolher.
        .order("created_at", { ascending: true })
        .limit(TETO_POR_ORGANIZACAO);

      if (error) {
        logger.error("[lead-date-field-due] consulta de negócios falhou", {
          organization_id: org,
          rule_id: regra.id,
          error: error.message,
          requestId,
        });
        pular("consulta_falhou");
        continue;
      }

      const casam = (candidatos ?? []).filter((lead) =>
        casaNaData(
          (lead.custom_fields as CamposDoNegocio)?.[config.campo],
          hojeLocal,
          config.dias,
        ),
      );
      if (casam.length === 0) continue;
      examinados += casam.length;

      // Whoever already fired THIS rule WITH THIS VALUE doesn't fire again (#1540):
      const jaEmitidos = new Set<string>();
      for (let i = 0; i < casam.length; i += TAMANHO_DO_LOTE) {
        const lote = casam.slice(i, i + TAMANHO_DO_LOTE).map((l) => l.id as string);
        const { data: anteriores } = await admin
          .from("event_log")
          .select("entity_id, payload")
          .eq("organization_id", org)
          .eq("event_type", GATILHO_DE_DATA_DO_FUNIL)
          .eq("payload->>rule_id", regra.id)
          .in("entity_id", lote);
        for (const anterior of anteriores ?? []) {
          const valor = (anterior.payload as { valor?: unknown } | null)?.valor;
          const leadId = anterior.entity_id as string;
          if (valor === undefined || valor === null) {
            // A row older than #1540: with no value there is no way to rearm, and DESERTING
            // the old lock would re-emit the notice for every pair already notified in the …
            jaEmitidos.add(chaveDeDisparo(regra.id, leadId));
            continue;
          }
          jaEmitidos.add(chaveDeDisparoComValor(regra.id, leadId, valor));
        }
      }

      const novos = casam
        .filter(
          (lead) =>
            !jaEmitidos.has(
              chaveDeDisparoComValor(
                regra.id,
                lead.id as string,
                (lead.custom_fields as CamposDoNegocio)?.[config.campo],
              ),
            ) &&
            !jaEmitidos.has(chaveDeDisparo(regra.id, lead.id as string)),
        )
        .map((lead) => ({
          id: lead.id as string,
          valor: (lead.custom_fields as CamposDoNegocio)?.[config.campo] ?? null,
        }));
      if (novos.length < casam.length) pular("ja_emitido", casam.length - novos.length);

      for (const candidato of novos) {
        const { error: erroEvento } = await admin.rpc("emit_event" as never, {
          p_event_type: GATILHO_DE_DATA_DO_FUNIL,
          p_entity_kind: "crm_lead",
          p_entity_id: candidato.id,
          // `rule_id` is what makes the event valid only for the rule that asked for it:
          // without it, the sister rule with a different `dias` would run along with it.
          p_payload: {
            rule_id: regra.id,
            pipeline_id: config.pipeline_id,
            campo: config.campo,
            dias: config.dias,
            local_date: hojeLocal,
            date: alvo,
            // The VALUE that matched — it is the one that goes into the lock and allows the rearm
            // when the date changes (#1540).
            valor: candidato.valor,
          },
          p_metadata: { actor_kind: "system", source: "cron/lead-date-field-due" },
          p_organization_id: org,
        });
        if (erroEvento) {
          logger.error("[lead-date-field-due] emit_event falhou", {
            organization_id: org,
            rule_id: regra.id,
            lead_id: candidato.id,
            error: erroEvento.message,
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
      regras: todasAsRegras.length,
      examinados,
      emitidos,
      pulados,
    },
    { requestId },
  );
}

export const GET = handle;
export const POST = handle;
