import { protecaoAgendaSupabase, type ProtecaoAgenda } from "@/lib/agenda/protecao-followup";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";
import type { Role } from "@/lib/auth/types";
/** O RADAR DE RISCO, montado — a lista de demandas abertas que esfriaram. */
import type { SupabaseClient } from "@supabase/supabase-js";
import { nomeDoContato, type ContatoNomeavel } from "@/lib/contacts/rotulo-do-contato";

import {
  classifyRisk,
  compareRisk,
  resolveStageWindow,
  RISK_COLD_HOURS,
  type RiskBucket,
} from "@/lib/leads/risk-radar";

// ponytail: teto do pool varrido (leads abertos mais frios primeiro). Escala do
// tenant-alvo (~centenas de leads abertos) cabe nisso;
const SCAN_CAP = 500;

// Quantos ids cabem numa consulta `in (...)` sem a lista estourar a linha de
// request do PostgREST. Ver o laço em `demandasVisiveis` para o porquê do teto.
const IDS_POR_CONSULTA = 100;

export const RADAR_MIN_HOURS_PADRAO = RISK_COLD_HOURS;

export interface AtRiskLead {
  id: string;
  title: string;
  contact_id: string | null;
  contact_name: string | null;
  owner_user_id: string | null;
  /** Dono do NEGÓCIO (0070) — humano, agente ou ninguém. */
  owner_kind: "user" | "ai" | null;
  owner_agent_id: string | null;
  /** Nome do agente dono, resolvido mesmo se ele estiver desativado. */
  owner_agent_name: string | null;
  /** Quem atende a CONVERSA — grandeza diferente de quem é dono do negócio. */
  assignee_kind: "user" | "ai" | null;
  last_activity_at: string | null;
  hours_since_activity: number;
  risk: RiskBucket;
  in_flight: boolean;
  next_followup_at: string | null;
  conversation_id: string | null;
  pipeline_id: string;
  agenda?: ProtecaoAgenda;
}

/**
 * Demanda ABERTA sem próximo passo — o invariante 4 da doutrina em forma de
 * linha acionável (passo 4 do cap. 5: migrar os consumidores).
 */
export interface DemandaSemProximoPasso {
  id: string;
  contact_id: string;
  contact_name: string | null;
  aberta_em: string;
  horas_aberta: number;
  origem: string;
  /**
   * Conversa VIGENTE da demanda (via `demanda_conversas`) — o deep-link que a
   * tela abre para `#parte1` da #2035.
   */
  conversation_id: string | null;
}

/**
 * N3 — negócio com proposta VENCIDA e sem proposta mais nova na cadeia. Lista
 * paralela (como `sem_proximo_passo`), sem misturar com `items`:
 */
export interface PropostaVencidaSemRetomada {
  lead_id: string;
  proposal_id: string;
  numero: number | null;
  ano: number | null;
  valid_until: string | null;
}

/** C6 — rascunho com aviso `proposta_pronta_para_revisao` ABERTO. */
export interface PropostaEsperandoRevisao {
  proposal_id: string;
  lead_id: string;
  titulo: string | null;
  contact_name: string | null;
  created_at: string;
}

export interface RadarDeRisco {
  items: AtRiskLead[];
  counts: { critico: number; em_risco: number; em_voo: number };
  /** Quantos entraram no radar antes do corte de `limit`. */
  total: number;
  /**
   * Demandas abertas sem próximo passo definido. Vazio é o estado saudável —
   * e é o único número deste módulo cujo alvo é ZERO.
   */
  sem_proximo_passo: DemandaSemProximoPasso[];
  total_sem_proximo_passo: number;
  propostas_vencidas_sem_retomada: PropostaVencidaSemRetomada[];
  /** C6 — rascunhos com aviso de revisão aberto na Central. */
  propostas_esperando_revisao: PropostaEsperandoRevisao[];
}

