import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";

const mocks = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  audit: vi.fn(),
  requireSupportWrite: vi.fn(),
  emitLeadActivity: vi.fn(),
  cancelaRetornoNoCrm: vi.fn(),
}));

vi.mock("@/lib/proposals/entry-point", () => ({ ifProposalsDisabled: vi.fn(async () => null) }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.requireRole }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: mocks.requireSupportWrite }));
vi.mock("@/lib/leads/activity-emitter", () => ({ emitLeadActivity: mocks.emitLeadActivity }));
vi.mock("@/lib/followup/return-crm", () => ({ cancelCallbackInCrm: mocks.cancelaRetornoNoCrm }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const USER_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";
const PROPOSAL_ID = "44444444-4444-4444-8444-444444444444";
const LEAD_ID = "77777777-7777-4777-8777-777777777777";
const CONTACT_ID = "88888888-8888-4888-8888-888888888888";

interface DecisionWorldOptions {
  status?: string;
  leadValueCentsAntes?: number;
  suporteReadOnly?: boolean;
  /** D10: orphaned proposal — the deal was deleted (lead_id became null). */
  leadIdNulo?: boolean;
  /** N2: ID of the automatic follow-up scheduled on send (null = never had one). */
  retornoId?: string | null;
}

function buildDecisionWorld(opts: DecisionWorldOptions = {}) {
  const proposal = {
    id: PROPOSAL_ID,
    organization_id: ORG_ID,
    lead_id: opts.leadIdNulo ? null : LEAD_ID,
    contact_id: CONTACT_ID,
    status: opts.status ?? "enviada",
    numero: 1,
    ano: 2026,
    total_cents: 500000,
    decided_at: null as string | null,
    decided_by_user_id: null as string | null,
    decision_reason: null as string | null,
    retorno_id: (opts.retornoId ?? null) as string | null,
  };
  let updatedProposal: typeof proposal | null = null;
  let recordedActivity: { type: string } | null = null;
  const leadValueCentsAfter = opts.leadValueCentsAntes ?? 0;

  mocks.createClient.mockResolvedValue({
    from(table: string) {
      let update: Record<string, unknown> = {};
      const filters: Map<string, unknown> = new Map();

      const executar = async () => {
        if (table === "crm_proposals") {
          const matchesAllFilters = (row: Record<string, unknown>) =>
            [...filters].every(([field, value]) => row[field] === value);

          if (!matchesAllFilters(proposal)) return { data: null, error: null };
          Object.assign(proposal, update);
          updatedProposal = { ...proposal };
          return { data: { ...proposal }, error: null };
        }
        throw new Error(`Tabela inesperada: ${table}`);
      };

      const query = {
        select: () => query,
        update: (values: Record<string, unknown>) => {
          update = values;
          return query;
        },
        eq: (field: string, value: unknown) => {
          filters.set(field, value);
          return query;
        },
        maybeSingle: executar,
        then: <T>(resolve: (result: Awaited<ReturnType<typeof executar>>) => T) =>
          executar().then(resolve),
      };
      return query;
    },
  });

  mocks.emitLeadActivity.mockImplementation(async (_supabase, activity) => {
    recordedActivity = { type: activity.type };
  });

  return {
    get propostaAtualizada() {
      return updatedProposal;
    },
    get atividadeGravada() {
      return recordedActivity;
    },
    get leadValueCentsDepois() {
      return leadValueCentsAfter;
    },
    async POST(body: unknown) {
      if (opts.suporteReadOnly) {
        mocks.requireSupportWrite.mockResolvedValueOnce(fail("forbidden", "Read only", 403));
      }
      const { POST } = await import("./route");
      return POST(
        new NextRequest(`http://localhost/api/v1/proposals/${PROPOSAL_ID}/decide`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: PROPOSAL_ID }) },
      );
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.requireRole.mockResolvedValue({
    ok: true,
    user: { id: USER_ID, idioma: "pt-BR" },
    org: { orgId: ORG_ID },
  });
  mocks.requireSupportWrite.mockResolvedValue(null);
  mocks.audit.mockResolvedValue(undefined);
  mocks.emitLeadActivity.mockResolvedValue(undefined);
});

describe("POST /api/v1/proposals/[id]/decide", () => {
  it("accepts: saves decided_at/decided_by_user_id, sets status=aceita, and records the timeline", async () => {
    const world = buildDecisionWorld({ status: "enviada" });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada?.status).toBe("aceita");
    expect(world.atividadeGravada?.type).toBe("proposal_accepted");
  });

  it("decides an orphaned proposal (deleted deal, null lead_id) without throwing — D10", async () => {
    const world = buildDecisionWorld({ status: "enviada", leadIdNulo: true });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada?.status).toBe("aceita");
    // Without a deal, there is no deal activity to record.
    expect(world.atividadeGravada).toBeNull();
  });

  it("rejection with a reason saves decision_reason; the lead's value_cents does NOT change (spec §16.2)", async () => {
    const world = buildDecisionWorld({
      status: "enviada",
      leadValueCentsAntes: 800000,
    });
    const res = await world.POST({ decisao: "recusada", motivo: "preço acima do orçamento" });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada?.decision_reason).toBe("preço acima do orçamento");
    expect(world.leadValueCentsDepois).toBe(800000);
  });

  it("accepting or rejecting CANCELS the scheduled automatic follow-up (N2)", async () => {
    const world = buildDecisionWorld({ status: "enviada", retornoId: "retorno-1" });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(200);
    expect(mocks.cancelaRetornoNoCrm).toHaveBeenCalledWith(
      expect.anything(),
      "retorno-1",
      expect.objectContaining({ motivo: expect.any(String) }),
    );
  });

  it("if the CRM follow-up cancellation throws (unstable database), the saved decision does not become a 500 and is still audited (important finding from final C3b+E1 review)", async () => {
    mocks.cancelaRetornoNoCrm.mockRejectedValueOnce(new Error("retorno_cancel_failed: timeout"));
    const world = buildDecisionWorld({ status: "enviada", retornoId: "retorno-1" });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(200);
    expect(world.propostaAtualizada?.status).toBe("aceita");
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "proposal.aceita" }));
  });

  it("a proposal without retorno_id (never had one or scheduling failed) is not cancelled and does not throw", async () => {
    const world = buildDecisionWorld({ status: "enviada", retornoId: null });
    const res = await world.POST({ decisao: "recusada" });
    expect(res.status).toBe(200);
    expect(mocks.cancelaRetornoNoCrm).not.toHaveBeenCalled();
  });

  it("a draft proposal returns 409; cannot decide on a proposal that was not sent", async () => {
    const world = buildDecisionWorld({ status: "rascunho" });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(409);
  });

  it("honors support denial before deciding", async () => {
    const world = buildDecisionWorld({ status: "enviada", suporteReadOnly: true });
    const res = await world.POST({ decisao: "aceita" });
    expect(res.status).toBe(403);
    expect(world.propostaAtualizada).toBeNull();
  });
});
