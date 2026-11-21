import { describe, expect, it } from "vitest";

import { sql } from "./gov-helpers";

interface ParDeChaves {
  tabela: string;
  coluna: string;
  constraint: string;
  /** As chaves que o CÓDIGO efetivamente lê ou escreve, com onde. */
  lidasPeloCodigo: string[];
  origem: string;
}

const PARES: ParDeChaves[] = [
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
    // lib/leads/activity-emitter.ts confere exatamente estas três.
    lidasPeloCodigo: ["run_ids", "trace_ids", "llm_call_ids"],
    origem: "ActivityEvidence (lib/leads/activity-emitter.ts)",
  },
];

/** As chaves que o CHECK cita — lidas do banco, não da memória de quem escreveu. */
function chavesDoCheck(constraint: string): string[] {
  const def = sql(
    `select pg_get_constraintdef(oid) from pg_constraint where conname = '${constraint}'`,
  ).trim();
  const porSeta = [...def.matchAll(/->\s*'([a-z_]+)'/g)].map((m) => m[1]!);
  const porJsonpath = [...def.matchAll(/\$\.([a-z_]+)/g)].map((m) => m[1]!);
  return [...new Set([...porSeta, ...porJsonpath])].sort();
}

describe("evidência jsonb: a chave da constraint × a chave do código", () => {
  it("a tabela de pares não pode vir vazia", () => {
    expect(PARES.length).toBeGreaterThan(0);
  });

  for (const par of PARES) {
    it(`${par.tabela}.${par.coluna}: o CHECK e ${par.origem} falam das mesmas chaves`, () => {
      const noBanco = chavesDoCheck(par.constraint);
      expect(
        noBanco.length,
        `${par.constraint} não cita chave nenhuma — o CHECK mudou de forma?`,
      ).toBeGreaterThan(0);

      const orfas = par.lidasPeloCodigo.filter((k) => !noBanco.includes(k));
      expect(
        orfas,
        `o código lê ${orfas.join(", ")} em ${par.coluna}, e o CHECK ${par.constraint} ` +
          `não guarda essa(s) chave(s) — o banco aceitaria uma linha que a tela não sabe ler.\n` +
          `  CHECK guarda: ${noBanco.join(", ")}\n` +
          `  código usa:   ${par.lidasPeloCodigo.join(", ")}`,
      ).toEqual([]);
    });
  }
});
