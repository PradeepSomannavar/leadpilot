import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/customer-service/fronteira-server", () => ({ guardServiceEffect: vi.fn(async () => {}) }));
vi.mock("@/lib/escalation/disponibilidade", () => ({
  customerServiceExpectation: vi.fn(async () => ({ frase: "Uma pessoa vai responder." })),
}));
vi.mock("@/lib/leads/agent-activity", () => ({ emitAgentActivityForContact: vi.fn(async () => true) }));
vi.mock("@/lib/agent-engine/cron/scheduler", () => ({ cancelPendingCronsForLead: vi.fn(async () => {}) }));

import { applyRequestHumanHandoff } from "@/lib/agent-engine/agent/human-handoff";

const queries: Array<{ sql: string; params: unknown[] }> = [];


const db = {
  query: vi.fn(async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params });
    if (/select media_url, media_derived_status/.test(sql)) {
      return { rows: [{ media_url: "https://waha/audio.ogg", media_derived_status: "pending" }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  }),
};

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), child: () => log };

async function pass(pendingCustomer: string[]): Promise<Record<string, unknown>> {
  const r = await applyRequestHumanHandoff(
    db as never,
    { tenantId: "org1", leadId: "cont1", conversationId: "conv1" },
    {
      conversationSummary: "resumo",
      contextoDoTurno: { checkpoint: null, pendentesDoCliente: pendingCustomer },
      avisoAoLead: { avisado: true },
      gatilho: { inboundMessageId: "msg-audio" },
      log: log as never,
    },
    { por_que: "o cliente quer falar com uma pessoa" },
  );
  expect(r.ok).toBe(true);
  const update = queries.find((c) => /update conversations/.test(c.sql) && /bot_silenced_until/.test(c.sql));
  expect(update, "o handoff não gravou a conversa").toBeTruthy();
  return JSON.parse(String(update!.params[5])) as Record<string, unknown>;
}

describe("the technical handoff mark only appears when the cause is a lack of text (#2210)", () => {
  beforeEach(() => {
    queries.length = 0;
    db.query.mockClear();
  });

  it("explicit text request in the same batch as the pending audio: DO NOT mark", async () => {
    const brand = await pass(["quero falar com um atendente", "[audio]"]);
    expect(brand, "o pedido do lead seria desfeito quando a transcrição chegasse").toEqual({});
  });

  it("any other word from the customer on the shift also DOES NOT score", async () => {
    expect(await pass(["[audio]", "vocês aceitam cartão?"])).toEqual({});
  });

  it("without knowing what the customer said (empty list): DO NOT mark", async () => {
    expect(await pass([])).toEqual({});
  });

  it("only unreadable media in turn: mark — check that the probe is alive", async () => {
    const brand = await pass(["[audio]", "[audio]"]);
    expect(brand).toMatchObject({
      handoff_tecnico: {
        causa: "derivacao_ausente",
        message_id: "msg-audio",
        motivo_gravado: "o cliente quer falar com uma pessoa",
      },
    });

    expect((brand.handoff_tecnico as Record<string, unknown>).marcado_em).toBeUndefined();
  });
});
