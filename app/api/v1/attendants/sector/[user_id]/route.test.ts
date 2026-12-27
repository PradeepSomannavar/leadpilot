import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
// The `sectors` module is enabled (doc 213): the disabled case has its own file,
// tests/unit/setores-modulo-desligado.test.ts.
vi.mock("@/lib/installation/modules", () => ({ isModuleEnabled: vi.fn(async () => true) }));
vi.mock("@/lib/audit", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  audit: vi.fn(async () => undefined),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const MANAGER = "22222222-2222-4222-8222-222222222222";
const TARGET = "33333333-3333-4333-8333-333333333333";
const SETOR = "44444444-4444-4444-8444-444444444444";
const OTHER_SECTOR = "55555555-5555-4555-8555-555555555555";

type CallRecord = { tabela: string; op: string; filtros: Array<[string, unknown]>; valores?: unknown };

function mockAdmin(responses: Record<string, { data: unknown; error: unknown }>) {
  const calls: CallRecord[] = [];
  vi.mocked(createAdminClient).mockReturnValue({
    from: (table: string) => {
      const call: CallRecord = { tabela: table, op: "select", filtros: [] };
      calls.push(call);
      const response = () => responses[`${table}:${call.op}`] ?? { data: null, error: null };
      const q: Record<string, unknown> = {
        select: () => q,
        delete: () => ((call.op = "delete"), q),
        upsert: (v: unknown) => ((call.op = "upsert"), (call.valores = v), q),
        eq: (c: string, v: unknown) => (call.filtros.push([c, v]), q),
        is: (c: string, v: unknown) => (call.filtros.push([c, v]), q),
        in: (c: string, v: unknown) => (call.filtros.push([c, v]), q),
        not: (c: string, op: string, v: unknown) => (
          call.filtros.push([`not.${c}`, `${op}${v}`]), q
        ),
        maybeSingle: async () => response(),
        then: (resolve: (r: unknown) => void) => resolve(response()),
      };
      return q;
    },
  } as never);
  return calls;
}

function put(body: unknown) {
  return new NextRequest(`http://localhost/api/v1/attendants/sector/${TARGET}`, {
    method: "PUT",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}
const ctx = { params: Promise.resolve({ user_id: TARGET }) };

beforeEach(() => {
  vi.mocked(audit).mockClear();
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: MANAGER, idioma: "pt-BR" },
    org: { orgId: ORG, role: "manager" },
  } as never);
});

describe("PUT /api/v1/attendants/sector/[user_id]", () => {
  it("requires manager: the requireRole denial is returned unchanged", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(null, { status: 403 }),
    } as never);
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [SETOR] }), ctx);
    expect(res.status).toBe(403);
    expect(vi.mocked(requireRole).mock.calls[0]?.[0]).toBe("manager");
  });

  it("assigns the attendant to a sector, filtering every read by organization and saving the cookie organization (N:N)", async () => {
    const calls = mockAdmin({
      "user_organizations:select": { data: { user_id: TARGET }, error: null },
      "attendant_sector_members:select": { data: null, error: null },
      "attendant_sectors:select": { data: [{ id: SETOR }], error: null },
      "attendant_sector_members:upsert": { data: null, error: null },
    });
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [SETOR] }), ctx);
    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({ user_id: TARGET, sector_ids: [SETOR] });

    for (const c of calls.filter((c) => c.op !== "upsert")) {
      expect(c.filtros).toContainEqual(["organization_id", ORG]);
    }
    const upsert = calls.find((c) => c.op === "upsert");
    expect(upsert?.valores).toEqual([
      expect.objectContaining({ organization_id: ORG, user_id: TARGET, sector_id: SETOR }),
    ]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "attendant.sector_assigned",
        metadata: expect.objectContaining({ from_sector_ids: [], to_sector_ids: [SETOR] }),
      }),
    );
  });

  it("a sector from another organization returns 404 without saving", async () => {
    const calls = mockAdmin({
      "user_organizations:select": { data: { user_id: TARGET }, error: null },
      "attendant_sectors:select": { data: null, error: null },
    });
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [OTHER_SECTOR] }), ctx);
    expect(res.status).toBe(404);
    expect(calls.some((c) => c.op === "upsert")).toBe(false);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("a target who is not an active member returns 404", async () => {
    mockAdmin({ "user_organizations:select": { data: null, error: null } });
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [SETOR] }), ctx);
    expect(res.status).toBe(404);
  });

  it("an empty list removes the assignment and audits the removal", async () => {
    const calls = mockAdmin({
      "user_organizations:select": { data: { user_id: TARGET }, error: null },
      "attendant_sector_members:select": { data: [{ sector_id: SETOR }], error: null },
      "attendant_sector_members:delete": { data: null, error: null },
    });
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [] }), ctx);
    expect(res.status).toBe(200);
    const deletedCall = calls.find((c) => c.op === "delete");
    expect(deletedCall?.filtros).toEqual([["organization_id", ORG], ["user_id", TARGET]]);
    expect(vi.mocked(audit)).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: expect.objectContaining({ from_sector_ids: [SETOR], to_sector_ids: [] }) }),
    );
  });

  it("repeating the same sector is not a mutation and is not audited", async () => {
    mockAdmin({
      "user_organizations:select": { data: { user_id: TARGET }, error: null },
      "attendant_sector_members:select": { data: [{ sector_id: SETOR }], error: null },
      "attendant_sectors:select": { data: [{ id: SETOR }], error: null },
    });
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: [SETOR] }), ctx);
    expect(res.status).toBe(200);
    expect(vi.mocked(audit)).not.toHaveBeenCalled();
  });

  it("an invalid body is rejected before accessing the database", async () => {
    const calls = mockAdmin({});
    const { PUT } = await import("./route");
    const res = await PUT(put({ sector_ids: ["nao-e-uuid"] }), ctx);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.status).toBeLessThan(500);
    expect(calls).toHaveLength(0);
  });
});
