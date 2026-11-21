/** GET /api/v1/ai/agents/:id/runs (manager+) — as execuções DESTE agente. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { runsListQuerySchema } from "@/lib/ai/agents/validation";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CALL_COLUMNS =
  "id, organization_id, agent_id, contact_id, purpose, status, error_code, error_message, " +
  "input_tokens, output_tokens, cost_cents, latency_ms, created_at, preview_run_id";

/**
 * O vocabulário de `llm_calls.status` ('ok' | 'erro') traduzido para o que a
 * tela desenha (`STATUS_VARIANT` em RunsTable:
 */
const STATUS_DO_BANCO_PARA_A_TELA: Record<string, string> = {
  ok: "completed",
  erro: "failed",
};
/** A tradução inversa, para o filtro `?status=` continuar valendo. */
const STATUS_DA_TELA_PARA_O_BANCO: Record<string, string> = {
  completed: "ok",
  failed: "erro",
};

interface LlmCallRow {
  id: string;
  organization_id: string;
  agent_id: string | null;
  contact_id: string | null;
  purpose: string | null;
  status: string | null;
  error_code: string | null;
  error_message: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_cents: number | null;
  latency_ms: number | null;
  created_at: string;
  /**
   * O run de prévia que causou esta chamada (#4426) — `null` em toda execução
   * real. É por ele que a linha do teste encontra a pergunta e a resposta.
   */
  preview_run_id: string | null;
}

/** O que o run de PRÉVIA guarda (#4426) e a linha de teste passa a mostrar. */
export interface ConteudoDoTeste {
  input_text: string | null;
  output_text: string | null;
  /**
   * As AÇÕES que o teste propôs (`ai_agent_runs.tool_calls`, escrito pelo POST
   * `/test`).
   */
  tool_calls: unknown;
}

type ClienteDeSessao = Awaited<ReturnType<typeof createClient>>;

/**
 * Busca, para as linhas de TESTE desta página, o que o run de prévia guardou:
 * a pergunta, a resposta e as ações propostas.
 */
