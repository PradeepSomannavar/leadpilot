import { describe, expect, it, vi } from "vitest";

import {
  decidirTetoDoPlano,
  lerTetoDoPlano,
  PURPOSES_ISENTOS,
  SQL_TETO_DO_PLANO,
} from "./orcamento";

const EXCEEDED = {
  tetoUsdCents: 1000,
  gastoUsdCents: 1000,
  origemDaChave: "chave_da_instalacao",
  purpose: "agent_turn",
  chave: "on",
} as const;

describe("decidirTetoDoPlano", () => {
  it("⭐ spending ≥ cap with the installation key BLOCKS", () => {
    expect(decidirTetoDoPlano(EXCEEDED)).toEqual({ acao: "bloquear", porque: "teto_do_plano" });
  });

  it("BYOK never blocks: the company pays for its own key", () => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, origemDaChave: "credencial_da_organizacao" })).toEqual({
      acao: "seguir",
      porque: "chave_da_organizacao",
    });
  });

  it.each(PURPOSES_ISENTOS)("exempt purpose %s proceeds: diagnostics and guardrails are not cut off", (purpose) => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, purpose }).acao).toBe("seguir");
  });

  it("the emergency 'off' switch disables the plan cap (D-9)", () => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, chave: "off" })).toEqual({
      acao: "seguir",
      porque: "chave_de_emergencia",
    });
  });

  it("the 'avisar' setting does NOT relax the plan cap; only 'off' is the owner switch (owner decision, 30/09)", () => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, chave: "avisar" }).acao).toBe("bloquear");
  });

  it("without a cap (billing off, exempt org, uncapped plan), proceeds", () => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, tetoUsdCents: null }).porque).toBe("sem_teto");
  });

  it("one cent below the cap proceeds", () => {
    expect(decidirTetoDoPlano({ ...EXCEEDED, gastoUsdCents: 999 }).porque).toBe("abaixo_do_teto");
  });
});

describe("lerTetoDoPlano", () => {
  const ORG = "33333333-3333-4333-8333-333333333333";

  it("queries the statement using ia_usd_cents and coerces node-pg numeric", async () => {
    const query = vi.fn(async () => ({ rows: [{ teto: 1000, gasto: "1500.0000" }] }));
    expect(await lerTetoDoPlano({ query } as never, ORG)).toEqual({ tetoUsdCents: 1000, gastoUsdCents: 1500 });
    expect(query).toHaveBeenCalledWith(SQL_TETO_DO_PLANO, [ORG, "ia_usd_cents"]);
  });

  it("without a cap, returns null and spending 0: the statement did not sum", async () => {
    const query = vi.fn(async () => ({ rows: [{ teto: null, gasto: null }] }));
    expect(await lerTetoDoPlano({ query } as never, ORG)).toEqual({ tetoUsdCents: null, gastoUsdCents: 0 });
  });

  it("⭐ database errors NEVER throw: return unavailable with SQLSTATE", async () => {
    const query = vi.fn(async () => {
      throw Object.assign(new Error("function public.fn_limite_do_plano(uuid, text) does not exist"), {
        code: "42883",
      });
    });
    const readValue = await lerTetoDoPlano({ query } as never, ORG);
    expect(readValue).toEqual({ indisponivel: expect.stringMatching(/^42883: function public\.fn_limite_do_plano/) });
  });

  it("the statement only sums spending when there is a cap", () => {
    expect(SQL_TETO_DO_PLANO).toMatch(/case when teto is null then null else public\.fn_gasto_de_ia_do_mes\(\$1\) end/);
  });
});
