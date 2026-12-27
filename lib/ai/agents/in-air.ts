/**
 * Publication is the source of operational status. Only agent-engine replies;
 * an unpublished legacy row retains configuration and deterministic triage.
 */
export interface AgentFacts {
  kind?: string | null;
  is_active?: boolean | null;


  paused_at: string | null;
  operation_mode?: string;
  published_version_id?: string | null;
  archived_at?: string | null;
}
export type AgentState =
  | "arquivado"
  | "no_ar"
  /** Historical value retained for consumers; never emitted by this resolver. */
  | "no_ar_legado"
  | "parado";
export function agentState(a: AgentFacts): AgentState {
  if (a.archived_at != null) return "arquivado";
  if (a.paused_at != null) return "parado";
  return a.published_version_id != null ? "no_ar" : "parado";
}
export function isAgentServing(a: AgentFacts): boolean {
  return agentState(a) === "no_ar";
}
/** The legacy normal reply produced an orphan sending event; it stays disabled. */
export function isEligibleForLegacyWorker(_a: AgentFacts): boolean {
  return false;
}
/** This is eligibility for recovery/zero-model triage, never permission to send. */
export function needsLegacyRecovery(a: AgentFacts): boolean {
  return (
    a.kind === "rag_bot" &&
    a.is_active === true &&
    !a.published_version_id &&
    !a.archived_at &&
    !a.paused_at
  );
}
