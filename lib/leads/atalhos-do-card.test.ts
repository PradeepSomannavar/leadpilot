import { describe, expect, it } from "vitest";

import { pipelineConfigPatchSchema } from "@/lib/schemas/settings";

import {
  atalhosDoFunil,
  atalhosParaExibir,
  esquemaDoModelo,
  marcadoresDoModelo,
  motivoDaRecusaDoModelo,
  modeloAceito,
  montarHref,
  normalizarTelefoneParaTel,
  valorDoMarcador,
  type AtalhoDoCard,
  type DadosDoAtalho,
} from "./atalhos-do-card";


const DATA: DadosDoAtalho = {
  telefone: "+55 (11) 99999-9999",
  nome: "Maria Silva",
  email: "maria@exemplo.com",
  lead: { id: "lead-1", campos: { erp_id: "ERP-4471", valor_frete: 0 } },
  contato: { id: "contato-1", campos: { cpf: "123.456.789-09" } },
};

function shortcut(partial: Partial<AtalhoDoCard>): AtalhoDoCard {
  return { rotulo: "Open", icone: "link", url: "https://exemplo.com/", ...partial };
}

describe("scheme allowlist — WRITE rejection", () => {
  const FORBIDDEN_ITEMS = [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)  ",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
    "//exemplo.com/pedido",
  ];

  it.each(FORBIDDEN_ITEMS)("pipeline patch rejects %j", (url) => {
    const r = pipelineConfigPatchSchema.safeParse({
      atalhos: [{ rotulo: "Turn on", icone: "telefone", url }],
    });
    expect(r.success).toBe(false);
  });

  it("patch accepts exactly the three delivered schemes", () => {
    const accepted = ["tel:{{telefone}}", "http://pedidos.exemplo.com/", "https://exemplo.com/?c={{erp_id}}"];
    for (const url of accepted) {
      const r = pipelineConfigPatchSchema.safeParse({
        atalhos: [{ rotulo: "Open", icone: "link", url }],
      });
      expect(r.success, `${url} deveria passar`).toBe(true);
    }
    for (const url of FORBIDDEN_ITEMS) {
      expect(modeloAceito(url), `${url} não deveria passar`).toBe(false);
    }
  });

  it("scheme is read lowercase: `TEL:` and `HTTPS:` work", () => {
    expect(esquemaDoModelo("TEL:+5511999999999")).toBe("tel:");
    expect(esquemaDoModelo("HTTPS://x.exemplo.com")).toBe("https:");
    expect(modeloAceito("TEL:+5511999999999")).toBe(true);
  });

  it("rejects `http:`/`https:` without `//` and templates without destination", () => {
    expect(modeloAceito("https:javascript:alert(1)")).toBe(false);
    expect(modeloAceito("tel:")).toBe(false);
    expect(motivoDaRecusaDoModelo("https:exemplo.com")).toBe("sem_barras");
    expect(motivoDaRecusaDoModelo("tel:")).toBe("sem_destino");
  });

  it("domain stays fixed in template: markers only after first `/`", () => {
    const data: DadosDoAtalho = {
      lead: { campos: { site: "outro-dominio.example", x: ".outro-dominio.example" } },
    };
    for (const url of [
      "https://{{lead.site}}/pedido",
      "https://erp.exemplo.com{{lead.x}}/p",
      "http://erp.exemplo.com:{{lead.x}}/p",
      "https://{{lead.x}}@erp.exemplo.com/p",
    ]) {
      expect(modeloAceito(url), url).toBe(false);
      expect(motivoDaRecusaDoModelo(url), url).toBe("marcador_no_dominio");
      expect(montarHref(url, data), url).toBeNull();
      expect(atalhosParaExibir([shortcut({ url })], data), url).toEqual([]);
      expect(pipelineConfigPatchSchema.safeParse({ atalhos: [shortcut({ url })] }).success, url).toBe(false);
    }

    expect(modeloAceito("https://erp.exemplo.com/{{lead.x}}")).toBe(true);
    expect(modeloAceito("https://x.com/?c={{lead.x}}")).toBe(true);
    expect(montarHref("https://x.com/?c={{lead.x}}", data)).toBe(
      "https://x.com/?c=.outro-dominio.example",
    );
    expect(modeloAceito("https://erp.exemplo.com?c={{lead.x}}")).toBe(true);
    expect(modeloAceito("https://erp.exemplo.com#{{lead.x}}")).toBe(true);
  });

  it("browser determines domain: extra slashes and backslashes before host do not expose domain to field", () => {


    const data: DadosDoAtalho = { lead: { campos: { x: "outro-dominio.example" } } };
    for (const url of [
      "https:///{{lead.x}}",
      "https:////{{lead.x}}",
      "https:/\\{{lead.x}}",
      "https:\\\\{{lead.x}}",
      "https://\\{{lead.x}}/p",
      "http:///{{lead.x}}?c=1",
    ]) {


      expect(montarHref(url, data), url).toBeNull();
      expect(atalhosParaExibir([shortcut({ url })], data), url).toEqual([]);
      expect(modeloAceito(url), url).toBe(false);
      expect(pipelineConfigPatchSchema.safeParse({ atalhos: [shortcut({ url })] }).success, url).toBe(false);
    }
    expect(motivoDaRecusaDoModelo("https:///{{lead.x}}")).toBe("marcador_no_dominio");
    expect(motivoDaRecusaDoModelo("https://\\{{lead.x}}/p")).toBe("marcador_no_dominio");

    expect(montarHref("https:///x.com/?c={{lead.x}}", data)).not.toBeNull();
  });

  it("rejects above cap and control characters anywhere", () => {
    expect(modeloAceito(`https://exemplo.com/${"a".repeat(2100)}`)).toBe(false);
    expect(motivoDaRecusaDoModelo(`https://exemplo.com/${"a".repeat(2100)}`)).toBe("longo");
    expect(motivoDaRecusaDoModelo(`https://exemplo.com/\u0000`)).toBe("invisivel");
  });

  it("schema limits to six shortcuts and requires label and catalog icon", () => {
    const seven = Array.from({ length: 7 }, (_, i) =>
      shortcut({ rotulo: `A${i}`, url: `https://exemplo.com/${i}` }),
    );
    expect(pipelineConfigPatchSchema.safeParse({ atalhos: seven }).success).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({
        atalhos: [{ rotulo: "", icone: "link", url: "https://exemplo.com/" }],
      }).success,
    ).toBe(false);
    expect(
      pipelineConfigPatchSchema.safeParse({
        atalhos: [{ rotulo: "Open", icone: "foguete", url: "https://exemplo.com/" }],
      }).success,
    ).toBe(false);
  });
});

