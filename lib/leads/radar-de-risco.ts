import { calendarProtectionSupabase, type CalendarProtection } from "@/lib/calendar/protection-followup";
import { fetchInBatches } from "@/lib/supabase/in-batches";
import type { Role } from "@/lib/auth/types";

import type { SupabaseClient } from "@supabase/supabase-js";
import { contactName, type NameableContact } from "@/lib/contacts/contact-label";

import {
  classifyRisk,
  compareRisk,
  resolveStageWindow,
  RISK_COLD_HOURS,
  type RiskBucket,
} from "@/lib/leads/risk-radar";



const SCAN_CAP = 500;



const IDS_BY_QUERY = 100;

export const RADAR_MIN_HOURS_PADRAO = RISK_COLD_HOURS;

export interface AtRiskLead {
  id: string;
  title: string;
  contact_id: string | null;
  contact_name: string | null;
  owner_user_id: string | null;

  owner_kind: "user" | "ai" | null;
  owner_agent_id: string | null;

  owner_agent_name: string | null;

  assignee_kind: "user" | "ai" | null;
  last_activity_at: string | null;
  hours_since_activity: number;
  risk: RiskBucket;
  in_flight: boolean;
  next_followup_at: string | null;
  conversation_id: string | null;
  pipeline_id: string;
  agenda?: CalendarProtection;
}


export interface RequestWithoutNextStep {
  id: string;
  contact_id: string;
  contact_name: string | null;
  aberta_em: string;
  horas_aberta: number;
  origem: string;

  conversation_id: string | null;
}


export interface ExpiredProposalWithoutFollowup {
  lead_id: string;
  proposal_id: string;
  numero: number | null;
  ano: number | null;
  valid_until: string | null;
}


export interface ProposalAwaitingReview {
  proposal_id: string;
  lead_id: string;
  titulo: string | null;
  contact_name: string | null;
  created_at: string;
}

export interface RadarDeRisco {
  items: AtRiskLead[];
  counts: { critico: number; em_risco: number; em_voo: number };

  total: number;

  sem_proximo_passo: RequestWithoutNextStep[];
  total_sem_proximo_passo: number;
  propostas_vencidas_sem_retomada: ExpiredProposalWithoutFollowup[];

  propostas_esperando_revisao: ProposalAwaitingReview[];
}

export interface RadarOptions {
  organizationId: string;
  limit?: number;
  minHours?: number;
  now?: Date;
  /** Apenas a rota humana passa o papel efetivo; as consultas usam seu client RLS. */
  humanRole?: Role;

  contactId?: string;
}

