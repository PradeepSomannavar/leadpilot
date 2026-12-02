import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const MIGRADOS: ReadonlyArray<{ caminho: string; helper: string }> = [
  { caminho: "lib/agent-engine/agent/compaction.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/agent/abertura/checkpoint.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/flywheel/live.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/agent/intent-classifier.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },

  { caminho: "lib/onboarding/sugerir-funil.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/agent/flow-validate.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/agent/followup-flow-classify.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/guardrails/jailbreak/classifier.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
  { caminho: "lib/agent-engine/guardrails/promise/semantic.ts", helper: "@/lib/agent-engine/texto/extrair-json-do-texto" },
];

describe("extract-json-from-text — owner's fence (no fragile parser re-germinates)", () => {
  it("all migrated files import robust parser", () => {
    for (const { caminho: path, helper } of MIGRADOS) {
      const source = readFileSync(path, "utf8");
      expect(
        source.includes(helper),
        `${path} deve rotear o JSON de modelo por ${helper}`,
      ).toBe(true);
    }
  });

  it("none of the migrated files have the fragile parser executable back", () => {
    for (const { caminho: path } of MIGRADOS) {
      const source = readFileSync(path, "utf8");
      expect(
        source.includes("JSON.parse(text.slice"),
        `${path} re-criou o slice frágil (JSON.parse sobre text.slice)`,
      ).toBe(false);
      expect(
        source.includes("lastIndexOf('}')") &&
          source.includes("JSON.parse("),
        `${path} mistura lastIndexOf('}') com JSON.parse — provável parser frágil`,
      ).toBe(false);
    }
  });
});