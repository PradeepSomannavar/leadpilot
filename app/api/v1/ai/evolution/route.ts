/** GET /api/v1/ai/evolution — o Painel de Evolução da IA (Fase 4 do Harness). */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { aggregateEvolution, type EvolutionInput } from "@/lib/ai/evolution/aggregate";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_RANGE_DAYS = 90;
const ROW_CAP = 50_000;

const querySchema = z.object({
  from: z.string().regex(DAY_RE).optional(),
  to: z.string().regex(DAY_RE).optional(),
});

function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function endOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999));
}
function parseDayUtc(s: string): Date {
  return new Date(`${s}T00:00:00.000Z`);
}

function resolveRange(qs: { from?: string; to?: string }): { from: Date; to: Date } {
  const now = new Date();
  const to = qs.to ? parseDayUtc(qs.to) : startOfUtcDay(now);
  let from = qs.from ? parseDayUtc(qs.from) : startOfUtcDay(new Date(now.getTime() - 29 * 86_400_000));
  const diffDays = Math.round((to.getTime() - from.getTime()) / 86_400_000);
  if (diffDays > MAX_RANGE_DAYS - 1) from = new Date(to.getTime() - (MAX_RANGE_DAYS - 1) * 86_400_000);
  if (from.getTime() > to.getTime()) from = to;
  return { from: startOfUtcDay(from), to: startOfUtcDay(to) };
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();

  const authz = await requireRole("manager", { requestId, resource: "ai_evolution" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const parsed = querySchema.safeParse(Object.fromEntries(req.nextUrl.searchParams.entries()));
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid filters."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const range = resolveRange(parsed.data);
  const fromIso = range.from.toISOString();
  const toIso = endOfUtcDay(range.to).toISOString();
  const supabase = await createClient();

  /**
   * Uma fonte fora do ar não pode apagar o painel inteiro: o bloco dela aparece
   * zerado e os outros continuam contando a história.
   */
  function fonteFalhou(tabela: string, error: { message: string }): void {
    console.warn(`[ai-evolution] leitura de ${tabela} falhou`, {
      requestId,
      table: tabela,
      error: error.message,
    });
  }

  /** Base de TODA leitura: a org do JWT e a MESMA janela que vai em `input.range`. */
  function janela(tabela: string, colunas: string, colunaData: string, apenasContagem = false) {
    return supabase
      .from(tabela)
      .select(colunas, apenasContagem ? { count: "exact", head: true } : undefined)
      .eq("organization_id", orgId)
      .gte(colunaData, fromIso)
      .lte(colunaData, toIso);
  }

  async function ler<T>(tabela: string, colunas: string, colunaData: string): Promise<T[]> {
    // `order` antes do `limit`: sem ele, QUAIS linhas voltam ao bater o teto é
    // indefinido — as séries diárias viram amostra arbitrária e o custo …
    const { data, error } = await janela(tabela, colunas, colunaData)
      .order(colunaData, { ascending: true })
      .limit(ROW_CAP);
    if (error) {
      fonteFalhou(tabela, error);
      return [];
    }
    const rows = (data ?? []) as T[];
    // Teto batido: o painel está mostrando um RECORTE, não o período.
    if (rows.length === ROW_CAP) {
      fonteFalhou(tabela, { message: `row cap of ${ROW_CAP} reached — period truncated` });
    }
    return rows;
  }

  /**
   * Contagem sem trazer linha: `head: true` devolve só o `count`. Contar o tamanho
   * da página daria o teto de `ROW_CAP` como resposta — uma taxa distorcida.
   */
  async function contar(tabela: string, colunaData: string, extraEq: [string, string]): Promise<number> {
    const { count, error } = await janela(tabela, "id", colunaData, true).eq(extraEq[0], extraEq[1]);
    if (error) {
      fonteFalhou(tabela, error);
      return 0;
    }
    return count ?? 0;
  }

  const [
    memoryEntries,
    proposalsApplied,
    skillInstalls,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    llmCalls,
    inboundCount,
    handoffInbox,
    handoffEvents,
    stages,
  ] = await Promise.all([
    ler<{ created_at: string; title: string }>("org_memory_entries", "created_at, title", "created_at"),
    // `applied_at` é nulo enquanto a proposta não foi aplicada, e `NULL` não
    // satisfaz `gte`/`lte` — a própria janela já deixa só as aplicadas de fora.
    ler<{ applied_at: string; type: string; content: string }>(
      "flywheel_distiller_proposals",
      "applied_at, type, content",
      "applied_at",
    ),
    // Skills instaladas no período: os ponteiros da PRÓPRIA org (o catálogo de
    // plataforma tem `organization_id` nulo e não é instalação do tenant — o …
    ler<{ updated_at: string; name: string }>("skill_pointers", "updated_at, name", "updated_at"),
    ler<{ created_at: string; skill_name: string }>("skill_activations", "created_at, skill_name", "created_at"),
    // `router_id` vai junto: nulo é o turno de um número SEM roteador (#4340),
    // que `aggregateEvolution` deixa fora de todas as contas.
    ler<{ created_at: string; outcome: string; intent_name: string | null; router_id: string | null }>(
      "ai_router_decisions",
      "created_at, outcome, intent_name, router_id",
      "created_at",
    ),
    ler<{ created_at: string; hits: number; top_score: number | null; threshold: number; author_kind: string }>(
      "knowledge_searches",
      "created_at, hits, top_score, threshold, author_kind",
      "created_at",
    ),
    ler<{ created_at: string; to_stage: string }>("lead_state_transitions", "created_at, to_stage", "created_at"),
    ler<{ cost_cents: number | null }>("llm_calls", "cost_cents", "created_at"),
    contar("messages", "created_at", ["direction", "inbound"]),
    // ⚠️ DUAS FONTES DE HANDOFF, DE PROPÓSITO — não "simplifique" para uma.
    contar("agent_inbox_items", "created_at", ["kind", "handoff"]),
    contar("event_log", "created_at", ["event_type", "ai.handoff_triggered"]),
    // Mapeamento declarado do funil: quais passos do agente cada pipeline recebe.
    // Sem janela de data — é o estado ATUAL do funil, não um evento do período.
    supabase
      .from("crm_stages")
      .select("agent_stage_hint, crm_pipelines!inner(name)")
      .eq("organization_id", orgId)
      .eq("crm_pipelines.organization_id", orgId)
      .eq("is_archived", false)
      .limit(ROW_CAP),
  ]);

  if (stages.error) fonteFalhou("crm_stages", stages.error);

  const porPipeline = new Map<string, Array<string | null>>();
  for (const r of (stages.data ?? []) as Array<{
    agent_stage_hint: string | null;
    crm_pipelines: { name: string } | { name: string }[];
  }>) {
    const p = Array.isArray(r.crm_pipelines) ? r.crm_pipelines[0] : r.crm_pipelines;
    if (!p) continue;
    const lista = porPipeline.get(p.name) ?? [];
    lista.push(r.agent_stage_hint);
    porPipeline.set(p.name, lista);
  }

  const input: EvolutionInput = {
    range,
    memoryEntries,
    proposalsApplied,
    skillInstalls,
    skillActivations,
    routerDecisions,
    knowledgeSearches,
    stageTransitions,
    // ⚠️ COERÇÃO OBRIGATÓRIA. `cost_cents` é `numeric`, e o agregador repassa este
    // total sem tocar nele.
    costCents: llmCalls.reduce((acc, c) => acc + Number(c.cost_cents ?? 0), 0),
    inboundCount,
    handoffCount: handoffInbox + handoffEvents,
    pipelines: [...porPipeline.entries()].map(([name, hints]) => ({ name, hints })),
  };

  return ok(aggregateEvolution(input), { requestId });
}
