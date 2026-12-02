import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

interface PairOfKeys {
  tabela: string;
  coluna: string;
  constraint: string;

  lidasPeloCodigo: string[];
  origem: string;
}

const PAIRS: PairOfKeys[] = [
  {
    tabela: "crm_lead_scores",
    coluna: "ai_probability_evidence",
    constraint: "crm_lead_scores_needs_reason",
    lidasPeloCodigo: ["factors"],
    origem: "score-formula.ts (escreve) + board/route.ts (lê)",
  },
  {
    tabela: "crm_lead_activities",
    coluna: "evidence",
    constraint: "crm_lead_activities_ai_needs_evidence",
    // lib/leads/activity-emitter.ts checks exactly these three.
    lidasPeloCodigo: ["run_ids", "trace_ids", "llm_call_ids"],
    origem: "ActivityEvidence (lib/leads/activity-emitter.ts)",
  },
];


function keysOfCheck(constraint: string): string[] {
  const def = sql(
    `select pg_get_constraintdef(oid) from pg_constraint where conname = '${constraint}'`,
  ).trim();
  const bySeta = [...def.matchAll(/->\s*'([a-z_]+)'/g)].map((m) => m[1]!);
  const byJsonpath = [...def.matchAll(/\$\.([a-z_]+)/g)].map((m) => m[1]!);
  return [...new Set([...bySeta, ...byJsonpath])].sort();
}

describe("jsonb evidence: the constraint key × the code key", () => {
  it("the pairs table cannot be empty", () => {
    expect(PAIRS.length).toBeGreaterThan(0);
  });

  for (const pair of PAIRS) {
    it(`${pair.tabela}.${pair.coluna}: CHECK and ${pair.origem} speak of the same keys`, () => {
      const inDatabase = keysOfCheck(pair.constraint);
      expect(
        inDatabase.length,
        `${pair.constraint} não cita chave nenhuma — o CHECK mudou de forma?`,
      ).toBeGreaterThan(0);

      const orfas = pair.lidasPeloCodigo.filter((k) => !inDatabase.includes(k));
      expect(
        orfas,
        `o código lê ${orfas.join(", ")} em ${pair.coluna}, e o CHECK ${pair.constraint} ` +
          `não guarda essa(s) chave(s) — o banco aceitaria uma linha que a tela não sabe ler.\n` +
          `  CHECK guarda: ${inDatabase.join(", ")}\n` +
          `  código usa:   ${pair.lidasPeloCodigo.join(", ")}`,
      ).toEqual([]);
    });
  }
});
