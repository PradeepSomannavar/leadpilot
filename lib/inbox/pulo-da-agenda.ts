import { MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";
import type { Message } from "@/lib/types/messaging";

/** A MENSAGEM QUE O FLUXO MANDOU PULAR POR CAUSA DA AGENDA (#3848). */
export const CHAVE_DO_PULO = "pulo_da_agenda";

export interface PuloDaAgenda {
  /** O compromisso que barrou o envio. Nulo quando a linha é anterior ao retrato. */
  appointment_id: string | null;
  /**
   * O que a guarda mediu: `agendado` (ainda vai acontecer), `em_atendimento`
   * (acontecendo agora) ou `presenca_pendente` (terminou e a presença não foi …
   */
  motivo: MotivoMedido | null;
  /** Título do compromisso no instante do pulo — dado do momento, sem releitura. */
  titulo: string | null;
}

export const MOTIVOS_MEDIDOS = ["agendado", "em_atendimento", "presenca_pendente"] as const;
export type MotivoMedido = (typeof MOTIVOS_MEDIDOS)[number];

function texto(valor: unknown): string | null {
  return typeof valor === "string" && valor.trim() ? valor : null;
}

function motivoConhecido(valor: string | null): MotivoMedido | null {
  return valor && (MOTIVOS_MEDIDOS as readonly string[]).includes(valor) ? (valor as MotivoMedido) : null;
}

/** O pulo da agenda nesta mensagem, ou `null` quando ela não é um pulo. */
export function puloDaAgendaDaMensagem(
  mensagem: Pick<Message, "status" | "error_code" | "metadata">,
): PuloDaAgenda | null {
  if (mensagem.status !== "failed" || mensagem.error_code !== MOTIVO_DO_PULO) return null;
  const bruto = (mensagem.metadata ?? {})[CHAVE_DO_PULO];
  const retrato =
    bruto && typeof bruto === "object" && !Array.isArray(bruto) ? (bruto as Record<string, unknown>) : {};
  return {
    appointment_id: texto(retrato.appointment_id),
    motivo: motivoConhecido(texto(retrato.motivo)),
    titulo: texto(retrato.titulo),
  };
}

/**
 * O compromisso que barrou, na MESMA rota que o Histórico da agenda e o Radar
 * já usam (`/app/agenda?compromisso=<id>`). Sem id não há para onde levar:
 */
export function hrefDoCompromisso(pulo: PuloDaAgenda): string | null {
  return pulo.appointment_id ? `/app/agenda?compromisso=${pulo.appointment_id}` : null;
}

/**
 * O retrato que o produtor grava. Fica aqui, ao lado do leitor, para os dois
 * lados da mesma chave não divergirem no nome do campo.
 */
export function retratoDoPulo(pulo: {
  appointment_id: string | null;
  motivo: string;
  titulo: string | null;
}): Record<string, unknown> {
  return { appointment_id: pulo.appointment_id, motivo: pulo.motivo, titulo: pulo.titulo };
}
