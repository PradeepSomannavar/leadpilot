import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { sendMessageHandler } from "@/app/api/v1/messages/_handler";
import { ApiError } from "@/lib/api/types";
import { deferUntilWindowOpens } from "@/lib/automation/janela-do-canal";
import { requireRole } from "@/lib/auth/require-role";
import { createAdminClient } from "@/lib/supabase/admin";
import { InactiveOrgError } from "@/lib/organization/operante";
import {
  captureSatisfactionReply,
  closeExpiredRequests,
  readRatingFromReply,
  readSatisfactionOption,
  requestSatisfactionOnClose,
  satisfactionSummary,
} from "@/lib/customer-service/satisfacao";

import { fakeDbDouble } from "./_duplo-de-banco-692";

import { GET as metricsDaSatisfacao } from "@/app/api/v1/metrics/satisfacao/route";

vi.mock("@/app/api/v1/messages/_handler", () => ({ sendMessageHandler: vi.fn() }));


vi.mock("@/lib/automation/janela-do-canal", () => ({ deferUntilWindowOpens: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CONVERSATION = "44444444-4444-4444-8444-444444444444";
const CONTACT = "55555555-5555-4555-8555-555555555555";

const ENABLED = { satisfacao: { ligado: true } };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-1", status: "sent" } as never);
  vi.mocked(deferUntilWindowOpens).mockResolvedValue(null);
});

describe("#4023 — the question comes out ONCE, and only with the option turned on", () => {
  it("factory switched off: does not send a question and does not create an order", async () => {
    const database = fakeDbDouble({ settings: {} });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "desligada" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(database.estado.pedidos).toHaveLength(0);
  });

  it("on: sends the question once and stores the request waiting", async () => {
    const database = fakeDbDouble({ settings: ENABLED });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome.pedida).toBe(true);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
    const call = vi.mocked(sendMessageHandler).mock.calls[0];
    const ctx = call?.[1];
    const entry = call?.[2];
    expect(ctx?.organization_id).toBe(ORG);
    expect((entry as { conversation_id: string }).conversation_id).toBe(CONVERSATION);
    expect((entry as { metadata?: Record<string, unknown> }).metadata?.pesquisa_de_satisfacao).toBe(true);
    expect(database.estado.pedidos).toHaveLength(1);
    expect(database.estado.pedidos[0]?.status).toBe("aguardando");
  });

  it("closing the SAME conversation again does not send the second question", async () => {
    const database = fakeDbDouble({
      settings: ENABLED,
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "aguardando",
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "ja_pedida" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
  });

  it("channel that did not deliver closes the order as unrated (does not become a zero rating)", async () => {
    vi.mocked(sendMessageHandler).mockResolvedValue({ id: "msg-2", status: "failed" } as never);
    const database = fakeDbDouble({ settings: ENABLED });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "falha_ao_enviar" });
    expect(database.estado.pedidos[0]?.status).toBe("sem_nota");
  });

  it("organization at a standstill: doesn't ask, doesn't hold back, and the closure remains in place", async () => {
    vi.mocked(sendMessageHandler).mockRejectedValue(new InactiveOrgError(ORG, "suspended"));
    const database = fakeDbDouble({ settings: ENABLED });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "org_parada" });

    expect(database.estado.pedidos[0]?.status).toBe("sem_nota");
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });
});

