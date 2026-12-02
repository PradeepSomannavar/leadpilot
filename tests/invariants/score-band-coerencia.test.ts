import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";
import { FAIXA_LIMITES, resolveBand, type ScoreBand } from "../../lib/kanban/score-band";

function defOfConstraint(name: string): string {
  return sql(
    `select pg_get_constraintdef(k.oid)
       from pg_constraint k
       join pg_class c on c.oid = k.conrelid
      where k.contype = 'c' and c.relname = 'crm_lead_scores' and k.conname = '${name}'`,
  ).trim();
}

describe("track × score coherence (migration 0074)", () => {
  it("the database's CHECK uses exactly the FAIXA_LIMITES cuts", () => {
    const def = defOfConstraint("crm_lead_scores_band_coherence");
    expect(def, "constraint de coerência não existe — a faixa poderia divergir do score").not.toBe(
      "",
    );



    for (const [range, lim] of Object.entries(FAIXA_LIMITES) as Array<
      [ScoreBand, { min: number; max: number }]
    >) {
      const excerpt = new RegExp(`'${range}'::text\\)[^)]*?\\)`, "s").test(def);
      expect(excerpt, `o CHECK não menciona a faixa '${range}'`).toBe(true);
      if (lim.min > 0) {
        expect(def, `o piso de '${range}' no banco não é ${lim.min}`).toContain(
          `>= (${lim.min})`,
        );
      }
      if (lim.max < 100) {
        expect(def, `o teto de '${range}' no banco não é ${lim.max}`).toContain(
          `<= (${lim.max})`,
        );
      }
    }
  });

  it("every track that the TypeScript rule produces is WRITABLE in the database", () => {
    const previous: Array<ScoreBand | null> = [null, "frio", "morno", "quente"];
    for (let score = 0; score <= 100; score++) {
      for (const previousLocal of previous) {
        const range = resolveBand(score, previousLocal);
        const lim = FAIXA_LIMITES[range];
        expect(
          score >= lim.min && score <= lim.max,
          `resolveBand(${score}, ${previousLocal}) devolveu '${range}', que o CHECK recusaria ` +
            `(permitido ${lim.min}..${lim.max})`,
        ).toBe(true);
      }
    }
  });
});
