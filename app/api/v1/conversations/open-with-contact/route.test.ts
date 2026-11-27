import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveAuthDual, tetoDeEscritaDoToken } from "@/lib/api/auth-dual";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { openSharedContactConversation } from "@/lib/messaging/open-shared-contact-conversation";
import { audit } from "@/lib/audit";
import { registrarTrocaDeComando } from "@/lib/inbox/atividade-de-comando";

import { POST } from "./route";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const USER = "aaaaaaaa-3333-4000-8000-000000000003";
const CONV = "aaaaaaaa-1111-4000-8000-000000000001";
const CONTACT = "aaaaaaaa-5555-4000-8000-000000000009";
const ORG_CONVERSATION = { id: CONV, organization_id: ORG_A, contact_id: CONTACT };

type Rpc = { nome: string; params: Record<string, unknown> };

/** The client double: records the RPCs and answers whatever the case asks. */
function fakeClient(response: { data: unknown; error: { message: string } | null }): {
  cliente: SupabaseClient;
  rpcs: Rpc[];
} {
  const rpcs: Rpc[] = [];
  const client = {
    rpc: async (name: string, params: Record<string, unknown>) => {
      rpcs.push({ nome: name, params });
      if (name === "emit_event") return { data: null, error: null };
      return response;
    },
  } as unknown as SupabaseClient;
  return { cliente: client, rpcs };
}

function sessionAuthz(client: SupabaseClient) {
  return {
    ok: true as const,
    organizationId: ORG_A,
    actor: { type: "user" as const, id: USER, role: "agent" as const },
    supabase: client,
    idioma: "en" as const,
    via: "session" as const,
  };
}

function authzDeToken(client: SupabaseClient) {
  return {
    ...sessionAuthz(client),
    actor: { type: "api_token" as const, id: "aaaaaaaa-7777-4000-8000-000000000001", role: "agent" as const },
    via: "token" as const,
    scopes: ["mcp:write"],
  };
}

function request(): NextRequest {
  return new NextRequest("http://localhost/api/v1/conversations/open-with-contact", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contact_id: CONTACT }),
  });
}

const mResolve = vi.mocked(resolveAuthDual);
const mockedCap = vi.mocked(tetoDeEscritaDoToken);
const mockedSupport = vi.mocked(requireSupportWrite);
const mockedOpen = vi.mocked(openSharedContactConversation);

beforeEach(() => {
  vi.clearAllMocks();
  mockedSupport.mockResolvedValue(null);
  mockedCap.mockResolvedValue(null);
  mockedOpen.mockResolvedValue({ conversation_id: CONV, contact_id: CONTACT });
});

vi.mock("@/lib/api/auth-dual", () => ({
  resolveAuthDual: vi.fn(),
  tetoDeEscritaDoToken: vi.fn(),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({ registrarTrocaDeComando: vi.fn(async () => undefined) }));
vi.mock("@/lib/messaging/open-shared-contact-conversation", () => ({
  openSharedContactConversation: vi.fn(),
}));

describe("#3479 — opening the conversation claims the conversation with NO owner", () => {
  it("⭐ the browser session asks for the claim of the conversation it just opened", async () => {
    const { cliente: client, rpcs } = fakeClient({ data: [ORG_CONVERSATION], error: null });
    mResolve.mockResolvedValue(sessionAuthz(client));

    const res = await POST(request());
    expect(res.status).toBe(200);

    expect(rpcs).toHaveLength(2);
    expect(rpcs[0]?.nome).toBe("fn_conversation_assign");
    expect(rpcs[0]?.params).toMatchObject({
      p_organization_id: ORG_A,
      p_conversation_id: CONV,
      p_to_user_id: USER,
      p_reason: "claim",
      p_enforce_expected: true,
    });
    // `expected_assignee` does NOT go: it is the "claim if free" contract.
    // Sending it (even null) would change the meaning of the request for whoever reads the RPC.
    expect(rpcs[0]?.params).not.toHaveProperty("p_expected_assignee");
    expect(rpcs[1]?.nome).toBe("emit_event");
    expect(audit).toHaveBeenCalledOnce();
    expect(registrarTrocaDeComando).toHaveBeenCalledOnce();
    // #4019 + #3216: "Start conversation" only fills a card with NO owner. Whoever
    // decides is the database, through the `claim` reason — the request carries no 8th argument.
    expect(rpcs[0]?.params).not.toHaveProperty("p_negocio_so_sem_dono");
  });

  it("the client is the SESSION's, never the admin that opened the conversation", async () => {
    const { cliente: client, rpcs } = fakeClient({ data: [ORG_CONVERSATION], error: null });
    mResolve.mockResolvedValue(sessionAuthz(client));

    await POST(request());
    expect(rpcs).toHaveLength(2);
    expect(mockedOpen).toHaveBeenCalledOnce();
  });

  it("a server token does NOT claim on anyone's behalf", async () => {
    const { cliente: client, rpcs } = fakeClient({ data: [ORG_CONVERSATION], error: null });
    mResolve.mockResolvedValue(authzDeToken(client));

    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(rpcs).toHaveLength(0);
  });

  it("a conversation that already had an owner (zero rows) becomes no error and does not change the response", async () => {
    const { cliente: client, rpcs } = fakeClient({ data: [], error: null });
    mResolve.mockResolvedValue(sessionAuthz(client));

    const res = await POST(request());
    expect(res.status).toBe(200);
    expect(rpcs).toHaveLength(1);
    await expect(res.json()).resolves.toMatchObject({
      data: { conversation_id: CONV, contact_id: CONTACT },
    });
  });

  it("a claim failure does not break the opening (the conversation already exists)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { cliente: client } = fakeClient({ data: null, error: { message: "boom" } });
    mResolve.mockResolvedValue(sessionAuthz(client));

    const res = await POST(request());
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ data: { conversation_id: CONV } });
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("a chosen channel that is off/offline refuses with the reason, without creating and without claiming", async () => {
    const { cliente: client, rpcs } = fakeClient({ data: [ORG_CONVERSATION], error: null });
    mResolve.mockResolvedValue(sessionAuthz(client));
    mockedOpen.mockRejectedValue(new Error("session_unavailable"));

    const res = await POST(request());

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({
      error: {
        code: "state_conflict",
        message: "This channel is turned off or down. Reactivate the connection or choose another channel.",
      },
    });
    // With no open conversation there is no claim: no RPC leaves the session.
    expect(rpcs).toHaveLength(0);
  });
});
