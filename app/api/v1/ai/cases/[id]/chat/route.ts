/**
 * GET/POST /api/v1/ai/cases/:id/chat — the team's internal consultation with the AI
 * that OPENED the case (migration 0281).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { replyAboutCase } from "@/lib/agent-engine/agent/conversa-do-caso";
import {
  buildDataBlock,
  buildSystemPrompt,
  neutralPersona,
} from "@/lib/agent-engine/agent/case-conversation/contexto";
import {
  snapshotUtterances,
  readCase,
  readCaseConversation,
  readTeamDecisions,
  readCaseEvents,
  readCustomerServiceMemory,
} from "@/lib/agent-engine/agent/case-conversation/leitura";
import {
  poolReader,
  resolvePersona,
  type ConversationPersona,
} from "@/lib/agent-engine/agent/case-conversation/persona";
import { organizationFacts } from "@/lib/agent-engine/agent/fatos-da-organizacao";
import { loadOrgMemory, renderOrgMemory } from "@/lib/agent-engine/agent/org-memory";
import { requestTurnDeps } from "@/lib/agent-engine/agent/request-deps";
import {
  LlmNotConfiguredError,
  resolveOrgLlmConfig,
  type LlmEdgeConfig,
} from "@/lib/agent-engine/edge/llm/credentials";
import {
  DEFAULT_SEARCH_THRESHOLD,
  searchKnowledge,
  resolveAgentKnowledgeCollection,
  type SearchHit,
} from "@/lib/ai/knowledge/busca";
import type { Citation } from "@/lib/ai/citations/types";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { parseServiceBoundary, assertCurrentServiceBoundary } from "@/lib/customer-service/fronteira";
import { readCurrentServiceBoundary } from "@/lib/customer-service/fronteira-server";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { caseConversationReason } from "@/lib/ai/case-conversation/motivo";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { contactName } from "@/lib/contacts/rotulo-do-contato";
import { visibleCaseConversations } from "@/lib/escalation/chamados";
import { translate } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Ctx = {
  params: Promise<{ id: string }>;
  /** Test seam (F3): injects knowledge-base resolvers without relying on a module mock. */
  citacoes?: { resolverAcervo?: typeof resolveAgentKnowledgeCollection; buscar?: typeof searchKnowledge };
};

/** Per-PERSON limit. Each question is a paid call — the cost is external. */
const USER_LIMIT = 12;
/**
 * Per-ORGANIZATION limit, and this is not excessive caution: "12 per person" with 20 people
 * means 240 calls per minute against the self-hoster's API key.
 */
const ORGANIZATION_LIMIT = 60;
const WINDOW_SECONDS = 60;
/**
 * Per-CASE limit, counted in the DATABASE — the only one that survives multiple processes
 * and Redis being unavailable.
 */
const CASE_LIMIT_PER_24H = 120;

const MAX_MESSAGES = 200;

const postBodySchema = z
  .object({
    turn_id: z.string().uuid(),
    // The 1000-character cap is a COST limit, not a style choice: this is a question, not a
    // document. The 3-character minimum prevents an accidental click from wasting a call.
    pergunta: z.string().trim().min(3).max(1000),
  })
  .strict();

const getQuerySchema = z.object({ antes: z.string().datetime().optional() }).strict();

const CHAT_COLUMNS =
  "id, turn_id, author_kind, author_user_id, body, error_code, agent_id, service_stale, redacted_at, created_at";

interface RouteContext {
  requestId: string;
  orgId: string;
  userId: string;
  t: (text: string) => string;
  caseId: string;
  db: Awaited<ReturnType<typeof createClient>>;
}

/**
 * The UI offers the action when POST COULD reach the model — and the SAME resolver
 * answers that question as `runModelCall` calls before proceeding …
 */
