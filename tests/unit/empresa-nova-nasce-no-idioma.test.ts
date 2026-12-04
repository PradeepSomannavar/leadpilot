import { beforeEach, describe, expect, it, vi } from "vitest";

import { perfilDaEmpresaNova, pistasParaGuardar } from "@/lib/auth/perfil-da-empresa-nova";
import { urlDeRetornoDoGoogle } from "@/lib/auth/entrada-com-google";
import { MOEDAS_SERVIDAS } from "@/lib/money";
import { FUSOS_OFERECIDOS } from "@/lib/tempo/fusos";

const TIMEZONES_BRAZIL = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Belem",
  "America/Recife",
  "America/Fortaleza",
  "America/Cuiaba",
  "America/Rio_Branco",
];

describe("NewCompanyprofile — the rule", () => {
  it("⭐ Spanish + Mexico City time zone: es, America/Mexico_City and Mexican peso", () => {
    expect(perfilDaEmpresaNova({ idioma: "es", fuso: "America/Mexico_City" })).toEqual({
      locale: "en",
      timezone: "America/Mexico_City",
      currency: "MXN",
    });
  });

  it("⭐ country is NOT recorded without revised legal profile", () => {
    expect(perfilDaEmpresaNova({ idioma: "es", fuso: "America/Mexico_City" })).not.toHaveProperty("country");
  });

  it("with a revised profile, the country enters (Lisbon → PT)", () => {
    expect(perfilDaEmpresaNova({ idioma: "es", fuso: "Europe/Lisbon" })).toEqual({
      locale: "en",
      timezone: "Europe/Lisbon",
      currency: "EUR",
      country: "PT",
    });
  });

  it("no browser zone, Accept-Language region decides (es-MX → Mexico)", () => {
    expect(perfilDaEmpresaNova({ idioma: "es", acceptLanguage: "es-MX,es;q=0.9,en;q=0.8" })).toEqual({
      locale: "en",
      timezone: "America/Mexico_City",
      currency: "MXN",
    });
  });

  it("⭐ pt-BR was born as it always was: just the language, the column defaults for the rest", () => {

    expect(perfilDaEmpresaNova({ idioma: "en", fuso: "Europe/Madrid" })).toMatchObject({
      locale: "en",
      timezone: "Europe/Madrid",
      currency: "EUR",
    });
    expect(perfilDaEmpresaNova({})).toEqual({ locale: "en" });
  });

  it("screen language wins over header; unknown language falls into header", () => {
    expect(perfilDaEmpresaNova({ idioma: "pt-BR", acceptLanguage: "es-MX" }).locale).toBe("en");
    expect(perfilDaEmpresaNova({ idioma: "xx", acceptLanguage: "es-MX" }).locale).toBe("en");
  });

  it("zone that Intl refuses (handwritten) is ignored, and the header region decides", () => {
    const perfil = perfilDaEmpresaNova({ idioma: "es", fuso: "America/Ciudad de México", acceptLanguage: "es-MX" });
    expect(perfil.timezone).toBe("America/Mexico_City");
  });

  it("valid zone but outside the Settings options it is not saved (the <select> would show another one)", () => {
    const perfil = perfilDaEmpresaNova({ idioma: "es", fuso: "America/Caracas" });
    expect(perfil).toEqual({ locale: "en" });
  });

  it("country whose currency the product does not fit stays with the default currency (does not invent it)", () => {
    expect(perfilDaEmpresaNova({ idioma: "es", fuso: "America/Argentina/Buenos_Aires" })).toEqual({
      locale: "en",
      timezone: "America/Argentina/Buenos_Aires",
    });
    expect(perfilDaEmpresaNova({ idioma: "es", fuso: "Europe/Madrid" }).currency).toBe("EUR");
  });

  it("every currency in the table is served, and every time zone in the table is offered", () => {


    for (const code of FUSOS_OFERECIDOS.map((f) => f.codigo)) {
      if (code === "UTC" || TIMEZONES_BRAZIL.includes(code)) continue;
      const perfil = perfilDaEmpresaNova({ idioma: "es", fuso: code });
      expect(perfil.timezone, code).toBe(code);
      if (perfil.currency) expect(MOEDAS_SERVIDAS as readonly string[], code).toContain(perfil.currency);
    }
  });

  it("cluesToSave: only language served and zone that exists", () => {
    expect(pistasParaGuardar({ idioma: "es", fuso: "America/Mexico_City" })).toEqual({
      fuso: "America/Mexico_City",
    });
    expect(pistasParaGuardar({ idioma: "xx-YY", fuso: "Lua/Base" })).toEqual({});
    expect(pistasParaGuardar({ idioma: 42, fuso: "x".repeat(200) })).toEqual({});
  });
});

