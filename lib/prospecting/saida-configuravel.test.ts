import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChannelSendResult } from "@/lib/agent-engine/channel-adapter";
import { audit } from "@/lib/audit";
import { campaignConfigSchema, prospectingInputSchema } from "@/lib/prospecting/schema";
import {
  contarEnvioAutomatico,
  desfazerContagem,
  enviarComSaidaConfiguravel,
} from "@/lib/prospecting/saida-configuravel";

vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
const auditMock = vi.mocked(audit);

function dbFake(responses: Record<string, unknown[]> = {}) {
  const sqls: Array<{ sql: string; params: unknown[] }> = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    sqls.push({ sql, params: [...params] });
    const key = Object.keys(responses).find((k) => sql.includes(k));
    const rows = key ? responses[key] : [];
    return { rows };
  });
  return { query, sqls };
}

describe("Count automatic sends", () => {
  it("Filters organization_id in every query and returns levaASaida", async () => {
    const now = new Date("2026-10-21T13:00:00Z").toISOString();
    const { query, sqls } = dbFake({
      "returning": [
        {
          candidato_id: "cand-1",
          campanha_id: "camp-1",
          exit_offered_at: now,
          leva_a_saida: true,
          numero_da_mensagem: 1,
          locale: "pt-BR",
          reservada_em_texto: now,
        },
      ],
    });
    const r = await contarEnvioAutomatico({ query } as never, "org-a", "conv-1");
    expect(r).toMatchObject({
      candidatoId: "cand-1",
      campanhaId: "camp-1",
      levaASaida: true,
      reservadaEm: now,
      locale: "pt-BR",
      numeroDaMensagem: 1,
    });
    for (const { sql, params } of sqls) {
      expect(sql).toContain("organization_id = $1");
      expect(params[0]).toBe("org-a");
    }
  });

  it("Does not reserve when leva_a_saida=false even with exit_offered_at populated", async () => {
    const { query, sqls } = dbFake({
      "returning": [
        {
          candidato_id: "cand-2",
          campanha_id: "camp-2",
          exit_offered_at: "2026-10-21T12:00:00Z",
          leva_a_saida: false,
          numero_da_mensagem: 2,
          locale: null,
        },
      ],
    });
    const r = await contarEnvioAutomatico({ query } as never, "org-a", "conv-2");
    expect(r!.levaASaida).toBe(false);
    expect(r!.reservadaEm).toBeNull();
    expect(r!.numeroDaMensagem).toBe(2);
    for (const { sql } of sqls) expect(sql).toContain("organization_id = $1");
  });

  it("Returns null without a candidate", async () => {
    const { query } = dbFake({});
    const r = await contarEnvioAutomatico({ query } as never, "org-a", "conv-1");
    expect(r).toBeNull();
  });
});

describe("Undo count", () => {
  it("Passes reservadaEm as the third parameter", async () => {
    const { query, sqls } = dbFake({});
    await desfazerContagem({ query } as never, "org-a", "cand-x", "2026-10-21T13:00:00Z");
    const last = sqls[sqls.length - 1];
    expect(last).toBeDefined();
    expect(last!.sql).toContain("organization_id = $1");
    expect(last!.params).toEqual(["org-a", "cand-x", "2026-10-21T13:00:00Z"]);
    expect(last!.sql).toContain("greatest(automatic_sends - 1, 0)");
  });
});

const MSG = { jobId: "job-1", seq: 1 };

