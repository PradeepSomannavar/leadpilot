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

function answer(ok: boolean, body?: unknown) {
  return { ok, status: ok ? 200 : 500, url: "https://app.teste/api", json: async () => body };
}

function message(metadata?: unknown) {
  return {
    new: {
      id: "msg-1",
      direction: "inbound",
      conversation_id: "conv-1",
      contact_id: "ct-1",
      type: "text",
      body: "mensagem do acervo",
      ...(metadata === undefined ? {} : { metadata }),
    },
  };
}


async function deliver(payload: unknown) {
  renderHook(() => useInboundMessageAlerts());
  await waitFor(() => expect(channel.onChange).not.toBeNull());
  channel.onChange!(payload);
  await new Promise((r) => setTimeout(r, 50));
  return fetchFalse.mock.calls.length;
}

beforeEach(() => {
  vi.clearAllMocks();
  channel.onChange = null;
  vi.stubGlobal("fetch", fetchFalse);
  fetchFalse.mockImplementation(async (url: string) => {
    if (url.includes("/avatar")) return answer(false);
    if (url.includes("/aviso-de-mensagem")) return answer(true, { data: { avisar: true, conteudo: "oculto" } });
    return answer(true, { data: { display_name: "Maria Souza" } });
  });
});

describe("imported history does not prompt browser (#3427)", () => {
  it("line with metadata.historico_importado = 'true' does not make a request or toast", async () => {
    const orders = await deliver(message({ historico_importado: "true" }));

    expect(orders).toBe(0);
    expect(toastFalse).not.toHaveBeenCalled();
  });

  it("control: the SAME message without the mark warns (toast and orders go out)", async () => {
    const orders = await deliver(message());

    expect(toastFalse).toHaveBeenCalledTimes(1);
    expect(toastFalse.mock.calls[0]![0]).toBe("Maria Souza");
    expect(orders).toBeGreaterThan(0);
  });

  it("metadata with historico_importado = 'false' keeps warning", async () => {
    await deliver(message({ historico_importado: "false" }));

    expect(toastFalse).toHaveBeenCalledTimes(1);
  });

  it("the boolean form of the tag (true) is also silent — it's the same line in jsonb", async () => {
    const orders = await deliver(message({ historico_importado: true }));

    expect(orders).toBe(0);
    expect(toastFalse).not.toHaveBeenCalled();
  });

  it("missing metadata or in another format does not create history: warn", async () => {
    await deliver(message(null));
    expect(toastFalse).toHaveBeenCalledTimes(1);

    vi.clearAllMocks();
    await deliver(message({ outra_coisa: "x" }));
    expect(toastFalse).toHaveBeenCalledTimes(1);
  });
});
