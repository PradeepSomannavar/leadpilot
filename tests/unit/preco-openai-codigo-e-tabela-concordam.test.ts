import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { precoDoModelo } from "@/lib/agent-engine/edge/llm/pricing";

interface PrecoTabela {
  prompt: number;
  completion: number;
  notes: string;
}

/** Literais de `insert into public.ai_pricing ... values ('modelo', N, N, 'notes')` no baseline. */
function precosDaTabela(): Map<string, PrecoTabela> {
  const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
  const mapa = new Map<string, PrecoTabela>();
  for (const segmento of baseline.split(/\ninsert into /).slice(1)) {
    if (!segmento.startsWith("public.ai_pricing")) continue;
    const corpo = segmento.split(/\ninsert into /)[0]!;
    for (const m of corpo.matchAll(/\('([^']+)',\s*(\d+),\s*(\d+),\s*'([^']*)'\)/g)) {
      mapa.set(m[1]!, { prompt: Number(m[2]), completion: Number(m[3]), notes: m[4]! });
    }
  }
  return mapa;
}

/** Ids `gpt-*` declarados no `pricing.ts`, com entrada/saída em USD por 1M. */
function precosDoCodigo(): Map<string, { entradaUsd: number; saidaUsd: number }> {
  const fonte = readFileSync(
    join(process.cwd(), "lib", "agent-engine", "edge", "llm", "pricing.ts"),
    "utf8",
  );
  const mapa = new Map<string, { entradaUsd: number; saidaUsd: number }>();
  for (const m of fonte.matchAll(/'(gpt-[a-z0-9.\-]+)':\s*\{\s*input:\s*([\d.]+),\s*output:\s*([\d.]+)/g)) {
    mapa.set(m[1]!, { entradaUsd: Number(m[2]), saidaUsd: Number(m[3]) });
  }
  return mapa;
}

const gptDaTabela = [...precosDaTabela().keys()].filter((k) => k.startsWith("gpt-")).sort();
const gptDoCodigo = [...precosDoCodigo().keys()].sort();

describe("o preço que o código cobra é o preço que a tabela soma", () => {
  it("as duas fontes têm os mesmos ids gpt (guarda de vacuidade, juntas)", () => {
    expect(gptDoCodigo.length, "ids gpt lidos do pricing.ts").toBeGreaterThan(0);
    expect(gptDaTabela.length, "ids gpt lidos do baseline").toBeGreaterThan(0);
    expect(gptDaTabela, "id em uma fonte e não na outra").toEqual(gptDoCodigo);
  });

  it("cada id gpt tem o MESMO número nos dois lados (centavos por 1M)", () => {
    const tabela = precosDaTabela();
    const codigo = precosDoCodigo();
    // expect.soft: o laço conta TODOS os divergentes em vez de parar no
    // primeiro — a sabotagem tem de devolver a contagem prevista, não 1.
    for (const id of gptDoCodigo) {
      const c = codigo.get(id)!;
      const t = tabela.get(id);
      expect.soft(t, `${id} não tem linha em ai_pricing`).toBeDefined();
      if (!t) continue;
      expect.soft(Math.round(c.entradaUsd * 100), `${id}: entrada código × tabela`).toBe(t.prompt);
      expect.soft(Math.round(c.saidaUsd * 100), `${id}: saída código × tabela`).toBe(t.completion);
    }
  });

  it("gpt-5.6-sol: o caso direcionado da #1490, com a notes declarando fonte e data", () => {
    // Módulo REAL, não o regex: é `precoDoModelo()` que `costCents()` chama.
    const codigo = precoDoModelo("gpt-5.6-sol");
    expect(codigo, "o pricing.ts precisa conhecer o modelo").toBeDefined();
    expect(Math.round(codigo!.input * 100)).toBe(400);
    expect(Math.round(codigo!.output * 100)).toBe(2000);

    const linha = precosDaTabela().get("gpt-5.6-sol");
    expect(linha, "ai_pricing precisa ter a linha do gpt-5.6-sol").toBeDefined();
    expect(linha!.prompt).toBe(400);
    expect(linha!.completion).toBe(2000);
    expect(linha!.notes).toMatch(/^catálogo /);
    expect(linha!.notes).toContain("2026-09-23");
    expect(linha!.notes).toContain("developers.openai.com/api/docs/pricing");
  });
});
