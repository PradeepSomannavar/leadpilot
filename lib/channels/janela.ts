import { capabilitiesOf } from "./capabilities";
import { WINDOW_MS, windowRemainingMs } from "@/lib/agent-engine/guardrails/messaging-window";
import type { ChannelProvider } from "./types";

export type EstadoDaJanela =
  | { tipo: "sem_restricao" }
  | { tipo: "aberta"; restanteMs: number }
  | { tipo: "fechada"; fechadaHaMs: number | null };

export function estadoDaJanela(
  provider: string | null | undefined,
  lastInboundAt: string | null,
  now: Date,
): EstadoDaJanela {
  if (!provider) return { tipo: "sem_restricao" };

  const caps = capabilitiesOf(provider as ChannelProvider);
  if (caps.freeformOutsideWindow) return { tipo: "sem_restricao" };

  if (!lastInboundAt) return { tipo: "fechada", fechadaHaMs: null };

  const last = new Date(lastInboundAt);
  const remainingMs = windowRemainingMs(now, last);
  if (remainingMs > 0) return { tipo: "aberta", restanteMs: remainingMs };

  const closedHasMs = Math.max(0, now.getTime() - (last.getTime() + WINDOW_MS));
  return { tipo: "fechada", fechadaHaMs: closedHasMs };
}

export function canalAceitaTextoLivreAgora(
  provider: string | null | undefined,
  lastInboundAt: string | null,
  nowLocal: Date,
): boolean {
  let state: EstadoDaJanela;
  try {
    state = estadoDaJanela(provider, lastInboundAt, nowLocal);
  } catch {
    return true;
  }
  return state.tipo !== "fechada";
}

/** "23h 40m", "40m", "3m". */
export function formatarRestante(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return "menos de 1m";
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export function formatarDecorrido(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

export const LIMIAR_URGENTE_MS = 2 * 60 * 60 * 1000;

export { WINDOW_MS };
