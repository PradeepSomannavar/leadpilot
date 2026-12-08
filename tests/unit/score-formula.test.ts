import { describe, expect, it } from "vitest";

import { calculateScore, FORMULA_V, type LeadSignals } from "@/lib/leads/score-formula";
import { BAND_LIMITS } from "@/lib/kanban/score-band";

function signals(over: Partial<LeadSignals> = {}): LeadSignals {
  return {
    commitments: [],
    objections: [],
    checkpointId: "ck-1",
    qualification: {},
    risco: "em_dia",
    status: "open",
    bandAnterior: null,
    ...over,
  };
}

describe("score formula", () => {
  it("lead without content does NOT get a score — and what is missing is said", () => {
    const r = calculateScore(signals({ risco: "em_dia" }));
    expect(r.score).toBeNull();
    expect(r.semSinal).toBe("sem_conteudo");
  });

  it("null and ZERO are different things", () => {


    const r = calculateScore(signals());
    expect(r.score).toBeNull();
    expect(r.score).not.toBe(0);
  });

  it("content without quotable support is also a refusal", () => {
    const r = calculateScore(
      signals({ commitments: ["fecha semana que vem", "assina hoje"], checkpointId: null }),
    );
    expect(r.score).toBeNull();
    expect(r.semSinal).toBe("sem_lastro_citavel");
  });

  it("the reason cites the installments that changed the number", () => {
    const r = calculateScore(
      signals({
        commitments: ["assinou proposta"],
        objections: ["achou caro"],
        qualification: { need: "automatizar", budget: "5k" },
        risco: "em_dia",
      }),
    );

    expect(r.score).toBe(54);


    expect(r.reason).toContain("customer commitment");
    expect(r.reason).toContain("qualification items");
    expect(r.reason).toContain("conversation up to date");
    expect(r.reason).toContain("another factor");
    expect(r.reason.split(",").length).toBe(4);
  });

  it("the ratio is ordered by what weighed MOST", () => {


    const r = calculateScore(
      signals({ commitments: ["a", "b", "c"], objections: ["x"], risco: "em_dia" }),
    );
    expect(r.reason.indexOf("customer commitments")).toBeLessThan(
      r.reason.indexOf("open objection"),
    );
  });

  it("parcel that was not weighed is NOT mentioned", () => {

    const r = calculateScore(signals({ commitments: ["fecha amanhã", "manda contrato"], risco: "em_voo" }));
    expect(r.reason).not.toContain("objeç");
    expect(r.reason).not.toContain("qualificação");
  });

  it("the evidence points to the checkpoint WITHIN the factor, not in a separate list", () => {
    const r = calculateScore(signals({ commitments: ["ok", "beleza"], checkpointId: "ck-42" }));
    const withAncora = (r.evidence.factors ?? []).filter((f) => f.ancora);
    expect(withAncora.length).toBeGreaterThan(0);
    expect(withAncora[0]!.ancora).toEqual({ kind: "checkpoint", id: "ck-42" });
    expect("checkpoint_ids" in r.evidence).toBe(false);
  });

  it("recency enters through the UNIQUE classifier, and changes the number", () => {
    const base = { commitments: ["fecha"], qualification: { need: "x", budget: "5k" } };
    const inDay = calculateScore(signals({ ...base, risco: "em_dia" })).score!;
    const critico = calculateScore(signals({ ...base, risco: "critico" })).score!;
    expect(inDay - critico).toBe(30);
  });

  it("the score never escapes 0..100, even with extreme signal", () => {
    const alto = calculateScore(
      signals({
        commitments: ["a", "b", "c", "d", "e"],
        qualification: { a: "1", b: "2", c: "3", d: "4", e: "5" },
        risco: "em_dia",
      }),
    );
    const bottom = calculateScore(
      signals({ objections: ["a", "b", "c", "d", "e"], risco: "critico" }),
    );
    expect(alto.score).toBeLessThanOrEqual(100);
    expect(bottom.score).toBeGreaterThanOrEqual(0);
  });

  it("the returned track is always WRITABLE — the formula cannot fight with CHECK", () => {
    const previous = [null, "frio", "morno", "quente"] as const;
    for (const risk of ["em_dia", "em_voo", "em_risco", "critico"] as const) {
      for (let n = 0; n <= 5; n++) {
        for (const previousLocal of previous) {
          const r = calculateScore(
            signals({
              commitments: Array.from({ length: n }, (_, i) => `c${i}`),
              objections: Array.from({ length: 5 - n }, (_, i) => `o${i}`),
              risco: risk,
              bandAnterior: previousLocal,
            }),
          );
          if (r.score === null || r.band === null) continue;
          const lim = BAND_LIMITS[r.band];
          expect(
            r.score >= lim.min && r.score <= lim.max,
            `score ${r.score} com faixa '${r.band}' seria recusado pelo banco`,
          ).toBe(true);
        }
      }
    }
  });

  it("is DETERMINISTIC: same entry, same number and same sentence", () => {


    const entry = signals({ commitments: ["a"], objections: ["b"], qualification: { c: "d" } });
    const one = calculateScore(entry);
    const two = calculateScore(entry);
    expect(one).toEqual(two);
  });
});

