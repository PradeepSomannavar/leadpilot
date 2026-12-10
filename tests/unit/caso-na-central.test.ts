import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

import { createAdminClient } from "@/lib/supabase/admin";
import { caseInCentralHandler } from "@/lib/escalation/case-in-notification-center.handler";
import { getRegisteredHandlers } from "@/lib/event-log/dispatcher";
import { ensureHandlersRegistered } from "@/lib/event-log/register-handlers";
import type { EventRow } from "@/lib/event-log/dispatcher";

const ORG = "11111111-1111-4111-8111-111111111111";
const CASE = "22222222-2222-4222-8222-222222222222";
const TITULO_DO_CASE = "Cliente pergunta a transportadora do pedido";

let inserted: Record<string, unknown>[] = [];
let updated: Record<string, unknown>[] = [];

let filters: [string, string, unknown][] = [];

function database(t: {
  status?: string | null;
  erroNoCaso?: boolean;
  jaAberto?: boolean;
  abertosParaFechar?: number;
}) {
  inserted = [];
  updated = [];
  filters = [];
  return {
    from(table: string) {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          filters.push([table, column, value]);
          return q;
        },
        in: () => q,
        limit: () => q,
        maybeSingle: async () => {
          if (table === "agent_cases") {
            return t.erroNoCaso
              ? { data: null, error: { message: "PostgREST fora" } }
              : { data: t.status ? { status: t.status, title: TITULO_DO_CASE } : null, error: null };
          }
          return { data: table === "organizations" ? { locale: "es" } : null, error: null };
        },
        insert: async (v: Record<string, unknown>) => {
          inserted.push(v);
          return { error: null };
        },
        update: (v: Record<string, unknown>) => {
          updated.push(v);
          const u: Record<string, unknown> = {
            eq: (column: string, value: unknown) => {
              filters.push([table, column, value]);
              return u;
            },
            in: () => u,
            select: async () => ({
              data: Array.from({ length: t.abertosParaFechar ?? 0 }, (_, i) => ({ id: `i${i}` })),
              error: null,
            }),
          };
          return u;
        },
        then: (ok: (r: unknown) => unknown) => ok({ data: t.jaAberto ? [{ id: "x" }] : [], error: null }),
      };
      return q;
    },
  };
}

const event = (event_type: string): EventRow => ({
  id: "evt",
  organization_id: ORG,
  event_type,
  entity_kind: "agent_case",
  entity_id: CASE,
  payload: { case_id: CASE },
  metadata: {},
  consumed_by: [],
  attempts: 0,
  created_at: new Date().toISOString(),
});

beforeEach(() => vi.mocked(createAdminClient).mockReset());

describe("open case → notice at the Center", () => {
  it("listens for opening and closing, and is registered in the drain", () => {
    expect(caseInCentralHandler.events).toEqual(["ai.case_opened", "ai.case_closed"]);
    ensureHandlersRegistered();
    expect(getRegisteredHandlers().map((h) => h.key)).toContain("escalacao.caso-na-central");
  });

  it("case waiting for person: generic warning in the organization's language, pointing to the case", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ status: "awaiting_human" }) as never);
    const r = await caseInCentralHandler.handle(event("ai.case_opened"));
    expect(r.status).toBe("ok");
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      organization_id: ORG,
      kind: "other",
      severity: "warn",
      title: "The AI asked the team for help",
      body: "Open the case to reply. The AI keeps assisting the client in the meantime.",
      ref_kind: "agent_case",
      ref_id: CASE,
    });


    expect(JSON.stringify(inserted[0])).not.toContain(TITULO_DO_CASE);

    expect(filters).toContainEqual(["agent_cases", "organization_id", ORG]);
  });

  it("if waiting for the CUSTOMER to ask nothing from the team: nothing comes in", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ status: "awaiting_lead" }) as never);
    expect((await caseInCentralHandler.handle(event("ai.case_opened"))).detail).toBe("caso_nao_espera_pessoa");
    expect(inserted).toHaveLength(0);
  });

  it("case that closed before the drain (even passed on): nothing enters", async () => {
    for (const status of ["resolved", "escalated", "cancelled"]) {
      vi.mocked(createAdminClient).mockReturnValue(database({ status }) as never);
      expect((await caseInCentralHandler.handle(event("ai.case_opened"))).detail, status).toBe(
        "caso_nao_espera_pessoa",
      );
      expect(inserted, status).toHaveLength(0);
    }
  });

  it("reprocessing the event does not stack a second warning", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ status: "awaiting_human", jaAberto: true }) as never);
    expect((await caseInCentralHandler.handle(event("ai.case_opened"))).detail).toBe("aviso_ja_aberto");
    expect(inserted).toHaveLength(0);
  });

  it("reading the case that fails, try again later, without opening anything", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ erroNoCaso: true }) as never);
    const r = await caseInCentralHandler.handle(event("ai.case_opened"));
    expect(r.status).toBe("retry");
    expect(r.retry_at).toBeDefined();
    expect(inserted).toHaveLength(0);
  });

  it("closed case: the warning comes from the bell, only when organizing the event", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ abertosParaFechar: 1 }) as never);
    const r = await caseInCentralHandler.handle(event("ai.case_closed"));
    expect(r.detail).toBe("aviso_resolvido");
    expect(updated[0]).toMatchObject({ status: "resolved" });
    expect(filters).toContainEqual(["agent_inbox_items", "organization_id", ORG]);
    expect(filters).toContainEqual(["agent_inbox_items", "ref_id", CASE]);
  });

  it("case closed without open notice (someone already resolved it on the bell): nothing to do", async () => {
    vi.mocked(createAdminClient).mockReturnValue(database({ abertosParaFechar: 0 }) as never);
    const r = await caseInCentralHandler.handle(event("ai.case_closed"));
    expect(r).toMatchObject({ status: "skipped", detail: "sem_aviso_aberto" });
  });
});
