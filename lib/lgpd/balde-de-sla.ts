

/** Derives SLA/risk buckets from the stored due_at calendar deadline. */
import { diasAtePrazo, diasDeAtraso, fimDoPrazo, horasAteOFimDoPrazo } from "./sla";

export type SlaBucket = "overdue" | "critical" | "warning" | "ok";
export type RiskLevel = "expired" | "at_risk" | "warning" | "ok";


const WINDOW_CRITICAL_IN_DAYS = 2;

const WINDOW_OF_RISK_IN_HOURS = 24;


export function computeSlaBucket(
  dueAt: string | null,
  receivedAt: string,
  now: Date = new Date(),
): SlaBucket {
  if (!dueAt) return "ok";
  if (diasDeAtraso(dueAt, now) > 0) return "overdue";
  if (diasAtePrazo(dueAt, now) < WINDOW_CRITICAL_IN_DAYS) return "critical";

  const totalWindow = new Date(dueAt).getTime() - new Date(receivedAt).getTime();
  const untilEndOfWindow = new Date(dueAt).getTime() - now.getTime();
  if (totalWindow > 0 && untilEndOfWindow < totalWindow * 0.5) return "warning";
  return "ok";
}


export function computeRiskLevel(
  dueAt: string | null,
  receivedAt: string,
  now: Date = new Date(),
): RiskLevel {
  const hours = horasAteOFimDoPrazo(dueAt, now);
  const end = fimDoPrazo(dueAt);
  if (!dueAt || hours === null || end === null) return "ok";
  if (diasDeAtraso(dueAt, now) > 0) return "expired";
  if (hours < WINDOW_OF_RISK_IN_HOURS) return "at_risk";

  const totalWindow = new Date(dueAt).getTime() - new Date(receivedAt).getTime();
  const msUntilEnd = end.getTime() - now.getTime();
  if (totalWindow > 0 && msUntilEnd < totalWindow * 0.5) return "warning";
  return "ok";
}
