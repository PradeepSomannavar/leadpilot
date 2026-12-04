import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { COLUNAS_DO_PLANO, novoPlanoSchema } from "@/lib/schemas/cobranca-plano";

import {
  declararPlano,
  limitesDaTela,
  limiteDoPlano,
  recursosDoPlano,
  RecursoForaDoVocabulario,
} from "./planos";
import { RECURSOS, RECURSOS_DO_PLANO, type RecursoDoPlano } from "./vocabulario";

const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");

function bodyOfLimitOfPlan(): string {
  const ini = baseline.indexOf("create or replace function public.fn_limite_do_plano");
  expect(ini, "fn_limite_do_plano sumiu do baseline").toBeGreaterThan(-1);
  const end = baseline.indexOf("$$;", ini);
  expect(end, "fn_limite_do_plano sem fecho $$;").toBeGreaterThan(ini);
  return baseline.slice(ini, end);
}

function blockOfTableOfPlans(): string {
  const ini = baseline.indexOf("create table if not exists public.cobranca_planos (");
  expect(ini, "cobranca_planos sumiu do baseline").toBeGreaterThan(-1);
  const endLocal = baseline.indexOf(");", ini);
  expect(endLocal).toBeGreaterThan(ini);
  return baseline.slice(ini, endLocal);
}

describe("Resource vocabulary", () => {
  it("One declaration per resource with column, threshold and label, without a parallel list", () => {
    expect(RECURSOS_DO_PLANO).toEqual(["assentos", "canais", "ia_usd_cents"]);
    expect(new Set(RECURSOS_DO_PLANO).size).toBe(RECURSOS_DO_PLANO.length);

    const columns = RECURSOS_DO_PLANO.map((r) => RECURSOS[r].coluna);
    expect(new Set(columns).size, "duas declarações apontando para a MESMA coluna").toBe(columns.length);
    for (const r of RECURSOS_DO_PLANO) {
      expect(RECURSOS[r].minimo, `${r}: piso do CHECK`).toBeGreaterThan(0);
      expect(RECURSOS[r].rotulo.length, `${r}: rótulo vazio`).toBeGreaterThan(0);
    }
  });
});

describe("Route schema and SELECT derive from the SAME vocabulary", () => {
  it("COLUNAS_DO_PLANO includes EVERY declared resource column", () => {
    const columnsLocal = new Set(COLUNAS_DO_PLANO.split(",").map((c) => c.trim()));
    for (const feature of RECURSOS_DO_PLANO) {
      expect(columnsLocal.has(RECURSOS[feature].coluna), `${feature}: ${RECURSOS[feature].coluna} fora do SELECT`).toBe(true);
    }
  });

  it("Zod accepts the vocabulary threshold and rejects one below it in the correct field", () => {
    const base = { nome: "Essencial", preco_cents: 4_990, intervalo: "mes" as const, trial_dias: 14 };
    for (const featureLocal of RECURSOS_DO_PLANO) {
      const { coluna: column, minimo: minimum } = RECURSOS[featureLocal];
      expect(novoPlanoSchema.safeParse({ ...base, [column]: minimum }).success, `${featureLocal}=${minimum}`).toBe(true);

      const below = novoPlanoSchema.safeParse({ ...base, [column]: minimum - 1 });
      expect(below.success, `${featureLocal}=${minimum - 1} deveria ser recusado`).toBe(false);
      if (!below.success) expect(below.error.issues[0]?.path).toEqual([column]);
    }
  });
});

describe("Database uses the SAME vocabulary in baseline without starting Postgres", () => {
  it("⭐ fn_limite_do_plano accepts exactly RECURSOS_DO_PLANO", () => {
    const body = bodyOfLimitOfPlan();
    const found = /p_recurso\s+not\s+in\s*\(([^)]*)\)/i.exec(body);
    expect(
      found,
      "o baseline não tem mais `p_recurso not in (...)` em fn_limite_do_plano — " +
        "se a recusa do recurso mudou de forma, o vocabulário do TypeScript ficou sem par",
    ).not.toBeNull();
    const ofDatabase = [...found![1]!.matchAll(/'([^']+)'/g)].map((m) => m[1]!).sort();
    expect(ofDatabase).toEqual([...RECURSOS_DO_PLANO].sort());
  });

  it("⭐ Each resource limit comes from its vocabulary-declared COLUMN", () => {
    const bodyLocal = bodyOfLimitOfPlan();
    const ofDatabaseLocal = new Set([...bodyLocal.matchAll(/v_plano\.(\w+)/g)].map((m) => m[1]!));
    const declared = new Set(RECURSOS_DO_PLANO.map((r) => RECURSOS[r].coluna));
    expect([...ofDatabaseLocal].sort()).toEqual([...declared].sort());
  });

  it("cobranca_planos has limit columns with declared thresholds matching Zod numbers", () => {
    const block = blockOfTableOfPlans();
    for (const r of RECURSOS_DO_PLANO) {
      const { coluna: columnLocal, minimo: minimumLocal } = RECURSOS[r];
      expect(
        block,
        `cobranca_planos.${columnLocal} não tem \`integer check (${columnLocal} >= ${minimumLocal})\` — ` +
          `o piso do vocabulário e o CHECK do banco divergiram`,
      ).toMatch(new RegExp(`${columnLocal} integer check \\(${columnLocal} >= ${minimumLocal}\\)`));
    }
  });
});

