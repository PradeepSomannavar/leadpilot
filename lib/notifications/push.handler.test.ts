import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PushPayload } from "./push_payload";

const state = { vapidPronto: false };
vi.mock("@/lib/notifications/vapid", () => ({
  vapidPronto: () => state.vapidPronto,
}));

const sendPushOfOrgMock = vi.fn(async (_organizationId: string, _payload: PushPayload) => ({ sent: 1, gone: 0 }));
const sendPushOnUserMock = vi.fn(
  async (_organizationId: string, _userId: string | null, _payload: PushPayload) => ({ sent: 0, gone: 0 }),
);
const sendPushAWhoSeesAConversationMock = vi.fn(
  async (
    _organizationId: string,
    _conversationId: string,
    _payload: PushPayload,
    _onlyUsers?: ReadonlyArray<string>,
  ) => ({ sent: 1, gone: 0 }),
);


const loadRecipientsMock = vi.fn(
  async (
    ..._args: unknown[]
  ): Promise<{ tipo: "todos" } | { tipo: "restrito"; userIds: string[] } | { tipo: "ninguem" } | null> => ({
    tipo: "todos",
  }),
);
vi.mock("./destinatarios-da-mensagem", () => ({
  carregarDestinatariosDaMensagem: (...args: unknown[]) => loadRecipientsMock(...args),
}));
vi.mock("@/lib/branding/saida", () => ({
  outputBranding: async () => ({ nome: "Branding" }),
}));
vi.mock("./web_push", () => ({
  enviarPushDaOrg: (organizationId: string, payload: PushPayload) => sendPushOfOrgMock(organizationId, payload),
  enviarPushAoUsuario: (organizationId: string, userId: string | null, payload: PushPayload) =>
    sendPushOnUserMock(organizationId, userId, payload),
  enviarPushAQuemVeAConversa: (
    organizationId: string,
    conversationId: string,
    payload: PushPayload,
    onlyUsers?: ReadonlyArray<string>,
  ) => sendPushAWhoSeesAConversationMock(organizationId, conversationId, payload, onlyUsers),
}));

const fromMock = vi.fn();
function withoutRow() {
  const q: Record<string, unknown> = {};
  Object.assign(q, {
    select: () => q,
    eq: () => q,
    maybeSingle: async () => ({ data: null, error: null }),
  });
  return q;
}
const createAdminClientMock = vi.fn(() => ({ from: fromMock }) as unknown);
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => createAdminClientMock(),
}));

import { webPushInboundHandler } from "./push.handler";

function groupRow(payload: Record<string, unknown> = {}) {
  return {
    id: "e-grupo",
    organization_id: "org1",
    event_type: "message.group_received",
    entity_kind: "message",
    entity_id: "m-grupo",
    payload: { conversation_id: "conv-1", contact_id: "contato-placeholder-grupo", body_preview: "bom dia, grupo", type: "text", ...payload },
    metadata: {},
    consumed_by: [],
    attempts: 0,
  };
}

