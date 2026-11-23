import { type NextRequest } from "next/server";
import { falhaDaEscritaDePlatformAdmin, requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import {
  normalizarModoDeOrcamento,
  type ModoDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { logger } from "@/lib/logger";
import { randomUUID } from "node:crypto";

// Types

export type HealthStatus = "ok" | "warning" | "critical";

export interface WahaSession {
  id: string;
  waha_session_name: string | null;
  status: string | null;
  last_status_change_at: string | null;
  updated_at: string | null;
}

export interface TenantHealthResponse {
  waha: {
    sessions: WahaSession[];
    overall_status: HealthStatus;
  };
  nuvemshop: {
    connected: boolean;
    expires_at: string | null;
    last_synced_at: string | null;
    days_until_expiry: number | null;
    status: HealthStatus;
  };
  ai: {
    /** US DOLLAR cents — `llm_calls.cost_cents` comes from `pricing.ts`, in USD. */
    consumed_cents: number;
    budget_cents: number | null;
    percent_used: number | null;
    /**
     * Is the limit enforced for this organization? `off` = no — the number
     * above is informational, not a limit.
     */
    enforcement_mode: ModoDeOrcamento;
    status: HealthStatus;
  };
  audit: {
    last_at: string | null;
    lag_seconds: number | null;
    status: HealthStatus;
  };
}

// Status computation

function wahaOverallStatus(sessions: WahaSession[]): HealthStatus {
  if (sessions.length === 0) return "warning";
  // `channel_sessions_status_check` only allows STARTING/SCAN_QR_CODE/WORKING/
  // STOPPED/FAILED. Comparing with nonexistent "CONNECTED" was a dead branch.
  const hasWorking = sessions.some((s) => s.status === "WORKING");
  const hasFailed = sessions.some(
    (s) => s.status === "FAILED" || s.status === "STOPPED",
  );
  if (hasFailed && !hasWorking) return "critical";
  if (!hasWorking) return "warning";
  return "ok";
}

interface NuvemshopClassification {
  /** Does the store count as connected in this state? */
  vinculada: boolean;
  /**
   * Health determined by the status itself. `null` = status alone is not enough;
   * token validity decides (only `healthy` uses this path).
   */
  saude: HealthStatus | null;
}

/** Classification for EVERY `tenant_integrations.status` value. */
export const NUVEMSHOP_CLASSIFICACAO: Record<string, NuvemshopClassification> = {
  connecting: { vinculada: false, saude: "warning" },
  healthy: { vinculada: true, saude: null },
  token_expired: { vinculada: true, saude: "critical" },
  scope_missing: { vinculada: true, saude: "critical" },
  disconnected: { vinculada: false, saude: "warning" },
  rate_limited: { vinculada: true, saude: "warning" },
  error: { vinculada: true, saude: "critical" },
};

// An unknown status is reported as NOT connected with `warning` severity.
const NUVEMSHOP_UNKNOWN: NuvemshopClassification = {
  vinculada: false,
  saude: "warning",
};

function classifyNuvemshop(status: string | null): NuvemshopClassification {
  if (status === null) return NUVEMSHOP_UNKNOWN;
  return NUVEMSHOP_CLASSIFICACAO[status] ?? NUVEMSHOP_UNKNOWN;
}

function nuvemshopOverallStatus(
  status: string | null,
  daysUntilExpiry: number | null,
): HealthStatus {
  const { saude: integrationHealth } = classifyNuvemshop(status);
  if (integrationHealth !== null) return integrationHealth;
  if (daysUntilExpiry !== null && daysUntilExpiry <= 0) return "critical";
  if (daysUntilExpiry !== null && daysUntilExpiry <= 7) return "warning";
  return "ok";
}

/** AI spend health depends on the MODE, not just the percentage. */
function aiOverallStatus(
  percentUsed: number | null,
  modo: ModoDeOrcamento,
): HealthStatus {
  if (percentUsed === null || modo === "off") return "ok";
  // Only the STOP mode can reach `critical`: in `avisar`, crossing the limit
  // costs money but does not interrupt customer service.
  if (percentUsed >= 100) return modo === "bloquear" ? "critical" : "warning";
  if (percentUsed >= 80) return "warning";
  return "ok";
}

function auditOverallStatus(lagSeconds: number | null): HealthStatus {
  if (lagSeconds === null) return "warning";
  if (lagSeconds > 600) return "critical"; // > 10 min
  if (lagSeconds > 120) return "warning";  // > 2 min
  return "ok";
}

// GET /api/v1/admin/tenants/[id]/health

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const requestId = randomUUID();
  const { id } = await params;

  let adminCtx: Awaited<ReturnType<typeof requirePlatformAdmin>>;
  try {
    adminCtx = await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err, requestId);
  }

  const admin = createAdminClient();

  // 5 parallel queries — service-role, intentional cross-tenant reads.
  // organization_id is resolved from path (trusted), never from body.
  const [wahaRes, nuvemshopRes, aiRes, gastoRes, auditRes] = await Promise.all([
    admin
      .from("channel_sessions")
      // `last_qr_at` does not exist in channel_sessions; the actual equivalent is
      // `last_status_change_at` (the last time the session changed state,
      // including transitions into SCAN_QR_CODE).
      .select("id, waha_session_name, status, last_status_change_at, updated_at")
      .eq("organization_id", id),

    admin
      .from("tenant_integrations")
      // Two previously assumed columns: `credentials` (expires_at is its own
      // table column, not a key inside jsonb) and `last_synced_at`
      // (the actual column is `last_sync_at`, without "ed").
      .select("id, status, expires_at, last_sync_at, updated_at")
      .eq("organization_id", id)
      .eq("provider", "nuvemshop")
      .limit(1),

    admin
      .from("ai_budgets")
      .select("current_month_consumed_cents, monthly_limit_cents, enforcement_mode")
      .eq("organization_id", id),

    // The SINGLE spend measure (migration 0159) — the SAME one the gate
    // consults before rejecting a call.
    admin.rpc("fn_gasto_de_ia_do_mes", { p_org: id }),

    admin
      .from("api_audit_log")
      .select("created_at")
      .eq("organization_id", id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  // --- WAHA ---
  const sessions = (wahaRes.data ?? []) as WahaSession[];
  const wahaStatus = wahaOverallStatus(sessions);

  // --- Nuvemshop ---
  type NuvemshopRow = {
    id: string;
    status: string | null;
    expires_at: string | null;
    last_sync_at: string | null;
    updated_at: string | null;
  };
  const nuRow = (nuvemshopRes.data?.[0] as NuvemshopRow | undefined) ?? null;
  // `active` is not among the column's allowed values (see
  // `tenant_integrations_status_check`);
  const nuRowStatus = nuRow?.status ?? null;
  const nuConnected = classifyNuvemshop(nuRowStatus).vinculada;
  const nuExpiresAt = nuRow?.expires_at ?? null;
  const nuDaysUntilExpiry = nuExpiresAt
    ? Math.floor(
        (new Date(nuExpiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
      )
    : null;
  const nuStatus = nuvemshopOverallStatus(nuRowStatus, nuDaysUntilExpiry);

  // --- AI Budget ---
  type AiBudgetRow = {
    current_month_consumed_cents: number | null;
    monthly_limit_cents: number | null;
    enforcement_mode: string | null;
  };
  const aiRows = (aiRes.data ?? []) as AiBudgetRow[];
  const measuredSpend = gastoRes.error ? null : Number(gastoRes.data ?? 0);
  if (gastoRes.error) {
    logger.warn("admin-health: gasto de IA veio da coluna materializada, não da régua", {
      organization_id: id,
      request_id: requestId,
      causa: gastoRes.error.message,
    });
  }
  const consumedCents =
    measuredSpend !== null && Number.isFinite(measuredSpend)
      ? measuredSpend
      : aiRows.reduce((acc, r) => acc + (r.current_month_consumed_cents ?? 0), 0);
  const firstAiRow = aiRows[0];
  const budgetCents = firstAiRow ? (firstAiRow.monthly_limit_cents ?? null) : null;
  const enforcementMode = normalizarModoDeOrcamento(firstAiRow?.enforcement_mode ?? null);
  const percentUsed =
    budgetCents && budgetCents > 0
      ? Math.round((consumedCents / budgetCents) * 100)
      : null;
  const aiStatus = aiOverallStatus(percentUsed, enforcementMode);

  // --- Audit lag ---
  const lastAuditAt = auditRes.data?.created_at ?? null;
  const lagSeconds = lastAuditAt
    ? Math.round((Date.now() - new Date(lastAuditAt).getTime()) / 1000)
    : null;
  const auditStatus = auditOverallStatus(lagSeconds);

  const health: TenantHealthResponse = {
    waha: { sessions, overall_status: wahaStatus },
    nuvemshop: {
      connected: nuConnected,
      expires_at: nuExpiresAt,
      // Keep `last_synced_at` as the OUTPUT name: HealthGrid already reads it.
      // Only the source column was wrong.
      last_synced_at: nuRow?.last_sync_at ?? null,
      days_until_expiry: nuDaysUntilExpiry,
      status: nuStatus,
    },
    ai: {
      consumed_cents: consumedCents,
      budget_cents: budgetCents,
      percent_used: percentUsed,
      enforcement_mode: enforcementMode,
      status: aiStatus,
    },
    audit: {
      last_at: lastAuditAt,
      lag_seconds: lagSeconds,
      status: auditStatus,
    },
  };

  // Audit lightweight — fire-and-forget
  void audit({
    action: "platform_admin.tenant_health_viewed",
    actorUserId: adminCtx.user.id,
    actingAsPlatformAdmin: true,
    bypassedRls: true,
    organizationId: id,
    resourceType: "organization",
    resourceId: id,
    requestId,
  });

  return ok(health, { requestId });
}
