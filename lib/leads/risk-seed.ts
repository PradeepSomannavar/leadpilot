import { protecaoAgendaSupabase } from "@/lib/agenda/protecao-followup";
import type { SupabaseClient } from "@supabase/supabase-js";

import { buscaEmLotes } from "@/lib/supabase/em-lotes";

import { classifyRisk, resolveStageWindow, type RiskBucket } from "@/lib/leads/risk-radar";
import { sinceDoBucket } from "@/lib/leads/risk-since";

/**
 * A ESTREIA do estado de risco: grava o que JÁ existe, sem mentir sobre quando
 * aconteceu e sem deixar o acervo absolvido por decreto de migração.
 */

/** ⚠️ `detected_at` NÃO É ENVIADO — vem do default `now()` do BANCO. */
/** Um negócio classificado AGORA — o que o seed grava e o worker compara. */
export interface EstadoCalculado {
  leadId: string;
  contactId: string | null;
  bucket: RiskBucket;
  since: Date;
  coldHours: number;
}

export interface ResultadoDoSeed {
  gravados: number;
  porBucket: Record<RiskBucket, number>;
  /** Negócios abertos sem relógio nenhum (sem atividade e sem created_at). */
  semRelogio: number;
  itemDeCaixaId: string | null;
}

interface LeadRow {
  id: string;
  stage_id: string;
  contact_id: string | null;
  last_activity_at: string | null;
  created_at: string | null;
}

