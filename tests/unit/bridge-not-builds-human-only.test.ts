import { describe, expect, it } from "vitest";

import { TOOL_CATALOG } from "@/lib/mcp/tools/catalog";
import { allTools } from "@/lib/mcp/tools";
import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "11111111-1111-4111-8111-111111111111";

function context() {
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

describe("shift bridge respects `apenasHumano`", () => {
  const onlyHuman = TOOL_CATALOG.filter((t) => t.apenasHumano).map((t) => t.name);
  const withoutModule = TOOL_CATALOG.filter((t) => t.modulo).length;

  it("there is at least one capacity marked (vacuity guard)", () => {


    expect(onlyHuman.length).toBeGreaterThan(0);
  });

  it("no person capacity is assembled on the agent's shift", () => {
    const { ctx, auth } = context();
    const mounted = pickToolsFromMcp({
      supabase: ctx.supabase,
      ctx,
      auth,

      toolIds: allTools.map((t) => t.name),
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });

    const vazaram = onlyHuman.filter((n) => n in mounted);
    expect(vazaram, `capacidades de pessoa montadas no turno: ${vazaram.join(", ")}`).toEqual([]);
  });

  it("the other capabilities continue to arrive (it has not become a blind filter)", () => {
    const { ctx, auth } = context();
    const mounted = pickToolsFromMcp({
      supabase: ctx.supabase,
      ctx,
      auth,
      toolIds: allTools.map((t) => t.name),
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
    });
    expect(Object.keys(mounted).length).toBeGreaterThan(
      allTools.length - onlyHuman.length - withoutModule - 4,
    );
    expect(mounted).toHaveProperty("crm_search_contacts");
  });
});
