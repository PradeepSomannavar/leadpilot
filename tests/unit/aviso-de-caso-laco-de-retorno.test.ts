import { describe, expect, it } from "vitest";

import { medirLacoDoAviso, type CasoParaOLaco } from "@/lib/escalacao/laco-do-aviso";

const T = (minutes: number) => new Date(Date.UTC(2026, 8, 18, 12, 0, 0) + minutes * 60_000).toISOString();

function caseValue(patch: Partial<CasoParaOLaco> & { caseId: string }): CasoParaOLaco {
  return { abertoEm: T(0), avisoSaiuEm: null, primeiraAcaoHumanaEm: null, ...patch };
}

describe("a mediana", () => {
  it("separate the two groups and count how many have not yet had human action", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", avisoSaiuEm: T(1), primeiraAcaoHumanaEm: T(10) }),
      caseValue({ caseId: "b", avisoSaiuEm: T(1), primeiraAcaoHumanaEm: T(20) }),
      caseValue({ caseId: "c", avisoSaiuEm: T(1) }),
      caseValue({ caseId: "d", primeiraAcaoHumanaEm: T(120) }),
      caseValue({ caseId: "e", primeiraAcaoHumanaEm: T(240) }),
    ]);

    expect(loop.comAviso).toEqual({ casos: 3, respondidos: 2, medianaMinutos: 15 });
    expect(loop.semAviso).toEqual({ casos: 2, respondidos: 2, medianaMinutos: 180 });
  });

  it("is median and not average — a weekend affair does not decide the number", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", avisoSaiuEm: T(0), primeiraAcaoHumanaEm: T(5) }),
      caseValue({ caseId: "b", avisoSaiuEm: T(0), primeiraAcaoHumanaEm: T(10) }),
      caseValue({ caseId: "c", avisoSaiuEm: T(0), primeiraAcaoHumanaEm: T(4320) }),
    ]);

    expect(loop.comAviso.medianaMinutos).toBe(10);
  });

  it("empty sample returns `null`, never zero — zero would assert instant answer", () => {
    const loop = medirLacoDoAviso([caseValue({ caseId: "a", avisoSaiuEm: T(1) })]);
    expect(loop.comAviso.medianaMinutos).toBeNull();
    expect(loop.semAviso).toEqual({ casos: 0, respondidos: 0, medianaMinutos: null });
    expect(medirLacoDoAviso([]).medianaAteOAvisoMinutos).toBeNull();
  });
});

describe("the ruler is the SAME in both groups", () => {
  it("the warned group counts `opened_at`, not `enviado_em`", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", avisoSaiuEm: T(30), primeiraAcaoHumanaEm: T(40) }),
    ]);
    expect(loop.comAviso.medianaMinutos).toBe(40);
  });

  it("the delivery delay doesn't disappear: it becomes a number ITSELF", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", avisoSaiuEm: T(30), primeiraAcaoHumanaEm: T(40) }),
      caseValue({ caseId: "b", avisoSaiuEm: T(10), primeiraAcaoHumanaEm: T(50) }),
    ]);
    expect(loop.medianaAteOAvisoMinutos).toBe(20);
  });
});

describe("crooked die is OUTSIDE the sample", () => {
  it("human action prior to opening the case does not enter", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", abertoEm: T(60), primeiraAcaoHumanaEm: T(10) }),
      caseValue({ caseId: "b", abertoEm: T(0), primeiraAcaoHumanaEm: T(30) }),
    ]);
    expect(loop.semAviso).toEqual({ casos: 2, respondidos: 1, medianaMinutos: 30 });
  });

  it("illegible stamp does not enter, and does not knock down the account", () => {
    const loop = medirLacoDoAviso([
      caseValue({ caseId: "a", primeiraAcaoHumanaEm: "nao-e-data" }),
      caseValue({ caseId: "b", primeiraAcaoHumanaEm: T(30) }),
    ]);
    expect(loop.semAviso.respondidos).toBe(1);
    expect(loop.semAviso.medianaMinutos).toBe(30);
  });
});
