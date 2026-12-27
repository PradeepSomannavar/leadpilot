import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { isPublicPath } from "@/lib/auth/public-paths";
import { loadAuthUser } from "@/lib/auth/server";
import { apiActiveOrganization, requireRole } from "@/lib/auth/require-role";
import type { AuthUser } from "@/lib/auth/types";
import { McpAuthError } from "@/lib/mcp/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn(), apiActiveOrganization: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));

// Must come AFTER the vi.mock calls above to pick up the mocked `validateBearerToken`.
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_ORG = "33333333-3333-4333-8333-333333333333";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONTACT_ID = "44444444-4444-4444-8444-444444444444";
/** ID without UUID format — the proxy must not allow it through. */
const NON_UUID_ID = "nao-e-uuid";

const AUTH_HEADER = "authorization";
const BEARER = ["Bearer", "dsk_abc_def"].join(" ");
const BEARER_WITHOUT_SCOPE = ["Bearer", "dsk_outro_token"].join(" ");

const ROUTE_URL = `http://localhost/api/v1/contacts/${CONTACT_ID}/avatar`;
const PARAMS = { params: Promise.resolve({ id: CONTACT_ID }) };

interface FakeContact {
  id: string;
  organization_id: string;
  avatar_storage_path?: string | null;
  is_anonymized?: boolean;
}

let contacts: FakeContact[] = [];
const FILTERS: Array<[string, unknown]> = [];
const SIGNATURES: Array<{ bucket: string; path: string; ttl: number }> = [];

/** The admin client's `from().select().eq().eq().maybeSingle()` chain. */
type Query = {
  select: () => Query;
  eq: (column: string, value: unknown) => Query;
  maybeSingle: () => Promise<{ data: FakeContact | null; error: null }>;
};

function newQuery(): Query {
  const q: Query = {
    select: () => q,
    eq: (column, value) => {
      FILTERS.push([column, value]);
      return q;
    },
    maybeSingle: async () => {
      const found =
        contacts.find((c) =>
          FILTERS.every(
            ([column, value]) => (c as unknown as Record<string, unknown>)[column] === value,
          ),
        ) ?? null;
      return { data: found, error: null };
    },
  };
  return q;
}

function fakeAdmin() {
  return {
    from: () => newQuery(),
    storage: {
      from: (bucket: string) => ({
        createSignedUrl: async (path: string, ttl: number) => {
          SIGNATURES.push({ bucket, path, ttl });
          return { data: { signedUrl: `https://storage.test/signed/${path}` }, error: null };
        },
      }),
    },
  } as never;
}

function requestWithoutBearer(): NextRequest {
  return new NextRequest(ROUTE_URL);
}

function requestWithBearer(value = BEARER): NextRequest {
  const headers = new Headers();
  headers.set(AUTH_HEADER, value);
  return new NextRequest(ROUTE_URL, { headers });
}

function mockValidSession(): void {
  const user: AuthUser = {
    id: USER_ID,
    email: "a@example.com",
    full_name: null,
    avatar_url: null,
    is_platform_admin: false,
    idioma: "en" as const,
    organizations: [{ organization_id: ORG_ID, organization_name: "Org", role: "viewer" }],
  };
  vi.mocked(loadAuthUser).mockResolvedValue(user);
  vi.mocked(apiActiveOrganization).mockResolvedValue({
    ok: true,
    org: { orgId: ORG_ID, name: "Org", role: "viewer" },
  } as never);
}

function mockValidToken(
  over: Partial<{ organizationId: string; scopes: string[]; role: string }> = {},
): void {
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId: over.organizationId ?? ORG_ID,
    role: (over.role ?? "agent") as never,
    actor: {
      type: "ai_agent",
      id: "run-1",
      role: (over.role ?? "agent") as never,
      api_token_id: "tok-1",
    },
    apiTokenId: "tok-1",
    scopes: over.scopes ?? ["contacts:read"],
  } as never);
}

