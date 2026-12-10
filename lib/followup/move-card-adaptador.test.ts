import { beforeEach, describe, expect, it, vi } from "vitest";

const { moveLeadHandler } = vi.hoisted(() => ({ moveLeadHandler: vi.fn(async (..._a: unknown[]) => ({})) }));
vi.mock("@/app/api/v1/leads/_handler", () => ({ moveLeadHandler }));

import { createSupabaseReactivityClient } from "./reactivity";

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const STAGE_BUDGET = "44444444-4444-4444-8444-444444444444";
const STAGE_NEGOTIATION = "55555555-5555-4555-8555-555555555555";

type Row = Record<string, unknown>;

const DEALS: Row[] = [


  { id: "lead-outro-funil", organization_id: ORG, contact_id: CONTACT, stage_id: "etapa-de-outro-funil", status: "open", created_at: "2026-11-04T12:00:00Z" },

  { id: "lead-ganho", organization_id: ORG, contact_id: CONTACT, stage_id: STAGE_BUDGET, status: "won", created_at: "2026-11-03T12:00:00Z" },
  { id: "lead-na-etapa", organization_id: ORG, contact_id: CONTACT, stage_id: STAGE_BUDGET, status: "open", created_at: "2026-11-01T12:00:00Z" },
  { id: "lead-na-etapa-mais-novo", organization_id: ORG, contact_id: CONTACT, stage_id: STAGE_BUDGET, status: "open", created_at: "2026-11-02T12:00:00Z" },

  { id: "lead-de-outra-org", organization_id: OTHER_ORG, contact_id: CONTACT, stage_id: STAGE_BUDGET, status: "open", created_at: "2026-11-05T12:00:00Z" },
];

function customer(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let orderLocal: string | null = null;
      let descending = false;
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => (filters.push([column, value]), q),
        order: (columnLocal: string, options?: { ascending?: boolean }) => {
          orderLocal = columnLocal;
          descending = options?.ascending === false;
          return q;
        },
        limit: () => q,
        maybeSingle: async () => {
          const rows = (tables[table] ?? []).filter((l) => filters.every(([c, v]) => l[c] === v));
          if (orderLocal) {
            rows.sort((a, b) => {
              const va = String(a[orderLocal!] ?? "");
              const vb = String(b[orderLocal!] ?? "");
              return descending ? vb.localeCompare(va) : va.localeCompare(vb);
            });
          }
          return { data: rows[0] ?? null, error: null };
        },
      };
      return q;
    },
  } as never;
}

function writer(tablesLocal: Record<string, Row[]>) {
  return createSupabaseReactivityClient(customer(tablesLocal) as never).moverCardAoResponder!;
}

function move(tablesLocal2: Record<string, Row[]>) {
  return writer(tablesLocal2)({
    organization_id: ORG,
    enrollment_id: "enr-1",
    contact_id: CONTACT,
    etapa_de_origem: STAGE_BUDGET,
    etapa_de_destino: STAGE_NEGOTIATION,
  });
}

beforeEach(() => moveLeadHandler.mockClear());

describe("who moves when customers reply (#3974)", () => {
  it("moves OPEN card at trigger stage, not newer cards elsewhere", async () => {
    const result = await move({ crm_leads: DEALS });

    expect(result).toEqual({ ok: true });
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
    expect(moveLeadHandler.mock.calls[0]!.slice(2)).toEqual([
      "lead-na-etapa-mais-novo",
      { to_stage_id: STAGE_NEGOTIATION },
    ]);
  });

  it("actor followup:<id> preserves enrollment during stage exit", async () => {
    await move({ crm_leads: DEALS });

    const ctx = moveLeadHandler.mock.calls[0]![1] as { organization_id: string; actor: { type: string; id: string } };
    expect(ctx.organization_id).toBe(ORG);
    expect(ctx.actor).toEqual({ type: "webhook_source", id: "followup:enr-1" });
  });

  it("cross-organization deals at same stage remain untouched", async () => {
    const onlyOfOtherOrg = DEALS.filter((l) => l.organization_id === OTHER_ORG);

    const resultLocal = await move({ crm_leads: onlyOfOtherOrg });

    expect(resultLocal).toEqual({ ok: false, motivo: "sem_negocio_na_etapa" });
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });

  it("replies never reopen closed deals", async () => {
    const onlyClosed = DEALS.filter((l) => l.id === "lead-ganho");

    const resultLocal2 = await move({ crm_leads: onlyClosed });

    expect(resultLocal2).toEqual({ ok: false, motivo: "sem_negocio_na_etapa" });
    expect(moveLeadHandler).not.toHaveBeenCalled();
  });

  it("archived/deleted-stage rejection becomes readable reason, not exception", async () => {
    moveLeadHandler.mockRejectedValueOnce(new Error("Etapa não encontrada nesta organização"));

    const resultLocal3 = await move({ crm_leads: DEALS });

    expect(resultLocal3).toEqual({ ok: false, motivo: "recusado", erro: "Etapa não encontrada nesta organização" });
  });

  it("repeated replies cannot move the same card twice", async () => {
    const tablesLocal3 = {
      crm_leads: DEALS.filter((l) => l.id === "lead-na-etapa").map((l) => ({ ...l })),
    };
    moveLeadHandler.mockImplementationOnce(async (...args: unknown[]) => {
      const leadId = String(args[2]);
      const row = tablesLocal3.crm_leads.find((l) => l.id === leadId);
      if (row) row.stage_id = STAGE_NEGOTIATION;
      return {};
    });

    const first = await move(tablesLocal3);
    const second = await move(tablesLocal3);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: false, motivo: "sem_negocio_na_etapa" });
    expect(moveLeadHandler).toHaveBeenCalledTimes(1);
  });
});
