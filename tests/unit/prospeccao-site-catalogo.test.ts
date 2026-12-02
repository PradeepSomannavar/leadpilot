import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalogo";
import { FERRAMENTAS_DO_HARNESS } from "@/lib/mcp/tools/ferramentas-do-harness";
import { ligarPacote } from "@/lib/mcp/tools/selecao-por-pacote";
import { capacidadesPadraoDoOnboarding, catalogoComHandler, PACOTE_PADRAO_DO_ONBOARDING } from "@/lib/ai/agents/capacidades-padrao";

const NAME = "crm_get_prospecting_site_audit";

describe("crm_get_prospecting_site_audit — catalog", () => {
  it("exists in the catalog and in the handler aggregator", () => {
    expect(TOOL_CATALOG.some((t) => t.name === NAME)).toBe(true);
    expect(allTools.some((t) => t.name === NAME)).toBe(true);
  });

  it("it's read only: safe risk and read category", () => {
    const entry = TOOL_CATALOG.find((t) => t.name === NAME);
    expect(entry?.risco).toBe("seguro");
    expect(entry?.category).toBe("read");
  });

  it("it is not the capacity of the harness (the engine assembles it, it is not discarded)", () => {
    expect(FERRAMENTAS_DO_HARNESS.some((f) => f.id === NAME)).toBe(false);
  });

  it("the agent who is born in onboarding DOES NOT receive it", () => {
    expect(capacidadesPadraoDoOnboarding()).not.toContain(NAME);
  });

  it("turning on the departure journey does not bring it up (it is not in the standard package)", () => {
    const connected = ligarPacote([], catalogoComHandler(), PACOTE_PADRAO_DO_ONBOARDING);
    expect(connected).not.toContain(NAME);
  });

  it("does not enter the 'attend' journey, whose vacancy count is measured exactly by the screen spec", () => {
    const connectedAnswer = ligarPacote([], catalogoComHandler(), "atender");
    expect(connectedAnswer).not.toContain(NAME);
  });
});
