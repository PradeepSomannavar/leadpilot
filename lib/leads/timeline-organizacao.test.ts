import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { encodeCursor } from "@/lib/leads/timeline-query";
import { GET } from "@/app/api/v1/leads/[id]/timeline/route";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn(async () => ({ idioma: "pt-BR" })) }));
vi.mock("@/lib/users/nome-do-atendente", () => ({
  nomesDosAtendentes: vi.fn(async () => new Map<string, string>()),
}));

type Row = Record<string, unknown>;
type Predicate = (row: Row) => boolean;

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const LEAD = "11111111-1111-4111-8111-111111111111";
const SIBLING = "22222222-2222-4222-8222-222222222222";
const CONTACT = "33333333-3333-4333-8333-333333333333";

function separateInTop(expr: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const character of expr) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  if (current.trim() !== "") parts.push(current);
  return parts;
}

function parse(expr: string): Predicate {
  const e = expr.trim();
  if (e.startsWith("and(") && e.endsWith(")")) {
    const parts = separateInTop(e.slice(4, -1)).map(parse);
    return (row) => parts.every((p) => p(row));
  }
  if (e.startsWith("or(") && e.endsWith(")")) {
    const parts = separateInTop(e.slice(3, -1)).map(parse);
    return (row) => parts.some((p) => p(row));
  }
  const first = e.indexOf(".");
  const second = e.indexOf(".", first + 1);
  if (first < 0 || second < 0) throw new Error(`condição que o duble não entende: ${e}`);
  const column = e.slice(0, first);
  const operator = e.slice(first + 1, second);
  const value = e.slice(second + 1);
  return (row) => {
    const current = row[column];
    if (operator === "eq") return String(current) === value;
    if (operator === "is" && value === "null") return current === null || current === undefined;
    if (operator === "lt") return current !== null && current !== undefined && String(current) < value;
    throw new Error(`operador que o duble não entende: ${operator}`);
  };
}

function parseListOr(expr: string): Predicate {
  const parts = separateInTop(expr.trim()).map(parse);
  return (row) => parts.some((p) => p(row));
}

class QueryFake implements PromiseLike<{ data: Row[]; error: null }> {
  private readonly filtros: Predicate[] = [];
  private readonly ordem: Array<{ coluna: string; asc: boolean }> = [];
  private limite = Number.POSITIVE_INFINITY;

  constructor(
    private readonly linhas: Row[],
    private readonly registro: string[],
    private readonly limites: number[],
  ) {}

