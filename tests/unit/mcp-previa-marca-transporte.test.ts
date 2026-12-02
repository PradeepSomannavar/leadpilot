// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";
import { listarFerramentasDoServidor } from "@/lib/mcp/servidor-externo/chamada";
import { toolIdRemoto } from "@/lib/mcp/servidor-externo/ids";
import { ehLeituraRemota } from "@/lib/mcp/servidor-externo/leitura-remota";
import { applyPreviewPolicy, newPreviewResult, scenarioContext, type TurnPreview } from "@/lib/agent-engine/agent/preview";
import type { GateContext } from "@/lib/agent-engine/guardrails/before-send";
import { PACING_DEFAULTS } from "@/lib/agent-engine/pacing/defaults";
import { SPINNING_DEFAULTS } from "@/lib/agent-engine/spinning/defaults";
import { DEFAULT_CHANNEL_PROVIDER } from "@/lib/channels";
import { abrirMcpDaPrevia } from "../support/mcp-previa-http";

const ORG = "a3564000-0000-4000-8000-000000000001";
const CONTACT = "a3564000-0000-4000-8000-000000000002";
const NAME = "consulta_sintetica";
const open: Awaited<ReturnType<typeof abrirMcpDaPrevia>>[] = [];
afterEach(async () => {
  const results = await Promise.allSettled(open.splice(0).map((s) => s.fechar()));
  for (const r of results) if (r.status === "rejected") throw r.reason;
});
async function provider(name = NAME, hint: { leitura?: boolean } = { leitura: true }) {
  const s = await abrirMcpDaPrevia([{ name: name, leitura: hint.leitura }]); open.push(s); return s;
}
function gate(): GateContext {
  return { now: new Date("2026-09-07T15:00:00Z"), body: "", optedOut: false,
    provider: DEFAULT_CHANNEL_PROVIDER, messagingWindow: { lastInboundAt: new Date("2026-09-07T14:00:00Z") },
    pacing: { knobs: PACING_DEFAULTS, state: { lastSentAt: null, sentToday: 0, numberActivatedAt: null }, crmDailyLimit: null },
    spinning: { knobs: SPINNING_DEFAULTS, window: [] }, promise: { table: null },
    semanticPromise: null, disclosure: { template: null, isFirstOutbound: false, mode: "inject" },
    lgpd: null, casesEnabled: false, hasOpenCase: false, openedCaseThisTurn: false };
}
async function build(s: Awaited<ReturnType<typeof provider>>, opts: {
  leitura?: boolean; contato?: string; identidade?: string; nome?: string; scopes?: string[];
} = {}) {
  const supabase = {} as McpContext["supabase"];
  const auth = { organizationId: ORG, role: "ai_operator", actor: { type: "ai_agent", id: CONTACT, role: "ai_operator" },
    apiTokenId: CONTACT, scopes: opts.scopes ?? ["mcp:read", "mcp:write"] } as McpAuthResult;
  const ctx = { organizationId: ORG, role: auth.role, actor: auth.actor, apiTokenId: CONTACT,
    requestId: CONTACT, supabase } as McpContext;
  const toolsLocal = await listarFerramentasDoServidor(s, { fetch: s.fetch });
  return pickToolsFromMcp({ supabase, ctx, auth,
    toolIds: [toolIdRemoto(opts.nome ?? NAME, opts.leitura === false ? "escrita" : "leitura")],
    handoffToolEnabled: false, handoffSignal: { triggered: false },
    ...(opts.contato ? { contatoDoTurno: opts.contato } : {}),
    servidorMcpExterno: { servidor: s, ferramentas: toolsLocal, fetch: s.fetch,
      ...(opts.identidade ? { contato: opts.identidade, cabecalhos: { "X-Deskcomm-Contato-Id": opts.identidade } } : {}) },
  });
}
function preview(kind: TurnPreview["kind"]): TurnPreview {
  return { kind, organizationId: ORG, runId: CONTACT, agent: {}, context: scenarioContext([]),
    contactId: kind === "assisted" ? CONTACT : null, channelId: null, result: newPreviewResult() } as TurnPreview;
}
async function run(tools: ReturnType<typeof applyPreviewPolicy>, name = NAME) {
  return tools[name]!.execute!({ consulta: "controle sintético" }, { toolCallId: "controle", messages: [], context: undefined });
}

describe("MCP preview — assembler/policy/transport (no inbound/PG)", () => {
  it.each(["sandbox", "assisted"] as const)("%s preserves marked object and executes the SDK on the socket", async (kind) => {
    const s = await provider();
    const tools = await build(s, kind === "assisted" ? { contato: CONTACT, identidade: CONTACT } : {});
    expect(ehLeituraRemota(tools[NAME])).toBe(true);
    const p = preview(kind), allowed = applyPreviewPolicy(tools, p, gate(), () => []);
    expect(allowed[NAME]).toBe(tools[NAME]);
    expect(await run(allowed)).toEqual({ texto: "O catálogo sintético está disponível." });
    const calls = s.chamadas.filter((c) => c.metodo === "tools/call");
    expect(calls).toHaveLength(1);
    expect(s.chamadas.every((c) => c.autenticada)).toBe(true);
    expect(calls[0]?.contato).toBe(kind === "assisted" ? CONTACT : undefined);
    expect(p.result.impediments).toEqual([]);
  });
  it.each([{ hint: undefined, admin: true }, { hint: false, admin: true }, { hint: true, admin: false }])(
    "hint=$hint/admin=$admin does not perform writing or reading without both halves", async ({ hint, admin }) => {
      const s = await provider(NAME, { leitura: hint }), tools = await build(s, { leitura: admin });
      const p = preview("sandbox");
      await run(applyPreviewPolicy(tools, p, gate(), () => []));
      expect(ehLeituraRemota(tools[NAME])).toBe(false);
      expect(p.result.impediments).toContainEqual({ code: "unknown_preview_tool", message: NAME });
      expect(s.chamadas.filter((c) => c.metodo === "tools/call")).toEqual([]);
    },
  );
  it("spread before policy does not inherit the tag by name", async () => {
    const s = await provider(), tools = await build(s), copy = { ...tools[NAME]! }, p = preview("sandbox");
    expect(ehLeituraRemota(copy)).toBe(false);
    await run(applyPreviewPolicy({ [NAME]: copy }, p, gate(), () => []));
    expect(p.result.impediments).toContainEqual({ code: "unknown_preview_tool", message: NAME });
    expect(s.chamadas.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("compiled catalog wins clashing remote name", async () => {
    const s = await provider("crm_search_products"), tools = await build(s, { nome: "crm_search_products" });
    expect(tools.crm_search_products).toBeUndefined();
    expect(s.chamadas.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("reading identified from another contact does not result in service", async () => {
    const s = await provider(), tools = await build(s, { contato: CONTACT, identidade: ORG });
    expect(tools[NAME]).toBeUndefined();
    expect(s.chamadas.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("tag does not override wrapper scope authorization", async () => {
    const s = await provider(), tools = await build(s, { scopes: [] }), p = preview("sandbox");
    expect(await run(applyPreviewPolicy(tools, p, gate(), () => []))).toHaveProperty("error");
    expect(s.chamadas.filter((c) => c.metodo === "tools/call")).toEqual([]);
  });
  it("default guard keeps refusing loopback before reaching the socket", async () => {
    const s = await provider();
    await expect(listarFerramentasDoServidor(s)).rejects.toThrow();
    expect(s.chamadas).toEqual([]);
  });
});