describe("#4023 — the question passes through the gates of any customer submission", () => {
  it("blocked contact (STOP) does not receive the question and no order is created", async () => {
    const database = fakeDbDouble({ settings: ENABLED, contato: { is_blocked: true, is_personal: false } });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "contato_bloqueado" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(database.estado.pedidos).toHaveLength(0);
  });

  it("personal contact does not receive the question and no order is born", async () => {
    const database = fakeDbDouble({ settings: ENABLED, contato: { is_blocked: false, is_personal: true } });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "contato_pessoal" });
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(database.estado.pedidos).toHaveLength(0);
  });

  it("outside the number submission window, the question does not appear (and is not postponed)", async () => {
    vi.mocked(deferUntilWindowOpens).mockResolvedValue("2026-11-13T10:00:00.000Z");
    const database = fakeDbDouble({ settings: ENABLED });
    const now = new Date("2026-11-13T02:30:00.000Z");

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
      channelSessionId: "sessao-1",
      agora: now,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "fora_da_janela" });
    expect(deferUntilWindowOpens).toHaveBeenCalledWith(database.client, ORG, "sessao-1", now);
    expect(sendMessageHandler).not.toHaveBeenCalled();
    expect(database.estado.pedidos).toHaveLength(0);
  });

  it("inside the window the question comes out", async () => {
    const database = fakeDbDouble({ settings: ENABLED });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
      channelSessionId: "sessao-1",
    });

    expect(outcome.pedida).toBe(true);
    expect(deferUntilWindowOpens).toHaveBeenCalledTimes(1);
    expect(sendMessageHandler).toHaveBeenCalledTimes(1);
  });

  it("the rejected shipment (e.g.: 24-hour window on the official channel) closes the order as unmarked", async () => {
    vi.mocked(sendMessageHandler).mockRejectedValue(
      new ApiError(422, "janela_fechada", undefined, "req-1", "Janela de 24 horas fechada"),
    );
    const database = fakeDbDouble({ settings: ENABLED });

    const outcome = await requestSatisfactionOnClose(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      contactId: CONTACT,
    });

    expect(outcome).toEqual({ pedida: false, motivo: "erro" });
    expect(database.estado.pedidos[0]?.status).toBe("sem_nota");
  });
});

describe("#4023 — loose number does not swallow service", () => {
  const ASKED_IN = "2026-11-12T15:00:00.000Z";
  const orderOpen = () => ({
    id: "pedido-1",
    organization_id: ORG,
    conversation_id: CONVERSATION,
    contact_id: CONTACT,
    status: "aguardando" as const,
    perguntado_em: ASKED_IN,
    expira_em: "2026-11-13T15:00:00.000Z",
  });
  const question = {
    id: "msg-pergunta",
    organization_id: ORG,
    conversation_id: CONVERSATION,
    direction: "outbound" as const,
    sent_at: "2026-11-12T15:00:01.000Z",
    metadata: { pesquisa_de_satisfacao: true, pedido_id: "pedido-1" },
  };

  it("the '2' right after the question is the NOTE", async () => {
    const database = fakeDbDouble({ pedidos: [orderOpen()], mensagens: [question] });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "2",
      messageId: "msg-do-cliente",
      enviadaEm: new Date("2026-11-12T15:05:00.000Z"),
    });

    expect(outcome).toEqual({ capturada: true, nota: 2, pedidoId: "pedido-1" });
    expect(database.estado.pedidos[0]?.status).toBe("respondida");
  });

  it("the '2' after the team spoke again is CONVERSATION: it does not become a note and the order closes", async () => {
    const database = fakeDbDouble({
      pedidos: [orderOpen()],
      mensagens: [
        question,
        {
          id: "msg-menu",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          direction: "outbound",
          sent_at: "2026-11-12T15:10:00.000Z",
          metadata: {},
        },
      ],
    });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "2",
      messageId: "msg-do-cliente",
      enviadaEm: new Date("2026-11-12T15:11:00.000Z"),
    });

    expect(outcome).toEqual({ capturada: false, motivo: "conversa_seguiu" });
    expect(database.estado.pedidos[0]?.status).toBe("sem_nota");
    expect(database.estado.pedidos[0]?.nota ?? null).toBeNull();


    const after = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "5",
      messageId: "msg-do-cliente-2",
      enviadaEm: new Date("2026-11-12T15:12:00.000Z"),
    });
    expect(after).toEqual({ capturada: false, motivo: "sem_pedido" });
  });

  it("the number after the window does not become a note (limited time)", async () => {
    const database = fakeDbDouble({ pedidos: [orderOpen()], mensagens: [question] });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "4",
      messageId: "msg-do-cliente",
      enviadaEm: new Date("2026-11-14T09:00:00.000Z"),
    });

    expect(outcome).toEqual({ capturada: false, motivo: "vencida" });
    expect(database.estado.pedidos[0]?.status).toBe("sem_nota");
  });
});

