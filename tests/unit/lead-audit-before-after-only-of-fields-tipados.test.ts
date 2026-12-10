import { beforeEach, describe, expect, it, vi } from "vitest";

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
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: vi.fn(() => ({
    rpc: vi.fn(() => Promise.resolve({ error: null })),
  })),
}));

import { audit } from "@/lib/audit";
import { updateLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";


const BEFORE = {
  id: LEAD,
  organization_id: ORG,
  contact_id: null,
  title: "Carlos — Clínica Vida Odonto",
  description: "Pediu orçamento pelo WhatsApp",
  value_cents: 1000,
  currency: "BRL",
  expected_close_date: "2026-11-30",
  owner_user_id: null,
  owner_agent_id: null,
  tags: ["vip"],
  custom_fields: { cpf: "123.456.789-00" },
  updated_at: "2026-09-15T12:00:00.000Z",
};

const PATCH_FULL = {
  value_cents: 2500,
  currency: "USD",
  expected_close_date: "2027-01-15",
  title: "Outro título — aqui não tem cliente nenhum",
  description: "Texto novo digitado por alguém",
  custom_fields: { cpf: "999.888.777-66" },
};


function databaseFalse() {
  const database: Record<string, unknown> = { ...BEFORE };

  const from = (table: string) => {
    if (table !== "crm_leads") throw new Error(`tabela inesperada: ${table}`);
    return {
      select: () => {
        const reading: Record<string, unknown> = {};
        reading.eq = () => reading;
        reading.maybeSingle = async () => ({ data: { ...database }, error: null });
        return reading;
      },
      update: (values: Record<string, unknown>) => {
        const write: Record<string, unknown> = {};
        write.eq = () => write;
        write.select = () => write;
        write.maybeSingle = async () => {
          Object.assign(database, values);
          return { data: { ...database }, error: null };
        };
        return write;
      },
    };
  };

  return {
    from,
    rpc: () => ({
      then: (fn: (r: { error: null }) => void) => Promise.resolve(fn({ error: null })),
    }),
  };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1755",
  idioma: "en",
};

function callLeadUpdated(): { metadata: Record<string, unknown> } {
  const calls = vi.mocked(audit).mock.calls.filter(([entry]) => entry.action === "lead.updated");
  expect(calls.length, "o handler não gravou lead.updated (controle)").toBe(1);
  return { metadata: calls[0]![0].metadata ?? {} };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the before-and-after the lead.updated audit keeps", () => {
  it("loads the pair before/after the typed fields that changed", async () => {
    await updateLeadHandler(databaseFalse() as never, ctx, LEAD, PATCH_FULL);

    const { metadata } = callLeadUpdated();
    const values = metadata.valores as Record<string, { antes: unknown; depois: unknown }>;

    expect(values).toEqual({
      value_cents: { antes: 1000, depois: 2500 },
      currency: { antes: "BRL", depois: "USD" },
      expected_close_date: { antes: "2026-11-30", depois: "2027-01-15" },
    });

    expect(metadata.fields).toEqual(
      expect.arrayContaining([
        "value_cents",
        "currency",
        "expected_close_date",
        "title",
        "description",
        "custom_fields",
      ]),
    );

    expect(values).not.toHaveProperty("owner_user_id");
    expect(values).not.toHaveProperty("owner_agent_id");
  });

  it("does not let PII leak to the audit", async () => {
    await updateLeadHandler(databaseFalse() as never, ctx, LEAD, PATCH_FULL);

    const { metadata } = callLeadUpdated();
    const everything = JSON.stringify(metadata);



    expect(everything).toContain("value_cents");



    expect(everything).not.toContain("Carlos");
    expect(everything).not.toContain("Outro título");
    expect(everything).not.toContain("Pediu orçamento");
    expect(everything).not.toContain("123.456.789-00");
    expect(everything).not.toContain("999.888.777-66");
    expect(everything).not.toContain("vip");

    const values = metadata.valores as Record<string, unknown>;
    for (const columnOfText of ["title", "description", "tags", "custom_fields"]) {
      expect(values, `a coluna de texto "${columnOfText}" entrou no par antes/depois`).not.toHaveProperty(
        columnOfText,
      );
    }
  });

  it("text-only editing doesn't win any favors", async () => {
    await updateLeadHandler(databaseFalse() as never, ctx, LEAD, {
      title: "Título novo sem nada tipado junto",
    });

    const { metadata } = callLeadUpdated();
    expect(metadata.fields).toEqual(["title"]);
    expect(metadata).not.toHaveProperty("valores");
  });
});
