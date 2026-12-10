import type { JobClaim } from "@/lib/agent-engine/queue/claim";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Queryable } from "@/lib/agent-engine/queue/queue";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CalendarDeferredError, calendarProtectionPg, calendarProtectionSupabase } from "./protection-followup";
import { CalendarSkipError, decideAtSend, DEFAULT_CHOICE, type SendChoice } from "./choice-in-send";
import { StaleServiceBoundaryError } from "@/lib/customer-service/fronteira";

export interface ProactiveContext {
  organizationId: string;
  contactId: string;
  enrollmentId?: string;
  nodeId?: string;
  jobId?: string;
  jobClaim?: JobClaim;
  escolhaNoEnvio?: SendChoice;
}

function decideProtection(protection: Awaited<ReturnType<typeof calendarProtectionPg>>, choice?: SendChoice): void {
  const decision = decideAtSend(protection, choice ?? DEFAULT_CHOICE);
  if (decision.acao === "adiar") throw new CalendarDeferredError(protection);
  if (decision.acao === "pular") throw new CalendarSkipError(protection);
}
const effects = new AsyncLocalStorage<{ db: Queryable; context: ProactiveContext }>();
export async function assertCalendarEffectPg(db: Queryable, c: ProactiveContext): Promise<void> {
  if (c.jobId) {
    if (!c.jobClaim) throw new StaleServiceBoundaryError();
    const { rows } = await db.query<{ current: boolean }>(
      "select fn_followup_claim_current($1,$2,$3,$4) as current",
      [c.organizationId, c.jobId, c.jobClaim.worker_id, c.jobClaim.acquired_at],
    );
    if (!rows[0]?.current) throw new StaleServiceBoundaryError();
  }
  if (c.enrollmentId && c.jobId) {
    const { rows } = await db.query<{ current: boolean }>(
      "select fn_followup_job_current($1,$2,$3,$4) as current",
      [c.organizationId, c.jobId, c.enrollmentId, c.nodeId ?? null],
    );
    if (!rows[0]?.current) throw new StaleServiceBoundaryError();
  }
  if (c.enrollmentId) {
    const { rows } = await db.query<{ current: boolean }>(
      "select fn_appointment_enrollment_current($1,$2,$3) as current",
      [c.organizationId, c.enrollmentId, c.nodeId ?? null],
    );
    if (!rows[0]?.current) throw new StaleServiceBoundaryError();
  }
  const p = await calendarProtectionPg(db, c.organizationId, c.contactId);
  decideProtection(p, c.escolhaNoEnvio);
}
export async function assertCalendarEffectSupabase(
  db: SupabaseClient,
  c: ProactiveContext,
): Promise<void> {
  if (c.jobId) {
    if (!c.jobClaim) throw new StaleServiceBoundaryError();
    const { data, error } = await db.rpc("fn_followup_claim_current", {
      p_org: c.organizationId,
      p_job: c.jobId,
      p_worker: c.jobClaim.worker_id,
      p_acquired_at: c.jobClaim.acquired_at,
    });
    if (error) throw error;
    if (!data) throw new StaleServiceBoundaryError();
  }
  if (c.enrollmentId && c.jobId) {
    const { data, error } = await db.rpc("fn_followup_job_current", {
      p_org: c.organizationId,
      p_job: c.jobId,
      p_enrollment: c.enrollmentId,
      p_node: c.nodeId ?? null,
    });
    if (error) throw error;
    if (!data) throw new StaleServiceBoundaryError();
  }
  if (c.enrollmentId) {
    const { data, error } = await db.rpc("fn_appointment_enrollment_current", {
      p_org: c.organizationId,
      p_id: c.enrollmentId,
      p_node: c.nodeId ?? null,
    });
    if (error) throw error;
    if (!data) throw new StaleServiceBoundaryError();
  }
  const p = (await calendarProtectionSupabase(db, c.organizationId, [c.contactId])).get(c.contactId)!;
  decideProtection(p, c.escolhaNoEnvio);
}
export async function guardCalendarEffect(): Promise<void> {
  const scope = effects.getStore();
  if (scope) await assertCalendarEffectPg(scope.db, scope.context);
}
export async function withCalendarEffect<T>(
  db: Queryable,
  context: ProactiveContext,
  action: () => Promise<T>,
): Promise<T> {
  await assertCalendarEffectPg(db, context);
  return effects.run({ db, context }, action);
}
