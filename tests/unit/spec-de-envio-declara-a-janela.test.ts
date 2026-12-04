import { readdirSync, readFileSync } from "node:fs";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const DIR_AND_2_AND = path.join(ROOT, "tests/e2e");
const SEED = "scripts/seed-e2e-numero-conectado.ts";

const DISPENSADAS: Record<string, string> = {};

function dependsOfAutomationRun(source: string): boolean {

  const touchesWithAutomation =
    /automation-rules|Nova automação|Nova regra|New automation|New rule|aba-atividade|ActivityTab/.test(source) ||
    /event-log-drain/.test(source);
  const statesAboutOutcome =
    /getByText\("(Sucesso|Falhou|Parcial|Aguardando envio|Success|Failed|Partial|Waiting to send)"\)/.test(source) ||
    /automation_rule_runs|status.*Sucesso na aba/.test(source);
  return touchesWithAutomation && statesAboutOutcome;
}

function specsOfAutomation(): string[] {
  return readdirSync(DIR_AND_2_AND)
    .filter((f) => f.endsWith(".spec.ts"))
    .filter((f) => dependsOfAutomationRun(readFileSync(path.join(DIR_AND_2_AND, f), "utf8")));
}

describe("spec that depends on sending does not inherit the wall time", () => {
  it("the scan FINDS specs — an empty list would pass for emptiness", () => {
    expect(specsOfAutomation().length).toBeGreaterThanOrEqual(2);
  });

  it("the module that declares the window exists and opens 0h-24h, Sunday included", () => {
    const source = readFileSync(path.join(ROOT, SEED), "utf8");
    expect(source).toContain("export async function garantirJanelaSempreAberta");
    expect(source).toMatch(/window_start_hour:\s*0/);
    expect(source).toMatch(/window_end_hour:\s*24/);


    expect(source).toMatch(/allow_sunday:\s*true/);
  });

  it("the window is opened for ALL sessions in the org, not just this seed", () => {
    const source = readFileSync(path.join(ROOT, SEED), "utf8");
    const body = source.slice(source.indexOf("garantirJanelaSempreAberta"));
    expect(body).toContain('.from("channel_sessions")');
    expect(body).toMatch(/\.eq\("organization_id", orgId\)/);
  });

  it("every spec that depends on execution automation runs the seed that declares the window", () => {
    const missing: string[] = [];
    for (const spec of specsOfAutomation()) {
      if (spec in DISPENSADAS) continue;
      const source = readFileSync(path.join(DIR_AND_2_AND, spec), "utf8");
      if (!source.includes(SEED)) missing.push(spec);
    }

    expect(
      missing,
      `estas specs dependem de uma automação executar e não rodam \`${SEED}\`, ` +
        "que é quem declara a janela de envio do rig. Sem ele, elas passam de dia e " +
        "reprovam a partir das 22h — em qualquer branch, inclusive na main. " +
        "Rode o seed no `beforeAll`, ou declare a dispensa em DISPENSADAS, com o motivo.",
    ).toEqual([]);
  });
});