describe("#4023 — the response becomes an order note", () => {
  it("reads the digit alone and rejects what is not a note", () => {
    expect(readRatingFromReply("5")).toBe(5);
    expect(readRatingFromReply(" 4. ")).toBe(4);
    expect(readRatingFromReply("nota: 3")).toBe(3);
    expect(readRatingFromReply("2 👍")).toBe(2);
    expect(readRatingFromReply("50")).toBeNull();
    expect(readRatingFromReply("quero 4 caixas")).toBeNull();
    expect(readRatingFromReply("4 reais")).toBeNull();
    expect(readRatingFromReply(null)).toBeNull();
  });

  it("save the note in the order waiting for the conversation", async () => {
    const database = fakeDbDouble({
      settings: ENABLED,
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "aguardando",
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "4",
      messageId: "msg-resposta",
    });

    expect(outcome).toEqual({ capturada: true, nota: 4, pedidoId: "pedido-1" });
    expect(database.estado.pedidos[0]?.status).toBe("respondida");
    expect(database.estado.pedidos[0]?.nota).toBe(4);
    expect(database.estado.pedidos[0]?.mensagem_da_resposta_id).toBe("msg-resposta");
  });

  it("a SECOND answer does not overwrite the first", async () => {
    const database = fakeDbDouble({
      settings: ENABLED,
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "respondida",
          nota: 5,
          respondido_em: new Date().toISOString(),
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "1",
    });

    expect(outcome).toEqual({ capturada: false, motivo: "sem_pedido" });
    expect(database.estado.pedidos[0]?.nota).toBe(5);
  });

  it("message that is not 1-5 is not captured (follows the normal path)", async () => {
    const database = fakeDbDouble({
      settings: ENABLED,
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "aguardando",
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });

    const outcome = await captureSatisfactionReply(database.client, {
      organizationId: ORG,
      conversationId: CONVERSATION,
      texto: "vcs demoraram bastante",
    });

    expect(outcome).toEqual({ capturada: false, motivo: "nao_e_nota" });
    expect(database.estado.pedidos[0]?.status).toBe("aguardando");
  });
});

describe("#4023 — averaging and counting, and refusal for those who do not manage", () => {
  it("expired order becomes unrated and is OUTSIDE the average", async () => {
    const database = fakeDbDouble({
      settings: ENABLED,
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: "c-1",
          contact_id: CONTACT,
          status: "respondida",
          nota: 4,
          respondido_em: new Date().toISOString(),
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
        {
          id: "pedido-2",
          organization_id: ORG,
          conversation_id: "c-2",
          contact_id: CONTACT,
          status: "aguardando",
          expira_em: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });

    expect(await closeExpiredRequests(database.client, ORG)).toBe(1);
    const summary = await satisfactionSummary(database.client, { organizationId: ORG });

    expect(summary.respostas).toBe(1);
    expect(summary.media).toBe(4);
    expect(summary.sem_nota).toBe(1);
    expect(summary.pedidos).toBe(2);
  });

  it("without any grade the average is null, not 0", async () => {
    const database = fakeDbDouble({
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "sem_nota",
          expira_em: new Date(Date.now() - 60_000).toISOString(),
        },
      ],
    });

    const summary = await satisfactionSummary(database.client, { organizationId: ORG });
    expect(summary.media).toBeNull();
    expect(summary.respostas).toBe(0);
  });

  it("the metrics route responds to manager", async () => {
    const database = fakeDbDouble({
      pedidos: [
        {
          id: "pedido-1",
          organization_id: ORG,
          conversation_id: CONVERSATION,
          contact_id: CONTACT,
          status: "respondida",
          nota: 5,
          respondido_em: new Date().toISOString(),
          expira_em: new Date(Date.now() + 3_600_000).toISOString(),
        },
      ],
    });
    vi.mocked(requireRole).mockResolvedValue({
      ok: true,
      user: { id: "u-1", idioma: "en" },
      org: { orgId: ORG, role: "manager" },
    } as Awaited<ReturnType<typeof requireRole>>);
    vi.mocked(createAdminClient).mockReturnValue(database.client);

    const answer = await metricsDaSatisfacao(
      new NextRequest("http://localhost/api/v1/metrics/satisfacao"),
    );
    const body = (await answer.json()) as { data: { media: number; respostas: number } };

    expect(answer.status).toBe(200);
    expect(body.data.media).toBe(5);
    expect(body.data.respostas).toBe(1);
  });

  it("the metrics route refuses those who DON’T manage", async () => {
    vi.mocked(requireRole).mockResolvedValue({
      ok: false,
      response: new Response(JSON.stringify({ error: { code: "forbidden_role" } }), { status: 403 }),
    } as unknown as Awaited<ReturnType<typeof requireRole>>);

    const answer = await metricsDaSatisfacao(
      new NextRequest("http://localhost/api/v1/metrics/satisfacao"),
    );

    expect(answer.status).toBe(403);
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
