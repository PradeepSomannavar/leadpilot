import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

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
const CURRENT_USER = "22222222-2222-4222-8222-222222222222";
const COLLEAGUE = "33333333-3333-4333-8333-333333333333";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";

function setSession(role: string, language = "pt-BR") {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: CURRENT_USER, idioma: language },
    org: { orgId: ORG, role },
  } as Awaited<ReturnType<typeof requireRole>>);
}

function conversationWithOwner(ownerId: string | null) {
  const b: Record<string, unknown> = {};
  b.select = () => b;
  b.eq = () => b;
  b.maybeSingle = async () => ({ data: { id: CONVERSATION, assigned_to_user_id: ownerId }, error: null });
  vi.mocked(createClient).mockResolvedValue({ from: () => b } as never);
}

const callRoute = () =>
  POST(new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/reactivate-bot`, { method: "POST" }), {
    params: Promise.resolve({ id: CONVERSATION }),
  });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(returnCustomerServiceToAgent).mockResolvedValue({
    ok: true,
    conversationId: CONVERSATION,
    jaEstavaComOAgente: false,
    continuidade: {
      houveAtendimentoHumano: true,
      resumo: "",
      decisoes: [],
      notas: [],
      chamados: [],
      pendenciaComOCliente: null,
    },
  } as Awaited<ReturnType<typeof returnCustomerServiceToAgent>>);
});

describe("reactivate-bot and conversation ownership (#3436)", () => {
  it("agent on ANOTHER agent's conversation: 403 and no handback", async () => {
    setSession("agent");
    conversationWithOwner(COLLEAGUE);
    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error.code).toBe("forbidden");
    expect(body.error.message).toContain("another agent");
    expect(returnCustomerServiceToAgent).not.toHaveBeenCalled();
  });

  it("the denial uses the requester's language (Spanish), not Portuguese", async () => {
    setSession("agent", "es");
    conversationWithOwner(COLLEAGUE);
    const response = await callRoute();
    const body = await response.json();

    expect(response.status).toBe(403);
    expect(body.error.message).toBe(
      "This conversation belongs to another agent. Ask a manager or take over the conversation.",
    );
  });

  it("CONTROL: agent on an unowned conversation hands it back (200)", async () => {
    setSession("agent");
    conversationWithOwner(null);
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(returnCustomerServiceToAgent).toHaveBeenCalledTimes(1);
  });

  it("CONTROL: agent on their OWN conversation hands it back (200)", async () => {
    setSession("agent");
    conversationWithOwner(CURRENT_USER);
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(returnCustomerServiceToAgent).toHaveBeenCalledTimes(1);
  });

  it("CONTROL: manager hands back a colleague's conversation (200)", async () => {
    setSession("manager");
    conversationWithOwner(COLLEAGUE);
    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(returnCustomerServiceToAgent).toHaveBeenCalledTimes(1);
  });
});