describe("scheme allowlist — RENDER rejection", () => {
  it("`javascript:` shortcut stored OUTSIDE form does not become link", () => {


    const ofDatabase = [{ rotulo: "Turn on", icone: "telefone", url: "javascript:alert(document.cookie)" }];
    expect(atalhosParaExibir(ofDatabase, DATA)).toEqual([]);
  });

  it.each([
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "vbscript:msgbox(1)",
    "javascript:alert(1)",
  ])("`%s` produces no href", (url) => {
    expect(montarHref(url, DATA)).toBeNull();
  });

  it("field value does not change link destination", () => {


    const href = montarHref("https://pedidos.exemplo.com/?cliente={{erp_id}}", {
      ...DATA,
      lead: { id: "l", campos: { erp_id: "A&B#C" } },
    });
    expect(href).toBe("https://pedidos.exemplo.com/?cliente=A%26B%23C");
  });

  it("value RESEMBLING a scheme remains encoded within value", () => {
    const href = montarHref("https://exemplo.com/?nome={{nome}}", {
      ...DATA,
      nome: "javascript:alert(1)",
    });
    expect(href).toBe("https://exemplo.com/?nome=javascript%3Aalert(1)");
    expect(href?.startsWith("https://")).toBe(true);
  });
});

describe("phone: link contains only `+` and digits", () => {
  it("normalizes human input and database storage", () => {
    expect(normalizarTelefoneParaTel("+55 (11) 99999-9999")).toBe("+5511999999999");
    expect(normalizarTelefoneParaTel("11 99999-9999")).toBe("11999999999");
    expect(normalizarTelefoneParaTel("+5511999999999")).toBe("+5511999999999");
  });

  it("rejects non-phone values, making button disappear", () => {
    expect(normalizarTelefoneParaTel("")).toBeNull();
    expect(normalizarTelefoneParaTel(null)).toBeNull();
    expect(normalizarTelefoneParaTel("119")).toBeNull();
    expect(normalizarTelefoneParaTel("ramal 4021")).toBeNull();
  });

  it("`tel:` contains dialable number without spaces or parentheses", () => {
    expect(montarHref("tel:{{telefone}}", DATA)).toBe("tel:+5511999999999");

    expect(montarHref("tel:{{telefone}}", { telefone: "(11) 99999-9999" })).toBe(
      "tel:11999999999",
    );
  });

  it("`tel:` with literal extension preserves template digit order", () => {
    expect(montarHref("tel:{{telefone}},ramal 4021", { telefone: "+5511999999999" })).toBe(
      "tel:+55119999999994021",
    );
  });

  it("without phone, `tel:` is not built and button is absent", () => {
    expect(montarHref("tel:{{telefone}}", { telefone: null })).toBeNull();
    expect(
      atalhosParaExibir([shortcut({ icone: "telefone", url: "tel:{{telefone}}" })], {}),
    ).toEqual([]);
  });
});

