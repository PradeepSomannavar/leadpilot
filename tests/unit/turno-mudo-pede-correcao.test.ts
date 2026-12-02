import { describe, expect, it } from "vitest";

import { CORRECAO_DO_TURNO_MUDO, turnoMudoPedeCorrecao } from "@/lib/agent-engine/agent/turno-mudo";

const MUDO = {
  tentativasDeEnvio: 0,
  vetoIrrevogavel: false,
  enviadas: 0,
  turnoDescartado: false,
  passouParaAEquipe: false,
  capDeEnvio: false,
};

describe("the silent shift asks for correction only when nothing explains the silence", () => {
  it("⭐ no submission, no attempt, no reason: asks for correction", () => {
    expect(turnoMudoPedeCorrecao(MUDO)).toBe(true);
  });

  it.each([
    ["algo saiu", { enviadas: 1 }],
    ["o turno foi descartado como obsoleto", { turnoDescartado: true }],
    ["a conversa foi passada à equipe", { passouParaAEquipe: true }],
    ["o cap de envio do número barrou", { capDeEnvio: true }],


    ["a cadeia vetou com um código que manda parar", { tentativasDeEnvio: 1, vetoIrrevogavel: true }],
  ])("silence with reason — %s: does not ask", (reason, change) => {
    expect(turnoMudoPedeCorrecao({ ...MUDO, ...change })).toBe(false);
  });

  it("⭐ acceptance test 10: attempts vetoed and NOTHING delivered — requests correction", () => {
    expect(
      turnoMudoPedeCorrecao({ ...MUDO, tentativasDeEnvio: 2 }),
      "tentativa vetada não entregou nada — o silêncio é defeito, não decisão",
    ).toBe(true);
  });

  it("the correction says what happened, tells you to use send_message and leaves deliberate silence possible", () => {
    expect(CORRECAO_DO_TURNO_MUDO).toContain("send_message");
    expect(CORRECAO_DO_TURNO_MUDO).toContain("text written outside send_message doesn't reach them.");
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/If you have something to say to the customer \(reply, question, summary of the request\), call send_message now, in the conversation's language, with the final text\./);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/If you decided on purpose not to reply, finish without calling anything/);
  });

  it("⭐ when the veto is AGENDA, the correction teaches you to MOVE the commitment — never create another", () => {
    expect(CORRECAO_DO_TURNO_MUDO).toContain("crm_list_appointments");
    expect(CORRECAO_DO_TURNO_MUDO).toContain("crm_reschedule_appointment");
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/find it with crm_list_appointments using ONLY the contact_id — without `dia`, because the day you guess returns an empty list and you won't find the appointment — and MOVE the same appointment with crm_reschedule_appointment\./);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/crm_find_and_book_appointment/);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/they create a SECOND appointment and leave the old one in place\./);

    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/Only after the calendar has actually changed/);
  });
});
