import { describe, expect, it } from "vitest";

import {
  isLayerEnabled,
  SEMANTIC_LAYERS,
  NO_SELECTION,
} from "@/lib/agent-engine/guardrails/camadas-da-org";

describe("Linked layer — the precedence between the organization and the environment", () => {
  it("no choice, the environment is worth it — in BOTH ways", () => {
    expect(isLayerEnabled(null, true)).toBe(true);
    expect(isLayerEnabled(null, false)).toBe(false);
  });

  it("the organization’s choice BEATS the environment — both ways", () => {
    expect(isLayerEnabled(true, false)).toBe(true);
    expect(isLayerEnabled(false, true)).toBe(false);
  });

  it("`false` chosen is not to be confused with `null` — it is the heart of the rule", () => {
    expect(isLayerEnabled(false, true)).not.toBe(isLayerEnabled(null, true));
  });

  it("no organization is born choosing", () => {
    for (const layer of SEMANTIC_LAYERS) {
      expect(NO_SELECTION[layer], `${layer} nasce com escolha`).toBeNull();
    }
  });

  it("vocabulary has three layers, and only they", () => {
    expect([...SEMANTIC_LAYERS]).toEqual(["promessa_semantica", "jailbreak", "afirmacao_clinica"]);
  });
});
