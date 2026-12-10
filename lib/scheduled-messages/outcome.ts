export type OutcomeTone = "success" | "warning" | "error" | "neutral";

export interface ScheduledMessage {
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  mensagem: { status: string } | null;
}

const LEFT = new Set(["sent", "delivered", "read"]);

export type Outcome = "enviada" | "na_fila" | "falhou" | "cancelada";

export function scheduledMessageOutcome(a: ScheduledMessage): { desfecho: Outcome; tom: OutcomeTone } {
  if (a.status === "cancelada") return { desfecho: "cancelada", tom: "neutral" };
  if (a.status === "falhou" || a.mensagem?.status === "failed") return { desfecho: "falhou", tom: "error" };
  if (a.status === "encaminhada" && a.mensagem && LEFT.has(a.mensagem.status)) return { desfecho: "enviada", tom: "success" };
  return { desfecho: "na_fila", tom: "warning" };
}
