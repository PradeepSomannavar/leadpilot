import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EntradaDeMensagem } from "@/lib/channels/pos-entrada";

const audit = vi.fn<(record: Record<string, unknown>) => Promise<void>>(async () => {});
const ensureLeadOfConversation = vi.fn(async () => ({ criado: true, leadId: "lead-1" }) as never);
const acelerarFollowUpInbound = vi.fn(async () => {});
const drenarEventsInbound = vi.fn(async () => {});

vi.mock("@/lib/audit", () => ({
  audit: (record: Record<string, unknown>) => audit(record),
}));
vi.mock("@/lib/leads/encerramento", () => ({
  encerraDemanda: vi.fn(async () => ({ lead: {}, jaEstava: false })),
}));
vi.mock("@/lib/leads/nascimento-do-lead", () => ({
  garantirLeadDaConversa: (...a: unknown[]) => ensureLeadOfConversation(...(a as [])),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/dev/kick-local-pipeline", () => ({
  acelerarFollowupDoInbound: (...a: unknown[]) => acelerarFollowUpInbound(...(a as [])),
  drenarEventosDoInbound: (...a: unknown[]) => drenarEventsInbound(...(a as [])),
}));
vi.mock("@/lib/escalacao/numero-interno-de-aviso", () => ({
  ehContatoDoNumeroInterno: vi.fn(async () => false),
}));

const ASKED_IN = "2026-11-12T15:00:00.000Z";
const DEADLINE = "2026-11-13T15:00:00.000Z";
const QUESTION = {
  id: "msg-pergunta",
  direction: "outbound",
  sent_at: "2026-11-12T15:00:01.000Z",
  metadata: { pesquisa_de_satisfacao: true },
};
const MENU = { id: "msg-menu", direction: "outbound", sent_at: "2026-11-12T15:10:00.000Z", metadata: {} };

const REVIEW_REOPENED = 8;

let sentAfterOfQuestion: unknown[] = [];
let episodeReopened: Array<{ id: string }> = [];
let updatesDoOrder: Array<Record<string, unknown>> = [];
let rpcCalls: Array<{ nome: string; args: Record<string, unknown> }> = [];


interface Elo {
  eq(column: string, value: unknown): Elo;
  neq(column: string, value: unknown): Elo;
  gt(column: string, value: unknown): Elo;
  gte(column: string, value: unknown): Elo;
  lte(column: string, value: unknown): Elo;
  in(column: string, value: unknown): Elo;
  is(column: string, value: unknown): Elo;
  not(column: string, op: string, value: unknown): Elo;
  order(column: string, options?: unknown): Elo;
  limit(n: number): Elo;
  select(columns?: string): Elo;
  maybeSingle(): Promise<{ data: unknown; error: null }>;
  then(resolve: (v: { data: unknown; error: null }) => void): Promise<void>;
}

function elo(single: () => unknown, list: (filters: Record<string, unknown>) => unknown[]): Elo {
  const filters: Record<string, unknown> = {};
  const q: Elo = {
    eq: (column, value) => {
      filters[column] = value;
      return q;
    },
    neq: () => q,
    gt: (column, value) => {
      filters[`${column}>`] = value;
      return q;
    },
    gte: () => q,
    lte: () => q,
    in: () => q,
    is: () => q,
    not: () => q,
    order: () => q,
    limit: () => q,
    select: () => q,
    async maybeSingle() {
      return { data: single(), error: null };
    },
    then(resolve) {
      return Promise.resolve({ data: list(filters), error: null }).then(resolve);
    },
  };
  return q;
}

const admin = {
  from(table: string) {
    return {
      select: (columns?: string) =>
        elo(
          () => {
            if (table === "satisfacao_do_atendimento") {
              return { id: "pedido-1", expira_em: DEADLINE, perguntado_em: ASKED_IN };
            }


            if (table === "conversations" && columns?.includes("current_demanda_id")) {
              return { status: "open", service_revision: REVIEW_REOPENED, current_demanda_id: "demanda-da-nota" };
            }
            if (table === "demandas") return { id: "demanda-da-nota", revision: 1, fechada_em: null };
            if (table === "contacts") return { is_personal: false };
            if (table === "channel_sessions") return { metadata: {} };
            return null;
          },
          (filters) => {
            if (table !== "messages") return [];

            if (filters.direction === "outbound" && "sent_at>" in filters) return sentAfterOfQuestion;

            if (filters.service_revision === REVIEW_REOPENED) return episodeReopened;
            return [];
          },
        ),
      update(payload: Record<string, unknown>) {
        if (table === "satisfacao_do_atendimento") updatesDoOrder.push(payload);
        return elo(
          () => (table === "satisfacao_do_atendimento" ? { id: "pedido-1" } : null),
          () => [],
        );
      },
    };
  },
  async rpc(name: string, args: Record<string, unknown>) {
    rpcCalls.push({ nome: name, args });
    return { data: null, error: null };
  },
} as never;

