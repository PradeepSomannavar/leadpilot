import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { canOperateInPipeline } from "@/lib/leads/escopo-de-funil";

const ROOT = resolve(__dirname, "../..");


const CALLERS = [
  "lib/agent-engine/edge/crm/mcp-tools.ts",
  "lib/ai/runtime/agent.ts",
];

describe("the consequence of omitting the scope", () => {
  it("without scope, funnel writing is REFUSED — not 'unrestricted'", () => {


    expect(canOperateInPipeline(undefined, "funil-1")).toMatchObject({
      permitido: false,
      motivo: "escopo_vazio",
    });
    expect(canOperateInPipeline([], "funil-1")).toMatchObject({ motivo: "escopo_vazio" });
  });

  it("with the funnel in scope, it is allowed (the above refusal is not too general)", () => {
    expect(canOperateInPipeline(["funil-1"], "funil-1")).toMatchObject({ permitido: true });
  });
});

describe("every tool fitter on the shift passes the scope", () => {
  it("callers exist (void guard)", () => {


    for (const file of CALLERS) {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      expect(source, `${file} não monta ferramentas`).toMatch(/pickToolsFromMcp\(/);
    }
  });

  it("the bridge provides `resolveLeadDoContato` — otherwise the agenda refuses everything", () => {
    const source = readFileSync(resolve(ROOT, "lib/ai/runtime/tools.ts"), "utf8");
    expect(source, "a ponte não monta o resolvedor de contato").toMatch(/resolveLeadDoContato:/);
    expect(source, "o resolvedor não usa `resolveActiveLeadForContact`").toMatch(
      /resolveActiveLeadForContact\(/,
    );
  });

  it("none of them forget `pipelineIds`", () => {
    const esquecidos = CALLERS.filter((file) => {
      const source = readFileSync(resolve(ROOT, file), "utf8");
      return !/pipelineIds:/.test(source);
    });
    expect(
      esquecidos,
      "monta as capacidades de CRM sem escopo — toda escrita de lead seria recusada, " +
        "com a capacidade ligada na tela e o card parado",
    ).toEqual([]);
  });
});

describe("step mirror receives scope from published agent", () => {
  it("shift does not omit funnels when calling mirrorLeadStageToCrm", () => {
    const source = readFileSync(resolve(ROOT, "lib/agent-engine/agent/inbound-turn.ts"), "utf8");
    const call = source.match(/const mirror = await mirrorLeadStageToCrm\([\s\S]*?\n\s*\}\);/);
    expect(call, "o turno não chama o espelho do CRM").not.toBeNull();
    expect(call?.[0], "o espelho ignoraria os funis autorizados na versão publicada").toMatch(
      /pipelineIds: agentConfig\.pipelineIds/,
    );
  });
});
