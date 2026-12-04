// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  FORMA_DE_UUID,
  caminhoDoModelo,
  portaDeToken,
  type ModeloDePorta,
} from "@/lib/auth/portas-de-token/porta";

const UUID = "3f2b8c1e-9a4d-4e7b-8c21-0d5e6f7a8b9c";
const OTHER_UUID = "7a1c5e90-2b3d-4f68-9a0e-1c2d3e4f5a6b";


function pageModel(
  segments: Record<string, string>,
  samples: Record<string, string>,
): ModeloDePorta {
  return { caminho: "/api/v1/paginas/[slug]", segmentos: segments, amostras: samples };
}

describe("portaDeToken — path must belong to /api/v1", () => {
  it.each(["/api/v2/pipelines", "/api/v1", "/pipelines", "api/v1/pipelines", "/api/internal/pipelines"])(
    "rejects template %s without an /api/v1/ prefix",
    (path) => {
      expect(() => portaDeToken(path)).toThrow("porta fora de /api/v1");
    },
  );

  it("also rejects object-form templates outside /api/v1", () => {
    expect(() => portaDeToken({ caminho: "/api/v2/x", segmentos: {}, amostras: {} })).toThrow(
      "porta fora de /api/v1",
    );
  });
});

describe("portaDeToken — catch-all gets no token entry point", () => {
  it("throws for a [...slug] segment", () => {
    expect(() => portaDeToken("/api/v1/docs/[...slug]")).toThrow("catch-all não ganha porta");
  });

  it("throws for an optional [[...slug]] catch-all segment", () => {
    expect(() => portaDeToken("/api/v1/docs/[[...slug]]")).toThrow("catch-all não ganha porta");
  });
});

describe("portaDeToken — alternative classes retain anchors", () => {
  const entryPoint = portaDeToken({
    caminho: "/api/v1/relatorios/[tipo]",
    segmentos: { tipo: "vendas|perdas" },
    amostras: { tipo: "vendas" },
  });

  it("accepts each class alternative", () => {
    expect(entryPoint.test("/api/v1/relatorios/vendas")).toBe(true);
    expect(entryPoint.test("/api/v1/relatorios/perdas")).toBe(true);
  });

  it.each([
    "/api/v1/relatorios/vendas/x",
    "/api/v1/relatorios/perdas/x",
    "/x/api/v1/relatorios/perdas",
    "/api/v1/relatorios/perdasx",
  ])("rejects %s: without parentheses, | would unanchor one side", (path) => {
    expect(entryPoint.test(path)).toBe(false);
  });
});

describe("portaDeToken — literal text is escaped", () => {
  const LITERALS: Array<[caminho: string, aceita: string, recusa: string]> = [
    ["/api/v1/export.csv", "/api/v1/export.csv", "/api/v1/exportXcsv"],
    ["/api/v1/a+b", "/api/v1/a+b", "/api/v1/aab"],
    ["/api/v1/follow-ups", "/api/v1/follow-ups", "/api/v1/followXups"],
  ];

  it.each(LITERALS)("template %s accepts only literal text without giving characters regex meaning", (path, accepts, refusal) => {
    const entryPoint = portaDeToken(path);

    expect(entryPoint.test(accepts)).toBe(true);
    expect(entryPoint.test(refusal)).toBe(false);
  });
});

describe("portaDeToken — anchored on both sides", () => {
  const entryPoint = portaDeToken("/api/v1/contacts");

  it("expression starts with ^ and ends with $", () => {
    expect(entryPoint.source.startsWith("^")).toBe(true);
    expect(entryPoint.source.endsWith("$")).toBe(true);
  });

  it("accepts the exact path", () => {
    expect(entryPoint.test("/api/v1/contacts")).toBe(true);
  });

  it.each([
    "/api/v1/contacts/",
    "/api/v1/contacts/x",
    "/api/v1/contactsx",
    "/x/api/v1/contacts",
    "x/api/v1/contacts",
    "/api/v1/contact",
  ])("rejects %s: without anchors, sibling or subpaths could slip through", (path) => {
    expect(entryPoint.test(path)).toBe(false);
  });
});

