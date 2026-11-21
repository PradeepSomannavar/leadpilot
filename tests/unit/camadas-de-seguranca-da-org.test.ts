import { describe, expect, it } from "vitest";

import {
  camadaLigada,
  CAMADAS_SEMANTICAS,
  SEM_ESCOLHA,
} from "@/lib/agent-engine/guardrails/camadas-da-org";

describe("camadaLigada — a precedência entre a organização e o ambiente", () => {
  it("sem escolha, vale o ambiente — nos DOIS sentidos", () => {
    expect(camadaLigada(null, true)).toBe(true);
    expect(camadaLigada(null, false)).toBe(false);
  });

  it("a escolha da organização VENCE o ambiente — nos dois sentidos", () => {
    expect(camadaLigada(true, false)).toBe(true);
    expect(camadaLigada(false, true)).toBe(false);
  });

  it("`false` escolhido não se confunde com `null` — é o coração da regra", () => {
    expect(camadaLigada(false, true)).not.toBe(camadaLigada(null, true));
  });

  it("nenhuma organização nasce escolhendo", () => {
    for (const camada of CAMADAS_SEMANTICAS) {
      expect(SEM_ESCOLHA[camada], `${camada} nasce com escolha`).toBeNull();
    }
  });

  it("o vocabulário tem as três camadas, e só elas", () => {
    expect([...CAMADAS_SEMANTICAS]).toEqual(["promessa_semantica", "jailbreak", "afirmacao_clinica"]);
  });
});
