import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { corpoLegadoParaVersao } from "@/lib/ai/agents/legado-para-versao";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tetoDeEscritaDoToken: vi.fn(),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ORG = "22222222-2222-4222-8222-222222222222";
const USER = "11111111-1111-4111-8111-111111111111";


let recorded: Record<string, Record<string, unknown>[]>;


function recordedLocal(table: string): Record<string, unknown> {
  const queue = recorded[table];
  const row = queue?.[queue.length - 1];
  if (row === undefined) throw new Error(`a rota não gravou nada em ${table}`);
  return row;
}

function adminFake() {
  recorded = {};
  const customer = {
    from(table: string) {
      const queue = (recorded[table] ??= []);
      const chain: Record<string, unknown> = {};
      chain.insert = (payload: Record<string, unknown>) => {
        queue.push(payload);
        return chain;
      };
      chain.update = (payload: Record<string, unknown>) => {
        queue.push({ __rollback: payload });
        return chain;
      };
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.single = async () => {
        const payload = queue[queue.length - 1] ?? {};
        return {
          data: { id: `${table}-id`, organization_id: ORG, ...payload },
          error: null,
        };
      };
      return chain;
    },
  };
  return customer;
}

function post(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/v1/ai/agents", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(tetoDeEscritaDoToken).mockResolvedValue(null);
  vi.mocked(resolveAuthDual).mockResolvedValue({
    ok: true,
    organizationId: ORG,
    idioma: "pt-BR",
    actor: { type: "user", id: USER },
    apiTokenId: null,
  } as unknown as Awaited<ReturnType<typeof resolveAuthDual>>);
  vi.mocked(createAdminClient).mockReturnValue(adminFake() as never);
});

describe("POST /api/v1/ai/agents — Mode A (legacy body, no `version`)", () => {
  it("mcp_agent + v1 draft is born, with the prompt and the legacy body model", async () => {
    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(
      post({
        name: "Tobias",
        system_prompt: "Você é o Tobias, atendente da loja.",
        model: "anthropic/claude-sonnet-4-6",
      }),
    );

    expect(response.status, await response.clone().text()).toBe(201);


    expect(recorded.ai_agents).toHaveLength(1);
    expect(recordedLocal("ai_agents").kind).toBe("mcp_agent");
    expect(recordedLocal("ai_agents").name).toBe("Tobias");


    expect(recorded.ai_agent_versions).toHaveLength(1);
    const version = recordedLocal("ai_agent_versions");
    expect(version.system_prompt).toBe("Você é o Tobias, atendente da loja.");
    expect(version.provider).toBe("anthropic");
    expect(version.model).toBe("claude-sonnet-4-6");
    expect(version.agent_id).toBe(recordedLocal("ai_agents").id);
  });

  it("without `model` in the body, it maintains the default that Mode A has always recorded", async () => {
    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(post({ name: "Tobias", system_prompt: "Você é o Tobias, atendente da loja." }));

    expect(response.status, await response.clone().text()).toBe(201);


    expect(recordedLocal("ai_agents").model).toBe("anthropic/claude-sonnet-5");
    expect(recordedLocal("ai_agent_versions").model).toBe("claude-sonnet-5");
  });

  it("the legacy body response format remains the agent line", async () => {
    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(
      post({
        name: "Tobias",
        system_prompt: "Você é o Tobias, atendente da loja.",
        model: "anthropic/claude-sonnet-4-6",
      }),
    );

    expect(response.status, await response.clone().text()).toBe(201);
    const { data } = await response.json();

    expect(data).toMatchObject({ name: "Tobias", kind: "mcp_agent" });
    expect(data.agent).toBeUndefined();
    expect(data.version).toBeUndefined();
  });

  it("legacy model without slash falls into default provider, without inventing model", () => {
    expect(
      corpoLegadoParaVersao({ system_prompt: "Prompt longo o bastante.", model: "claude-sonnet-4-6" }),
    ).toMatchObject({ provider: "anthropic", model: "claude-sonnet-4-6" });
    expect(
      corpoLegadoParaVersao({ system_prompt: "Prompt longo o bastante.", model: null }),
    ).toMatchObject({ provider: "anthropic", model: "claude-sonnet-4-6" });
  });

  it("audit as creation of mcp_agent, marking the body shape", async () => {
    await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(
      post({
        name: "Tobias",
        system_prompt: "Você é o Tobias, atendente da loja.",
        model: "anthropic/claude-sonnet-4-6",
      }),
    );

    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "ai_agent.created",
        metadata: expect.objectContaining({
          kind: "mcp_agent",
          formato: "legado",
        }),
      }),
    );
  });
});

describe("POST /api/v1/ai/agents — Mode B (body with `version`)", () => {
  it("continues returning { agent, version } and recording the two lines", async () => {
    const response = await (
      await import("@/app/api/v1/ai/agents/route")
    ).POST(
      post({
        name: "Tobias",
        priority: 0,
        version: {
          system_prompt: "Você é o Tobias, atendente da loja.",
          provider: "anthropic",
          model: "claude-sonnet-4-6",
          channel_session_id: null,
          credential_id: null,
        },
      }),
    );

    expect(response.status, await response.clone().text()).toBe(201);
    const { data } = await response.json();
    expect(data.agent).toMatchObject({ kind: "mcp_agent" });
    expect(data.version).toMatchObject({ system_prompt: "Você é o Tobias, atendente da loja." });
    expect(recordedLocal("ai_agents").kind).toBe("mcp_agent");
    expect(recorded.ai_agent_versions).toHaveLength(1);
  });
});
