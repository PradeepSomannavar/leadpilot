import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastFalso: toastFalse, fetchFalso: fetchFalse } = vi.hoisted(() => ({
  toastFalso: vi.fn(),
  fetchFalso: vi.fn(),
}));


const channel = vi.hoisted(() => ({ onChange: null as ((p: unknown) => void) | null }));

vi.mock("sonner", () => ({ toast: toastFalse }));
vi.mock("@/lib/notifications/emit", () => ({ emitNotification: vi.fn() }));
vi.mock("@/lib/notifications/push_client", () => ({ syncPushSubscription: vi.fn() }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useActiveOrg: () => ({ orgId: "org-1" }) }));
vi.mock("@/hooks/notifications/OpenConversationContext", () => ({
  getOpenConversationId: () => null,
}));
vi.mock("@/hooks/realtime/useRealtimeChannel", () => ({
  useRealtimeChannel: (opts: { onChange: (p: unknown) => void }) => {
    channel.onChange = opts.onChange;
    return { status: "subscribed", ultimaEntrega: { current: null } };
  },
}));

import { useInboundMessageAlerts } from "@/hooks/notifications/useInboundMessageAlerts";


const ROWS_OF_ROUND = 300;

const CONVERSATIONS = ["conv-a", "conv-b", "conv-c"] as const;

function answer(ok: boolean, body?: unknown) {
  return { ok, status: ok ? 200 : 500, url: "https://app.teste/api", json: async () => body };
}

interface RowOfBatch {
  new: {
    id: string;
    direction: string;
    conversation_id: string;
    contact_id: string;
    type: string;
    body: string;
    sent_via: string;
    metadata: unknown;
  };
}


function importada(i: number, brand: unknown = { historico_importado: "true" }): RowOfBatch {
  return {
    new: {
      id: `imp-${i}`,
      direction: "inbound",
      conversation_id: CONVERSATIONS[i % CONVERSATIONS.length]!,
      contact_id: `ct-${i % CONVERSATIONS.length}`,
      type: "text",
      body: `mensagem do acervo ${i}`,
      sent_via: "external_device",
      metadata: brand,
    },
  };
}


function real(id: string, metadata: unknown = null): RowOfBatch {
  return {
    new: {
      id,
      direction: "inbound",
      conversation_id: "conv-real",
      contact_id: "ct-real",
      type: "text",
      body: "chegou agora",
      sent_via: "waha",
      metadata,
    },
  };
}


function ordersByRoute(): Record<string, number> {
  const count: Record<string, number> = {};
  for (const call of fetchFalse.mock.calls) {
    const url = String(call[0]);
    const route = url.includes("/avatar")
      ? "avatar"
      : url.includes("/aviso-de-mensagem")
        ? "aviso-de-mensagem"
        : url.includes("/contacts/")
          ? "contato"
          : url.includes("/conversations/")
            ? "conversa"
            : url;
    count[route] = (count[route] ?? 0) + 1;
  }
  return count;
}

function totalOfOrders(): number {
  return Object.values(ordersByRoute()).reduce((sum, n) => sum + n, 0);
}

async function deliverBatch(payloads: unknown[]): Promise<void> {
  renderHook(() => useInboundMessageAlerts());
  await waitFor(() => expect(channel.onChange).not.toBeNull());
  for (const payload of payloads) channel.onChange!(payload);
  await new Promise((r) => setTimeout(r, 250));
}

beforeEach(() => {
  vi.clearAllMocks();
  channel.onChange = null;
  vi.stubGlobal("fetch", fetchFalse);
  fetchFalse.mockImplementation(async (url: string) => {
    if (url.includes("/avatar")) return answer(false);
    if (url.includes("/aviso-de-mensagem")) {
      return answer(true, { data: { avisar: true, conteudo: "oculto" } });
    }
    return answer(true, { data: { display_name: "Maria Souza" } });
  });
});

describe("the imported history batch does not notify anyone (#3427)", () => {
  it("300 lines of a round with the mapper's mark make NO orders", async () => {
    await deliverBatch(Array.from({ length: ROWS_OF_ROUND }, (_, i) => importada(i)));


    expect(ordersByRoute()["aviso-de-mensagem"] ?? 0).toBe(0);
    expect(totalOfOrders()).toBe(0);
    expect(toastFalse).not.toHaveBeenCalled();
  });

  it("tag boolean form (jsonb) shuts entire batch equal", async () => {
    await deliverBatch(
      Array.from({ length: ROWS_OF_ROUND }, (_, i) =>
        importada(i, { historico_importado: true }),
      ),
    );

    expect(totalOfOrders()).toBe(0);
    expect(toastFalse).not.toHaveBeenCalled();
  });

  it("control: the actual message in the middle of the round prompts ONCE (the cutoff is per line)", async () => {
    const batch = Array.from({ length: ROWS_OF_ROUND - 1 }, (_, i) => importada(i));
    batch.splice(150, 0, real("msg-real"));

    await deliverBatch(batch);

    expect(toastFalse).toHaveBeenCalledTimes(1);
    expect(toastFalse.mock.calls[0]![0]).toBe("Maria Souza");

    expect(ordersByRoute()).toEqual({ "aviso-de-mensagem": 1, contato: 1, avatar: 1 });
  });

  it("control: two real messages in the same round warn twice (there is no global mute)", async () => {
    const batch = Array.from({ length: ROWS_OF_ROUND - 2 }, (_, i) => importada(i));
    batch.splice(10, 0, real("msg-real-1"));
    batch.splice(200, 0, real("msg-real-2"));

    await deliverBatch(batch);

    expect(toastFalse).toHaveBeenCalledTimes(2);
    expect(ordersByRoute()["aviso-de-mensagem"]).toBe(2);
  });

  it("the mark with another value ('false') does not remain silent: metadata is not synonymous with collection", async () => {
    const batch = Array.from({ length: 10 }, (_, i) => importada(i, { historico_importado: "false" }));

    await deliverBatch(batch);

    expect(toastFalse).toHaveBeenCalledTimes(10);
    expect(ordersByRoute()["aviso-de-mensagem"]).toBe(10);
  });

  it("positive control: five real messages without metadata warn five times", async () => {
    await deliverBatch(Array.from({ length: 5 }, (_, i) => real(`real-${i}`)));

    expect(toastFalse).toHaveBeenCalledTimes(5);
    expect(ordersByRoute()).toEqual({ "aviso-de-mensagem": 5, contato: 5, avatar: 5 });
  });
});
