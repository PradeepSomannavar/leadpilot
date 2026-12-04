import { describe, expect, it, vi } from "vitest";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { SupabaseClient } from "@supabase/supabase-js";

import { applyPreviewPolicy, newPreviewResult, scenarioContext, type TurnPreview } from "@/lib/agent-engine/agent/preview";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import type { GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { pickToolsFromMcp, type RuntimeHandoffSignal } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";
import { declarouSomenteLeitura, type FerramentaRemota } from "@/lib/mcp/servidor-externo/chamada";
import type { ServidorDoAgenteNoTurno } from "@/lib/mcp/servidor-externo/do-agente/carregar";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";

const ORG = "bcc12320-f555-4fef-8d90-38a0ac5950e0";
const SERVER_ID = "5e5e5e5e-0000-4000-8000-000000000748";

function announced(
  name: string,
  description: string,
  annotations?: { readOnlyHint?: unknown },
): FerramentaRemota {
  return {
    name,
    description,
    ...(declarouSomenteLeitura(annotations) ? { somenteLeitura: true as const } : {}),
  };
}

const TOOLS: FerramentaRemota[] = [

  announced("consultar_pedido", "Consulta um pedido", { readOnlyHint: true }),


  announced("consultar_saldo", "Consulta o saldo (não declarado leitura)"),

  announced("alterar_pedido", "Altera um pedido", { readOnlyHint: false }),
];

const TOOL_IDS = [
  toolIdRemoto("consultar_pedido", "leitura", SERVER_ID),
  toolIdRemoto("consultar_saldo", "leitura", SERVER_ID),
  toolIdRemoto("alterar_pedido", "leitura", SERVER_ID),
];

const previewFetch = vi.fn(async () => {
  throw new Error("a prévia não deveria falar com o servidor neste teste");
}) as unknown as FetchLike & ReturnType<typeof vi.fn>;

function agentServer(): ServidorDoAgenteNoTurno {
  return {
    estado: "pronto",
    servidor: {
      id: SERVER_ID,
      organizationId: ORG,
      agentId: "a9e1c111-0000-4000-8000-000000000001",
      nome: "ERP do agente",
      slug: "erp",
      endpoint: "https://erp.example.com/mcp",
      modo: "chave_estatica",
      chaveLast4: "1234",
      oauthClientId: null,
      temClientSecret: false,
      oauth: null,
      escoposPedidos: [],
      escritaDelegada: false,
      retencaoHoras: 24,
      ativo: true,
    },
    ferramentas: TOOLS,
    chamavel: { endpoint: "https://erp.example.com/mcp", chave: "chave-de-teste" },
    fetch: previewFetch,
  };
}

const auth: McpAuthResult = {
  organizationId: ORG,
  role: "ai_operator",
  actor: {
    type: "ai_agent",
    id: "a9e1c111-0000-4000-8000-000000000001",
    agent_id: "a9e1c111-0000-4000-8000-000000000001",
    role: "ai_operator",
    api_token_id: "token-de-teste",
  },
  apiTokenId: "token-de-teste",
  scopes: ["mcp:read", "mcp:write", "actor:ai_agent"],
};


function buildInBridge() {
  const supabase = {} as SupabaseClient;
  const handoffSignal: RuntimeHandoffSignal = { triggered: false };
  const ctx = {
    organizationId: ORG,
    role: auth.role,
    actor: auth.actor,
    apiTokenId: auth.apiTokenId,
    requestId: "run-4317",
    supabase,
  } as unknown as McpContext;
  return pickToolsFromMcp({
    supabase,
    ctx,
    auth,
    toolIds: TOOL_IDS,
    handoffToolEnabled: false,
    handoffSignal,
    servidoresDoAgente: [agentServer()],
  });
}

const preview = (): TurnPreview =>
  ({
    kind: "sandbox",
    organizationId: ORG,
    runId: "preview-4317",


    contactId: null,
    channelId: null,
    agent: {},
    context: scenarioContext([]),
    result: newPreviewResult(),
  }) as TurnPreview;

const gate = (): GateContext =>
  ({
    now: new Date("2026-11-10T15:00:00Z"),
    body: "",
    optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER,
    messagingWindow: { lastInboundAt: new Date("2026-11-10T14:00:00Z") },
    pacing: {
      knobs: PACING_DEFAULTS,
      state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null },
      crmDailyLimit: null,
    },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] },
    promise: { table: null },
    semanticPromise: null,
    disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null,
    casesEnabled: false,
    hasOpenCase: false,
    openedCaseThisTurn: false,
  }) as GateContext;