describe("markers: without data the button does NOT appear", () => {
  it("lists template markers without duplicates or case sensitivity", () => {
    expect(marcadoresDoModelo("https://x/?a={{ nome }}&b={{erp_id}}&c={{NOME}}")).toEqual([
      "nome",
      "erp_id",
    ]);
  });

  it("resolves fixed markers", () => {
    expect(valorDoMarcador("nome", DATA)).toBe("Maria Silva");
    expect(valorDoMarcador("primeiro_nome", DATA)).toBe("Maria");
    expect(valorDoMarcador("email", DATA)).toBe("maria@exemplo.com");
    expect(valorDoMarcador("telefone", DATA)).toBe("+5511999999999");
  });

  it("`{{documento}}` falls back to contact custom field: database stores only hash", () => {
    expect(valorDoMarcador("documento", DATA)).toBe("123.456.789-09");
    expect(valorDoMarcador("documento", { contato: { campos: { cnpj: "12.345.678/0001-90" } } })).toBe(
      "12.345.678/0001-90",
    );
    expect(valorDoMarcador("documento", {})).toBeNull();
  });

  it("unprefixed custom field checks DEAL before contact", () => {
    expect(valorDoMarcador("erp_id", DATA)).toBe("ERP-4471");
    expect(
      valorDoMarcador("codigo", {
        lead: { campos: { codigo: "do-negocio" } },
        contato: { campos: { codigo: "do-contato" } },
      }),
    ).toBe("do-negocio");
    expect(valorDoMarcador("contact.codigo", DATA)).toBeNull();
  });

  it("resolves `{{lead.id}}` and `{{contact.id}}`", () => {
    expect(valorDoMarcador("lead.id", DATA)).toBe("lead-1");
    expect(valorDoMarcador("contact.id", DATA)).toBe("contato-1");
  });

  it("email without `@` and non-text values count as MISSING", () => {
    expect(valorDoMarcador("email", { email: "maria.exemplo.com" })).toBeNull();
    expect(valorDoMarcador("erp_id", { lead: { campos: { erp_id: { a: 1 } } } })).toBeNull();

    expect(valorDoMarcador("erp_id", { lead: { campos: { erp_id: 4471 } } })).toBe("4471");
  });

  it("ONE missing marker hides entire button, never raw `{{...}}`", () => {
    const withMissing = atalhosParaExibir(
      [shortcut({ icone: "carrinho", url: "https://pedidos.exemplo.com/?c={{erp_id}}", rotulo: "Tirar pedido" })],
      { nome: "Maria" },
    );
    expect(withMissing).toEqual([]);

    const href = montarHref("https://pedidos.exemplo.com/?c={{erp_id}}", { nome: "Maria" });
    expect(href).toBeNull();
  });

  it("shortcut WITHOUT markers always appears: fixed URL needs no data", () => {
    const fixed = atalhosParaExibir(
      [shortcut({ rotulo: "Central do PABX", url: "https://pabx.exemplo.com/" })],
      {},
    );
    expect(fixed).toHaveLength(1);
    expect(fixed[0]?.href).toBe("https://pabx.exemplo.com/");
    expect(fixed[0]?.externo).toBe(true);
  });
});

