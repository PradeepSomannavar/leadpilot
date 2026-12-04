import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { isServiceRoleConfigured } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK, type AuthUser, type Role } from "@/lib/auth/types";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({
  isServiceRoleConfigured: vi.fn(() => true),
  audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));

const ORG = "22222222-2222-4222-8222-222222222222";
const ANA = "11111111-1111-4111-8111-111111111111";
const BRUNO = "99999999-9999-4999-8999-999999999999";
const VIEWER = "77777777-7777-4777-8777-777777777777";
const CARLA = "33333333-3333-4333-8333-333333333333";

function session(role: Role) {
  const user: AuthUser = {
    id: ANA,
    email: "ana@example.com",
    full_name: "Ana",
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG, organization_name: "Org", role: role }],
  };
  vi.mocked(requireRole).mockImplementation(async (min: Role) =>
    ROLE_RANK[role] >= ROLE_RANK[min]
      ? { ok: true, user, org: { orgId: ORG, name: "Org", role: role } }
      : { ok: false, response: fail("forbidden_role", `Requer role >= ${min}.`, 403, {}) },
  );
}


function ofAdmin(byTable: Record<string, unknown[]>) {
  const from = (table: string) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const chain: any = {
      select: () => chain,
      eq: () => chain,
      is: () => chain,
      in: () => chain,
      then: (res: (v: unknown) => unknown) =>
        Promise.resolve({ data: byTable[table] ?? [], error: null }).then(res),
    };
    return chain;
  };
  return {
    from,
    auth: {
      admin: {
        getUserById: (id: string) =>
          Promise.resolve({
            data: {
              user: {
                id,
                email: `${id.slice(0, 4)}@example.com`,
                user_metadata: { full_name: `Nome ${id.slice(0, 4)}` },
              },
            },
          }),
      },
    },
  };
}

const TEAM = {
  user_organizations: [
    { user_id: ANA, role: "agent" },
    { user_id: BRUNO, role: "manager" },
    { user_id: CARLA, role: "agent" },
    { user_id: VIEWER, role: "viewer" },
  ],
  attendant_availability: [
    {
      user_id: ANA,
      is_available: true,
      capacity: 5,
      schedule: { timezone: "America/Sao_Paulo", windows: [] },
      updated_at: "2026-08-04T12:00:00Z",

      last_heartbeat_at: new Date().toISOString(),
    },
    {
      user_id: BRUNO,
      is_available: true,
      capacity: 5,
      schedule: { timezone: "America/Sao_Paulo", windows: [] },
      updated_at: "2026-08-04T12:00:00Z",
      last_heartbeat_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    },
  ],
  conversations: [{ assigned_to_user_id: ANA }, { assigned_to_user_id: ANA }],
};

async function call() {
  const { GET } = await import("@/app/api/v1/attendants/availability/route");
  return GET(new NextRequest("http://localhost/api/v1/attendants/availability"));
}

describe("GET /api/v1/attendants/availability", () => {
  it("returns exactly the fields that the service panel consumes", async () => {
    session("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      ofAdmin(TEAM) as unknown as ReturnType<typeof createAdminClient>,
    );

    const res = await call();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<Record<string, unknown>> };

    expect(Object.keys(body.data[0] ?? {}).sort()).toEqual(
      [
        "capacity",
        "current_load",
        "email",
        "is_available",
        "last_heartbeat_at",
        "name",
        "present",
        "role",
        "schedule",
        "sector_id",
        "sector_ids",
        "updated_at",
        "user_id",
      ].sort(),
    );
  });

  it("presence is derived from the reading, and does NOT affect the on-call decision", async () => {
    session("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      ofAdmin(TEAM) as unknown as ReturnType<typeof createAdminClient>,
    );

    const body = (await (await call()).json()) as {
      data: Array<{
        user_id: string;
        present: boolean;
        is_available: boolean;
        last_heartbeat_at: string | null;
      }>;
    };

    const ana = body.data.find((r) => r.user_id === ANA);
    const bruno = body.data.find((r) => r.user_id === BRUNO);
    const carla = body.data.find((r) => r.user_id === CARLA);

    expect(ana?.present).toBe(true);
    expect(bruno?.present).toBe(false);

    expect(bruno?.is_available).toBe(true);
    expect(ana?.is_available).toBe(true);



    expect(carla?.last_heartbeat_at).toBeNull();
    expect(carla?.present).toBe(false);
  });

  it("viewer is not an attendant and disappears from the roster; the load is counted by owner", async () => {
    session("agent");
    vi.mocked(createAdminClient).mockReturnValue(
      ofAdmin(TEAM) as unknown as ReturnType<typeof createAdminClient>,
    );

    const body = (await (await call()).json()) as {
      data: Array<{ user_id: string; current_load: number; capacity: number | null }>;
    };
    expect(body.data.map((r) => r.user_id).sort()).toEqual([ANA, BRUNO, CARLA].sort());

    const ana = body.data.find((r) => r.user_id === ANA);
    expect(ana?.current_load).toBe(2);


    expect(body.data.find((r) => r.user_id === CARLA)?.capacity).toBeNull();
  });

  it("viewer is blocked before any query", async () => {
    session("viewer");
    const admin = ofAdmin(TEAM);
    vi.mocked(createAdminClient).mockReturnValue(
      admin as unknown as ReturnType<typeof createAdminClient>,
    );
    const res = await call();
    expect(res.status).toBe(403);
  });

  it("without service role in dev, degrades instead of bursting", async () => {
    session("agent");
    vi.mocked(isServiceRoleConfigured).mockReturnValueOnce(false);
    const { createClient } = await import("@/lib/supabase/server");
    vi.mocked(createClient).mockResolvedValue(
      ofAdmin({
        attendant_availability: TEAM.attendant_availability,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
      }) as any,
    );

    const res = await call();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ name: string | null }> };

    expect(body.data[0]?.name).toBeNull();
  });
});
