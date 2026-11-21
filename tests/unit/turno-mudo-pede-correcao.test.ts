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

describe("o turno mudo pede correção só quando nada explica o silêncio", () => {
  it("⭐ nenhum envio, nenhuma tentativa, nenhuma razão: pede correção", () => {
    expect(turnoMudoPedeCorrecao(MUDO)).toBe(true);
  });

  it.each([
    ["algo saiu", { enviadas: 1 }],
    ["o turno foi descartado como obsoleto", { turnoDescartado: true }],
    ["a conversa foi passada à equipe", { passouParaAEquipe: true }],
    ["o cap de envio do número barrou", { capDeEnvio: true }],
    // opt-out / contato interno / equipe / LGPD: o veto diz "encerre sem tentar de
    // novo" — a correção mandaria o modelo tentar de novo, contra o veto.
    ["a cadeia vetou com um código que manda parar", { tentativasDeEnvio: 1, vetoIrrevogavel: true }],
  ])("silêncio com razão — %s: não pede", (_razao, mudanca) => {
    expect(turnoMudoPedeCorrecao({ ...MUDO, ...mudanca })).toBe(false);
  });

  it("⭐ teste 10 do aceite: tentativas vetadas e NADA entregue — pede correção", () => {
    expect(
      turnoMudoPedeCorrecao({ ...MUDO, tentativasDeEnvio: 2 }),
      "tentativa vetada não entregou nada — o silêncio é defeito, não decisão",
    ).toBe(true);
  });

  it("a correção diz o que aconteceu, manda usar send_message e deixa o silêncio deliberado possível", () => {
    expect(CORRECAO_DO_TURNO_MUDO).toContain("send_message");
    expect(CORRECAO_DO_TURNO_MUDO).toContain("text written outside send_message doesn't reach them.");
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/If you have something to say to the customer \(reply, question, summary of the request\), call send_message now, in the conversation's language, with the final text\./);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/If you decided on purpose not to reply, finish without calling anything/);
  });

  it("⭐ quando o veto é de AGENDA, a correção ensina a MOVER o compromisso — nunca criar outro", () => {
    expect(CORRECAO_DO_TURNO_MUDO).toContain("crm_list_appointments");
    expect(CORRECAO_DO_TURNO_MUDO).toContain("crm_reschedule_appointment");
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/find it with crm_list_appointments using ONLY the contact_id — without `dia`, because the day you guess returns an empty list and you won't find the appointment — and MOVE the same appointment with crm_reschedule_appointment\./);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/crm_find_and_book_appointment/);
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/they create a SECOND appointment and leave the old one in place\./);
    // …e a ordem continua sendo: mudar a agenda PRIMEIRO, responder DEPOIS.
    expect(CORRECAO_DO_TURNO_MUDO).toMatch(/Only after the calendar has actually changed/);
  });
});
