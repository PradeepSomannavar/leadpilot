// @vitest-environment node









//   lib/schemas/leads.ts:69          currency: z.string().length(3).default("BRL")
//   app/api/v1/leads/_handler.ts:317 currency: input.currency ?? "BRL"
//   components/kanban/NewLeadDialog.tsx:127  currency: "BRL"
//   lib/mcp/tools/leads.ts:191       currency: input.currency ?? "BRL"   ← fixed later, with the euro














import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ error: null }),
  }),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/customer-service/origem", () => ({
  observeServiceOrigin: async () => "humano",
}));

import { createLeadHandler } from "@/app/api/v1/leads/_handler";
import { crmCreateLead } from "@/lib/mcp/tools/leads";
import { createLeadSchema } from "@/lib/schemas/leads";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const PIPELINE = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STAGE = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

function supabaseWith(moedaOfOrg: string | null) {
  const inserted: Record<string, unknown>[] = [];

  const chain = (table: string) => {
    const answer = () => {
      if (table === "crm_stages") {
        return { data: { id: STAGE, pipeline_id: PIPELINE, organization_id: ORG }, error: null };
      }
      if (table === "organizations") {
        return { data: moedaOfOrg === null ? null : { currency: moedaOfOrg }, error: null };
      }

      return { data: null, error: null };
    };

    const q: Record<string, unknown> = {
      select: () => q,
      eq: () => q,
      is: () => q,
      order: () => q,
      limit: () => q,
      maybeSingle: async () => answer(),
      single: async () => ({ data: { ...inserted.at(-1), id: "lead-1" }, error: null }),
      insert: (row: Record<string, unknown>) => {
        inserted.push(row);
        return q;
      },
    };
    return q;
  };

  return {
    cliente: { from: (table: string) => chain(table) } as never,
    inseridos: inserted,
  };
}

const ctx = {
  organization_id: ORG,
  actor: { type: "user" as const, id: "user-1" },
  requestId: "req-1",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createLeadSchema", () => {
  it("leaves the coin ABSENT when no one sent it — without `.default('BRL')`", () => {
    const parsed = createLeadSchema.parse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Lead sem moeda",
    });

    expect(parsed.currency).toBeUndefined();
  });

  it("continues accepting the coin when it COMES into the body", () => {
    const parsed = createLeadSchema.parse({
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Lead com moeda",
      currency: "MXN",
    });

    expect(parsed.currency).toBe("MXN");
  });
});

describe("createLeadHandler — currency", () => {
  it("records the currency that the ORGANIZATION declared when the body does not send any", async () => {
    const { cliente: customer, inseridos: inserted } = supabaseWith("MXN");

    await createLeadHandler(customer, ctx, {
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Lead da loja mexicana",
      tags: [],
      source: "manual",
    });

    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ currency: "MXN" });
  });

  it("the body's currency beats the organization's — API and import contract", async () => {
    const { cliente: customer, inseridos: inserted } = supabaseWith("MXN");

    await createLeadHandler(customer, ctx, {
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Lead com moeda explícita",
      currency: "USD",
      tags: [],
      source: "manual",
    });

    expect(inserted[0]).toMatchObject({ currency: "USD" });
  });

  it("organization without readable line degrades to default without bringing down the creation", async () => {
    const { cliente: customer, inseridos: inserted } = supabaseWith(null);
    const silenced = vi.spyOn(console, "error").mockImplementation(() => {});

    await createLeadHandler(customer, ctx, {
      pipeline_id: PIPELINE,
      stage_id: STAGE,
      title: "Lead sem org legível",
      tags: [],
      source: "manual",
    });

    expect(inserted[0]).toMatchObject({ currency: "BRL" });
    expect(silenced).toHaveBeenCalled();
    silenced.mockRestore();
  });

  it("the agent for the MCP too: without currency in the argument, the organization's currency applies", async () => {


    const { cliente: customer, inseridos: inserted } = supabaseWith("EUR");

    await crmCreateLead.handler(
      { pipeline_id: PIPELINE, stage_id: STAGE, title: "Negócio aberto pelo agente" },
      { supabase: customer, organizationId: ORG, actor: { type: "user", id: "user-1" }, requestId: "req-1" } as never,
    );

    expect(inserted[0]).toMatchObject({ currency: "EUR" });
  });
});