describe("the reason is DERIVED from the calculation, and this is verifiable", () => {
  function sumOfPhrase(reason: string): number {

    const parcelas = [...reason.matchAll(/([+−])(\d+)/g)];
    return parcelas.reduce(
      (sum, m) => sum + (m[1] === "+" ? 1 : -1) * Number(m[2]),
      0,
    );
  }

  const BASE_OF_FORMULA = 30;

  it("when the clamp actuates, the phrase SAYS that it actuated", () => {


    const r = calculateScore(signals({ objections: ["a", "b", "c"], risco: "critico" }));
    expect(r.score).toBe(0);
    expect(r.reason).toContain("limitado a 0");
  });

  it("adding the numbers of the phrase reproduces the score, when there is no clamp", () => {
    const cases: LeadSignals[] = [
      signals({ commitments: ["a", "b"], risco: "em_dia" }),
      signals({ objections: ["x", "y"], risco: "em_risco" }),
      signals({ commitments: ["a", "b"], objections: ["x"], qualification: { n: "1" }, risco: "em_risco" }),
      signals({ objections: ["x"], qualification: { a: "1", b: "2" }, risco: "em_voo" }),
    ];
    for (const caseValue of cases) {
      const r = calculateScore(caseValue);
      expect(r.score).not.toBeNull();
      expect(
        BASE_OF_FORMULA + sumOfPhrase(r.reason),
        `a frase "${r.reason}" não reconstrói o score ${r.score}`,
      ).toBe(r.score);
    }
  });

  it("the sentence does not mention the portion that the account did not use", () => {


    const r = calculateScore(signals({ commitments: ["fecha", "assina"], risco: "em_dia" }));
    expect(r.reason).not.toMatch(/qualificação|objeç/);
    expect(BASE_OF_FORMULA + sumOfPhrase(r.reason)).toBe(r.score);
  });
});

describe("the four deltas of the contract", () => {
  it("CLOSED business is not likely to close", () => {


    for (const status of ["won", "lost"] as const) {
      const r = calculateScore(
        signals({ commitments: ["assinou", "pagou"], qualification: { need: "x" }, status }),
      );
      expect(r.score).toBeNull();
      expect(r.semSinal).toBe("negocio_fechado");
    }
  });

  it("A noun sign does not become a percentage; TWO saw", () => {


    const one = calculateScore(signals({ qualification: { need: "automatizar" } }));
    expect(one.score).toBeNull();
    expect(one.semSinal).toBe("sem_conteudo");

    const two = calculateScore(
      signals({ commitments: ["ligar terça"], qualification: { need: "automatizar" } }),
    );
    expect(two.score).not.toBeNull();
  });

  it("only qualification refuses with reason, instead of producing a score that the bank rejects", () => {
    const r = calculateScore(signals({ qualification: { need: "sim", budget: "10k", authority: "dono" } }));
    expect(r.score, "produziu score sem nenhum fator ancorado — o banco recusa esta linha").toBeNull();
    expect(r.semSinal).toBe("sem_lastro_citavel");
  });

  it("recency does NOT count towards the minimum — vitality is not content", () => {

    const r = calculateScore(signals({ commitments: ["só isto"], risco: "em_dia" }));
    expect(r.score).toBeNull();
  });

  it("the factors are STRUCTURED, not just within the sentence", () => {


    const r = calculateScore(
      signals({ commitments: ["a"], objections: ["b"], qualification: { c: "d" } }),
    );
    expect(r.evidence.factors).toBeDefined();
    expect(r.evidence.factors!.length).toBeGreaterThanOrEqual(3);
    for (const f of r.evidence.factors!) {
      expect(typeof f.pontos).toBe("number");
      expect(f.frase).toBeTruthy();
    }


    const sum = 30 + r.evidence.factors!.reduce((t, f) => t + f.pontos, 0);
    expect(sum).toBe(r.score);
  });

  it("the anchor exists where there is a point in time, and is missing where there is no", () => {
    const r = calculateScore(signals({ commitments: ["a"], objections: ["b"] }));
    const withAncora = r.evidence.factors!.filter((f) => f.ancora);
    const withoutAncora = r.evidence.factors!.filter((f) => !f.ancora);
    expect(withAncora.length).toBeGreaterThan(0);


    expect(withoutAncora.some((f) => /resposta|conversa/.test(f.frase))).toBe(true);
  });

  it("the formula version travels along", () => {


    const r = calculateScore(signals({ commitments: ["a", "b"] }));
    expect(r.evidence.formula_v).toBe(FORMULA_V);
  });
});
