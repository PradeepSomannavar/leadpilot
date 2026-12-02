import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as NomeInformado from "@/lib/contacts/nome-informado";
import type * as TelefoneAplicado from "@/lib/contacts/telefone-aplicado";

const { audit, registrarNomeInformado: recordNameInformed, origemConfiavelDoNome: originTrustworthyName, emitLeadActivity, registrarNomeAplicadoNaTimeline: recordNameAplicadoInTimeline } =
  vi.hoisted(() => ({
    audit: vi.fn(async (entry: unknown) => undefined),
    registrarNomeInformado: vi.fn(),
    origemConfiavelDoNome: vi.fn(),
    emitLeadActivity: vi.fn(async (dbLocal: unknown, _a: unknown) => ({ ok: true })),
    registrarNomeAplicadoNaTimeline: vi.fn(async (dbLocal: unknown, p: unknown) => true),
  }));
vi.mock("@/lib/audit", () => ({ audit }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => ({}) }));
vi.mock("@/lib/atendimento/fronteira-server", () => ({
  currentExecutionJob: () => null,
  currentExecutionBoundary: () => null,
  guardServiceEffect: async () => undefined,
}));
vi.mock("@/lib/contacts/telefone-aplicado", async (original) => ({
  ...(await original<typeof TelefoneAplicado>()),
  registrarNomeAplicadoNaTimeline: recordNameAplicadoInTimeline,
}));
vi.mock("@/lib/contacts/nome-informado", async (original) => ({
  ...(await original<typeof NomeInformado>()),
  registrarNomeInformado: recordNameInformed,
  origemConfiavelDoNome: originTrustworthyName,
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const LEAD = "44444444-4444-4444-8444-444444444444";
const AGENT = "55555555-5555-4555-8555-555555555555";

describe("the tool handler", () => {
  beforeEach(() => {
    recordNameAplicadoInTimeline.mockClear();
    recordNameInformed.mockReset();
    originTrustworthyName.mockReset();
  });

  async function call() {
    const { crmProposeContactField } = await import("@/lib/mcp/tools/contacts");
    return crmProposeContactField.handler(
      { contact_id: CONTACT, campo: "name", valor: "Maria Silva" },
      {
        organizationId: ORG,
        role: "agent",
        actor: { type: "ai_agent", id: "run-1", agent_id: AGENT, role: "agent" },
        apiTokenId: "tok",
        requestId: "req-1",
        supabase: { marcador: "db" } as never,
      } as never,
    );
  }

  it("applied name: records the line in the timeline with the agent who applied it", async () => {
    originTrustworthyName.mockReturnValue({
      organizationId: ORG, contactId: CONTACT, conversationId: "c", messageId: "m", serviceRevision: 1,
    });
    recordNameInformed.mockResolvedValue({ aplicado: true, nome: "Maria Silva" });
    const r = (await call()) as { motivo?: string };
    expect(r.motivo).toBe("aplicado_automaticamente");
    expect(recordNameAplicadoInTimeline).toHaveBeenCalledTimes(1);
    expect(recordNameAplicadoInTimeline.mock.calls[0]?.[1]).toEqual({
      organizationId: ORG, contactId: CONTACT, nome: "Maria Silva", agentId: AGENT,
    });
  });

  it("name NOT applied: no line applied", async () => {
    originTrustworthyName.mockReturnValue(null);
    await call().catch(() => undefined);
    expect(recordNameAplicadoInTimeline).not.toHaveBeenCalled();
  });
});

describe("registrarNomeAplicadoNaTimeline", () => {
  function db(leads: unknown[]) {
    return {
      from(table: string) {
        const q = {
          select: () => q, eq: () => q, limit: () => q,
          maybeSingle: async () => ({ data: table === "crm_pipelines" ? { id: "p" } : null, error: null }),
          then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: leads, error: null }).then(ok),
        };
        return q;
      },
    } as never;
  }
  const open = { id: LEAD, organization_id: ORG, pipeline_id: "p", status: "open", last_activity_at: null, created_at: "2026-01-01" };

  beforeEach(() => emitLeadActivity.mockClear());

  it("hangs on the open business, with name field and without the message text", async () => {
    const { registrarNomeAplicadoNaTimeline: real } =
      await vi.importActual<typeof TelefoneAplicado>("@/lib/contacts/telefone-aplicado");
    expect(await real(db([open]), { organizationId: ORG, contactId: CONTACT, nome: "Maria Silva", agentId: AGENT })).toBe(true);
    const a = emitLeadActivity.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(a).toMatchObject({
      organizationId: ORG, leadId: LEAD, contactId: CONTACT, type: "contact_field_auto_applied",
      payload: { campo: "name", nome: "Maria Silva", automatico: true },
    });
    expect(a.payload).not.toHaveProperty("trecho");
  });

  it("Without an open business, you can't invent a line or launch it", async () => {
    const { registrarNomeAplicadoNaTimeline: real } =
      await vi.importActual<typeof TelefoneAplicado>("@/lib/contacts/telefone-aplicado");
    expect(await real(db([]), { organizationId: ORG, contactId: CONTACT, nome: "Maria Silva" })).toBe(false);
    expect(emitLeadActivity).not.toHaveBeenCalled();
  });
});
