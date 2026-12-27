import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "22222222-2222-4222-8222-222222222222";

let rpcCalls: Array<{ funcao: string; args: Record<string, unknown> }> = [];

function fakeUserClient() {
  const q = {
    select: () => q,
    update: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: { id: CONVERSATION, usable_for_rag: true }, error: null }),
  };
  return { from: () => q };
}

const sendToggle = (enabled: boolean) =>
  POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/usable-for-rag`, {
      method: "POST",
      body: JSON.stringify({ enabled }),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSATION }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  rpcCalls = [];
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: "u1", idioma: "en" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue(
    fakeUserClient() as unknown as Awaited<ReturnType<typeof createClient>>,
  );
  vi.mocked(createAdminClient).mockReturnValue({
    rpc: async (fnName: string, args: Record<string, unknown>) => {
      rpcCalls.push({ funcao: fnName, args });
      return { data: 3, error: null };
    },
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(audit).mockResolvedValue(undefined);
});

describe("usable-for-rag: unchecking removes the already-learned excerpts", () => {
  it("unchecking removes with the session's org, and carries the count to the response and the audit", async () => {
    const response = await sendToggle(false);
    expect(response.status).toBe(200);
    expect(rpcCalls).toEqual([
      { funcao: "fn_conversation_removes_rag_chunks", args: { p_org: ORG, p_conversation: CONVERSATION } },
    ]);
    const body = (await response.json()) as { data: { trechos_removidos?: number } };
    expect(body.data.trechos_removidos).toBe(3);
    expect(vi.mocked(audit).mock.calls[0]?.[0]?.metadata).toMatchObject({
      enabled: false,
      trechos_removidos: 3,
    });
  });

  it("checking removes nothing", async () => {
    const response = await sendToggle(true);
    expect(response.status).toBe(200);
    expect(rpcCalls).toEqual([]);
    expect(vi.mocked(audit).mock.calls[0]?.[0]?.metadata).not.toHaveProperty("trechos_removidos");
  });

  it("a removal failure becomes 500, not a 200 that promises what it did not do", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      rpc: async () => ({ data: null, error: { message: "boom" } }),
    } as unknown as ReturnType<typeof createAdminClient>);
    const response = await sendToggle(false);
    expect(response.status).toBe(500);
    expect(audit).not.toHaveBeenCalled();
  });
});
