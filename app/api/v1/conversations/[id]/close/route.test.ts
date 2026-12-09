import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { returnCustomerServiceToAgent } from "@/lib/escalation/retomada";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

import { POST } from "./route";

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/escalation/retomada", () => ({ returnCustomerServiceToAgent: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const AGENT = "22222222-2222-4222-8222-222222222222";
const COLLEAGUE = "33333333-3333-4333-8333-333333333333";

const CLOSED_CONVERSATION = {
  id: CONVERSATION,
  organization_id: ORG,
  status: "closed",
  service_revision: 7,
  assigned_to_user_id: null,
};

function callRoute(body: Record<string, unknown> = {}): Promise<Response> {
  return POST(
    new NextRequest(`http://localhost/api/v1/conversations/${CONVERSATION}/close`, {
      method: "POST",
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
    { params: Promise.resolve({ id: CONVERSATION }) },
  );
}

type ResponseBody = { data: Record<string, unknown> & { devolucao?: { ok: boolean; motivo?: string } } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSupportWrite).mockResolvedValue(null);
  vi.mocked(requireRole).mockResolvedValue({
    ok: true,
    user: { id: AGENT, idioma: "en" },
    org: { orgId: ORG, role: "agent" },
  } as Awaited<ReturnType<typeof requireRole>>);
  vi.mocked(createClient).mockResolvedValue({
    from: () => ({
      select: () => ({
        eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: CLOSED_CONVERSATION, error: null }) }) }),
      }),
    }),
    // `exigirControleDaConversa` (main) calls `fn_can_view_conversation` for
    // conversations WITHOUT a human owner; `true` means this agent can close it.
    rpc: async () => ({ data: true, error: null }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  vi.mocked(createAdminClient).mockReturnValue({
    rpc: async () => ({ data: CLOSED_CONVERSATION, error: null }),
  } as unknown as ReturnType<typeof createAdminClient>);
  vi.mocked(returnCustomerServiceToAgent).mockResolvedValue({
    ok: true,
    conversationId: CONVERSATION,
    jaEstavaComOAgente: false,
    continuidade: { houveAtendimentoHumano: false, resumo: "", decisoes: [], notas: [] },
  } as unknown as Awaited<ReturnType<typeof returnCustomerServiceToAgent>>);
});

describe("close — closing without a choice does not return control", () => {
  it("closes without calling the rule when the key is absent; response stays unchanged", async () => {
    const res = await callRoute({ expected_revision: 7 });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.id).toBe(CONVERSATION);
    expect(returnCustomerServiceToAgent, "quem não pediu não pode ganhar devolução").not.toHaveBeenCalled();
    expect(Object.keys(responseBody.data)).not.toContain("devolucao");
  });

  it("does not return control for an empty body from an older client", async () => {
    const res = await callRoute();
    expect(res.status).toBe(200);
    expect(returnCustomerServiceToAgent).not.toHaveBeenCalled();
  });

  it("keeps control with the team (`false`), closes, and does not call the rule", async () => {
    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: false });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toBeUndefined();
    expect(returnCustomerServiceToAgent).not.toHaveBeenCalled();
  });
});

describe("close — 'Return to automation when closing' (checked by default)", () => {
  it("calls the SAME rule as the button with the conversation, organization, and human actor", async () => {
    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: true });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toEqual({ ok: true });
    expect(returnCustomerServiceToAgent).toHaveBeenCalledTimes(1);
    const [dependencies, input] = vi.mocked(returnCustomerServiceToAgent).mock.calls[0]!;
    expect(dependencies.organizationId).toBe(ORG);
    expect(dependencies.actor).toEqual({ type: "user", id: AGENT, role: "agent" });
    expect(input).toEqual({ conversationId: CONVERSATION, expectedAssignee: null });
    // No automatic source: the person returned control by closing the conversation.
    expect(input.origem).toBeUndefined();
  });

  it("with a 'always human service' contact, the conversation closes, the lock REMAINS, and no error is logged", async () => {
    vi.mocked(returnCustomerServiceToAgent).mockResolvedValue({
      ok: false,
      erro: "contato_sempre_humano",
    } as Awaited<ReturnType<typeof returnCustomerServiceToAgent>>);

    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: true });
    const responseBody = (await res.json()) as ResponseBody;

    // 200, not 409: closing SUCCEEDED. The UI needs to know that AI did not
    // resume, and that is what the response body reports.
    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toEqual({ ok: false, motivo: "contato_sempre_humano" });
    expect(logger.error, "recusa esperada não é defeito de banco").not.toHaveBeenCalled();
  });

  it("a database error during return does not prevent closing but is logged", async () => {
    vi.mocked(returnCustomerServiceToAgent).mockResolvedValue({
      ok: false,
      erro: "assignment_conflict",
      detalhe: "deadlock detected",
    } as Awaited<ReturnType<typeof returnCustomerServiceToAgent>>);

    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: true });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toEqual({ ok: false, motivo: "assignment_conflict" });
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("does NOT return control when closing fails (stale revision): 409 without changing the lock", async () => {
    vi.mocked(createAdminClient).mockReturnValue({
      rpc: async () => ({ data: null, error: { code: "PT409", message: "rev" } }),
    } as unknown as ReturnType<typeof createAdminClient>);

    const res = await callRoute({ expected_revision: 6, devolver_ao_automatico: true });

    expect(res.status).toBe(409);
    expect(returnCustomerServiceToAgent, "devolver uma conversa que não fechou desfaria o 409").not.toHaveBeenCalled();
  });
});

describe("close — returning control follows the button's assignee rule", () => {
  function colleagueConversation(role: "agent" | "manager") {
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: AGENT, idioma: "en" },
      org: { orgId: ORG, role },
    } as Awaited<ReturnType<typeof requireRole>>);
    vi.mocked(createClient).mockResolvedValue({
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { ...CLOSED_CONVERSATION, assigned_to_user_id: COLLEAGUE },
                error: null,
              }),
            }),
          }),
        }),
      }),
      // Anyone who can view can close; closing itself is not what is denied.
      rpc: async () => ({ data: true, error: null }),
    } as unknown as Awaited<ReturnType<typeof createClient>>);
  }

  it("an agent closing a colleague's conversation with 'return' closes it but does NOT release the lock", async () => {
    colleagueConversation("agent");

    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: true });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toEqual({ ok: false, motivo: "conversa_de_outro_atendente" });
    expect(returnCustomerServiceToAgent, "agente não devolve conversa de colega").not.toHaveBeenCalled();
  });

  it("a manager closing a colleague's conversation returns control only if the assignee is unchanged", async () => {
    colleagueConversation("manager");

    const res = await callRoute({ expected_revision: 7, devolver_ao_automatico: true });
    const responseBody = (await res.json()) as ResponseBody;

    expect(res.status).toBe(200);
    expect(responseBody.data.devolucao).toEqual({ ok: true });
    const [, input] = vi.mocked(returnCustomerServiceToAgent).mock.calls[0]!;
    expect(input).toEqual({ conversationId: CONVERSATION, expectedAssignee: COLLEAGUE });
  });
});
