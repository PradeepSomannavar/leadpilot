import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadActiveRouter } from "@/lib/agent-engine/agent/router-config";
import { classifyIntent } from "@/lib/agent-engine/agent/intent-classifier";
import { fail } from "@/lib/api/wrappers";
import type { AuthUser } from "@/lib/auth/types";
import type { EstadoDaTarefa } from "@/lib/ai/decisao/config";
import { consultarJevNoRoteador, registrarRoteadorDoJev, type EscolhaDoJev } from "@/lib/ai/decisao/roteador";

import type * as Credenciais from "@/lib/agent-engine/edge/llm/credentials";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn(async () => ({})) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/ai/skills/db", () => ({ getSkillsPool: vi.fn(() => ({})) }));
vi.mock("@/lib/agent-engine/agent/router-config", () => ({ loadActiveRouter: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/intent-classifier", () => ({ classifyIntent: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: { ANTHROPIC_API_KEY: "test-key" } }));
// The question "does the company have the always-on AI?" (decision B, doc 89). Default: yes.
const { temIaDeSempre: hasAlwaysOnAi } = vi.hoisted(() => ({ temIaDeSempre: vi.fn(async () => true) }));
vi.mock("@/lib/agent-engine/edge/llm/credentials", async (original) => ({
  ...(await original<typeof Credenciais>()),
  temIaDeSempre: hasAlwaysOnAi,
}));
vi.mock("@/lib/ai/decisao/roteador", () => ({
  consultarJevNoRoteador: vi.fn(),
  registrarRoteadorDoJev: vi.fn(async () => undefined),
}));

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const ROUTER_ID = "55555555-5555-4555-8555-555555555555";
const SESSION_ID = "44444444-4444-4444-8444-444444444444";
const AGENT_ID = "66666666-6666-4666-8666-666666666666";

function mockAuthzOk() {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "manager" }],
  };
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user,
    org: { orgId: ORG_ID, name: "Org", role: "manager" },
  });
}

