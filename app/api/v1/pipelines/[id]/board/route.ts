/** GET /api/v1/pipelines/[id]/board */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { loadAuthUser } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import {
  roteiaProximasAcoes,
  type EstadoDoContato,
  type PropostaAmbigua,
} from "@/lib/leads/next-action";
import type { LeadCandidate } from "@/lib/leads/active-lead";
import { anexarDadosDoContato, type LinhaDoContatoNoQuadro } from "@/lib/kanban/dados-do-contato";
import {
  anexarAnexosAosNegocios,
  type LinhaDoAnexoNoQuadro,
} from "@/lib/kanban/anexos-no-card";
import { camposDeArquivoDoNegocio } from "@/lib/leads/campos-do-funil";
import { diasDeRecorte, recortaEncerradosAntigos } from "@/lib/kanban/recorte-de-encerrados";
import { anexarTarefasAosNegocios, type LinhaDaTarefaNoQuadro } from "@/lib/kanban/tarefas-no-quadro";
import { withOwnerUserNames } from "@/lib/kanban/nome-do-dono";
import { buscaEmLotes } from "@/lib/supabase/em-lotes";
import { lerPaginado, lerPaginadoEmLotes } from "@/lib/supabase/pagina";
import { createClient } from "@/lib/supabase/server";
import { idsDeContatosPessoais } from "@/app/api/v1/conversations/_handler";
import type { BoardData, Pipeline, Stage } from "@/lib/kanban/types";
import type { Lead } from "@/lib/types/leads";
import { ocultarProvaMetaNaResposta } from "@/lib/leads/prova-meta-lead-submitted";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/**
 * Adds the owning agent's identity (name + published version) to leads with
 * `owner_kind='ai'`.
 */
async function withOwnerAgents(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
): Promise<{ leads: Lead[]; error: string | null }> {
  const agentIds = [
    ...new Set(
      leads
        .filter((l) => l.owner_kind === "ai" && l.owner_agent_id)
        .map((l) => l.owner_agent_id as string),
    ),
  ];
  if (agentIds.length === 0) return { leads, error: null };

  const { data: agents, error: agentsErr } = await supabase
    .from("ai_agents")
    .select("id, name, published_version_id")
    .eq("organization_id", organizationId)
    .in("id", agentIds);
  if (agentsErr) return { leads, error: agentsErr.message };

  const agentRows = (agents ?? []) as Array<{
    id: string;
    name: string;
    published_version_id: string | null;
  }>;

  const publishedIds = agentRows
    .map((a) => a.published_version_id)
    .filter((v): v is string => !!v);
  const versionById = new Map<string, number>();
  if (publishedIds.length > 0) {
    const { data: versions, error: versionsErr } = await supabase
      .from("ai_agent_versions")
      .select("id, version_number")
      .eq("organization_id", organizationId)
      .in("id", publishedIds);
    if (versionsErr) return { leads, error: versionsErr.message };
    for (const v of (versions ?? []) as Array<{ id: string; version_number: number }>) {
      versionById.set(v.id, v.version_number);
    }
  }

  const byId = new Map(agentRows.map((a) => [a.id, a]));
  return {
    leads: leads.map((lead) => {
      if (lead.owner_kind !== "ai" || !lead.owner_agent_id) return lead;
      const agent = byId.get(lead.owner_agent_id);
      if (!agent) return lead;
      return {
        ...lead,
        owner_agent: {
          id: agent.id,
          name: agent.name,
          version_number: agent.published_version_id
            ? (versionById.get(agent.published_version_id) ?? null)
            : null,
        },
      };
    }),
    error: null,
  };
}

/** Adds the agent's proposed next action to the leads that received it. */
/** Opens one inbox item per ownerless proposal — at most one per contact. */
async function notifyAmbiguousProposals(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  ambiguousProposals: PropostaAmbigua[],
): Promise<void> {
  if (ambiguousProposals.length === 0) return;

  const { data: alreadyOpen } = await buscaEmLotes(
    ambiguousProposals.map((a) => a.contact_id),
    (batch) =>
      supabase
        .from("agent_inbox_items")
        .select("ref_id")
        .eq("organization_id", organizationId)
        .eq("kind", "next_action_ambiguous")
        .eq("status", "open")
        .in("ref_id", batch),
  );
  const openContactIds = new Set(
    ((alreadyOpen ?? []) as Array<{ ref_id: string }>).map((r) => r.ref_id),
  );

  const newItems = ambiguousProposals
    .filter((a) => !openContactIds.has(a.contact_id))
    .map((a) => ({
      organization_id: organizationId,
      kind: "next_action_ambiguous",
      severity: "warn",
      title: `The AI proposed a next action, but the contact has ${a.candidateIds.length} open deals`,
      body: `Proposal: "${a.texto}". Choose which deal it belongs to — the system doesn't guess, so it won't act on the wrong deal.`,
      ref_kind: "contact",
      ref_id: a.contact_id,
      status: "open",
    }));
  if (newItems.length === 0) return;

  await supabase.from("agent_inbox_items").insert(newItems);
}

