import { describe, expect, it } from "vitest";
import { criarEfeitoDasEscrituras } from "./efeito-das-escritas";

const receipt = {
  id: "11111111-1111-4111-8111-111111111111",
  status: "confirmed",
  starts_at: "2026-12-10T13:00:00Z",
  ends_at: "2026-12-10T13:30:00Z",
  revision: 1,
};

describe("calendar receipts in the turn collector", () => {
  it("retains the bridge receipt separately from the effect boolean", () => {
    const effects = criarEfeitoDasEscrituras();
    const generation = effects.iniciarAgendamento();
    effects.registrarRecibosDeAgendamento(generation, { marcado: true, compromisso: receipt });
    expect(effects.recibosDeAgendamento()).toEqual([receipt]);
    expect(effects.produziuEfeito("crm_book_appointment")).toBe(false);
    expect(criarEfeitoDasEscrituras().recibosDeAgendamento()).toEqual([]);
  });

  it.each([
    { marcado: false, compromisso: receipt },
    { marcado: true, compromisso: { ...receipt, status: "pending" } },
    { marcado: true, compromisso: { ...receipt, status: "unknown" } },
    { marcado: true, compromisso: { ...receipt, ends_at: "inválido" } },
    { marcado: true, compromisso: { ...receipt, revision: undefined } },
    { marcado: true, compromisso: { ...receipt, human_confirmation: "check_human_record" } },
    { marcado: true, compromisso: receipt, agenda_externa_nunca_lida: true },
    { marcado: true, compromisso: receipt, aguarda_confirmacao: true },
    { mensagem: JSON.stringify(receipt) },
    { error: "falha", compromisso: receipt },
    { resultado_incerto: true, compromisso: receipt },
  ])("does not turn invalid/pending/uncertain returns into confirmation: %j", (result) => {
    const effects = criarEfeitoDasEscrituras();
    const generation = effects.iniciarAgendamento();
    effects.registrarRecibosDeAgendamento(generation, result);
    expect(effects.recibosDeAgendamento()).toEqual([]);
  });

  it("a new attempt invalidates the prior one even on failure; old replies cannot resurrect it", () => {
    const effects = criarEfeitoDasEscrituras();
    const first = effects.iniciarAgendamento();
    effects.registrarRecibosDeAgendamento(first, { marcado: true, compromisso: receipt });
    effects.iniciarAgendamento();
    expect(effects.recibosDeAgendamento()).toEqual([]);
    effects.registrarRecibosDeAgendamento(first, { marcado: true, compromisso: receipt });
    expect(effects.recibosDeAgendamento()).toEqual([]);
  });

  it("returns copies: editing a result/read cannot fabricate another receipt", () => {
    const effects = criarEfeitoDasEscrituras();
    const result = { marcado: true, compromisso: { ...receipt } };
    effects.registrarRecibosDeAgendamento(effects.iniciarAgendamento(), result);
    result.compromisso.starts_at = "2026-12-11T13:00:00Z";
    const read = effects.recibosDeAgendamento();
    read[0]!.starts_at = "2026-12-12T13:00:00Z";
    expect(effects.recibosDeAgendamento()).toEqual([receipt]);
  });
});