const WITH_PHOTO: FakeContact = {
  id: CONTACT_ID,
  organization_id: ORG_ID,
  avatar_storage_path: "contatos/foto.jpg",
  is_anonymized: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  contacts = [];
  FILTERS.length = 0;
  SIGNATURES.length = 0;
  // Default integration setup: NO browser session.
  vi.mocked(loadAuthUser).mockResolvedValue(null);
  vi.mocked(apiActiveOrganization).mockResolvedValue({ ok: true, org: null } as never);
  vi.mocked(createClient).mockResolvedValue({ from: () => newQuery() } as never);
  vi.mocked(createAdminClient).mockReturnValue(fakeAdmin());
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true } as never);
});

describe("GET .../avatar — Bearer dsk_ with contacts:read (#3420, case A)", () => {
  it("returns the SAME 307 as before, with the organization from the TOKEN ROW", async () => {
    mockValidToken({ organizationId: ORG_ID, scopes: ["contacts:read"] });
    contacts = [WITH_PHOTO];
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(), PARAMS);

    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("https://storage.test/signed/contatos/foto.jpg");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=240");
    // Filter by the TOKEN's organization, never by one from the path or client.
    expect(FILTERS).toContainEqual(["organization_id", ORG_ID]);
    expect(FILTERS).toContainEqual(["id", CONTACT_ID]);
    expect(SIGNATURES).toEqual([
      { bucket: "whatsapp-media", path: "contatos/foto.jpg", ttl: 300 },
    ]);
    // Bearer authentication does NOT use the session path.
    expect(loadAuthUser).not.toHaveBeenCalled();
    expect(apiActiveOrganization).not.toHaveBeenCalled();
    expect(requireRole).not.toHaveBeenCalled();
  });

  it("does not use the session path for a token: no cookie check", async () => {
    mockValidToken({ scopes: ["contacts:read"] });
    contacts = [WITH_PHOTO];
    const { GET } = await import("./route");
    await GET(requestWithBearer(), PARAMS);

    expect(vi.mocked(loadAuthUser)).not.toHaveBeenCalled();
    expect(vi.mocked(apiActiveOrganization)).not.toHaveBeenCalled();
  });
});

describe("GET .../avatar — Bearer without the scope (#3420, case B)", () => {
  it("rejects with 403 forbidden_role in the SAME format as other dual-auth routes", async () => {
    mockValidToken({ scopes: ["contacts:write"] });
    contacts = [WITH_PHOTO];
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(BEARER_WITHOUT_SCOPE), PARAMS);

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe("forbidden_role");
    expect(body.error.message).toContain("contacts:read");
    // Neither touches the contact nor enters the session path.
    expect(FILTERS).toHaveLength(0);
    expect(SIGNATURES).toHaveLength(0);
    expect(loadAuthUser).not.toHaveBeenCalled();
  });

  it("also enforces the token rate limit before touching the contact", async () => {
    mockValidToken({ scopes: ["contacts:read"] });
    contacts = [WITH_PHOTO];
    vi.mocked(checkRateLimit).mockResolvedValue({ allowed: false } as never);
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(), PARAMS);

    expect(res.status).toBe(429);
    expect(FILTERS).toHaveLength(0);
    expect(SIGNATURES).toHaveLength(0);
  });
});

describe("GET .../avatar — invalid or expired token (#3420, case D)", () => {
  it("rejects with 401 unauthenticated without resolving any contact", async () => {
    vi.mocked(validateBearerToken).mockRejectedValue(
      new McpAuthError(-32001, 401, "Token has expired."),
    );
    contacts = [WITH_PHOTO];
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(), PARAMS);

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unauthenticated");
    expect(FILTERS).toHaveLength(0);
    expect(SIGNATURES).toHaveLength(0);
    expect(loadAuthUser).not.toHaveBeenCalled();
  });
});

