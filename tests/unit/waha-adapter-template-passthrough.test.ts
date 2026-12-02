import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as SendMessageModule from "@/lib/agent-engine/edge/crm/send-message";

const sendTurnMessage = vi.hoisted(() => vi.fn());

vi.mock("@/lib/agent-engine/edge/crm/send-message", async (importOriginal) => {
  const real = await importOriginal<typeof SendMessageModule>();
  return { ...real, sendTurnMessage };
});

const { WahaChannelAdapter } = await import("@/lib/agent-engine/edge/channel/waha-adapter");

const TEMPLATE = {
  name: "pedido_confirmado",
  language: "pt_BR",
  values: { "1": "Ana", "2": "1234" },
};

function send(extra: Record<string, unknown> = {}) {
  return {
    tenantId: "org-1",
    leadId: "lead-1",
    jobId: "job-1",
    seq: 1,
    conversationId: "conv-1",
    body: "Olá Ana, seu pedido 1234 foi confirmado.",
    ...extra,
  };
}

function adapter() {


  return new WahaChannelAdapter({} as never, {} as never);
}

beforeEach(() => {
  sendTurnMessage.mockReset();
  sendTurnMessage.mockResolvedValue({ kind: "sent", idempotencyKey: "k", crmMessageId: "m" });
});

describe("WahaChannelAdapter — template cannot fall into the path", () => {
  it("passes the template to the sink, with name, language and values intact", async () => {
    await adapter().send(send({ template: TEMPLATE }));

    const received = sendTurnMessage.mock.calls[0]?.[2] as { template?: unknown };
    expect(received.template).toEqual(TEMPLATE);
  });

  it("the RENDERED body accompanies the template — this is what the gates evaluated", async () => {


    await adapter().send(send({ template: TEMPLATE }));

    const received = sendTurnMessage.mock.calls[0]?.[2] as { body?: string };
    expect(received.body).toBe("Olá Ana, seu pedido 1234 foi confirmado.");
  });

  it("Ordinary text sending follows WITHOUT the field — 'absent' and 'empty' are not the same", async () => {


    await adapter().send(send());

    const received = sendTurnMessage.mock.calls[0]?.[2] as { template?: unknown };
    expect(received.template).toBeUndefined();
  });
});
