// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { FerramentaRemota } from "@/lib/mcp/servidor-externo/chamada";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";


const TOOLS: FerramentaRemota[] = [
  { name: "buscar_pedido", somenteLeitura: true },
  { name: "atualizar_pedido" },
];
const TOOL_IDS = TOOLS.map((f) => toolIdRemoto(f.name, "leitura"));

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function build(remotasOnlyReading?: boolean) {
  const chain: Record<string, unknown> = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok),
  };
  const supabase = { from: () => chain } as never;
  return Object.keys(
    pickToolsFromMcp({
      supabase,
      ctx: { organizationId: ORG, role: auth.role, actor: auth.actor, apiTokenId: auth.apiTokenId, requestId: "r-1", supabase } as unknown as McpContext,
      auth,
      toolIds: TOOL_IDS,
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      servidorMcpExterno: { servidor: { endpoint: "https://erp.loja/mcp", chave: "segredo" }, ferramentas: TOOLS },
      ...(remotasOnlyReading === undefined ? {} : { remotasSoLeitura: remotasOnlyReading }),
    }),
  );
}

describe("remote in the Operator's hand when assisted", () => {
  it("with remotesSoReading, the one marked `leitura` that the server did not declare reading is left out", () => {
    const names = build(true);
    expect(names).toContain("buscar_pedido");
    expect(names).not.toContain("atualizar_pedido");
  });

  it("without the option (automatic, Conversational), both mount as before", () => {
    const names = build();
    expect(names).toContain("buscar_pedido");
    expect(names).toContain("atualizar_pedido");
  });
});
