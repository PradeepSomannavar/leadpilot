/** GET /api/v1/audit/export — CSV export of audit entries (up to 10k rows). */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { auditQuerySchema } from "@/lib/schemas/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { neutralizarFormula } from "@/lib/csv/neutralizar-formula";

export const dynamic = "force-dynamic";

/**
 * Page = `max_rows` (1000, `supabase/config.toml`): asking for more returns 1000
 * silently.
 */
const PAGE_SIZE = 1000;
const EXPORT_CAP = 10_000;

const COLUMNS =
  "id, created_at, actor_user_id, action, resource_type, resource_id, request_id, actor_ip, metadata";

interface AuditRow {
  id: string;
  created_at: string;
  actor_user_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  request_id: string | null;
  actor_ip: string | null;
  metadata: unknown;
}

const HEADER = [
  "id",
  "created_at",
  "actor_user_id",
  "action",
  "resource_type",
  "resource_id",
  "request_id",
  "actor_ip",
  "metadata",
];

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = neutralizarFormula(typeof v === "string" ? v : JSON.stringify(v));
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export async function GET(req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", {
    requestId,
    resource: "audit",
    allowPlatformAdmin: "leitura",
  });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { org: activeOrg } = authz;

  const params = Object.fromEntries(new URL(req.url).searchParams.entries());
  // Force a high limit for export, ignore caller's `limit`.
  const parsed = auditQuerySchema.safeParse({ ...params, limit: undefined });
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid query."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const q = parsed.data;

  const supabase = await createClient();

  const rows: AuditRow[] = [];
  let totalInWindow: number | null = null;
  let finished = false;
  for (let page = 0; rows.length < EXPORT_CAP && !finished; page++) {
    const start = rows.length;
    const lastRow = rows[start - 1];
    let query = supabase
      .from("api_audit_log")
      .select(COLUMNS, page === 0 ? { count: "exact" } : undefined)
      .eq("organization_id", activeOrg.orgId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false });

    if (q.actor_id) query = query.eq("actor_user_id", q.actor_id);
    if (q.action) query = query.ilike("action", `%${q.action}%`);
    if (q.resource_type) query = query.eq("resource_type", q.resource_type);
    if (q.from) query = query.gte("created_at", q.from);
    if (q.to) query = query.lte("created_at", q.to);

    // A new event at the top does not shift the next page. The continuation
    // starts from the last key read, with ID as a tiebreaker for the same date.
    if (lastRow) {
      query = query.or(
        `created_at.lt.${lastRow.created_at},and(created_at.eq.${lastRow.created_at},id.lt.${lastRow.id})`,
      );
    }

    // `range` closes the chain (triggers the request) — after it, only the `await`.
    // The last page requests only what is missing up to the cap:
    const batchSize = Math.min(PAGE_SIZE, EXPORT_CAP - start);
    query = query.range(0, batchSize - 1);

    const { data, error, count } = await query;
    if (error) return fail("internal_error", error.message, 500, { requestId });
    if (page === 0) totalInWindow = count;
    const batch = (data ?? []) as unknown as AuditRow[];
    rows.push(...batch);
    finished = batch.length === 0 || (totalInWindow !== null && rows.length >= totalInWindow);
  }

  const lines = [HEADER.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.created_at,
        row.actor_user_id,
        row.action,
        row.resource_type,
        row.resource_id,
        row.request_id,
        row.actor_ip,
        row.metadata,
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  const csv = lines.join("\n") + "\n";
  return comIdDaRequisicao(new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`,
      "X-Request-Id": requestId,
    },
  }), requestId);
}
