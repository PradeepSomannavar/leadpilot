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

function envio(extra: Record<string, unknown> = {}) {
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
  // O pool e o cfg não são exercitados: `sendTurnMessage` é o seam, e é ele que
  // este teste observa.
  return new WahaChannelAdapter({} as never, {} as never);
}

beforeEach(() => {
  sendTurnMessage.mockReset();
  sendTurnMessage.mockResolvedValue({ kind: "sent", idempotencyKey: "k", crmMessageId: "m" });
});

describe("WahaChannelAdapter — o template não pode cair no caminho", () => {
  it("repassa o template ao sink, com nome, idioma e valores intactos", async () => {
    await adapter().send(envio({ template: TEMPLATE }));

    const recebido = sendTurnMessage.mock.calls[0]?.[2] as { template?: unknown };
    expect(recebido.template).toEqual(TEMPLATE);
  });

  it("o corpo RENDERIZADO acompanha o template — é o que os gates avaliaram", async () => {
    // A borda usa o `body` para o registro e para qualquer canal que só saiba texto.
    // Mandar o template sem o corpo renderizado gravaria a mensagem vazia no histórico.
    await adapter().send(envio({ template: TEMPLATE }));

    const recebido = sendTurnMessage.mock.calls[0]?.[2] as { body?: string };
    expect(recebido.body).toBe("Olá Ana, seu pedido 1234 foi confirmado.");
  });

  it("envio de texto comum segue SEM o campo — 'ausente' e 'vazio' não são o mesmo", async () => {
    // A borda decide `type: 'template'` pela PRESENÇA do campo. Um objeto vazio no
    // lugar de `undefined` marcaria toda mensagem de texto como template.
    await adapter().send(envio());

    const recebido = sendTurnMessage.mock.calls[0]?.[2] as { template?: unknown };
    expect(recebido.template).toBeUndefined();
  });
});
