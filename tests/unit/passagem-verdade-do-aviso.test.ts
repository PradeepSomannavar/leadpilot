import { describe, expect, it, vi } from "vitest";

const send = vi.fn();

vi.mock("@/app/api/v1/messages/_handler", () => ({
  sendMessageHandler: (...args: unknown[]) => send(...args),
}));
vi.mock("@/lib/escalacao/atendentes", () => ({
  carregarRosterDeAtendimento: vi.fn(async () => []),
  podeAssumirAgora: vi.fn(() => false),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import { avisarLeadDoCrm } from "@/lib/ai/handoff/aviso-ao-lead";

const ORG = "11111111-1111-4111-8111-111111111111";
const CONTACT = "22222222-2222-4222-8222-222222222222";
const CONVERSATION = "33333333-3333-4333-8333-333333333333";

function databaseWithSpeechOfIa() {
  const chainLocal: Record<string, unknown> = {};
  for (const m of ["select", "eq", "order"]) chainLocal[m] = () => chainLocal;
  chainLocal.limit = () =>
    Promise.resolve({ data: [{ metadata: null, created_at: new Date().toISOString() }], error: null });
  return { from: () => chainLocal } as never;
}

function warns() {
  return avisarLeadDoCrm(databaseWithSpeechOfIa(), {
    organizationId: ORG,
    conversationId: CONVERSATION,
    contactId: CONTACT,
    reason: "low_sentiment",
  });
}

describe("the outcome of the warning comes from the STATUS of the message, not from the absence of exception", () => {
  it("`sent` is the only thing that authorizes us to say that the customer was warned", async () => {
    send.mockResolvedValueOnce({ status: "sent", error_code: null });
    expect(await warns()).toEqual({ avisado: true });
  });

  it("`queued` is NOT notified — the channel is down and he may never receive", async () => {
    send.mockResolvedValueOnce({ status: "queued", error_code: null });
    expect(await warns()).toEqual({
      avisado: false,
      porque: "na_fila_canal_fora",
      motivoCodigo: "na_fila_canal_fora",
    });
  });

  it("`failed` WITHOUT launching cannot turn `avisado: true` — it was the entire defect", async () => {


    send.mockResolvedValueOnce({ status: "failed", error_code: "waha_send_failed" });
    const outcome = await warns();
    expect(outcome.avisado).toBe(false);
    expect(outcome).toMatchObject({ motivoCodigo: "falhou_no_envio" });
  });

  it("`error_code` becomes the CLOSED motif that the screen knows how to translate", async () => {
    for (const [code, expected] of [
      ["pre_go_live", "pre_go_live"],
      ["pre_go_live_indisponivel", "pre_go_live"],
      ["channel_archived", "canal_arquivado"],
      ["missing_phone_number", "sem_telefone"],
    ] as const) {
      send.mockResolvedValueOnce({ status: "failed", error_code: code });
      expect(await warns(), `error_code ${code}`).toMatchObject({
        avisado: false,
        motivoCodigo: expected,
      });
    }
  });

  it("unknown code does not invent a reason — falls into the generic, never in `avisado`", async () => {
    send.mockResolvedValueOnce({ status: "failed", error_code: "codigo_que_ninguem_viu" });
    const outcome = await warns();
    expect(outcome.avisado).toBe(false);
    expect(outcome).toMatchObject({ motivoCodigo: "falhou_no_envio" });
  });

  it("real exception continues to be treated — and for no invented reason", async () => {
    send.mockRejectedValueOnce(new TypeError("canal fora"));
    const outcome = await warns();
    expect(outcome.avisado).toBe(false);
    expect(outcome).not.toHaveProperty("motivoCodigo");
  });
});

describe("the conversation engine translates the SAME outcome", () => {
  async function outcomeOfChain(chain: unknown) {
    vi.resetModules();
    vi.doMock("@/lib/agent-engine/guardrails/before-send", () => ({
      runBeforeSend: vi.fn(async () => chain),
    }));
    vi.doMock("@/lib/escalacao/disponibilidade", () => ({
      expectativaDeAtendimento: vi.fn(async () => ({ quem: null, frase: "" })),
    }));
    const { notifyLeadOfEscalation: warnLeadEscalation } = await import(
      "@/lib/agent-engine/agent/aviso-de-escalacao"
    );
    return warnLeadEscalation({} as never, {
      tenantId: ORG,
      leadId: CONTACT,
      conversationId: CONVERSATION,
      channelSessionId: CONVERSATION,
      jobId: "job-1",
    }, {
      motivo: "pediu_humano",
      channel: { send: vi.fn() } as never,
      optedOutThisTurn: false,
      now: new Date("2026-09-18T12:00:00Z"),
      log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as never,
    });
  }

  it("`queued` of the channel is NOT delivery — it was the brother with the same defect", async () => {
    const d = await outcomeOfChain({
      status: "ok",
      outcome: { kind: "queued", idempotencyKey: "k", messageId: null },
    });
    expect(d.avisado).toBe(false);
    expect(d).toMatchObject({ motivoCodigo: "na_fila_canal_fora" });
  });

  it("`sent` continues to be delivered", async () => {
    const d = await outcomeOfChain({
      status: "ok",
      outcome: { kind: "sent", idempotencyKey: "k", messageId: "m" },
    });
    expect(d).toEqual({ avisado: true });
  });

  it("closed window becomes the closed motif that the screen translates", async () => {
    const d = await outcomeOfChain({ status: "vetoed", code: "messaging_window_closed" });
    expect(d).toMatchObject({ avisado: false, motivoCodigo: "fora_da_janela" });
  });

  it("veto unique in vocabulary DOES NOT invent a reason", async () => {


    const d = await outcomeOfChain({ status: "vetoed", code: "lgpd_anonymized" });
    expect(d.avisado).toBe(false);
    expect(d).not.toHaveProperty("motivoCodigo");
  });
});
