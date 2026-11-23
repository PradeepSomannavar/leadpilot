import { requireSupportWrite } from "@/lib/impersonate/support";
/**
 * GET   /api/v1/ai/budget — active organization's budget status (manager+).
 * PATCH /api/v1/ai/budget — changes the cap, threshold, and MODE (admin).
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { getBudgetStatus, type BudgetStatus } from "@/lib/ai/budget/check";
import {
  PISO_DE_TETO_CENTS,
  normalizarModoDeOrcamento,
  type ModoDeOrcamento,
} from "@/lib/agent-engine/edge/llm/orcamento";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { traduzir } from "@/lib/i18n/dicionario";

export const dynamic = "force-dynamic";

/** Grace period in hours between arming the stop and when it takes effect. */
const GRACE_PERIOD_HOURS = 72;

/**
 * The minimum formatted as a Brazilian reader would read it. `toFixed(2)` would return
 * "US$ 1.00" — a decimal point in a Portuguese sentence, in the only line where …
 */
const READABLE_FLOOR = `US$ ${(PISO_DE_TETO_CENTS / 100).toLocaleString("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;

/** The ladder. Compare by position — never by scattered string equality checks. */
const STEP: Record<ModoDeOrcamento, number> = { off: 0, avisar: 1, bloquear: 2 };

const patchSchema = z
  .object({
    monthly_limit_cents: z.number().int().min(0).optional(),
    // 50..99 matches the database CHECK `ai_budgets_alarm_threshold_pct_check`. Zod
    // used to accept 1..100:
    alarm_threshold_pct: z.number().int().min(50).max(99).optional(),
    enforcement_mode: z.enum(["off", "avisar", "bloquear"]).optional(),
    /** Waives the grace period when arming. This alone is not a mutation — see refine. */
    confirmar_imediato: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.monthly_limit_cents !== undefined ||
      v.alarm_threshold_pct !== undefined ||
      v.enforcement_mode !== undefined,
    { message: "Enter at least one field: cap, threshold or mode." },
  );

export async function GET(_req: NextRequest): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("manager", { requestId, resource: "ai_budget" });
  if (!authz.ok) return authz.response;
  const { org: activeOrg } = authz;

  const status = await getBudgetStatus(activeOrg.orgId);
  return ok(status, { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "ai_budget" });
  if (!authz.ok) return authz.response;
  const t = (text: string) => traduzir(text, authz.user.idioma);
  const { user: authUser, org: activeOrg } = authz;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail("validation_failed", t("Invalid JSON."), 422, { requestId });
  }

  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return fail("validation_failed", t("Invalid payload."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }

  const admin = createAdminClient();

  const { data: existing, error: readErr } = await admin
    .from("ai_budgets")
    .select("monthly_limit_cents, alarm_threshold_pct, enforcement_mode, enforcement_effective_at")
    .eq("organization_id", activeOrg.orgId)
    .maybeSingle();
  if (readErr) {
      logger.error("ai-budget: leitura do estado atual falhou", {
      organization_id: activeOrg.orgId,
      request_id: requestId,
      causa: readErr.message,
    });
    return fail("internal_error", t("Error reading the budget."), 500, { requestId });
  }

  const previousMode = normalizarModoDeOrcamento(existing?.enforcement_mode ?? null);
  // Without a row, the PREVIOUS cap is 0 ("no cap"), not the column's `DEFAULT 5000`:
  const previousCap = Number(existing?.monthly_limit_cents ?? 0);
  const previousThreshold = Number(existing?.alarm_threshold_pct ?? 80);

  const nextMode = parsed.data.enforcement_mode ?? previousMode;
  const nextCap = parsed.data.monthly_limit_cents ?? previousCap;
  const nextThreshold = parsed.data.alarm_threshold_pct ?? previousThreshold;

  const isArming = nextMode === "bloquear" && previousMode !== "bloquear";

  if (isArming && previousMode === "off") {
    // ⚠️ THE RULE IS STATE-BASED, NOT TIME-BASED — and the text already claimed otherwise.
    return fail(
      "invalid_state_transition",
      t('Before making the AI stop at the limit, save "Notify me" — that way the alert already ') +
        t("is in place once the stop takes effect, 72 hours after you set it up."),
      422,
      { requestId, details: { de: previousMode, para: nextMode, degrau_faltante: "avisar" } },
    );
  }

  // ⚠️ THE FLOOR ALSO GUARDS `avisar`, not just `bloquear`. When it guarded
  // only stopping, `avisar` with a cap of 0 was reachable through the UI and API — and …
  if (nextMode !== "off" && nextCap < PISO_DE_TETO_CENTS) {
    return fail(
      "unprocessable_entity",
      `To warn or stop at the limit, the limit must be at least ${READABLE_FLOOR} per month. If you only want to track spending with no limit, choose "Track only".`,
      422,
      {
        requestId,
        details: { piso_cents: PISO_DE_TETO_CENTS, teto_cents: nextCap, modo: nextMode },
      },
    );
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (parsed.data.monthly_limit_cents !== undefined) {
    patch.monthly_limit_cents = parsed.data.monthly_limit_cents;
  }
  if (parsed.data.alarm_threshold_pct !== undefined) {
    patch.alarm_threshold_pct = parsed.data.alarm_threshold_pct;
  }
  if (parsed.data.enforcement_mode !== undefined) {
    patch.enforcement_mode = parsed.data.enforcement_mode;
  }
  // `enforcement_effective_at` is written only on the TRANSITION to `bloquear`. Rearming
  // restores the full grace period (loosens the restriction, the right direction);
  const effectiveAt = isArming
    ? new Date(
        Date.now() + (parsed.data.confirmar_imediato ? 0 : GRACE_PERIOD_HOURS * 60 * 60 * 1000),
      ).toISOString()
    : null;
  const isDisarming = previousMode === "bloquear" && nextMode !== "bloquear";
  if (isArming) patch.enforcement_effective_at = effectiveAt;
  // ⚠️ DISARMING CLEARS THE DATE. Without this line, an organization that armed (effective
  // at T) and returned to `off`/`avisar` would keep an `enforcement_effective_at` …
  if (isDisarming) patch.enforcement_effective_at = null;

  if (existing) {
    const { error: updErr } = await admin
      .from("ai_budgets")
      .update(patch)
      .eq("organization_id", activeOrg.orgId);
    if (updErr) {
      logger.error("ai-budget: update falhou", {
        organization_id: activeOrg.orgId,
        request_id: requestId,
        causa: updErr.message,
      });
      return fail("internal_error", t("Error updating budget."), 500, { requestId });
    }
  } else {
    const { error: insErr } = await admin.from("ai_budgets").insert({
      organization_id: activeOrg.orgId,
      // Explicit, never the column's `DEFAULT 5000`: this row is created by a
      // human decision, and "no cap specified" means NO cap, not US$ 50.
      monthly_limit_cents: nextCap,
      ...patch,
    });
    if (insErr) {
      logger.error("ai-budget: insert falhou", {
        organization_id: activeOrg.orgId,
        request_id: requestId,
        causa: insErr.message,
      });
      return fail("internal_error", t("Error creating budget."), 500, { requestId });
    }
  }

  void audit({
    // One mutation = one row. The transition to/from `bloquear` selects the code
    // (it is the question someone will want to filter on by itself:
    action: isArming
      ? "ai.budget_enforcement_armed"
      : isDisarming
        ? "ai.budget_enforcement_disarmed"
        : "ai.budget_limit_changed",
    actorUserId: authUser.id,
    organizationId: activeOrg.orgId,
    resourceType: "ai_budgets",
    resourceId: activeOrg.orgId,
    requestId,
    metadata: {
      enforcement_mode: { antes: previousMode, depois: nextMode },
      monthly_limit_cents: { antes: previousCap, depois: nextCap },
      alarm_threshold_pct: { antes: previousThreshold, depois: nextThreshold },
      ...(isArming
        ? {
            enforcement_effective_at: effectiveAt,
            confirmar_imediato: parsed.data.confirmar_imediato === true,
          }
        : {}),
    },
  });

  const status = await getBudgetStatus(activeOrg.orgId);
  const noticesResolved = await resolveBudgetNotices({
    admin,
    orgId: activeOrg.orgId,
    requestId,
    afrouxou:
      STEP[nextMode] < STEP[previousMode] ||
      status.current_month_consumed_cents < alertThreshold(status),
  });

  // Resolving here and returning `blocked_now: true` would make the UI contradict
  // the click the user just made.
  return ok(noticesResolved ? { ...status, blocked_now: false } : status, { requestId });
}

/** The spend amount at which the warning opens. No cap ⇒ no threshold to cross. */
function alertThreshold(status: BudgetStatus): number {
  if (status.monthly_limit_cents <= 0) return Number.POSITIVE_INFINITY;
  return (status.monthly_limit_cents * status.alarm_threshold_pct) / 100;
}

/** The FEEDBACK LOOP (invariant 7) on the UI side. */
async function resolveBudgetNotices(d: {
  admin: ReturnType<typeof createAdminClient>;
  orgId: string;
  requestId: string;
  afrouxou: boolean;
}): Promise<boolean> {
  if (!d.afrouxou) return false;
  const { data, error } = await d.admin
    .from("agent_inbox_items")
    .update({ status: "resolved" })
    .eq("organization_id", d.orgId)
    .in("kind", ["budget_exceeded", "budget_warning"])
     // Only items for the ORG budget and legacy items without a reference (written before
     // inserts had a ref). The PLAN cap item is not loosened by this screen.
    .or("ref_kind.is.null,ref_kind.eq.ai_budget")
    .eq("status", "open")
    .select("id");
  if (error) {
    logger.warn("ai-budget: avisos de orçamento não puderam ser retratados", {
      organization_id: d.orgId,
      request_id: d.requestId,
      causa: error.message,
    });
    return false;
  }
  return (data?.length ?? 0) > 0;
}
