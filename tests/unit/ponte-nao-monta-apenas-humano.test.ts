import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { allTools } from "@/lib/mcp/tools";
import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "11111111-1111-4111-8111-111111111111";

function contexto() {
  const ctx = {
    organizationId: ORG,
    role: "ai_operator",
    actor: { type: "ai_agent", id: "agente-1", role: "ai_operator" },
    apiTokenId: "tok-1",
    requestId: "run-1",
    supabase: {} as never,
  } as unknown as McpContext;
  const auth = {
    organizationId: ORG,
    role: "ai_operator",
    actor: ctx.actor,
    apiTokenId: "tok-1",
    scopes: ["mcp:read", "mcp:write", "actor:ai_agent", "role:ai_operator"],
  } as unknown as McpAuthResult;
  return { ctx, auth };
}

describe("a ponte do turno respeita `apenasHumano`", () => {
  const apenasHumano = TOOL_CATALOG.filter((t) => t.apenasHumano).map((t) => t.name);
  const semModulo = TOOL_CATALOG.filter((t) => t.modulo).length;

  it("existe ao menos uma capacidade marcada (guarda de vacuidade)", () => {
    // Sem isto, remover a marca de todas faria o teste abaixo passar por
    // ausência de dado — verde por não haver o que verificar.
    expect(apenasHumano.length).toBeGreaterThan(0);
  });

  it("nenhuma capacidade de pessoa é montada no turno do agente", () => {
    const { ctx, auth } = contexto();
    const montadas = pickToolsFromMcp({
      supabase: ctx.supabase,
      ctx,
      auth,
      // Pede TODAS: simula o dono tendo ligado tudo o que a tela oferece.
      toolIds: allTools.map((t) => t.name),
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });

    const vazaram = apenasHumano.filter((n) => n in montadas);
    expect(vazaram, `capacidades de pessoa montadas no turno: ${vazaram.join(", ")}`).toEqual([]);
  });

  it("as demais capacidades continuam chegando (não virou filtro cego)", () => {
    const { ctx, auth } = contexto();
    const montadas = pickToolsFromMcp({
      supabase: ctx.supabase,
      ctx,
      auth,
      toolIds: allTools.map((t) => t.name),
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });
    expect(Object.keys(montadas).length).toBeGreaterThan(
      allTools.length - apenasHumano.length - semModulo - 4,
    );
    expect(montadas).toHaveProperty("crm_search_contacts");
  });
});
