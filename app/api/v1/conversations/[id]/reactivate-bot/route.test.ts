import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

import { requireRole } from "@/lib/auth/require-role";
import { returnCustomerServiceToAgent } from "@/lib/escalation/retomada";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/escalation/retomada", () => ({ returnCustomerServiceToAgent: vi.fn() }));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";

const callRoute = () =>
  POST(new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/reactivate-bot`, { method: "POST" }), {
    params: Promise.resolve({ id: CONVERSATION }),
  });

const rejectHandoff = (error: string) =>
  vi.mocked(returnCustomerServiceToAgent).mockResolvedValue({ ok: false, erro: error } as Awaited<
    ReturnType<typeof returnCustomerServiceToAgent>
  >);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: ORG, idioma: "en" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  // The route reads the conversation owner before handing back (#3436): this conversation
  // has no owner, so the owner rule does not affect the #2379 cases.
  vi.mocked(createClient).mockResolvedValue(conversationWithoutOwner() as Awaited<ReturnType<typeof createClient>>);
});

/** The only part of the client the route uses before invoking the rule: the owner. */
function conversationWithoutOwner(): Awaited<ReturnType<typeof createClient>> {
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.eq = () => b;
  b.maybeSingle = async () => ({ data: { id: CONVERSATION, assigned_to_user_id: null }, error: null });
  return { from: () => b } as unknown as Awaited<ReturnType<typeof createClient>>;
}

describe("reactivate-bot — 'always human support' contact (#2379)", () => {
  it("marked contact: 409 explains what to do, never says 'Support handed back'", async () => {
    rejectHandoff("contato_sempre_humano");
    const response = await callRoute();
    const body = await response.json();
    expect(response.status).toBe(409);
    expect(body.error.code).toBe("state_conflict");
    expect(body.error.message).toContain("For the AI to handle it again, remove the mark on the contact's profile.");
    expect(body.error.message).not.toContain("Atendimento devolvido");
  });

  it("contact read failed: 500 says nothing was changed", async () => {
    rejectHandoff("contact_state_unreadable");
    const response = await callRoute();
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body.error.message).toContain("Could not check this conversation's contact — nothing was changed.");
    expect(body.error.message).not.toContain("Atendimento devolvido");
  });

  it("control: a failed resume signal still says the handback happened", async () => {
    rejectHandoff("resume_signal_failed");
    const response = await callRoute();
    const body = await response.json();
    expect(response.status).toBe(500);
    expect(body.error.message).toContain("Support handed back, but the signal to resume follow-up failed — try again.");
  });
});
