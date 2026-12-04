import { describe, expect, it } from "vitest";

import { deriveTemplateContract } from "@/lib/channels/meta/template-contract";

import {
  camposDoNegocioUsados,
  problemasDoMapa,
  resolverValoresDaCampanha,
  textoDoModeloParaAConversa,
  variaveisDaCampanhaSchema,
} from "./modelo";

const COMPONENTS = [
  { type: "HEADER", format: "IMAGE" },
  { type: "BODY", text: "Olá {{1}}! Sua {{2}} por {{3}} com frete grátis." },
  { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Quero" }] },
];
const CONTRACT = deriveTemplateContract({
  name: "oferta",
  language: "pt_BR",
  parameter_format: "POSITIONAL",
  components: COMPONENTS as never,
});
const MAP = variaveisDaCampanhaSchema.parse({
  "header:1": { kind: "fixed", value: "https://cdn.x/cafeteira.jpg" },
  "1": { kind: "contact_first_name" },
  "2": { kind: "lead_custom", key: "produto" },
  "3": { kind: "fixed", value: "R$ 189,90" },
});

describe("problemasDoMapa", () => {
  it("complete map: no problems", () => {
    expect(problemasDoMapa(CONTRACT, MAP)).toEqual([]);
  });

  it("variables without sources and nonpublic media links are rejected on save", () => {
    const { "2": _without, ...withoutTwo } = MAP;
    void _without;
    const problems = problemasDoMapa(CONTRACT, { ...withoutTwo, "header:1": { kind: "fixed", value: "cafeteira.jpg" } });
    expect(problems).toHaveLength(2);
    expect(problems.join(" ")).toMatch(/\{\{2\}\}/);
    expect(problems.join(" ")).toMatch(/https:\/\//);
  });

  it("header media cannot use contact names because contacts cannot supply an image", () => {
    expect(problemasDoMapa(CONTRACT, { ...MAP, "header:1": { kind: "contact_name" } })).toHaveLength(1);
  });
});

describe("resolverValoresDaCampanha", () => {
  it("resolves each contact variable: first name, deal field, fixed text and link", () => {
    const r = resolverValoresDaCampanha(CONTRACT, MAP, {
      nomeDoContato: "Maria José Pereira",
      camposDoNegocio: { produto: "Cafeteira Elétrica" },
    });
    expect(r).toEqual({
      ok: true,
      values: { "header:1": "https://cdn.x/cafeteira.jpg", "1": "Maria", "2": "Cafeteira Elétrica", "3": "R$ 189,90" },
    });
  });

  it("missing data excludes with a reason; phone-as-name does not count as a name", () => {
    const r = resolverValoresDaCampanha(CONTRACT, MAP, { nomeDoContato: "+5511987654321", camposDoNegocio: {} });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problemas).toHaveLength(2);
  });
});

describe("what the conversation stores", () => {
  it("template text with contact values, which the agent reads when the customer replies", () => {
    const text = textoDoModeloParaAConversa(
      { name: "oferta", language: "pt_BR", parameterFormat: "POSITIONAL", components: COMPONENTS },
      { "header:1": "https://cdn.x/cafeteira.jpg", "1": "Maria", "2": "Cafeteira", "3": "R$ 189,90" },
    );
    expect(text).toBe("Olá Maria! Sua Cafeteira por R$ 189,90 com frete grátis.");
  });

  it("reads deal fields only when the map uses them", () => {
    expect(camposDoNegocioUsados(MAP)).toEqual(["produto"]);
    expect(camposDoNegocioUsados({ "1": { kind: "contact_name" } })).toEqual([]);
  });
});