describe("Send with configurable exit", () => {
  beforeEach(() => {
    auditMock.mockClear();
  });

  function sendingFake(result: ChannelSendResult) {
    return vi.fn(async (bodyLocal: string): Promise<ChannelSendResult> => result);
  }

  it("Reserved + sent includes the exit in the body and audits message_number and via", async () => {
    const nowLocal = "2026-10-21T13:00:00.000000Z";
    const { query, sqls } = dbFake({
      "returning": [
        {
          candidato_id: "cand-1",
          campanha_id: "camp-1",
          exit_offered_at: nowLocal,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal,
        },
      ],
    });
    const resultSending: ChannelSendResult = {
      kind: "sent",
      idempotencyKey: "k",
      messageId: "m",
    };
    const send = sendingFake(resultSending);
    const notify = vi.fn();
    const r = await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: notify },
      "Oi, tudo bem?",
      send,
    );
    expect(r).toBe(resultSending);
    expect(send.mock.calls[0]?.[0]).toContain("PARAR");
    for (const { sql, params } of sqls) {
      expect(sql).toContain("organization_id = $1");
      expect(params[0]).toBe("org-a");
    }
    expect(auditMock).toHaveBeenCalledTimes(1);
    const call = auditMock.mock.calls[0]?.[0];
    expect(call).toBeDefined();
    const c = call!;
    expect(c.action).toBe("prospecting.exit_offered");
    expect(c.metadata!.message_number).toBe(2);
    expect(c.metadata!.via).toBe("inbound_turn");
    expect(c.metadata!.campaign_id).toBe("camp-1");
  });

  it("Counted without reservation + sent omits exit, audit and rollback", async () => {
    const { query } = dbFake({
      "returning": [
        {
          candidato_id: "cand-2",
          campanha_id: "camp-2",
          exit_offered_at: "2026-10-21T12:00:00Z",
          leva_a_saida: false,
          numero_da_mensagem: 3,
          locale: null,
          reservada_em_texto: null,
        },
      ],
    });
    const resultSendingLocal: ChannelSendResult = { kind: "sent", idempotencyKey: "k", messageId: "m" };
    const sendLocal = sendingFake(resultSendingLocal);
    const notifyLocal = vi.fn();
    const r = await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "followup", mensagem: MSG, avisar: notifyLocal },
      "só cumprimento",
      sendLocal,
    );
    expect(r).toBe(resultSendingLocal);
    expect(sendLocal.mock.calls[0]?.[0]).toBe("só cumprimento");
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("Counted + queued preserves count and reservation and audits", async () => {
    const nowLocal2 = "2026-10-21T14:00:00.000000Z";
    const { query } = dbFake({
      "returning": [
        {
          candidato_id: "cand-4",
          campanha_id: "camp-4",
          exit_offered_at: nowLocal2,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal2,
        },
      ],
    });
    const sendLocal2 = sendingFake({ kind: "queued", idempotencyKey: "k", messageId: "m" });
    await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: vi.fn() },
      "texto",
      sendLocal2,
    );
    expect(sendLocal2.mock.calls[0]?.[0]).toContain("PARAR");
    expect(query.mock.calls.some(([sql]) => String(sql).includes("greatest(automatic_sends - 1, 0)"))).toBe(false);
    expect(auditMock).toHaveBeenCalledTimes(1);
  });

  it("Counted + already_sent undoes this attempt's count without audit", async () => {
    const nowLocal3 = "2026-10-21T14:00:00.000000Z";
    const { query } = dbFake({
      "returning": [
        {
          candidato_id: "cand-4",
          campanha_id: "camp-4",
          exit_offered_at: nowLocal3,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal3,
        },
      ],
    });
    await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: vi.fn() },
      "texto",
      sendingFake({ kind: "already_sent", idempotencyKey: "k", messageId: "m" }),
    );
    const [sql, params] = query.mock.calls.at(-1)!;
    expect(sql).toContain("greatest(automatic_sends - 1, 0)");
    expect(params).toEqual(["org-a", "cand-4", nowLocal3]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it.each([
    ["with", "Oi\n\nSe não quiser mais receber mensagens, responda PARAR.", true],
    ["sem", "Oi", false],
  ] as const)("An already stored message %s the footer neither counts nor changes its decision", async (_, stored, carries) => {
    const { query } = dbFake({ "send_ledger": [{ body: stored, locale: "pt-BR" }] });
    const sendLocal3 = sendingFake({ kind: "sent", idempotencyKey: "k", messageId: "m" });
    await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "followup", mensagem: MSG, avisar: vi.fn() },
      "Olá de novo",
      sendLocal3,
    );
    expect(String(sendLocal3.mock.calls[0]?.[0]).includes("PARAR")).toBe(carries);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]?.[1]).toEqual(["org-a", "job-1", 1, "conv-1"]);
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("Counted + failed calls undo with reservadaEm", async () => {
    const nowLocal4 = "2026-10-21T13:00:00.000000Z";
    const { query } = dbFake({
      "returning": [
        {
          candidato_id: "cand-3",
          campanha_id: "camp-3",
          exit_offered_at: nowLocal4,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal4,
        },
      ],
    });
    const resultSendingLocal2: ChannelSendResult = { kind: "failed", idempotencyKey: "k", messageId: null };
    const sendLocal4 = sendingFake(resultSendingLocal2);
    const notifyLocal2 = vi.fn();
    await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: notifyLocal2 },
      "texto",
      sendLocal4,
    );
    const lastSql = query.mock.calls.at(-1);
    expect(lastSql).toBeDefined();
    const [sql, params] = lastSql!;
    expect(sql).toContain("greatest(automatic_sends - 1, 0)");
    expect(sql).toContain("exit_offered_at = case when exit_offered_at = $3::timestamptz then null");
    expect(params).toEqual(["org-a", "cand-3", nowLocal4]);
  });

  it.each([
    ["a mensagem já falhou (nenhuma linha amarrada)", false],
    ["o amarrar lança", true],
  ] as const)("Reserved + queued but %s undoes without audit", async (_, throws) => {
    const nowLocal5 = "2026-10-21T15:00:00.000000Z";
    const { query } = dbFake({
      "exit_offer_message_id": [],
      "returning": [
        {
          candidato_id: "cand-5",
          campanha_id: "camp-5",
          exit_offered_at: nowLocal5,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal5,
        },
      ],
    });
    if (throws) {
      const original = query.getMockImplementation()!;
      query.mockImplementation(async (sql: string, params: unknown[] = []) => {
        if (sql.includes("exit_offer_message_id")) throw new Error("banco caiu");
        return original(sql, params);
      });
    }
    const notifyLocal3 = vi.fn();
    await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: notifyLocal3 },
      "texto",
      sendingFake({ kind: "queued", idempotencyKey: "k", messageId: "m" }),
    );
    const bind = query.mock.calls.find(([sql]) => String(sql).includes("exit_offer_message_id"));
    expect(bind?.[1]).toEqual(["org-a", "job-1", 1, "If you don't want to receive any more messages, reply PARAR.", "cand-5", nowLocal5]);
    const [sql, params] = query.mock.calls.at(-1)!;
    expect(sql).toContain("greatest(automatic_sends - 1, 0)");
    expect(params).toEqual(["org-a", "cand-5", nowLocal5]);
    expect(auditMock).not.toHaveBeenCalled();
    expect(notifyLocal3).toHaveBeenCalledTimes(throws ? 1 : 0);
  });

  it("A throwing send calls undo and rethrows the same error", async () => {
    const nowLocal6 = "2026-10-21T13:00:00.000000Z";
    const { query } = dbFake({
      "returning": [
        {
          candidato_id: "cand-4",
          campanha_id: "camp-4",
          exit_offered_at: nowLocal6,
          leva_a_saida: true,
          numero_da_mensagem: 2,
          locale: "pt-BR",
          reservada_em_texto: nowLocal6,
        },
      ],
    });
    const error = new Error("canal fora do ar");
    const sendLocal5 = vi.fn(async (): Promise<ChannelSendResult> => {
      throw error;
    });
    const notifyLocal4 = vi.fn();
    await expect(
      enviarComSaidaConfiguravel(
        { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "followup", mensagem: MSG, avisar: notifyLocal4 },
        "texto",
        sendLocal5,
      ),
    ).rejects.toThrow(error);
    const lastSqlLocal = query.mock.calls.at(-1);
    expect(lastSqlLocal).toBeDefined();
    const [sql, params] = lastSqlLocal!;
    expect(sql).toContain("greatest(automatic_sends - 1, 0)");
    expect(params).toEqual(["org-a", "cand-4", nowLocal6]);
  });

  it("Null conversationId avoids database reads and preserves the body", async () => {
    const { query } = dbFake({});
    const resultSendingLocal3: ChannelSendResult = { kind: "sent", idempotencyKey: "k", messageId: "m" };
    const sendLocal6 = sendingFake(resultSendingLocal3);
    const notifyLocal5 = vi.fn();
    const r = await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: null, via: "inbound_turn", mensagem: MSG, avisar: notifyLocal5 },
      "texto puro",
      sendLocal6,
    );
    expect(r).toBe(resultSendingLocal3);
    expect(sendLocal6.mock.calls[0]?.[0]).toBe("texto puro");
    expect(query).not.toHaveBeenCalled();
    expect(auditMock).not.toHaveBeenCalled();
  });

  it("A throwing count warns, sends the unchanged body and returns the result", async () => {
    const { query } = dbFake({});
    query.mockRejectedValueOnce(new Error("banco caiu"));
    const resultSendingLocal4: ChannelSendResult = { kind: "sent", idempotencyKey: "k", messageId: "m" };
    const sendLocal7 = sendingFake(resultSendingLocal4);
    const notifyLocal6 = vi.fn();
    const r = await enviarComSaidaConfiguravel(
      { db: { query } as never, organizationId: "org-a", conversationId: "conv-1", via: "inbound_turn", mensagem: MSG, avisar: notifyLocal6 },
      "texto puro",
      sendLocal7,
    );
    expect(r).toBe(resultSendingLocal4);
    expect(sendLocal7.mock.calls[0]?.[0]).toBe("texto puro");
    expect(notifyLocal6).toHaveBeenCalledTimes(1);
    expect(notifyLocal6.mock.calls[0]?.[0]).toContain("automatic opt-out count failed; continuing without the opt-out");
    expect(auditMock).not.toHaveBeenCalled();
  });
});


describe("Accepted modes: only first and second messages (doc 170)", () => {
  const id = "0c110000-0000-4000-8000-000000000001";
  const config = {
    agent_id: id,
    channel_session_id: id,
    pipeline_id: id,
    stage_id: id,
    qualified_stage_id: id,
    instruction: "Vender consultoria para clínicas.",
    qualification: "Confirmou a necessidade e a decisão.",
    legal_basis_ref: "LIA-teste",
  };
  const starts = (extra: Record<string, unknown>) =>
    prospectingInputSchema.safeParse({ action: "start", id, config: { ...config, ...extra } }).success;

  it("Rejects third-message mode", () => {
    expect(starts({ exit_offer: "third_message" })).toBe(false);
  });

  it("Accepts first and second modes", () => {
    expect(starts({ exit_offer: "first_message" })).toBe(true);
    expect(starts({ exit_offer: "second_message" })).toBe(true);
  });

  it("A campaign without the key retains first-message exit", () => {
    expect(campaignConfigSchema.parse(config).exit_offer).toBe("first_message");
  });
});
