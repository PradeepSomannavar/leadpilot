export type TaskSourceKind = "promised_proposal" | "promised_followup";

export const TASK_SOURCE_LABELS: Record<TaskSourceKind, string> = {
  promised_proposal: "Proposal promise detected by the assistant",
  promised_followup: "Commitment detected by the assistant",
};

export const ORIGEM_ADIAMENTO_DA_PROSPECCAO = "prospeccao:adiamento" as const;
