import { beforeEach, describe, expect, it, vi } from "vitest";

import { emitLeadActivity } from "@/lib/leads/activity-emitter";

vi.mock("@/lib/audit", () => ({
  audit: vi.fn(async () => undefined),
  isServiceRoleConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/leads/activity-emitter", () => ({
  emitLeadActivity: vi.fn(),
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

import { updateLeadHandler } from "@/app/api/v1/leads/_handler";
import type { HandlerCtx } from "@/lib/api/handlers/types";

const ORG = "22222222-2222-4222-8222-222222222222";
const LEAD = "33333333-3333-4333-8333-333333333333";

const LOADED = "2026-09-15T12:00:00.000Z";

const AFTER_OF_EDIT = "2026-09-15T12:00:01.000Z";

const AFTER_OF_ACTIVITY = "2026-09-15T12:00:01.500Z";


function databaseFalse() {
  const database = { updatedAt: LOADED, title: "Antes" };
  vi.mocked(emitLeadActivity).mockImplementation(async () => {
    database.updatedAt = AFTER_OF_ACTIVITY;
    return { ok: true } as never;
  });

  const lead = () => ({
    id: LEAD,
    organization_id: ORG,
    contact_id: null,
    title: database.title,
    tags: [],
    custom_fields: {},
    updated_at: database.updatedAt,
  });

  const from = (table: string) => {
    if (table !== "crm_leads") throw new Error(`tabela inesperada: ${table}`);
    return {
      select: () => {
        const reading: Record<string, unknown> = {};
        reading.eq = () => reading;
        reading.maybeSingle = async () => ({ data: lead(), error: null });
        return reading;
      },
      update: (values: { title?: string }) => {
        const write: Record<string, unknown> = {};
        write.eq = () => write;
        write.select = () => write;
        write.maybeSingle = async () => {
          if (values.title !== undefined) database.title = values.title;
          database.updatedAt = AFTER_OF_EDIT;
          return { data: lead(), error: null };
        };
        return write;
      },
    };
  };

  return {
    from,
    rpc: () => ({ then: (fn: (r: { error: null }) => void) => Promise.resolve(fn({ error: null })) }),
  };
}

const ctx: HandlerCtx = {
  organization_id: ORG,
  actor: { type: "user", id: "11111111-1111-4111-8111-111111111111" },
  requestId: "req-1",
  idioma: "en",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("updateLeadHandler", () => {
  it("returns the updated_at FINAL, after the activity that the edition itself records", async () => {
    const returned = (await updateLeadHandler(databaseFalse() as never, ctx, LEAD, {
      title: "Depois",
    })) as { title: string; updated_at: string };


    expect(vi.mocked(emitLeadActivity)).toHaveBeenCalledTimes(1);
    expect(returned.title).toBe("Depois");
    expect(returned.updated_at).toBe(AFTER_OF_ACTIVITY);
  });
});
