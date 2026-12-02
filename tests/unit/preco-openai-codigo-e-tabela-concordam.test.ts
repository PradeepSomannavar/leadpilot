import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { precoDoModelo } from "@/lib/agent-engine/edge/llm/pricing";

interface PriceTable {
  prompt: number;
  completion: number;
  notes: string;
}

/** Literals from `insert into public.ai_pricing ... values ('modelo', N, N, 'notes')` in the baseline. */
function pricesOfTable(): Map<string, PriceTable> {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const map = new Map<string, PriceTable>();
  for (const segment of baseline.split(/\ninsert into /).slice(1)) {
    if (!segment.startsWith("public.ai_pricing")) continue;
    const body = segment.split(/\ninsert into /)[0]!;
    for (const m of body.matchAll(/\('([^']+)',\s*(\d+),\s*(\d+),\s*'([^']*)'\)/g)) {
      map.set(m[1]!, { prompt: Number(m[2]), completion: Number(m[3]), notes: m[4]! });
    }
  }
  return map;
}


function pricesDoCode(): Map<string, { entradaUsd: number; saidaUsd: number }> {
  const source = readFileSync(
    join(process.cwd(), "lib", "agent-engine", "edge", "llm", "pricing.ts"),
    "utf8",
  );
  const map = new Map<string, { entradaUsd: number; saidaUsd: number }>();
  for (const m of source.matchAll(/'(gpt-[a-z0-9.\-]+)':\s*\{\s*input:\s*([\d.]+),\s*output:\s*([\d.]+)/g)) {
    map.set(m[1]!, { entradaUsd: Number(m[2]), saidaUsd: Number(m[3]) });
  }
  return map;
}

const gptOfTable = [...pricesOfTable().keys()].filter((k) => k.startsWith("gpt-")).sort();
const gptDoCode = [...pricesDoCode().keys()].sort();

describe("the price that the code charges is the price that the table adds", () => {
  it("the two sources have the same gpt ids (vacuity guard, together)", () => {
    expect(gptDoCode.length, "ids gpt lidos do pricing.ts").toBeGreaterThan(0);
    expect(gptOfTable.length, "ids gpt lidos do baseline").toBeGreaterThan(0);
    expect(gptOfTable, "id em uma fonte e não na outra").toEqual(gptDoCode);
  });

  it("each gpt id has the SAME number on both sides (cents per 1M)", () => {
    const table = pricesOfTable();
    const code = pricesDoCode();


    for (const id of gptDoCode) {
      const c = code.get(id)!;
      const t = table.get(id);
      expect.soft(t, `${id} não tem linha em ai_pricing`).toBeDefined();
      if (!t) continue;
      expect.soft(Math.round(c.entradaUsd * 100), `${id}: entrada código × tabela`).toBe(t.prompt);
      expect.soft(Math.round(c.saidaUsd * 100), `${id}: saída código × tabela`).toBe(t.completion);
    }
  });

  it("gpt-5.6-sol: the targeted case of #1490, with the notes declaring source and date", () => {

    const code = precoDoModelo("gpt-5.6-sol");
    expect(code, "o pricing.ts precisa conhecer o modelo").toBeDefined();
    expect(Math.round(code!.input * 100)).toBe(400);
    expect(Math.round(code!.output * 100)).toBe(2000);

    const row = pricesOfTable().get("gpt-5.6-sol");
    expect(row, "ai_pricing precisa ter a linha do gpt-5.6-sol").toBeDefined();
    expect(row!.prompt).toBe(400);
    expect(row!.completion).toBe(2000);
    expect(row!.notes).toMatch(/^catálogo /);
    expect(row!.notes).toContain("2026-09-23");
    expect(row!.notes).toContain("developers.openai.com/api/docs/pricing");
  });
});
