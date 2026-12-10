import { beforeEach, describe, expect, it, vi } from "vitest";

import { audit } from "@/lib/audit";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(async () => ({ ok: true })),
  stageChangeReason: () => "movido",
}));
vi.mock("@/lib/leads/activity-write-failure", () => ({
  recordActivityFailure: vi.fn(async () => undefined),
}));
vi.mock("@/lib/customer-service/source", () => ({
  observeServiceOrigin: vi.fn(async () => null),
}));


const database = vi.hoisted(() => ({
  customFields: {} as Record<string, unknown>,

  updates: [] as Record<string, unknown>[],

  anotacoes: [] as { p_org: string; p_lead: string; p_campos: Record<string, unknown> }[],
  falhaNoRpc: null as string | null,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    rpc: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name !== "fn_lead_anotar_campos") return { data: null, error: null };
      const a = args as { p_org: string; p_lead: string; p_campos: Record<string, unknown> };
      database.anotacoes.push(a);
      if (database.falhaNoRpc) return { data: null, error: { message: database.falhaNoRpc } };

      database.customFields = { ...database.customFields, ...a.p_campos };
      return { data: { ...database.customFields }, error: null };
    }),
  })),
}));

import { updateLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";
import { ApiError } from "@/lib/api/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en",
};

function customerOfSession(barrier?: { esperar: () => Promise<void> }) {
  const lead = (customFields: Record<string, unknown>) => ({
    id: LEAD,
    organization_id: ORG,
    contact_id: null,
    title: "Carlos — Clínica",
    tags: [],
    custom_fields: customFields,
    updated_at: "2026-09-30T12:00:00.000Z",
  });
  let firstReadings = 0;

  return {
    from(table: string) {
      if (table !== "crm_leads") throw new Error(`tabela inesperada: ${table}`);
      return {
        select: () => {
          const snapshot = structuredClone(database.customFields);
          const reading: Record<string, unknown> = {};
          reading.eq = () => reading;
          reading.maybeSingle = async () => {
            if (barrier && firstReadings < 2) {
              firstReadings += 1;
              await barrier.esperar();
              return { data: lead(snapshot), error: null };
            }
            return { data: lead(structuredClone(database.customFields)), error: null };
          };
          return reading;
        },
        update: (values: Record<string, unknown>) => {
          database.updates.push(values);


          if ("custom_fields" in values) {
            database.customFields = values.custom_fields as Record<string, unknown>;
          }
          const write: Record<string, unknown> = {};
          write.eq = () => write;
          write.select = () => write;
          write.maybeSingle = async () => ({
            data: lead(structuredClone(database.customFields)),
            error: null,
          });
          return write;
        },
      };
    },
    rpc: () => ({ then: (fn: (r: { error: null }) => void) => Promise.resolve(fn({ error: null })) }),
  };
}


function barrierOfTwo() {
  let arrived = 0;
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  return {
    esperar: () => {
      arrived += 1;
      if (arrived === 2) release();
      return open;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  database.customFields = {};
  database.updates = [];
  database.anotacoes = [];
  database.falhaNoRpc = null;
});

describe("updateLeadHandler — custom_fields", () => {
  it("two simultaneous notes with different keys are TWO", async () => {
    const barrier = barrierOfTwo();
    const session = customerOfSession(barrier);

    await Promise.all([
      updateLeadHandler(session as never, ctx, LEAD, { custom_fields: { orcamento: "5000" } }),
      updateLeadHandler(session as never, ctx, LEAD, { custom_fields: { prazo: "30 days" } }),
    ]);

    expect(database.customFields).toEqual({ orcamento: "5000", prazo: "30 days" });
  });

  it("the body of the update NEVER loads custom_fields — the bank is the one who writes the column", async () => {
    await updateLeadHandler(customerOfSession() as never, ctx, LEAD, {
      title: "Novo título",
      custom_fields: { orcamento: "5000" },
    });

    expect(database.updates).toHaveLength(1);
    expect(database.updates[0]).not.toHaveProperty("custom_fields");
    expect(database.updates[0]).toHaveProperty("title", "Novo título");
  });

  it("RPC organization and lead comes from context and route, not body", async () => {
    await updateLeadHandler(customerOfSession() as never, ctx, LEAD, {
      custom_fields: { orcamento: "5000" },
    });

    expect(database.anotacoes).toEqual([
      { p_org: ORG, p_lead: LEAD, p_campos: { orcamento: "5000" } },
    ]);
  });

  it("without custom_fields in the request, RPC is not called", async () => {
    await updateLeadHandler(customerOfSession() as never, ctx, LEAD, { title: "Só o título" });

    expect(database.anotacoes).toHaveLength(0);
  });

  it("the response returns what EXISTS in the database, including the neighbor's key", async () => {
    database.customFields = { do_vizinho: "sim" };

    const returned = (await updateLeadHandler(customerOfSession() as never, ctx, LEAD, {
      custom_fields: { meu: "campo" },
    })) as { custom_fields: Record<string, unknown> };

    expect(returned.custom_fields).toEqual({ do_vizinho: "sim", meu: "campo" });
  });

  it("RPC failure becomes 500, not success with lost data", async () => {
    database.falhaNoRpc = "boom";

    await expect(
      updateLeadHandler(customerOfSession() as never, ctx, LEAD, { custom_fields: { a: "1" } }),
    ).rejects.toMatchObject({ status: 500 });
    await expect(
      updateLeadHandler(customerOfSession() as never, ctx, LEAD, { custom_fields: { a: "1" } }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  describe("the audit continues naming the field, and only when it has changed", () => {
    const fieldsAuditados = () => {
      const call = vi.mocked(audit).mock.calls.at(-1)?.[0] as
        | { metadata?: { fields?: string[] } }
        | undefined;
      return call?.metadata?.fields ?? [];
    };

    it("annotating a new field appears as custom_fields", async () => {
      await updateLeadHandler(customerOfSession() as never, ctx, LEAD, {
        custom_fields: { orcamento: "5000" },
      });

      expect(fieldsAuditados()).toContain("custom_fields");
    });

    it("sending the same value that already exists is NOT a change", async () => {
      database.customFields = { orcamento: "5000" };

      await updateLeadHandler(customerOfSession() as never, ctx, LEAD, {
        custom_fields: { orcamento: "5000" },
      });

      expect(fieldsAuditados()).not.toContain("custom_fields");
    });

    it("an empty object is not a change", async () => {
      await updateLeadHandler(customerOfSession() as never, ctx, LEAD, { custom_fields: {} });

      expect(fieldsAuditados()).not.toContain("custom_fields");
    });
  });
});