describe("webPushInboundHandler", () => {
  beforeEach(() => {
    state.vapidPronto = false;
    sendPushOfOrgMock.mockClear();
    sendPushOnUserMock.mockClear();
    sendPushAWhoSeesAConversationMock.mockClear();
    loadRecipientsMock.mockClear();
    createAdminClientMock.mockClear();
    fromMock.mockReset();
    fromMock.mockImplementation(withoutRow);
  });

  it("pula when VAPID nãthe está configurado", async () => {
    const result = await webPushInboundHandler.handle({
      id: "e1",
      organization_id: "org",
      event_type: "message.received",
      entity_kind: "message",
      entity_id: "m1",
      payload: { conversation_id: "c1", body_preview: "oi", type: "text" },
      metadata: {},
      consumed_by: [],
      attempts: 0,
    });
    expect(result.status).toBe("skipped");
    expect(result.detail).toBe("vapid_ausente");
  });

  describe("message recebida (message.received) — só the quem pode ver the conversation", () => {
    beforeEach(() => {
      state.vapidPronto = true;
    });

    function inboundRow(payload: Record<string, unknown> = {}) {
      return {
        id: "e-1a1",
        organization_id: "org1",
        event_type: "message.received",
        entity_kind: "message",
        entity_id: "m-1a1",
        payload: { conversation_id: "conv-de-a", body_preview: "oi", type: "text", ...payload },
        metadata: {},
        consumed_by: [],
        attempts: 0,
      };
    }

    it("envia pelas inscrições that veem the conversation, NEVER by the organizaçãthe inteira", async () => {
      const result = await webPushInboundHandler.handle(inboundRow());

      expect(result.status).toBe("ok");
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).toHaveBeenCalledTimes(1);
      const [orgId, conversationId] = sendPushAWhoSeesAConversationMock.mock.calls[0]!;
      expect(orgId).toBe("org1");
      expect(conversationId).toBe("conv-de-a");
    });

    it("without conversation_id nãthe envia the ninguém", async () => {
      const result = await webPushInboundHandler.handle(inboundRow({ conversation_id: undefined }));

      expect(result).toMatchObject({ status: "skipped", detail: "sem_conversa" });
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).not.toHaveBeenCalled();
    });
  });

  describe("grupo (message.group_received) — NEVER the cópia of the 1:1", () => {
    beforeEach(() => {
      state.vapidPronto = true;
    });

    it("título é the cópia of grupo, href aponta pra conversation, envia só the quem vê the conversation", async () => {
      const result = await webPushInboundHandler.handle(groupRow());

      expect(result.status).toBe("ok");
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).toHaveBeenCalledTimes(1);
      const [orgId, conversationId, payload, onlyUsers] = sendPushAWhoSeesAConversationMock.mock.calls[0]!;
      expect(orgId).toBe("org1");
      expect(conversationId).toBe("conv-1");

      expect(onlyUsers).toBeUndefined();
      expect(payload).toMatchObject({
        title: "New message in the group",
        href: "/app/inbox?id=conv-1",
      });
      // Nunca o desfecho do 1:1 ("Nova mensagem" quando não há nome de contato).
      expect(payload.title).not.toBe("New message");
      expect(sendPushOnUserMock).not.toHaveBeenCalled();
    });

    it("nãthe busca name/avatar of the contact — `contacts` NEVER é lido", async () => {
      await webPushInboundHandler.handle(groupRow());
      expect(fromMock).not.toHaveBeenCalledWith("contacts");
    });

    it("without conversation_id nãthe envia the ninguém (mesma régua of the 1:1)", async () => {
      const result = await webPushInboundHandler.handle(groupRow({ conversation_id: undefined }));
      expect(result).toMatchObject({ status: "skipped", detail: "sem_conversa" });
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).not.toHaveBeenCalled();
    });
  });
  describe("message recebida (message.received) — responsável + admins, or all", () => {

    function inboundRow(payload: Record<string, unknown> = {}) {
      return {
        id: "e-in",
        organization_id: "org1",
        event_type: "message.received",
        entity_kind: "message",
        entity_id: "m-in",
        payload: { conversation_id: "conv-1", body_preview: "oi", type: "text", ...payload },
        metadata: {},
        consumed_by: [],
        attempts: 0,
      };
    }

    beforeEach(() => {
      state.vapidPronto = true;
    });

    it("conversation without responsável → all the that podem ver the conversation", async () => {
      loadRecipientsMock.mockResolvedValueOnce({ tipo: "todos" });
      const result = await webPushInboundHandler.handle(inboundRow());
      expect(result.status).toBe("ok");
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).toHaveBeenCalledTimes(1);
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![3]).toBeUndefined();
    });

    it("conversation with responsável → push SÓ for the lista decidida (responsável + admins)", async () => {
      loadRecipientsMock.mockResolvedValueOnce({ tipo: "restrito", userIds: ["u-ana", "u-admin"] });
      const result = await webPushInboundHandler.handle(inboundRow());
      expect(result.status).toBe("ok");
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).toHaveBeenCalledTimes(1);
      const [orgId, conversationId, payload, userIds] = sendPushAWhoSeesAConversationMock.mock.calls[0]!;
      expect(orgId).toBe("org1");
      expect(conversationId).toBe("conv-1");
      expect(userIds).toEqual(["u-ana", "u-admin"]);
      expect(payload).toMatchObject({ body: "oi" });

      expect(loadRecipientsMock.mock.calls[0]!.slice(1)).toEqual(["org1", "conv-1", null]);
    });

    it("failure to the decidir → cai for all the that podem ver (aviso the more incomoda; the less perde cliente)", async () => {
      loadRecipientsMock.mockRejectedValueOnce(new Error("banco fora"));
      const result = await webPushInboundHandler.handle(inboundRow());
      expect(result.status).toBe("ok");
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![3]).toBeUndefined();
    });

    it("conversation nãthe encontrada (null) → all the that podem ver; evento without conversation → ninguém", async () => {
      loadRecipientsMock.mockResolvedValueOnce(null);
      await webPushInboundHandler.handle(inboundRow());
      await webPushInboundHandler.handle(inboundRow({ conversation_id: undefined }));
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).toHaveBeenCalledTimes(1);

      expect(loadRecipientsMock).toHaveBeenCalledTimes(1);
    });

    it("the IA conduz ('ninguem') → none push, without read the contact", async () => {
      loadRecipientsMock.mockResolvedValueOnce({ tipo: "ninguem" });
      const result = await webPushInboundHandler.handle(inboundRow({ contact_id: "ct-1" }));
      expect(result).toMatchObject({ status: "skipped", detail: "ia_conduz" });
      expect(sendPushAWhoSeesAConversationMock).not.toHaveBeenCalled();
      expect(fromMock).not.toHaveBeenCalledWith("contacts");
    });

    it("grupo NÃthe passes by the regra of responsável — só by the of visibilidade", async () => {
      await webPushInboundHandler.handle(groupRow());
      expect(loadRecipientsMock).not.toHaveBeenCalled();
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![3]).toBeUndefined();
    });
  });

  describe("mençãthe (user.mentioned) — só if the mencionado pode ver the conversation", () => {
    const WHO_SEES = "user-que-ve";
    beforeEach(() => {
      state.vapidPronto = true;
      sendPushAWhoSeesAConversationMock.mockImplementation(async (_org, _conv, _payload, onlyUsers) => ({
        sent: (onlyUsers ?? []).filter((u) => u === WHO_SEES).length,
        gone: 0,
      }));
    });
    afterEach(() => {
      sendPushAWhoSeesAConversationMock.mockImplementation(async () => ({ sent: 1, gone: 0 }));
    });

    function mentionRow(payload: Record<string, unknown> = {}) {
      return {
        id: "e-mencao",
        organization_id: "org1",
        event_type: "user.mentioned",
        entity_kind: "conversation_note",
        entity_id: "conv-1",
        payload: { conversation_id: "conv-1", from_user_id: "autor", body_preview: "dados do cliente", ...payload },
        metadata: {},
        consumed_by: [],
        attempts: 0,
      };
    }

    it("mencionado that NÃthe vê the conversation: none aviso, nem without prévia", async () => {
      const result = await webPushInboundHandler.handle(mentionRow({ to_user_id: "user-que-nao-ve" }));
      expect(result.detail).toBe("sent:0");
      expect(sendPushOnUserMock).not.toHaveBeenCalled();
      expect(sendPushOfOrgMock).not.toHaveBeenCalled();
      const [org, conv, , onlyUsers] = sendPushAWhoSeesAConversationMock.mock.calls[0]!;
      expect([org, conv, onlyUsers]).toEqual(["org1", "conv-1", ["user-que-nao-ve"]]);
    });

    it("mencionado that vê the conversation: recebe the aviso with the prévia", async () => {
      const result = await webPushInboundHandler.handle(mentionRow({ to_user_id: WHO_SEES }));
      expect(result.detail).toBe("sent:1");
      const payload = sendPushAWhoSeesAConversationMock.mock.calls[0]![2];
      expect(payload.title).toBe("You were mentioned");
      expect(payload.body).toBe("dados do cliente");
    });

    it("without conversation nãthe há how conferir: ninguém recebe", async () => {
      const result = await webPushInboundHandler.handle(mentionRow({ to_user_id: WHO_SEES, conversation_id: undefined }));
      expect(result.status).toBe("skipped");
      expect(sendPushOnUserMock).not.toHaveBeenCalled();
      expect(sendPushAWhoSeesAConversationMock).not.toHaveBeenCalled();
    });
  });

  describe("what each produtor declara for the tela bloqueada", () => {
    beforeEach(() => {
      state.vapidPronto = true;
    });

    function inbound(payload: Record<string, unknown>) {
      return {
        id: "e-tb",
        organization_id: "org1",
        event_type: "message.received",
        entity_kind: "message",
        entity_id: "m-tb",
        payload: { conversation_id: "conv-1", ...payload },
        metadata: {},
        consumed_by: [],
        attempts: 0,
      };
    }

    it("áudio diz 'Áudio' (NEVER 'Míday') in the corpo and in the corpo without prévia", async () => {
      await webPushInboundHandler.handle(inbound({ type: "audio", body_preview: "legenda" }));
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![2]).toMatchObject({ body: "Audio", corpoSemPrevia: "Audio" });
    });

    it("texto: the prévia in the corpo and 'Nova message' without prévia", async () => {
      await webPushInboundHandler.handle(inbound({ type: "text", body_preview: "oi, tudo bem?" }));
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![2]).toMatchObject({
        body: "oi, tudo bem?",
        corpoSemPrevia: "New message",
      });
    });

    it("grupo: título fixo and the same corpo without prévia", async () => {
      await webPushInboundHandler.handle(groupRow({ type: "image" }));
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![2]).toMatchObject({
        title: "New message in the group",
        body: "Image",
        corpoSemPrevia: "Image",
      });
    });

    it("mençãthe: the texto of the nota é conteúof the, entãthe nãthe declara corpo without prévia", async () => {
      await webPushInboundHandler.handle({
        ...inbound({ to_user_id: "u-1", body_preview: "nota" }),
        event_type: "user.mentioned",
      });
      expect(sendPushAWhoSeesAConversationMock.mock.calls[0]![2]).not.toHaveProperty("corpoSemPrevia");
    });

    it.each(["lead.assigned", "lead.won", "lead.lost"])("%s: o título do negócio é quem, e pode aparecer", async (type) => {
      fromMock.mockImplementation(() => {
        const q = {
          select: () => q,
          eq: () => q,
          maybeSingle: async () => ({ data: { title: "Pedido da Ana", owner_user_id: "u-dono", pipeline_id: "p1" }, error: null }),
        };
        return q;
      });
      await webPushInboundHandler.handle({ ...inbound({ lead_id: "l1", to_user_id: "u-dono" }), event_type: type });
      expect(sendPushOnUserMock.mock.calls[0]![2]).toMatchObject({
        body: "Pedido da Ana",
        corpoSemPrevia: "Pedido da Ana",
      });
      fromMock.mockReset();
    });
  });
});
