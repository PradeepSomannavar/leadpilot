import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { fonteDeTemplates, rotaDeTemplates } from "@/lib/channels/templates-fonte";
import {
  contarVariaveis,
  IDIOMAS_DA_DEFINICAO,
  lerConteudo,
  LIMITE_BOTOES,
  LIMITE_CORPO,
  LIMITE_RODAPE,
  montarComponents,
} from "@/lib/channels/template-conteudo";

const FORM = "components/connections/FormularioDaDefinicao.tsx";
const CUSTOMER = "components/connections/TemplatesParceiroClient.tsx";
const screenTemplate = () => `${readFileSync(CUSTOMER, "utf8")}\n${readFileSync(FORM, "utf8")}`;


const MEDIA = "lib/channels/templates-midia.ts";

describe("Where do the definitions come from?", () => {
  it("intermediated channel searches the partner route", () => {
    expect(fonteDeTemplates("zernio")).toBe("parceiro");
  });

  it("official channel search on the usual route", () => {
    expect(fonteDeTemplates("meta_cloud")).toBe("oficial");
  });

  it("Graph-compatible partner searches on own route", () => {
    expect(fonteDeTemplates("datafy")).toBe("graph");
  });

  it("number per QR has no definition to list", () => {


    expect(fonteDeTemplates("waha")).toBeNull();
  });

  it("no channel resolved, doesn't search for anything", () => {
    expect(fonteDeTemplates(null)).toBeNull();
    expect(fonteDeTemplates(undefined)).toBeNull();
  });

  it("each source has its own route, and they are DIFFERENT", () => {


    expect(rotaDeTemplates("parceiro")).toBe("/api/v1/channels/partner/templates");
    expect(rotaDeTemplates("oficial")).toBe("/api/v1/channels/templates");
    expect(rotaDeTemplates("graph")).toBe("/api/v1/channels/graph-partner/templates");
    expect(rotaDeTemplates("parceiro")).not.toBe(rotaDeTemplates("oficial"));
    expect(rotaDeTemplates("graph")).not.toBe(rotaDeTemplates("parceiro"));
  });
});

describe("the links that disappear without noise", () => {
  it("the inbox screen DOES NOT decide on the name of the provider", () => {
    const source = readFileSync("components/inbox/JanelaFechadaAviso.tsx", "utf8");
    expect(source).toMatch(/fonteDeTemplates/);
    expect(source, "a tela está nomeando provider").not.toMatch(/"zernio"|"meta_cloud"|"waha"/);
  });

  it("the cache is BY SOURCE — otherwise the list from one account leaks to the other", () => {


    const source = readFileSync("components/inbox/JanelaFechadaAviso.tsx", "utf8");
    expect(source).toMatch(/queryKey: \["templates-da-conversa", fonte\]/);
  });

  it("the tab exists within the partner channel", () => {

    const source = readFileSync("components/connections/ConexoesShell.tsx", "utf8");
    expect(source).toMatch(/\n\s*<TemplatesParceiroClient \/>/);
    expect(source).toMatch(/Partner templates/);
  });

  it("the Graph tab MANAGE model — manage={false} is gone (#1734)", () => {
    const source = readFileSync("components/connections/ConexoesShell.tsx", "utf8");
    expect(source).toContain('<TemplatesParceiroClient rota={rotaDeTemplates("graph")} />');
    expect(source, "a aba Graph ainda entrega o cliente com gerenciar desligado").not.toContain(
      "gerenciar={false}",
    );
  });

  it("the route passes through SEAM, and does not speak to the platform directly", () => {
    const source = readFileSync("app/api/v1/channels/partner/templates/route.ts", "utf8");
    expect(source).toMatch(/adapter\.templates\.list/);
    expect(source).toMatch(/adapter\.templates\.create/);
    expect(source, "o select não usa a constante do seam").toMatch(
      /\.select\(`id, \$\{CHANNEL_SESSION_REF_COLUMNS\}`\)/,
    );
  });

  it("the mirror records WHICH connection it came from (migration 0144)", () => {


    const source = readFileSync("app/api/v1/channels/partner/templates/route.ts", "utf8");
    expect(source).toMatch(/channel_session_id: r\.ctx\.sessionId/);
    expect(source).toMatch(/\.eq\("channel_session_id", r\.ctx\.sessionId\)/);
  });

  it("create ALSO synchronizes — otherwise the operator creates the same thing twice", () => {


    const source = readFileSync("app/api/v1/channels/partner/templates/route.ts", "utf8");
    const iCreate = source.search(/(?:corpo|body)\.acao === "criar"/);
    const iSync = source.indexOf("adapter.templates.list");
    expect(iCreate).toBeGreaterThan(-1);
    expect(iSync).toBeGreaterThan(iCreate);
  });
});

