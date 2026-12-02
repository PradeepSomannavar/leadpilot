export type TomDoDesfecho = "success" | "warning" | "error" | "neutral";

export interface AgendamentoComMensagem {
  status: "agendada" | "encaminhada" | "falhou" | "cancelada";
  mensagem: { status: string } | null;
}

const LEFT = new Set(["sent", "delivered", "read"]);

export type Desfecho = "enviada" | "na_fila" | "falhou" | "cancelada";

export function desfechoDoAgendamento(a: AgendamentoComMensagem): { desfecho: Desfecho; tom: TomDoDesfecho } {
  if (a.status === "cancelada") return { desfecho: "cancelada", tom: "neutral" };
  if (a.status === "falhou" || a.mensagem?.status === "failed") return { desfecho: "falhou", tom: "error" };
  if (a.status === "encaminhada" && a.mensagem && LEFT.has(a.mensagem.status)) return { desfecho: "enviada", tom: "success" };
  return { desfecho: "na_fila", tom: "warning" };
}
