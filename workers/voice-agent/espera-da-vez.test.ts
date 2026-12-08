import { describe, expect, it } from "vitest";

import { turnWait } from "./espera-da-vez";

describe("esperaDaVez", () => {
  it("sem variável, mantém o padrão paciente", () => {
    expect(turnWait(undefined)).toBe("low");
    expect(turnWait("")).toBe("low");
    expect(turnWait("   ")).toBe("low");
  });

  it("aceita os quatro valores da Realtime API, sem ligar para caixa e espaço", () => {
    expect(turnWait("auto")).toBe("auto");
    expect(turnWait("medium")).toBe("medium");
    expect(turnWait(" HIGH ")).toBe("high");
    expect(turnWait("low")).toBe("low");
  });

  it("valor desconhecido cai no padrão em vez de ir para a API", () => {
    expect(turnWait("rapido")).toBe("low");
    expect(turnWait("0.5")).toBe("low");
  });
});