/** Adds scores to leads that have one — LEFT JOIN, never INNER. */
async function withScores(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
): Promise<{ leads: Lead[]; error: string | null }> {
  if (leads.length === 0) return { leads, error: null };

  const { data, error } = await buscaEmLotes(
    leads.map((l) => l.id),
    (batch) =>
      supabase
        .from("crm_lead_scores")
        .select(
          "lead_id, ai_probability, ai_probability_reason, ai_probability_band, ai_probability_evidence, ai_probability_at",
        )
        .eq("organization_id", organizationId)
        .in("lead_id", batch),
  );
  if (error) return { leads, error: error.message };

  const scoresByLead = new Map<string, NonNullable<Lead["score"]>>();
  for (const row of (data ?? []) as Array<{
    lead_id: string;
    ai_probability: number | string | null;
    ai_probability_reason: string | null;
    ai_probability_band: string | null;
    ai_probability_evidence: { factors?: unknown } | null;
    ai_probability_at: string | null;
  }>) {
    // `numeric` arrives as a string in supabase-js; `null` stays null — the
    // distinction between null and 0 must not be lost here.
    if (row.ai_probability === null || row.ai_probability_band === null) continue;
    const factors = Array.isArray(row.ai_probability_evidence?.factors)
      ? (row.ai_probability_evidence.factors as NonNullable<Lead["score"]>["factors"])
      : [];
    scoresByLead.set(row.lead_id, {
      probability: Number(row.ai_probability),
      reason: row.ai_probability_reason ?? "",
      band: row.ai_probability_band as NonNullable<Lead["score"]>["band"],
      factors,
      at: row.ai_probability_at,
    });
  }

  return {
    leads: leads.map((lead) => {
      const score = scoresByLead.get(lead.id);
      return score ? { ...lead, score } : lead;
    }),
    error: null,
  };
}

/** Adds the contact's most recent conversation — the board's shortcut to the inbox. */
async function withConversations(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
): Promise<{ leads: Lead[]; error: string | null }> {
  const contactIds = [...new Set(leads.map((l) => l.contact_id).filter((c): c is string => !!c))];
  if (contactIds.length === 0) return { leads, error: null };

  // Batch the reads; ordering still matters: every conversation for a contact
  // lands in the same batch, and "first seen wins" applies WITHIN each contact.
  const { data, error } = await buscaEmLotes(contactIds, (batch) =>
    supabase
      .from("conversations")
      .select("id, contact_id, last_message_preview, last_message_at, unread_count_for_assignee, tags")
      .eq("organization_id", organizationId)
      .in("contact_id", batch)
      .order("last_message_at", { ascending: false, nullsFirst: false }),
  );
  if (error) return { leads, error: error.message };

  const conversationsByContact = new Map<string, NonNullable<Lead["conversa"]>>();
  const tagsByContact = new Map<string, Set<string>>();
  for (const row of (data ?? []) as Array<{
    id: string;
    contact_id: string;
    last_message_preview: string | null;
    last_message_at: string | null;
    unread_count_for_assignee: number | null;
    tags: string[] | null;
  }>) {
    // Tags come from ALL conversations; the card shows only the most recent one.
    for (const tag of row.tags ?? []) {
      const contactTags = tagsByContact.get(row.contact_id) ?? new Set<string>();
      contactTags.add(tag);
      tagsByContact.set(row.contact_id, contactTags);
    }
    // First seen wins: the query already sorts by activity.
    if (conversationsByContact.has(row.contact_id)) continue;
    conversationsByContact.set(row.contact_id, {
      id: row.id,
      preview: row.last_message_preview,
      last_message_at: row.last_message_at,
      unread: row.unread_count_for_assignee ?? 0,
    });
  }

  return {
    leads: leads.map((lead) => {
      if (!lead.contact_id) return lead;
      const conversation = conversationsByContact.get(lead.contact_id);
      const tags = tagsByContact.get(lead.contact_id);
      return {
        ...lead,
        // `null`, never absent: no conversation means "there is no conversation",
        // which tells the card and dossier to show "Open conversation" (#1993).
        conversa: conversation ?? null,
        // Empty values are omitted, like `contact_tags`, so the payload stays lean.
        ...(tags && tags.size > 0 ? { conversation_tags: [...tags] } : {}),
      };
    }),
    error: null,
  };
}

