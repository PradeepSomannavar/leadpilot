import type { Json } from "@/lib/database.types";
import type { RoutingConfig, RoutingMode } from "@/lib/schemas/routing";

import type { MotivoDoCaso } from "./caso-da-conversa";

export interface RoutingCandidate {
  userId: string;
  scheduleSnapshot?: Json;
  currentLoad: number;
  lastAssignedAt: number | null;
}

export type RoutingAction =
  | { kind: "assign"; userId: string }
  | { kind: "skip"; reason: string }
  | { kind: "requeue"; nextAttemptAt: string; attempts: number }
  | { kind: "wait_ai"; nextAttemptAt: string };

export interface DecideRoutingInput {
  mode: RoutingMode | string;
  alreadyAssigned: boolean;
  eligibles: RoutingCandidate[];
  config: RoutingConfig;
  defaultAssigneeUserId?: string | null;
  attempts: number;
  now: Date;
  motivoDoCaso?: MotivoDoCaso | null;
  esperaPelaIAAte?: string | null;
}

export function selectRoundRobin(eligibles: RoutingCandidate[]): string | null {
  if (eligibles.length === 0) return null;
  const sorted = [...eligibles].sort((a, b) => {
    const la = a.lastAssignedAt ?? -1;
    const lb = b.lastAssignedAt ?? -1;
    if (la !== lb) return la - lb;
    return a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;
  });
  return sorted[0]?.userId ?? null;
}

export function selectByLoad(eligibles: RoutingCandidate[]): string | null {
  if (eligibles.length === 0) return null;
  const smaller = Math.min(...eligibles.map((c) => c.currentLoad));
  return selectRoundRobin(eligibles.filter((c) => c.currentLoad === smaller));
}

export function decideRouting(input: DecideRoutingInput): RoutingAction {
  if (input.alreadyAssigned) return { kind: "skip", reason: "already_assigned" };

  if (input.motivoDoCaso) return { kind: "skip", reason: input.motivoDoCaso };

  if (input.defaultAssigneeUserId) return { kind: "assign", userId: input.defaultAssigneeUserId };

  if (input.mode === "manual") return { kind: "skip", reason: "manual_mode" };

  if (input.mode !== "round_robin" && input.mode !== "load") {
    return { kind: "skip", reason: `unsupported_mode:${input.mode}` };
  }

  if (input.esperaPelaIAAte) return { kind: "wait_ai", nextAttemptAt: input.esperaPelaIAAte };

  const picked =
    input.mode === "load" ? selectByLoad(input.eligibles) : selectRoundRobin(input.eligibles);
  if (picked) return { kind: "assign", userId: picked };

  const attempts = Math.min(input.attempts + 1, input.config.max_retries);
  const slow = input.attempts >= input.config.max_retries;
  const seconds = slow ? Math.max(900, input.config.backoff_seconds) : input.config.backoff_seconds;
  const nextAttemptAt = new Date(input.now.getTime() + seconds * 1000).toISOString();
  return { kind: "requeue", nextAttemptAt, attempts };
}

export interface RegraDoNumero {
  distribution_mode: RoutingMode | null;
  default_assignee_user_id: string | null;
  ai_wait_minutes?: number | null;
}

export interface RoteamentoEfetivo {
  mode: RoutingMode;
  defaultAssigneeUserId: string | null;
}

export function resolverRoteamentoPorNumero(
  ofOrganization: RoutingConfig,
  ruleOfNumber: RegraDoNumero | null | undefined,
): RoteamentoEfetivo {
  return {
    mode: ruleOfNumber?.distribution_mode ?? ofOrganization.mode,
    defaultAssigneeUserId: ruleOfNumber?.default_assignee_user_id ?? null,
  };
}