describe("GET .../avatar — token holder's organization (#3420, case E)", () => {
  it("does not resolve another organization's contact: 404 and no signed URL", async () => {
    mockValidToken({ organizationId: ORG_ID, scopes: ["contacts:read"] });
    // The contact EXISTS, but in another token's organization.
    contacts = [{ ...WITH_PHOTO, organization_id: OTHER_ORG }];
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(), PARAMS);

    expect(res.status).toBe(404);
    expect(FILTERS).toContainEqual(["organization_id", ORG_ID]);
    expect(SIGNATURES).toHaveLength(0);
  });

  it("keeps the photo unavailable for an anonymized contact in token mode too", async () => {
    mockValidToken({ scopes: ["contacts:read"] });
    contacts = [{ ...WITH_PHOTO, is_anonymized: true }];
    const { GET } = await import("./route");
    const res = await GET(requestWithBearer(), PARAMS);

    expect(res.status).toBe(404);
    expect(SIGNATURES).toHaveLength(0);
  });
});

describe("GET .../avatar — browser session (#3420, case C: no regression)", () => {
  it("still returns the same 307 without using Bearer authentication", async () => {
    mockValidSession();
    contacts = [WITH_PHOTO];
    const { GET } = await import("./route");
    const res = await GET(requestWithoutBearer(), PARAMS);

    expect(res.status).toBe(307);
    expect(res.headers.get("Location")).toBe("https://storage.test/signed/contatos/foto.jpg");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=240");
    expect(FILTERS).toContainEqual(["organization_id", ORG_ID]);
    expect(vi.mocked(loadAuthUser)).toHaveBeenCalledTimes(1);
    expect(validateBearerToken).not.toHaveBeenCalled();
    // Sessions do not count toward the token limit, as on every dual-auth route.
    expect(checkRateLimit).not.toHaveBeenCalled();
  });

  it("does not sign an avatar hidden by session RLS even if the admin client can see it", async () => {
    mockValidSession();
    contacts = [WITH_PHOTO];
    const q = {
      select: () => q,
      eq: () => q,
      maybeSingle: async () => ({ data: null, error: null }),
    };
    vi.mocked(createClient).mockResolvedValue({ from: () => q } as never);
    const { GET } = await import("./route");
    const res = await GET(requestWithoutBearer(), PARAMS);
    expect(res.status).toBe(404);
    expect(SIGNATURES).toHaveLength(0);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  it("returns 403 no_active_org without a session or Bearer token, as before", async () => {
    const { GET } = await import("./route");
    const res = await GET(requestWithoutBearer(), PARAMS);

    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("no_active_org");
    expect(FILTERS).toHaveLength(0);
  });

  it("returns 404 in session mode for a contact without a photo, as before", async () => {
    mockValidSession();
    contacts = [];
    const { GET } = await import("./route");
    const res = await GET(requestWithoutBearer(), PARAMS);

    expect(res.status).toBe(404);
    expect(SIGNATURES).toHaveLength(0);
  });

  it("returns 404 in session mode for an anonymized contact, as before", async () => {
    mockValidSession();
    contacts = [{ ...WITH_PHOTO, is_anonymized: true }];
    const { GET } = await import("./route");
    const res = await GET(requestWithoutBearer(), PARAMS);

    expect(res.status).toBe(404);
    expect(SIGNATURES).toHaveLength(0);
  });
});

describe("GET .../avatar — PUBLIC_PATHS (proxy edge)", () => {
  it("allows the avatar path for Bearer authentication when the ID is a UUID", () => {
    expect(isPublicPath(`/api/v1/contacts/${CONTACT_ID}/avatar`)).toBe(true);
  });

  it("rejects non-UUID IDs, subpaths of /avatar, and sibling routes", () => {
    expect(isPublicPath(`/api/v1/contacts/${NON_UUID_ID}/avatar`)).toBe(false);
    expect(isPublicPath(`/api/v1/contacts/${CONTACT_ID}/avatar/extra`)).toBe(false);
    expect(isPublicPath(`/api/v1/contacts/${CONTACT_ID}/person`)).toBe(false);
    expect(isPublicPath(`/api/v1/contacts/${CONTACT_ID}`)).toBe(false);
    expect(isPublicPath("/api/v1/contacts/bulk/avatar")).toBe(false);
  });

  it("keeps the contact list public as before", () => {
    expect(isPublicPath("/api/v1/contacts")).toBe(true);
  });
});
