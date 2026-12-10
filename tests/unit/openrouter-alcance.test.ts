import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { validateBinding } from "@/lib/ai/points/validate-binding";

const ROOT = resolve(__dirname, "../..");


function callersResolve(): string[] {
  const output = execFileSync(
    "git",
    ["grep", "--color=never", "-l", "resolveLanguageModel", "--", "lib", "workers", "app", "scripts"],
    { cwd: ROOT, encoding: "utf8" },
  );
  return output
    .split("\n")
    .filter(Boolean)
    .filter((f) => !f.includes(".test.") && f !== "lib/ai/gateway.ts" && f !== "lib/env.ts");
}

describe("range of OPENROUTER_API_KEY", () => {
  it("the resolver has callers — otherwise the invariant would be experiencing emptiness", () => {


    expect(callersResolve().length).toBeGreaterThan(0);
  });

  it("the paths to resolve by env continue without tools", () => {
    const withTools = callersResolve().filter((file) =>
      /\btools\s*:/.test(readFileSync(resolve(ROOT, file), "utf8")),
    );

    expect(
      withTools,
      withTools.length
        ? `${withTools.join(", ")} passa(m) ferramentas ao modelo E resolve(m) pela OpenRouter. ` +
            "O aviso sobre tool calling em .env.example / .env.hostgator.example foi escrito quando " +
            "isso NÃO acontecia e agora está desatualizado: reescreva-o antes de liberar este caminho."
        : undefined,
    ).toEqual([]);
  });

  it("the tooled agent is NOW within OpenRouter's reach — and that's by design", () => {
    expect(
      readFileSync(resolve(ROOT, "lib/agent-engine/edge/llm/providers.ts"), "utf8").toLowerCase(),
    ).toContain("openrouter");
  });

  it("the new risk has a ratchet: model without tools is REFUSED at the point that creates the lead", () => {
    const withoutTools = {
      model_id: "algum/modelo-sem-tools",
      supports_tools: false,
      supports_vision: false,
      conhecido: true,
    };
    for (const point of ["agent_turn", "operator_turn", "followup_turn"]) {
      const r = validateBinding({ pontoId: point, provider: "openrouter", modelo: withoutTools });
      expect(r.ok, `${point} aceitou modelo sem ferramentas`).toBe(false);
      if (!r.ok) expect(r.codigo).toBe("modelo_sem_ferramentas");
    }
  });

  it("the ratchet is not too general — classifier accepts model without tools", () => {
    const r = validateBinding({
      pontoId: "stage_classifier",
      provider: "openrouter",
      modelo: {
        model_id: "algum/modelo-barato",
        supports_tools: false,
        supports_vision: false,
        conhecido: true,
      },
    });
    expect(r.ok).toBe(true);
  });

  it("the .env.example warning accompanied the flip", () => {
    const notice = readFileSync(resolve(ROOT, ".env.example"), "utf8");
    const excerpt = notice.slice(notice.toLowerCase().indexOf("openrouter"));
    expect(
      excerpt.toLowerCase(),
      "o .env.example precisa avisar que a escolha do modelo agora afeta o agente com ferramentas",
    ).toMatch(/ferramenta|tool/);
  });
});
