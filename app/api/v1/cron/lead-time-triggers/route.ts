/** OS DOIS GATILHOS POR TEMPO (issue #1540) — a varredura. */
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

type Regra = {
  id: string;
  organization_id: string;
  trigger_event: string;
  trigger_config: unknown;
};

type Candidato = { leadId: string; contactId: string | null; ancora: string };

/** A mesma divisão dos crons irmãos: lotes de 50, teto por organização. */
function emLotes<T>(itens: T[], tamanho: number): T[][] {
  const lotes: T[][] = [];
  for (let i = 0; i < itens.length; i += tamanho) lotes.push(itens.slice(i, i + tamanho));
  return lotes;
}

async function handle(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  if (!autorizaCron(req)) {
    return fail("forbidden", "Cron secret missing or invalid.", 403, { requestId });
  }

  const admin = createAdminClient();
  const agora = new Date();

  const { data: regras, error: erroRegras } = await admin
    .from("automation_rules")
    .select("id, organization_id, trigger_event, trigger_config")
    .in("trigger_event", [GATILHO_SILENCIO, GATILHO_ETAPA_PARADA])
    .eq("is_active", true);

  if (erroRegras) {
    logger.error("[lead-time-triggers] consulta de regras falhou", {
      error: erroRegras.message,
      requestId,
    });
    return fail("internal_error", "Failed to fetch rules.", 500, { requestId });
  }

  const todasAsRegras = (regras ?? []) as Regra[];
  if (todasAsRegras.length === 0) {
    return ok({ organizacoes: 0, regras: 0, examinados: 0, emitidos: 0, pulados: {} }, { requestId });
  }

  const orgsComRegra = [...new Set(todasAsRegras.map((r) => r.organization_id))];
  const { data: organizacoes } = await admin
    .from("organizations")
    .select("id")
    .in("id", orgsComRegra.slice(0, TAMANHO_DO_LOTE));

  let emitidos = 0;
  let examinados = 0;
  const pulados: Record<string, number> = {};
  const pular = (motivo: string, quantos = 1) => {
    pulados[motivo] = (pulados[motivo] ?? 0) + quantos;
  };

  for (const organizacao of organizacoes ?? []) {
    const org = organizacao.id as string;

    for (const regra of todasAsRegras) {
      if (regra.organization_id !== org) continue;

      const ehSilencio = regra.trigger_event === GATILHO_SILENCIO;
      const silencio = ehSilencio ? configDoSilencio(regra.trigger_config) : null;
      const etapa = ehSilencio ? null : configDaEtapaParada(regra.trigger_config);
      if ((ehSilencio && !silencio) || (!ehSilencio && !etapa)) {
        // Linha torta (preenchida à mão, ou de antes de a tela existir) não
        // casa com nada e não impede as irmãs de rodar.
        pular("config_invalida");
        continue;
      }

      const candidatos: Candidato[] = [];

      // ═══ O TETO É O TAMANHO DA PÁGINA, NÃO O FIM DA VARREDURA (#1540) ═══
      let falhouNaConsulta = false;

      if (silencio) {
        const coluna = colunaDaDirecao(silencio.direcao);
        let cursor: string | null = null;

        for (;;) {
          let consulta = admin
            .from("crm_leads")
            .select("id, contact_id, created_at")
            .eq("organization_id", org)
            .eq("status", "open")
            .not("contact_id", "is", null)
            .order("id", { ascending: true })
            .limit(TETO_POR_ORGANIZACAO);
          if (cursor) consulta = consulta.gt("id", cursor);
          if (silencio.pipeline_id) consulta = consulta.eq("pipeline_id", silencio.pipeline_id);

          const { data: leads, error } = await consulta;
          if (error) {
            logger.error("[lead-time-triggers] consulta de negócios falhou", {
              organization_id: org,
              rule_id: regra.id,
              error: error.message,
              requestId,
            });
            pular("consulta_falhou");
            falhouNaConsulta = true;
            break;
          }
          if (!leads?.length) break;

          const contatos = [...new Set(leads.map((l) => l.contact_id as string))];
          // As conversas da PÁGINA, não das páginas juntas: o `.in()` do
          // PostgREST é uma lista na URL, e junção de páginas num só `in()` …
          const { data: conversas, error: erroConversas } = await admin
            .from("conversations")
            .select(`contact_id, ${coluna}`)
            .eq("organization_id", org)
            .in("contact_id", contatos)
            .limit(1_000);
          if (erroConversas) {
            pular("consulta_falhou");
            falhouNaConsulta = true;
            break;
          }

          // Um contato pode ter várias conversas: a âncora é a MAIS RECENTE delas.
          const ultimaPorContato = new Map<string, string>();
          for (const conversa of (conversas ?? []) as unknown as Array<Record<string, unknown>>) {
            const valor = conversa[coluna];
            if (typeof valor !== "string" || !valor) continue;
            const atual = ultimaPorContato.get(conversa.contact_id as string);
            if (!atual || valor > atual) ultimaPorContato.set(conversa.contact_id as string, valor);
          }

          for (const lead of leads) {
            const ancora = ancoraDoSilencio(
              ultimaPorContato.get(lead.contact_id as string) ?? null,
              lead.created_at as string,
              agora,
              silencio.dias,
            );
            if (ancora) candidatos.push({ leadId: lead.id as string, contactId: lead.contact_id as string, ancora });
          }

          if (leads.length < TETO_POR_ORGANIZACAO) break;
          cursor = leads[leads.length - 1]!.id as string;
        }
        if (falhouNaConsulta) continue;

        if (candidatos.length && silencio.proteger_pela_agenda) {
          const protecoes = await protecaoAgendaSupabase(
            admin,
            org,
            candidatos.map((c) => c.contactId!).filter(Boolean),
            agora,
          );
          let bloqueados = 0;
          for (const candidato of [...candidatos]) {
            const protecao = candidato.contactId ? protecoes.get(candidato.contactId) : undefined;
            if (protecao?.adiar) {
              bloqueados += 1;
              candidatos.splice(candidatos.indexOf(candidato), 1);
            }
          }
          if (bloqueados) pular("agenda", bloqueados);
        }
      } else if (etapa) {
        const corte = new Date(agora.getTime() - etapa.dias * 86_400_000).toISOString();
        let cursor: string | null = null;

        for (;;) {
          let consulta = admin
            .from("crm_leads")
            .select("id, contact_id, stage_changed_at")
            .eq("organization_id", org)
            .eq("status", "open")
            .not("stage_changed_at", "is", null)
            .lte("stage_changed_at", corte)
            .order("id", { ascending: true })
            .limit(TETO_POR_ORGANIZACAO);
          if (cursor) consulta = consulta.gt("id", cursor);
          if (etapa.pipeline_id) consulta = consulta.eq("pipeline_id", etapa.pipeline_id);
          if (etapa.stage_id) consulta = consulta.eq("stage_id", etapa.stage_id);

          const { data: leads, error } = await consulta;
          if (error) {
            logger.error("[lead-time-triggers] consulta de negócios falhou", {
              organization_id: org,
              rule_id: regra.id,
              error: error.message,
              requestId,
            });
            pular("consulta_falhou");
            falhouNaConsulta = true;
            break;
          }

          for (const lead of leads ?? []) {
            const ancora = ancoraDaEtapa(lead.stage_changed_at as string | null, agora, etapa.dias);
            if (ancora) candidatos.push({ leadId: lead.id as string, contactId: lead.contact_id as string | null, ancora });
          }

          if (!leads || leads.length < TETO_POR_ORGANIZACAO) break;
          cursor = leads[leads.length - 1]!.id as string;
        }
        if (falhouNaConsulta) continue;

        if (candidatos.length && etapa.proteger_pela_agenda) {
          const contatos = candidatos.map((c) => c.contactId).filter((c): c is string => Boolean(c));
          const protecoes = await protecaoAgendaSupabase(admin, org, contatos, agora);
          for (const candidato of [...candidatos]) {
            const protecao = candidato.contactId ? protecoes.get(candidato.contactId) : undefined;
            if (protecao?.adiar) {
              candidatos.splice(candidatos.indexOf(candidato), 1);
              pular("agenda");
            }
          }
        }
      }

      if (candidatos.length === 0) continue;
      examinados += candidatos.length;

      // Quem já disparou ESTA regra COM A MESMA ÂNCORA não dispara de novo.
      const jaEmitidos = new Set<string>();
      for (const lote of emLotes(candidatos, TAMANHO_DO_LOTE)) {
        const { data: anteriores } = await admin
          .from("event_log")
          .select("entity_id, payload")
          .eq("organization_id", org)
          .eq("event_type", regra.trigger_event)
          .eq("payload->>rule_id", regra.id)
          .in("entity_id", lote.map((c) => c.leadId));
        for (const anterior of anteriores ?? []) {
          const payload = anterior.payload as { ancora?: unknown } | null;
          if (typeof payload?.ancora !== "string" || !payload.ancora) continue;
          jaEmitidos.add(chaveDeDisparoTemporal(regra.id, anterior.entity_id as string, payload.ancora));
        }
      }

      const novos = naoDisparadosTemporais(candidatos, jaEmitidos, regra.id);
      if (novos.length < candidatos.length) pular("ja_emitido", candidatos.length - novos.length);

      for (const candidato of novos) {
        const { error: erroEvento } = await admin.rpc("emit_event" as never, {
          p_event_type: regra.trigger_event,
          p_entity_kind: "crm_lead",
          p_entity_id: candidato.leadId,
          // `rule_id` faz o evento valer só para a regra que o pediu; `ancora`
          // é a trava — a varredura seguinte lê os dois do `event_log`.
          p_payload: {
            rule_id: regra.id,
            dias: silencio?.dias ?? etapa?.dias ?? null,
            ancora: candidato.ancora,
            ...(silencio
              ? { direcao: silencio.direcao, silencio_desde: candidato.ancora }
              : { etapa_desde: candidato.ancora }),
          },
          p_metadata: { actor_kind: "system", source: "cron/lead-time-triggers" },
          p_organization_id: org,
        });
        if (erroEvento) {
          logger.error("[lead-time-triggers] emit_event falhou", {
            organization_id: org,
            rule_id: regra.id,
            lead_id: candidato.leadId,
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

  // Rodada que não emitiu NÃO é mutação e não audita — a lei está no CLAUDE.md
  // §Audit log (`cron-audita-so-quando-ha-efeito` varre as rotas deste dir).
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
