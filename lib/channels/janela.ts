/** A janela de 24 horas, do lado de QUEM ATENDE. */
import { capabilitiesOf } from "./capabilities";
import { WINDOW_MS, windowRemainingMs } from "@/lib/agent-engine/guardrails/messaging-window";
import type { ChannelProvider } from "./types";

export type EstadoDaJanela =
  /** Canal sem restrição de janela: não há relógio a mostrar. */
  | { tipo: "sem_restricao" }
  /** Dá para escrever livremente; `restanteMs` é quanto falta para fechar. */
  | { tipo: "aberta"; restanteMs: number }
  /**
   * Fechada: só modelo aprovado sai daqui.
   *
   * `fechadaHaMs` é HÁ QUANTO TEMPO fechou — não quando o cliente escreveu.
   * É a pergunta que o operador faz de verdade ("passei muito?"), e a distância
   * até o vencimento é o que decide se ainda vale insistir ou se a conversa
   * esfriou. `null` quando o cliente nunca escreveu: aí não houve fechamento, e
   * inventar um número seria descrever um prazo que nunca correu.
   */
  | { tipo: "fechada"; fechadaHaMs: number | null };

/** O estado da janela desta conversa, agora. */
export function estadoDaJanela(
  provider: string | null | undefined,
  lastInboundAt: string | null,
  agora: Date,
): EstadoDaJanela {
  if (!provider) return { tipo: "sem_restricao" };

  const caps = capabilitiesOf(provider as ChannelProvider);
  // `freeformOutsideWindow: true` = o canal aceita texto livre a qualquer hora.
  // Mostrar um relógio nele seria inventar uma urgência que não existe.
  if (caps.freeformOutsideWindow) return { tipo: "sem_restricao" };

  if (!lastInboundAt) return { tipo: "fechada", fechadaHaMs: null };

  const ultimo = new Date(lastInboundAt);
  const restanteMs = windowRemainingMs(agora, ultimo);
  if (restanteMs > 0) return { tipo: "aberta", restanteMs };

  // Quanto passou DEPOIS do vencimento, não desde a mensagem: os dois números
  // diferem em exatamente 24h, e o que o operador pergunta é "passei muito?".
  const fechadaHaMs = Math.max(0, agora.getTime() - (ultimo.getTime() + WINDOW_MS));
  return { tipo: "fechada", fechadaHaMs };
}

/**
 * Este canal consegue mandar texto livre AGORA — ou o que sair vai ser recusado
 * na entrega (issue #2595)?
 */
export function canalAceitaTextoLivreAgora(
  provider: string | null | undefined,
  lastInboundAt: string | null,
  agora: Date,
): boolean {
  let estado: EstadoDaJanela;
  try {
    estado = estadoDaJanela(provider, lastInboundAt, agora);
  } catch {
    return true;
  }
  return estado.tipo !== "fechada";
}

/** "23h 40m", "40m", "3m". */
export function formatarRestante(ms: number): string {
  const totalMin = Math.floor(ms / 60_000);
  if (totalMin < 1) return "menos de 1m";
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

/** "3d", "5h", "20m" — quanto tempo passou desde que fechou. */
export function formatarDecorrido(ms: number): string {
  const min = Math.floor(ms / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** Está perto de fechar? Muda a cor do selo, não o texto. */
export const LIMIAR_URGENTE_MS = 2 * 60 * 60 * 1000;

export { WINDOW_MS };
