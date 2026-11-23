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
async function avisaAmbiguas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  ambiguas: PropostaAmbigua[],
): Promise<void> {
  if (ambiguas.length === 0) return;

  const { data: jaAbertos } = await buscaEmLotes(
    ambiguas.map((a) => a.contact_id),
    (lote) =>
      supabase
        .from("agent_inbox_items")
        .select("ref_id")
        .eq("organization_id", organizationId)
        .eq("kind", "next_action_ambiguous")
        .eq("status", "open")
        .in("ref_id", lote),
  );
  const abertos = new Set(
    ((jaAbertos ?? []) as Array<{ ref_id: string }>).map((r) => r.ref_id),
  );

  const newItems = ambiguas
    .filter((a) => !abertos.has(a.contact_id))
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
    (lote) =>
      supabase
        .from("crm_lead_scores")
        .select(
          "lead_id, ai_probability, ai_probability_reason, ai_probability_band, ai_probability_evidence, ai_probability_at",
        )
        .eq("organization_id", organizationId)
        .in("lead_id", lote),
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
  const { data, error } = await buscaEmLotes(contactIds, (lote) =>
    supabase
      .from("conversations")
      .select("id, contact_id, last_message_preview, last_message_at, unread_count_for_assignee, tags")
      .eq("organization_id", organizationId)
      .in("contact_id", lote)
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
    // Os marcadores somam TODAS as conversas; a linha do card é só a mais recente.
    for (const tag of row.tags ?? []) {
      const contactTags = tagsByContact.get(row.contact_id) ?? new Set<string>();
      contactTags.add(tag);
      tagsByContact.set(row.contact_id, contactTags);
    }
    // Primeira vista vence: a consulta já veio ordenada por atividade.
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

/** Anexa os marcadores do CONTATO — a outra caixa de marcador do produto. */
async function withMarcadoresDoContato(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leadsDoQuadro: Lead[],
): Promise<{ leads: Lead[]; error: string | null }> {
  const contactIds = [
    ...new Set(leadsDoQuadro.map((l) => l.contact_id).filter((c): c is string => !!c)),
  ];
  if (contactIds.length === 0) return { leads: leadsDoQuadro, error: null };

  const { data, error } = await buscaEmLotes(contactIds, (lote) =>
    supabase
      .from("contacts")
      .select("id, tags, phone_number, email, custom_fields, is_anonymized")
      .eq("organization_id", organizationId)
      .in("id", lote),
  );
  if (error) return { leads: leadsDoQuadro, error: error.message };

  const linhas = (data ?? []) as Array<{ id: string; tags: string[] | null } & LinhaDoContatoNoQuadro>;
  const leads = anexarDadosDoContato(leadsDoQuadro, linhas);

  const porContato = new Map<string, string[]>();
  for (const row of linhas) {
    const tags = row.tags ?? [];
    if (tags.length > 0) porContato.set(row.id, tags);
  }
  if (porContato.size === 0) return { leads, error: null };

  return {
    leads: leads.map((lead) => {
      const contact_tags = lead.contact_id ? porContato.get(lead.contact_id) : undefined;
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

  const [{ data: estados, error: estadosErr }, { data: candidatos, error: candErr }] =
    await Promise.all([
      buscaEmLotes(contactIds, (lote) =>
        supabase
          .from("lead_state")
          .select("contact_id, next_action, next_action_seq, updated_at")
          .eq("organization_id", organizationId)
          .in("contact_id", lote)
          .not("next_action", "is", null),
      ),
      buscaEmLotes(contactIds, (lote) =>
        supabase
          .from("crm_leads")
          .select(
            "id, organization_id, pipeline_id, status, last_activity_at, created_at, contact_id",
          )
          .eq("organization_id", organizationId)
          .eq("status", "open")
          .in("contact_id", lote),
      ),
    ]);
  if (estadosErr) return { leads, error: estadosErr.message };
  if (candErr) return { leads, error: candErr.message };
  if (!estados || estados.length === 0) return { leads, error: null };

  const { porLead, ambiguas } = roteiaProximasAcoes(
    estados as EstadoDoContato[],
    (candidatos ?? []) as Array<LeadCandidate & { contact_id: string | null }>,
    { defaultPipelineId },
  );

  // Recusar o palpite não pode virar silêncio: a proposta que não achou dono vai
  // para a caixa, onde um humano desambigua.
  await avisaAmbiguas(supabase, organizationId, ambiguas);

  if (porLead.size === 0) return { leads, error: null };

  return {
    leads: leads.map((lead) => {
      const acao = porLead.get(lead.id);
      return acao ? { ...lead, next_action: acao } : lead;
    }),
    error: null,
  };
}

/** Anexa o resumo das tarefas EM ABERTO de cada negócio — o selo do card. */
async function withTarefas(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
): Promise<{ leads: Lead[]; error: string | null; truncado: boolean }> {
  const leadIds = leads.map((l) => l.id);
  if (leadIds.length === 0) return { leads, error: null, truncado: false };

  // PAGINADO (#4321): `buscaEmLotes` sozinho quebra o `.in()` em lotes de 100
  // ids, mas cada lote era UMA consulta sem `.range()` — e o PostgREST corta …
  const { linhas, truncado, erro } = await lerPaginadoEmLotes<LinhaDaTarefaNoQuadro>(
    leadIds,
    (lote, inicio, fim, contar) =>
      supabase
        .from("crm_tasks")
        .select("lead_id, due_date, status", contar ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .in("lead_id", lote)
        .in("status", ["pending", "in_progress"])
        .order("id")
        .range(inicio, fim),
  );
  if (erro) return { leads, error: erro, truncado: false };

  return {
    leads: anexarTarefasAosNegocios(leads, linhas),
    error: null,
    truncado,
  };
}

/** Anexa a cada negócio do quadro o que os campos `file` do funil têm (#2829). */
async function withAnexos(
  supabase: Awaited<ReturnType<typeof createClient>>,
  organizationId: string,
  leads: Lead[],
  campos: ReturnType<typeof camposDeArquivoDoNegocio>,
): Promise<{ leads: Lead[]; error: string | null; truncado: boolean }> {
  if (leads.length === 0 || campos.length === 0) return { leads, error: null, truncado: false };

  const leadIds = leads.map((l) => l.id);
  const chaves = campos.map((campo) => campo.key);

  // Paginado pelo mesmo motivo das tarefas (#4321): os anexos de 100 negócios
  // também crescem com o filho e também eram cortados em 1.000 por lote.
  const { linhas, truncado, erro } = await lerPaginadoEmLotes<LinhaDoAnexoNoQuadro>(
    leadIds,
    (lote, inicio, fim, contar) =>
      supabase
        .from("crm_lead_attachments")
        .select("lead_id, field_key, id, file_name, mime_type, file_size, created_at", contar ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .in("lead_id", lote)
        .in("field_key", chaves)
        .order("created_at", { ascending: true })
        .order("id")
        .range(inicio, fim),
  );
  if (erro) return { leads, error: erro, truncado: false };

  return {
    leads: anexarAnexosAosNegocios(leads, linhas, campos) as Lead[],
    error: null,
    truncado,
  };
}

/** As colunas do negócio que o quadro REALMENTE entrega (#4321). */
const COLUNAS_DO_QUADRO = [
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
  const t = (texto: string) => traduzir(texto, authUser?.idioma ?? "en");

  // O funil vem PRIMEIRO, sozinho: é desta linha — a única que a RLS do caller
  // deixou passar — que sai a organização do quadro (#4321).
  const { data: pipeline, error: pipelineErr } = await supabase
    .from("crm_pipelines")
    .select("*")
    .eq("id", pipelineId)
    .maybeSingle();
  if (pipelineErr) return fail("internal_error", pipelineErr.message, 500, { requestId });
  if (!pipeline) return fail("resource_not_found", t("Pipeline not found."), 404, { requestId });

  const organizationId = (pipeline as Pipeline).organization_id;

  const [{ data: stages, error: stagesErr }, leituraDosLeads] = await Promise.all([
    supabase
      .from("crm_stages")
      .select("*")
      .eq("pipeline_id", pipelineId)
      .eq("is_archived", false)
      .order("position"),
    // O PostgREST corta TODA resposta em `max_rows` (1000, `supabase/config.toml`)
    // sem erro:
    lerPaginado<Lead>((inicio, fim, contar) =>
      supabase
        .from("crm_leads")
        // O genérico explícito (`<string, Lead>`) porque a lista de colunas é
        // montada em tempo de execução: sem ele o tipo da linha vira
        // `GenericStringError[]` e o `lerPaginado<Lead>` não fecha.
        .select<string, Lead>(COLUNAS_DO_QUADRO, contar ? { count: "exact" } : undefined)
        .eq("organization_id", organizationId)
        .eq("pipeline_id", pipelineId)
        .neq("status", "archived")
        .order("position_in_stage")
        .order("id")
        .range(inicio, fim),
    ),
  ]);

  if (stagesErr) return fail("internal_error", stagesErr.message, 500, { requestId });
  if (leituraDosLeads.erro) {
    return fail("internal_error", leituraDosLeads.erro, 500, { requestId });
  }
  const leads = leituraDosLeads.linhas;

  // Contato pessoal some do board mas a linha continua no banco (spec 21, etapa
  // 8, decisão 2 — critério 4):
  const pessoais = await idsDeContatosPessoais(
    supabase,
    (pipeline as Pipeline).organization_id,
  );
  const leadsVisiveis =
    pessoais.length > 0
      ? ((leads ?? []) as Lead[]).filter(
          (l) => l.contact_id === null || !pessoais.includes(l.contact_id),
        )
      : ((leads ?? []) as Lead[]);

  // A opção é POR FUNIL (`crm_pipelines.settings.ocultar_encerrados_dias`,
  // lida do pipeline que a consulta acima já trouxe) e vem desligada:
  const leadsDoQuadro = recortaEncerradosAntigos(
    leadsVisiveis,
    diasDeRecorte((pipeline as Pipeline).settings),
    new Date(),
    req.nextUrl.searchParams.get("lead"),
  );

  const leadsWithOwner = await withOwnerAgents(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsDoQuadro,
  );
  if (leadsWithOwner.error) {
    return fail("internal_error", leadsWithOwner.error, 500, { requestId });
  }

  // O NOME do responsável humano (#3945, fatia 2): leituras fixas por quadro,
  // nunca uma por card — ver `lib/kanban/nome-do-dono.ts`.
  const leadsComNomeDoDono = await withOwnerUserNames(
    (pipeline as Pipeline).organization_id,
    leadsWithOwner.leads,
  );

  const { data: pipelinePadrao } = await supabase
    .from("crm_pipelines")
    .select("id")
    .eq("organization_id", (pipeline as Pipeline).organization_id)
    .eq("is_default", true)
    .maybeSingle();

  const leadsComAcao = await withNextActions(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComNomeDoDono,
    (pipelinePadrao as { id: string } | null)?.id ?? null,
  );
  if (leadsComAcao.error) {
    return fail("internal_error", leadsComAcao.error, 500, { requestId });
  }

  const leadsComScore = await withScores(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComAcao.leads,
  );
  if (leadsComScore.error) {
    return fail("internal_error", leadsComScore.error, 500, { requestId });
  }

  // As tarefas entram NO MEIO da cadeia, e não no fim: a resposta continua
  // saindo de `withMarcadoresDoContato`, a última etapa que as cercas do quadro …
  const leadsComTarefas = await withTarefas(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComScore.leads,
  );
  if (leadsComTarefas.error) {
    return fail("internal_error", leadsComTarefas.error, 500, { requestId });
  }

  // Os anexos dos campos `file` (#2829) entram ANTES da conversa e dos
  // marcadores, que seguem sendo a última etapa vigiada pelas cercas do quadro …
  const leadsComAnexos = await withAnexos(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComTarefas.leads,
    camposDeArquivoDoNegocio((pipeline as Pipeline).settings),
  );
  if (leadsComAnexos.error) {
    return fail("internal_error", leadsComAnexos.error, 500, { requestId });
  }

  // O AVISO de recorte (#4321) soma TODAS as leituras do quadro que provam o
  // próprio fim: os negócios, as tarefas e os anexos.
  const truncado = leituraDosLeads.truncado || leadsComTarefas.truncado || leadsComAnexos.truncado;

  const leadsComConversa = await withConversations(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComAnexos.leads,
  );
  if (leadsComConversa.error) {
    return fail("internal_error", leadsComConversa.error, 500, { requestId });
  }

  const leadsComMarcadores = await withMarcadoresDoContato(
    supabase,
    (pipeline as Pipeline).organization_id,
    leadsComConversa.leads,
  );
  if (leadsComMarcadores.error) {
    return fail("internal_error", leadsComMarcadores.error, 500, { requestId });
  }

  const board: BoardData = {
    pipeline: pipeline as Pipeline,
    stages: (stages ?? []) as Stage[],
    leads: leadsComMarcadores.leads.map(
      (lead) =>
        ocultarProvaMetaNaResposta(lead as unknown as Record<string, unknown>) as unknown as Lead,
    ),
    // O AVISO anda com o corpo (#4321): quando a leitura não conseguiu provar o
    // fim, quem desenha o quadro precisa saber que está vendo um recorte — o …
    ...(truncado ? { truncado: true as const } : {}),
  };

  return ok(board, {
    requestId,
    headers: truncado ? { "X-Quadro-Truncado": "1" } : undefined,
  });
}
