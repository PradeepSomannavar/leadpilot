import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const RAIZ = join(__dirname, "..", "..");

function statusAceitosPelaColuna(): string[] {
  const baseline = readFileSync(join(RAIZ, "supabase", "baseline.sql"), "utf8");
  const linha = baseline
    .split("\n")
    .find((l) => l.includes("ai_agent_runs_status_check"));
  expect(linha, "o CHECK de ai_agent_runs sumiu do baseline").toBeTruthy();
  return [...(linha as string).matchAll(/'([a-z_]+)'::"?text"?/g)].map((m) => m[1]!);
}

function statusEscritosPelaRota(): string[] {
  const rota = readFileSync(
    join(RAIZ, "app", "api", "v1", "ai", "agents", "[id]", "versions", "[vid]", "test", "route.ts"),
    "utf8",
  );
  return [...rota.matchAll(/status:\s*"([a-z_]+)"/g)].map((m) => m[1]!);
}

describe("status do run de teste", () => {
  it("o CHECK do baseline é legível e não está vazio", () => {
    const aceitos = statusAceitosPelaColuna();
    expect(aceitos).toContain("running");
    expect(aceitos).toContain("completed");
    expect(aceitos).toContain("failed");
  });

  it("todo status que a rota grava é aceito pela coluna", () => {
    const aceitos = statusAceitosPelaColuna();
    const escritos = statusEscritosPelaRota();

    expect(escritos.length, "nenhum status literal encontrado na rota").toBeGreaterThan(0);
    for (const s of escritos) {
      expect(aceitos, `a rota grava "${s}", que o CHECK de ai_agent_runs recusa`).toContain(s);
    }
  });

  it("o vocabulário de llm_calls NÃO vaza para cá", () => {
    // "ok"/"erro" são de `llm_calls`. Foi exatamente essa confusão.
    const escritos = statusEscritosPelaRota();
    expect(escritos).not.toContain("ok");
    expect(escritos).not.toContain("erro");
    expect(escritos).not.toContain("error");
  });
});
