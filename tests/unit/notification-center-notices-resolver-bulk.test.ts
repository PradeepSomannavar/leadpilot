import { beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/v1/ai/inbox/resolve-all/route";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "99999999-9999-4999-8999-999999999999";
const ACTOR = "22222222-2222-4222-8222-222222222222";

interface Row {
  id: string;
  organization_id: string;
  status: "open" | "ack" | "resolved";
}

let table: Row[];
let errorDatabase: { message: string } | null;


function adminFalse() {
  return {
    from(name: string) {
      expect(name).toBe("agent_inbox_items");
      const filters: Array<[keyof Row, unknown]> = [];
      let patch: Partial<Row> | null = null;
      const chain = {
        update(p: Partial<Row>) {
          patch = p;
          return chain;
        },
        eq(column: keyof Row, value: unknown) {
          filters.push([column, value]);
          return chain;
        },


        or() {
          return chain;
        },
        select() {
          if (errorDatabase) return Promise.resolve({ data: null, error: errorDatabase });
          const target = table.filter((row) => filters.every(([c, v]) => row[c] === v));
          if (patch) for (const row of target) Object.assign(row, patch);
          return Promise.resolve({ data: target.map((l) => ({ id: l.id })), error: null });
        },
      };
      return chain;
    },
  };
}

const openOf = (org: string) =>
  table.filter((l) => l.organization_id === org && l.status === "open").map((l) => l.id);

beforeEach(() => {
  vi.clearAllMocks();
  errorDatabase = null;
  table = [
    { id: "a1", organization_id: ORG, status: "open" },
    { id: "a2", organization_id: ORG, status: "open" },
    { id: "a3", organization_id: ORG, status: "resolved" },
    { id: "b1", organization_id: OTHER_ORG, status: "open" },
  ];
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    org: { orgId: ORG, role: "agent", name: "Org" },
    user: { id: ACTOR, idioma: "en" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createAdminClient).mockReturnValue(
    adminFalse() as unknown as ReturnType<typeof createAdminClient>,
  );
});

describe("POST /api/v1/ai/inbox/resolve-all", () => {
  it("resolves the open issues of the org of the person who called and DOES NOT touch the other organization", async () => {
    const answer = await POST();

    expect(answer.status).toBe(200);
    expect((await answer.json()).data).toEqual({ resolved_count: 2 });
    expect(openOf(ORG), "sobrou aviso aberto na org de quem clicou").toEqual([]);
    expect(
      openOf(OTHER_ORG),
      "o lote alcançou a organização vizinha — o service role bypassa RLS, o filtro é a única cerca",
    ).toEqual(["b1"]);

    expect(table.find((l) => l.id === "a3")!.status).toBe("resolved");
  });

  it("audits ONCE, with the count, without resource_id and correlated to the X-Request-Id", async () => {
    const answer = await POST();
    const requestId = answer.headers.get("X-Request-Id");

    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(audit).toHaveBeenCalledExactlyOnceWith({
      action: "ai.inbox_item_status_changed",
      actorUserId: ACTOR,
      organizationId: ORG,
      resourceType: "agent_inbox_items",

      resourceId: null,
      requestId,
      metadata: { status: "resolved", bulk: true, count: 2 },
    });
  });

  it("round with nothing open responds zero and DOES NOT audit (there was no mutation)", async () => {
    table = table.map((l) => ({ ...l, status: "resolved" as const }));
    const answer = await POST();

    expect((await answer.json()).data).toEqual({ resolved_count: 0 });
    expect(audit).not.toHaveBeenCalled();
  });

  it("bank error turns into 500 and doesn't claim it solved anything", async () => {
    errorDatabase = { message: "boom" };
    const answer = await POST();

    expect(answer.status).toBe(500);
    expect((await answer.json()).error.code).toBe("internal_error");
    expect(audit).not.toHaveBeenCalled();
    expect(openOf(ORG)).toEqual(["a1", "a2"]);
  });

  it("read-only tracking is barred BEFORE the service role exists", async () => {
    vi.mocked(requireSupportWrite).mockResolvedValue(
      new Response(null, { status: 403 }) as Awaited<ReturnType<typeof requireSupportWrite>>,
    );
    const answer = await POST();

    expect(answer.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(openOf(ORG)).toEqual(["a1", "a2"]);
  });

  it.each([401, 403])("without enough paper (%i) the bank is not touched", async (status) => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status }),
    } as Awaited<ReturnType<typeof requireRole>>);
    const answer = await POST();

    expect(answer.status).toBe(status);
    expect(requireRole).toHaveBeenCalledWith("agent", expect.any(Object));
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(openOf(ORG)).toEqual(["a1", "a2"]);
  });
});