async function isAiConfiguredForOrg(
  pool: ReturnType<typeof getRequestPool>,
  llmCfg: LlmEdgeConfig,
  organizationId: string,
  persona: ConversationPersona,
  requestId: string,
): Promise<boolean | null> {
  try {
    await resolveOrgLlmConfig(
      pool,
      llmCfg,
      organizationId,
      persona.fonte === "agente_do_caso"
        ? { provider: persona.agente.provider, credentialId: persona.agente.credentialId }
        : undefined,
    );
    return true;
  } catch (error) {
    if (error instanceof LlmNotConfiguredError) return false;
    logger.warn("[conversa-do-caso] não deu para conferir a IA da organização — ia_configurada fica null", {
      requestId,
      organizationId,
      erro: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Authentication + visibility guard, shared by GET and POST. */
async function buildRouteContext(ctx: Ctx, requestId: string): Promise<{ response: Response } | RouteContext> {
  const authz = await requireRole("agent", { requestId, resource: "agent_cases" });
  if (!authz.ok) return { response: authz.response };
  const t = (text: string) => translate(text, authz.user.idioma);
  const { id: caseId } = await ctx.params;

  const db = await createClient();
  let visibleConversationIds: string[];
  try {
    visibleConversationIds = await visibleCaseConversations(db, authz.org.orgId, { caseId });
  } catch (error) {
    // A failure to read the visibility scope fails CLOSED: without knowing what
    // the person can see, the answer is not "show everything."
    logger.error("[conversa-do-caso] não consegui resolver a visibilidade", {
      requestId,
      organizationId: authz.org.orgId,
      erro: error instanceof Error ? error.message : String(error),
    });
    return {
      response: fail("unavailable", t("Couldn't open the case conversation right now."), 503, {
        requestId,
      }),
    };
  }
  // An empty set covers all THREE cases at once, intentionally:
  if (visibleConversationIds.length === 0) {
    return { response: fail("not_found", t("Case not found."), 404, { requestId }) };
  }

  return { requestId, orgId: authz.org.orgId, userId: authz.user.id, t, caseId, db };
}

/** The persona as of NOW, recalculated on every request (the column is historical). */
async function getCurrentPersona(
  pool: ReturnType<typeof getRequestPool>,
  orgId: string,
  agentId: string | null,
): Promise<ConversationPersona> {
  return resolvePersona(poolReader(pool, orgId), agentId);
}

function personaForUi(p: ConversationPersona): { fonte: string; nome: string | null; motivo: string | null } {
  return p.fonte === "agente_do_caso"
    ? { fonte: p.fonte, nome: p.nome, motivo: null }
    : { fonte: p.fonte, nome: null, motivo: p.motivo };
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const c = await buildRouteContext(ctx, requestId);
  if ("response" in c) return c.response;

  const query = getQuerySchema.safeParse(
    Object.fromEntries(new URL(req.url).searchParams.entries()),
  );
  if (!query.success) {
    return fail("validation_failed", c.t("Invalid filter."), 422, {
      requestId,
      details: query.error.flatten(),
    });
  }

  // Through the SESSION client: RLS runs again (defense in depth) and, more
  // importantly, the table policy is no longer merely decorative.
  let leitura = c.db
    .from("agent_case_chat_messages")
    .select(CHAT_COLUMNS)
    .eq("organization_id", c.orgId)
    .eq("case_id", c.caseId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true })
    .limit(MAX_MESSAGES);
  if (query.data.antes) leitura = leitura.lt("created_at", query.data.antes);
  const { data: messages, error } = await leitura;
  if (error) {
    return fail("unavailable", c.t("Couldn't open the case conversation right now."), 503, {
      requestId,
    });
  }

  // `caso_obsoleto` and the persona require `pg.Pool`. If it fails — database
  // restarting, connection limit, network — GET does NOT become a 503:
  let state: Record<string, unknown> = {
    caso_obsoleto: null,
    contato_bloqueado: null,
    contato_anonimizado: null,
    status: null,
    ia_configurada: null,
  };
  let persona: { fonte: string; nome: string | null; motivo: string | null } | null = null;
  try {
    const pool = getRequestPool();
    const caseRecord = await readCase(pool, c.orgId, c.caseId);
    if (caseRecord !== null) {
      const currentPersona = await getCurrentPersona(pool, c.orgId, caseRecord.agent_id);
      persona = personaForUi(currentPersona);
      const { rows: contactRows } = await pool.query<{ is_blocked: boolean; is_anonymized: boolean }>(
        `select is_blocked, is_anonymized from contacts where organization_id = $1 and id = $2`,
        [c.orgId, caseRecord.contact_id],
      );
      // Without usable AI, the UI does not offer the action: on a fresh
      // installation, a button that always fails is worse than no button and a message that …
      const aiConfigured = await isAiConfiguredForOrg(
        pool,
        requestTurnDeps().llmCfg,
        c.orgId,
        currentPersona,
        requestId,
      );
      state = {
        caso_obsoleto: await isCaseStale(pool, c.orgId, caseRecord.context_snapshot),
        contato_bloqueado: contactRows[0]?.is_blocked ?? null,
        contato_anonimizado: contactRows[0]?.is_anonymized ?? null,
        status: caseRecord.status,
        ia_configurada: aiConfigured,
      };
    }
  } catch (error) {
    logger.warn("[conversa-do-caso] estado do caso indisponível — o GET segue", {
      requestId,
      organizationId: c.orgId,
      erro: error instanceof Error ? error.message : String(error),
    });
  }

  return ok({ mensagens: messages ?? [], persona, estado: state }, { requestId });
}

/** `true`/`false` when known; `null` when unknown. */
async function isCaseStale(
  pool: ReturnType<typeof getRequestPool>,
  orgId: string,
  snapshot: Record<string, unknown> | null,
): Promise<boolean | null> {
  const fronteira = parseServiceBoundary(snapshot?.service_boundary);
  if (fronteira === null) return null;
  try {
    assertCurrentServiceBoundary(
      fronteira,
      await readCurrentServiceBoundary(pool, orgId, fronteira.conversation_id),
    );
    return false;
  } catch {
    // `StaleServiceBoundaryError` does NOT break chat — it becomes a flag. The
    // service changed; the conversation remains valid for reading.
    return true;
  }
}

/** How many knowledge-base excerpts the UI can show — the same cap as F1 (#1869). */
const CITATION_COUNT = 6;

/**
 * Part of F3 in #1869: searches the knowledge base and returns excerpts relevant to
 * the QUESTION.
 */
async function fetchCitations(
  supabase: Awaited<ReturnType<typeof createClient>>,
  orgId: string,
  agentId: string | null,
  question: string,
  deps: { resolverAcervo?: typeof resolveAgentKnowledgeCollection; buscar?: typeof searchKnowledge } = {},
): Promise<Citation[]> {
  if (agentId === null) return [];
  const resolver = deps.resolverAcervo ?? resolveAgentKnowledgeCollection;
  const searchFn = deps.buscar ?? searchKnowledge;
  const sourceIds = await resolver(supabase, orgId, agentId);
  if (sourceIds.length === 0) return [];
  const result = await searchFn(supabase, {
    organizationId: orgId,
    knowledgeSourceIds: sourceIds,
    pergunta: question,
    topK: CITATION_COUNT,
    limiar: DEFAULT_SEARCH_THRESHOLD,
  });
  return result.trechos.map(toCitation);
}

/** Knowledge-base excerpt → `Citation` that `CitationsPanel` already knows how to render. */
function toCitation(t: SearchHit): Citation {
  return {
    chunk_id: t.chunk_id,
    knowledge_source_id: t.knowledge_source_id,
    // `source_name` is the material's name; it becomes the anchor shown in the panel.
    source_anchor: t.source_name ?? null,
    score: t.similarity,
    snippet: t.content.slice(0, 200),
  };
}

export async function POST(req: NextRequest, ctx: Ctx): Promise<Response> {
  // FIRST step in the handler, and order matters: without the support guard, a
  // platform admin in read-only impersonation would spend the budget …
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const c = await buildRouteContext(ctx, requestId);
  if ("response" in c) return c.response;

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("invalid_request", c.t("Invalid body."), 400, { requestId });
  }
  const parsed = postBodySchema.safeParse(bruto);
  if (!parsed.success) {
    return fail("validation_failed", c.t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { turn_id: turnId, pergunta: question } = parsed.data;

  const userLimit = await checkRateLimit(`caso-chat:${c.userId}`, USER_LIMIT, WINDOW_SECONDS);
  const organizationLimit = await checkRateLimit(
    `caso-chat-org:${c.orgId}`,
    ORGANIZATION_LIMIT,
    WINDOW_SECONDS,
  );
  if (!userLimit.allowed || !organizationLimit.allowed) {
    return fail("rate_limited", c.t("Too many questions in a row. Try again in a minute."), 429, {
      requestId,
      headers: {
        "Retry-After": String(WINDOW_SECONDS),
        "X-RateLimit-Limit": String(userLimit.limit),
        "X-RateLimit-Remaining": String(Math.max(0, userLimit.limit - userLimit.count)),
      },
    });
  }

  let pool;
  try {
    pool = getRequestPool();
  } catch {
    return fail("unavailable", c.t("Case conversation unavailable (configuration)."), 503, {
      requestId,
    });
  }

  // IDs resolved from the DATABASE, never from the body (anti-pattern 10).
  const caseRecord = await readCase(pool, c.orgId, c.caseId);
  if (caseRecord === null || caseRecord.contact_id === null) {
    return fail("not_found", c.t("Case not found."), 404, { requestId });
  }
  const contactId = caseRecord.contact_id;

  const { rows: contactRows } = await pool.query<{ is_blocked: boolean; is_anonymized: boolean }>(
    `select is_blocked, is_anonymized from contacts where organization_id = $1 and id = $2`,
    [c.orgId, contactId],
  );
  if (contactRows[0]?.is_anonymized === true) {
    // WITHOUT writing a row and WITHOUT calling the model: answering about an
    // anonymized contact would reconstruct in a prompt what the cascade just erased.
    return fail(
      "reply_context_unavailable",
      c.t(
        "This contact was anonymized at their request. The AI doesn't answer about cases with an anonymized contact.",
      ),
      422,
      { requestId },
    );
  }
  const isBlocked = contactRows[0]?.is_blocked === true;

  // The PER-CASE LIMIT, counted in the database — see the constant.
  const { rows: countRows } = await pool.query<{ n: string }>(
    `select count(*)::text as n from agent_case_chat_messages
      where organization_id = $1 and case_id = $2 and author_kind = 'human'
        and created_at > now() - interval '1 day'`,
    [c.orgId, c.caseId],
  );
  if (Number(countRows[0]?.n ?? 0) >= CASE_LIMIT_PER_24H) {
    return fail("rate_limited", c.t("This case has already received too many questions today."), 429, {
      requestId,
      headers: { "Retry-After": "3600" },
    });
  }

  // A model failure leaves a TRACE instead of silence. And the unique constraint provides
  // idempotency:
  let replay = false;
  try {
    await pool.query(
      `insert into agent_case_chat_messages
         (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind,
          author_user_id, body)
       values ($1, $2, $3, $4, $5, 'human', $6, $7)`,
      [c.orgId, c.caseId, caseRecord.conversation_id, contactId, turnId, c.userId, question],
    );
  } catch (error) {
    if ((error as { code?: string }).code !== "23505") throw error;
    replay = true;
  }
  if (replay) {
    const { rows } = await pool.query(
      `select ${CHAT_COLUMNS} from agent_case_chat_messages
        where organization_id = $1 and case_id = $2 and turn_id = $3
        order by created_at asc, id asc`,
      [c.orgId, c.caseId, turnId],
    );
    // No `citacoes`: consumers of this POST treat the field as optional
    // (`useAskCase`), because `apiClient` retries the POST on 429/503 with the …
    return ok({ turno: rows, replay: true }, { requestId });
  }

  const deps = requestTurnDeps();
  const { fuso: timezone, idioma } = await organizationFacts(pool, c.orgId, deps.log);
  const persona = await getCurrentPersona(pool, c.orgId, caseRecord.agent_id);
  const fronteira = parseServiceBoundary(caseRecord.context_snapshot?.service_boundary);
  const obsoleto = await isCaseStale(pool, c.orgId, caseRecord.context_snapshot);
  const messageWindow =
    persona.fonte === "agente_do_caso" ? persona.agente.historyMessageWindow : 20;

  const [events, conversation, memory, decisions, orgMemory, rawHistory] = await Promise.all([
    readCaseEvents(pool, c.orgId, c.caseId),
    readCaseConversation(pool, c.orgId, {
      conversationId: caseRecord.conversation_id,
      serviceRevision: fronteira?.service_revision ?? null,
      abertoEm: caseRecord.opened_at,
      limite: messageWindow,
      verImagens: persona.fonte === "agente_do_caso" ? (persona.agente.imageVisionEnabled ?? true) : true,
    }),
    readCustomerServiceMemory(pool, c.orgId, contactId, caseRecord.conversation_id),
    readTeamDecisions(createAdminClient(), c.orgId, caseRecord.conversation_id),
    loadOrgMemory(pool, c.orgId),
    pool.query<{ author_kind: "human" | "ai"; body: string | null }>(
      `select author_kind, body from agent_case_chat_messages
        where organization_id = $1 and case_id = $2 and body is not null and turn_id <> $3
        order by created_at asc, id asc limit 20`,
      [c.orgId, c.caseId, turnId],
    ),
  ]);

  const { rows: contactRowsByName } = await pool.query<{ display_name: string | null; name: string | null }>(
    `select display_name, name from contacts where organization_id = $1 and id = $2`,
    [c.orgId, contactId],
  );
  // FIRST name only — the data block contains neither phone nor email.
  const firstName =
    (contactName(contactRowsByName[0] ?? null) ?? "o cliente").trim().split(/\s+/)[0] ?? "o cliente";

  const dataBlock = buildDataBlock({
    fuso: timezone,
    caso: {
      titulo: caseRecord.title,
      tipo: caseRecord.kind ?? "outro",
      estado: caseRecord.status,
      resumo: caseRecord.summary,
      bloqueio: caseRecord.blocker,
      abertoEm: caseRecord.opened_at,
    },
    primeiroNomeDoContato: firstName,
    contatoBloqueado: isBlocked,
    casoObsoleto: obsoleto === true,
    eventos: events,
    decisoesDaEquipe: decisions,
    memoria: memory,
    origemDoCaso: snapshotUtterances(caseRecord.context_snapshot, caseRecord.opened_at),
    depoisDaAbertura: conversation.depois,
  });
  const system = buildSystemPrompt({
    persona: persona.fonte === "agente_do_caso" ? persona.agente.systemPrompt : neutralPersona(idioma),
    memoriaDaOrganizacao: renderOrgMemory(orgMemory) || null,
    idioma,
  });

  let errorCode: string | null = null;
  let response: Awaited<ReturnType<typeof replyAboutCase>> | null = null;
  let motivo: ReturnType<typeof caseConversationReason> | null = null;
  try {
    response = await replyAboutCase(
      pool,
      deps.llmCfg,
      {
        tenantId: c.orgId,
        contactId,
        system,
        blocoDeDados: dataBlock,
        historico: rawHistory.rows.map((r) => ({
          author_kind: r.author_kind,
          body: r.body ?? "",
        })),
        pergunta: question,
        persona,
      },
      { registry: deps.registry, log: deps.log },
    );
  } catch (error) {
    motivo = caseConversationReason(error);
    errorCode = motivo.codigo;
    // This `catch` is NOT anonymous: the three configuration errors happen
    // BEFORE `runModelCall`'s `try` and do not create a row in `llm_calls` — without …
    logger.error("[conversa-do-caso] o modelo não respondeu", {
      requestId,
      organizationId: c.orgId,
      caseId: c.caseId,
      motivo: errorCode,
      erro: error instanceof Error ? error.message : String(error),
    });
  }

  await pool.query(
    `insert into agent_case_chat_messages
       (organization_id, case_id, conversation_id, contact_id, turn_id, author_kind,
        body, error_code, agent_id, llm_call_id, service_stale)
     values ($1, $2, $3, $4, $5, 'ai', $6, $7, $8, $9, $10)
     on conflict do nothing`,
    [
      c.orgId,
      c.caseId,
      caseRecord.conversation_id,
      contactId,
      turnId,
      response?.texto ?? null,
      errorCode,
      response?.agentId ?? null,
      response?.callId ?? null,
      obsoleto === true,
    ],
  );

  // WITHOUT the question and WITHOUT the answer in metadata: `api_audit_log` is append-only,
  // with no UPDATE or DELETE for any role — what goes in cannot be removed through …
  void audit({
    action: "ai.case_chat_asked",
    actorUserId: c.userId,
    organizationId: c.orgId,
    resourceType: "agent_case",
    resourceId: c.caseId,
    requestId,
    metadata: {
      turn_id: turnId,
      llm_call_id: response?.callId ?? null,
      persona: persona.fonte,
      persona_motivo: persona.fonte === "padrao_da_organizacao" ? persona.motivo : null,
      service_stale: obsoleto === true,
      respondeu: errorCode === null,
      error_code: errorCode,
    },
  });

  // Search happens AFTER the model: its results go to the UI, not the prompt.
  // Search happens ONLY if a response was produced (resposta != null).
  let citations: Citation[] = [];
  if (response !== null) {
    try {
      citations = await fetchCitations(c.db, c.orgId, caseRecord.agent_id, question, ctx.citacoes);
    } catch (error) {
      logger.warn("[conversa-do-caso] o acervo não foi consultado — a resposta sai sem citação", {
        requestId,
        organizationId: c.orgId,
        erro: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (motivo !== null) {
    // The row STAYS recorded and the route returns 422 — both are intentional:
    // the status serves monitoring, and the row serves whoever opens the case later.
    return fail(motivo.codigo, c.t(motivo.texto), 422, { requestId });
  }

  return ok(
    {
      turn_id: turnId,
      resposta: response?.texto ?? "",
      persona: personaForUi(persona),
      service_stale: obsoleto === true,
      contato_bloqueado: isBlocked,
      // F3 (#1869): knowledge-base excerpts relevant to the question — not what the
      // model read, since it did not receive them.
      citacoes: citations,
    },
    { requestId },
  );
}
