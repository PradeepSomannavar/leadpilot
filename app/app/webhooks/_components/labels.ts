import type { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";

export type TriggerEvent = (typeof TRIGGER_EVENTS)[number];
export type ActionType =
  | "create_or_move_lead"
  | "send_whatsapp_message"
  | "send_email"
  | "send_ai_message"
  | "add_tag"
  | "remove_tag"
  | "assign_owner"
  | "call_webhook"
  | "start_message_flow"
  | "create_task"
  | "apply_task_plan"
  // #3727 — grava a data do comparecimento num campo de data do negócio; quem
  // conta os dias é a regra do gatilho de data do funil (#989).
  | "set_lead_date_field"
  // #2642 — o único destino que não é o lead: a EQUIPE.
  | "notify_team"
  // #3881 — a automação escolhe a FILA da conversa (módulo `setores`).
  | "define_sector";

export const TRIGGER_LABELS: Record<TriggerEvent, string> = {
  "lead.created": "When a new contact comes in (webhook)",
  "lead.stage_changed": "When a lead changes stage",
  "lead.won": "When a deal is won",
  "lead.lost": "When a deal is lost",
  "lead.reopened": "When a closed lead is reopened",
  "lead.assigned": "When the lead owner changes",
  "message.received": "When a WhatsApp message arrives",
  "message.failed": "When a message isn't delivered",
  "lead.tag_added": "When a lead gets a tag",
  "contact.tag_added": "When a contact gets a tag",
  "contact.phone_added": "When a contact gets a phone number",
  "appointment.created": "When an appointment is scheduled",
  "appointment.confirmed": "When a pending appointment is confirmed",
  "appointment.rescheduled": "When an appointment is rescheduled",
  "appointment.cancelled": "When an appointment is canceled",
  "appointment.completed": "When someone attends the appointment",
  "appointment.no_show": "When someone misses the appointment",
  "contact.birthday": "On a contact's birthday",
  "lead.date_field_due": "When N days are left until a pipeline date",
  "lead.silent_for": "When it goes N days without a message",
  "lead.stage_stale": "When a lead stays N days in the same stage",
  "lead.updated": "When a deal is changed",
  "voice_call.missed": "When an incoming call isn't answered",
};

export const ACTION_LABELS: Record<ActionType, string> = {
  create_or_move_lead: "Create/move lead in the pipeline",
  send_whatsapp_message: "Send WhatsApp message",
  send_email: "Send email",
  send_ai_message: "Message written by the AI",
  add_tag: "Add tag",
  remove_tag: "Remove tag",
  assign_owner: "Assign to an agent",
  call_webhook: "Notify another system (webhook)",
  start_message_flow: "Start message flow",
  create_task: "Create internal task (no message to the client)",
  apply_task_plan: "Apply a task plan to the deal",
  set_lead_date_field: "Save the appointment date in a deal field",
  notify_team: "Team message (won deal summary)",
  define_sector: "Set the conversation's department",
};

const MODULO_DA_ACAO: Partial<Record<ActionType, OptionalModule>> = { define_sector: "setores" };

export function offeredAction(tipo: ActionType, modulosLigados: readonly string[] | undefined): boolean {
  const modulo = MODULO_DA_ACAO[tipo];
  return !modulo || (modulosLigados ?? []).includes(modulo);
}

const CAPACIDADE_DO_GATILHO: Partial<Record<TriggerEvent, OrganizationCapability>> = {
  "voice_call.missed": "telefonia",
};

export function offeredTrigger(
  ev: TriggerEvent,
  capacidadesLigadas: readonly string[] | undefined,
  atual?: string,
): boolean {
  const capacidade = CAPACIDADE_DO_GATILHO[ev];
  return !capacidade || ev === atual || (capacidadesLigadas ?? []).includes(capacidade);
}
