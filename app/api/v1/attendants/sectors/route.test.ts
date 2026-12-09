import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
// The `sectors` module is enabled (doc 213): the disabled case has its own file,
// tests/unit/setores-modulo-desligado.test.ts.
vi.mock("@/lib/installation/modulos", () => ({ isModuleEnabled: vi.fn(async () => true) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const ACTIVE = "22222222-2222-4222-8222-222222222222";
const REVOKED = "33333333-3333-4333-8333-333333333333";
const REBAIXADO = "55555555-5555-4555-8555-555555555555";
const SETOR = "44444444-4444-4444-8444-444444444444";

type CallRecord = { tabela: string; filtros: Array<[string, unknown]> };

function mockClient(responses: Record<string, unknown[]>, calls: CallRecord[]) {
  return {
    from: (table: string) => {
      const call: CallRecord = { tabela: table, filtros: [] };
      calls.push(call);
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        eq: (c: string, v: unknown) => (call.filtros.push([c, v]), q),
        is: (c: string, v: unknown) => (call.filtros.push([c, v]), q),
        then: (resolve: (r: unknown) => void) => resolve({ data: responses[table] ?? [], error: null }),
      };
      return q;
    },
  } as never;
}

beforeEach(() => {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ACTIVE, idioma: "pt-BR" },
    org: { orgId: ORG, role: "viewer" },
  } as never);
});

describe("GET /api/v1/attendants/sectors", () => {
  it("member_count uses the Customer Service tab's measure: revoked users and viewers are excluded", async () => {
    const calls: CallRecord[] = [];
    vi.mocked(createClient).mockResolvedValue(
      mockClient({ attendant_sectors: [{ id: SETOR, name: "Suporte", description: null }] }, calls),
    );
    vi.mocked(createAdminClient).mockReturnValue(
      mockClient(
        {
          attendant_sector_members: [
            { sector_id: SETOR, user_id: ACTIVE },
            { sector_id: SETOR, user_id: REVOKED },
            { sector_id: SETOR, user_id: REBAIXADO },
          ],
          // The query filters `revoked_at is null`: revoked users are not returned here.
          // A user demoted to viewer is returned, and that role is what excludes them from the count.
          user_organizations: [
            { user_id: ACTIVE, role: "agent" },
            { user_id: REBAIXADO, role: "viewer" },
          ],
        },
        calls,
      ),
    );

    const { GET } = await import("./route");
    const res = await GET(new NextRequest("http://localhost/api/v1/attendants/sectors"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ id: string; member_count: number }> };
    expect(body.data).toEqual([expect.objectContaining({ id: SETOR, member_count: 1 })]);

    const filiacao = calls.find((c) => c.tabela === "user_organizations");
    expect(filiacao?.filtros).toEqual(
      expect.arrayContaining([
        ["organization_id", ORG],
        ["revoked_at", null],
      ]),
    );
    for (const c of calls) expect(c.filtros).toContainEqual(["organization_id", ORG]);
  });
});
