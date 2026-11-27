import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  message: null as Record<string, unknown> | null,
  calls: [] as Array<{ table: string; update?: Record<string, unknown> }>,
  edit: vi.fn(async () => undefined),
  remove: vi.fn(async () => undefined),
  audit: vi.fn(async () => undefined),
  /** Conversation session provider (the address decision doesn't depend on it here). */
  provider: "canal-teste" as string,
  /** Address of the last inbound message, which the channel module returns in the extra-phone case. */
  chat: null as string | null,
}));

vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: "usuario-1", idioma: "pt-BR" }, org: { orgId: "org-1" } }),
}));
vi.mock("@/lib/audit", () => ({ audit: state.audit }));
vi.mock("@/lib/channels/endereco-da-ultima-recebida", () => ({
  enderecoDaUltimaRecebida: async () => state.chat,
}));
vi.mock("@/lib/channels", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  transportaMensagem: () => true,
  resolveSessionRef: () => "numero-1",
  getAdapter: () => ({
    isConfigured: () => true,
    // Returns the address of the last inbound one when the route passes it; otherwise the usual one.
    resolveRecipient: (entrada: { ultimoRecebidoChatId?: string | null }) => entrada.ultimoRecebidoChatId ?? "chat-1",
    editMessage: state.edit,
    revokeMessage: state.remove,
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const q = {
        select: () => q, eq: () => q, is: () => q, order: () => q, limit: () => q,
        update: (update: Record<string, unknown>) => { state.calls.push({ table, update }); return q; },
        // Direct `await` (update without reading back).
        then: (ok: (v: unknown) => unknown, onError?: (e: unknown) => unknown) =>
          Promise.resolve({ data: null, error: null }).then(ok, onError),
        maybeSingle: async () => ({ data: table === "messages"
          ? state.calls.some((c) => c.table === "messages" && c.update)
            ? { id: state.message?.id, body: state.message?.body, edited_at: "agora", revoked_at: null }
            : state.message
          : table === "conversations"
            ? { id: "conversa-1", contact_id: "contato-1", is_group: false, channel_session_id: "sessao-1" }
            : table === "channel_sessions"
              ? { provider: state.provider, archived_at: null }
              : { phone_number: "5511999999999", wa_identity: null, wa_lid: null }, error: null }),
      };
      return q;
    },
  }),
}));

import { DELETE, PATCH } from "./route";

const id = "11111111-1111-4111-8111-111111111111";
const ctx = { params: Promise.resolve({ id }) };
const url = `http://localhost/api/v1/messages/${id}`;

beforeEach(() => {
  state.calls.length = 0;
  state.edit.mockClear();
  state.remove.mockClear();
  state.audit.mockClear();
  state.provider = "canal-teste";
  state.chat = null;
  state.message = {
    id, organization_id: "org-1", conversation_id: "conversa-1", channel_session_id: "sessao-1",
    external_id: "ABC", direction: "outbound", type: "text", status: "sent",
    body: "antes", sent_via: "user", sent_by_user_id: "usuario-1",
    sent_at: new Date().toISOString(), revoked_at: null,
  };
});

describe("editing a sent message", () => {
    it("rejects an inbound message before calling the channel", async () => {
    state.message = { ...state.message, direction: "inbound" };
    const res = await DELETE(new NextRequest(url, { method: "DELETE" }), ctx);
    expect(res.status).toBe(403);
    expect(state.remove).not.toHaveBeenCalled();
  });

    it("edits only its own message through the channel adapter, and audits", async () => {
    const res = await PATCH(new NextRequest(url, {
      method: "PATCH", body: JSON.stringify({ text: "depois" }),
    }), ctx);
    expect(res.status).toBe(200);
    expect(state.edit).toHaveBeenCalledWith({
      organizationId: "org-1", sessionRef: "numero-1", recipient: "chat-1", externalId: "ABC", text: "depois",
    });
    expect(state.calls).toContainEqual({ table: "messages", update: expect.objectContaining({ body: "depois" }) });
    expect(state.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "message.edited", resourceId: id }));
  });

    it("the deletion trail stores the EVENT — and never the body", async () => {
    const res = await DELETE(new NextRequest(url, { method: "DELETE" }), ctx);
    expect(res.status).toBe(200);
    expect(state.audit).toHaveBeenCalledWith(expect.objectContaining({
      action: "message.revoked",
      resourceId: id,
      metadata: expect.objectContaining({
        conversation_id: "conversa-1",
        direction: "outbound",
        external_id: "ABC",
        conteudo_preservado: true,
      }),
    }));
    expect(JSON.stringify(state.audit.mock.calls)).not.toContain("antes");
  });

    it("doesn't mark it as deleted when the channel refuses", async () => {
    state.remove.mockRejectedValueOnce(new Error("recusado_403"));
    const res = await DELETE(new NextRequest(url, { method: "DELETE" }), ctx);
    expect(res.status).toBe(502);
    expect(state.calls).toEqual([]);
    expect(state.audit).not.toHaveBeenCalled();
  });
});

describe("editing a message — record with an extra phone (Spec 31 B1)", () => {
    it("with the extra-phone record, the edit goes to the number the person wrote", async () => {
    state.chat = "5531988887777@c.us";
    const res = await PATCH(new NextRequest(url, {
      method: "PATCH", body: JSON.stringify({ text: "depois" }),
    }), ctx);
    expect(res.status).toBe(200);
    expect(state.edit).toHaveBeenCalledWith(expect.objectContaining({ recipient: "5531988887777@c.us" }));
    // Sabotage: not passing `ultimoRecebidoChatId` to the route leaves the address at "chat-1"
    // (the usual one), and this test turns red.
  });
});
