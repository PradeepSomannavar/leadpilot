import type { ModelMessage } from "ai";

import type { Queryable } from "../../queue/queue";
import { buildCompromissosBlock } from "../compromissos-do-contato";

const TOOLS_OF_CALENDAR = new Set([
  "crm_list_appointments",
  "crm_find_free_slots",
  "crm_book_appointment",
  "crm_find_and_book_appointment",
  "crm_reschedule_appointment",
  "crm_cancel_appointment",
  "crm_confirm_appointment",
  "crm_set_appointment_outcome",
]);


export async function agendaNoFechamento(input: {
  db: Queryable;
  organizationId: string;
  contactId: string;
  agora: Date;
  blocoDaAbertura: string;
  mensagens: readonly ModelMessage[];
}): Promise<string> {
  const usedCalendar = input.mensagens.some(
    (m) =>
      m.role === "tool" &&
      m.content.some((p) => p.type === "tool-result" && TOOLS_OF_CALENDAR.has(p.toolName)),
  );
  if (!input.blocoDaAbertura && !usedCalendar) return "";



  const current = await buildCompromissosBlock(
    input.db,
    input.organizationId,
    input.contactId,
    input.agora,
  );
  return [
    "## Calendar checked after this turn's actions",
    "This reading is the current state of this contact's bookings. For date, time and booking status, it takes precedence over the previous summary and the opening block. Correct the records that disagree; keep requests and preferences as requests, without treating them as bookings.",
    current ||
      "No active future appointment was found for this contact. This doesn't tell you free times or erase past appointments.",
  ].join("\n");
}
