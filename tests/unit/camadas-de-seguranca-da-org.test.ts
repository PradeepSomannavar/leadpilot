import { describe, expect, it } from "vitest";

import {
  camadaLigada,
  CAMADAS_SEMANTICAS,
  SEM_ESCOLHA,
} from "@/lib/agent-engine/guardrails/camadas-da-org";

describe("Linked layer — the precedence between the organization and the environment", () => {
  it("no choice, the environment is worth it — in BOTH ways", () => {
    expect(camadaLigada(null, true)).toBe(true);
    expect(camadaLigada(null, false)).toBe(false);
  });

  it("the organization’s choice BEATS the environment — both ways", () => {
    expect(camadaLigada(true, false)).toBe(true);
    expect(camadaLigada(false, true)).toBe(false);
  });

  it("`false` chosen is not to be confused with `null` — it is the heart of the rule", () => {
    expect(camadaLigada(false, true)).not.toBe(camadaLigada(null, true));
  });

  it("no organization is born choosing", () => {
    for (const layer of CAMADAS_SEMANTICAS) {
      expect(SEM_ESCOLHA[layer], `${layer} nasce com escolha`).toBeNull();
    }
  });

  it("vocabulary has three layers, and only they", () => {
    expect([...CAMADAS_SEMANTICAS]).toEqual(["promessa_semantica", "jailbreak", "afirmacao_clinica"]);
  });
});
