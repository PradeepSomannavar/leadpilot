import { describe, expect, it } from "vitest";

import {
  escolherModeloDoProvedor,
  escolherModeloNoCatalogo,
  type ModeloDoCatalogo,
} from "@/lib/ai/agents/escolher-modelo";

const withTools = (id: string, input = 100, output = 200): ModeloDoCatalogo => ({
  model_id: id,
  supports_tools: true,
  input_price_per_million_cents: input,
  output_price_per_million_cents: output,
});

describe("escolherModeloDoProvedor", () => {
  it("the curated model wins without price reevaluation", () => {


    const choice = escolherModeloDoProvedor([
      withTools("barato/x", 1, 1),
      { ...withTools("curado/y", 900, 900), is_default_for_provider: true },
    ]);
    expect(choice).toEqual({ escolhido: true, modelId: "curado/y", origem: "curado" });
  });

  it("without a curated model, chooses the cheapest SUITABLE model instead of blocking", () => {

    const choice = escolherModeloDoProvedor([
      withTools("caro/a", 500, 500),
      withTools("barato/b", 10, 20),
      withTools("medio/c", 100, 100),
    ]);
    expect(choice).toEqual({ escolhido: true, modelId: "barato/b", origem: "automatico" });
  });

  it("NEVER chooses a model without tools, however cheap", () => {
    const choice = escolherModeloDoProvedor([
      { model_id: "gratis/sem-tools", supports_tools: false, input_price_per_million_cents: 0, output_price_per_million_cents: 0 },
      withTools("pago/com-tools", 300, 300),
    ]);
    expect(choice).toMatchObject({ escolhido: true, modelId: "pago/com-tools" });
  });

  it("a catalog containing only models without tools refuses with the correct reason", () => {


    const choice = escolherModeloDoProvedor([
      { model_id: "a", supports_tools: false },
      { model_id: "b", supports_tools: null },
    ]);
    expect(choice).toEqual({ escolhido: false, motivo: "nenhum_com_ferramentas" });
  });

  it("an empty catalog is a distinct reason: the causes require different guidance", () => {
    expect(escolherModeloDoProvedor([])).toEqual({ escolhido: false, motivo: "catalogo_vazio" });
  });

  it("the choice is stable: same catalog, same model", () => {


    const catalog = [withTools("z/igual", 50, 50), withTools("a/igual", 50, 50)];
    const one = escolherModeloDoProvedor(catalog);
    const two = escolherModeloDoProvedor([...catalog].reverse());
    expect(one).toEqual(two);
    expect(one).toMatchObject({ modelId: "a/igual" });
  });

  it("an unknown price does not beat a known-price option", () => {


    const choice = escolherModeloDoProvedor([
      { model_id: "sem/preco", supports_tools: true },
      withTools("com/preco", 400, 400),
    ]);
    expect(choice).toMatchObject({ modelId: "com/preco" });
  });

  it("does NOT choose the free tier when a suitable paid model exists", () => {
    const choice = escolherModeloDoProvedor([
      { ...withTools("gratis/limitado", 0, 0) },
      withTools("pago/barato", 15, 30),
      withTools("pago/caro", 900, 900),
    ]);
    expect(choice).toMatchObject({ modelId: "pago/barato" });
  });

  it("uses the free model if it is the only option, rather than having no agent", () => {
    const choice = escolherModeloDoProvedor([
      withTools("gratis/a", 0, 0),
      withTools("gratis/b", 0, 0),
    ]);
    expect(choice).toMatchObject({ escolhido: true, origem: "automatico" });
  });

  it("does NOT choose the :batch variant, even if cheapest with tools", () => {


    const choice = escolherModeloDoProvedor([
      withTools("x", 10, 50),
      withTools("x:batch", 5, 25),
    ]);
    expect(choice).toEqual({ escolhido: true, modelId: "x", origem: "automatico" });
  });
});

describe("escolherModeloNoCatalogo", () => {
  function adminStub(response: { data: unknown; error: unknown }) {
    const filters: Array<[string, string, unknown]> = [];
    const chain = {
      from: (table: string) => {
        filters.push(["from", table, null]);
        return chain;
      },
      select: () => chain,
      eq: (column: string, value: unknown) => {
        filters.push(["eq", column, value]);
        return chain;
      },
      is: (column: string, value: unknown) => {
        filters.push(["is", column, value]);
        return chain;
      },
      then: (ok: (r: typeof response) => void) => ok(response),
    };
    return { admin: chain as unknown as Parameters<typeof escolherModeloNoCatalogo>[0], filtros: filters };
  }

  it("AI_PROVIDER=openai: the stored pair is the curated OpenAI pair read only from its catalog", async () => {
    const { admin, filtros: filters } = adminStub({
      data: [
        withTools("gpt-5-mini", 25, 200),
        { ...withTools("gpt-5.6-terra", 250, 1000), is_default_for_provider: true },
      ],
      error: null,
    });
    const choice = await escolherModeloNoCatalogo(admin, "openai");
    expect(choice).toEqual({ escolhido: true, modelId: "gpt-5.6-terra", origem: "curado" });
    expect(filters).toEqual([
      ["from", "ai_models", null],
      ["eq", "provider", "openai"],
      ["is", "deprecated_at", null],
    ]);
  });

  it("an empty catalog (OpenRouter before sync) selects nothing", async () => {
    const { admin } = adminStub({ data: [], error: null });
    expect(await escolherModeloNoCatalogo(admin, "openrouter")).toEqual({
      escolhido: false,
      motivo: "catalogo_vazio",
    });
  });

  it("a failed read returns null, distinct from an empty catalog, without throwing", async () => {
    const { admin } = adminStub({ data: null, error: { message: "boom" } });
    expect(await escolherModeloNoCatalogo(admin, "openai")).toBeNull();
  });
});