const ENTRY: EntradaDeMensagem = {
  organizationId: "org-1",
  contactId: "contato-1",
  conversationId: "conversa-1",
  messageId: "msg-do-cliente",
  channelSessionId: "sessao-1",
  texto: "5",
  nomeDoContato: "Client",
  requestId: "req-1",
  origem: "canal_de_teste",
};

async function run() {
  const { aplicarEfeitosPosEntrada: applyEffectsPostEntry } = await import("@/lib/channels/pos-entrada");
  await applyEffectsPostEntry(admin, ENTRY);
}

const shiftsOrders = () =>
  rpcCalls.filter((c) => c.args.p_event_type === "ai_agent.dispatch_requested");
const reencerramentos = () => rpcCalls.filter((c) => c.nome === "fn_service_status");
const requestsClosed = () => rpcCalls.filter((c) => c.nome === "fn_demanda_encerrar");
const actionsAuditadas = () => audit.mock.calls.map(([record]) => record.action);

beforeEach(() => {


  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-12T15:20:00.000Z"));
  sentAfterOfQuestion = [QUESTION];
  episodeReopened = [{ id: "msg-do-cliente" }];
  updatesDoOrder = [];
  rpcCalls = [];
  audit.mockClear();
  ensureLeadOfConversation.mockClear();
  acelerarFollowUpInbound.mockClear();
  drenarEventsInbound.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("#4023 — conversation ended, question asked, customer responds '5'", () => {
  it("is the note: the conversation remains closed, the demand for the note closes and nothing wakes up", async () => {
    await run();

    expect(updatesDoOrder).toEqual([expect.objectContaining({ status: "respondida", nota: 5 })]);

    expect(reencerramentos(), "volta a encerrar pela porta do botão Encerrar").toEqual([
      {
        nome: "fn_service_status",
        args: {
          p_org: "org-1",
          p_conversation: "conversa-1",
          p_status: "closed",
          p_expected: REVIEW_REOPENED,
        },
      },
    ]);
    expect(requestsClosed()).toEqual([
      expect.objectContaining({
        args: expect.objectContaining({ p_demanda: "demanda-da-nota", p_expected: 1, p_desfecho: "nao_procede" }),
      }),
    ]);
    expect(actionsAuditadas()).toEqual(expect.arrayContaining(["satisfacao.nota_recebida", "demanda.encerrada"]));
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "satisfacao.nota_recebida",
        metadata: expect.objectContaining({ pedido_id: "pedido-1", reencerrada: true }),
      }),
    );

    expect(ensureLeadOfConversation, "negócio não nasce de uma nota").not.toHaveBeenCalled();
    expect(acelerarFollowUpInbound, "follow-up não anda").not.toHaveBeenCalled();
    expect(drenarEventsInbound).not.toHaveBeenCalled();
    expect(shiftsOrders(), "o agente não responde a uma nota").toHaveLength(0);
  });

  it("If the client had already written before in the reopened episode, the note remains, but the conversation DOES NOT close", async () => {
    episodeReopened = [{ id: "msg-obrigado" }, { id: "msg-do-cliente" }];
    await run();

    expect(updatesDoOrder).toEqual([expect.objectContaining({ status: "respondida", nota: 5 })]);
    expect(reencerramentos()).toHaveLength(0);
    expect(requestsClosed()).toHaveLength(0);
    expect(audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "satisfacao.nota_recebida",
        metadata: expect.objectContaining({ reencerrada: false }),
      }),
    );
  });
});

describe("#4023 — control: the '5' that is NOT a note reopens the conversation like today", () => {
  it("outside the deadline: it does not become a note, the conversation is reopened and the service continues", async () => {
    vi.setSystemTime(new Date("2026-11-14T09:00:00.000Z"));
    await run();

    expect(updatesDoOrder).toEqual([{ status: "sem_nota" }]);
    expect(reencerramentos(), "ninguém volta a encerrar").toHaveLength(0);
    expect(actionsAuditadas()).not.toContain("satisfacao.nota_recebida");
    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
    expect(acelerarFollowUpInbound).toHaveBeenCalledTimes(1);
    expect(shiftsOrders()).toHaveLength(1);
  });

  it("after the team sends a menu: it's conversation, and the service continues", async () => {
    sentAfterOfQuestion = [QUESTION, MENU];
    await run();

    expect(updatesDoOrder).toEqual([{ status: "sem_nota" }]);
    expect(reencerramentos(), "ninguém volta a encerrar").toHaveLength(0);
    expect(actionsAuditadas()).not.toContain("satisfacao.nota_recebida");
    expect(ensureLeadOfConversation).toHaveBeenCalledTimes(1);
    expect(acelerarFollowUpInbound).toHaveBeenCalledTimes(1);
    expect(shiftsOrders(), "o turno do agente é pedido como para qualquer mensagem").toHaveLength(1);
  });
});