describe("three example buttons from the issue", () => {
  const CONFIGURED: AtalhoDoCard[] = [
    { rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}" },
    { rotulo: "Tirar pedido", icone: "carrinho", url: "https://pedidos.exemplo.com/?cliente={{erp_id}}" },
    { rotulo: "Segunda via", icone: "boleto", url: "https://financeiro.exemplo.com/boleto?doc={{documento}}&email={{email}}" },
  ];

  it("renders all three with href assembled field by field", () => {
    const visibleItems = atalhosParaExibir(CONFIGURED, DATA);
    expect(visibleItems.map((a) => a.rotulo)).toEqual(["Turn on", "Tirar pedido", "Segunda via"]);
    expect(visibleItems.map((a) => a.href)).toEqual([
      "tel:+5511999999999",
      "https://pedidos.exemplo.com/?cliente=ERP-4471",
      "https://financeiro.exemplo.com/boleto?doc=123.456.789-09&email=maria%40exemplo.com",
    ]);

    expect(visibleItems.map((a) => a.externo)).toEqual([false, true, true]);
  });

  it("hides ONLY button with missing data: others remain", () => {
    const withoutDocument = atalhosParaExibir(CONFIGURED, {
      telefone: "+5511999999999",
      email: "maria@exemplo.com",
      lead: { campos: { erp_id: "ERP-4471" } },
    });
    expect(withoutDocument.map((a) => a.rotulo)).toEqual(["Turn on", "Tirar pedido"]);
  });

  it("without all three data items, entire strip disappears", () => {
    expect(atalhosParaExibir(CONFIGURED, {})).toEqual([]);
  });
});

describe("jsonb read — dirty records do not break the rest", () => {
  it("`atalhosDoFunil` returns shortcut-shaped entries and discards others", () => {
    const settings = {
      atalhos: [
        { rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}" },
        null,
        "texto solto",
        { rotulo: "", icone: "telefone", url: "tel:1" },
        { rotulo: "Sem ícone", icone: "foguete", url: "https://x.com/" },
      ],
    };
    expect(atalhosDoFunil(settings)).toEqual([
      { rotulo: "Turn on", icone: "telefone", url: "tel:{{telefone}}" },
    ]);
  });

  it("INVALID template survives read so editor can repair it", () => {
    const readItems = atalhosDoFunil({
      atalhos: [{ rotulo: "Quebrado", icone: "link", url: "javascript:alert(1)" }],
    });
    expect(readItems).toHaveLength(1);
    expect(atalhosParaExibir(readItems, DATA)).toEqual([]);
  });

  it("missing settings key or garbage returns empty list", () => {
    expect(atalhosDoFunil(null)).toEqual([]);
    expect(atalhosDoFunil({})).toEqual([]);
    expect(atalhosDoFunil({ atalhos: "não é lista" })).toEqual([]);
    expect(atalhosParaExibir(undefined, DATA)).toEqual([]);
  });

  it("six-shortcut cap also applies to reads", () => {
    const eight = Array.from({ length: 8 }, (_, i) => ({
      rotulo: `A${i}`,
      icone: "link" as const,
      url: `https://exemplo.com/${i}`,
    }));
    expect(atalhosDoFunil({ atalhos: eight })).toHaveLength(6);
  });
});

