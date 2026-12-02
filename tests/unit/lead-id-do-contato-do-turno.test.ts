import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/api/v1/leads/_handler", async (original) => ({
  ...(await original<typeof import("@/app/api/v1/leads/_handler")>()),
  updateLeadHandler: vi.fn(),
}));
vi.mock("@/lib/mcp/audit", () => ({ auditMcpToolCall: vi.fn().mockResolvedValue(undefined) }));

const { updateLeadHandler } = await import("@/app/api/v1/leads/_handler");
const { pickToolsFromMcp, leadIdDoContatoDoTurno: leadIdContactShift } = await import("@/lib/ai/runtime/tools");

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const DEAL = "33333333-3333-4333-8333-333333333333";
const OTHER = "55555555-5555-4555-8555-555555555555";
const PIPELINE = "44444444-4444-4444-8444-444444444444";

const deal = (id: string, status = "open", lastActivityAt = "2026-09-24T02:38:00.000Z") => ({
  id, organization_id: ORG, pipeline_id: PIPELINE, status,
  last_activity_at: lastActivityAt, created_at: "2026-09-24T02:18:00.000Z",
});


function database(dealsContact: ReturnType<typeof deal>[], opts: { erro?: boolean } = {}) {
  const queries: string[] = [];
  return {
    consultas: queries,
    supabase: {
      from(table: string) {
        const filters: Record<string, unknown> = {};
        const q = {
          select: () => q,
          eq: (column: string, value: unknown) => { filters[column] = value; return q; },
          maybeSingle: async () => {
            queries.push(`${table}:id`);
            const find = dealsContact.find((n) => n.id === filters.id);
            return { data: find ? { pipeline_id: find.pipeline_id } : null, error: null };
          },
          then: (ok: (r: unknown) => unknown) => {
            queries.push(`${table}:contato`);
            return ok(opts.erro ? { data: null, error: { message: "timeout" } } : { data: dealsContact, error: null });
          },
        };
        return q;
      },
    },
  };
}

function build(supabase: unknown, contactShift?: string) {
  const actor = { type: "ai_agent", id: "ag-1", role: "ai_operator" };
  return pickToolsFromMcp({
    toolIds: ["crm_update_lead"],
    auth: { organizationId: ORG, role: "ai_operator", scopes: ["mcp:read", "mcp:write"], actor: actor, apiTokenId: "tok-1" },
    ctx: { organizationId: ORG, role: "ai_operator", actor: actor, apiTokenId: "tok-1", requestId: "req-1", supabase },
    supabase,
    pipelineIds: [PIPELINE],
    handoffToolEnabled: false,
    handoffSignal: { triggered: false },
    ...(contactShift ? { contatoDoTurno: contactShift } : {}),
  } as never);
}

async function run(supabase: unknown, contactShift: string | undefined, leadId: string) {
  const tool = build(supabase, contactShift).crm_update_lead!;
  return tool.execute!({ lead_id: leadId, value_cents: 12_500_000 }, { toolCallId: "c1", messages: [] } as never);
}

beforeEach(() => {
  vi.mocked(updateLeadHandler).mockReset().mockResolvedValue({ id: DEAL } as never);
});

describe("the bridge translates shift contact to open business", () => {
  it("shift contact id reaches the handler as the BUSINESS id", async () => {
    const { supabase } = database([deal(DEAL)]);
    await run(supabase, CONTACT, CONTACT);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]![2]).toBe(DEAL);
  });

  it("business ID OF THIS contact passes intact, checked by the contact", async () => {
    const b = database([deal(DEAL)]);
    await run(b.supabase, CONTACT, DEAL);
    expect(vi.mocked(updateLeadHandler).mock.calls[0]![2]).toBe(DEAL);
    expect(b.consultas).toContain("crm_leads:contato");
  });

  it("no shift contact (call from outside the engine), nothing is translated", async () => {
    expect(await leadIdContactShift({} as never, ORG, undefined, CONTACT)).toBeNull();
  });
});

describe("when the translation is not hers, return the id as it came", () => {
  it("two open businesses: the choice is not up to the runtime", async () => {
    const { supabase } = database([deal(DEAL), deal(OTHER)]);
    expect(await leadIdContactShift(supabase as never, ORG, CONTACT, CONTACT)).toBeNull();
  });



  it("two open businesses with different activities: don't choose the most recent one either", async () => {
    const { supabase } = database([deal(DEAL), deal(OTHER, "open", "2026-09-24T02:39:00.000Z")]);
    expect(await leadIdContactShift(supabase as never, ORG, CONTACT, CONTACT)).toBeNull();
  });

  it("reading failure does not become a guess", async () => {
    const { supabase } = database([deal(DEAL)], { erro: true });
    expect(await leadIdContactShift(supabase as never, ORG, CONTACT, CONTACT)).toBeNull();
  });

  it("contact without open business: nothing to translate", async () => {
    const { supabase } = database([deal(DEAL, "won")]);
    expect(await leadIdContactShift(supabase as never, ORG, CONTACT, CONTACT)).toBeNull();
  });
});
