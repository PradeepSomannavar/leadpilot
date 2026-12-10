import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";

const state = vi.hoisted(() => ({ podeControlar: false, efeito: vi.fn(), auditoria: vi.fn() }));
const ORG = "25420000-0000-4000-8000-000000000001";
const ID = "25420000-4444-4000-8000-000000000001";
const OWNER = "25420000-1111-4000-8000-000000000001";
const COLLEAGUE = "25420000-1111-4000-8000-000000000002";
const conversation = { id: ID, organization_id: ORG, assigned_to_user_id: OWNER, service_revision: 1, contacts: { is_personal: false } };

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: state.auditoria }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: async () => ({ ok: true, user: { id: COLLEAGUE, idioma: "pt-BR" }, org: { orgId: ORG, role: "agent" } }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: state.efeito }) }));

function session() {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: conversation, error: null }) };
  return { from: () => q, rpc: async () => ({ data: state.podeControlar, error: null }) } as unknown as SupabaseClient;
}
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => session() }));

import { POST } from "@/app/api/v1/conversations/[id]/close/route";
import { patchConversationHandler } from "@/app/api/v1/conversations/_handler";

beforeEach(() => {
  state.podeControlar = false;
  vi.clearAllMocks();
  state.efeito.mockResolvedValue({ data: conversation, error: null });
});

describe("invitation does not extend the authority to close or change status (#2542)", () => {
  it("POST /close refuses the guest before the service role effect", async () => {
    const answer = await POST(new NextRequest(`http://localhost/api/v1/conversations/${ID}/close`, { method: "POST" }), { params: Promise.resolve({ id: ID }) });
    expect(answer.status).toBe(403);
    expect(state.efeito).not.toHaveBeenCalled();
    expect(state.auditoria).not.toHaveBeenCalled();
  });

  it("Status PATCH refuses the same guest before the service role effect", async () => {
    await expect(patchConversationHandler(session(), { organization_id: ORG, actor: { type: "user", id: COLLEAGUE }, requestId: "teste" }, ID, { status: "closed" })).rejects.toMatchObject({ status: 403 });
    expect(state.efeito).not.toHaveBeenCalled();
  });

  it("preserves the previous control of those who already had scope, even without being the owner", async () => {
    state.podeControlar = true;
    const answer = await POST(new NextRequest(`http://localhost/api/v1/conversations/${ID}/close`, { method: "POST" }), { params: Promise.resolve({ id: ID }) });
    expect(answer.status).toBe(200);
    expect(state.efeito).toHaveBeenCalledOnce();
  });
});
