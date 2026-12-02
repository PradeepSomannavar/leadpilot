import { describe, expect, it } from "vitest";

import { allTools } from "@/lib/mcp/tools";
import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import {
  juntarCatalogoComHandlers,
  type HandlerDeclarado,
} from "@/lib/mcp/tools/catalogo-servido";

const HANDLER_FAKE: HandlerDeclarado = {
  name: "crm_fazer_algo",
  description: "faz algo",
  category: "read",
  requiresRole: "agent",
  requiresScope: "mcp:read",
};

const ENTRY_FAKE = {
  name: "crm_fazer_algo",
  category: "read" as const,
  description: "faz algo",
  rotulo: "Fazer algo",
  explicacao: "Uma explicação com tamanho suficiente para o humano entender o efeito disto.",
  oQueToca: "Support",
  risco: "seguro" as const,
  pacotes: ["atender" as const],
};

describe("join the two halves of the catalog", () => {
  it("serves half of the human in snake_case, along with half of the model", () => {
    const [servida] = juntarCatalogoComHandlers([HANDLER_FAKE], [ENTRY_FAKE]);
    expect(servida).toEqual({
      id: "crm_fazer_algo",
      description: "faz algo",
      category: "read",
      requires_role: "agent",
      requires_scope: "mcp:read",
      rotulo: "Fazer algo",
      explicacao: ENTRY_FAKE.explicacao,
      o_que_toca: "Support",
      risco: "seguro",
      pacotes: ["atender"],
      marcavel: true,
      motivo_nao_marcavel: null,
    });
  });

  it("refuses to serve handler without entry in the catalog, and says which one is", () => {
    expect(() => juntarCatalogoComHandlers([HANDLER_FAKE], [])).toThrowError(
      /crm_fazer_algo/,
    );
  });

  it("Don't invent capabilities that don't have a handler", () => {
    const extra = { ...ENTRY_FAKE, name: "crm_capacidade_fantasma" };
    const servidas = juntarCatalogoComHandlers([HANDLER_FAKE], [ENTRY_FAKE, extra]);
    expect(servidas.map((s) => s.id)).toEqual(["crm_fazer_algo"]);
  });
});

describe("real catalog ↔ real handlers", () => {
  it("has capabilities (vacuity guard)", () => {
    expect(allTools.length).toBeGreaterThan(0);
    expect(TOOL_CATALOG.length).toBeGreaterThan(0);
  });

  it("every handler has an entry in the catalog — otherwise the screen shows raw id", () => {
    const withoutEntry = allTools
      .map((t) => t.name)
      .filter((n) => !TOOL_CATALOG.some((e) => e.name === n));
    expect(withoutEntry).toEqual([]);
  });

  it("every catalog entry has a handler — otherwise the agent ignores the linked capacity", () => {
    const withoutHandler = TOOL_CATALOG.map((e) => e.name).filter(
      (n) => !allTools.some((t) => t.name === n),
    );
    expect(withoutHandler).toEqual([]);
  });

  it("actual catalog join does not launch and serve all capabilities", () => {
    const servidas = juntarCatalogoComHandlers(allTools, TOOL_CATALOG);
    expect(servidas).toHaveLength(allTools.length);
    for (const s of servidas) {
      expect(s.rotulo.length, `${s.id} sem rotulo`).toBeGreaterThan(0);
      expect(s.pacotes.length, `${s.id} sem pacote`).toBeGreaterThan(0);
    }
  });

  it("every capacity served has a description — and it comes from HANDLER", () => {
    const servidas = juntarCatalogoComHandlers(allTools, TOOL_CATALOG);
    const byName = new Map(allTools.map((t) => [t.name, t.description]));
    expect(servidas.length, "nada servido — guarda de vacuidade").toBeGreaterThan(0);
    for (const s of servidas) {
      expect(s.description.trim().length, `${s.id} servido sem descrição`).toBeGreaterThan(0);
      expect(s.description, `${s.id}: a tela mostra texto diferente do que vai ao modelo`).toBe(
        byName.get(s.id),
      );
    }
  });
});
