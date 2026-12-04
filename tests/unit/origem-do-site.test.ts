import { describe, expect, it, vi } from "vitest";

import {
  CHAVES_DE_UTM,
  ehAPrimeiraMensagemDoContato,
  estamparOrigemDaPagina,
  extrairOrigemDaPagina,
  montarCodigoDeOrigemDoSite,
  TAMANHO_MAXIMO_DO_CODIGO,
} from "@/lib/leads/origem-do-site";

describe("the code that the page embeds", () => {
  it("assemble and extract back, field by field", () => {
    const utm = {
      utm_source: "instagram",
      utm_medium: "social",
      utm_campaign: "pesquisa-preco",
      gclid: "Cj0KCQjw",
    };
    const code = montarCodigoDeOrigemDoSite(utm);
    expect(code).toMatch(/^\[dk1:[A-Za-z0-9_-]+\]$/);
    expect(extrairOrigemDaPagina(code)?.utm).toEqual(utm);
  });

  it("loads the four levels: campaign, set, ad and placement", () => {
    const utm = {
      utm_campaign: "black-friday",
      utm_adset: "mulheres-25-34",
      utm_ad: "video-depoimento-v3",
      utm_placement: "instagram_stories",
    };
    expect(extrairOrigemDaPagina(montarCodigoDeOrigemDoSite(utm))?.utm).toEqual(utm);
  });

  it("survives wa.me's pre-populated text, which goes URL-encoded", () => {
    const code = montarCodigoDeOrigemDoSite({ utm_source: "google", gclid: "abc" });
    const link = `https://wa.me/5511999999999?text=${encodeURIComponent(`ola, vi o site ${code}`)}`;
    const textHowArrives = decodeURIComponent(new URL(link).searchParams.get("text") ?? "");
    expect(extrairOrigemDaPagina(textHowArrives)?.utm).toMatchObject({
      utm_source: "google",
      gclid: "abc",
    });
  });

  it("is found in the middle of a sentence, without requiring an exclusive message", () => {
    const code = montarCodigoDeOrigemDoSite({ utm_source: "site" });
    expect(extrairOrigemDaPagina(`bom dia!! ${code} queria saber o preco`)).not.toBeNull();
  });

  it("is stable: the same map yields the same code", () => {
    const a = { utm_campaign: "x", utm_source: "y" };
    const b = { utm_source: "y", utm_campaign: "x" };
    expect(montarCodigoDeOrigemDoSite(a)).toBe(montarCodigoDeOrigemDoSite(b));
  });
});

describe("what is NOT valid as origin", () => {
  it("text without code does not yield origin", () => {
    expect(extrairOrigemDaPagina("oi, tudo bem?")).toBeNull();
    expect(extrairOrigemDaPagina(null)).toBeNull();
  });

  it("unknown version marker is ignored", () => {
    expect(extrairOrigemDaPagina("[dk2:eyJ1dG1fc291cmNlIjoiaWcifQ]")).toBeNull();
  });

  it("illegible load does not drop the intake", () => {


    expect(() => extrairOrigemDaPagina("[dk1:aaaaaaaa]")).not.toThrow();
    expect(extrairOrigemDaPagina("[dk1:aaaaaaaa]")).toBeNull();
  });

  it("key outside the known list is discarded", () => {
    const code = montarCodigoDeOrigemDoSite({
      utm_source: "instagram",
      telefone_do_cliente: "5511999999999",
    });
    const origin = extrairOrigemDaPagina(code);
    expect(origin?.utm).toEqual({ utm_source: "instagram" });
    expect(CHAVES_DE_UTM).toContain("utm_source");
  });

  it("empty value is discarded, and without anything valid, there is no source", () => {
    const code = montarCodigoDeOrigemDoSite({ utm_source: "   ", utm_medium: "" });
    expect(extrairOrigemDaPagina(code)).toBeNull();
  });

  it("normalizes the key case and removes spaces from the value", () => {
    const load = JSON.stringify({ "  UTM_SOURCE  ": "  instagram  " });
    const b64 = Buffer.from(load, "utf8").toString("base64url");
    expect(extrairOrigemDaPagina(`[dk1:${b64}]`)?.utm).toEqual({ utm_source: "instagram" });
  });
});

