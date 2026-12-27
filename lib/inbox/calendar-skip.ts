import { MOTIVO_DO_PULO } from "@/lib/calendar/choice-in-send";
import type { Message } from "@/lib/types/messaging";


export const JUMP_KEY = "pulo_da_agenda";

export interface CalendarJump {

  appointment_id: string | null;

  motivo: MeasuredReason | null;

  titulo: string | null;
}

export const MEASURED_REASONS = ["agendado", "em_atendimento", "presenca_pendente"] as const;
export type MeasuredReason = (typeof MEASURED_REASONS)[number];

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function reasonKnown(value: string | null): MeasuredReason | null {
  return value && (MEASURED_REASONS as readonly string[]).includes(value) ? (value as MeasuredReason) : null;
}


export function calendarJumpFromMessage(
  message: Pick<Message, "status" | "error_code" | "metadata">,
): CalendarJump | null {
  if (message.status !== "failed" || message.error_code !== MOTIVO_DO_PULO) return null;
  const raw = (message.metadata ?? {})[JUMP_KEY];
  const snapshot =
    raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    appointment_id: text(snapshot.appointment_id),
    motivo: reasonKnown(text(snapshot.motivo)),
    titulo: text(snapshot.titulo),
  };
}


export function appointmentHref(skip: CalendarJump): string | null {
  return skip.appointment_id ? `/app/calendar?compromisso=${skip.appointment_id}` : null;
}


export function jumpSnapshot(skip: {
  appointment_id: string | null;
  motivo: string;
  titulo: string | null;
}): Record<string, unknown> {
  return { appointment_id: skip.appointment_id, motivo: skip.motivo, titulo: skip.titulo };
}
