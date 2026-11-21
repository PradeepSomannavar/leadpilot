/** Capacidades de AGENDA — consultar horário e marcar compromisso. */
import { declararTools } from "./tipos";

export const TOOLS_AGENDAMENTO = declararTools([
  {
    // A PRIMEIRA da lista porque é o primeiro passo do fluxo — e porque a
    // ausência dela era o defeito.
    name: "crm_list_event_types",
    category: "read",
    rotulo: "View what the company offers",
    explicacao:
      "Shows the appointment types that can be booked, how long each one takes and how it's done, so the AI agent talks about what really exists.",
    oQueToca: "Team calendar",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_find_free_slots",
    category: "read",
    rotulo: "View free time slots on the calendar",
    explicacao:
      "Shows the time slots when an agent is available, already subtracting their days off, what they already have booked, and their personal calendar commitments.",
    oQueToca: "Team calendar",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_list_appointments",
    category: "read",
    rotulo: "View scheduled appointments",
    explicacao:
      "Lists a client's scheduled appointments, for a day or a period of up to 62 days, with the status of each one: scheduled, completed, or canceled.",
    oQueToca: "Team calendar",
    risco: "seguro",
    pacotes: ["vender"],
  },
  {
    name: "crm_find_and_book_appointment",
    category: "write",
    rotulo: "Check whether the time is free and book it right away",
    explicacao:
      "Checks the time the customer asked for and, if it's free, reserves it right in the same conversation — instead of only looking it up and depending on a second decision to book.",
    oQueToca: "Team calendar",
    // `atencao`, igual a `crm_book_appointment`: o que ela faz a mais é a
    // consulta, e o efeito que persiste é o mesmo marcar — que se desfaz.
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_book_appointment",
    category: "write",
    rotulo: "Schedule an appointment or session",
    explicacao:
      "Reserves an agent's time slot to see the client. The person now counts on that time slot, so it isn't just an internal record.",
    oQueToca: "Team calendar",
    // `atencao` e não `critico`: marcar errado se desfaz — remarca ou desmarca.
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_reschedule_appointment",
    category: "write",
    rotulo: "Reschedule an appointment",
    explicacao:
      "Moves an already scheduled appointment to another time, keeping the same client and the same appointment type.",
    oQueToca: "Team calendar",
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_confirm_appointment",
    category: "write",
    rotulo: "Confirm a scheduled appointment",
    explicacao:
      "Confirms a time slot that was waiting on the person's response, so the team knows they're really coming.",
    oQueToca: "Team calendar",
    // `atencao` e não `critico`: confirmar errado se desfaz — remarca ou desmarca.
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_set_appointment_outcome",
    category: "write",
    rotulo: "Record whether the person showed up or missed it",
    explicacao:
      "Records what happened at a time slot that's already passed: whether the person was seen, or didn't show up.",
    oQueToca: "Team calendar",
    // `atencao`: registrar falta devolve o horário para outra pessoa, mas o
    // sistema recusa fazer isso antes da hora — a guarda mora no handler.
    risco: "atencao",
    pacotes: ["vender"],
  },
  {
    name: "crm_cancel_appointment",
    category: "write",
    rotulo: "Cancel an appointment",
    explicacao:
      "Cancels a scheduled appointment and frees up that time slot for someone else to take, which can't be undone.",
    oQueToca: "Team calendar",
    // ⚠️ `critico` INVERTE a intuição, e a régua do repo decide sozinha: crítico é
    // "efeito que não dá para desfazer". Marcar errado se desfaz;
    risco: "critico",
    pacotes: ["vender"],
  },
]);
