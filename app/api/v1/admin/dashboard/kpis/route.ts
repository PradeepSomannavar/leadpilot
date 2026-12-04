import { type NextRequest } from "next/server";
import { normalizarModoDeOrcamento } from "@/lib/agent-engine/edge/llm/orcamento";
import { falhaDaEscritaDePlatformAdmin, requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";
import { ok } from "@/lib/api/wrappers";
import { corteDaJanela, diasDeAtraso, prazoEmBr } from "@/lib/lgpd/sla";

export type AlertSeverity = "critical" | "warning" | "info";
export type AlertKind =
  | "waha_ban"
  | "lgpd_at_risk"
  | "ai_budget"
  | "tenant_pending_overflow";

export interface AlertItem {
  id: string;
  severity: AlertSeverity;
  kind: AlertKind;
  tenant_id: string;
  tenant_name: string;
  message: string;
  link: string;
  created_at: string;
}

export interface DashboardKPIs {
  tenants_active: number;
  conv_pending_10min: number;
  waha_ban_alerts: number;
  lgpd_at_risk: number;
  ai_budget_warnings: number;
  alerts: AlertItem[];
}

/**
 * The "LGPD at risk" window, in days: the deadline **expires** within it.
 *
 * One constant because both reads in this route (the KPI and the alert list)
 * must use the SAME window — with two copies of `5 * 24 * 60 * 60 * 1000` in
 * different places, nothing guaranteed they would stay equal.
 */
const RISK_WINDOW_DAYS = 5;

// GET /api/v1/admin/dashboard/kpis
// Requires platform admin gate (MFA-enforced).
// Uses service-role client intentionally — cross-tenant read for super-admin.
export async function GET(_req: NextRequest) {
  try {
    await requirePlatformAdmin();
  } catch (err) {
    return falhaDaEscritaDePlatformAdmin(err);
  }

  const admin = createAdminClient();

  // "LGPD at risk": the KPI and the alerts filter `due_at` by THIS cutoff alone.
  const corteDeRisco = corteDaJanela(new Date(Date.now()), RISK_WINDOW_DAYS).toISOString();
  // ── KPI counts in parallel ────────────────────────────────────────────────
  const [
    tenantsRes,
    convPendingRes,
    wahaBanRes,
    lgpdRiskRes,
  ] = await Promise.all([
    admin
      .from("organizations")
      .select("*", { count: "exact", head: true })
      .eq("status", "active"),

    admin
      .from("conversations")
      .select("*", { count: "exact", head: true })
      .eq("status", "pending")
      .lt("last_inbound_at", new Date(Date.now() - 10 * 60 * 1000).toISOString()),

    admin
      .from("channel_sessions")
      .select("*", { count: "exact", head: true })
      .or(
        `status.in.(ban_suspected,disconnected_unexpected),and(status.eq.disconnected,updated_at.gt.${new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()})`,
      ),

    admin
      .from("lgpd_requests")
      .select("*", { count: "exact", head: true })
      .not("status", "in", "(completed,failed)")
      .lte("due_at", corteDeRisco), // expires within 5 days: see `corteDaJanela`
  ]);

  // The budget KPI now counts the SAME rows that feed the alerts below.
  // Previously, this made an
  // `admin.rpc("fn_admin_ai_budget_warning_count")` call to a function that DID
  // NOT EXIST (one global grep hit: the call itself). It discarded `error`,
  // got `null` for `data`, and `typeof null === "object"` hit the fallback.
  // That fallback counted `ai_budgets` with `.gte("current_month_consumed_cents", 0)`,
  // an always-true filter because the column is `numeric NOT NULL DEFAULT 0`.
  // The card showed the TOTAL NUMBER OF ORGANIZATIONS under "tenants with
  // usage ≥80%", and nobody could tell: the number looked plausible.

  // ── Alerts: top 20, union from 4 sources ─────────────────────────────────
  const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const [
    wahaAlertsRes,
    lgpdAlertsRes,
    aiBudgetAlertsRes,
    overflowAlertsRes,
  ] = await Promise.all([
    // WAHA ban alerts with org name
    admin
      .from("channel_sessions")
      .select(`
        id,
        status,
        status_reason,
        organization_id,
        updated_at,
        organizations!inner(display_name)
      `)
      .or(
        `status.in.(ban_suspected,disconnected_unexpected),and(status.eq.disconnected,updated_at.gt.${cutoff24h})`,
      )
      .order("updated_at", { ascending: false })
      .limit(20),

    // LGPD at risk with org name
    admin
      .from("lgpd_requests")
      .select(`
        id,
        status,
        due_at,
        organization_id,
        created_at,
        organizations!inner(display_name)
      `)
      .not("status", "in", "(completed,failed)")
      .lte("due_at", corteDeRisco) // the SAME cutoff and operator as the KPI
      .order("due_at", { ascending: true })
      .limit(20),

    // AI budgets — ONE read serves both the KPI and the alerts.
    //
    // No `order("updated_at")`: the consumption trigger rewrites that column
    // on every `llm_calls` row, and so does every baseline backfill. It tracks
    // the last AI call, not when the budget changed or crossed the threshold.
    // Sorting by it showed "who used AI last" and cut the list at 20 before
    // checking who was close to the limit. The right sort uses the percentage
    // and runs after calculation.
    //
    // `.gt("monthly_limit_cents", 0)` actually filters (the old `.gte(..., 0)`
    // was always true): without a limit, there is no percentage.
    admin
      .from("ai_budgets")
      .select(`
        organization_id,
        monthly_limit_cents,
        current_month_consumed_cents,
        enforcement_mode,
        organizations!inner(display_name)
      `)
      .gt("monthly_limit_cents", 0)
      .limit(2000),

    // Tenant pending overflow: conversations pending count per org > 50
    // Use a raw query via rpc or aggregate in JS
    admin
      .from("conversations")
      .select("organization_id, organizations!inner(display_name)")
      .eq("status", "pending")
      .limit(2000),
  ]);

  const alerts: AlertItem[] = [];
  const now = Date.now();

  // WAHA alerts
  for (const row of wahaAlertsRes.data ?? []) {
    const org = (row as { organizations?: { display_name?: string } }).organizations;
    alerts.push({
      id: `waha-${row.id}`,
      severity: row.status === "ban_suspected" ? "critical" : "warning",
      kind: "waha_ban",
      tenant_id: row.organization_id,
      tenant_name: (org as { display_name?: string })?.display_name ?? row.organization_id,
      message:
        row.status === "ban_suspected"
          ? "WAHA session suspected of being banned"
          : `Session disconnected unexpectedly${row.status_reason ? `: ${row.status_reason}` : ""}`,
      link: `/admin/tenants/${row.organization_id}/health`,
      created_at: row.updated_at,
    });
  }

  // LGPD alerts
  for (const row of lgpdAlertsRes.data ?? []) {
    const org = (row as { organizations?: { display_name?: string } }).organizations;
    // Same threshold as the badge and bucket: `diasDeAtraso > 0`. Comparing
    // `new Date(due_at) < now` marked an item overdue from 21:00 the DAY BEFORE,
    // because `due_at` is the start of the stored day. Observed in São Paulo:
    // at 04/10 22:00, a 05/10 deadline already showed as overdue.
    const isOverdue = diasDeAtraso(row.due_at, new Date(now)) > 0;
    // Use the stored DAY, not the instant in the PROCESS timezone: without
    // explicit `timeZone`, a UTC server and a São Paulo dev machine printed
    // different dates for the same `due_at` (observed: 05/10 vs. 04/10).
    const dueDate = prazoEmBr(row.due_at) ?? row.due_at;
    alerts.push({
      id: `lgpd-${row.id}`,
      severity: isOverdue ? "critical" : "warning",
      kind: "lgpd_at_risk",
      tenant_id: row.organization_id,
      tenant_name: (org as { display_name?: string })?.display_name ?? row.organization_id,
      message: isOverdue
        ? `LGPD request overdue on ${dueDate}`
        : `LGPD deadline expires on ${dueDate}`,
      link: "/admin/lgpd",
      created_at: row.created_at,
    });
  }

  // AI budget alerts
  //
  // The KPI counts USAGE; the ALERT calls for action, so it skips
  // `enforcement_mode = 'off'`. The difference is not an inconsistency:
  // an unenforced limit is just one number exceeding another. Calling that
  // an alert teaches operators to ignore the color where it needs to be trusted.
  //
  // ⚠️ KNOWN DISCREPANCY — THIS IS NOT THE MONTHLY TOTAL AND DOES NOT DRIVE ENFORCEMENT.
  //
  // It comes from `ai_budgets.current_month_consumed_cents`, the counter
  // maintained by `fn_update_budget_consumption`. The trigger adds
  // `NEW.cost_cents` WITHOUT CHECKING THE DATE and never resets (the only
  // recomputation is the 0140 appendix, run only by `install.sh`/`update.sh`).
  // In practice this is CUMULATIVE spend since installation. Whether AI stops
  // is decided by `fn_gasto_de_ia_do_mes`, the sole measure used by the gate,
  // the customer card, and the tenant health dashboard
  // (`app/api/v1/admin/tenants/[id]/health/route.ts`). A tenant can verify this
  // by seeing 240% HERE and 30% on its health screen; the number here is wrong.
  //
  // Why not use that measure: `fn_gasto_de_ia_do_mes(uuid)` takes one org per
  // call — N round trips in a route that already makes eight queries. The cheap
  // alternative (an inline `group by organization_id` on `llm_calls`) would be a
  // SECOND MEASURE, exactly what `tests/unit/orcamento-uma-regua-de-gasto.test.ts`
  // exists to prevent. The right fix is a batch version of the same measure
  // (`fn_gasto_de_ia_do_mes_em_lote(uuid[])`), tracked separately.
  //
  // Meanwhile, TWO MITIGATIONS below: the label says "cumulative" (not
  // "this month"), and this number NEVER produces `critical` severity. A red
  // alert saying "this tenant's AI stopped" based on a counter that never resets
  // is the untrustworthy alert the neighboring `aiOverallStatus` comment warns against.
  const nearLimit = (aiBudgetAlertsRes.data ?? [])
    .map((row) => {
      const org = (row as { organizations?: { display_name?: string } }).organizations;
      const limit = Number(row.monthly_limit_cents ?? 0);
      return {
        organization_id: row.organization_id,
        nome: (org as { display_name?: string })?.display_name ?? row.organization_id,
        modo: normalizarModoDeOrcamento(
          (row as { enforcement_mode?: string | null }).enforcement_mode ?? null,
        ),
        pct: limit > 0 ? Number(row.current_month_consumed_cents ?? 0) / limit : 0,
      };
    })
    .filter((r) => r.pct >= 0.8);

  const aiBudgetWarnings = nearLimit.length;

  for (const row of nearLimit
    .filter((r) => r.modo !== "off")
    .sort((a, b) => b.pct - a.pct)
    .slice(0, 20)) {
    alerts.push({
      id: `budget-${row.organization_id}`,
      // ALWAYS `warning`, never `critical`. The percentage is cumulative (see
      // above), so exceeding 100% here does not prove AI stopped. The tenant's
      // MONTHLY spend can be well below the limit. A red alert that sometimes
      // lies teaches operators to ignore red alerts.
      severity: "warning",
      kind: "ai_budget",
      tenant_id: row.organization_id,
      tenant_name: row.nome,
      message:
        row.modo === "bloquear"
          ? `AI budget ${Math.round(row.pct * 100)}% of the cap (accumulated spend) — this tenant chose to stop the AI at the limit`
          : `AI budget ${Math.round(row.pct * 100)}% of the cap (accumulated spend)`,
      // Link to TENANT health, not `/admin/usage`: it is the only admin screen
      // that reads the actual measure (`fn_gasto_de_ia_do_mes`). Users following
      // this alert reach the number that governs enforcement, not another cumulative total.
      link: `/admin/tenants/${row.organization_id}/health`,
      // State DERIVED on demand, like the overflow alert below: its creation
      // time is not stored anywhere, and the row's `updated_at` records the
      // last AI call, not when the threshold was crossed.
      created_at: new Date().toISOString(),
    });
  }

  // Tenant pending overflow: count per org
  const orgPendingCount: Record<string, { count: number; name: string }> = {};
  for (const row of overflowAlertsRes.data ?? []) {
    const org = (row as { organizations?: { display_name?: string } }).organizations;
    const name = (org as { display_name?: string })?.display_name ?? row.organization_id;
    if (!orgPendingCount[row.organization_id]) {
      orgPendingCount[row.organization_id] = { count: 0, name };
    }
    orgPendingCount[row.organization_id]!.count++;
  }
  for (const [orgId, { count, name }] of Object.entries(orgPendingCount)) {
    if (count > 50) {
      alerts.push({
        id: `overflow-${orgId}`,
        severity: "warning",
        kind: "tenant_pending_overflow",
        tenant_id: orgId,
        tenant_name: name,
        message: `${count} pending conversations with no one handling them`,
        link: `/admin/tenants/${orgId}/health`,
        created_at: new Date().toISOString(),
      });
    }
  }

  // Sort: critical first, then by created_at desc
  alerts.sort((a, b) => {
    if (a.severity === b.severity) {
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    }
    return a.severity === "critical" ? -1 : 1;
  });

  const kpis: DashboardKPIs = {
    tenants_active: tenantsRes.count ?? 0,
    conv_pending_10min: convPendingRes.count ?? 0,
    waha_ban_alerts: wahaBanRes.count ?? 0,
    lgpd_at_risk: lgpdRiskRes.count ?? 0,
    ai_budget_warnings: aiBudgetWarnings,
    alerts: alerts.slice(0, 20),
  };

  return ok(kpis);
}
