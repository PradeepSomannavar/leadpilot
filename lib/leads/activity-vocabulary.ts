
export type ActivityType =


  | "lead_created"
  | "stage_changed"

  | "agent_move_corrected"
  | "note"
  | "ai_turn"
  | "send_vetoed"
  | "handoff_triggered"
  | "handoff_resolved"
  | "next_action_approved"
  | "next_action_dismissed"
  | "lead_edited"
  | "lead_cooled"
  | "lead_reactivated"

  | "lead_reopened"
  | "reactivation_accepted"
  | "reactivation_dismissed"
  | "reactivation_expired"
  | "followup_scheduled"





  | "appointment_scheduled"
  | "appointment_rescheduled"
  | "appointment_cancelled"
  | "appointment_completed"
  | "appointment_no_show"
  | "followup_cancelled"

  | "followup_paused"
  | "followup_resumed"
  | "followup_snoozed"
  | "followup_step_skipped"
  | "demand_closed"
  | "promise_unowned"

  | "consent_declined"

  | "lead_disqualified"

  | "lead_needs_review"

  | "conversation_claimed"
  | "conversation_transferred"
  | "conversation_released"
  | "conversation_ai_paused"

  | "voice_call"

  | "voice_call_missed"

  | "voice_call_unanswered"

  | "payment_confirmed"

  | "task_created"
  | "task_completed"

  | "task_plan_applied"

  | "contacts_merged"

  | "moved_from_pipeline"
  | "proposal_drafted"
  | "proposal_sent"
  | "proposal_accepted"
  | "proposal_declined"
  | "proposal_expired"
  | "proposal_value_changed"

  | "proposal_followup_skipped"

  | "contact_marked_personal"
  | "contact_unmarked_personal"

  | "contact_field_auto_applied"
  /**
   * O DOCUMENTO ENTROU NO CARD (#3316) — o anexo (PDF, imagem) registrado em
   * `crm_lead_attachments` pela rota de anexos do negócio.
   *
   * Sem esta linha, o documento apareceria no card e sumiria da linha do tempo:
   * quem abre o negócio dias depois não vê QUANDO o voucher chegou, nem que era
   * aquele arquivo que sustentava a proposta de campo lida por IA. É a memória
   * do porquê daquela fila de revisão.
   *
   * O payload NÃO leva o conteúdo nem o texto do documento: chave do campo,
   * nome do arquivo, tipo. A leitura da IA não entra no vocabulário porque a
   * própria fila é a memória dela, com trecho e decisão por proposta.
   */
  | "document_attached"
  | "cold_call_result";

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  cold_call_result: "Cold call",
  lead_created: "Entered the pipeline",
  stage_changed: "Changed stage",
  agent_move_corrected: "Correction of what the assistant had done",
  note: "Note",
  ai_turn: "AI support",
  send_vetoed: "Send blocked",
  handoff_triggered: "Passed to a human",


  handoff_resolved: "Returned to automatic support",


  next_action_approved: "Next action approved",
  next_action_dismissed: "Next action discarded",

  lead_edited: "Deal data changed",


  lead_cooled: "Deal went cold",
  lead_reactivated: "Deal moved forward again",


  lead_reopened: "Lost deal reopened",

  reactivation_accepted: "Re-engagement approved",
  reactivation_dismissed: "Re-engagement discarded",
  reactivation_expired: "Re-engagement suggestion expired without a decision",


  followup_scheduled: "Follow-up scheduled",


  appointment_scheduled: "Appointment booked",
  appointment_rescheduled: "Appointment rescheduled",
  appointment_cancelled: "Appointment canceled",
  appointment_completed: "Appointment completed",
  appointment_no_show: "Didn't show up",
  followup_cancelled: "Follow-up canceled",


  followup_paused: "Follow-up paused",
  followup_resumed: "Follow-up resumed",
  followup_snoozed: "Follow-up postponed",
  followup_step_skipped: "Follow-up step skipped",


  promise_unowned: "Promise with no owner",


  demand_closed: "Case closed",
  consent_declined: "Contact consent declined in the form",
  lead_disqualified: "Disqualified in initial screening",
  lead_needs_review: "Awaiting human review",


  conversation_claimed: "Took over the conversation",
  conversation_transferred: "Transferred the conversation",
  conversation_released: "Released the conversation",


  conversation_ai_paused: "Paused automation",
  voice_call: "Voice call",
  voice_call_missed: "Missed voice call",
  voice_call_unanswered: "Unanswered voice call",
  payment_confirmed: "Payment confirmed by the provider's notice",
  task_created: "Tarefa combinada",
  task_completed: "Task completed",
  task_plan_applied: "Task plan applied",


  contacts_merged: "Duplicate contacts merged",
  moved_from_pipeline: "Came from another pipeline",
  proposal_drafted: "Proposal draft created",
  proposal_sent: "Sent proposal",
  proposal_accepted: "Proposal accepted",
  proposal_declined: "Proposal declined",
  proposal_expired: "Proposal expired without a decision",
  proposal_value_changed: "Deal value updated by the proposal",
  proposal_followup_skipped: "Automatic follow-up not scheduled",


  contact_marked_personal: "Marked as personal",
  contact_unmarked_personal: "Unmarked as personal",


  contact_field_auto_applied: "Phone number given by the client applied automatically",


  document_attached: "Document attached to the deal",
};


export const ACTIVITY_LABEL_FALLBACK = "Activity logged";


export function activityLabel(type: string): string {
  return ACTIVITY_LABELS[type as ActivityType] ?? ACTIVITY_LABEL_FALLBACK;
}


export type ActivityActorShape = "filled" | "ring" | "dashed";


export function actorShape(actorKind: string | null): ActivityActorShape {
  if (actorKind === "user" || actorKind === "contact") return "filled";
  if (actorKind === "ai") return "ring";
  return "dashed";
}


export function actorName(
  actorKind: string | null,
  names: { agente?: string | null; usuario?: string | null } = {},
  t: (text: string) => string = (text) => text,
): string {
  if (actorKind === "ai" && names.agente) return names.agente;
  if ((actorKind === "user" || actorKind === "contact") && names.usuario) return names.usuario;
  return t(actorLabel(actorKind));
}


export function actorLabel(actorKind: string | null): string {
  switch (actorKind) {
    case "user":
      return "You/team";
    case "ai":
      return "Agent";
    case "contact":
      return "Client";
    case "rule":
      return "Automation";
    case "system":
      return "System";
    default:
      return "Author not recorded";
  }
}


const NAME_OF_FIELD: Record<string, string> = {
  title: "the title",
  description: "the description",
  value_cents: "o valor",
  recurring_value_cents: "o valor recorrente",
  recurring_period: "a periodicidade",
  recurring_months: "the duration",
  currency: "a moeda",
  owner_user_id: "the person responsible",
  owner_agent_id: "the responsible agent",
  expected_close_date: "the expected close date",
  tags: "as tags",
  custom_fields: "the custom fields",
  lost_reason: "the loss reason",
  contact_id: "o contato",
};


export function listaLegivel(fields: string[]): string {
  const names = fields.map((c) => NAME_OF_FIELD[c] ?? c);
  if (names.length === 0) return "nada";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]!}`;
}
