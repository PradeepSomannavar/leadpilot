import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  PROVEDORES_DO_MOLDE,
  funcaoCopiavel,
  padraoCopiavel,
  resumirMolde,
  type FuncaoDoMolde,
} from "@/lib/ai/molde-de-ia";
import { IDS_COM_CHAVE, PROVEDOR_POR_ASSINATURA, IDS_DE_PROVEDOR_DE_DECISAO } from "@/lib/ai/pontos/provedores";
import { lerAmbiente } from "@/lib/instalacao/ambiente";

const ROOT = join(__dirname, "..", "..");

function functionValue(parcial: Partial<FuncaoDoMolde> & Pick<FuncaoDoMolde, "purpose" | "provider">): FuncaoDoMolde {
  return { model_id: "modelo-x", base_url: null, is_enabled: true, ...parcial };
}

describe("what is copied from the template", () => {
  it("copies the provider role with the installation key and without its own address", () => {
    expect(funcaoCopiavel(functionValue({ purpose: "stage_classifier", provider: "anthropic" }))).toBe(true);
    expect(funcaoCopiavel(functionValue({ purpose: "compaction", provider: "openai" }))).toBe(true);
    expect(funcaoCopiavel(functionValue({ purpose: "flush", provider: "openrouter" }))).toBe(true);
  });

  it("leaves out the function with its own address — the gateway is of the form", () => {
    expect(
      funcaoCopiavel(functionValue({ purpose: "compaction", provider: "openai", base_url: "https://gw.exemplo.test/v1" })),
    ).toBe(false);
  });

  it("blank address is not its own address (the same `nullif(btrim(...))` as the trigger)", () => {
    expect(funcaoCopiavel(functionValue({ purpose: "compaction", provider: "openai", base_url: "   " }))).toBe(true);
  });

  it.each(["google", "deepseek", "requesty", "custom", PROVEDOR_POR_ASSINATURA, "typesafe", "inventado"])(
    "leave out %s — without the installation key, the function would be created without a key",
    (provider) => {
      expect(funcaoCopiavel(functionValue({ purpose: "compaction", provider }))).toBe(false);
    },
  );

  it("the OFF function is also copied (with its is_enabled) — it’s the template’s choice", () => {
    expect(funcaoCopiavel(functionValue({ purpose: "compaction", provider: "openai", is_enabled: false }))).toBe(true);
  });
});

describe("the mold pattern", () => {
  it("copies provider + default_model when provider has installation key", () => {
    expect(padraoCopiavel({ provider: "anthropic", default_model: "claude-sonnet-5" })).toEqual({
      provider: "anthropic",
      default_model: "claude-sonnet-5",
    });
  });

  it.each([
    ["sem llm", null],
    ["sem modelo", { provider: "anthropic" }],
    ["modelo vazio", { provider: "anthropic", default_model: "  " }],
    ["provedor sem chave da instalação", { provider: "google", default_model: "gemini-x" }],
    ["a assinatura do ChatGPT", { provider: PROVEDOR_POR_ASSINATURA, default_model: "gpt-x" }],
    ["jsonb torto", { provider: 1, default_model: ["x"] }],
  ])("does not copy (%s): the new company keeps the product standard", (caseValue, llm) => {
    expect(padraoCopiavel(llm as never)).toBeNull();
  });
});

describe("the summary that the screen shows", () => {
  it("counts the copied functions, groups them by model and counts those that are left out", () => {
    const summary = resumirMolde(
      [
        functionValue({ purpose: "stage_classifier", provider: "anthropic", model_id: "claude-haiku-5-5" }),
        functionValue({ purpose: "sentiment_classify", provider: "anthropic", model_id: "claude-haiku-5-5" }),
        functionValue({ purpose: "compaction", provider: "openai", model_id: "gpt-5.6-luna" }),
        functionValue({ purpose: "flush", provider: "openai", model_id: "gpt-x", base_url: "https://gw.exemplo.test" }),
        functionValue({ purpose: "visao_de_imagem", provider: "google", model_id: "gemini-x" }),
      ],
      { provider: "anthropic", default_model: "claude-sonnet-5" },
    );
    expect(summary.funcoes).toBe(3);
    expect(summary.deixadas).toBe(2);
    expect(summary.modelos).toEqual([
      { provider: "anthropic", model_id: "claude-haiku-5-5", funcoes: 2 },
      { provider: "openai", model_id: "gpt-5.6-luna", funcoes: 1 },
    ]);
    expect(summary.padrao).toEqual({ provider: "anthropic", default_model: "claude-sonnet-5" });
  });

  it("empty template summarizes at zero, without inventing a pattern", () => {
    expect(resumirMolde([], null)).toEqual({ funcoes: 0, deixadas: 0, modelos: [], padrao: null });
  });
});

