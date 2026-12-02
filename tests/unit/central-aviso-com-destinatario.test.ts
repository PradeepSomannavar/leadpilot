import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH } from "@/app/api/v1/ai/inbox/[id]/route";
import { POST as resolverTodos } from "@/app/api/v1/ai/inbox/resolve-all/route";
import { GET } from "@/app/api/v1/ai/inbox/route";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const NEIGHBOR = "99999999-9999-4999-8999-999999999999";
const ANA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BRUNO = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID = {
  empresa: "00000000-0000-4000-8000-000000000001",
  daAna: "00000000-0000-4000-8000-000000000002",
  doBruno: "00000000-0000-4000-8000-000000000003",
  vizinha: "00000000-0000-4000-8000-000000000004",
};

type Row = Record<string, string | null>;
let table: Row[];

const base = { severity: "warn", body: null, created_at: "2026-10-16T12:00:00Z" };
function seed() {
  table = [
    { ...base, id: ID.empresa, organization_id: ORG, para_user_id: null, kind: "handoff", title: "Company's", ref_kind: null, ref_id: null, status: "open" },
    { ...base, id: ID.daAna, organization_id: ORG, para_user_id: ANA, kind: "task_due", title: "Ligar para o cliente", ref_kind: "task", ref_id: "t-ana", status: "open" },
    { ...base, id: ID.doBruno, organization_id: ORG, para_user_id: BRUNO, kind: "task_overdue", title: "Enviar contrato", ref_kind: "task", ref_id: "t-bruno", status: "open" },
    { ...base, id: ID.vizinha, organization_id: NEIGHBOR, para_user_id: ANA, kind: "task_due", title: "De outra org", ref_kind: "task", ref_id: "t-viz", status: "open" },
  ];
}


function homeOr(row: Row, filter: string): boolean {
  return filter.split(",").some((term) => {
    const [column, op, ...rest] = term.split(".");
    const value = rest.join(".");
    if (op === "is" && value === "null") return row[column!] === null;
    if (op === "eq") return row[column!] === value;
    throw new Error(`termo não suportado pelo dublê: ${term}`);
  });
}

function admin() {
  return {
    from(name: string) {
      expect(name).toBe("agent_inbox_items");
      const eqs: Array<[string, unknown]> = [];
      const ors: string[] = [];
      let patch: Row | null = null;
      let onlyCount = false;
      const target = () =>
        table.filter((l) => eqs.every(([c, v]) => l[c] === v) && ors.every((f) => homeOr(l, f)));
      const result = () => {
        const rows = target();
        if (patch) for (const l of rows) Object.assign(l, patch);
        return onlyCount
          ? { data: null, count: rows.length, error: null }
          : { data: rows.map((l) => ({ ...l })), error: null };
      };
      const chain = {
        select(cLocal?: string, opts?: { head?: boolean }) {
          onlyCount = Boolean(opts?.head);
          return chain;
        },
        update(p: Row) {
          patch = p;
          return chain;
        },
        eq(c: string, v: unknown) {
          eqs.push([c, v]);
          return chain;
        },
        or(f: string) {
          ors.push(f);
          return chain;
        },
        order: () => chain,
        limit: () => chain,
        maybeSingle: async () => {
          const r = result();
          return { data: r.data?.[0] ?? null, error: null };
        },
        then: (resolve: (r: unknown) => unknown) => Promise.resolve(result()).then(resolve),
      };
      return chain;
    },
  };
}


function authenticated() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    then: (resolve: (r: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
  };
  return { from: () => chain };
}

function howUser(userId: string) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "agent", name: "Org" },
    user: { id: userId, idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
}

async function centralOf(userId: string) {
  howUser(userId);
  const r = await GET(new NextRequest("http://localhost/api/v1/ai/inbox"));
  expect(r.status).toBe(200);
  const { data } = await r.json();
  return { ids: (data.items as { id: string }[]).map((i) => i.id).sort(), aberto: data.open_count as number };
}

const statusOf = (id: string) => table.find((l) => l.id === id)!.status;

beforeEach(() => {
  vi.clearAllMocks();
  seed();
  vi.mocked(createAdminClient).mockImplementation(() => admin() as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(createClient).mockResolvedValue(authenticated() as unknown as Awaited<ReturnType<typeof createClient>>);
});

describe("Central: the notice with the recipient is theirs alone", () => {
  it("each person sees the company's notice and YOURS — never their colleague's or the other organization's", async () => {
    expect(await centralOf(ANA)).toEqual({ ids: [ID.empresa, ID.daAna].sort(), aberto: 2 });
    expect(await centralOf(BRUNO)).toEqual({ ids: [ID.empresa, ID.doBruno].sort(), aberto: 2 });
  });

  it("Ana's 'Mark all resolved' does not resolve Bruno's warning", async () => {
    howUser(ANA);
    const r = await resolverTodos();
    expect((await r.json()).data).toEqual({ resolved_count: 2 });
    expect(statusOf(ID.empresa)).toBe("resolved");
    expect(statusOf(ID.daAna)).toBe("resolved");
    expect(statusOf(ID.doBruno), "o lote alcançou o aviso pessoal do colega").toBe("open");
    expect(statusOf(ID.vizinha), "o lote alcançou a organização vizinha").toBe("open");
    expect((await centralOf(BRUNO)).aberto).toBe(1);
  });

  it("resolve a warning: the colleague's is 404 and does not change; resolves itself", async () => {
    howUser(ANA);
    const patch = (id: string) =>
      PATCH(
        new NextRequest(`http://localhost/api/v1/ai/inbox/${id}`, { method: "PATCH", body: JSON.stringify({ status: "resolved" }) }),
        { params: Promise.resolve({ id }) },
      );
    expect((await patch(ID.doBruno)).status).toBe(404);
    expect(statusOf(ID.doBruno)).toBe("open");
    expect((await patch(ID.daAna)).status).toBe(200);
    expect(statusOf(ID.daAna)).toBe("resolved");
  });
});
