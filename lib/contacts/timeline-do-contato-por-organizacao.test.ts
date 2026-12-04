import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { GET } from "@/app/api/v1/contacts/[id]/timeline/route";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(async () => ({ idioma: "pt-BR" })) }));
vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async () => new Map<string, string>()),
}));

type Row = Record<string, unknown>;

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CONTACT = "33333333-3333-4333-8333-333333333333";
const OTHER_CONTACT = "44444444-4444-4444-8444-444444444444";
const DEAL = "11111111-1111-4111-8111-111111111111";
const DEAL_SIBLING = "22222222-2222-4222-8222-222222222222";

function activity(id: string, performedAt: string, extra: Row = {}): Row {
  return {
    id,
    organization_id: ORG,
    lead_id: null,
    contact_id: CONTACT,
    type: "nota",
    payload: {},
    performed_at: performedAt,
    actor_agent_id: null,
    performed_by_user_id: null,
    ...extra,
  };
}

const DIRECT = activity("00000000-0000-4000-8000-000000000001", "2026-11-09T10:00:00.000+00:00");
const OF_DEAL = activity("00000000-0000-4000-8000-000000000002", "2026-11-09T11:00:00.000+00:00", {
  contact_id: null,
  lead_id: DEAL,
});
const OF_OTHER_COMPANY = activity(
  "00000000-0000-4000-8000-000000000003",
  "2026-11-09T12:00:00.000+00:00",
  { organization_id: OTHER_ORG },
);
const OF_OTHER_CONTACT = activity(
  "00000000-0000-4000-8000-000000000004",
  "2026-11-09T13:00:00.000+00:00",
  { contact_id: OTHER_CONTACT },
);
const OF_SIBLING = activity("00000000-0000-4000-8000-000000000005", "2026-11-09T14:00:00.000+00:00", {
  contact_id: null,
  lead_id: DEAL_SIBLING,
});

type Predicate = (row: Row) => boolean;

class QueryFake implements PromiseLike<{ data: Row[]; error: null }> {
  private readonly filtros: Predicate[] = [];
  private readonly registro: Array<Record<string, unknown>>;
  private limite = Number.POSITIVE_INFINITY;

  constructor(
    private readonly linhas: Row[],
    record: Array<Record<string, unknown>>,
  ) {
    this.registro = record;
  }

  select(): this {
    return this;
  }
  order(): this {
    return this;
  }
  limit(quantity: number): this {
    this.limite = quantity;
    return this;
  }
  eq(column: string, value: unknown): this {
    this.registro.push({ tipo: "eq", coluna: column, valor: value });
    this.filtros.push((rowLocal) => String(rowLocal[column]) === String(value));
    return this;
  }
  in(columnLocal: string, values: readonly unknown[]): this {
    this.registro.push({ tipo: "in", coluna: columnLocal, valores: values });
    const set = new Set(values.map(String));
    this.filtros.push((rowLocal2) => set.has(String(rowLocal2[columnLocal])));
    return this;
  }
  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    const matchedItems = this.linhas.filter((rowLocal3) => this.filtros.every((p) => p(rowLocal3)));
    return { data: matchedItems[0] ?? null, error: null };
  }
  or(expression: string): this {
    throw new Error(`or() inesperado neste teste: ${expression}`);
  }

  then<T1 = { data: Row[]; error: null }, T2 = never>(
    onComplete?: ((v: { data: Row[]; error: null }) => T1 | PromiseLike<T1>) | null,
    onFail?: ((r: T2) => unknown) | null,
  ): PromiseLike<T1 | T2> {
    const matchedItemsLocal = this.linhas
      .filter((rowLocal4) => this.filtros.every((predicate) => predicate(rowLocal4)))
      .sort((a, b) => (String(a["performed_at"]) < String(b["performed_at"]) ? 1 : -1));
    const result = { data: matchedItemsLocal.slice(0, this.limite), error: null as null };
    return Promise.resolve(result).then(onComplete, onFail) as PromiseLike<T1 | T2>;
  }
}

function databaseFake(activities: Row[]) {
  const recordOfActivity: Array<Record<string, unknown>> = [];
  const customer = {
    auth: { getUser: async () => ({ data: { user: { id: "usuario-da-sessao" } }, error: null }) },
    from: (table: string) => {
      if (table === "contacts") {
        return new QueryFake(
          [{ id: CONTACT, organization_id: ORG }],
          recordOfActivity,
        );
      }
      if (table === "crm_leads") {
        return new QueryFake(
          [{ id: DEAL, contact_id: CONTACT }],
          recordOfActivity,
        );
      }
      if (table === "crm_lead_activities") {
        return new QueryFake(activities, recordOfActivity);
      }
      return new QueryFake([], recordOfActivity);
    },
  };
  return { cliente: customer, registroDaAtividade: recordOfActivity };
}

async function requestTimeline(database: ReturnType<typeof databaseFake>) {
  vi.mocked(createClient).mockResolvedValue(database.cliente as never);
  const response = await GET(
    new NextRequest(`http://x/api/v1/contacts/${CONTACT}/timeline`),
    { params: Promise.resolve({ id: CONTACT }) },
  );
  return { status: response.status, corpo: (await response.json()) as { data: Row[] } };
}

beforeEach(() => {
  vi.mocked(createClient).mockReset();
});

describe("CONTACT timeline never mixes companies (#4324)", () => {
  it("The activity query identifies its company", async () => {
    const databaseLocal = databaseFake([DIRECT, OF_DEAL]);
    const { status } = await requestTimeline(databaseLocal);

    expect(status).toBe(200);
    const ofActivity = databaseLocal.registroDaAtividade.filter(
      (r) => r["tipo"] === "eq" && r["coluna"] === "organization_id",
    );
    expect(ofActivity).toEqual([
      { tipo: "eq", coluna: "organization_id", valor: ORG },
      { tipo: "eq", coluna: "organization_id", valor: ORG },
    ]);
  });

  it("ANOTHER company's activity with the same contact_id is excluded", async () => {
    const databaseLocal2 = databaseFake([DIRECT, OF_OTHER_COMPANY]);
    const { corpo: body } = await requestTimeline(databaseLocal2);

    expect(body.data.map((l) => l.id)).toEqual([DIRECT.id]);
    expect(body.data.map((l) => l.id)).not.toContain(OF_OTHER_COMPANY.id);
  });

  it("Another contact's activity and the sibling deal's activity are also excluded", async () => {
    const databaseLocal3 = databaseFake([DIRECT, OF_DEAL, OF_OTHER_CONTACT, OF_SIBLING]);
    const { corpo: bodyLocal } = await requestTimeline(databaseLocal3);

    expect(bodyLocal.data.map((l) => l.id)).toEqual([OF_DEAL.id, DIRECT.id]);
  });
});