/** Adds CONTACT tags, the other type of tag shown in the product. */
async function withContactMarkers(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  boardDeals: Lead[],
): Promise<{ leads: Lead[]; error: string | null }> {
  const contactIds = [
    ...new Set(boardDeals.map((l) => l.contact_id).filter((c): c is string => !!c)),
  ];
  if (contactIds.length === 0) return { leads: boardDeals, error: null };

  const { data, error } = await buscaEmLotes(contactIds, (batch) =>
    supabase
      .from("contacts")
      .select("id, tags, phone_number, email, custom_fields, is_anonymized")
      .eq("organization_id", organizationId)
      .in("id", batch),
  );
  if (error) return { leads: boardDeals, error: error.message };

  const rows = (data ?? []) as Array<{ id: string; tags: string[] | null } & LinhaDoContatoNoQuadro>;
  const leads = anexarDadosDoContato(boardDeals, rows);

  const byContact = new Map<string, string[]>();
  for (const row of rows) {
    const tags = row.tags ?? [];
    if (tags.length > 0) byContact.set(row.id, tags);
  }
  if (byContact.size === 0) return { leads, error: null };

  return {
    leads: leads.map((lead) => {
      const contact_tags = lead.contact_id ? byContact.get(lead.contact_id) : undefined;
      return contact_tags ? { ...lead, contact_tags } : lead;
    }),
    error: null,
  };
}

async function withNextActions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
  defaultPipelineId: string | null,
): Promise<{ leads: Lead[]; error: string | null }> {
  const contactIds = [
    ...new Set(leads.map((l) => l.contact_id).filter((c): c is string => !!c)),
  ];
  if (contactIds.length === 0) return { leads, error: null };

  const [{ data: contactStates, error: contactStatesError }, { data: candidates, error: candErr }] =
    await Promise.all([
      buscaEmLotes(contactIds, (batch) =>
        supabase
          .from("lead_state")
          .select("contact_id, next_action, next_action_seq, updated_at")
          .eq("organization_id", organizationId)
          .in("contact_id", batch)
          .not("next_action", "is", null),
      ),
      buscaEmLotes(contactIds, (batch) =>
        supabase
          .from("crm_leads")
          .select(
            "id, organization_id, pipeline_id, status, last_activity_at, created_at, contact_id",
          )
          .eq("organization_id", organizationId)
          .eq("status", "open")
          .in("contact_id", batch),
      ),
    ]);
  if (contactStatesError) return { leads, error: contactStatesError.message };
  if (candErr) return { leads, error: candErr.message };
  if (!contactStates || contactStates.length === 0) return { leads, error: null };

  const { porLead: byLead, ambiguas: ambiguousProposals } = roteiaProximasAcoes(
    contactStates as EstadoDoContato[],
    (candidates ?? []) as Array<LeadCandidate & { contact_id: string | null }>,
    { defaultPipelineId },
  );

  // Refusing to guess must not become silence: a proposal without an owner goes
  // to the inbox so a human can resolve it.
  await notifyAmbiguousProposals(supabase, organizationId, ambiguousProposals);

  if (byLead.size === 0) return { leads, error: null };

  return {
    leads: leads.map((lead) => {
      const action = byLead.get(lead.id);
      return action ? { ...lead, next_action: action } : lead;
    }),
    error: null,
  };
}