export async function loadRiskRadar(
  admin: SupabaseClient,
  opts: RadarOptions,
): Promise<RadarDeRisco> {
  const organizationId = opts.organizationId;
  const limit = opts.limit ?? 50;
  const minHours = opts.minHours ?? RADAR_MIN_HOURS_PADRAO;
  const now = opts.now ?? new Date();
  const nowIso = now.toISOString();



  const { data: archived, error: archivedErr } = await admin
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("is_archived", true);
  if (archivedErr) throw new Error(`radar_pipelines_failed: ${archivedErr.message}`);
  const pipelinesArchived = (archived ?? []).map((p) => p.id as string);

  let queryOfLeads = admin
    .from("crm_leads")
    .select(
      "id, title, contact_id, owner_user_id, owner_kind, owner_agent_id, stage_id, last_activity_at, created_at, pipeline_id",
    )
    .eq("organization_id", organizationId)
    .eq("status", "open");
  if (pipelinesArchived.length > 0) {
    queryOfLeads = queryOfLeads.not("pipeline_id", "in", `(${pipelinesArchived.join(",")})`);
  }
  if (opts.contactId) queryOfLeads = queryOfLeads.eq("contact_id", opts.contactId);
  const { data: leads, error: leadsErr } = await queryOfLeads
    .order("last_activity_at", { ascending: true, nullsFirst: true })
    .limit(SCAN_CAP);
  if (leadsErr) throw new Error(`radar_query_failed: ${leadsErr.message}`);

  const rows = leads ?? [];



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


  const followupByContact = new Map<string, string>();

  const convByContact = new Map<string, { id: string; assignee_kind: "user" | "ai" | null }>();
  const nameByContact = new Map<string, string | null>();

  if (contactIds.length > 0) {


    const [followups, convs, contacts] = await Promise.all([
      fetchInBatches(contactIds, (batch) =>
        admin
          .from("cron_jobs")
          .select("contact_id, next_run_at")
          .eq("organization_id", organizationId)
          .eq("kind", "at")
          .eq("enabled", true)
          .gt("next_run_at", nowIso)
          .in("contact_id", batch),
      ),
      fetchInBatches(contactIds, (batch) =>
        admin
          .from("conversations")
          .select("id, contact_id, assignee_kind")
          .eq("organization_id", organizationId)
          .in("contact_id", batch),
      ),
      fetchInBatches(contactIds, (batch) =>
        admin
          .from("contacts")
          .select("id, name, display_name")
          .eq("organization_id", organizationId)
          .in("id", batch),
      ),
    ]);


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
      nameByContact.set(p.id, contactName(p));
    }
  }

  const calendar = await calendarProtectionSupabase(admin, organizationId, contactIds, now);
  if ([...calendar.values()].some(p => p.motivo === "leitura_indisponivel")) throw new Error("radar_agenda_indisponivel");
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
      agenda: l.contact_id ? calendar.get(l.contact_id) : undefined,
      window: windowByStage.get(l.stage_id) ?? resolveStageWindow(null),
    });
    const protection = l.contact_id ? calendar.get(l.contact_id) : undefined;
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



  let queryOfRequests = admin
    .from("requests")
    .select("id, lead_id, contact_id, aberta_em:opened_at, origem:origin, contacts(name, display_name)")
    .eq("organization_id", organizationId)
    .is("closed_at", null)
    .is("next_step", null);
  if (opts.contactId) queryOfRequests = queryOfRequests.eq("contact_id", opts.contactId);
  const { data: withoutStep, error: requestError } = await queryOfRequests
    .order("opened_at", { ascending: true })
    .limit(SCAN_CAP);
  if (requestError) throw new Error(`radar_demandas_failed: ${requestError.message}`);
  let requestsVisibleItems = withoutStep ?? [];


  if (pipelinesArchived.length > 0) {
    const idsOfLead = [...new Set(requestsVisibleItems.flatMap((d) => (d.lead_id ? [d.lead_id as string] : [])))];
    const outside = new Set<string>();


    for (let i = 0; i < idsOfLead.length; i += IDS_BY_QUERY) {
      const slice = idsOfLead.slice(i, i + IDS_BY_QUERY);
      const { data: ofArchived, error: ofArchivedErr } = await admin
        .from("crm_leads")
        .select("id")
        .eq("organization_id", organizationId)
        .in("id", slice)
        .in("pipeline_id", pipelinesArchived);
      if (ofArchivedErr) throw new Error(`radar_demandas_funil_failed: ${ofArchivedErr.message}`);
      for (const l of ofArchived ?? []) outside.add(l.id as string);
    }
    requestsVisibleItems = requestsVisibleItems.filter((d) => !d.lead_id || !outside.has(d.lead_id as string));
  }
  if (opts.humanRole === "agent" && requestsVisibleItems.length) {
    // Demandas são org-flat. A visibilidade dos candidatos vem das relações sob
    // RLS, em lote separado do pool de leads frios (que não define autorização).
    const leadIds = [...new Set(requestsVisibleItems.flatMap(d => d.lead_id ? [d.lead_id] : []))];
    const leadlessIds = requestsVisibleItems.filter(d => !d.lead_id).map(d => d.id);
    const visibleLeads = new Set<string>();
    const visibleLeadless = new Set<string>();
    if (leadIds.length) {
      const result = await admin.from("crm_leads").select("id").eq("organization_id", organizationId).in("id", leadIds);
      if (result.error) throw new Error("radar_scope_leads_failed");
      for (const lead of result.data ?? []) visibleLeads.add(lead.id);
    }
    if (leadlessIds.length) {
      const links = await admin.from("request_conversations").select("demanda_id:request_id,conversation_id").eq("organization_id", organizationId).in("request_id", leadlessIds);
      if (links.error) throw new Error("radar_scope_links_failed");
      const ids = [...new Set((links.data ?? []).map(link => link.conversation_id))];
      if (ids.length) {
        const convs = await admin.from("conversations").select("id").eq("organization_id", organizationId).in("id", ids);
        if (convs.error) throw new Error("radar_scope_conversations_failed");
        const visible = new Set((convs.data ?? []).map(c => c.id));
        for (const link of links.data ?? []) if (visible.has(link.conversation_id)) visibleLeadless.add(link.demanda_id);
      }
    }
    requestsVisibleItems = requestsVisibleItems.filter(d => d.lead_id ? visibleLeads.has(d.lead_id) : visibleLeadless.has(d.id));
  }



  const STATUS_OPEN_ITEMS_OF_CONVERSATION = new Set(["open", "pending", "claimed", "ai_handling"]);
  const conversationByRequest = new Map<string, { id: string; aberta: boolean }>();
  if (requestsVisibleItems.length > 0) {
    const { data: links, error: linksErr } = await admin
      .from("request_conversations")
      .select("demanda_id:request_id, conversation_id, conversations(status)")
      .eq("organization_id", organizationId)
      .in("request_id", requestsVisibleItems.map((d) => d.id));
    if (linksErr) throw new Error(`radar_demanda_conversa_failed: ${linksErr.message}`);
    for (const l of links ?? []) {
      const status = ((l.conversations as { status?: string } | null)?.status) ?? null;
      const open = status !== null && STATUS_OPEN_ITEMS_OF_CONVERSATION.has(status);
      const prev = conversationByRequest.get(l.demanda_id);
      if (!prev || (open && !prev.aberta)) {
        conversationByRequest.set(l.demanda_id, { id: l.conversation_id, aberta: open });
      }
    }
  }

  const withoutNextStep: RequestWithoutNextStep[] = requestsVisibleItems.map((d) => {

    const rel = d.contacts as unknown as NameableContact[] | NameableContact | null;
    const contact = Array.isArray(rel) ? (rel[0] ?? null) : rel;
    return {
      id: d.id as string,
      contact_id: d.contact_id as string,
      contact_name: contactName(contact),
      aberta_em: d.aberta_em as string,
      horas_aberta: Math.floor(
        (now.getTime() - new Date(d.aberta_em as string).getTime()) / 3_600_000,
      ),
      origem: d.origem as string,
      conversation_id: conversationByRequest.get(d.id as string)?.id ?? null,
    };
  });


  let queryOfProposals = admin
    .from("crm_proposals")
    .select("id, lead_id, contact_id, titulo, status, numero, ano, valid_until, versao, created_at")
    .eq("organization_id", organizationId);
  if (opts.contactId) queryOfProposals = queryOfProposals.eq("contact_id", opts.contactId);
  const { data: allProposals, error: proposalsErr } = await queryOfProposals
    .order("lead_id", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(SCAN_CAP);
  if (proposalsErr) throw new Error(`radar_propostas_failed: ${proposalsErr.message}`);


  const leadsValidItems = new Set(rows.map((l) => l.id as string));


  const sorted = [...(allProposals ?? [])].sort((a, b) => {
    const byLead = String(a.lead_id).localeCompare(String(b.lead_id));
    if (byLead !== 0) return byLead;
    return String(b.created_at).localeCompare(String(a.created_at));
  });
  const moreRecentByLead = new Map<string, (typeof allProposals)[number]>();
  for (const p of sorted) {

    if (p.lead_id == null) continue;
    if (!leadsValidItems.has(p.lead_id as string)) continue;

    if (!moreRecentByLead.has(p.lead_id as string)) moreRecentByLead.set(p.lead_id as string, p);
  }
  const proposalsExpiredItemsWithoutResumption: ExpiredProposalWithoutFollowup[] = [...moreRecentByLead.values()]
    .filter((p) => p.status === "vencida")
    .map((p) => ({ lead_id: p.lead_id as string, proposal_id: p.id as string, numero: p.numero as number | null, ano: p.ano as number | null, valid_until: p.valid_until as string | null }));



  const { data: noticesOfRevision, error: noticesErr } = await admin
    .from("agent_inbox_items")
    .select("ref_id")
    .eq("organization_id", organizationId)
    .eq("kind", "proposta_pronta_para_revisao")
    .eq("status", "open");
  if (noticesErr) throw new Error(`radar_avisos_failed: ${noticesErr.message}`);
  const withNoticeOpen = new Set((noticesOfRevision ?? []).map((a) => a.ref_id as string));


  const candidatesARevision = (allProposals ?? []).filter(
    (p) => p.status === "rascunho" && p.lead_id != null && withNoticeOpen.has(p.id as string),
  );


  const dealsOpenItemsOfRevision = new Set(leadsValidItems);
  const leadsAConfirm = [
    ...new Set(candidatesARevision.map((p) => p.lead_id as string).filter((id) => !leadsValidItems.has(id))),
  ];
  if (leadsAConfirm.length > 0) {
    let query = admin
      .from("crm_leads")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("status", "open")
      .in("id", leadsAConfirm);
    if (pipelinesArchived.length > 0) query = query.not("pipeline_id", "in", `(${pipelinesArchived.join(",")})`);
    if (opts.contactId) query = query.eq("contact_id", opts.contactId);
    const { data: openItems, error: openItemsErr } = await query;
    if (openItemsErr) throw new Error(`radar_revisao_leads_failed: ${openItemsErr.message}`);
    for (const l of openItems ?? []) dealsOpenItemsOfRevision.add(l.id as string);
  }
  const draftsWaiting = candidatesARevision.filter((p) => dealsOpenItemsOfRevision.has(p.lead_id as string));
  const nameByContactLocal = new Map<string, string | null>(nameByContact);
  const contactsMissing = [
    ...new Set(
      draftsWaiting
        .map((p) => p.contact_id as string | null)
        .filter((id): id is string => id !== null && !nameByContactLocal.has(id)),
    ),
  ];
  if (contactsMissing.length > 0) {
    const { data: contactsExtras, error: contactsExtrasErr } = await admin
      .from("contacts")
      .select("id, name, display_name")
      .eq("organization_id", organizationId)
      .in("id", contactsMissing);
    if (contactsExtrasErr) throw new Error(`radar_proposta_contatos_failed: ${contactsExtrasErr.message}`);
    for (const c of (contactsExtras ?? []) as Array<{ id: string; name: string | null; display_name: string | null }>) {
      nameByContactLocal.set(c.id, contactName(c));
    }
  }
  const proposalsWaitingRevision: ProposalAwaitingReview[] = draftsWaiting.map((p) => ({
    proposal_id: p.id as string,
    lead_id: p.lead_id as string,
    titulo: (p.titulo as string | null) ?? null,
    contact_name: (p.contact_id as string | null) ? (nameByContactLocal.get(p.contact_id as string) ?? null) : null,
    created_at: p.created_at as string,
  }));

  return {
    items: radar.slice(0, limit),
    counts: { critico: counts.critico, em_risco: counts.em_risco, em_voo: counts.em_voo },
    total: radar.length,
    sem_proximo_passo: withoutNextStep.slice(0, limit),
    total_sem_proximo_passo: withoutNextStep.length,
    propostas_vencidas_sem_retomada: proposalsExpiredItemsWithoutResumption,
    propostas_esperando_revisao: proposalsWaitingRevision,
  };
}
