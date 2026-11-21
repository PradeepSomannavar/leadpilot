import { describe, expect, it } from "vitest";

import {
  crmBookAppointment,
  crmFindAndBookAppointment,
  crmFindFreeSlots,
  crmListAppointments,
  crmRescheduleAppointment,
} from "@/lib/mcp/tools/agendamento";

describe("a descrição de marcar empurra quem deve remarcar para a ferramenta certa", () => {
  it("⭐ find_and_book não se declara caminho preferido sem mandar remarcar de volta", () => {
    const d = crmFindAndBookAppointment.description;
    // A frase que o modelo obedeceu no teste 10 ("é o caminho preferido") só é
    // aceita AO LADO da ressalva: sem ela, a ferramenta vence o prompt.
    if (d.includes("caminho preferido")) {
      expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
      expect(d).toContain("crm_reschedule_appointment");
    }
    // De qualquer forma, a ressalva precisa existir — mesmo sem a frase acima.
    expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
    expect(d).toContain("crm_reschedule_appointment");
  });

  it("⭐ find_and_book diz para NÃO usar quando já existe compromisso marcado", () => {
    // O gatilho é a EXISTÊNCIA do compromisso, não a forma da frase: a cliente
    // pode dizer "muda minha manicure pra sexta" sem repetir dia e hora.
    expect(crmFindAndBookAppointment.description).toMatch(
      /j[áa].*compromisso.*(marcado|existe)|compromisso j[áa] marcado/i,
    );
  });

  it("reschedule diz de onde vem o appointment_id — e o id não sobrevive sozinho", () => {
    const d = crmRescheduleAppointment.description;
    expect(d).toContain("crm_list_appointments");
    // Sem `dia`: o dia chutado devolve lista vazia (medido nos turnos 1 e 2 do
    // teste 10 — 34 bytes — enquanto o compromisso estava noutro dia).
    const id = (crmRescheduleAppointment.inputSchema as { appointment_id: { description?: string } })
      .appointment_id;
    expect(id.description ?? "").toContain("crm_list_appointments");
    expect(id.description ?? "").toContain("the appointment, coming from `crm_list_appointments` without `dia` for this conversation — a guessed `dia` returns an empty list and the appointment doesn't show up.");
  });

  // ── Rodada 2 (26/10, tarde): a remarcação AGORA é roteada certa, mas MORRE ──
  // no meio. Dois pontos medidos com o fixture já corrigido:
  it("⭐ find_free_slots ensina a RECEITA da remarcação no momento em que é chamada", () => {
    const d = crmFindFreeSlots.description;
    expect(d).toMatch(/RESCHEDULING — the customer ALREADY has an appointment and asks for another day or time:/i);
    expect(d).toContain("crm_list_appointments");
    expect(d).toContain("crm_reschedule_appointment");
    // A pergunta de ação é o contrato com o turno do aceite: sem ela, o "pode
    // confirmar as 9h" da cliente não mapeia em "mover agora".
    expect(d).toContain("first find it with `crm_list_appointments` (without `dia` for this conversation) and, with the free slot from here, close with the action question — \"I'll move your [service] to [day] at [time] — shall I apply it?\" — never \"do you want to confirm?\":");
    // E o aceite tem que MOVER nesta resposta, não oferecer de novo.
    expect(d).toMatch(/mesma resposta/i);
  });

  it("⭐ list_appointments diz que na remarcação a lista NÃO é o fim do turno", () => {
    const d = crmListAppointments.description;
    expect(d).toMatch(/When RESCHEDULING this list is step 1, NOT the end of the turn:/i);
    expect(d).toContain("crm_find_free_slots");
    expect(d).toContain("crm_reschedule_appointment");
    // Mover ANTES de falar com a cliente: a ordem é o que falta.
    expect(d).toMatch(/antes de (falar com|responder ao) cliente|s[óo] ent[ãa]o responda/i);
  });

  // ── Rodada 3 (27/10): a duplicata VOLTOU pela irmã sem aviso ──────────────
  it("⭐ book_appointment (o caminho do horário ESCOLHIDO) também manda remarcar de volta", () => {
    const d = crmBookAppointment.description;
    expect(d).toMatch(/⚠️ It's NOT for RESCHEDULING:/i);
    expect(d).toContain("crm_reschedule_appointment");
    // O gatilho é a EXISTÊNCIA do compromisso (mesma régua do irmão), não a
    // forma da frase: "muda minha manicure pra sexta" não repete dia e hora.
    expect(d).toMatch(/j[áa].*compromisso.*(marcado|existe)|compromisso j[áa] marcado/i);
    // E o id não atravessa mensagens: sem localizar de novo não há o que mover.
    expect(d).toContain("crm_list_appointments");
  });
});