/** Adds a summary of each deal's OPEN tasks for the card badge. */
async function withTasks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
): Promise<{ leads: Lead[]; error: string | null; truncado: boolean }> {
  const leadIds = leads.map((l) => l.id);
  if (leadIds.length === 0) return { leads, error: null, truncado: false };

  // PAGINATED (#4321): `buscaEmLotes` alone splits `.in()` into batches of 100
  // IDs, but each batch was ONE query without `.range()`, so PostgREST truncated it.
  const { linhas: taskRows, truncado: truncated, erro: readError } = await lerPaginadoEmLotes<LinhaDaTarefaNoQuadro>(
    leadIds,
    (batch, start, end, includeCount) =>
      supabase
        .from("crm_tasks")
        .select("lead_id, due_date, status", includeCount ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .in("lead_id", batch)
        .in("status", ["pending", "in_progress"])
        .order("id")
        .range(start, end),
  );
  if (readError) return { leads, error: readError, truncado: false };

  return {
    leads: anexarTarefasAosNegocios(leads, taskRows),
    error: null,
    truncado: truncated,
  };
}

/** Adds the contents of the pipeline's `file` fields to each deal on the board (#2829). */
async function withAttachments(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
  fields: ReturnType<typeof camposDeArquivoDoNegocio>,
): Promise<{ leads: Lead[]; error: string | null; truncado: boolean }> {
  if (leads.length === 0 || fields.length === 0) return { leads, error: null, truncado: false };

  const leadIds = leads.map((l) => l.id);
  const keys = fields.map((field) => field.key);

  // Paginated for the same reason as tasks (#4321): 100 deals can have many
  // attachments, and these were also truncated at 1,000 per batch.
  const { linhas: attachmentRows, truncado: truncated, erro: readError } = await lerPaginadoEmLotes<LinhaDoAnexoNoQuadro>(
    leadIds,
    (batch, start, end, includeCount) =>
      supabase
        .from("crm_lead_attachments")
        .select("lead_id, field_key, id, file_name, mime_type, file_size, created_at", includeCount ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .in("lead_id", batch)
        .in("field_key", keys)
        .order("created_at", { ascending: true })
        .order("id")
        .range(start, end),
  );
  if (readError) return { leads, error: readError, truncado: false };

  return {
    leads: anexarAnexosAosNegocios(leads, attachmentRows, fields) as Lead[],
    error: null,
    truncado: truncated,
  };
}

/** The deal columns the board ACTUALLY returns (#4321). */
const BOARD_COLUMNS = [
  "id",
  "organization_id",
  "pipeline_id",
  "stage_id",
  "contact_id",
  "title",
  "description",
  "status",
  "lost_reason",
  "position_in_stage",
  "value_cents",
  "recurring_value_cents",
  "recurring_period",
  "recurring_months",
  "currency",
  "owner_user_id",
  "owner_kind",
  "owner_agent_id",
  "assigned_at",
  "last_activity_at",
  "stage_changed_at",
  "expected_close_date",
  "closed_at",
  "source",
  "source_metadata",
  "external_id",
  "custom_fields",
  "tags",
  "created_at",
  "updated_at",
  "created_by_user_id",
].join(", ");

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const { id: pipelineId } = await ctx.params;

  const supabase = await createClient();
  const {
    data: { user },
    error: authErr,
  } = await supabase.auth.getUser();
  if (authErr || !user) {
    return fail("unauthenticated", "Auth required.", 401, { requestId });
  }
  const authUser = await loadAuthUser();
  const t = (text: string) => traduzir(text, authUser?.idioma ?? "en");

  // Read the pipeline FIRST, on its own: the board's organization comes from
  // this row, the only one the caller's RLS allowed through (#4321).
  const { data: pipeline, error: pipelineErr } = await supabase
    .from("crm_pipelines")
    .select("*")
    .eq("id", pipelineId)
    .maybeSingle();
  if (pipelineErr) return fail("internal_error", pipelineErr.message, 500, { requestId });
  if (!pipeline) return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });

  const organizationId = (pipeline as Pipeline).organization_id;

  const [{ data: stages, error: stagesErr }, leadRead] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("*")
      .eq("pipeline_id", pipelineId)
      .eq("is_archived", false)
      .order("position"),
    // PostgREST truncates EVERY response at `max_rows` (1000, `supabase/config.toml`)
    // without an error:
    lerPaginado<Lead>((start, end, includeCount) =>
      supabase
        .from("crm_leads")
        // The explicit generic (`<string, Lead>`) is needed because the column list
        // is built at runtime: without it the rows are typed as
        // `GenericStringError[]`, incompatible with `lerPaginado<Lead>`.
        .select<string, Lead>(BOARD_COLUMNS, includeCount ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .eq("pipeline_id", pipelineId)
        .neq("status", "archived")
        .order("position_in_stage")
        .order("id")
        .range(start, end),
    ),
  ]);

  if (stagesErr) return fail("internal_error", stagesErr.message, 500, { requestId });
  if (leadRead.erro) {
    return fail("internal_error", leadRead.erro, 500, { requestId });
  }
  const leads = leadRead.linhas;

  // Personal contacts disappear from the board, but their rows stay in the database
  // (spec 21, step 8, decision 2 — criterion 4):
  const pessoais = await idsDeContatosPessoais(
    supabase,
    (pipeline as Pipeline).organization_id,
  );
  const visibleDeals =
    pessoais.length > 0
      ? ((leads ?? []) as Lead[]).filter(
          (l) => l.contact_id === null || !pessoais.includes(l.contact_id),
        )
      : ((leads ?? []) as Lead[]);

  // This setting is PER PIPELINE (`crm_pipelines.settings.ocultar_encerrados_dias`,
  // read from the pipeline already loaded above) and is off by default:
  const boardDeals = recortaEncerradosAntigos(
    visibleDeals,
    diasDeRecorte((pipeline as Pipeline).settings),
    new Date(),
    req.nextUrl.searchParams.get("lead"),
  );

  const leadsWithOwner = await withOwnerAgents(
    supabase,
    (pipeline as Pipeline).organization_id,
    boardDeals,
  );
  if (leadsWithOwner.error) {
    return fail("internal_error", leadsWithOwner.error, 500, { requestId });
  }

  // The human owner's NAME (#3945, part 2): a fixed number of reads per board,
  // never one per card — see `lib/kanban/nome-do-dono.ts`.
  const leadsWithOwnerNames = await withOwnerUserNames(
    (pipeline as Pipeline).organization_id,
    leadsWithOwner.leads,
  );

  const { data: pipelinePadrao } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", (pipeline as Pipeline).organization_id)
    .eq("is_default", true)
    .maybeSingle();

  const leadsWithAction = await withNextActions(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsWithOwnerNames,
    (pipelinePadrao as { id: string } | null)?.id ?? null,
  );
  if (leadsWithAction.error) {
    return fail("internal_error", leadsWithAction.error, 500, { requestId });
  }

  const leadsWithScore = await withScores(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsWithAction.leads,
  );
  if (leadsWithScore.error) {
    return fail("internal_error", leadsWithScore.error, 500, { requestId });
  }

  // Tasks go in the MIDDLE of the chain, not at the end: the response still
  // comes from `withMarcadoresDoContato`, the final step checked by the board guards.
  const leadsWithTasks = await withTasks(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsWithScore.leads,
  );
  if (leadsWithTasks.error) {
    return fail("internal_error", leadsWithTasks.error, 500, { requestId });
  }

  // Attachments from `file` fields (#2829) go BEFORE conversations and tags,
  // which remain the final steps checked by the board guards.
  const dealsWithAttachments = await withAttachments(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsWithTasks.leads,
    camposDeArquivoDoNegocio((pipeline as Pipeline).settings),
  );
  if (dealsWithAttachments.error) {
    return fail("internal_error", dealsWithAttachments.error, 500, { requestId });
  }

  // The truncation WARNING (#4321) combines ALL board reads that check for
  // completeness: deals, tasks, and attachments.
  const truncated = leadRead.truncado || leadsWithTasks.truncado || dealsWithAttachments.truncado;

  const dealsWithConversation = await withConversations(
    supabase,
    (pipeline as Pipeline).organization_id,
    dealsWithAttachments.leads,
  );
  if (dealsWithConversation.error) {
    return fail("internal_error", dealsWithConversation.error, 500, { requestId });
  }

  const dealsWithMarkers = await withContactMarkers(
    supabase,
    (pipeline as Pipeline).organization_id,
    dealsWithConversation.leads,
  );
  if (dealsWithMarkers.error) {
    return fail("internal_error", dealsWithMarkers.error, 500, { requestId });
  }

  const board: BoardData = {
    pipeline: pipeline as Pipeline,
    stages: (stages ?? []) as Stage[],
    leads: dealsWithMarkers.leads.map(
      (lead) =>
        ocultarProvaMetaNaResposta(lead as unknown as Record<string, unknown>) as unknown as Lead,
    ),
    // The WARNING travels with the body (#4321): when the read cannot prove
    // completeness, the board renderer needs to know it received a partial result.
    ...(truncated ? { truncado: true as const } : {}),
  };

  return ok(board, {
    requestId,
    headers: truncated ? { "X-Quadro-Truncado": "1" } : undefined,
  });
}
