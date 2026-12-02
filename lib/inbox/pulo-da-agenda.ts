import { MOTIVO_DO_PULO } from "@/lib/agenda/escolha-no-envio";
import type { Message } from "@/lib/types/messaging";


export const CHAVE_DO_PULO = "pulo_da_agenda";

export interface PuloDaAgenda {

  appointment_id: string | null;

  motivo: MotivoMedido | null;

  titulo: string | null;
}

export const MOTIVOS_MEDIDOS = ["agendado", "em_atendimento", "presenca_pendente"] as const;
export type MotivoMedido = (typeof MOTIVOS_MEDIDOS)[number];

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function reasonKnown(value: string | null): MotivoMedido | null {
  return value && (MOTIVOS_MEDIDOS as readonly string[]).includes(value) ? (value as MotivoMedido) : null;
}


export function puloDaAgendaDaMensagem(
  message: Pick<Message, "status" | "error_code" | "metadata">,
): PuloDaAgenda | null {
  if (message.status !== "failed" || message.error_code !== MOTIVO_DO_PULO) return null;
  const raw = (message.metadata ?? {})[CHAVE_DO_PULO];
  const snapshot =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    appointment_id: text(snapshot.appointment_id),
    motivo: reasonKnown(text(snapshot.motivo)),
    titulo: text(snapshot.titulo),
  };
}


export function hrefDoCompromisso(skip: PuloDaAgenda): string | null {
  return skip.appointment_id ? `/app/agenda?compromisso=${skip.appointment_id}` : null;
}


export function retratoDoPulo(skip: {
  appointment_id: string | null;
  motivo: string;
  titulo: string | null;
}): Record<string, unknown> {
  return { appointment_id: skip.appointment_id, motivo: skip.motivo, titulo: skip.titulo };
}