async function execute(
  tools: ReturnType<typeof applyPreviewPolicy>,
  name: string,
): Promise<unknown> {
  return tools[name]!.execute!({}, { toolCallId: "t", messages: [], context: undefined });
}

describe("#4317 — agent MCP-server queries in preview", () => {
  it("accepts an agent-server Read tool with readOnlyHint: true", () => {
    const p = preview();
    const bridge = buildInBridge();

    expect(Object.keys(bridge)).toContain("erp__consultar_pedido");
    const policy = applyPreviewPolicy(bridge, p, gate(), () => []);
    expect(policy["erp__consultar_pedido"]).toBe(bridge["erp__consultar_pedido"]);
    expect(p.result.impediments).toEqual([]);
    expect(previewFetch).not.toHaveBeenCalled();
  });

  it("rejects absent/false readOnlyHint even when marked Read by admin", async () => {
    const p = preview();
    const policy = applyPreviewPolicy(buildInBridge(), p, gate(), () => []);

    const withoutHint = await execute(policy, "erp__consultar_saldo");
    expect(withoutHint).toMatchObject({ ok: false, error: { code: "unknown_preview_tool" } });

    const fakeHint = await execute(policy, "erp__alterar_pedido");
    expect(fakeHint).toMatchObject({ ok: false, error: { code: "unknown_preview_tool" } });

    expect(p.result.impediments.map((i) => i.message)).toEqual([
      "erp__consultar_saldo",
      "erp__alterar_pedido",
    ]);
    expect(previewFetch).not.toHaveBeenCalled();
  });

  it("rejects Write marked Read by admin when the server did not declare read-only", async () => {
    const p = preview();


    const supabase = {} as SupabaseClient;
    const bridge = pickToolsFromMcp({
      supabase,
      ctx: {
        organizationId: ORG,
        role: auth.role,
        actor: auth.actor,
        apiTokenId: auth.apiTokenId,
        requestId: "run-4317",
        supabase,
      } as unknown as McpContext,
      auth,
      toolIds: [toolIdRemoto("consultar_pedido", "escrita", SERVER_ID)],
      handoffToolEnabled: false,
      handoffSignal: { triggered: false },
      servidoresDoAgente: [agentServer()],
    });
    const policy = applyPreviewPolicy(bridge, p, gate(), () => []);

    const refusal = await execute(policy, "erp__consultar_pedido");
    expect(refusal).toMatchObject({ ok: false, error: { code: "unknown_preview_tool" } });
    expect(previewFetch).not.toHaveBeenCalled();
  });

  it("no regression for #3575: a copy of the marked object has no authority", async () => {
    const p = preview();
    const bridge = buildInBridge();
    const marked = bridge["erp__consultar_pedido"]!;
    const policy = applyPreviewPolicy(

      { erp__consultar_pedido: { ...marked } },
      p,
      gate(),
      () => [],
    );
    const refusal = await execute(policy, "erp__consultar_pedido");
    expect(refusal).toMatchObject({ ok: false, error: { code: "unknown_preview_tool" } });
    expect(p.result.impediments[0]?.code).toBe("unknown_preview_tool");
    expect(previewFetch).not.toHaveBeenCalled();
  });
});
