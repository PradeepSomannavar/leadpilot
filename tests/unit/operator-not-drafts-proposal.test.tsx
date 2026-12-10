import { readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { pickToolsFromMcp } from "@/lib/ai/runtime/tools";
import { EXCLUDED_FROM_OPERATOR, operatorToolset } from "@/lib/agent-engine/agent/capability-delivery";
import { IdiomaProvider } from "@/lib/i18n/LanguageProvider";
import { ToolPicker } from "@/app/app/ai/agents/[id]/_components/ToolPicker";
import type { McpAuthResult } from "@/lib/mcp/auth";
import type { McpContext } from "@/lib/mcp/types";

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ apiClient: api }));

const ORG = "11111111-1111-4111-8111-111111111111";
const DRAFT = "crm_draft_proposal";
const SEARCH = "crm_search_contacts";

function build(cfg: { toolIds: string[]; proposalAiDraftEnabled: boolean }) {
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
  return pickToolsFromMcp({
    supabase: ctx.supabase,
    ctx,
    auth,
    toolIds: cfg.toolIds,
    handoffToolEnabled: false,
    proposalAiDraftEnabled: cfg.proposalAiDraftEnabled,
    capacidadesLigadas: ["propostas"],
    handoffSignal: { triggered: false },
  });
}


const VERSION = {
  toolIds: [SEARCH, DRAFT],
  operatorToolIds: [SEARCH, DRAFT],
  proposalAiDraftEnabled: true,
};

describe("Operator's hand", () => {
  it("control: the Conversator, with the same version, receives the tool", () => {
    expect(build(VERSION)).toHaveProperty(DRAFT);
  });

  it("marked on the Operator's list: not enough", () => {
    const hand = build(operatorToolset(VERSION));
    expect(hand).not.toHaveProperty(DRAFT);
    expect(hand, "o resto da lista dele continua").toHaveProperty(SEARCH);
  });

  it("out of the list, with the key on: automatic addition is also not enough", () => {
    expect(build(operatorToolset({ ...VERSION, operatorToolIds: [SEARCH] }))).not.toHaveProperty(DRAFT);
  });

  it("does not change the version received (the Conversator continues reading his)", () => {
    const version = { ...VERSION, operatorToolIds: [...VERSION.operatorToolIds] };
    operatorToolset(version);
    expect(version.operatorToolIds).toContain(DRAFT);
    expect(version.proposalAiDraftEnabled).toBe(true);
  });
});

describe("the Operator's turn uses the filtered hand", () => {
  const source = readFileSync(
    join(process.cwd(), "lib/agent-engine/agent/operator-turn.ts"),
    "utf8",
  );
  it("assemble the tools with operatorToolset, never with the raw list", () => {
    expect(source).toContain("const mao = operatorToolset(agentConfig);");


    expect(source).toContain("if (mao.toolIds.length > 0)");
    expect(source).not.toMatch(/toolIds:\s*agentConfig\.operatorToolIds/);
  });
});

describe("the Operator screen", () => {
  const meta = (id: string, label: string) => ({
    id,
    description: label,
    category: "write",
    requires_role: "agent",
    requires_scope: "mcp:write",
    rotulo: label,
    explicacao: label,
    o_que_toca: label,
    risco: "seguro",
    pacotes: ["vender"],
    marcavel: true,
    motivo_nao_marcavel: null,
  });

  let client: QueryClient;
  beforeEach(() => {
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    api.get.mockResolvedValue({
      data: {
        tools: [meta(SEARCH, "Buscar contatos"), meta(DRAFT, "Rascunhar proposta")],
        desligadas_pela_organizacao: [],
      },
    });
  });
  afterEach(() => {
    cleanup();
    client.clear();
  });

  function open(hide?: readonly string[]) {
    return render(
      <IdiomaProvider locale="pt-BR">
        <QueryClientProvider client={client}>
          <ToolPicker value={[SEARCH, DRAFT]} onChange={() => undefined} ocultar={hide} />
        </QueryClientProvider>
      </IdiomaProvider>,
    );
  }

  it("control: without hiding, the proposal saves account in the ceiling", async () => {
    open();
    await waitFor(() => expect(screen.getByTestId("consumo-teto").textContent).toMatch(/^2 /));
  });

  it("with EXCLUDED_FROM_OPERATOR, the proposal does not count, nor does it become a 'capacity that no longer exists'", async () => {
    open(EXCLUDED_FROM_OPERATOR);
    await waitFor(() => expect(screen.getByTestId("consumo-teto").textContent).toMatch(/^1 /));
    expect(screen.queryByTestId("capacidades-orfas")).toBeNull();
    expect(screen.queryByText("Rascunhar proposta")).toBeNull();
  });
});
