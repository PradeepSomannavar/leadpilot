import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "0a0a0a0a-0000-4000-8000-000000000001";
const CONVIDADA = "0a0a0a0a-2222-4000-8000-000000000001";
const OWNER = "0a0a0a0a-2222-4000-8000-000000000002";

const C_1 = "1a1a1a1a-0000-4000-8000-000000000001";
const C_2 = "1a1a1a1a-0000-4000-8000-000000000002";
const C_3 = "1a1a1a1a-0000-4000-8000-000000000003";
const C_4 = "1a1a1a1a-0000-4000-8000-000000000004";

type Row = Record<string, unknown>;

let tables: Record<string, Row[]> = {};


function query(name: string, filters: Array<(l: Row) => boolean> = []) {
  const rows = tables[name] ?? [];
  const withValue = (f: (l: Row) => boolean) => query(name, [...filters, f]);
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => withValue((l) => l[c] === v),
    is: (c: string, v: unknown) => withValue((l) => (v === null ? l[c] == null : l[c] === v)),
    in: (c: string, vs: unknown[]) => withValue((l) => vs.includes(l[c])),
    not: (c: string, op: "in", list: string) =>
      withValue((l) => !list.slice(1, -1).split(",").includes(String(l[c]))),
    gt: (c: string, v: number) => withValue((l) => Number(l[c]) > v),


    or: (expr: string) => {
      const m = expr.match(/^([a-z_]+)\.eq\.([^,]+),([a-z_]+)\.in\.\(([^)]*)\)$/);
      if (!m) throw new Error(`padrao de .or() nao reconhecido pelo mock: ${expr}`);
      const [, c1, v1, c2, list] = m;
      return withValue(
        (l) => l[c1 as string] === v1 || list!.split(",").includes(String(l[c2 as string])),
      );
    },
    then: (ok: (r: { count: number; error: null; data: Row[] }) => unknown) =>
      Promise.resolve({
        count: rows.filter((l) => filters.every((f) => f(l))).length,
        error: null,
        data: rows.filter((l) => filters.every((f) => f(l))),
      }).then(ok),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: CONVIDADA } }, error: null }) },
    from: (name: string) => query(name),
  }),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ id: CONVIDADA }) }));
vi.mock("@/lib/auth/require-role", () => ({
  apiActiveOrganization: async () => ({ ok: true, org: { orgId: ORG, role: "manager" } }),
}));
vi.mock("@/lib/channels/desativado", () => ({ idsDosCanaisDesativados: async () => [] }));
vi.mock("@/lib/ai/agents/org-tem-automatico", () => ({ orgTemAutomatico: async () => false }));
vi.mock("@/app/api/v1/conversations/_handler", () => ({ idsDeContatosPessoais: async () => [] }));

const { GET } = await import("@/app/api/v1/conversations/counts/route");

async function counts(qs: string) {
  const req = { nextUrl: new URL(`http://x/api/v1/conversations/counts?${qs}`) } as unknown as NextRequest;
  const body = (await (await GET(req)).json()) as { data: Record<string, number> };
  return body.data;
}

const conversation = (id: string, owner: string): Row => ({
  id,
  organization_id: ORG,
  assigned_to_user_id: owner,
  status: "open",
  channel_id: "canal-1",
  updated_at: Date.now() - 1000,
});

beforeEach(() => {
  tables = {
    conversations: [
      conversation(C_1, OWNER),
      conversation(C_2, CONVIDADA),
      conversation(C_3, OWNER),
      conversation(C_4, OWNER),
    ],
    conversation_participants: [
      { organization_id: ORG, conversation_id: C_3, user_id: CONVIDADA, left_at: null },
      { organization_id: ORG, conversation_id: C_4, user_id: CONVIDADA, left_at: "2026-10-01T00:00:00Z" },
    ],
  };
});

describe("the GUEST's My tab (participation counts, exit does not)", () => {
  it("finds the conversation participated and one's own; not the one of others nor the one I came from", async () => {
    const { mine } = await counts("assigned_to=me");

    expect(mine, "Minhas precisa espelhar o que a lista mostra").toBe(2);
  });

  it("without active participation, Minhas returns to being just assigned", async () => {
    tables.conversation_participants = [];
    const { mine } = await counts("assigned_to=me");
    expect(mine, "sem participações o caminho é o antigo (.eq)").toBe(1);
  });

  it("the participation search DOES NOT drop the badge when the table does not exist", async () => {

    delete tables.conversation_participants;
    const { mine } = await counts("assigned_to=me");
    expect(mine).toBe(1);
  });
});
