import { beforeEach, describe, expect, it, vi } from "vitest";

const runBeforeSend = vi.hoisted(() =>
  vi.fn(
    async (_args: Record<string, unknown>) =>
      ({ status: "sent", outcome: { kind: "sent" }, trace: [] }) as never,
  ),
);
vi.mock("@/lib/agent-engine/guardrails/before-send", () => ({ runBeforeSend }));
vi.mock("@/lib/escalation/disponibilidade", () => ({
  customerServiceExpectation: vi.fn(async () => ({ quem: null, frase: "" })),
}));
vi.mock("@/lib/escalation/aviso-ao-lead", () => ({
  noticeText: vi.fn(() => "Uma pessoa vai te atender."),
}));
vi.mock("@/lib/agent-engine/guardrails/lgpd/legal-basis", () => ({
  deriveLgpdFromContact: vi.fn(() => ({})),
}));

import {
  notifyLeadOfEscalation,
  notifyLeadAfterLoadingContact,
  type EscalationNoticeOptions,
} from "./aviso-de-escalacao";

const ORG = "11111111-1111-4111-8111-111111111111";
const CHANNEL = "22222222-2222-4222-8222-222222222222";

const ids = {
  tenantId: ORG,
  leadId: "33333333-3333-4333-8333-333333333333",
  conversationId: "44444444-4444-4444-8844-444444444444",
  channelSessionId: CHANNEL,
  jobId: "job",
};

const pool = { query: async () => ({ rows: [] }) } as never;

function opts(extra: Partial<EscalationNoticeOptions> = {}): EscalationNoticeOptions {
  return {
    motivo: "pediu_humano",
    channel: {} as never,
    optedOutThisTurn: false,
    now: new Date("2026-09-20T06:00:00Z"),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    ...extra,
  };
}


function lastSend(): Record<string, unknown> {
  const callsLocal = runBeforeSend.mock.calls;
  expect(callsLocal.length).toBeGreaterThan(0);
  return callsLocal[callsLocal.length - 1]![0] as Record<string, unknown>;
}

beforeEach(() => {
  runBeforeSend.mockReset();
  runBeforeSend.mockImplementation(
    async () => ({ status: "sent", outcome: { kind: "sent" }, trace: [] }) as never,
  );
});

describe("escalation notice: which window the chain evaluates", () => {
  it("no declared origin sends as a REPLY; the #1984 default is unchanged", async () => {
    await notifyLeadOfEscalation(pool, ids, opts());
    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    expect(lastSend().resposta).toBe(true);
  });

  it("explicit `resposta` origin → `resposta: true` (`resposta_*` window)", async () => {
    await notifyLeadOfEscalation(pool, ids, opts({ origem: "resposta" }));
    expect(lastSend().resposta).toBe(true);
  });

  it("`disparo` origin (escalation in a follow-up) → `resposta: FALSE`", async () => {


    await notifyLeadOfEscalation(pool, ids, opts({ origem: "disparo" }));
    expect(runBeforeSend).toHaveBeenCalledTimes(1);
    expect(lastSend().resposta).toBe(false);
  });

  it("the trigger still passes the remaining contract; only the window changes", async () => {
    await notifyLeadOfEscalation(pool, ids, opts({ origem: "disparo" }));
    const args = lastSend();
    expect(args.resposta).toBe(false);


    expect(args.enforceSpinning).toBe(false);
    expect(typeof args.body).toBe("string");
    expect(args.channelSessionId).toBe(CHANNEL);
  });

  it("`avisarLeadLendoOContato` (budget, path without a turn) forwards the origin", async () => {
    await notifyLeadAfterLoadingContact(pool, ids, opts({ origem: "disparo" }));
    expect(lastSend().resposta).toBe(false);

    await notifyLeadAfterLoadingContact(pool, ids, opts());
    expect(lastSend().resposta).toBe(true);
  });

  it("a chain veto yields a not-notified outcome and retains the trigger origin", async () => {
    runBeforeSend.mockResolvedValueOnce({
      status: "vetoed",
      code: "messaging_window_closed",
      trace: [],
    } as never);
    const outcomeLocal = await notifyLeadOfEscalation(pool, ids, opts({ origem: "disparo" }));
    expect(lastSend().resposta).toBe(false);
    expect(outcomeLocal).toEqual({
      avisado: false,
      porque: "messaging_window_closed",
      motivoCodigo: "fora_da_janela",
    });
  });
});