describe("urlDeRetornoDoGoogle — as pistas atravessam o Google", () => {
  it("⭐ language and time zone are in the URL back, sanitized", () => {
    const url = new URL(
      urlDeRetornoDoGoogle("https://crm.exemplo", { idioma: "es", fuso: "America/Mexico_City" }),
    );
    expect(url.searchParams.get("idioma")).toBeNull();
    expect(url.searchParams.get("fuso")).toBe("America/Mexico_City");
  });

  it("no clues (or tampered with), the URL is the usual one", () => {
    expect(urlDeRetornoDoGoogle("https://crm.exemplo", {})).toBe(
      "https://crm.exemplo/auth/callback",
    );
    expect(urlDeRetornoDoGoogle("https://crm.exemplo", { idioma: "xx", fuso: "nada" })).toBe(
      "https://crm.exemplo/auth/callback",
    );
  });
});



interface Write {
  tabela: string;
  op: "insert" | "update" | "select";
  payload: Record<string, unknown> | null;
  filtros: Record<string, unknown>;
}
const writes: Write[] = [];

function databaseFalse() {
  return {
    from: (table: string) => {
      const e: Write = { tabela: table, op: "select", payload: null, filtros: {} };
      const responder = () => {
        if (table === "user_organizations" && e.op === "select")
          return { data: null, error: null };
        if (table === "organizations" && e.op === "insert")
          return { data: { id: "org-nova", slug: "x" }, error: null };
        if (table === "crm_pipelines") return { data: { id: "funil-1" }, error: null };
        if (e.op === "update") return { data: [{ id: "linha" }], error: null };
        return { data: null, error: null };
      };
      const b = {
        select: () => b,
        insert: (p: Record<string, unknown>) => {
          e.op = "insert";
          e.payload = p;
          writes.push(e);
          return b;
        },
        update: (p: Record<string, unknown>) => {
          e.op = "update";
          e.payload = p;
          writes.push(e);
          return b;
        },
        eq: (c: string, v: unknown) => {
          e.filtros[c] = v;
          return b;
        },
        is: (c: string, v: unknown) => {
          e.filtros[c] = v;
          return b;
        },
        in: (c: string, v: unknown) => {
          e.filtros[`in:${c}`] = v;
          return b;
        },
        limit: () => b,
        single: async () => responder(),
        maybeSingle: async () => responder(),
        then: (ok: (r: unknown) => unknown) => Promise.resolve(responder()).then(ok),
      };
      return b;
    },
  };
}

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => databaseFalse() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

describe("ensureTenantForUser — the company was born with the profile", () => {
  beforeEach(() => {
    writes.length = 0;
  });

  it("⭐ registration in Spanish: the organization's INSERT takes es, the time zone and the country's currency", async () => {
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    await ensureTenantForUser({
      id: "u-1",
      email: "dueno@ferreteria.test",
      user_metadata: {
        org_name: "Ferretería",
        idioma_do_cadastro: "es",
        fuso_do_cadastro: "America/Mexico_City",
      },
    });

    const org = writes.find((e) => e.tabela === "organizations" && e.op === "insert");
    expect(org?.payload).toMatchObject({
      locale: "en",
      timezone: "America/Mexico_City",
      currency: "MXN",
    });
    expect(org?.payload).not.toHaveProperty("country");
  });

  it("⭐ registration in Portuguese: INSERT is the same as always", async () => {
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    await ensureTenantForUser({
      id: "u-2",
      email: "dono@loja.com.br",
      user_metadata: {
        org_name: "Store",
        idioma_do_cadastro: "pt-BR",
        fuso_do_cadastro: "Europe/Madrid",
      },
    });

    const org = writes.find((e) => e.tabela === "organizations" && e.op === "insert");
    expect(org?.payload).toMatchObject({ locale: "en", timezone: "Europe/Madrid", currency: "EUR" });
    expect(org?.payload).not.toHaveProperty("country");
  });

  it("old account, with no clues in the metadata: the Accept-Language of the confirmation decides", async () => {
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    await ensureTenantForUser(
      { id: "u-3", email: "x@y.test", user_metadata: { org_name: "X" } },
      { pistas: { acceptLanguage: "es-MX,es;q=0.9" } },
    );
    const org = writes.find((e) => e.tabela === "organizations" && e.op === "insert");
    expect(org?.payload).toMatchObject({
      locale: "en",
      timezone: "America/Mexico_City",
      currency: "MXN",
    });
  });

  it("Google's return URL is valid as a clue, and the registration metadata wins over it", async () => {
    const { ensureTenantForUser } = await import("@/lib/auth/provision");
    await ensureTenantForUser(
      { id: "u-4", email: "g@y.test", user_metadata: { org_name: "G", idioma_do_cadastro: "es" } },
      { source: "signup", pistas: { idioma: "pt-BR", fuso: "Europe/Madrid" } },
    );
    const org = writes.find((e) => e.tabela === "organizations" && e.op === "insert");


    expect(org?.payload).toMatchObject({ locale: "en", timezone: "Europe/Madrid", currency: "EUR" });
  });
});