describe("contact stamping", () => {
  function databaseOfLie(error: { message: string } | null = null) {
    const calls: Record<string, unknown>[] = [];
    const admin = {
      async rpc(name: string, args: Record<string, unknown>) {
        calls.push(args);
        return { error: error };
      },
    } as never;
    return { admin, chamadas: calls };
  }

  it("records via fn_estampar_atribuicao_de_anuncio with the first touch mark", async () => {
    const { admin, chamadas: calls } = databaseOfLie();
    const ok = await estamparOrigemDaPagina(admin, "org-1", "contato-1", {
      utm: { utm_source: "instagram", gclid: "Cj0KCQjw" },
      capturadaEm: "2026-09-14T10:00:00.000Z",
    });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      p_org: "org-1",
      p_contact: "contato-1",
      p_platform: "site",
      p_metadata: {
        ad_platform: "site",
        utm_source: "instagram",
        gclid: "Cj0KCQjw",
        origem_capturada_em: "2026-09-14T10:00:00.000Z",
      },
    });
  });

  it("returns false and does not launch when the bank refuses", async () => {
    const { admin } = databaseOfLie({ message: "permission denied" });
    await expect(
      estamparOrigemDaPagina(admin, "org-1", "contato-1", { utm: { utm_source: "ig" }, capturadaEm: null }),
    ).resolves.toBe(false);
  });
});

describe("the code size ceiling", () => {

  const marcadorWith = (value: string, key = "utm_source") =>
    `[dk1:${Buffer.from(JSON.stringify({ [key]: value }), "utf8").toString("base64url")}]`;

  it("the generator refuses what wouldn't fit, instead issuing a link that doesn't work", () => {
    const gigante = Object.fromEntries(
      CHAVES_DE_UTM.map((key) => [key, "🚀".repeat(200)]),
    );
    expect(montarCodigoDeOrigemDoSite(gigante)).toBeNull();
  });

  it("the worst plausible case CABE: the ten keys in the value ceiling", () => {
    const inLimit = Object.fromEntries(CHAVES_DE_UTM.map((key) => [key, "x".repeat(200)]));
    const code = montarCodigoDeOrigemDoSite(inLimit);
    expect(code).not.toBeNull();
    expect(code!.length).toBeLessThanOrEqual(TAMANHO_MAXIMO_DO_CODIGO + 8);
    expect(extrairOrigemDaPagina(code)?.utm).toEqual(inLimit);
  });

  it("accepts the code at the exact ceiling and ignores one character beyond it", () => {
    const inCeiling = marcadorWith("x".repeat(2233));
    const above = marcadorWith("x".repeat(2234));
    expect(inCeiling.length).toBe(TAMANHO_MAXIMO_DO_CODIGO + "[dk1:".length + 1);
    expect(extrairOrigemDaPagina(inCeiling)?.utm.utm_source).toHaveLength(200);
    expect(extrairOrigemDaPagina(above)).toBeNull();
  });

  it("the ceiling is valid on BOTH sides, with the same number", () => {
    const loadDoParser = (n: number) =>
      Buffer.from(JSON.stringify({ utm_source: "x".repeat(n) }), "utf8").toString("base64url");
    expect(loadDoParser(2233)).toHaveLength(TAMANHO_MAXIMO_DO_CODIGO);
    expect(extrairOrigemDaPagina(marcadorWith("x".repeat(2233)))).not.toBeNull();
    expect(extrairOrigemDaPagina(marcadorWith("x".repeat(2234)))).toBeNull();
  });
});

describe("what the client text CANNOT load", () => {
  it("personal data does not pass through, even written by hand in marker", () => {
    const load = Buffer.from(
      JSON.stringify({
        utm_source: "instagram",
        nome: "Marcela Souza",
        email: "marcela@exemplo.com",
        cpf: "123.456.789-00",
        telefone: "+55 11 99999-9999",
        endereco: "Rua das Flores, 123",
      }),
      "utf8",
    ).toString("base64url");
    const origin = extrairOrigemDaPagina(`[dk1:${load}]`);
    expect(origin?.utm).toEqual({ utm_source: "instagram" });
    expect(JSON.stringify(origin)).not.toContain("Marcela");
    expect(JSON.stringify(origin)).not.toContain("123.456");
    expect(JSON.stringify(origin)).not.toContain("exemplo.com");
  });

  it("the ad click identifier enters: it is a campaign field", () => {


    const load = Buffer.from(
      JSON.stringify({ utm_source: "google", gclid: "Cj0KCQjw", fbclid: "IwAR1abc" }),
      "utf8",
    ).toString("base64url");
    expect(extrairOrigemDaPagina(`[dk1:${load}]`)?.utm).toEqual({
      utm_source: "google",
      gclid: "Cj0KCQjw",
      fbclid: "IwAR1abc",
    });
  });

  it("long paste on a value is only cut at the ceiling of the value, it does not accept the entire", () => {
    const load = Buffer.from(
      JSON.stringify({ utm_campaign: "x".repeat(1000) }),
      "utf8",
    ).toString("base64url");
    expect(extrairOrigemDaPagina(`[dk1:${load}]`)?.utm.utm_campaign).toHaveLength(200);
  });
});