async function textosDoTeste(
  supabase: ClienteDeSessao,
  chamadas: readonly LlmCallRow[],
  requestId: string,
): Promise<Map<string, ConteudoDoTeste>> {
  const mapa = new Map<string, ConteudoDoTeste>();
  const ids = Array.from(
    new Set(
      chamadas
        .filter((c) => c.purpose === "agent_preview" && c.contact_id === null)
        .map((c) => c.preview_run_id)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  );
  if (ids.length === 0) return mapa;

  const { data, error } = await supabase
    .from("ai_agent_runs")
    .select("id, input_text, output_text, tool_calls")
    .in("id", ids);

  if (error) {
    logger.warn("[ai.runs] texto do teste não lido (a lista segue sem ele)", {
      request_id: requestId,
      runs: ids.length,
      error: error.message,
    });
    return mapa;
  }

  for (const linha of (data ?? []) as Array<{ id: string } & ConteudoDoTeste>) {
    mapa.set(linha.id, {
      input_text: linha.input_text,
      output_text: linha.output_text,
      tool_calls: linha.tool_calls,
    });
  }
  return mapa;
}

/**
 * `llm_calls` → o shape que a tela já consome. Exportada para o teste medir o
 * mapeamento sem precisar de banco (`tests/unit/aba-de-execucoes-le-o-motor-vivo`).
 */
export function paraLinhaDeExecucao(
  c: LlmCallRow,
  texto: ConteudoDoTeste | null = null,
): Record<string, unknown> {
  return {
    id: c.id,
    organization_id: c.organization_id,
    agent_id: c.agent_id,
    // `llm_calls` não guarda a VERSÃO do agente. Null e não "" — a tela
    // distingue ausência de vazio, e "" seria afirmar uma versão sem nome.
    agent_version_id: null,
    conversation_id: null,
    contact_id: c.contact_id,
    channel_session_id: null,
    inbound_message_id: null,
    outbound_message_id: null,
    status: STATUS_DO_BANCO_PARA_A_TELA[c.status ?? ""] ?? (c.status ?? "completed"),
    abort_reason: null,
    error_code: c.error_code,
    error_message: c.error_message,
    tokens_in: c.input_tokens,
    tokens_out: c.output_tokens,
    cost_cents: c.cost_cents,
    latency_ms: c.latency_ms,
    // Nenhum dos três existe em `llm_calls`. Ver o cabeçalho: null é honesto,
    // zero seria uma afirmação falsa sobre o turno.
    steps_count: null,
    // #4426: a linha de TESTE recebe as ações que a prévia propôs — elas já
    // estão gravadas em `ai_agent_runs.tool_calls` (é o que o drawer desenha no …
    tool_calls: texto?.tool_calls ?? null,
    // `agent_preview` NÃO quer dizer teste: o rascunho do modo assistido
    // (`reply-drafts.ts`, `kind:
    is_dry_run: c.purpose === "agent_preview" && c.contact_id === null,
    // #4426: o conteúdo do teste, quando a linha é de teste. `null` em toda
    // execução real — e não `""`, que a tela desenharia como caixa vazia.
    input_text: texto?.input_text ?? null,
    output_text: texto?.output_text ?? null,
    started_at: c.created_at,
    completed_at: c.created_at,
    created_at: c.created_at,
  };
}

type Ctx = { params: Promise<{ id: string }> };

interface CursorPayload {
  started_at: string;
  id: string;
}

function encodeCursor(p: CursorPayload): string {
  return Buffer.from(JSON.stringify(p), "utf8").toString("base64url");
}

function decodeCursor(raw: string): CursorPayload | null {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const p = JSON.parse(json) as CursorPayload;
    if (typeof p.id !== "string" || typeof p.started_at !== "string") return null;
    return p;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest, ctx: Ctx): Promise<Response> {
  const requestId = randomUUID();
  const { id } = await ctx.params;
  if (!UUID_RX.test(id)) return fail("invalid_request", "invalid id.", 400, { requestId });

  const authz = await requireRole("manager", { requestId, resource: "ai_agents" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const { org: activeOrg } = authz;

  const sp = req.nextUrl.searchParams;
  const parsed = runsListQuerySchema.safeParse({
    cursor: sp.get("cursor") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    status: sp.get("status") ?? undefined,
  });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const q = parsed.data;

  const supabase = await createClient();
  let query = supabase
    .from("llm_calls")
    .select(CALL_COLUMNS)
    // `organization_id` explícito mesmo com RLS: é a convenção do repo e o que
    // sobrevive a alguém trocar o client por um admin um dia.
    .eq("organization_id", activeOrg.orgId)
    .eq("agent_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.status) {
    query = query.eq("status", STATUS_DA_TELA_PARA_O_BANCO[q.status] ?? q.status);
  }

  if (q.cursor) {
    const c = decodeCursor(q.cursor);
    if (!c) return fail("invalid_request", t("invalid cursor."), 400, { requestId });
    // Tuple-aware seek: created_at < c.started_at OR (=, id < c.id).
    query = query.or(
      `created_at.lt.${c.started_at},and(created_at.eq.${c.started_at},id.lt.${c.id})`,
    );
  }

  const { data, error } = await query;
  if (error) return fail("internal_error", t("Error listing runs."), 500, { requestId });

  const chamadas = (data ?? []) as unknown as LlmCallRow[];
  // #4426: as linhas de TESTE levam a pergunta e a resposta; as reais ficam sem
  // texto (o mapa só tem as prévias desta página).
  const textos = await textosDoTeste(supabase, chamadas, requestId);
  const rows = chamadas.map((c) =>
    paraLinhaDeExecucao(c, (c.preview_run_id && textos.get(c.preview_run_id)) || null),
  );
  const hasMore = rows.length > q.limit;
  const slice = hasMore ? rows.slice(0, q.limit) : rows;
  const last = slice[slice.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({ started_at: last.started_at as string, id: last.id as string })
      : null;

  return ok(slice, {
    requestId,
    meta: { cursor: nextCursor, has_more: hasMore },
  });
}
