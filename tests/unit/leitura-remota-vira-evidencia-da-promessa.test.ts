// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { FerramentaRemota } from "@/lib/mcp/servidor-externo/chamada";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const CONTACT = "11111111-1111-4111-8111-111111111111";

const TOOLS: FerramentaRemota[] = [
  { name: "consultar_agendamentos", somenteLeitura: true },
  { name: "sem_hint" },
  { name: "com_hint", somenteLeitura: true },
  { name: "crm_get_contact", somenteLeitura: true },
];

const auth = {
  organizationId: ORG,
  role: "ai_operator",
  actor: { type: "ai_agent", id: "ag-1", role: "ai_operator" },
  apiTokenId: "d7ba0e68-0000-4000-8000-000000000001",
  scopes: ["mcp:read", "mcp:write"],
} as unknown as McpAuthResult;

function build(toolIds: string[], opts: { contato?: string; identidadeDoContato?: string } = {}) {
  const supabase = { from: () => ({}) } as never;
  const readingsRemotas = new Set<string>();
  const tools = pickToolsFromMcp({
    supabase,
    ctx: {
      organizationId: ORG,
      role: auth.role,
      actor: auth.actor,
      apiTokenId: auth.apiTokenId,
      requestId: "3f7c1e50-0000-4000-8800-000000000484",
      supabase,
    } as unknown as McpContext,
    auth,
    toolIds,
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(opts.contato ? { contatoDoTurno: opts.contato } : {}),
    servidorMcpExterno: {
      servidor: { endpoint: "https://erp.clinica/mcp", chave: "segredo" },
      ferramentas: TOOLS,
      ...(opts.identidadeDoContato ? { contato: opts.identidadeDoContato } : {}),
    },
    leiturasRemotas: readingsRemotas,
  });
  return { tools, leituras: [...readingsRemotas] };
}

describe("the remote reading collector follows the classification of whoever assembles it", () => {
  it("reading marked by the admin and declared by the server enters", () => {
    const { tools, leituras: readings } = build([toolIdRemoto("consultar_agendamentos", "leitura")]);
    expect(tools.consultar_agendamentos).toBeDefined();
    expect(readings).toEqual(["consultar_agendamentos"]);
  });

  it("just one half is not enough: it mounts as writing and remains outside the collector", () => {
    const { tools, leituras: readings } = build([
      toolIdRemoto("sem_hint", "leitura"),
      toolIdRemoto("com_hint", "escrita"),
    ]);
    expect(Object.keys(tools).sort()).toEqual(["com_hint", "sem_hint"]);
    expect(readings).toEqual([]);
  });

  it("Compiled catalog name is never treated as remote", () => {
    expect(build([toolIdRemoto("crm_get_contact", "leitura")]).leituras).toEqual([]);
  });

  it("in conversation, without the contact's identity on the server, the reading does not mount or enter", () => {
    const { tools, leituras: readings } = build([toolIdRemoto("consultar_agendamentos", "leitura")], {
      contato: CONTACT,
    });
    expect(tools.consultar_agendamentos).toBeUndefined();
    expect(readings).toEqual([]);
  });

  it("in conversation, with the identity of THIS contact, enter", () => {
    const { leituras: readings } = build([toolIdRemoto("consultar_agendamentos", "leitura")], {
      contato: CONTACT,
      identidadeDoContato: CONTACT,
    });
    expect(readings).toEqual(["consultar_agendamentos"]);
  });
});