  select(): this {
    return this;
  }
  order(column: string, options?: { ascending?: boolean }): this {
    this.ordem.push({ coluna: column, asc: options?.ascending !== false });
    return this;
  }
  limit(quantity: number): this {
    this.limite = quantity;
    this.limites.push(quantity);
    return this;
  }
  eq(column: string, value: unknown): this {
    this.registro.push(`${column}.eq.${String(value)}`);
    this.filtros.push((row) => String(row[column]) === String(value));
    return this;
  }
  in(column: string, values: readonly unknown[]): this {
    const targets = values.map(String);
    this.filtros.push((row) => targets.includes(String(row[column])));
    return this;
  }
  or(expr: string): this {
    this.registro.push(expr);
    this.filtros.push(parseListOr(expr));
    return this;
  }
  async maybeSingle(): Promise<{ data: Row | null; error: null }> {
    return { data: this.resultado()[0] ?? null, error: null };
  }
  then<T1 = { data: Row[]; error: null }, T2 = never>(
    onfulfilled?: ((value: { data: Row[]; error: null }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
  ): Promise<T1 | T2> {
    return Promise.resolve({ data: this.resultado(), error: null }).then(onfulfilled, onrejected);
  }

  private resultado(): Row[] {
    const filtered = this.linhas.filter((row) => this.filtros.every((p) => p(row)));
    const sorted = [...filtered].sort((a, b) => {
      for (const { coluna: column, asc } of this.ordem) {
        const va = String(a[column] ?? "");
        const vb = String(b[column] ?? "");
        if (va === vb) continue;
        return (va < vb ? -1 : 1) * (asc ? 1 : -1);
      }
      return 0;
    });
    return sorted.slice(0, this.limite);
  }
}

function activity(id: string, performedAt: string, extra: Row): Row {
  return {
    id,
    organization_id: ORG,
    lead_id: null,
    contact_id: null,
    source_module: "crm",
    source_id: null,
    type: "nota",
    payload: {},
    metadata: {},
    performed_at: performedAt,
    performed_by_user_id: null,
    actor_kind: "sistema",
    actor_agent_id: null,
    reason: null,
    evidence: null,
    ...extra,
  };
}


const OF_DEAL = activity("00000000-0000-4000-8000-000000000001", "2026-11-09T10:00:00.000+00:00", {
  lead_id: LEAD,
});

const OF_CONVERSATION = activity("00000000-0000-4000-8000-000000000002", "2026-11-09T11:00:00.000+00:00", {
  contact_id: CONTACT,
  type: "mensagem",
});

const OF_SIBLING = activity("00000000-0000-4000-8000-000000000003", "2026-11-09T12:00:00.000+00:00", {
  lead_id: SIBLING,
  contact_id: CONTACT,
});

const OF_OTHER_COMPANY = activity("00000000-0000-4000-8000-000000000004", "2026-11-09T13:00:00.000+00:00", {
  organization_id: OTHER_ORG,
  lead_id: LEAD,
});

function databaseFake(options: { contactId: string | null; atividades: Row[] }) {
  const filtersOfActivity: string[] = [];
  const limitsOfActivity: number[] = [];
  const lead: Row = { id: LEAD, contact_id: options.contactId, organization_id: ORG };
  const customer = {
    auth: { getUser: async () => ({ data: { user: { id: "usuario-da-sessao" } }, error: null }) },
    from: (table: string) => {
      if (table === "crm_leads") return new QueryFake([lead], [], []);
      if (table === "crm_lead_activities")
        return new QueryFake(options.atividades, filtersOfActivity, limitsOfActivity);
      return new QueryFake([], [], []);
    },
  };
  return { cliente: customer, filtrosDaAtividade: filtersOfActivity, limitesDaAtividade: limitsOfActivity };
}

async function requestTimeline(
  database: ReturnType<typeof databaseFake>,
  query = "",
): Promise<{ status: number; corpo: { data: Row[] } }> {
  vi.mocked(createClient).mockResolvedValue(database.cliente as never);
  const response = await GET(new NextRequest(`http://x/api/v1/leads/${LEAD}/timeline${query}`), {
    params: Promise.resolve({ id: LEAD }),
  });
  return { status: response.status, corpo: (await response.json()) as { data: Row[] } };
}

beforeEach(() => {
  vi.mocked(createClient).mockReset();
});

describe("deal timeline query states its organization", () => {
  it("first page carries organization with both dossier sides", async () => {
    const database = databaseFake({ contactId: CONTACT, atividades: [OF_DEAL, OF_CONVERSATION, OF_SIBLING] });
    const { status } = await requestTimeline(database);

    expect(status).toBe(200);
    expect(database.filtrosDaAtividade).toHaveLength(1);
    const filter = database.filtrosDaAtividade[0]!;
    expect(filter).toContain(`organization_id.eq.${ORG}`);


    expect(filter).toContain(`lead_id.eq.${LEAD}`);
    expect(filter).toContain(`contact_id.eq.${CONTACT}`);
    expect(filter).toContain("lead_id.is.null");

    expect(database.limitesDaAtividade).toEqual([51]);
  });

  it("cursor also carries organization, not just pagination key", async () => {
    const database = databaseFake({ contactId: CONTACT, atividades: [OF_DEAL] });
    const cursor = encodeCursor({ performed_at: "2026-11-09T12:30:00.000+00:00", id: "00000000-0000-4000-8000-000000000009" });
    const { status } = await requestTimeline(database, `?cursor=${cursor}`);

    expect(status).toBe(200);
    expect(database.filtrosDaAtividade).toHaveLength(2);


    const filterOfCursor = database.filtrosDaAtividade[1]!;
    expect(filterOfCursor).toContain(`organization_id.eq.${ORG}`);

    expect(filterOfCursor).toContain("performed_at.lt.2026-11-09T12:30:00.000+00:00");
    expect(filterOfCursor).toContain("id.lt.00000000-0000-4000-8000-000000000009");
  });
});

describe("returned rows belong to owning organization's dossier", () => {
  it("deal and conversation activities return; sibling activity does not", async () => {
    const database = databaseFake({ contactId: CONTACT, atividades: [OF_DEAL, OF_CONVERSATION, OF_SIBLING] });
    const { corpo: body } = await requestTimeline(database);


    expect(body.data.map((l) => l.id)).toEqual([OF_CONVERSATION.id, OF_DEAL.id]);
    expect(body.data.map((l) => l.id)).not.toContain(OF_SIBLING.id);
  });

  it("ANOTHER organization's activity with same lead_id does not return", async () => {
    const database = databaseFake({
      contactId: CONTACT,
      atividades: [OF_DEAL, OF_OTHER_COMPANY],
    });
    const { corpo: body } = await requestTimeline(database);



    expect(body.data.map((l) => l.id)).not.toContain(OF_OTHER_COMPANY.id);
    expect(body.data.map((l) => l.id)).toEqual([OF_DEAL.id]);
    expect(database.filtrosDaAtividade[0]).toContain(`organization_id.eq.${ORG}`);
  });

  it("deal without contact retains entry absent from old axis", async () => {
    const database = databaseFake({ contactId: null, atividades: [OF_DEAL, OF_CONVERSATION, OF_SIBLING] });
    const { status, corpo: body } = await requestTimeline(database);

    expect(status).toBe(200);

    expect(body.data.map((l) => l.id)).toEqual([OF_DEAL.id]);
    const filter = database.filtrosDaAtividade[0]!;
    expect(filter).toContain(`lead_id.eq.${LEAD}`);
    expect(filter).toContain(`organization_id.eq.${ORG}`);
    expect(filter).not.toContain("contact_id");
  });
});
