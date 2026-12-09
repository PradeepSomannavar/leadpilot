import { describe, expect, it } from "vitest";
import { calculateReadiness, type ReadinessInput } from "./prontidao";

const ALL_OK: ReadinessInput = {
  temContato: true,
  temEscopo: true,
  temPrazo: true,
  temPrecoDefinido: true,
  temPagamento: true,
  temValidade: true,
  temConteudoCompleto: true,
};

describe("calcularProntidao — nunca promove a pronta_para_envio faltando um item", () => {
  it("tudo presente: pronta_para_envio, checklist inteiro true", () => {
    const r = calculateReadiness(ALL_OK);
    expect(r.status).toBe("pronta_para_envio");
    expect(Object.values(r.checklist).every(Boolean)).toBe(true);
  });

  it("falta só o prazo: NÃO fica pronta_para_envio (Review Focus — um item barra o total)", () => {
    const r = calculateReadiness({ ...ALL_OK, temPrazo: false });
    expect(r.status).not.toBe("pronta_para_envio");
    expect(r.checklist.prazo).toBe(false);
  });

  it("falta contato ou escopo (o básico): incompleta, não pronta_para_revisao", () => {
    expect(calculateReadiness({ ...ALL_OK, temContato: false }).status).toBe("incompleta");
    expect(calculateReadiness({ ...ALL_OK, temEscopo: false }).status).toBe("incompleta");
  });

  it("tem o básico (contato+escopo) mas falta algo de envio: pronta_para_revisao", () => {
    const r = calculateReadiness({ ...ALL_OK, temPagamento: false });
    expect(r.status).toBe("pronta_para_revisao");
  });
});
