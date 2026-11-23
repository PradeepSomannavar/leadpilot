import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { requireRole } from "@/lib/auth/require-role";
import { isPublicPath } from "@/lib/auth/public-paths";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/mcp/auth", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/auth")>("@/lib/mcp/auth");
  return { ...actual, validateBearerToken: vi.fn() };
});

// After the vi.mock above: get the mocked version.
const { validateBearerToken } = await import("@/lib/mcp/auth");

const ORG_ID = "22222222-2222-4222-8222-222222222222";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CONV_ID = "33333333-3333-4333-8333-333333333333";
const CAMINHO = `/api/v1/conversations/${CONV_ID}/media`;

/** Fake client: the conversation is missing, so the route returns 404 if it passes the limit. */
function clientWithoutConversation() {
  const maybeSingle = vi.fn(async () => ({ data: null, error: null }));
  const chain = { select: () => chain, eq: () => chain, maybeSingle };
  return { from: vi.fn(() => chain) };
}

let admin: ReturnType<typeof clientSemConversa>;
let session: ReturnType<typeof clientWithoutConversation>;

function postReq(headers?: HeadersInit): NextRequest {
  return new NextRequest(`http://localhost${CAMINHO}`, { method: "POST", headers });
}
const ctx = { params: Promise.resolve({ id: CONV_ID }) };

function tokenOk(): void {
  vi.mocked(validateBearerToken).mockResolvedValue({
    organizationId: ORG_ID,
    role: "agent" as never,
    actor: { type: "api_token", id: "tok-1", role: "agent" as never },
    apiTokenId: "tok-1",
    scopes: ["mcp:write"],
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  admin = clientWithoutConversation();
  session = clientWithoutConversation();
  vi.mocked(createAdminClient).mockReturnValue(admin as never);
  vi.mocked(createClient).mockResolvedValue(session as never);
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true } as never);
});

describe("POST /api/v1/conversations/[id]/media — Bearer write limit", () => {
  it("is in PUBLIC_PATHS: Bearer reaches the handler and this is the only limit", () => {
    expect(isPublicPath(CAMINHO)).toBe(true);
  });

  it("returns 429 with Retry-After above the token limit without querying the conversation", async () => {
    tokenOk();
    vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false } as never);
    const { POST } = await import("./route");
    const res = await POST(postReq({ authorization: "Bearer dsk_abc_def" }), ctx);

    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(admin.from).not.toHaveBeenCalled();
    expect(vi.mocked(checkRateLimit).mock.calls[0]?.[0]).toBe("conversation_media:tok:tok-1");
  });

  it("returns 429 above the organization limit without querying the conversation", async () => {
    tokenOk();
    vi.mocked(checkRateLimit)
      .mockResolvedValueOnce({ allowed: true } as never)
      .mockResolvedValueOnce({ allowed: false } as never);
    const { POST } = await import("./route");
    const res = await POST(postReq({ authorization: "Bearer dsk_abc_def" }), ctx);

    expect(res.status).toBe(429);
    expect(admin.from).not.toHaveBeenCalled();
    expect(vi.mocked(checkRateLimit).mock.calls[1]?.[0]).toBe(`conversation_media:org:${ORG_ID}`);
  });

  it("continues to the handler within the limit", async () => {
    tokenOk();
    const { POST } = await import("./route");
    const res = await POST(postReq({ authorization: "Bearer dsk_abc_def" }), ctx);

    expect(res.status).toBe(404);
    expect(admin.from).toHaveBeenCalledWith("conversations");
  });

  it("does not touch the counter for a browser session", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: USER_ID, idioma: "pt-BR" },
      org: { orgId: ORG_ID, name: "Org", role: "agent" },
    } as never);
    const { POST } = await import("./route");
    const res = await POST(postReq(), ctx);

    expect(res.status).toBe(404);
    expect(checkRateLimit).not.toHaveBeenCalled();
    expect(session.from).toHaveBeenCalledWith("conversations");
  });
});