export interface OpcoesDoRadar {
  organizationId: string;
  limit?: number;
  minHours?: number;
  now?: Date;
  /** Apenas a rota humana passa o papel efetivo; as consultas usam seu client RLS. */
  humanRole?: Role;
  /**
   * Só este contato — o escopo do turno do agente. Vai no WHERE de cada
   * consulta que carrega dado de cliente (negócios, demandas, propostas), antes …
   */
  contactId?: string;
}

export async function carregaRadarDeRisco(
  admin: SupabaseClient,
  opts: OpcoesDoRadar,
): Promise<RadarDeRisco> {
  const organizationId = opts.organizationId;
  const limit = opts.limit ?? 50;
  const minHours = opts.minHours ?? RADAR_MIN_HOURS_PADRAO;
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();

  // Funil ARQUIVADO não é trabalho ativo. Arquivar só marca
  // `crm_pipelines.is_archived`:
  const { data: arquivados, error: arquivadosErr } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_archived", true);
  if (arquivadosErr) throw new Error(`radar_pipelines_failed: ${arquivadosErr.message}`);
  const funisArquivados = (arquivados ?? []).map((p) => p.id as string);

  let consultaDeLeads = admin
    .from("crm_leads")
    .select(
      "id, title, contact_id, owner_user_id, owner_kind, owner_agent_id, stage_id, last_activity_at, created_at, pipeline_id",
    )
    .eq("organization_id", organizationId)
    .eq("status", "open");
  if (funisArquivados.length > 0) {
    consultaDeLeads = consultaDeLeads.not("pipeline_id", "in", `(${funisArquivados.join(",")})`);
  }
  if (opts.contactId) consultaDeLeads = consultaDeLeads.eq("contact_id", opts.contactId);
  const { data: leads, error: leadsErr } = await consultaDeLeads
    .order("last_activity_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_CAP);
  if (leadsErr) throw new Error(`radar_query_failed: ${leadsErr.message}`);

  const rows = leads ?? [];

  // Dono AGENTE (0070). Sem isto, um lead que a IA trabalha há dezenas de turnos
  // aparece no radar como "Sem dono" e um humano vai resgatar o que já está sendo …
  const agentIds = [
    ...new Set(rows.map((l) => l.owner_agent_id).filter((a): a is string => a !== null)),
  ];
  const agentNameById = new Map<string, string>();
  if (agentIds.length > 0) {
    const { data: agents } = await admin
      .from("ai_agents")
      .select("id, name")
      .eq("organization_id", organizationId)
      .in("id", agentIds);
    for (const a of (agents ?? []) as Array<{ id: string; name: string }>) {
      agentNameById.set(a.id, a.name);
    }
  }

  // Janela de esfriamento POR ESTÁGIO (decisão §3.3): "sem resposta há 2 dias" é
  // normal numa negociação e é abandono num agendamento.
  const stageIds = [...new Set(rows.map((l) => l.stage_id).filter(Boolean))];
  const windowByStage = new Map<string, ReturnType<typeof resolveStageWindow>>();
  if (stageIds.length > 0) {
    const { data: stages } = await admin
      .from("crm_stages")
      .select("id, expected_duration_hours")
      .eq("organization_id", organizationId)
      .in("id", stageIds);
    for (const s of (stages ?? []) as Array<{
      id: string;
      expected_duration_hours: number | null;
    }>) {
      windowByStage.set(s.id, resolveStageWindow(s));
    }
  }
  const contactIds = [
    ...new Set(rows.map((l) => l.contact_id).filter((c): c is string => c !== null)),
  ];

  // Follow-ups agendados no futuro por contato (mais próximo primeiro) — "em voo".
  const followupByContact = new Map<string, string>();
  // Uma conversa por contato (qualquer serve para o deep-link do inbox) + assignee.
  const convByContact = new Map<string, { id: string; assignee_kind: "user" | "ai" | null }>();
  const nameByContact = new Map<string, string | null>();

  if (contactIds.length > 0) {
    // `.in()` em lotes: a lista cresce com a base (o quadro quebrou com 415
    // leads, e aqui são os contatos de todos os negócios abertos).
    const [followups, convs, contacts] = await Promise.all([
      buscaEmLotes(contactIds, (lote) =>
        admin
          .from("cron_jobs")
          .select("contact_id, next_run_at")
          .eq("organization_id", organizationId)
          .eq("kind", "at")
          .eq("enabled", true)
          .gt("next_run_at", nowIso)
          .in("contact_id", lote),
      ),
      buscaEmLotes(contactIds, (lote) =>
        admin
          .from("conversations")
          .select("id, contact_id, assignee_kind")
          .eq("organization_id", organizationId)
          .in("contact_id", lote),
      ),
      buscaEmLotes(contactIds, (lote) =>
        admin
          .from("contacts")
          .select("id, name, display_name")
          .eq("organization_id", organizationId)
          .in("id", lote),
      ),
    ]);
    // "Em voo" decide o balde do negócio: leitura que falhou NÃO é "sem
    // follow-up", senão um negócio que a IA prometeu retomar entra como …
    if (followups.error) throw new Error(`radar_followups_indisponiveis: ${followups.error.message}`);

    for (const f of followups.data) {
      const prev = followupByContact.get(f.contact_id);
      if (!prev || f.next_run_at < prev) followupByContact.set(f.contact_id, f.next_run_at);
    }
    for (const c of convs.data) {
      if (!convByContact.has(c.contact_id)) {
        convByContact.set(c.contact_id, { id: c.id, assignee_kind: c.assignee_kind ?? null });
      }
    }
    for (const p of contacts.data) {
      nameByContact.set(p.id, nomeDoContato(p));
    }
  }

  const agenda = await protecaoAgendaSupabase(admin, organizationId, contactIds, now);
  if ([...agenda.values()].some(p => p.motivo === "leitura_indisponivel")) throw new Error("radar_agenda_indisponivel");
  const radar: AtRiskLead[] = [];
  const counts: Record<RiskBucket, number> = { critico: 0, em_risco: 0, em_voo: 0, em_dia: 0 };

  for (const l of rows) {
    const lastActivity = l.last_activity_at ?? l.created_at;
    if (!lastActivity) continue;
    const nextFollowupAt = l.contact_id ? (followupByContact.get(l.contact_id) ?? null) : null;
    const { bucket, hoursSinceActivity, onRadar } = classifyRisk({
      lastActivityAt: new Date(lastActivity),
      now,
      inFlight: nextFollowupAt !== null,
      agenda: l.contact_id ? agenda.get(l.contact_id) : undefined,
      window: windowByStage.get(l.stage_id) ?? resolveStageWindow(null),
    });
    const protection = l.contact_id ? agenda.get(l.contact_id) : undefined;
    if (!onRadar || (hoursSinceActivity < minHours && (!protection || protection.motivo === "sem_compromisso"))) continue;
    const conv = l.contact_id ? (convByContact.get(l.contact_id) ?? null) : null;
    counts[bucket] += 1;
    radar.push({
      id: l.id,
      title: l.title,
      contact_id: l.contact_id,
      contact_name: l.contact_id ? (nameByContact.get(l.contact_id) ?? null) : null,
      owner_user_id: l.owner_user_id,
      owner_kind: l.owner_kind,
      owner_agent_id: l.owner_agent_id,
      owner_agent_name: l.owner_agent_id ? (agentNameById.get(l.owner_agent_id) ?? null) : null,
      assignee_kind: conv?.assignee_kind ?? null,
      last_activity_at: l.last_activity_at,
      hours_since_activity: Math.round(hoursSinceActivity),
      risk: bucket,
      in_flight: nextFollowupAt !== null,
      next_followup_at: nextFollowupAt,
      conversation_id: conv?.id ?? null,
      pipeline_id: l.pipeline_id,
      agenda: protection,
    });
  }

  radar.sort((a, b) =>
    compareRisk(
      { bucket: a.risk, hoursSinceActivity: a.hours_since_activity },
      { bucket: b.risk, hoursSinceActivity: b.hours_since_activity },
    ),
  );

  // PASSO 4 do cap. 5 — o Radar passa a conhecer `demandas`. Incremental de
  // propósito:
  let consultaDeDemandas = admin
    .from("demandas")
    .select("id, lead_id, contact_id, aberta_em, origem, contacts(name, display_name)")
    .eq("organization_id", organizationId)
    .is("fechada_em", null)
    .is("proximo_passo", null);
  if (opts.contactId) consultaDeDemandas = consultaDeDemandas.eq("contact_id", opts.contactId);
  const { data: semPasso, error: demandaError } = await consultaDeDemandas
    .order("aberta_em", { ascending: true })
    .limit(SCAN_CAP);
  if (demandaError) throw new Error(`radar_demandas_failed: ${demandaError.message}`);
  let demandasVisiveis = semPasso ?? [];
  // Mesmo corte dos leads: demanda presa a lead de funil arquivado sai.
  // Demanda sem lead não tem funil e fica.
  if (funisArquivados.length > 0) {
    const idsDeLead = [...new Set(demandasVisiveis.flatMap((d) => (d.lead_id ? [d.lead_id as string] : [])))];
    const fora = new Set<string>();
    // EM LOTES DE `IDS_POR_CONSULTA`, e não numa consulta só: esta lista vai na
    // QUERYSTRING do PostgREST.
    for (let i = 0; i < idsDeLead.length; i += IDS_POR_CONSULTA) {
      const fatia = idsDeLead.slice(i, i + IDS_POR_CONSULTA);
      const { data: deArquivado, error: deArquivadoErr } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", organizationId)
        .in("id", fatia)
        .in("pipeline_id", funisArquivados);
      if (deArquivadoErr) throw new Error(`radar_demandas_funil_failed: ${deArquivadoErr.message}`);
      for (const l of deArquivado ?? []) fora.add(l.id as string);
    }
    demandasVisiveis = demandasVisiveis.filter((d) => !d.lead_id || !fora.has(d.lead_id as string));
  }
  if (opts.humanRole === "agent" && demandasVisiveis.length) {
    // Demandas são org-flat. A visibilidade dos candidatos vem das relações sob
    // RLS, em lote separado do pool de leads frios (que não define autorização).
    const leadIds = [...new Set(demandasVisiveis.flatMap(d => d.lead_id ? [d.lead_id] : []))];
    const leadlessIds = demandasVisiveis.filter(d => !d.lead_id).map(d => d.id);
    const visibleLeads = new Set<string>();
    const visibleLeadless = new Set<string>();
    if (leadIds.length) {
      const result = await admin.from("crm_leads").select("id").eq("organization_id", organizationId).in("id", leadIds);
      if (result.error) throw new Error("radar_scope_leads_failed");
      for (const lead of result.data ?? []) visibleLeads.add(lead.id);
    }
    if (leadlessIds.length) {
      const links = await admin.from("demanda_conversas").select("demanda_id,conversation_id").eq("organization_id", organizationId).in("demanda_id", leadlessIds);
      if (links.error) throw new Error("radar_scope_links_failed");
      const ids = [...new Set((links.data ?? []).map(link => link.conversation_id))];
      if (ids.length) {
        const convs = await admin.from("conversations").select("id").eq("organization_id", organizationId).in("id", ids);
        if (convs.error) throw new Error("radar_scope_conversations_failed");
        const visible = new Set((convs.data ?? []).map(c => c.id));
        for (const link of links.data ?? []) if (visible.has(link.conversation_id)) visibleLeadless.add(link.demanda_id);
      }
    }
    demandasVisiveis = demandasVisiveis.filter(d => d.lead_id ? visibleLeads.has(d.lead_id) : visibleLeadless.has(d.id));
  }

  // #2035 (Parte 1) — o deep-link do item. A conversa VIGENTE da demanda sai
  // de `demanda_conversas` (mesma fonte da visibilidade acima);
  const STATUS_ABERTOS_DA_CONVERSA = new Set(["open", "pending", "claimed", "ai_handling"]);
  const conversaPorDemanda = new Map<string, { id: string; aberta: boolean }>();
  if (demandasVisiveis.length > 0) {
    const { data: links, error: linksErr } = await admin
      .from("demanda_conversas")
      .select("demanda_id, conversation_id, conversations(status)")
      .eq("organization_id", organizationId)
      .in("demanda_id", demandasVisiveis.map((d) => d.id));
    if (linksErr) throw new Error(`radar_demanda_conversa_failed: ${linksErr.message}`);
    for (const l of links ?? []) {
      const status = ((l.conversations as { status?: string } | null)?.status) ?? null;
      const aberta = status !== null && STATUS_ABERTOS_DA_CONVERSA.has(status);
      const prev = conversaPorDemanda.get(l.demanda_id);
      if (!prev || (aberta && !prev.aberta)) {
        conversaPorDemanda.set(l.demanda_id, { id: l.conversation_id, aberta });
      }
    }
  }

  const semProximoPasso: DemandaSemProximoPasso[] = demandasVisiveis.map((d) => {
    // O join do PostgREST vem como ARRAY mesmo em relação um-para-um.
    const rel = d.contacts as unknown as ContatoNomeavel[] | ContatoNomeavel | null;
    const contato = Array.isArray(rel) ? (rel[0] ?? null) : rel;
    return {
      id: d.id as string,
      contact_id: d.contact_id as string,
      contact_name: nomeDoContato(contato),
      aberta_em: d.aberta_em as string,
      horas_aberta: Math.floor(
        (now.getTime() - new Date(d.aberta_em as string).getTime()) / 3_600_000,
      ),
      origem: d.origem as string,
      conversation_id: conversaPorDemanda.get(d.id as string)?.id ?? null,
    };
  });

  // N3 — negócio com proposta VENCIDA e sem proposta mais nova na cadeia.
  let consultaDePropostas = admin
    .from("crm_proposals")
    .select("id, lead_id, contact_id, titulo, status, numero, ano, valid_until, versao, created_at")
    .eq("organization_id", organizationId);
  if (opts.contactId) consultaDePropostas = consultaDePropostas.eq("contact_id", opts.contactId);
  const { data: todasAsPropostas, error: propostasErr } = await consultaDePropostas
    .order("lead_id", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(SCAN_CAP);
  if (propostasErr) throw new Error(`radar_propostas_failed: ${propostasErr.message}`);
  // A "mais recente por lead" é por `created_at` desc — monotônico em
  // QUALQUER proposta nova (cadeia nova ou versão nova dentro da mesma) …
  const leadsValidos = new Set(rows.map((l) => l.id as string));
  // Ordenação refeita em JS de propósito (não só confiada ao ORDER BY do
  // fio):
  const ordenadas = [...(todasAsPropostas ?? [])].sort((a, b) => {
    const porLead = String(a.lead_id).localeCompare(String(b.lead_id));
    if (porLead !== 0) return porLead;
    return String(b.created_at).localeCompare(String(a.created_at));
  });
  const maisRecentePorLead = new Map<string, (typeof todasAsPropostas)[number]>();
  for (const p of ordenadas) {
    // Órfã (lead_id nulo) cai aqui, não no fio — ver comentário acima.
    if (p.lead_id == null) continue;
    if (!leadsValidos.has(p.lead_id as string)) continue;
    // a primeira ocorrência de cada lead_id É a mais recente (created_at desc).
    if (!maisRecentePorLead.has(p.lead_id as string)) maisRecentePorLead.set(p.lead_id as string, p);
  }
  const propostas_vencidas_sem_retomada: PropostaVencidaSemRetomada[] = [...maisRecentePorLead.values()]
    .filter((p) => p.status === "vencida")
    .map((p) => ({ lead_id: p.lead_id as string, proposal_id: p.id as string, numero: p.numero as number | null, ano: p.ano as number | null, valid_until: p.valid_until as string | null }));

  // C6 — "Propostas esperando revisão": RASCUNHO com aviso
  // `proposta_pronta_para_revisao` ABERTO.
  const { data: avisosDeRevisao, error: avisosErr } = await admin
    .from("agent_inbox_items")
    .select("ref_id")
    .eq("organization_id", organizationId)
    .eq("kind", "proposta_pronta_para_revisao")
    .eq("status", "open");
  if (avisosErr) throw new Error(`radar_avisos_failed: ${avisosErr.message}`);
  const comAvisoAberto = new Set((avisosDeRevisao ?? []).map((a) => a.ref_id as string));
  // Com `contactId` (turno do agente), o negócio da proposta também tem de ser
  // do contato:
  const candidatosARevisao = (todasAsPropostas ?? []).filter(
    (p) => p.status === "rascunho" && p.lead_id != null && comAvisoAberto.has(p.id as string),
  );
  // `rows` é cortado em SCAN_CAP pelos negócios mais PARADOS: o negócio recém-
  // ativo de uma org com mais de 500 abertos não está nele.
  const negociosAbertosDaRevisao = new Set(leadsValidos);
  const leadsAConfirmar = [
    ...new Set(candidatosARevisao.map((p) => p.lead_id as string).filter((id) => !leadsValidos.has(id))),
  ];
  if (leadsAConfirmar.length > 0) {
    let consulta = admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("status", "open")
      .in("id", leadsAConfirmar);
    if (funisArquivados.length > 0) consulta = consulta.not("pipeline_id", "in", `(${funisArquivados.join(",")})`);
    if (opts.contactId) consulta = consulta.eq("contact_id", opts.contactId);
    const { data: abertos, error: abertosErr } = await consulta;
    if (abertosErr) throw new Error(`radar_revisao_leads_failed: ${abertosErr.message}`);
    for (const l of abertos ?? []) negociosAbertosDaRevisao.add(l.id as string);
  }
  const rascunhosEsperando = candidatosARevisao.filter((p) => negociosAbertosDaRevisao.has(p.lead_id as string));
  const nomePorContato = new Map<string, string | null>(nameByContact);
  const contatosFaltando = [
    ...new Set(
      rascunhosEsperando
        .map((p) => p.contact_id as string | null)
        .filter((id): id is string => id !== null && !nomePorContato.has(id)),
    ),
  ];
  if (contatosFaltando.length > 0) {
    const { data: contatosExtras, error: contatosExtrasErr } = await admin
      .from("contacts")
      .select("id, name, display_name")
      .eq("organization_id", organizationId)
      .in("id", contatosFaltando);
    if (contatosExtrasErr) throw new Error(`radar_proposta_contatos_failed: ${contatosExtrasErr.message}`);
    for (const c of (contatosExtras ?? []) as Array<{ id: string; name: string | null; display_name: string | null }>) {
      nomePorContato.set(c.id, nomeDoContato(c));
    }
  }
  const propostas_esperando_revisao: PropostaEsperandoRevisao[] = rascunhosEsperando.map((p) => ({
    proposal_id: p.id as string,
    lead_id: p.lead_id as string,
    titulo: (p.titulo as string | null) ?? null,
    contact_name: (p.contact_id as string | null) ? (nomePorContato.get(p.contact_id as string) ?? null) : null,
    created_at: p.created_at as string,
  }));

  return {
    items: radar.slice(0, limit),
    counts: { critico: counts.critico, em_risco: counts.em_risco, em_voo: counts.em_voo },
    total: radar.length,
    sem_proximo_passo: semProximoPasso.slice(0, limit),
    total_sem_proximo_passo: semProximoPasso.length,
    propostas_vencidas_sem_retomada,
    propostas_esperando_revisao,
  };
}
