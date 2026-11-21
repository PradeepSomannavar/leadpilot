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
const CATALOGO = catalogoComHandler();
const porNome = new Map(TOOL_CATALOG.map((c) => [c.name, c]));

describe("capacidades padrão do onboarding", () => {
  it("não é vazio — o agente entregue precisa alcançar o CRM", () => {
    // O defeito de origem: `tool_ids='{}'` faz o turno não montar ferramenta
    // nenhuma, e o funil nunca anda.
    expect(IDS.length).toBeGreaterThan(0);
  });

  it("cabe no teto por agente", () => {
    expect(IDS.length).toBeLessThanOrEqual(TETO_TOOLS_POR_AGENTE);
  });

  it("todas existem no catálogo — nenhuma id inventada", () => {
    const fantasmas = IDS.filter((id) => !porNome.has(id));
    expect(fantasmas, "id que o catálogo não conhece nunca vira ferramenta").toEqual([]);
  });

  it("nenhuma é bloqueada pela ponte do turno", () => {
    const bloqueadas = IDS.filter((id) => BLOCKED_TOOL_IDS.has(id));
    expect(bloqueadas).toEqual([]);
  });

  it("nenhuma é de risco crítico nem operada por pessoa", () => {
    const proibidas = IDS.filter((id) => {
      const c = porNome.get(id);
      return c?.risco === "critico" || c?.apenasHumano === true;
    });
    expect(
      proibidas,
      "efeito que não dá para desfazer, ou ação de pessoa, não entra num default",
    ).toEqual([]);
  });

  it("liga o pacote INTEIRO — meio pacote é uma lista que ninguém explica", () => {
    expect(estadoDoPacote(IDS, CATALOGO, PACOTE_PADRAO_DO_ONBOARDING)).toBe("ligado");
  });

  it("acompanha o catálogo em vez de congelar uma cópia", () => {
    const doPacote = CATALOGO.filter(
      (c) => c.pacotes.includes(PACOTE_PADRAO_DO_ONBOARDING) && c.risco !== "critico",
    ).map((c) => c.name);
    expect([...IDS].sort()).toEqual([...doPacote].sort());
  });
});