describe("portaDeToken — undeclared dynamic segments have UUID shape", () => {
  const entryPoint = portaDeToken("/api/v1/pipelines/[id]/stages");

  it("accepts a lowercase UUID", () => {
    expect(entryPoint.test(`/api/v1/pipelines/${UUID}/stages`)).toBe(true);
  });

  it("accepts the same uppercase UUID", () => {
    expect(entryPoint.test(`/api/v1/pipelines/${UUID.toUpperCase()}/stages`)).toBe(true);
  });

  it.each([
    ["um id que não é UUID", "/api/v1/pipelines/abc/stages"],
    ["um irmão literal no lugar do id", "/api/v1/pipelines/bulk/stages"],
    ["o id vazio", "/api/v1/pipelines//stages"],
    ["um sub-path depois de /stages", `/api/v1/pipelines/${UUID}/stages/x`],
    ["a barra no fim", `/api/v1/pipelines/${UUID}/stages/`],
    ["o pai, sem /stages", `/api/v1/pipelines/${UUID}`],
    ["um sufixo colado em /stages", `/api/v1/pipelines/${UUID}/stagesx`],
    ["um UUID com um caractere a mais", `/api/v1/pipelines/${UUID}0/stages`],
    ["um UUID com um caractere a menos", `/api/v1/pipelines/${UUID.slice(0, -1)}/stages`],
    ["um UUID com letra fora de hexadecimal", `/api/v1/pipelines/${UUID.slice(0, -1)}g/stages`],
  ])("rejects %s", (_reason, path) => {
    expect(entryPoint.test(path)).toBe(false);
  });

  it("FORMA_DE_UUID accepts UUIDs and rejects other shapes", () => {
    const shape = new RegExp(`^${FORMA_DE_UUID}$`, "i");

    expect(shape.test(UUID)).toBe(true);
    expect(shape.test("abc")).toBe(false);
    expect(shape.test(`${UUID}0`)).toBe(false);
    expect(shape.test("")).toBe(false);
  });

  it("two dynamic segments become two UUIDs in their respective positions", () => {
    const two = portaDeToken("/api/v1/ai/agents/[id]/versions/[versionId]");

    expect(two.test(`/api/v1/ai/agents/${UUID}/versions/${OTHER_UUID}`)).toBe(true);
    expect(two.test(`/api/v1/ai/agents/${UUID}/versions/abc`)).toBe(false);
    expect(two.test(`/api/v1/ai/agents/abc/versions/${OTHER_UUID}`)).toBe(false);
    expect(two.test(`/api/v1/ai/agents/${UUID}/versions`)).toBe(false);
  });
});

describe("portaDeToken — declared segment with class and sample", () => {
  const classValue = "[a-z0-9-]{1,40}";
  const model = pageModel({ slug: classValue }, { slug: "minha-pagina-1" });

  it("accepts the sample in the segment position", () => {
    expect(portaDeToken(model).test("/api/v1/paginas/minha-pagina-1")).toBe(true);
  });

  it.each([
    ["uma barra dentro do segmento", "/api/v1/paginas/a/b"],
    ["o segmento vazio", "/api/v1/paginas/"],
    ["um segmento acima do limite de 40", `/api/v1/paginas/${"a".repeat(41)}`],
    ["um caractere fora da classe", "/api/v1/paginas/a_b"],
    ["um sub-path depois do segmento", "/api/v1/paginas/minha-pagina-1/x"],
  ])("rejects %s", (_reason, path) => {
    expect(portaDeToken(model).test(path)).toBe(false);
  });

  it("accepts a segment at the 40-character limit", () => {
    expect(portaDeToken(model).test(`/api/v1/paginas/${"a".repeat(40)}`)).toBe(true);
  });

  it("mixed: undeclared [id] remains UUID and declared [slug] uses its class", () => {
    const mixed = portaDeToken({
      caminho: "/api/v1/clientes/[id]/paginas/[slug]",
      segmentos: { slug: classValue },
      amostras: { slug: "minha-pagina-1" },
    });

    expect(mixed.test(`/api/v1/clientes/${UUID}/paginas/minha-pagina-1`)).toBe(true);
    expect(mixed.test("/api/v1/clientes/abc/paginas/minha-pagina-1")).toBe(false);
    expect(mixed.test(`/api/v1/clientes/${UUID}/paginas/a/b`)).toBe(false);
  });
});

describe("portaDeToken — invalid declarations", () => {
  it.each(["[^/]+", ".+", "[a-z]*", "a/b"])(
    "throws for broad class %s",
    (classValue) => {
      expect(() => portaDeToken(pageModel({ slug: classValue }, { slug: "abc" }))).toThrow(
        "classe larga demais: slug",
      );
    },
  );

  it("throws for a declared segment absent from the path", () => {
    const model = pageModel(
      { slug: "[a-z]{3}", outro: "[a-z]{3}" },
      { slug: "abc", outro: "abc" },
    );

    expect(() => portaDeToken(model)).toThrow("segment outro doesn't exist in /api/v1/paginas/[slug]");
  });

  it("throws for a sample of a segment absent from the path", () => {
    const model = pageModel({ slug: "[a-z]{3}" }, { slug: "abc", fantasma: "x" });

    expect(() => portaDeToken(model)).toThrow("segment fantasma doesn't exist in /api/v1/paginas/[slug]");
  });

  it("throws when a segment has a class without a sample", () => {
    expect(() => portaDeToken(pageModel({ slug: "[a-z]{3}" }, {}))).toThrow("falta a amostra de slug");
  });

  it.each(["a b", "a/b", "", "ab", "abcd"])(
    "throws when sample %j does not fit the class",
    (sample) => {
      expect(() => portaDeToken(pageModel({ slug: "[a-z]{3}" }, { slug: sample }))).toThrow(
        "não cabe na classe de slug",
      );
    },
  );
});

describe("caminhoDoModelo", () => {
  it("returns the original text for a string template", () => {
    expect(caminhoDoModelo("/api/v1/pipelines/[id]/stages")).toBe("/api/v1/pipelines/[id]/stages");
  });

  it("returns the caminho field for an object template", () => {
    expect(caminhoDoModelo(pageModel({ slug: "[a-z]{3}" }, { slug: "abc" }))).toBe("/api/v1/paginas/[slug]");
  });
});
