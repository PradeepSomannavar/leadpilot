import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const ROUTE = "app/api/v1/ai/usage/route.ts";
const LOG = "lib/ai/log-invocation.ts";

describe("the usage route reads a telemetry table", () => {
  const bodyOfFunction = (() => {
    const baseline = readFileSync("supabase/baseline.sql", "utf8");

    const start = baseline.lastIndexOf("create or replace function public.fn_uso_de_ia(");
    return start === -1 ? "" : baseline.slice(start, baseline.indexOf("$$;", start));
  })();

  it("the route asks fn_uso_de_ia", () => {


    const source = readFileSync(ROUTE, "utf8");
    expect(source).toContain('.rpc("fn_uso_de_ia"');
  });

  it("the llm_calls query function", () => {
    expect(bodyOfFunction.length, "fn_uso_de_ia não encontrada no baseline").toBeGreaterThan(500);
    expect(bodyOfFunction).toMatch(/from public\.llm_calls/);
  });

  it("DO NOT query ai_invocations — neither the route nor the role", () => {


    const source = readFileSync(ROUTE, "utf8");
    expect(
      source.includes('.from("ai_invocations")'),
      "a rota voltou a ler ai_invocations — com llm_calls já sendo a leitura primária, isso conta a mesma linha duas vezes",
    ).toBe(false);
    expect(bodyOfFunction).not.toMatch(/ai_invocations/);
  });
});

describe("whoever writes telemetry writes in one place", () => {
  it("logInvocation writes to llm_calls", () => {
    const source = readFileSync(LOG, "utf8");
    expect(source).toContain('.from("llm_calls")');
  });

  it("logInvocation NO LONGER writes to ai_invocations", () => {


    const source = readFileSync(LOG, "utf8");
    expect(source.includes('.from("ai_invocations")')).toBe(false);
  });
});

describe("the model-derived provider", () => {
  it("recognizes the four supported providers", async () => {
    const { providerDoModelo: providerTemplate } = await import("@/lib/ai/log-invocation");
    expect(providerTemplate("anthropic/claude-sonnet-5")).toBe("anthropic");
    expect(providerTemplate("claude-haiku-4-5")).toBe("anthropic");
    expect(providerTemplate("openai/text-embedding-3-small")).toBe("openai");
    expect(providerTemplate("gpt-5-mini")).toBe("openai");
    expect(providerTemplate("gemini-2.5-pro")).toBe("google");
  });

  it("id with unknown bar becomes openrouter, not a manufacturer's guess", () => {


    return import("@/lib/ai/log-invocation").then(({ providerDoModelo: providerTemplate }) => {
      expect(providerTemplate("meta-llama/llama-3.3-70b-instruct")).toBe("openrouter");
      expect(providerTemplate("qwen/qwen3-max")).toBe("openrouter");
    });
  });

  it("Jev is typesafe, not OpenRouter — even with the slash in the id", async () => {


    const { providerDoModelo: providerTemplate } = await import("@/lib/ai/log-invocation");
    expect(providerTemplate("typesafe/jev-1.13.0")).toBe("typesafe");
    expect(providerTemplate("jev-1.13.0")).toBe("typesafe");
  });

  it("what cannot be known becomes 'unknown', never a guess", async () => {


    const { providerDoModelo: providerTemplate } = await import("@/lib/ai/log-invocation");
    expect(providerTemplate("modelo-sem-fabricante")).toBe("desconhecido");
    expect(providerTemplate("")).toBe("desconhecido");
  });
});

describe("backfill is idempotent", () => {
  it("the baseline marks the origin line and ignores conflict", () => {
    const baseline = readFileSync("supabase/baseline.sql", "utf8");
    const block = baseline.slice(baseline.indexOf("insert into public.llm_calls ("));
    expect(block).toContain("legacy_invocation_id");
    expect(block.slice(0, 3000)).toContain("on conflict do nothing");
    expect(baseline).toContain("llm_calls_legacy_invocation_unique");
  });
});
