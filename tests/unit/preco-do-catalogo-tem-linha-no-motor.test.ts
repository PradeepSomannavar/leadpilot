import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { costCents, precoDoModelo } from "@/lib/agent-engine/edge/llm/pricing";

const PROVEDORES = ["anthropic", "openai", "google"] as const;

const WITHOUT_PRICE_IN_ENGINE_KNOWN = new Set(["gpt-5", "gpt-5-mini"]);

const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const segments = baseline.split(/\ninsert into /).slice(1);


function templatesOfChatCatalog(): Map<string, string> {
  const map = new Map<string, string>();
  for (const segment of segments) {
    if (!segment.startsWith("public.ai_models")) continue;
    const body = segment.split(";\n")[0]!;

    if (/^public\.ai_models\s*\([^)]*supports_embedding/.test(body)) continue;
    for (const m of body.matchAll(/\('(anthropic|openai|google)',\s*'([^']+)'/g)) {
      map.set(m[2]!, m[1]!);
    }
  }
  return map;
}


function pricesOfTable(): Map<string, { prompt: number; completion: number }> {
  const map = new Map<string, { prompt: number; completion: number }>();
  for (const segment of segments) {
    if (!segment.startsWith("public.ai_pricing")) continue;
    for (const m of segment.split(";\n")[0]!.matchAll(/\('([^']+)',\s*(\d+),\s*(\d+),\s*'/g)) {
      map.set(m[1]!, { prompt: Number(m[2]), completion: Number(m[3]) });
    }
  }
  return map;
}

const catalog = templatesOfChatCatalog();
const gemini = [...catalog].filter(([, p]) => p === "google").map(([id]) => id).sort();

describe("the catalog and the engine price list", () => {
  it("reads models from the three providers (vacuity guard)", () => {
    const provedores = new Set(catalog.values());
    for (const p of PROVEDORES) expect(provedores.has(p), `nenhum modelo ${p} lido`).toBe(true);
  });

  it("every curated chat model is priced in USD_PER_MTOK", () => {
    const withoutPrice = [...catalog.keys()]
      .filter((id) => !WITHOUT_PRICE_IN_ENGINE_KNOWN.has(id))
      .filter((id) => precoDoModelo(id) === undefined)
      .sort();
    expect(withoutPrice, "modelo oferecido na tela que o motor grava com custo NULL").toEqual([]);
  });

  it("the list of exceptions only has those who are still missing", () => {

    for (const id of WITHOUT_PRICE_IN_ENGINE_KNOWN) {
      expect(catalog.has(id), `${id} saiu do catálogo`).toBe(true);
      expect(precoDoModelo(id), `${id} já tem preço — tire da lista`).toBeUndefined();
    }
  });

  it("each Gemini charges the engine the same as the ai_pricing sum (cents per 1M)", () => {
    expect(gemini.length).toBeGreaterThan(0);
    const table = pricesOfTable();
    for (const id of gemini) {
      const t = table.get(id);
      expect.soft(t, `${id} sem linha em ai_pricing`).toBeDefined();
      if (!t) continue;
      const empty = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      const inValue =
        id === "gemini-3.6-flash" || id === "gemini-3.7-flash" || id === "gemini-3.8-flash"
          ? new Date("2027-01-01T00:00:00.000Z")
          : id === "gemini-4-argon"
            ? new Date("2026-12-01T00:00:00.000Z")
            : undefined;
      expect.soft(costCents(id, { ...empty, inputTokens: 1_000_000 }, "1h", inValue), `${id}: entrada`).toBeCloseTo(
        t.prompt,
        6,
      );
      expect.soft(costCents(id, { ...empty, outputTokens: 1_000_000 }, "1h", inValue), `${id}: saída`).toBeCloseTo(
        t.completion,
        6,
      );
    }
  });
});