describe("the content of the definition, and the field that caused the refusals", () => {
  it("reads body, header, footer and buttons of raw payload", () => {
    const c = lerConteudo([
      { type: "HEADER", format: "TEXT", text: "Olá" },
      { type: "BODY", text: "Seu pedido {{1}} chega dia {{2}}." },
      { type: "FOOTER", text: "Team" },
      { type: "BUTTONS", buttons: [{ type: "URL", text: "Rastrear" }] },
    ]);
    expect(c.body).toContain("Seu pedido");
    expect(c.header).toMatchObject({ formato: "TEXT", texto: "Olá" });
    expect(c.footer).toBe("Team");
    expect(c.botoes).toEqual([{ tipo: "URL", texto: "Rastrear" }]);
  });

  it("tolerates lower case — reading and writing use different formats", () => {


    const c = lerConteudo([{ type: "body", text: "oi" }]);
    expect(c.body).toBe("oi");
  });

  it("definition without footer is not an error", () => {
    const c = lerConteudo([{ type: "BODY", text: "oi" }]);
    expect(c.footer).toBeNull();
    expect(c.botoes).toEqual([]);
  });

  it("counts variables by the BIGGEST index, not by occurrences", () => {


    expect(contarVariaveis("oi {{1}}, tudo bem {{1}}?")).toBe(1);
    expect(contarVariaveis("{{1}} e {{3}}")).toBe(3);
    expect(contarVariaveis("sem variável")).toBe(0);
  });

  it("Assemble the example that the review requires — the cause of the refusals", () => {


    const comps = montarComponents({ body: "Olá {{1}}", exemplos: ["María"] }) as {
      type: string;
      example?: { body_text: string[][] };
    }[];
    expect(comps[0]?.example?.body_text).toEqual([["María"]]);
  });

  it("the example is ARRAY OF ARRAYS — simple array is rejected", () => {
    const comps = montarComponents({ body: "{{1}} {{2}}", exemplos: ["a", "b"] }) as {
      example?: { body_text: string[][] };
    }[];
    expect(Array.isArray(comps[0]?.example?.body_text?.[0])).toBe(true);
  });

  it("blank field becomes a marker, not empty — empty is also rejected", () => {
    const comps = montarComponents({ body: "Olá {{1}}", exemplos: ["  "] }) as {
      example?: { body_text: string[][] };
    }[];
    expect(comps[0]?.example?.body_text?.[0]?.[0]).toBe("exemplo");
  });

  it("without a variable DO NOT send an example — an empty field is also a refusal", () => {
    const comps = montarComponents({ body: "Fixed text", exemplos: [] }) as {
      example?: unknown;
    }[];
    expect(comps[0]?.example).toBeUndefined();
  });

  it("the screen OFFERS the category — before everything came out as UTILITY", () => {


    const source = screenTemplate();
    expect(source).toMatch(/category: categoria/);
    expect(source).toMatch(/value="MARKETING"/);
    expect(source).toMatch(/value="AUTHENTICATION"/);
  });

  it("and ASK for examples, instead of sending them without them", () => {
    const source = screenTemplate();


    expect(source).toMatch(/montarComponents\(\{[\s\S]{0,200}?exemplos,/);
    expect(source).toMatch(/nVariaveis > 0 &&/);
  });

  it("the route returns the CONTENT, not just the state", () => {
    const source = readFileSync("app/api/v1/channels/partner/templates/route.ts", "utf8");
    expect(source).toMatch(/components: \(t\.components as unknown\[\]\) \?\? \[\]/);
  });
});

describe("the complete form — language, header and buttons", () => {
  it("the language comes from LIST, not typed", () => {


    const source = screenTemplate();
    expect(source).toMatch(/IDIOMAS_DA_DEFINICAO\.map/);
    expect(source, "o idioma ainda é campo livre").not.toMatch(
      /placeholder="es"\s*\n\s*aria-label="Idioma"/,
    );
  });

  it("the list brings the codes in the platform format", () => {

    for (const i of IDIOMAS_DA_DEFINICAO) {
      expect(i.codigo, i.codigo).toMatch(/^[a-z]{2}(_[A-Z]{2})?$/);
    }
  });

  it("TEXT header takes OWN example", () => {


    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      cabecalho: { texto: "Oi {{1}}" },
    }) as { type: string; example?: { header_text?: string[] } }[];
    expect(c[0]?.type).toBe("HEADER");
    expect(c[0]?.example?.header_text).toHaveLength(1);
  });

  it("MEDIA header uses header_handle, not text", () => {
    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      cabecalho: { midiaUrl: "https://exemplo/foto.jpg" },
    }) as { type: string; format?: string; example?: { header_handle?: string[] } }[];
    expect(c[0]).toMatchObject({ type: "HEADER", format: "IMAGE" });
    expect(c[0]?.example?.header_handle).toEqual(["https://exemplo/foto.jpg"]);
  });

  it("the header comes BEFORE the body — the order is that of the message", () => {
    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      cabecalho: { texto: "Title" },
    }) as { type: string }[];
    expect(c.map((x) => x.type)).toEqual(["HEADER", "BODY"]);
  });

  it("the buttons come out in a SINGLE component, as requested by the contract", () => {
    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      botoes: [
        { tipo: "quick_reply", texto: "Yes" },
        { tipo: "url", texto: "View", url: "https://x.com" },
      ],
    }) as { type: string; buttons?: unknown[] }[];
    const bts = c.find((x) => x.type === "BUTTONS");
    expect(bts?.buttons).toHaveLength(2);
  });

  it("URL without address and phone number without number are NOT sent", () => {


    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      botoes: [
        { tipo: "url", texto: "View", url: "" },
        { tipo: "phone_number", texto: "Turn on", telefone: "" },
        { tipo: "quick_reply", texto: "Ok" },
      ],
    }) as { type: string; buttons?: { type: string }[] }[];
    const bts = c.find((x) => x.type === "BUTTONS");
    expect(bts?.buttons?.map((b) => b.type)).toEqual(["QUICK_REPLY"]);
  });

  it("button without text does not enter, and the ceiling is respected", () => {
    const c = montarComponents({
      body: "corpo",
      exemplos: [],
      botoes: [
        { tipo: "quick_reply", texto: "" },
        { tipo: "quick_reply", texto: "a" },
        { tipo: "quick_reply", texto: "b" },
        { tipo: "quick_reply", texto: "c" },
        { tipo: "quick_reply", texto: "d" },
      ],
    }) as { type: string; buttons?: unknown[] }[];
    expect(c.find((x) => x.type === "BUTTONS")?.buttons).toHaveLength(LIMITE_BOTOES);
  });

  it("the screen COUNTS the limits and BLOCKs sending — does not cut the text silently", () => {
    const source = screenTemplate();
    expect(source, "o corte silencioso voltou").not.toMatch(/slice\(0, LIMITE_/);
    expect(source).toMatch(/problemasDoModelo\(/);
    expect(source).toMatch(/data-contador/);
    expect(source).toMatch(/const temProblema = problemas\.length > 0;/);
    expect(source).toMatch(/disabled=\{[^}]*\|\| temProblema\}/);
    expect(LIMITE_CORPO).toBe(1024);
    expect(LIMITE_RODAPE).toBe(60);
  });

  it("text and media in the header are EXCLUDED — sending both is refusal", () => {
    const source = screenTemplate();
    expect(source).toMatch(/if \(e\.target\.value\) setMidiaUrl\(""\)/);
    expect(source).toMatch(/setMidiaUrl\(j\.data\.url\);\s*\n\s*setCabecalho\(""\);/);
    expect(source).toMatch(/cabecalho && "pointer-events-none opacity-50"/);
  });
});

