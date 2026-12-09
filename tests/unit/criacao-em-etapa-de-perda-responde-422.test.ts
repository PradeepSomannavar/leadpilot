// @vitest-environment node



























import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ error: null }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/customer-service/origem", () => ({ observeServiceOrigin: async () => "humano" }));

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { lossReasonRejection } from "@/lib/leads/motivo-da-perda";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE_LOSS = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const LEAD_NEW = "ffffffff-ffff-4fff-8fff-ffffffffffff";

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "user-1" },
  requestId: "req-1",
  idioma: "en" as const,
};

const payload = {
  pipeline_id: PIPELINE,
  stage_id: STAGE_LOSS,
  title: "Negócio criado na etapa de perda",
  tags: [],
  source: "manual",
};


type RefusalDatabase = { code: string; message: string };

function supabaseThatRefusalInInsert(refusal: RefusalDatabase | null) {
  const inserted: Record<string, unknown>[] = [];

  const from = (table: string) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    for (const name of ["select", "eq", "neq", "is", "order", "limit"]) q[name] = chain;
    q.insert = (row: Record<string, unknown>) => {
      inserted.push(row);
      return q;
    };
    q.maybeSingle = async () => {
      if (table === "crm_stages") {
        return {
          data: { id: STAGE_LOSS, pipeline_id: PIPELINE, organization_id: ORG, is_lost: true },
          error: null,
        };
      }
      if (table === "crm_pipelines") return { data: { settings: null }, error: null };
      if (table === "organizations") return { data: { currency: "BRL" }, error: null };

      return { data: null, error: null };
    };
    q.single = async () =>
      refusal
        ? { data: null, error: refusal }
        : { data: { ...inserted.at(-1), id: LEAD_NEW }, error: null };
    q.then = (ok: (v: { data: null; error: null }) => void) => ok({ data: null, error: null });
    return q;
  };

  return { cliente: { from } as never, inseridos: inserted };
}


const MESSAGE_TRADUZIDA = lossReasonRejection("en").mensagem;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createLeadHandler — spawn in a loss stage for no reason (#2743)", () => {
  it("the `22023` trigger arrives as 422 lost_reason_required with the translated message", async () => {
    const { cliente: customer, inseridos: inserted } = supabaseThatRefusalInInsert({
      code: "22023",
      message: "lost_reason_required",
    });

    const error = await createLeadHandler(customer, ctx, payload).catch((e: unknown) => e);

    expect(error).toMatchObject({
      name: "ApiError",
      status: 422,
      code: "lost_reason_required",
    });

    expect((error as Error).message).toBe(MESSAGE_TRADUZIDA);

    expect((error as { status: number }).status).not.toBe(500);

    expect(inserted).toHaveLength(1);
  });

  it("CHECK `crm_leads_lost_reason_required` (`23514`) arrives as the SAME 422", async () => {
    const { cliente: customer } = supabaseThatRefusalInInsert({
      code: "23514",
      message:
        'new row for relation "crm_leads" violates check constraint "crm_leads_lost_reason_required"',
    });

    const error = await createLeadHandler(customer, ctx, payload).catch((e: unknown) => e);

    expect(error).toMatchObject({
      name: "ApiError",
      status: 422,
      code: "lost_reason_required",
    });
    expect((error as Error).message).toBe(MESSAGE_TRADUZIDA);
  });

  it("a bank error that is NOT of this class remains 500 internal_error", async () => {
    const { cliente: customer } = supabaseThatRefusalInInsert({
      code: "57014",
      message: "canceling statement due to statement timeout",
    });

    const error = await createLeadHandler(customer, ctx, payload).catch((e: unknown) => e);

    expect(error).toMatchObject({
      name: "ApiError",
      status: 500,
      code: "internal_error",
    });
  });

  it("without refusal on INSERT, creation passes as before", async () => {
    const { cliente: customer, inseridos: inserted } = supabaseThatRefusalInInsert(null);

    const lead = await createLeadHandler(customer, ctx, payload);

    expect(lead).toMatchObject({ id: LEAD_NEW });
    expect(inserted).toHaveLength(1);
  });
});
