import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { MissingEmbeddingKeyError } from "@/lib/ai/embed";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import {
  KNOWLEDGE_SEARCH_AUTHOR_KINDS,
  DEFAULT_SEARCH_THRESHOLD,
  searchKnowledge,
  resolveAgentKnowledgeCollection,
} from "@/lib/ai/knowledge/search";
import { translate } from "@/lib/i18n/dicionario";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

/** "Ask the library" — the OPERATOR's surface over the SAME search the AI does. */

const DEFAULT_COUNT = 6;
const MAX_COUNT = 10;

/**
 * Each question spends a paid embedding on the self-hoster's key. Same pattern
 * as the case's conversation (`ai/cases/[id]/chat`):
 */
const CEILING_PER_USER = 12;
const CEILING_PER_ORG = 60;
const WINDOW_SECONDS = 60;

const searchBody = z.object({
  // `max` before spending an embedding: without it, a megabyte-sized text becomes
  // paid tokens in a single call.
  pergunta: z.string().trim().min(2).max(1000),
  agentId: z.string().uuid().nullish(),
  // Tolerant on purpose: out of range is trimmed, not refused (see `numero`).
  quantidade: z.unknown().optional(),
});

/** Converts the body without trusting any type — anything out of range becomes the default. */
function numero(v: unknown, padrao: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return padrao;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export async function POST(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  // The route MUTATES: F2 of #1869 writes the question to `knowledge_searches`.
  const support = await requireSupportWrite();
  if (support) return support;

  // The inbox's minimum role: an attendant reads conversations and reads the library.
  const authz = await requireRole("agent", { requestId, resource: "ai_knowledge" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => translate(text, authz.user.idioma);

  let bruto: unknown;
  try {
    bruto = await req.json();
  } catch {
    return fail("unprocessable", t("Invalid body."), 422, { requestId });
  }
  const parsed = searchBody.safeParse(bruto);
  if (!parsed.success) {
    return fail("unprocessable", t("Invalid body."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { pergunta: question } = parsed.data;

  const organizationId = authz.org.orgId;
  const perUser = await checkRateLimit(
    `acervo-busca:${authz.user.id}`,
    CEILING_PER_USER,
    WINDOW_SECONDS,
  );
  const perOrg = await checkRateLimit(
    `acervo-busca-org:${organizationId}`,
    CEILING_PER_ORG,
    WINDOW_SECONDS,
  );
  if (!perUser.allowed || !perOrg.allowed) {
    return fail("rate_limited", t("Too many questions in a row. Try again in a minute."), 429, {
      requestId,
      headers: {
        "Retry-After": String(WINDOW_SECONDS),
        "X-RateLimit-Limit": String(perUser.limit),
        "X-RateLimit-Remaining": String(Math.max(0, perUser.limit - perUser.count)),
      },
    });
  }

  const supabase = await createClient();
  const agentId = parsed.data.agentId ?? null;
  const count = numero(parsed.data.quantidade, DEFAULT_COUNT, 1, MAX_COUNT);

  try {
    let knowledgeSourceIds: string[];
    let limiar = DEFAULT_SEARCH_THRESHOLD;

    if (agentId) {
      // Agent scope: the same library and the SAME threshold the AI would use to answer.
      knowledgeSourceIds = await resolveAgentKnowledgeCollection(supabase, organizationId, agentId);
      const { data: agent } = await supabase
        .from("ai_agents")
        .select("config")
        .eq("id", agentId)
        .eq("organization_id", organizationId)
        .maybeSingle();
      const cfg = agent?.config as { rag_similarity_threshold?: unknown } | null;
      // The same range `agent-config.ts` accepts; outside it the turn uses the default.
      const stored = cfg?.rag_similarity_threshold;
      if (typeof stored === "number" && stored >= 0 && stored <= 1) {
        limiar = stored;
      }
    } else {
      // The whole organization's library — the library is the org's; the per-
      // assistant choice is the AGENT's, not the operator who is only asking.
      const { data: sources, error } = await supabase
        .from("ai_knowledge_sources")
        .select("id")
        .eq("organization_id", organizationId)
        .eq("is_active", true);
      if (error) {
        return fail("internal_error", t("Could not read the library."), 500, { requestId });
      }
      knowledgeSourceIds = (sources ?? []).map((f) => f.id as string);
    }

    if (knowledgeSourceIds.length === 0) {
      // An empty library is NOT "no results": it's the wrong library, or a brand-new one.
      // Saying "nothing found" here would lie and would sound like a defect.
      return ok(
        {
          trechos: [],
          melhorSimilaridade: null,
          motivo: t("This library doesn't have published material yet."),
          acervo: { fontes: 0, limiar },
        },
        { requestId },
      );
    }

    const result = await searchKnowledge(supabase, {
      organizationId,
      knowledgeSourceIds,
      pergunta: question,
      topK: count,
      limiar,
    });

    const empty = result.trechos.length === 0;
    const melhor = result.melhorSimilaridade;

    // Three different things arrive as "empty" and call for opposite answers.
    const motivo = empty
      ? melhor === null
        ? t("The knowledge base doesn't have that information.")
        : t("There's something similar in the library, but still below the threshold — try other words.")
      : null;

    // (function right below, outside the handler — it must never take down the search)
    void logHumanSearch(supabase, {
      organizationId,
      hits: result.trechos.length,
      topScore: melhor,
      threshold: limiar,
      fontes: knowledgeSourceIds,
      agentId: agentId ?? null,
      userId: authz.user.id,
    });

    return ok(
      {
        trechos: result.trechos,
        melhorSimilaridade: melhor,
        motivo,
        acervo: { fontes: knowledgeSourceIds.length, limiar },
      },
      { requestId },
    );
  } catch (e) {
    if (e instanceof MissingEmbeddingKeyError) {
      // The organization's state, not an accident: the screen says what to do.
      return fail(
        e.code,
        t(
          "This organization doesn't have an embedding key yet. Register an OpenAI or OpenRouter key in Credentials to query the library.",
        ),
        409,
        { requestId },
      );
    }
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[ai-knowledge-busca] falhou:", msg);
    return fail("internal_error", t("Could not query the library."), 500, { requestId });
  }
}

/** Writes the OPERATOR's question to `knowledge_searches` — F2 of #1869. */
async function logHumanSearch(
  supabase: Awaited<ReturnType<typeof createClient>>,
  p: {
    organizationId: string;
    hits: number;
    topScore: number | null;
    threshold: number;
    fontes: string[];
    agentId: string | null;
    userId: string;
  },
): Promise<void> {
  try {
    const { error } = await supabase.from("knowledge_searches").insert({
      organization_id: p.organizationId,
      hits: p.hits,
      top_score: p.topScore,
      threshold: p.threshold,
      knowledge_source_ids: p.fontes,
      // Stores the LIBRARY that was queried, not "who asked": with author_kind='human'
      // the pair reads "operator asked about assistant X's library".
      agent_id: p.agentId,
      author_kind: KNOWLEDGE_SEARCH_AUTHOR_KINDS[0],
      author_user_id: p.userId,
    });
    if (error) console.warn("[ai-knowledge-busca] telemetria não gravada:", error.message);
  } catch (err) {
    console.warn(
      "[ai-knowledge-busca] telemetria não gravada:",
      err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120),
    );
  }
}