function makeAdminStub(opts: { routerFound: boolean; agentName?: string | null; nomes?: Record<string, string> }) {
  return {
    from(table: string) {
      if (table === "ai_routers") {
        return {
          select() {
            return this;
          },
          eq() {
            return this;
          },
          maybeSingle() {
            return Promise.resolve({
              data: opts.routerFound ? { id: ROUTER_ID, channel_session_id: SESSION_ID } : null,
              error: null,
            });
          },
        };
      }
      if (table === "ai_agents") {
        let id: unknown = null;
        return {
          select() {
            return this;
          },
          eq(col: string, v: unknown) {
            if (col === "id") id = v;
            return this;
          },
          maybeSingle() {
            const name = opts.nomes?.[String(id)];
            return Promise.resolve({
              data: name
                ? { name: name }
                : opts.agentName !== undefined
                  ? { name: opts.agentName }
                  : { name: "Agente Vendas" },
              error: null,
            });
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
}

function req(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/ai/routers/${ROUTER_ID}/test`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

function ctx() {
  return { params: Promise.resolve({ id: ROUTER_ID }) };
}

/** The Jev on the test click: the task state and its choice. */
function jevWith(state: EstadoDaTarefa, choice: EscolhaDoJev | null, mode: "comparacao" | "sob_demanda" = "comparacao") {
  vi.mocked(consultarJevNoRoteador).mockReturnValue({
    modo: Promise.resolve(mode),
    estado: Promise.resolve(state),
    escolha: Promise.resolve(choice),
    observar: vi.fn(),
  });
}

function jevChoice(intentName: string | null, confidence: number, state: "observando" | "decidindo"): EscolhaDoJev {
  return {
    estado: state,
    veredito: { intentName, confidence },
    confianca: 0.9,
    modelo: "jev-1.13.0",
    tokensDeEntrada: 400,
    tokensDeSaida: 3,
    latenciaMs: 300,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  jevWith("desligada", null);
});

describe("POST /api/v1/ai/routers/:id/test", () => {
  it("no auth → forwards authz.response", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: fail("unauthenticated", "Auth required.", 401, {}),
    });
    const { POST } = await import("./route");
    const res = await POST(req({ message: "oi" }), ctx());
    expect(res.status).toBe(401);
  });

  it("classifies and returns intent_name/confidence/agent_id/agent_name, without writing ai_router_decisions", async () => {
    mockAuthzOk();
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ routerFound: true, agentName: "Agente Vendas" }) as never);
    vi.mocked(loadActiveRouter).mockResolvedValue({
      id: ROUTER_ID,
      name: "Router",
      classifierModel: "claude-haiku-4-5",
      classifierProvider: null,
      sticky: true,
      minConfidence: 0.6,
      fallbackAgentId: null,
      members: [
        { agentId: AGENT_ID, intentName: "vendas", intentDescription: "Quer comprar", examples: [] },
      ],
    });
    vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.92 });

    const { POST } = await import("./route");
    const res = await POST(req({ message: "quanto custa o plano?" }), ctx());

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { intent_name: string | null; confidence: number; agent_id: string | null; agent_name: string | null };
    };
    expect(body.data).toEqual({
      ia_consultada: true,
      modo_roteador: "comparacao",
      intent_name: "vendas",
      confidence: 0.92,
      min_confidence: 0.6,
      agent_id: AGENT_ID,
      agent_name: "Agente Vendas",
      // Jev off: the screen doesn't show its side.
      jev: null,
    });

    // classifyIntent called with leadId/jobId null (never an invented uuid —
    // it would violate the llm_calls.contact_id/job_id FK).
    const [, , classifyInput] = vi.mocked(classifyIntent).mock.calls[0]!;
    expect(classifyInput.leadId).toBeNull();
    expect(classifyInput.jobId).toBeNull();

    // NEVER writes to ai_router_decisions — the only tables touched are ai_routers
    // (read) and ai_agents (name read); no INSERT/DELETE calls.
    const admin = vi.mocked(createAdminClient).mock.results[0]!.value as { from: (t: string) => unknown };
    expect(() => admin.from("ai_router_decisions")).toThrow();
  });

  it("WITHOUT a verdict, confidence comes back null — never zero", async () => {
    mockAuthzOk();
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ routerFound: true }) as never);
    vi.mocked(loadActiveRouter).mockResolvedValue({
      id: ROUTER_ID,
      name: "Router",
      classifierModel: "claude-haiku-4-5",
      classifierProvider: null,
      sticky: true,
      minConfidence: 0.6,
      fallbackAgentId: null,
      members: [
        { agentId: AGENT_ID, intentName: "vendas", intentDescription: "Quer comprar", examples: [] },
      ],
    });
    vi.mocked(classifyIntent).mockResolvedValue(null as never);

    const { POST } = await import("./route");
    const res = await POST(req({ message: "oi" }), ctx());

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { intent_name: string | null; confidence: number | null } };
    expect(body.data.intent_name).toBeNull();
    expect(body.data.confidence, "ausência de veredito não é confiança zero").toBeNull();
  });

  it("confidence below min_confidence → doesn't match the member, falls back to the router fallback (mirrors resolve-turn-agent)", async () => {
    mockAuthzOk();
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ routerFound: true, agentName: "Agente Fallback" }) as never);
    vi.mocked(loadActiveRouter).mockResolvedValue({
      id: ROUTER_ID,
      name: "Router",
      classifierModel: "claude-haiku-4-5",
      classifierProvider: null,
      sticky: true,
      minConfidence: 0.6,
      fallbackAgentId: AGENT_ID,
      members: [
        { agentId: "77777777-7777-4777-8777-777777777777", intentName: "vendas", intentDescription: "Quer comprar", examples: [] },
      ],
    });
    vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.4 });

    const { POST } = await import("./route");
    const res = await POST(req({ message: "talvez eu compre" }), ctx());

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { intent_name: string | null; confidence: number; min_confidence: number; agent_id: string | null; agent_name: string | null };
    };
    expect(body.data).toEqual({
      ia_consultada: true,
      modo_roteador: "comparacao",
      intent_name: "vendas",
      confidence: 0.4,
      min_confidence: 0.6,
      agent_id: AGENT_ID,
      agent_name: "Agente Fallback",
      jev: null,
    });
  });

  it("router isn't active (loadActiveRouter doesn't return this id) → 409 state_conflict", async () => {
    mockAuthzOk();
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ routerFound: true }) as never);
    vi.mocked(loadActiveRouter).mockResolvedValue(null);

    const { POST } = await import("./route");
    const res = await POST(req({ message: "oi" }), ctx());
    expect(res.status).toBe(409);
    expect(classifyIntent).not.toHaveBeenCalled();
  });

  it("router not found in the org → 404", async () => {
    mockAuthzOk();
    vi.mocked(createAdminClient).mockReturnValue(makeAdminStub({ routerFound: false }) as never);

    const { POST } = await import("./route");
    const res = await POST(req({ message: "oi" }), ctx());
    expect(res.status).toBe(404);
    expect(loadActiveRouter).not.toHaveBeenCalled();
  });

  describe("the Jev side by side (Jev wave 2, block 2.2)", () => {
    const SUPPORT = "88888888-8888-4888-8888-888888888888";
    const FALLBACK = "99999999-9999-4999-8999-999999999999";

    function routerWithTwoMembers() {
      mockAuthzOk();
      vi.mocked(createAdminClient).mockReturnValue(
        makeAdminStub({
          routerFound: true,
          nomes: { [AGENT_ID]: "Agente Vendas", [SUPPORT]: "Agente Suporte", [FALLBACK]: "Agente Reserva" },
        }) as never,
      );
      vi.mocked(loadActiveRouter).mockResolvedValue({
        id: ROUTER_ID,
        name: "Router",
        classifierModel: null,
        classifierProvider: null,
        sticky: true,
        minConfidence: 0.6,
        fallbackAgentId: FALLBACK,
        members: [
          { agentId: AGENT_ID, intentName: "vendas", intentDescription: "Quer comprar", examples: [] },
          { agentId: SUPPORT, intentName: "suporte", intentDescription: "Tem um problema", examples: [] },
        ],
      });
    }

    async function runTest(message = "meu pedido não chegou") {
      const { POST } = await import("./route");
      const res = await POST(req({ message: message }), ctx());
      expect(res.status).toBe(200);
      return ((await res.json()) as { data: Record<string, unknown> & { jev: Record<string, unknown> | null } })
        .data;
    }

    it("observing: both choices, with each one's AGENT — and its own AI's is the one that would count", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
      jevWith("observando", jevChoice("suporte", 0.91, "observando"));

      const d = await runTest();
      expect(d.agent_name).toBe("Agente Vendas");
      expect(d.jev).toEqual({
        estado: "observando",
        respondeu: true,
        intent_name: "suporte",
        confidence: 0.91,
        agent_id: SUPPORT,
        agent_name: "Agente Suporte",
        decide: false,
      });
      // The test sentence, alone, with no customer or job behind it.
      expect(vi.mocked(consultarJevNoRoteador).mock.calls[0]![1]).toMatchObject({
        mensagem: "meu pedido não chegou",
        contactId: null,
        jobId: null,
      });
    });

    it("doesn't become an observation (R5), but the Jev cost enters Runs (R8)", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
      const choice = jevChoice("suporte", 0.91, "observando");
      jevWith("observando", choice);

      await runTest();
      expect(registrarRoteadorDoJev).toHaveBeenCalledOnce();
      expect(vi.mocked(registrarRoteadorDoJev).mock.calls[0]![1]).toMatchObject({
        jev: choice,
        observacao: null,
        decidiu: false,
        contactId: null,
        jobId: null,
      });
    });

    it("deciding, with its own AI answering: in production the Jev's choice wins", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
      jevWith("decidindo", jevChoice("suporte", 0.91, "decidindo"));

      const d = await runTest();
      expect(d.jev).toMatchObject({ estado: "decidindo", agent_id: SUPPORT, decide: true });
    });

    it("on demand: a trusted Jev decides without calling or charging the always-on AI", async () => {
      routerWithTwoMembers();
      jevWith("decidindo", jevChoice("suporte", 0.91, "decidindo"), "sob_demanda");
      const d = await runTest();
      expect(classifyIntent).not.toHaveBeenCalled();
      expect(d).toMatchObject({ ia_consultada: false, modo_roteador: "sob_demanda", confidence: null });
      expect(d.jev).toMatchObject({ agent_id: SUPPORT, decide: true });
    });

    it.each([null, jevChoice("suporte", 0.4, "decidindo"), jevChoice("inventada", 0.99, "decidindo"), jevChoice(null, 0.99, "decidindo")])(
      "sob demanda: ausência ou intenção não confiável chama a reserva uma vez (%j)", async (choice) => {
        routerWithTwoMembers();
        jevWith("decidindo", choice, "sob_demanda");
        vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
        const d = await runTest();
        expect(classifyIntent).toHaveBeenCalledOnce();
        expect(d).toMatchObject({ ia_consultada: true, agent_id: AGENT_ID });
        expect(d.jev).toMatchObject({ decide: false });
      },
    );

    it("on demand in a company without the always-on AI (decision B): the preview compares, and without it the Jev doesn't decide", async () => {
      routerWithTwoMembers();
      hasAlwaysOnAi.mockResolvedValueOnce(false);
      vi.mocked(classifyIntent).mockResolvedValue(null as never);
      jevWith("decidindo", jevChoice("suporte", 0.99, "decidindo"), "sob_demanda");
      const d = await runTest();
      expect(classifyIntent).toHaveBeenCalledOnce();
      expect(d).toMatchObject({ ia_consultada: true });
      expect(d.jev).toMatchObject({ decide: false });
    });

    it("deciding, without its own AI (R2): the always-on rule applies, never just the Jev", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue(null as never);
      jevWith("decidindo", jevChoice("suporte", 0.99, "decidindo"));

      const d = await runTest();
      expect(d.agent_id, "sem a IA de sempre, o de reserva").toBe(FALLBACK);
      expect(d.jev).toMatchObject({ agent_id: SUPPORT, decide: false });
    });

    it("deciding, and its own AI returns something that isn't an answer: it 'didn't answer', and the Jev doesn't decide on its own (R2)", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: null, confidence: 0, falhou: true });
      jevWith("decidindo", jevChoice("suporte", 0.99, "decidindo"));

      const d = await runTest();
      expect(d.confidence, "a tela lê null como 'não respondeu'").toBeNull();
      expect(d.agent_id, "o lixo segue 'nenhuma': o de reserva").toBe(FALLBACK);
      expect(d.jev).toMatchObject({ agent_id: SUPPORT, decide: false });
    });

    it("the Jev's probability below the minimum leads to the reserve — the same rule as its own AI", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
      jevWith("observando", jevChoice("suporte", 0.4, "observando"));

      const d = await runTest();
      expect(d.jev).toMatchObject({ intent_name: "suporte", confidence: 0.4, agent_id: FALLBACK, agent_name: "Agente Reserva" });
    });

    it("on and without an answer: the screen says it didn't answer, and nothing is written", async () => {
      routerWithTwoMembers();
      vi.mocked(classifyIntent).mockResolvedValue({ intentName: "vendas", confidence: 0.8 });
      jevWith("observando", null);

      const d = await runTest();
      expect(d.jev).toEqual({
        estado: "observando",
        respondeu: false,
        intent_name: null,
        confidence: null,
        agent_id: null,
        agent_name: null,
        decide: false,
      });
      expect(registrarRoteadorDoJev).not.toHaveBeenCalled();
    });
  });

  it("invalid body (empty message) → 422 validation_failed", async () => {
    mockAuthzOk();
    const { POST } = await import("./route");
    const res = await POST(req({ message: "" }), ctx());
    expect(res.status).toBe(422);
  });
});

// This test isolates the handler; support authority is exercised in its own suite.
vi.mock("@/lib/impersonate/support", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/impersonate/support")>(),
  requireSupportWrite: vi.fn(async () => null),
  authenticatedSessionId: vi.fn(async () => "f2200000-0000-4000-8000-000000000099"),
}));
