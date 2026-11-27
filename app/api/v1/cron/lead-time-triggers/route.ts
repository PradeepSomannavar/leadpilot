/** THE TWO TIME-BASED TRIGGERS (issue #1540) — the sweep. */
import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { protecaoAgendaSupabase } from "@/lib/agenda/protecao-followup";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { TAMANHO_DO_LOTE, TETO_POR_ORGANIZACAO } from "@/lib/automation/cron-de-data";
import {
  GATILHO_ETAPA_PARADA,
  GATILHO_SILENCIO,
  ancoraDaEtapa,
  ancoraDoSilencio,
  chaveDeDisparoTemporal,
  colunaDaDirecao,
  configDaEtapaParada,
  configDoSilencio,
  naoDisparadosTemporais,
} from "@/lib/automation/gatilhos-de-tempo";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

type Rule = {
  id: string;
  organization_id: string;
  trigger_event: string;
  trigger_config: unknown;
};

type Candidate = { leadId: string; contactId: string | null; ancora: string };

/** The same split as the sister crons: batches of 50, cap per organization. */
function inBatches<T>(items: T[], size: number): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < items.length; i += size) batches.push(items.slice(i, i + size));
  return batches;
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
    .select("id, organization_id, trigger_event, trigger_config")
    .in("trigger_event", [GATILHO_SILENCIO, GATILHO_ETAPA_PARADA])
    .eq("is_active", true);

  if (rulesError) {
    logger.error("[lead-time-triggers] consulta de regras falhou", {
      error: rulesError.message,
      requestId,
    });
    return fail("internal_error", "Failed to fetch rules.", 500, { requestId });
  }

  const allRules = (rules ?? []) as Rule[];
  if (allRules.length === 0) {
    return ok({ organizacoes: 0, regras: 0, examinados: 0, emitidos: 0, pulados: {} }, { requestId });
  }

  const organizationsWithRule = [...new Set(allRules.map((r) => r.organization_id))];
  const { data: organizations } = await admin
    .from("organizations")
    .select("id")
    .in("id", organizationsWithRule.slice(0, TAMANHO_DO_LOTE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const skip = (motivo: string, count = 1) => {
    pulados[motivo] = (pulados[motivo] ?? 0) + count;
  };

  for (const organizationRow of organizations ?? []) {
    const organizationId = organizationRow.id as string;

    for (const rule of allRules) {
      if (rule.organization_id !== organizationId) continue;

      const isSilence = rule.trigger_event === GATILHO_SILENCIO;
      const silence = isSilence ? configDoSilencio(rule.trigger_config) : null;
      const stalledStage = isSilence ? null : configDaEtapaParada(rule.trigger_config);
      if ((isSilence && !silence) || (!isSilence && !stalledStage)) {
        // A crooked row (filled in by hand, or from before the screen existed) matches
        // nothing and doesn't stop its sisters from running.
        skip("config_invalida");
        continue;
      }

      const candidates: Candidate[] = [];

      // ═══ THE CAP IS THE PAGE SIZE, NOT THE END OF THE SWEEP (#1540) ═══
      let queryFailed = false;

      if (silence) {
        const column = colunaDaDirecao(silence.direcao);
        let cursor: string | null = null;

        for (;;) {
          let query = admin
            .from("crm_leads")
            .select("id, contact_id, created_at")
            .eq("organization_id", organizationId)
            .eq("status", "open")
            .not("contact_id", "is", null)
            .order("id", { ascending: true })
            .limit(TETO_POR_ORGANIZACAO);
          if (cursor) query = query.gt("id", cursor);
          if (silence.pipeline_id) query = query.eq("pipeline_id", silence.pipeline_id);

          const { data: leads, error } = await query;
          if (error) {
            logger.error("[lead-time-triggers] consulta de negócios falhou", {
              organization_id: organizationId,
              rule_id: rule.id,
              error: error.message,
              requestId,
            });
            skip("consulta_falhou");
            queryFailed = true;
            break;
          }
          if (!leads?.length) break;

          const contacts = [...new Set(leads.map((l) => l.contact_id as string))];
          // The conversations of the PAGE, not of the pages together: PostgREST's `.in()`
          // is a list in the URL, and joining pages into a single `in()` …
          const { data: conversations, error: conversationsError } = await admin
            .from("conversations")
            .select(`contact_id, ${column}`)
            .eq("organization_id", organizationId)
            .in("contact_id", contacts)
            .limit(1_000);
          if (conversationsError) {
            skip("consulta_falhou");
            queryFailed = true;
            break;
          }

          // A contact can have several conversations: the anchor is the MOST RECENT of them.
          const latestByContact = new Map<string, string>();
          for (const conversation of (conversations ?? []) as unknown as Array<Record<string, unknown>>) {
            const value = conversation[column];
            if (typeof value !== "string" || !value) continue;
            const current = latestByContact.get(conversation.contact_id as string);
            if (!current || value > current) latestByContact.set(conversation.contact_id as string, value);
          }

          for (const lead of leads) {
            const ancora = ancoraDoSilencio(
              latestByContact.get(lead.contact_id as string) ?? null,
              lead.created_at as string,
              now,
              silence.dias,
            );
            if (ancora) candidates.push({ leadId: lead.id as string, contactId: lead.contact_id as string, ancora });
          }

          if (leads.length < TETO_POR_ORGANIZACAO) break;
          cursor = leads[leads.length - 1]!.id as string;
        }
        if (queryFailed) continue;

        if (candidates.length && silence.proteger_pela_agenda) {
          const protections = await protecaoAgendaSupabase(
            admin,
            organizationId,
            candidates.map((c) => c.contactId!).filter(Boolean),
            now,
          );
          let blocked = 0;
          for (const candidate of [...candidates]) {
            const protection = candidate.contactId ? protections.get(candidate.contactId) : undefined;
            if (protection?.adiar) {
              blocked += 1;
              candidates.splice(candidates.indexOf(candidate), 1);
            }
          }
          if (blocked) skip("agenda", blocked);
        }
      } else if (stalledStage) {
        const cutoff = new Date(now.getTime() - stalledStage.dias * 86_400_000).toISOString();
        let cursor: string | null = null;

        for (;;) {
          let query = admin
            .from("crm_leads")
            .select("id, contact_id, stage_changed_at")
            .eq("organization_id", organizationId)
            .eq("status", "open")
            .not("stage_changed_at", "is", null)
            .lte("stage_changed_at", cutoff)
            .order("id", { ascending: true })
            .limit(TETO_POR_ORGANIZACAO);
          if (cursor) query = query.gt("id", cursor);
          if (stalledStage.pipeline_id) query = query.eq("pipeline_id", stalledStage.pipeline_id);
          if (stalledStage.stage_id) query = query.eq("stage_id", stalledStage.stage_id);

          const { data: leads, error } = await query;
          if (error) {
            logger.error("[lead-time-triggers] consulta de negócios falhou", {
              organization_id: organizationId,
              rule_id: rule.id,
              error: error.message,
              requestId,
            });
            skip("consulta_falhou");
            queryFailed = true;
            break;
          }

          for (const lead of leads ?? []) {
            const ancora = ancoraDaEtapa(lead.stage_changed_at as string | null, now, stalledStage.dias);
            if (ancora) candidates.push({ leadId: lead.id as string, contactId: lead.contact_id as string | null, ancora });
          }

          if (!leads || leads.length < TETO_POR_ORGANIZACAO) break;
          cursor = leads[leads.length - 1]!.id as string;
        }
        if (queryFailed) continue;

        if (candidates.length && stalledStage.proteger_pela_agenda) {
          const contacts = candidates.map((c) => c.contactId).filter((c): c is string => Boolean(c));
          const protections = await protecaoAgendaSupabase(admin, organizationId, contacts, now);
          for (const candidate of [...candidates]) {
            const protection = candidate.contactId ? protections.get(candidate.contactId) : undefined;
            if (protection?.adiar) {
              candidates.splice(candidates.indexOf(candidate), 1);
              skip("agenda");
            }
          }
        }
      }

      if (candidates.length === 0) continue;
      examinados += candidates.length;

      // Whoever already fired THIS rule WITH THE SAME ANCHOR doesn't fire again.
      const alreadyEmitted = new Set<string>();
      for (const batch of inBatches(candidates, TAMANHO_DO_LOTE)) {
        const { data: previousEvents } = await admin
          .from("event_log")
          .select("entity_id, payload")
          .eq("organization_id", organizationId)
          .eq("event_type", rule.trigger_event)
          .eq("payload->>rule_id", rule.id)
          .in("entity_id", batch.map((c) => c.leadId));
        for (const previousEvent of previousEvents ?? []) {
          const eventPayload = previousEvent.payload as { ancora?: unknown } | null;
          if (typeof eventPayload?.ancora !== "string" || !eventPayload.ancora) continue;
          alreadyEmitted.add(chaveDeDisparoTemporal(rule.id, previousEvent.entity_id as string, eventPayload.ancora));
        }
      }

      const fresh = naoDisparadosTemporais(candidates, alreadyEmitted, rule.id);
      if (fresh.length < candidates.length) skip("ja_emitido", candidates.length - fresh.length);

      for (const candidate of fresh) {
        const { error: eventError } = await admin.rpc("emit_event" as never, {
          p_event_type: rule.trigger_event,
          p_entity_kind: "crm_lead",
          p_entity_id: candidate.leadId,
          // `rule_id` makes the event valid only for the rule that asked for it; `ancora`
          // is the lock — the next sweep reads both from the `event_log`.
          p_payload: {
            rule_id: rule.id,
            dias: silence?.dias ?? stalledStage?.dias ?? null,
            ancora: candidate.ancora,
            ...(silence
              ? { direcao: silence.direcao, silencio_desde: candidate.ancora }
              : { etapa_desde: candidate.ancora }),
          },
          p_metadata: { actor_kind: "system", source: "cron/lead-time-triggers" },
          p_organization_id: organizationId,
        });
        if (eventError) {
          logger.error("[lead-time-triggers] emit_event falhou", {
            organization_id: organizationId,
            rule_id: rule.id,
            lead_id: candidate.leadId,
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

  // A run that emitted nothing is NOT a mutation and doesn't audit — the law is in CLAUDE.md
  // §Audit log (`cron-audita-so-quando-ha-efeito` sweeps the routes in this dir).
  if (emitidos > 0) {
    await audit({
      action: "lead.gatilho_de_tempo_emitido",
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
