import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { linhaLegivel, rodarProva } from "./prova-cache-openrouter";


function importsOf(path: string): string[] {
  return [...readFileSync(path, "utf8").matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]!);
}

type Body = Record<string, unknown> & {
  model: string;
  session_id?: string;
  cache_control?: unknown;
  provider?: { only: string[]; allow_fallbacks: boolean };
  messages: Array<{ role: string; content: unknown }>;
};

const ENDPOINTS = [
  { tag: "anthropic", provider_name: "Anthropic", pricing: { prompt: "0.000001" } },
  { tag: "amazon-bedrock/us", provider_name: "Amazon Bedrock", pricing: { prompt: "0.000001" } },
];
const NAME: Record<string, string> = { anthropic: "Anthropic", "amazon-bedrock": "Amazon Bedrock", "amazon-bedrock/us": "Amazon Bedrock" };

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function openRouterFake(rejection: { only404?: string[]; cache400?: string[]; semSaldo?: string[] } = {}) {
  const bodies: Body[] = [];
  const urls: string[] = [];
  const seen = new Map<string, number>();
  const f = (async (input: unknown, init?: { body?: unknown }) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith("/endpoints")) return json(200, { data: { endpoints: ENDPOINTS } });
    const bodyLocal = JSON.parse(String(init?.body)) as Body;
    bodies.push(bodyLocal);
    const tag = bodyLocal.provider?.only[0] ?? "";
    if (rejection.only404?.includes(tag)) return json(404, { error: { message: "No allowed providers", code: 404 } });
    if (rejection.cache400?.includes(tag)) return json(400, { error: { message: "cache_control: extra inputs", code: 400 } });
    if (rejection.semSaldo?.includes(tag)) return json(402, { error: { message: "This request requires more credits", code: 402 } });
    const n = (seen.get(bodyLocal.session_id ?? "") ?? 0) + 1;
    seen.set(bodyLocal.session_id ?? "", n);
    const prompt = 5_600;
    return json(200, {
      id: `gen-${bodies.length}`,
      object: "chat.completion",
      created: 1,
      model: bodyLocal.model,
      provider: NAME[tag],
      choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
      usage: {
        prompt_tokens: prompt,
        completion_tokens: 1,
        total_tokens: prompt + 1,
        prompt_tokens_details: n === 1 ? { cached_tokens: 0, cache_write_tokens: 5_500 } : { cached_tokens: 5_500, cache_write_tokens: 0 },

        cost: n === 1 ? (5_500 * 2 + 100) * 0.000001 : (5_500 * 0.1 + 100) * 0.000001,
        is_byok: false,
        cost_details: { upstream_inference_cost: null },
      },
    });
  }) as typeof fetch;
  return { f, corpos: bodies, urls };
}

async function run(f: typeof fetch) {
  const output: string[] = [];
  const r = await rodarProva({
    fetch: f,
    chave: "sk-or-teste",
    modelos: ["anthropic/claude-haiku-4.5"],
    salt: "salt-fixo",
    escrever: (l) => output.push(l),
  });
  return { ...r, saida: output };
}

