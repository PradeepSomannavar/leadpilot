/** GET /api/v1/ai/agents/:id/runs (manager+) — this agent's runs. */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { runsListQuerySchema } from "@/lib/ai/agents/validation";
import { translate } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

const UUID_RX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CALL_COLUMNS =
  "id, organization_id, agent_id, contact_id, purpose, status, error_code, error_message, " +
  "input_tokens, output_tokens, cost_cents, latency_ms, created_at, preview_run_id";

/**
 * The `llm_calls.status` vocabulary ('ok' | 'erro') translated to what the
 * screen renders (`STATUS_VARIANT` in RunsTable:
 */
const DATABASE_STATUS_TO_UI: Record<string, string> = {
  ok: "completed",
  erro: "failed",
};
/** The reverse mapping, so the `?status=` filter keeps working. */
const UI_STATUS_TO_DATABASE: Record<string, string> = {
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
 * The preview run that caused this call (#4426) — `null` for every real run.
 * It lets the test row find the question and answer.
   */
  preview_run_id: string | null;
}

/** What the PREVIEW run stores (#4426) and the test row displays. */
export interface ConteudoDoTeste {
  input_text: string | null;
  output_text: string | null;
  /**
   * The ACTIONS proposed by the test (`ai_agent_runs.tool_calls`, written by POST
   * `/test`).
   */
  tool_calls: unknown;
}

type SessionClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Fetches what the preview run stored for this page's TEST rows:
 * the question, answer, and proposed actions.
 */
async function testContentByRun(
  supabase: SessionClient,
  calls: readonly LlmCallRow[],
  requestId: string,
): Promise<Map<string, ConteudoDoTeste>> {
  const contentByRun = new Map<string, ConteudoDoTeste>();
  const ids = Array.from(
    new Set(
      calls
        .filter((c) => c.purpose === "agent_preview" && c.contact_id === null)
        .map((c) => c.preview_run_id)
        .filter((id): id is string => typeof id === "string" && id !== ""),
    ),
  );
  if (ids.length === 0) return contentByRun;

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
    return contentByRun;
  }

  for (const row of (data ?? []) as Array<{ id: string } & ConteudoDoTeste>) {
    contentByRun.set(row.id, {
      input_text: row.input_text,
      output_text: row.output_text,
      tool_calls: row.tool_calls,
    });
  }
  return contentByRun;
}

/**
 * `llm_calls` → the shape already consumed by the screen. Exported so the test can measure
 * the mapping without a database (`tests/unit/aba-de-execucoes-le-o-motor-vivo`).
 */
export function paraLinhaDeExecucao(
  c: LlmCallRow,
  testContent: ConteudoDoTeste | null = null,
): Record<string, unknown> {
  return {
    id: c.id,
    organization_id: c.organization_id,
    agent_id: c.agent_id,
    // `llm_calls` does not store the agent VERSION. Null, not "" — the screen
    // distinguishes absence from empty, and "" would claim an unnamed version.
    agent_version_id: null,
    conversation_id: null,
    contact_id: c.contact_id,
    channel_session_id: null,
    inbound_message_id: null,
    outbound_message_id: null,
    status: DATABASE_STATUS_TO_UI[c.status ?? ""] ?? (c.status ?? "completed"),
    abort_reason: null,
    error_code: c.error_code,
    error_message: c.error_message,
    tokens_in: c.input_tokens,
    tokens_out: c.output_tokens,
    cost_cents: c.cost_cents,
    latency_ms: c.latency_ms,
    // None of the three exist in `llm_calls`. See the header: null is honest;
    // zero would be a false claim about the turn.
    steps_count: null,
    // #4426: the TEST row gets the actions proposed by the preview — they are already
    // stored in `ai_agent_runs.tool_calls` (what the drawer renders in the …
    tool_calls: testContent?.tool_calls ?? null,
    // `agent_preview` does NOT mean test: the assisted-mode draft
    // (`reply-drafts.ts`, `kind:
    is_dry_run: c.purpose === "agent_preview" && c.contact_id === null,
    // #4426: test content when this is a test row. `null` for every real
    // run — not `""`, which the screen would render as an empty box.
    input_text: testContent?.input_text ?? null,
    output_text: testContent?.output_text ?? null,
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
  const t = (text: string) => translate(text, authz.user.idioma);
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
    // Explicit `organization_id` even with RLS: this is the repo convention and
    // survives someone switching the client to an admin one day.
    .eq("organization_id", activeOrg.orgId)
    .eq("agent_id", id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(q.limit + 1);

  if (q.status) {
    query = query.eq("status", UI_STATUS_TO_DATABASE[q.status] ?? q.status);
  }

  if (q.cursor) {
    const cursor = decodeCursor(q.cursor);
    if (!cursor) return fail("invalid_request", t("invalid cursor."), 400, { requestId });
    // Tuple-aware seek: created_at < c.started_at OR (=, id < c.id).
    query = query.or(
      `created_at.lt.${cursor.started_at},and(created_at.eq.${cursor.started_at},id.lt.${cursor.id})`,
    );
  }

  const { data, error } = await query;
  if (error) return fail("internal_error", t("Error listing runs."), 500, { requestId });

  const calls = (data ?? []) as unknown as LlmCallRow[];
  // #4426: TEST rows include the question and answer; real rows have no
  // text (the map contains only this page's previews).
  const testContent = await testContentByRun(supabase, calls, requestId);
  const rows = calls.map((call) =>
    paraLinhaDeExecucao(call, (call.preview_run_id && testContent.get(call.preview_run_id)) || null),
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