describe("the origin is only valid in the first message of the contact", () => {
  function databaseOfMessages(reading: { id: string | null; count: number | null }, error = false) {
    const filters: Record<string, unknown> = {};
    const orders: string[] = [];
    const query = {
      eq(column: string, value: unknown) {
        filters[column] = value;
        return query;
      },
      order(column: string) {
        orders.push(column);
        return query;
      },
      limit() {
        return query;
      },
      async maybeSingle() {
        return {
          data: reading.id ? { id: reading.id } : null,
          count: reading.count,
          error: error ? { message: "banco fora do ar" } : null,
        };
      },
    };
    const admin = { from: () => ({ select: () => query }) } as never;
    return { admin, filtros: filters, ordens: orders };
  }


  type RowOfMessage = {
    id: string;
    organization_id: string;
    contact_id: string;
    direction: string;
    sent_at: string;
  };

  function databaseOfTwoOrganizations(rows: RowOfMessage[]) {
    const filters: Record<string, unknown> = {};
    const query = {
      eq(column: string, value: unknown) {
        filters[column] = value;
        return query;
      },
      order() {
        return query;
      },
      limit() {
        return query;
      },
      async maybeSingle() {
        const found = rows
          .filter((row) =>
            Object.entries(filters).every(
              ([column, value]) => (row as Record<string, unknown>)[column] === value,
            ),
          )
          .sort((a, b) => a.sent_at.localeCompare(b.sent_at));
        return {
          data: found[0] ? { id: found[0].id } : null,
          count: found.length,
          error: null,
        };
      },
    };
    const admin = { from: () => ({ select: () => query }) } as never;
    return { admin, filtros: filters };
  }

  it("the message that arrived is now the oldest entry: worth", async () => {
    const { admin } = databaseOfMessages({ id: "msg-1", count: 1 });
    await expect(ehAPrimeiraMensagemDoContato(admin, "org-1", "contato-1", "msg-1")).resolves.toBe(
      true,
    );
  });

  it("there was already an input message before this one: NOT valid", async () => {


    const { admin } = databaseOfMessages({ id: "msg-0", count: 2 });
    await expect(ehAPrimeiraMensagemDoContato(admin, "org-1", "contato-1", "msg-1")).resolves.toBe(
      false,
    );
  });

  it("redelivery (without new id) is only valid when there is a single incoming message", async () => {
    const one = databaseOfMessages({ id: "msg-1", count: 1 });
    await expect(ehAPrimeiraMensagemDoContato(one.admin, "org-1", "contato-1", null)).resolves.toBe(
      true,
    );
    const many = databaseOfMessages({ id: "msg-1", count: 3 });
    await expect(
      ehAPrimeiraMensagemDoContato(many.admin, "org-1", "contato-1", null),
    ).resolves.toBe(false);
  });

  it("without any lines, and with a reading error, it is not valid: if in doubt, it is not recorded", async () => {
    const empty = databaseOfMessages({ id: null, count: 0 });
    await expect(
      ehAPrimeiraMensagemDoContato(empty.admin, "org-1", "contato-1", "msg-1"),
    ).resolves.toBe(false);
    const withError = databaseOfMessages({ id: "msg-1", count: 1 }, true);
    await expect(
      ehAPrimeiraMensagemDoContato(withError.admin, "org-1", "contato-1", "msg-1"),
    ).resolves.toBe(false);
  });

  it("the question is about INCOMING messages from this organization and this contact, in the order of arrival", async () => {
    const { admin, filtros: filters, ordens: orders } = databaseOfMessages({ id: "msg-1", count: 1 });
    await ehAPrimeiraMensagemDoContato(admin, "org-9", "contato-9", "msg-1");
    expect(filters).toEqual({
      organization_id: "org-9",
      contact_id: "contato-9",
      direction: "inbound",
    });
    expect(orders).toEqual(["sent_at", "created_at"]);
  });

  it("INPUT message from another organization does not decide this one (#1108)", async () => {
    const { admin, filtros: filters } = databaseOfTwoOrganizations([
      {
        id: "msg-de-fora",
        organization_id: "org-b",
        contact_id: "contato-1",
        direction: "inbound",
        sent_at: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "msg-1",
        organization_id: "org-a",
        contact_id: "contato-1",
        direction: "inbound",
        sent_at: "2026-02-01T00:00:00.000Z",
      },
    ]);

    await expect(
      ehAPrimeiraMensagemDoContato(admin, "org-a", "contato-1", "msg-1"),
    ).resolves.toBe(true);
    expect(filters.organization_id).toBe("org-a");
  });
});
