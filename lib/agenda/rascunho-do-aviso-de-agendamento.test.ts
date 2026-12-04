import { describe, expect, it } from "vitest";

import {
  SEM_GRUPO,
  draftSenderConnection,
  changeNoticeDraft,
  appearsToBeNonBrazilianNumber,
  missingNoticeActivationRequirements,
  type AppointmentNoticeDraft,
} from "./rascunho-do-aviso-de-agendamento";

const CASE = { channel_session_id: "conexao-do-caso" };

function draft(
  partial: Partial<AppointmentNoticeDraft> = {},
): AppointmentNoticeDraft {
  return {
    usaNumeroDoCaso: false,
    canal: "conexao-a",
    telefone: "+5511999990000",
    grupo: "120363000000000001@g.us",
    ligado: true,
    ...partial,
  };
}

describe("the chosen group follows the sending connection (R1, issue #1)", () => {
  it("switching connections clears the group belonging to the previous connection", () => {
    const after = changeNoticeDraft(draft(), { canal: "conexao-b" }, CASE);
    expect(after.canal).toBe("conexao-b");
    expect(after.grupo).toBe(SEM_GRUPO);
  });

  it("enabling 'use the case-notice number' changes the connection and clears the group", () => {
    const after = changeNoticeDraft(draft(), { usaNumeroDoCaso: true }, CASE);
    expect(draftSenderConnection(after, CASE)).toBe("conexao-do-caso");
    expect(after.grupo).toBe(SEM_GRUPO);
  });

  it("disabling 'use the case-notice number' restores the own connection and clears the group", () => {
    const before = draft({ usaNumeroDoCaso: true });
    const after = changeNoticeDraft(before, { usaNumeroDoCaso: false }, CASE);
    expect(after.grupo).toBe(SEM_GRUPO);
  });

  it("choosing the same connection again retains the group", () => {
    const after = changeNoticeDraft(draft(), { canal: "conexao-a" }, CASE);
    expect(after.grupo).toBe("120363000000000001@g.us");
  });

  it("changing phone, group, or enabled state leaves everything else unchanged", () => {
    expect(changeNoticeDraft(draft(), { telefone: "+5511888880000" }, CASE).grupo).toBe(
      "120363000000000001@g.us",
    );
    expect(changeNoticeDraft(draft(), { grupo: "120363000000000002@g.us" }, CASE).grupo).toBe(
      "120363000000000002@g.us",
    );
    expect(changeNoticeDraft(draft(), { ligado: false }, CASE).grupo).toBe(
      "120363000000000001@g.us",
    );
  });

  it("without a case notice the switch does not change the connection and retains the group", () => {
    const after = changeNoticeDraft(draft(), { usaNumeroDoCaso: true }, null);
    expect(draftSenderConnection(after, null)).toBe("conexao-a");
    expect(after.grupo).toBe("120363000000000001@g.us");
  });

  it("without a chosen connection there is no sending connection", () => {
    expect(draftSenderConnection(draft({ canal: "" }), null)).toBeNull();
  });
});

describe("a number without +55 receives a non-blocking notice (owner adjustment, issue #1)", () => {
  const BRAZIL = "+5511999998888";

  it("a number starting with +55 receives no notice", () => {
    expect(appearsToBeNonBrazilianNumber("+5531998966398", BRAZIL)).toBe(false);
  });

  it("a number with another country code receives the notice", () => {
    expect(appearsToBeNonBrazilianNumber("+15551234567", BRAZIL)).toBe(true);
    expect(appearsToBeNonBrazilianNumber("+351912345678", BRAZIL)).toBe(true);
  });

  it("an empty or single-digit field receives no notice yet", () => {
    expect(appearsToBeNonBrazilianNumber("", BRAZIL)).toBe(false);
    expect(appearsToBeNonBrazilianNumber("+5", BRAZIL)).toBe(false);
  });

  it("an organization in another country does not see the Brazil notice", () => {
    expect(appearsToBeNonBrazilianNumber("+351912345678", "+351912345678")).toBe(false);
  });
});

describe("the disabled button explains what is missing (owner adjustment, issue #1)", () => {
  it("using the case-notice number leaves nothing missing", () => {
    expect(missingNoticeActivationRequirements({ usaNumeroDoCaso: true, conexaoOferecida: false, telefoneOk: false })).toBeNull();
  });

  it("without a connection or number, both are missing", () => {
    expect(missingNoticeActivationRequirements({ usaNumeroDoCaso: false, conexaoOferecida: false, telefoneOk: false })).toBe(
      "conexao_e_numero",
    );
  });

  it("only the connection is missing", () => {
    expect(missingNoticeActivationRequirements({ usaNumeroDoCaso: false, conexaoOferecida: false, telefoneOk: true })).toBe("conexao");
  });

  it("only the number is missing", () => {
    expect(missingNoticeActivationRequirements({ usaNumeroDoCaso: false, conexaoOferecida: true, telefoneOk: false })).toBe("numero");
  });

  it("with a connection and number nothing is missing", () => {
    expect(missingNoticeActivationRequirements({ usaNumeroDoCaso: false, conexaoOferecida: true, telefoneOk: true })).toBeNull();
  });
});
