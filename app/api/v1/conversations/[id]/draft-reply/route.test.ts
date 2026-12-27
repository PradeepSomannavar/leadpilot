import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const deps = vi.hoisted(() => ({
  requireRole: vi.fn(),
  createClient: vi.fn(),
  pool: vi.fn(),
  listar: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock("@/lib/auth/require-role", () => ({ requireRole: deps.requireRole }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/supabase/server", () => ({ createClient: deps.createClient }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: deps.pool }));
vi.mock("@/lib/agent-engine/agent/request-deps", () => ({ requestTurnDeps: () => ({}) }));
vi.mock("@/lib/agent-engine/agent/reply-drafts", () => ({ generateReplyDraft: vi.fn() }));
vi.mock("@/lib/agent-engine/agent/suggestions-of-the-conversation", () => ({
  listConversationSuggestions: deps.listar,
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/i18n/dicionario", () => ({ translate: (text: string) => text }));

import { GET } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "22222222-2222-4222-8222-222222222222";

function request() {
  return new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/draft-reply`);
}

function routeContext(id = CONVERSATION) {
  return { params: Promise.resolve({ id }) };
}

/** GET's type allows `undefined` (the context response is optional); the test requires a response. */
async function callGet() {
  const response = await GET(request(), routeContext());
  if (!response) throw new Error("o GET não devolveu resposta");
  return response;
}

/** The Supabase chain used by the route: from().select().eq().eq().maybeSingle(). */
function conversationInDatabase(found: boolean) {
  const eq = vi.fn(() => chain);
  const chain = { select: vi.fn(() => chain), eq, maybeSingle: deps.maybeSingle };
  deps.createClient.mockResolvedValue({ from: vi.fn(() => chain) });
  deps.maybeSingle.mockResolvedValue({
    data: found ? { id: CONVERSATION, contact_id: "c1", channel_session_id: "s1" } : null,
    error: null,
  });
  return eq;
}

beforeEach(() => {
  vi.clearAllMocks();
  deps.requireRole.mockResolvedValue({
    ok: true,
    user: { id: "user-1", idioma: "pt-BR" },
    org: { orgId: ORG },
  });
  deps.pool.mockReturnValue({ tag: "pool" });
});

describe("GET /api/v1/conversations/[id]/draft-reply", () => {
  it("returns conversation suggestions scoped to the requesting user's organization", async () => {
    const eq = conversationInDatabase(true);
    const rows = [{ id: "d1", status: "failed" }];
    deps.listar.mockResolvedValue(rows);

    const response = await callGet();

    expect(response.status).toBe(200);
    expect(eq).toHaveBeenCalledWith("organization_id", ORG);
    expect(eq).toHaveBeenCalledWith("id", CONVERSATION);
    expect(deps.listar).toHaveBeenCalledTimes(1);
    expect(deps.listar).toHaveBeenCalledWith({ tag: "pool" }, ORG, CONVERSATION);
    expect(await response.json()).toEqual({ data: { drafts: rows } });
  });

  it("returns 404 for another organization's conversation without querying suggestions", async () => {
    conversationInDatabase(false);

    const response = await callGet();

    expect(response.status).toBe(404);
    expect(deps.listar).not.toHaveBeenCalled();
  });
});
