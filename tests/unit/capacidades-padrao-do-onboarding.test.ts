import { describe, expect, it } from "vitest";

import {
  capacidadesPadraoDoOnboarding,
  catalogoComHandler,
  PACOTE_PADRAO_DO_ONBOARDING,
} from "@/lib/ai/agents/capacidades-padrao";
import { BLOCKED_TOOL_IDS } from "@/lib/agent-engine/edge/crm/mcp-tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { TETO_TOOLS_POR_AGENTE, estadoDoPacote } from "@/lib/mcp/tools/selecao-por-pacote";

const IDS = capacidadesPadraoDoOnboarding();
const CATALOG = catalogoComHandler();
const byName = new Map(TOOL_CATALOG.map((c) => [c.name, c]));

describe("standard onboarding capabilities", () => {
  it("is not empty — the delivered agent needs to reach the CRM", () => {


    expect(IDS.length).toBeGreaterThan(0);
  });

  it("fits ceiling by agent", () => {
    expect(IDS.length).toBeLessThanOrEqual(TETO_TOOLS_POR_AGENTE);
  });

  it("they all exist in the catalog — no invented id", () => {
    const fantasmas = IDS.filter((id) => !byName.has(id));
    expect(fantasmas, "id que o catálogo não conhece nunca vira ferramenta").toEqual([]);
  });

  it("none are blocked by the shift bridge", () => {
    const bloqueadas = IDS.filter((id) => BLOCKED_TOOL_IDS.has(id));
    expect(bloqueadas).toEqual([]);
  });

  it("none are of critical risk nor operated by a person", () => {
    const proibidas = IDS.filter((id) => {
      const c = byName.get(id);
      return c?.risco === "critico" || c?.apenasHumano === true;
    });
    expect(
      proibidas,
      "efeito que não dá para desfazer, ou ação de pessoa, não entra num default",
    ).toEqual([]);
  });

  it("connect the WHOLE package — half a package is a list that no one explains", () => {
    expect(estadoDoPacote(IDS, CATALOG, PACOTE_PADRAO_DO_ONBOARDING)).toBe("ligado");
  });

  it("accompanies the catalog instead of freezing a copy", () => {
    const doPackage = CATALOG.filter(
      (c) => c.pacotes.includes(PACOTE_PADRAO_DO_ONBOARDING) && c.risco !== "critico",
    ).map((c) => c.name);
    expect([...IDS].sort()).toEqual([...doPackage].sort());
  });
});
