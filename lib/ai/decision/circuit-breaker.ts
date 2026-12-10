
import type { AbsenceReason } from "./customer";


const FROM_ACCOUNT: ReadonlySet<AbsenceReason> = new Set([
  "credencial_invalida",
  "sem_credito",
  "limite_de_taxa",
  "provedor_sobrecarregado",
]);

const FAILURES_TO_OPEN = 3;
const FAILURE_OPEN_DURATION_MS = 5 * 60_000;
const WAIT_WITHOUT_HEADER_MS = 60_000;
const WAIT_CAP_MS = 10 * 60_000;

interface CircuitBreakerState {
  falhasSeguidas: number;
  abertoAte: number;
}


export type CircuitBreakerTarget = string | { organizationId: string; tarefa: string };



const states = new Map<string, CircuitBreakerState>();

function keys(target: CircuitBreakerTarget): { daOrganizacao: string; daTarefa: string | null } {
  if (typeof target === "string") return { daOrganizacao: target, daTarefa: null };
  return { daOrganizacao: target.organizationId, daTarefa: `${target.organizationId}:${target.tarefa}` };
}

function closed(key: string | null, now: number): boolean {
  const state = key === null ? undefined : states.get(key);
  return state === undefined || now >= state.abertoAte;
}

export function canTry(target: CircuitBreakerTarget, now: number = Date.now()): boolean {
  const { daOrganizacao: fromOrganization, daTarefa: fromTask } = keys(target);
  return closed(fromOrganization, now) && closed(fromTask, now);
}


export function consecutiveFailures(target: CircuitBreakerTarget): number {
  const { daOrganizacao: fromOrganization, daTarefa: fromTask } = keys(target);
  return (states.get(fromOrganization)?.falhasSeguidas ?? 0) + (fromTask ? (states.get(fromTask)?.falhasSeguidas ?? 0) : 0);
}

/** O sucesso prova a conta e a pergunta DESTA tarefa — nunca a de outra. */
export function recordSuccess(target: CircuitBreakerTarget): void {
  const { daOrganizacao: fromOrganization, daTarefa: fromTask } = keys(target);
  states.delete(fromOrganization);
  if (fromTask !== null) states.delete(fromTask);
}

export function recordFailure(
  target: CircuitBreakerTarget,
  reason: AbsenceReason,
  now: number = Date.now(),
  retryAfterMs?: number,
): void {
  if (reason === "sem_credencial" || reason === "disjuntor_aberto") return;

  const { daOrganizacao: fromOrganization, daTarefa: fromTask } = keys(target);
  const key = FROM_ACCOUNT.has(reason) || fromTask === null ? fromOrganization : fromTask;
  const state = states.get(key) ?? { falhasSeguidas: 0, abertoAte: 0 };
  state.falhasSeguidas += 1;

  if (reason === "limite_de_taxa" || reason === "provedor_sobrecarregado") {
    state.abertoAte = now + Math.min(retryAfterMs ?? WAIT_WITHOUT_HEADER_MS, WAIT_CAP_MS);
  } else if (state.falhasSeguidas >= FAILURES_TO_OPEN) {
    state.abertoAte = now + FAILURE_OPEN_DURATION_MS;
  }
  states.set(key, state);
}