/** O estado de risco de cada negócio aberto da org, AGORA. */
export async function calculaBucketsAtuais(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<EstadoCalculado[]> {
  const { estados } = await coletaEClassifica(admin, organizationId, now);
  return estados;
}

async function coletaEClassifica(
  admin: SupabaseClient,
  organizationId: string,
  now: Date,
): Promise<{ estados: EstadoCalculado[]; semRelogio: number }> {
  const { data: leadRows, error: leadErr } = await admin
    .from("crm_leads")
    .select("id, stage_id, contact_id, last_activity_at, created_at")
    .eq("organization_id", organizationId)
    .eq("status", "open");
  if (leadErr) throw new Error(`seed de risco: ${leadErr.message}`);
  const leads = (leadRows ?? []) as LeadRow[];

  const stageIds = [...new Set(leads.map((l) => l.stage_id).filter(Boolean))];
  const janelaPorEstagio = new Map<string, ReturnType<typeof resolveStageWindow>>();
  if (stageIds.length > 0) {
    const { data: stages } = await admin
      .from("crm_stages")
      .select("id, expected_duration_hours")
      .eq("organization_id", organizationId)
      .in("id", stageIds);
    for (const s of (stages ?? []) as Array<{ id: string; expected_duration_hours: number | null }>) {
      janelaPorEstagio.set(s.id, resolveStageWindow(s));
    }
  }

  // "em voo" = a IA prometeu voltar. Sem isto, um negócio com follow-up agendado
  // entraria como `critico` na estreia e apareceria como abandono — o oposto do …
  const contactIds = [...new Set(leads.map((l) => l.contact_id).filter((c): c is string => !!c))];
  const followupPorContato = new Set<string>();
  if (contactIds.length > 0) {
    // Em lotes: um `.in()` com os contatos de todos os negócios abertos passa
    // do teto de header do Node a partir de ~430 uuids.
    const { data: jobs, error: jobsErr } = await buscaEmLotes(contactIds, (lote) =>
      admin
        .from("cron_jobs")
        .select("contact_id")
        .eq("organization_id", organizationId)
        .eq("kind", "at")
        .eq("enabled", true)
        .gt("next_run_at", now.toISOString())
        .in("contact_id", lote),
    );
    // Falha aqui NÃO é "sem follow-up": sem este dado todo negócio com retomada
    // marcada seria gravado como abandono.
    if (jobsErr) throw new Error(`seed de risco (follow-ups): ${jobsErr.message}`);
    for (const j of jobs as Array<{ contact_id: string }>) {
      followupPorContato.add(j.contact_id);
    }
  }

  const agenda = await protecaoAgendaSupabase(admin, organizationId, contactIds, now);
  if ([...agenda.values()].some(p => p.motivo === "leitura_indisponivel")) throw new Error("risk_agenda_indisponivel");
  const estados: EstadoCalculado[] = [];
  let semRelogio = 0;

  for (const l of leads) {
    const relogio = l.last_activity_at ?? l.created_at;
    if (!relogio) {
      semRelogio += 1;
      continue;
    }
    const lastActivityAt = new Date(relogio);
    const window = janelaPorEstagio.get(l.stage_id) ?? resolveStageWindow(null);
    const { bucket } = classifyRisk({
      lastActivityAt,
      now,
      inFlight: l.contact_id ? followupPorContato.has(l.contact_id) : false,
      window,
      agenda: l.contact_id ? agenda.get(l.contact_id) : undefined,
    });
    estados.push({
      leadId: l.id,
      contactId: l.contact_id,
      bucket,
      // O MESMO `now` que classificou. Um `new Date()` aqui seria um segundo
      // relogio dentro da mesma passada, e a diferenca entre os dois e …
      since: sinceDoBucket(bucket, lastActivityAt, window, now),
      coldHours: window.coldHours,
    });
  }
  return { estados, semRelogio };
}

export async function semeiaEstadosDeRisco(
  admin: SupabaseClient,
  organizationId: string,
  now: Date = new Date(),
): Promise<ResultadoDoSeed> {
  const { estados, semRelogio } = await coletaEClassifica(admin, organizationId, now);
  const porBucket: Record<RiskBucket, number> = { critico: 0, em_risco: 0, em_voo: 0, em_dia: 0 };
  for (const e of estados) porBucket[e.bucket] += 1;
  const linhas = estados.map((e) => ({
    lead_id: e.leadId,
    organization_id: organizationId,
    bucket: e.bucket,
    since: e.since.toISOString(),
    cold_hours: e.coldHours,
  }));

  if (linhas.length > 0) {
    // `upsert` e não `insert`: a estreia tem de poder ser re-executada sem
    // duplicar nem quebrar — quem rodar duas vezes por engano não pode ficar …
    const { error } = await admin
      .from("crm_lead_risk_states")
      .upsert(linhas, { onConflict: "lead_id" });
    if (error) throw new Error(`risk seed (write): ${error.message}`);
  }

  const emRisco = porBucket.critico + porBucket.em_risco;

  // O rastro de máquina — para o acervo não aparecer do nada sem origem.
  await admin.rpc("emit_event", {
    p_event_type: "lead.risk_backlog_seeded",
    p_entity_kind: "organization",
    p_entity_id: organizationId,
    p_payload: { ...porBucket, sem_relogio: semRelogio, total: linhas.length },
    p_metadata: { source: "lib/leads/risk-seed.ts" },
    p_organization_id: organizationId,
  });

  // E o item humano. Só nasce se houver o que revisar (caixa com item de zero
  // negócios é a definição de ruído) e SÓ SE JÁ NÃO HOUVER UM ABERTO.
  let itemDeCaixaId: string | null = null;
  const { data: jaAberto } = await admin
    .from("agent_inbox_items")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", "risk_backlog_seeded")
    .eq("status", "open")
    .maybeSingle();
  if (jaAberto) {
    itemDeCaixaId = (jaAberto as { id: string }).id;
  } else if (emRisco > 0) {
    const { data: item } = await admin
      .from("agent_inbox_items")
      .insert({
        organization_id: organizationId,
        kind: "risk_backlog_seeded",
        severity: emRisco > 10 ? "warn" : "info",
        // A AÇÃO VAI NO TÍTULO. "48 negócios em risco" é um número e não move
        // ninguém; o item precisa dizer o que fazer com ele.
        title: `Review ${emRisco} ${emRisco === 1 ? "stalled deal" : "stalled deals"} and decide which to close`,
        body:
          `${porBucket.critico} without a reply for a long time and ${porBucket.em_risco} cooling down. They were already like this before the system started tracking — which is why they show up together now, and not because something happened today. Closing what's dead is what makes the radar mean something again.`,
        ref_kind: "organization",
        ref_id: organizationId,
      })
      .select("id")
      .maybeSingle();
    itemDeCaixaId = (item as { id: string } | null)?.id ?? null;
  }

  return { gravados: linhas.length, porBucket, semRelogio, itemDeCaixaId };
}
