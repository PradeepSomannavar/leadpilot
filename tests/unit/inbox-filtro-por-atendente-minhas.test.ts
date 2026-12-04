import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ORG = "0a0a0a0a-0000-4000-8000-000000000001";
const MANAGER = "0a0a0a0a-1111-4000-8000-000000000001";
const ATTENDANT = "0a0a0a0a-1111-4000-8000-000000000002";

type Row = Record<string, unknown>;
let rows: Row[] = [];


function query(filters: Array<(l: Row) => boolean> = []) {
  const withValue = (f: (l: Row) => boolean) => query([...filters, f]);
  const q = {
    select: () => q,
    eq: (c: string, v: unknown) => withValue((l) => l[c] === v),
    in: (c: string, vs: unknown[]) => withValue((l) => vs.includes(l[c])),
    is: (c: string, v: unknown) => withValue((l) => (l[c] ?? null) === v),
    not: (c: string, op: "in", list: string) =>
      withValue((l) => !list.slice(1, -1).split(",").includes(String(l[c]))),
    gt: (c: string, v: number) => withValue((l) => Number(l[c]) > v),
    or: () => q,
    then: (ok: (r: { count: number; error: null }) => unknown) =>
      Promise.resolve({ count: rows.filter((l) => filters.every((f) => f(l))).length, error: null }).then(ok),
  };
  return q;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: MANAGER } }, error: null }) },
    from: () => query(),
  }),
}));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: async () => ({ id: MANAGER }) }));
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

const conversation = (owner: string): Row => ({
  organization_id: ORG,
  assigned_to_user_id: owner,
  status: "open",
  comando_da_conversa: "humano",
});

describe("filter by attendant — the Minhas badge mirrors the Minhas tab", () => {
  beforeEach(() => {
    rows = [conversation(MANAGER), conversation(MANAGER), conversation(ATTENDANT), conversation(ATTENDANT), conversation(ATTENDANT)];
  });

  it("CONTROL: no attendant chosen, Minhas = those of the manager and Todas = all", async () => {
    const c = await counts("");
    expect(c.mine).toBe(2);
    expect(c.all).toBe(5);
  });

  it("with the chosen attendant, Todas counts only his and Minhas continues those of the manager", async () => {
    const c = await counts(`assigned_to=${ATTENDANT}`);
    expect(c.all).toBe(3);
    expect(c.mine).toBe(2);
  });
});