describe("dialing without country code (#3487, second slice)", () => {
  const BR = { telefone: "+55 11 98888-7777" };
  const ENABLE = { rotulo: "Turn on", icone: "telefone" as const, url: "tel:{{telefone}}" };

  it("`sem_pais` removes 55 and `+`: PBX dialing format", () => {
    expect(montarHref("tel:{{telefone}}", BR, { discagem: "sem_pais" })).toBe("tel:11988887777");
  });

  it("`completo` remains default: existing international dialing behavior unchanged", () => {
    expect(montarHref("tel:{{telefone}}", BR)).toBe("tel:+5511988887777");
    expect(montarHref("tel:{{telefone}}", BR, { discagem: "completo" })).toBe("tel:+5511988887777");
  });

  it("literal `55` in template is also removed: option overrides text", () => {
    expect(
      montarHref("tel:+55{{telefone}}", { telefone: "11988887777" }, { discagem: "sem_pais" }),
    ).toBe("tel:11988887777");
  });

  it("12-digit landline loses country code; number without `+` also reduced", () => {
    expect(montarHref("tel:{{telefone}}", { telefone: "+55 11 3333-4444" }, { discagem: "sem_pais" })).toBe(
      "tel:1133334444",
    );
    expect(montarHref("tel:{{telefone}}", { telefone: "5511988887777" }, { discagem: "sem_pais" })).toBe(
      "tel:11988887777",
    );
  });

  it("does not invent rules for non-Brazilian numbers", () => {

    expect(montarHref("tel:{{telefone}}", { telefone: "+1 415 555 2671" }, { discagem: "sem_pais" })).toBe(
      "tel:14155552671",
    );
  });

  it("does not cut `55` followed by invalid area code: only country-shaped prefixes", () => {


    expect(montarHref("tel:{{telefone}}", { telefone: "+55 09 9999-9999" }, { discagem: "sem_pais" })).toBe(
      "tel:550999999999",
    );
  });

  it("strip forwards option; without phone button remains absent", () => {
    const visibleItems = atalhosParaExibir([{ ...ENABLE, discagem: "sem_pais" }], BR);
    expect(visibleItems.map((a) => a.href)).toEqual(["tel:11988887777"]);
    expect(visibleItems[0]?.externo).toBe(false);
    expect(atalhosParaExibir([{ ...ENABLE, discagem: "sem_pais" }], {})).toEqual([]);
  });

  it("registration accepts option and rejects unlisted value", () => {
    expect(pipelineConfigPatchSchema.safeParse({ atalhos: [{ ...ENABLE, discagem: "sem_pais" }] }).success).toBe(
      true,
    );
    expect(pipelineConfigPatchSchema.safeParse({ atalhos: [ENABLE] }).success).toBe(true);
    expect(pipelineConfigPatchSchema.safeParse({ atalhos: [{ ...ENABLE, discagem: "sem_ddi" }] }).success).toBe(
      false,
    );
  });

  it("option survives jsonb read; unknown value does not become field", () => {
    const [withOption] = atalhosDoFunil({ atalhos: [{ ...ENABLE, discagem: "sem_pais" }] });
    expect(withOption).toEqual({ ...ENABLE, discagem: "sem_pais" });
    expect(atalhosDoFunil({ atalhos: [ENABLE] })[0]).toEqual(ENABLE);
    expect(atalhosDoFunil({ atalhos: [{ ...ENABLE, discagem: "xx" }] })[0]).toEqual(ENABLE);
  });
});
