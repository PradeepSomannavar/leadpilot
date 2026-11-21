import { describe, expect, it } from "vitest";

import { atividadeDaTransicao, gatilhoDaTransicao } from "./laco";

describe("gatilhoDaTransicao", () => {
  it("nascer pendente ou confirmado é o mesmo gatilho: foi marcado", () => {
    expect(gatilhoDaTransicao(null, "pending")).toBe("appointment.created");
    expect(gatilhoDaTransicao(null, "confirmed")).toBe("appointment.created");
  });

  it("confirmar um pendente emite gatilho, mesmo sem virar linha do tempo", () => {
    expect(gatilhoDaTransicao("pending", "confirmed")).toBe("appointment.confirmed");
    // A régua da timeline discorda de propósito — é o ponto deste módulo.
    expect(atividadeDaTransicao("pending", "confirmed")).toBeNull();
  });

  it("confirmar o que já estava confirmado não emite nada", () => {
    expect(gatilhoDaTransicao("confirmed", "confirmed")).toBeNull();
  });

  it("remarcar e cancelar emitem os seus", () => {
    expect(gatilhoDaTransicao("confirmed", "rescheduled")).toBe("appointment.rescheduled");
    expect(gatilhoDaTransicao("confirmed", "cancelled")).toBe("appointment.cancelled");
    expect(gatilhoDaTransicao("pending", "cancelled")).toBe("appointment.cancelled");
  });

  it("compareceu e faltou emitem os SEUS — uma vez cada (#1612)", () => {
    expect(gatilhoDaTransicao("confirmed", "completed")).toBe("appointment.completed");
    expect(gatilhoDaTransicao("confirmed", "no_show")).toBe("appointment.no_show");
    // Do PENDENTE também: compromisso que passou sem confirmação e foi
    // registrado no histórico é o mesmo fato para quem recebe o aviso.
    expect(gatilhoDaTransicao("pending", "completed")).toBe("appointment.completed");
  });

  it("nascer já cancelado ou concluído não é gatilho de nada", () => {
    expect(gatilhoDaTransicao(null, "cancelled")).toBeNull();
    expect(gatilhoDaTransicao(null, "completed")).toBeNull();
  });
});
