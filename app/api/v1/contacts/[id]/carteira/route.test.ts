import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fail } from "@/lib/api/wrappers";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  rpc: vi.fn(),
  audit: vi.fn(),
  contato: vi.fn(),
  /** Contact conversations, read before and after the change (#3732). */
  conversas: vi.fn(),
  /** The conversation timeline (`registrarTrocaDeComando`). */
  atividade: vi.fn(),
  contatoAdmin: vi.fn(),
  vinculo: vi.fn(),
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: mocks.auth }));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit, isServiceRoleConfigured: () => true }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === "contacts") return mocks.contatoAdmin();
      if (table === "user_organizations") return mocks.vinculo();
      return mocks.conversas();
    },
  }),
}));
vi.mock("@/lib/inbox/atividade-de-comando", () => ({
  registrarTrocaDeComando: mocks.atividade,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ from: () => mocks.contato() }),
}));

import { GET, PATCH } from "./route";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "c0000000-0000-4000-8000-000000000001";
const OWNER = "22222222-2222-4222-8222-222222222222";
/** The human agent asking the question in #3746: "can I change this customer?". */
const AGENT = "33333333-3333-4333-8333-333333333333";
const OTHER_AGENT = "44444444-4444-4444-8444-444444444444";

/** Reads the previous value for audit, chaining both `.eq` calls as the route does. */
function currentContact(portfolio: string | null = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { id: CONTACT, carteira_user_id: portfolio }, error: null }),
  };
  return chain;
}

function adminContact(portfolio: string | null = null) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({ data: { carteira_user_id: portfolio }, error: null }),
  };
  return chain;
}

/** The owner's membership (`donoQualificado`), used by GET for `qualificado`. */
function qualifyingMembership() {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: async () => ({
      data: { role: "agent", accepted_at: "2026-01-01T00:00:00Z", revoked_at: null },
      error: null,
    }),
  };
  return chain;
}

function fakeConversations(rows: Array<Record<string, unknown>> = []) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = () => chain;
  chain.then = (ok: (v: unknown) => unknown, err: (e: unknown) => unknown) =>
    Promise.resolve({ data: rows, error: null }).then(ok, err);
  return chain;
}

function patchRequest(owner: string | null) {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/carteira`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dono_user_id: owner }),
  });
}

/** The portfolio GET supplies the contact record's card (#2591/#3746). */
function getRequest() {
  return new NextRequest(`http://localhost/api/v1/contacts/${CONTACT}/carteira`, { method: "GET" });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.contato.mockReturnValue(currentContact());
  mocks.conversas.mockReturnValue(fakeConversations());
  // With no saved owner and no assigned conversation, ownership (#3746) is
  // available only to `manager`+ unless a case sets up otherwise.
  mocks.contatoAdmin.mockReturnValue(adminContact());
  mocks.vinculo.mockReturnValue(qualifyingMembership());
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.auth.mockResolvedValue({
    ok: true,
    user: { id: OWNER, idioma: "pt-BR" },
    org: { orgId: ORG, name: "Org", role: "manager" },
  });
});

describe("#3026 — portfolio writes require agent+", () => {
  it("enforces `agent`+ on the server, not in the UI", async () => {
    await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(mocks.auth).toHaveBeenCalledWith("agent", expect.objectContaining({ resource: "contacts" }));
  });

  it("returns the rejection without touching the database when authorization is DENIED", async () => {
    // The canonical 403 that `requireRole` returns for a viewer/agent.
    mocks.auth.mockResolvedValue({
      ok: false,
      response: fail("forbidden_role", "Seu papel não permite esta ação.", 403),
    });

    const response = await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("forbidden_role");
    // No writes before authorization: neither the RPC nor the audit.
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("writes as `manager` through the portfolio database function used by the contact record", async () => {
    const response = await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fn_definir_carteira_do_cliente",
      expect.objectContaining({ p_org: ORG, p_actor: OWNER, p_contact: CONTACT, p_dono: OWNER }),
    );
  });
});

describe("#3732 — the portfolio records a change of number", () => {
  it("⭐ a conversation that changes numbers gets a \"Continues through {nome}'s number\" entry", async () => {
    mocks.conversas
      .mockReturnValueOnce(
        fakeConversations([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: null }]),
      )
      .mockReturnValueOnce(
        fakeConversations([
          { id: "conv-1", channel_session_id: "numero-b", assigned_to_user_name: "Bruno Vendedor" },
        ]),
      );

    const response = await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect(mocks.atividade).toHaveBeenCalledTimes(1);
    expect(mocks.atividade).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "conv-1",
        contactId: CONTACT,
        tipo: "conversation_transferred",
        motivo: "Continues through Bruno Vendedor's number",
        payload: { numero_anterior: "numero-a", numero_novo: "numero-b" },
      }),
    );
  });

  it("CONTROL: a conversation that keeps the same number gets no entry", async () => {
    mocks.conversas
      .mockReturnValueOnce(
        fakeConversations([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: null }]),
      )
      .mockReturnValueOnce(
        fakeConversations([{ id: "conv-1", channel_session_id: "numero-a", assigned_to_user_name: "Bruno Vendedor" }]),
      );

    await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(mocks.atividade).not.toHaveBeenCalled();
  });

  it("CONTROL: removing the customer from the portfolio (null owner) records no number change", async () => {
    await PATCH(patchRequest(null), { params: Promise.resolve({ id: CONTACT }) });

    expect(mocks.atividade).not.toHaveBeenCalled();
  });
});