const PLANS_OF_TODAY: Array<{
  nome: string;
  linha: { id: string; nome: string; max_assentos: number | null; max_canais: number | null; teto_ia_usd_cents: number | null };
  hoje: Record<RecursoDoPlano, number | null>;
}> = [
  {
    nome: "Essencial",
    linha: { id: "be7c0000-0000-4000-8000-000000000001", nome: "Essencial", max_assentos: 3, max_canais: 1, teto_ia_usd_cents: 2_000 },
    hoje: { assentos: 3, canais: 1, ia_usd_cents: 2_000 },
  },
  {
    nome: "Professional",
    linha: { id: "be7c0000-0000-4000-8000-000000000002", nome: "Professional", max_assentos: 5, max_canais: 2, teto_ia_usd_cents: 5_000 },
    hoje: { assentos: 5, canais: 2, ia_usd_cents: 5_000 },
  },
  {
    nome: "Clínica Completa",
    linha: { id: "be7c0000-0000-4000-8000-000000000003", nome: "Clínica Completa", max_assentos: 10, max_canais: 3, teto_ia_usd_cents: 15_000 },
    hoje: { assentos: 10, canais: 3, ia_usd_cents: 15_000 },
  },
  {
    nome: "Rede Parceira (negociado)",
    linha: { id: "c0b40000-0000-4000-8000-0000000000a1", nome: "Rede Parceira (negociado)", max_assentos: 30, max_canais: 6, teto_ia_usd_cents: 30_000 },
    hoje: { assentos: 30, canais: 6, ia_usd_cents: 30_000 },
  },
];

describe("Compatibility: today's plan retains the SAME limit", () => {
  it.each(PLANS_OF_TODAY)("$nome — current limit = resource-derived limit", ({ nome: name, linha: row, hoje: today }) => {
    const plan = declararPlano(row);
    const after = recursosDoPlano(plan);

    expect(after, `${name}: a derivação mudou o limite`).toEqual(today);
    expect(limitesDaTela(plan), `${name}: o formato que o painel já consome mudou`).toEqual({
      max_assentos: row.max_assentos,
      max_canais: row.max_canais,
      teto_ia_usd_cents: row.teto_ia_usd_cents,
    });
    expect(RECURSOS_DO_PLANO.length).toBe(Object.keys(after).length);
  });

  it("Each individual limit still comes from its own resource column", () => {
    for (const { nome: nameLocal, linha: rowLocal, hoje: todayLocal } of PLANS_OF_TODAY) {
      const planLocal = declararPlano(rowLocal);
      for (const r of RECURSOS_DO_PLANO) {
        expect(limiteDoPlano(planLocal, r), `${nameLocal}/${r}`).toBe(todayLocal[r]);
      }
    }
  });

  it("Unlimited stays UNLIMITED: null passes through derivation instead of becoming zero or default", () => {
    const exempt = declararPlano({ id: "x", nome: "Sem teto", max_assentos: null, max_canais: null, teto_ia_usd_cents: null });
    expect(recursosDoPlano(exempt)).toEqual({ assentos: null, canais: null, ia_usd_cents: null });
    expect(limitesDaTela(exempt)).toEqual({ max_assentos: null, max_canais: null, teto_ia_usd_cents: null });
  });
});

describe("An unknown resource does NOT fall back to default", () => {
  const onePlan = () =>
    declararPlano({ id: "x", nome: "Essencial", max_assentos: 3, max_canais: 1, teto_ia_usd_cents: 2_000 });

  it("⭐ Runtime explicitly rejects unknown resources, including prototype-inherited names", () => {
    const planLocal2 = onePlan();
    expect(() => limiteDoPlano(planLocal2, "armazenamento" as RecursoDoPlano)).toThrow(RecursoForaDoVocabulario);
    expect(() => limiteDoPlano(planLocal2, "toString" as RecursoDoPlano)).toThrow(RecursoForaDoVocabulario);
    expect(() => limiteDoPlano(planLocal2, "assentos " as RecursoDoPlano)).toThrow(/armazenamento|recurso_do_plano_invalido/);
  });

  it("⭐ Compile time rejects undeclared vocabulary resources", () => {
    const planLocal3 = onePlan();
    // @ts-expect-error — "armazenamento" não é RecursoDoPlano: o compilador barra antes do runtime
    expect(() => limiteDoPlano(planLocal3, "armazenamento")).toThrow();
  });

  it("A plan row cannot arrive incomplete through SELECT omitting a column", () => {
    expect(() =>
      declararPlano({ id: "x", nome: "Partial", max_assentos: 3, max_canais: 1 }),
    ).toThrow(/teto_ia_usd_cents/);
    expect(() =>
      declararPlano({ id: "x", nome: "Text", max_assentos: 3, max_canais: "1", teto_ia_usd_cents: 2_000 }),
    ).toThrow(/max_canais/);
    expect(() =>
      declararPlano({ id: "x", nome: "Abaixo do piso", max_assentos: 3, max_canais: 1, teto_ia_usd_cents: 99 }),
    ).toThrow(/teto_ia_usd_cents/);
  });
});
