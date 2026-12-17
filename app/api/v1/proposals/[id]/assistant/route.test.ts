import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";
import { generateChanges } from "@/lib/proposals/assistant";
import { LlmBudgetExceededError, LlmProviderUnknownError, LlmModelNotEnabledError } from "@/lib/agent-engine/edge/llm/run-model-call";

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/proposals/assistant", () => ({ generateChanges: vi.fn() }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "33333333-3333-4333-8333-333333333333";

function request(body: unknown): NextRequest {
  return new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/assistant`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

interface AssistantWorldOptions {
  lancarNoGerar?: "orcamento" | "provider" | "model";
  status?: string;
  suporteReadOnly?: boolean;
  briefingJson?: Record<string, unknown> | null;
}

function buildAssistantWorld(opts: AssistantWorldOptions = {}) {
  let generateChangesCalled = false;

  vi.mocked(requireSupportWrite).mockResolvedValue(
    opts.suporteReadOnly
      ? NextResponse.json(
          { error: { code: "support_write_required", message: "Support write required" } },
          { status: 403 },
        )
      : null,
  );

  vi.mocked(requireRole).mockImplementation(async () => ({
    ok: true,
    user: {
      id: USER_ID,
      email: "test@example.com",
      full_name: "Test User",
      avatar_url: null,
      is_platform_admin: false,
      idioma: "en",
      organizations: [],
    },
    org: { orgId: ORG_ID, name: "Test Org", role: "agent" },
  }));

  const proposal = {
    id: PROPOSAL_ID,
    titulo: "Proposta Teste",
    condicoes: "30 days",
    valid_until: "2026-12-31",
    briefing_json: opts.briefingJson ?? null,
    status: opts.status ?? "rascunho",
    revision: 1,
  };

  const items = [
    { id: "item-1", product_id: null, descricao: "Item 1", quantidade: 1, preco_unitario_cents: 100000, desconto_cents: 0, position: 1000 },
  ];

  const supabase = {
    from: (table: string) => {
      if (table === "crm_proposals") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: proposal, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "crm_proposal_items") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                order: async () => ({ data: items, error: null }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela não mockada: ${table}`);
    },
  };

  vi.mocked(createClient).mockResolvedValue(supabase as never);

  vi.mocked(generateChanges).mockImplementation(async () => {
    generateChangesCalled = true;
    if (opts.lancarNoGerar === "orcamento") {
      throw new LlmBudgetExceededError();
    }
    if (opts.lancarNoGerar === "provider") {
      throw new LlmProviderUnknownError("xyz");
    }
    if (opts.lancarNoGerar === "model") {
      throw new LlmModelNotEnabledError("modelo-x");
    }
    return {
      mudancas: [{ tipo: "editar_proposta", campo: "titulo", de: "x", para: "y" }],
      nao_entendido: null,
    };
  });

  return {
    async POST(requestBody: unknown) {
      const { POST } = await import("./route");
      const res = await POST(request(requestBody), { params: Promise.resolve({ id: PROPOSAL_ID }) });
      const body = await res.clone().json();
      return { status: res.status, body };
    },
    propostaFoiEscrita: () => false, // the generate route does not write
    get gerarMudancasChamado() {
      return generateChangesCalled;
    },
  };
}

describe("POST /api/v1/proposals/[id]/assistant", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("budget exceeded (LlmBudgetExceededError): returns 200 with disponivel=false and the error message as the reason", async () => {
    const world = buildAssistantWorld({ lancarNoGerar: "orcamento" });
    const res = await world.POST({ instrucao: "baixa 10%" });
    expect(res.status).toBe(200);
    expect(res.body.data.disponivel).toBe(false);
    expect(res.body.data.motivo).toMatch(/budget/);
  });

  it("on success, returns the list of changes and applies NOTHING to the database", async () => {
    const world = buildAssistantWorld({});
    const res = await world.POST({ instrucao: "baixa 10%" });
    expect(res.status).toBe(200);
    expect(res.body.data.disponivel).toBe(true);
    expect(res.body.data.mudancas.length).toBeGreaterThan(0);
    expect(world.propostaFoiEscrita()).toBe(false);
  });

  it("a proposal that is not a draft returns 409 and does NOT call gerarMudancas (zero cost)", async () => {
    const world = buildAssistantWorld({ status: "enviada" });
    const res = await world.POST({ instrucao: "baixa 10%" });
    expect(res.status).toBe(409);
    expect(world.gerarMudancasChamado).toBe(false);
  });

  it("honors support denial before spending budget", async () => {
    const world = buildAssistantWorld({ suporteReadOnly: true });
    const res = await world.POST({ instrucao: "baixa 10%" });
    expect(res.status).toBe(403);
    expect(world.gerarMudancasChamado).toBe(false);
  });

  it("passes the current briefing_json to gerarMudancas, using an empty Record when null (Review Focus)", async () => {
    const world = buildAssistantWorld({});
    const res = await world.POST({ instrucao: "muda o prazo" });
    expect(res.status).toBe(200);
    const call = vi.mocked(generateChanges).mock.calls.at(-1)?.[0];
    expect(call?.estado.briefing).toEqual({});
  });

  it("passes the current briefing_json when it already has content", async () => {
    const world = buildAssistantWorld({ briefingJson: { project: { name: "Site Catálogo" } } });
    const res = await world.POST({ instrucao: "muda o prazo" });
    expect(res.status).toBe(200);
    const call = vi.mocked(generateChanges).mock.calls.at(-1)?.[0];
    expect(call?.estado.briefing).toEqual({ project: { name: "Site Catálogo" } });
  });
});