describe("the list of mold providers", () => {
  it("is exactly that of providers with INSTALLATION key (`lerAmbiente`)", () => {


    const everythingFilled = new Proxy({}, { get: () => "preenchida" }) as Record<string, string>;
    const withKey = Object.entries(lerAmbiente(everythingFilled).chavesDeProvedor)
      .filter(([, has]) => has)
      .map(([id]) => id)
      .sort();
    expect([...PROVEDORES_DO_MOLDE].sort()).toEqual(withKey);
  });

  it("control: every provider in the list is a provider that the system knows", () => {
    for (const p of PROVEDORES_DO_MOLDE) expect(IDS_COM_CHAVE as readonly string[]).toContain(p);
  });

  it("never includes a ChatGPT subscription or a provider that only decides (Jev)", () => {
    expect(PROVEDORES_DO_MOLDE as readonly string[]).not.toContain(PROVEDOR_POR_ASSINATURA);
    for (const p of IDS_DE_PROVEDOR_DE_DECISAO) expect(PROVEDORES_DO_MOLDE as readonly string[]).not.toContain(p);
  });
});


function lastDefinition(sql: string, name: string): string {
  const i = sql.lastIndexOf(`create or replace function public.${name}(`);
  expect(i, `${name} não está definida`).toBeGreaterThanOrEqual(0);
  const end = sql.indexOf("$$;", i);
  return sql.slice(i, end + 3);
}


function listsOfProvider(body: string): string[][] {
  return [...body.matchAll(/provider'?\s+in\s*\(([^)]*)\)/g)].map((m) =>
    [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!).sort(),
  );
}

describe("the bank trigger writes the same list", () => {
  const baseline = readFileSync(join(ROOT, "supabase", "baseline.sql"), "utf8");
  const file = readdirSync(join(ROOT, "supabase", "migrations")).find((f) => /_9096_molde_de_ia/.test(f));
  const migration = readFileSync(join(ROOT, "supabase", "migrations", file ?? "inexistente"), "utf8");
  const expected = [...PROVEDORES_DO_MOLDE].sort();

  it.each([
    ["baseline", "fn_molde_de_ia_na_org_nova", 2],
    ["baseline", "fn_llm_do_molde_de_ia", 1],
    ["migration", "fn_molde_de_ia_na_org_nova", 2],
    ["migration", "fn_llm_do_molde_de_ia", 1],
  ] as const)("%s: %s lists exactly MOLD_PROVIDERS (%i time(s))", (where, fn, times) => {
    const lists = listsOfProvider(lastDefinition(where === "baseline" ? baseline : migration, fn));

    expect(lists.length).toBe(times);
    for (const l of lists) expect(l).toEqual(expected);
  });

  it("the pattern of those who are born goes through the mold in the definition that is valid", () => {
    expect(lastDefinition(baseline, "fn_seed_org_llm_defaults")).toContain("public.fn_llm_do_molde_de_ia()");
  });

  it("none of the three functions accept EXECUTE from anon/public in the appendix (doctrine, item 9)", () => {
    for (const fn of ["fn_llm_do_molde_de_ia", "fn_seed_org_llm_defaults", "fn_molde_de_ia_na_org_nova"]) {
      expect(baseline).toContain(`revoke execute on function public.${fn}() from public, anon, authenticated;`);
    }
  });
});
