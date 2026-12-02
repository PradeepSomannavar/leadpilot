// @vitest-environment node
import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const component = fs.readFileSync(
  path.join(process.cwd(), "app/app/ai/agents/[id]/_components/AjustesDeEstilo.tsx"),
  "utf8",
);
const panel = fs.readFileSync(
  path.join(process.cwd(), "app/app/ai/agents/[id]/_components/PainelDeSeguranca.tsx"),
  "utf8",
);

describe("deterministic on-screen style adjustment", () => {
  it("shows the first item of the closed list as toggle — → ,", () => {
    expect(component).toContain('data-testid="ajuste-sem-travessao-longo"');
    expect(component).toContain("— → ,");
    expect(component).toMatch(/checked=\{(?:ligado|enabled)\}/);
    expect(component).toContain('ajuste: "sem_travessao_longo", enabled');
  });

  it("does not offer free find/replace field", () => {

    const code = component
      .replace(/\/\/[^\n]*/g, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(code).not.toMatch(/<Input|<Textarea/);
    expect(code).not.toMatch(/regex|pattern|localizar|substituir/i);
  });

  it("appears before exit conferences, as at runtime", () => {
    const adjustment = panel.indexOf("<AjustesDeEstilo />");
    const checks = panel.indexOf("CONFERENCIAS_DE_SAIDA.map");
    expect(adjustment).toBeGreaterThan(-1);
    expect(checks).toBeGreaterThan(adjustment);
  });
});