describe("#3746 — portfolio for a customer the human agent already serves", () => {
  /** A human agent session, the new case in the issue. */
  function asAgent() {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: AGENT, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
  }

  it("⭐ the `agent` who owns the CONVERSATION can write: 200 and the database function uses that agent", async () => {
    asAgent();
    mocks.conversas.mockReturnValue(
      fakeConversations([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: AGENT,
        },
      ]),
    );

    const response = await PATCH(patchRequest(AGENT), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith(
      "fn_definir_carteira_do_cliente",
      expect.objectContaining({ p_org: ORG, p_actor: AGENT, p_contact: CONTACT, p_dono: AGENT }),
    );
    expect(mocks.audit).toHaveBeenCalledTimes(1);
  });

  it("an `agent` who already has the CONTACT in their portfolio can write without conversation ownership", async () => {
    asAgent();
    mocks.contatoAdmin.mockReturnValue(adminContact(AGENT));

    const response = await PATCH(patchRequest(null), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });

  it("⭐ an `agent` who does NOT own the contact gets 403 `fora_da_posse` and nothing changes", async () => {
    asAgent();
    // The conversation belongs to SOMEONE ELSE, as does the portfolio holding the contact.
    mocks.conversas.mockReturnValue(
      fakeConversations([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: OTHER_AGENT,
        },
      ]),
    );
    mocks.contatoAdmin.mockReturnValue(adminContact(OTHER_AGENT));

    const response = await PATCH(patchRequest(AGENT), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe("fora_da_posse");
    // No writes before authorization, and no timeline entry for a change that
    // didn't happen.
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
    expect(mocks.atividade).not.toHaveBeenCalled();
  });

  it("⭐ doc 250 (1-B): an `agent` who owns the CONVERSATION cannot remove the customer from ANOTHER agent's portfolio", async () => {
    asAgent();
    // The agent owns the conversation, but the contact is already in a colleague's portfolio.
    mocks.conversas.mockReturnValue(
      fakeConversations([
        {
          id: "conv-1",
          channel_session_id: "numero-a",
          assigned_to_user_name: null,
          assigned_to_user_id: AGENT,
        },
      ]),
    );
    mocks.contatoAdmin.mockReturnValue(adminContact(OTHER_AGENT));

    const response = await PATCH(patchRequest(AGENT), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(403);
    expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
      "carteira_permissao_negada",
    );
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("CONTROL: a `manager` can still write without ownership (regression check)", async () => {
    // `beforeEach` already creates a `manager` session with no ownership.
    const response = await PATCH(patchRequest(OWNER), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
});

describe("#3746 — the card knows whether changes are permitted (#pode_alterar)", () => {
  it("returns `pode_alterar: true` to the `agent` who owns the customer", async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: AGENT, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
    mocks.contato.mockReturnValue(currentContact(AGENT));
    mocks.conversas.mockReturnValue(
      fakeConversations([{ id: "conv-1", assigned_to_user_id: AGENT }]),
    );

    const response = await GET(getRequest(), { params: Promise.resolve({ id: CONTACT }) });

    expect(response.status).toBe(200);
    expect((await response.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: true },
    });
  });

  it("returns `pode_alterar: false` to an `agent` outside the customer (the selector is hidden)", async () => {
    mocks.auth.mockResolvedValue({
      ok: true,
      user: { id: AGENT, idioma: "pt-BR" },
      org: { orgId: ORG, name: "Org", role: "agent" },
    });
    mocks.contatoAdmin.mockReturnValue(adminContact(OTHER_AGENT));

    const response = await GET(getRequest(), { params: Promise.resolve({ id: CONTACT }) });

    expect((await response.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: false },
    });
  });

  it("CONTROL: returns `pode_alterar: true` to a `manager` without an owner or conversation", async () => {
    const response = await GET(getRequest(), { params: Promise.resolve({ id: CONTACT }) });

    expect((await response.json()) as { data: { pode_alterar: boolean } }).toMatchObject({
      data: { pode_alterar: true },
    });
  });
});