describe("Upload the image and see the preview", () => {
  it("the media header UP the file — does not ask for pasted URL", () => {


    const source = screenTemplate();
    expect(source).toMatch(/type="file"/);
    expect(source).toMatch(/accept="image\/jpeg,image\/png"/);
    expect(source).toMatch(/\/api\/v1\/channels\/partner\/templates\/media/);
  });

  it("the route returns SIGNED link — the bucket is private", () => {


    const source = readFileSync(MEDIA, "utf8");
    expect(source).toMatch(/createSignedUrl\(caminho, VALIDADE_SEGUNDOS\)/);
    expect(source).toMatch(/7 \* 24 \* 60 \* 60/);
  });

  it("and refuses shape and size BEFORE uploading", () => {


    const source = readFileSync(MEDIA, "utf8");
    expect(source).toMatch(/TIPOS\.has\(mime\)/);
    expect(source).toMatch(/file\.size > TAMANHO_MAX/);
  });

  it("the preview is mounted, and NEXT to the form", () => {


    const source = screenTemplate();
    expect(source).toMatch(/\n\s*<PreviaDaDefinicao/);
    expect(source).toMatch(/lg:grid-cols-\[1fr_20rem\]/);
  });

  it("preview NOTICE of numbering with hole", () => {


    const source = readFileSync("components/connections/PreviaDaDefinicao.tsx", "utf8");
    expect(source).toMatch(/faltando/);
    expect(source).toMatch(/Numbering is sequential and the platform rejects it when there's a gap\./);
  });

  it("variables appear AS variables, not replaced", () => {


    const source = readFileSync("components/connections/PreviaDaDefinicao.tsx", "utf8");
    expect(source).toMatch(/\{corpo\}/);
    expect(source, "a prévia está substituindo as variáveis").not.toMatch(/replace\(.*\{\{/);
  });
});