describe("the paid OpenRouter cache proof script", () => {
  it("requires only the OpenRouter key, without accessing app env (Supabase) or providers.ts", () => {
    expect(importsOf("scripts/prova-cache-openrouter.ts").sort()).toEqual([
      "@/lib/agent-engine/edge/llm/cache-da-openrouter",
      "@/lib/agent-engine/edge/llm/stable-prefix",
      "@ai-sdk/openai",
      "ai",
      "node:crypto",
    ]);
    expect(importsOf("lib/agent-engine/edge/llm/cache-da-openrouter.ts")).toEqual(["./stable-prefix"]);
    expect(importsOf("lib/agent-engine/edge/llm/stable-prefix.ts").sort()).toEqual(["ai", "node:crypto"]);
  });

  it("⭐ each listed tag receives the pinned wrapper body in two calls using the same session", async () => {
    const { f, corpos: bodiesLocal, urls } = openRouterFake();
    const { aprovada: approved, linhas: rows } = await run(f);

    expect(urls[0]).toBe("https://openrouter.ai/api/v1/models/anthropic/claude-haiku-4.5/endpoints");
    expect(urls.slice(1).every((u) => u === "https://openrouter.ai/api/v1/chat/completions")).toBe(true);
    expect(bodiesLocal).toHaveLength(4);
    for (const bodyLocal2 of bodiesLocal) {
      expect(bodyLocal2.model).toBe("anthropic/claude-haiku-4.5");
      expect(bodyLocal2.messages[0]?.content).toEqual([
        expect.objectContaining({ type: "text", cache_control: { type: "ephemeral", ttl: "1h" } }),
      ]);
      expect(bodyLocal2.cache_control).toEqual({ type: "ephemeral" });
      expect(bodyLocal2.session_id).toMatch(/^[0-9a-f]{32}$/);
      expect(bodyLocal2.provider?.allow_fallbacks).toBe(false);
    }
    expect(bodiesLocal.map((c) => c.provider?.only)).toEqual([["anthropic"], ["anthropic"], ["amazon-bedrock/us"], ["amazon-bedrock/us"]]);

    expect(bodiesLocal[0]!.session_id).toBe(bodiesLocal[1]!.session_id);
    expect(bodiesLocal[2]!.session_id).not.toBe(bodiesLocal[0]!.session_id);

    expect(bodiesLocal[0]!.messages[0]).toEqual(bodiesLocal[1]!.messages[0]);

    expect(approved).toBe(true);
    expect(rows.map((l) => l.passou)).toEqual([true, true]);
    expect(rows[0]!.razaoDeCusto).toBeCloseTo((5_500 * 2 + 100) / 5_600, 6);
    expect(rows[0]!.chamadas[0]).toMatchObject({ provider: "Anthropic", cacheWriteTokens: 5_500, isByok: false });
    expect(rows[0]!.chamadas[1]).toMatchObject({ cachedTokens: 5_500 });
  });

  it("a tag rejected by only (404) is retried by family and the output records the change", async () => {
    const { f, corpos: bodiesLocal2 } = openRouterFake({ only404: ["amazon-bedrock/us"] });
    const { aprovada: approvedLocal, linhas: rowsLocal, saida: outputLocal } = await run(f);
    const bedrock = rowsLocal.find((l) => l.tag === "amazon-bedrock/us")!;
    expect(bedrock.tagUsada).toBe("amazon-bedrock");
    expect(bedrock.passou).toBe(true);
    expect(bedrock.motivos.join()).toContain("recusada pelo only");
    expect(bodiesLocal2.map((c) => c.provider?.only[0])).toContain("amazon-bedrock");
    expect(outputLocal.join("\n")).toContain("pedida como amazon-bedrock");
    expect(approvedLocal).toBe(true);
  });

  it("provider rejection of cache_control with 400 fails the proof and records status", async () => {
    const { f } = openRouterFake({ cache400: ["anthropic"] });
    const { aprovada: approvedLocal2, linhas: rowsLocal2, saida: outputLocal2 } = await run(f);
    const anthropic = rowsLocal2.find((l) => l.tag === "anthropic")!;
    expect(anthropic.passou).toBe(false);
    expect(anthropic.chamadas).toHaveLength(1);
    expect(anthropic.chamadas[0]!.status).toBe(400);
    expect(approvedLocal2).toBe(false);
    expect(outputLocal2.at(-1)).toContain("PROVA REPROVADA");
    expect(linhaLegivel(anthropic)).toContain("HTTP 400");
  });

  it("an account without balance (402) stops the proof WITHOUT a verdict rather than failing the tag", async () => {
    const { f } = openRouterFake({ semSaldo: ["amazon-bedrock/us"] });
    await expect(run(f)).rejects.toThrow(/402.*sem saldo.*SEM veredito/);
  });
});
