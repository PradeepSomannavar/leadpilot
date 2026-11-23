import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { requirePlatformAdmin } from "@/lib/auth/requirePlatformAdmin";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/auth/requirePlatformAdmin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth/requirePlatformAdmin")>()),
  requirePlatformAdmin: vi.fn(),
}));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const ORG_ID = "22222222-2222-4222-8222-222222222222";

type AuthUserStub = {
  id: string;
  email: string;
  last_sign_in_at: string | null;
  created_at: string;
  user_metadata: Record<string, unknown>;
};

function authUser(id: string, n: number): AuthUserStub {
  return {
    id,
    email: `user${n}@example.com`,
    last_sign_in_at: `2026-08-0${(n % 9) + 1}T00:00:00Z`,
    created_at: "2026-01-01T00:00:00Z",
    user_metadata: { full_name: `User ${n}` },
  };
}

function uoRow(userId: string) {
  return {
    user_id: userId,
    organization_id: ORG_ID,
    role: "agent",
    accepted_at: "2026-01-01T00:00:00Z",
    revoked_at: null,
    organizations: { display_name: "Org", slug: "org" },
  };
}

interface Cfg {
  uoRows?: unknown[];
  uoError?: { message: string } | null;
  /** Pages returned by listUsers, in order. A missing page is empty. */
  authPages?: AuthUserStub[][];
  listError?: { message: string; status?: number; code?: string } | null;
}

function makeAdminStub(cfg: Cfg) {
  const listUsers = vi.fn(async ({ page }: { page: number; perPage: number }) => {
    if (cfg.listError) {
      return { data: { users: [] }, error: cfg.listError };
    }
    return {
      data: {
        users: cfg.authPages?.[page - 1] ?? [],
        aud: "authenticated",
        nextPage: null,
        lastPage: 0,
        total: 0,
      },
      error: null,
    };
  });
  const getUserById = vi.fn(async (uid: string) => {
    const found = cfg.authPages?.flat().find((u) => u.id === uid);
    return found
      ? { data: { user: found }, error: null }
      : { data: { user: null }, error: { message: "not found", status: 404 } };
  });

  const builder = {
    select: () => builder,
    order: () => builder,
    eq: () => builder,
    then(
      resolve: (v: { data: unknown[] | null; error: unknown }) => unknown,
    ) {
      return Promise.resolve({
        data: cfg.uoError ? null : (cfg.uoRows ?? []),
        error: cfg.uoError ?? null,
      }).then(resolve);
    },
  };

  return {
    stub: {
      from: (table: string) => {
        if (table !== "user_organizations") {
          throw new Error(`unexpected table ${table}`);
        }
        return builder;
      },
      auth: { admin: { listUsers, getUserById } },
    },
    listUsers,
    getUserById,
  };
}

