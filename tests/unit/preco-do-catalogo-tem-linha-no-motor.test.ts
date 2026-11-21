import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { costCents, precoDoModelo } from "@/lib/agent-engine/edge/llm/pricing";

const PROVEDORES = ["anthropic", "openai", "google"] as const;

const SEM_PRECO_NO_MOTOR_CONHECIDOS = new Set(["gpt-5", "gpt-5-mini"]);

const baseline = readFileSync(join(process.cwd(), "supabase", "baseline.sql"), "utf8");
const segmentos = baseline.split(/\ninsert into /).slice(1);

/** Modelos de chat dos provedores nativos nos `insert into public.ai_models` literais. */
function modelosDeChatDoCatalogo(): Map<string, string> {
  const mapa = new Map<string, string>();
  for (const segmento of segmentos) {
    if (!segmento.startsWith("public.ai_models")) continue;
    const corpo = segmento.split(";\n")[0]!;
    // Modelo de embedding não passa por `costCents`: quem indexa não é o motor de chat.
    if (/^public\.ai_models\s*\([^)]*supports_embedding/.test(corpo)) continue;
    for (const m of corpo.matchAll(/\('(anthropic|openai|google)',\s*'([^']+)'/g)) {
      mapa.set(m[2]!, m[1]!);
    }
  }
  return mapa;
}

/** Último preço literal de cada modelo em `ai_pricing` (o apêndice mais tarde vence). */
function precosDaTabela(): Map<string, { prompt: number; completion: number }> {
  const mapa = new Map<string, { prompt: number; completion: number }>();
  for (const segmento of segmentos) {
    if (!segmento.startsWith("public.ai_pricing")) continue;
    for (const m of segmento.split(";\n")[0]!.matchAll(/\('([^']+)',\s*(\d+),\s*(\d+),\s*'/g)) {
      mapa.set(m[1]!, { prompt: Number(m[2]), completion: Number(m[3]) });
    }
  }
  return mapa;
}

const catalogo = modelosDeChatDoCatalogo();
const gemini = [...catalogo].filter(([, p]) => p === "google").map(([id]) => id).sort();

describe("o catálogo e a tabela de preço do motor", () => {
  it("lê modelos dos três provedores (guarda de vacuidade)", () => {
    const provedores = new Set(catalogo.values());
    for (const p of PROVEDORES) expect(provedores.has(p), `nenhum modelo ${p} lido`).toBe(true);
  });

  it("todo modelo de chat curado tem preço em USD_PER_MTOK", () => {
    const semPreco = [...catalogo.keys()]
      .filter((id) => !SEM_PRECO_NO_MOTOR_CONHECIDOS.has(id))
      .filter((id) => precoDoModelo(id) === undefined)
      .sort();
    expect(semPreco, "modelo oferecido na tela que o motor grava com custo NULL").toEqual([]);
  });

  it("a lista de exceções só tem quem ainda falta", () => {
    // Quem ganhar preço sai da lista; senão a exceção vira salvo-conduto.
    for (const id of SEM_PRECO_NO_MOTOR_CONHECIDOS) {
      expect(catalogo.has(id), `${id} saiu do catálogo`).toBe(true);
      expect(precoDoModelo(id), `${id} já tem preço — tire da lista`).toBeUndefined();
    }
  });

  it("cada Gemini cobra no motor o mesmo que ai_pricing soma (centavos por 1M)", () => {
    expect(gemini.length).toBeGreaterThan(0);
    const tabela = precosDaTabela();
    for (const id of gemini) {
      const t = tabela.get(id);
      expect.soft(t, `${id} sem linha em ai_pricing`).toBeDefined();
      if (!t) continue;
      const vazio = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      const em =
        id === "gemini-3.6-flash" || id === "gemini-3.7-flash" || id === "gemini-3.8-flash"
          ? new Date("2027-01-01T00:00:00.000Z")
          : id === "gemini-4-argon"
            ? new Date("2026-12-01T00:00:00.000Z")
            : undefined;
      expect.soft(costCents(id, { ...vazio, inputTokens: 1_000_000 }, "1h", em), `${id}: entrada`).toBeCloseTo(
        t.prompt,
        6,
      );
      expect.soft(costCents(id, { ...vazio, outputTokens: 1_000_000 }, "1h", em), `${id}: saída`).toBeCloseTo(
        t.completion,
        6,
      );
    }
  });
});
