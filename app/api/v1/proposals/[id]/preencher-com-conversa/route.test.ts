import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { montarDocumentoDaProposta } from "@/lib/propostas/documento/documento-da-proposta";
import { sugerirValoresDaConversa } from "@/lib/propostas/preencher-com-conversa";
import { LlmBudgetExceededError } from "@/lib/agent-engine/edge/llm/run-model-call";

vi.mock("@/lib/propostas/porta", () => ({ sePropostasDesligadas: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/propostas/documento/documento-da-proposta", () => ({ montarDocumentoDaProposta: vi.fn() }));
vi.mock("@/lib/propostas/preencher-com-conversa", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/propostas/preencher-com-conversa")>();
  return { ...real, sugerirValoresDaConversa: vi.fn() };
});

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "33333333-3333-4333-8333-333333333333";

function request(): NextRequest {
  return new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/preencher-com-conversa`, {
    method: "POST",
    body: JSON.stringify({}),
    headers: { "content-type": "application/json" },
  });
}

interface MissingFieldMock {
  caminho: string;
  rotulo: string;
  onde: string;
}

interface WorldOptions {
  suporteReadOnly?: boolean;
  proposta?: Record<string, unknown> | null;
  camposFaltando?: MissingFieldMock[] | null;
  lancarNoSugerir?: "orcamento";
  sugestao?: Array<{ campo: string; rotulo: string; valor: string }>;
}

function buildWorld(opts: WorldOptions = {}) {
  let suggestCalled = false;
  let queriedMessages = false;
  let builtDocument = false;
  let receivedFields: Array<{ caminho: string; rotulo: string }> | null = null;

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
    org: { orgId: ORG_ID, name: "Test Org", role: "manager" },
  }));

  const proposal = opts.proposta === undefined
    ? {
      id: PROPOSAL_ID,
      status: "rascunho",
      template_slug: "modelo-a",
      conversation_id: "44444444-4444-4444-8444-444444444444",
      contact_id: null,
    }
    : opts.proposta;

  const messages = [
    { direction: "inbound", body: "Quero um site para gerar contato de comprador" },
    { direction: "outbound", body: "Claro! Vamos montar a proposta." },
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
      if (table === "contacts") {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        };
      }
      if (table === "messages") {
        queriedMessages = true;
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                in: () => ({
                  order: () => ({
                    limit: async () => ({ data: messages, error: null }),
                  }),
                }),
              }),
            }),
          }),
        };
      }
      throw new Error(`tabela não mockada: ${table}`);
    },
  };

  vi.mocked(createAdminClient).mockReturnValue(supabase as never);

  vi.mocked(montarDocumentoDaProposta).mockImplementation(async () => {
    builtDocument = true;
    if (opts.camposFaltando === undefined) {
      return { camposFaltando: [{ caminho: "project.objective", rotulo: "Project goal", onde: "briefing", secoes: [] }] } as never;
    }
    if (opts.camposFaltando === null) return null;
    return { camposFaltando: opts.camposFaltando } as never;
  });

  vi.mocked(sugerirValoresDaConversa).mockImplementation(async (input) => {
    suggestCalled = true;
    receivedFields = input.campos;
    if (opts.lancarNoSugerir === "orcamento") {
      throw new LlmBudgetExceededError();
    }
    return opts.sugestao ?? [];
  });

  return {
    async POST() {
      const { POST } = await import("./route");
      const res = await POST(request(), { params: Promise.resolve({ id: PROPOSAL_ID }) });
      const body = await res.clone().json();
      return { status: res.status, body };
    },
    get sugerirChamado() {
      return suggestCalled;
    },
    get mensagensConsultadas() {
      return queriedMessages;
    },
    get documentoMontado() {
      return builtDocument;
    },
    get camposRecebidos() {
      return receivedFields;
    },
  };
}

describe("POST /api/v1/proposals/[id]/preencher-com-conversa", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("read-only support: 403 without reading the proposal or calling AI", async () => {
    const world = buildWorld({ suporteReadOnly: true });
    const res = await world.POST();
    expect(res.status).toBe(403);
    expect(world.documentoMontado).toBe(false);
    expect(world.sugerirChamado).toBe(false);
  });

  it("proposal not found: 404", async () => {
    const world = buildWorld({ proposta: null });
    const res = await world.POST();
    expect(res.status).toBe(404);
    expect(world.sugerirChamado).toBe(false);
  });

  it("a non-draft proposal returns 409 proposal_context_stale without calling AI", async () => {
    const world = buildWorld({
      proposta: { id: PROPOSAL_ID, status: "enviada", template_slug: "modelo-a", conversation_id: "conv-1", contact_id: null },
    });
    const res = await world.POST();
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("proposal_context_stale");
    expect(world.sugerirChamado).toBe(false);
  });

  it("a proposal without template_slug (document not built) returns sugestoes [] without calling AI", async () => {
    const world = buildWorld({
      proposta: { id: PROPOSAL_ID, status: "rascunho", template_slug: null, conversation_id: "conv-1", contact_id: null },
      camposFaltando: null,
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ disponivel: true, motivo: null, sugestoes: [] });
    expect(world.sugerirChamado).toBe(false);
  });

  it("only a field with onde !== briefing is missing (e.g. prazo): sugestoes [] without calling AI", async () => {
    const world = buildWorld({
      camposFaltando: [{ caminho: "terms.deadline_days", rotulo: "Deadline", onde: "prazo" }],
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ disponivel: true, motivo: null, sugestoes: [] });
    expect(world.sugerirChamado).toBe(false);
    expect(world.mensagensConsultadas).toBe(false);
  });

  it("a proposal without conversation_id returns sugestoes [] without querying messages or calling AI", async () => {
    const world = buildWorld({
      proposta: { id: PROPOSAL_ID, status: "rascunho", template_slug: "modelo-a", conversation_id: null, contact_id: null },
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({ disponivel: true, motivo: null, sugestoes: [] });
    expect(world.mensagensConsultadas).toBe(false);
    expect(world.sugerirChamado).toBe(false);
  });

  it("happy path: receives only briefing fields and returns the suggestion", async () => {
    const world = buildWorld({
      sugestao: [{ campo: "project.objective", rotulo: "Project goal", valor: "Gerar contato de comprador" }],
    });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      disponivel: true,
      motivo: null,
      sugestoes: [{ campo: "project.objective", rotulo: "Project goal", valor: "Gerar contato de comprador" }],
    });
    expect(world.camposRecebidos).toEqual([{ caminho: "project.objective", rotulo: "Project goal" }]);
  });

  it("exceeded budget (LlmBudgetExceededError): 200 with disponivel=false and the error message as the reason", async () => {
    const world = buildWorld({ lancarNoSugerir: "orcamento" });
    const res = await world.POST();
    expect(res.status).toBe(200);
    expect(res.body.data.disponivel).toBe(false);
    expect(res.body.data.motivo).toMatch(/budget/);
    expect(res.body.data.sugestoes).toEqual([]);
  });
});