function req(qs = "") {
  return new NextRequest(`http://localhost/api/v1/admin/users${qs}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requirePlatformAdmin).mockResolvedValue({
    user: { id: ADMIN_ID },
    platformAdmin: { user_id: ADMIN_ID, scope: "full", mfa_required: true },
  } as never);
});

describe("GET /api/v1/admin/users — response envelope", () => {
  it("returns { data: [...] } without nesting the envelope inside itself", async () => {
    const u = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const { stub } = makeAdminStub({ uoRows: [uoRow(u.id)], authPages: [[u]] });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: Array<{ user_id: string; email: string }>;
      meta: { has_more: boolean };
    };
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data).toHaveLength(1);
    expect(body.data[0]).toMatchObject({ user_id: u.id, email: u.email });
    // A nested body (`{ data: { data: [...] } }`) would pass the previous test
    // if it only checked `body.data`; this assertion catches that case.
    expect(body.data).not.toHaveProperty("data");
    expect(body.meta.has_more).toBe(false);
  });
});

describe("GET /api/v1/admin/users — GoTrue request cost", () => {
  it("300 memberships do not result in 300 Auth requests", async () => {
    const users = Array.from({ length: 300 }, (_, i) =>
      authUser(
        `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`,
        i,
      ),
    );
    const { stub, listUsers, getUserById } = makeAdminStub({
      uoRows: users.map((u) => uoRow(u.id)),
      authPages: [users],
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req("?limit=30"));
    expect(res.status).toBe(200);

    // The invariant is "GoTrue calls do not increase with membership count",
    // not which method the route uses.
    const callCount = listUsers.mock.calls.length + getUserById.mock.calls.length;
    expect(callCount).toBeLessThanOrEqual(2);

    const body = (await res.json()) as { data: unknown[]; meta: { has_more: boolean } };
    expect(body.data).toHaveLength(30);
    expect(body.meta.has_more).toBe(true);
  });

  it("keeps paginating until all required IDs are resolved", async () => {
    const u1 = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const u2 = authUser("aaaaaaaa-0000-4000-8000-000000000002", 2);
    const { stub, listUsers } = makeAdminStub({
      uoRows: [uoRow(u1.id), uoRow(u2.id)],
      authPages: [[u1], [u2]],
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());
    expect(res.status).toBe(200);
    expect(listUsers.mock.calls.length).toBeGreaterThanOrEqual(2);

    const body = (await res.json()) as { data: Array<{ email: string }> };
    expect(body.data.map((r) => r.email).sort()).toEqual([u1.email, u2.email]);
  });
});

describe("GET /api/v1/admin/users — directory scan page limit", () => {
  const MAX_PAGES = 50;

  /** Directory with MAX_PAGES FULL pages; `target`, if provided, is on the last page. */
  function directoryAtLimit(target?: AuthUserStub): AuthUserStub[][] {
    return Array.from({ length: MAX_PAGES }, (_, i) => {
      const enchimento = authUser(
        `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, "0")}`,
        i,
      );
      return i === MAX_PAGES - 1 && target ? [enchimento, target] : [enchimento];
    });
  }

  it("a required ID on the LAST allowed page returns the list, not 503", async () => {
    const requiredUser = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const { stub, listUsers } = makeAdminStub({
      uoRows: [uoRow(requiredUser.id)],
      authPages: directoryAtLimit(requiredUser),
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());

    // The map is COMPLETE at the end of page 50: nothing was truncated, so
    // the limit has nothing to report.
    expect(res.status).toBe(200);
    expect(listUsers.mock.calls.length).toBe(MAX_PAGES);
    const body = (await res.json()) as { data: Array<{ user_id: string }> };
    expect(body.data.map((r) => r.user_id)).toEqual([requiredUser.id]);
  });

  it("an ID still pending after the limit continues to fail loudly", async () => {
    const orphan = "aaaaaaaa-0000-4000-8000-000000000009";
    const { stub, listUsers } = makeAdminStub({
      uoRows: [uoRow(orphan)],
      authPages: directoryAtLimit(),
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(503);
    expect(listUsers.mock.calls.length).toBe(MAX_PAGES);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("upstream_unavailable");
  });

  it("at the boundary, the error reports pending IDs, not directory size", async () => {
    const orphan = "aaaaaaaa-0000-4000-8000-000000000009";
    const vivo = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const { stub } = makeAdminStub({
      uoRows: [uoRow(vivo.id), uoRow(orphan)],
      authPages: directoryAtLimit(vivo),
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(503);
    const body = (await res.json()) as {
      error: { code: string; message: string; details?: string };
    };
    expect(body.error.code).toBe("upstream_unavailable");
    expect(body.error.message).not.toMatch(/maior que o suportado/i);
    // One of two memberships has no user: the count is useful information,
    // not the reason for the failure.
    expect(body.error.details).toContain("1 of 2 link(s) unresolved");
  });
});

describe("GET /api/v1/admin/users — GoTrue unavailable", () => {
  it("fails loudly instead of returning a shortened list", async () => {
    const u = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const { stub } = makeAdminStub({
      uoRows: [uoRow(u.id)],
      authPages: [[u]],
      // AuthRetryableFetchError: the SDK returns this WITHOUT throwing on 504/socket errors.
      listError: { message: "Failed to fetch", status: 504 },
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: { code: string }; data?: unknown };
    expect(body.error.code).toBe("upstream_unavailable");
    expect(body).not.toHaveProperty("data");
  });

  it("an orphaned membership (user removed from Auth) is omitted without dropping other rows", async () => {
    const vivo = authUser("aaaaaaaa-0000-4000-8000-000000000001", 1);
    const removedUser = "aaaaaaaa-0000-4000-8000-000000000009";
    const { stub } = makeAdminStub({
      uoRows: [uoRow(vivo.id), uoRow(removedUser)],
      authPages: [[vivo]],
    });
    vi.mocked(createAdminClient).mockReturnValue(stub as never);

    const { GET } = await import("./route");
    const res = await GET(req());

    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: Array<{ user_id: string }> };
    expect(body.data.map((r) => r.user_id)).toEqual([vivo.id]);
  });
});
