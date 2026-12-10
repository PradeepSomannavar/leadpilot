import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { toastFalso: toastFalse, fromDoBrowser: fromOfBrowser, fetchFalso: fetchFalse } = vi.hoisted(() => ({
  toastFalso: vi.fn(),
  fromDoBrowser: vi.fn(),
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
vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    from: (table: string) => {
      fromOfBrowser(table);
      const empty = { data: null, error: null };
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => empty,
        single: async () => empty,
        then: (resolves: (v: unknown) => unknown) => Promise.resolve(empty).then(resolves),
      };
      return query;
    },
  }),
  prepareRealtimeAuthentication: vi.fn(),
}));

import { useInboundMessageAlerts } from "@/hooks/notifications/useInboundMessageAlerts";

type AnswerFalse = {
  ok: boolean;
  status: number;
  url: string;
  json: () => Promise<unknown>;
};

function answer(ok: boolean, body?: unknown, url = "https://app.teste/api"): AnswerFalse {
  return { ok, status: ok ? 200 : 403, url, json: async () => body };
}


function message(fields: Record<string, unknown> = {}) {
  return {
    new: {
      id: "msg-1",
      direction: "inbound",
      conversation_id: "conv-1",
      contact_id: "ct-1",
      type: "text",
      body: "  oi, tudo bem?  ",
      ...fields,
    },
  };
}


async function warns(payload: unknown) {
  renderHook(() => useInboundMessageAlerts());
  await waitFor(() => expect(channel.onChange).not.toBeNull());
  channel.onChange!(payload);
  await waitFor(() => expect(toastFalse).toHaveBeenCalled());
  return toastFalse.mock.calls.at(-1)! as [
    string,
    {
      description?: string;
      action?: { label: string; onClick: () => void };
      style?: { borderLeft?: string };
    },
  ];
}

beforeEach(() => {
  vi.clearAllMocks();
  channel.onChange = null;
  vi.stubGlobal("fetch", fetchFalse);
});

describe("new message notice - who sent it", () => {
  it("the channel's brand comes from the route's verdict, without an additional request to the conversation", async () => {
    fetchFalse.mockImplementation(async (url: string) => {
      if (url.includes("/aviso-de-mensagem")) {
        return answer(true, { data: { avisar: true, conteudo: "nome", canal: "instagram" } });
      }
      if (url.includes("/avatar")) return answer(false);
      return answer(true, { data: { display_name: "Maria Souza" } });
    });

    const [, options] = await warns(message());

    expect(options.style?.borderLeft).toBe("3px solid var(--color-canal-instagram)");
    expect(fetchFalse).not.toHaveBeenCalledWith("/api/v1/conversations/conv-1", expect.anything());
  });

  it("offline verdict: the warning goes out anyway, with a neutral brand", async () => {
    fetchFalse.mockImplementation(async (url: string) => {
      if (url.includes("/aviso-de-mensagem") || url.includes("/avatar")) return answer(false);
      return answer(true, { data: { display_name: "Maria Souza" } });
    });

    const [, options] = await warns(message());

    expect(options.style?.borderLeft).toBe("3px solid var(--color-text-muted)");
  });

  it("shows the name that the authenticated ROUTE returned, not the usual literal", async () => {
    fetchFalse.mockImplementation(async (url: string) => {
      if (url.includes("/avatar")) return answer(false);
      return answer(true, { data: { name: null, display_name: "Maria Souza" } });
    });

    const [titulo, options] = await warns(message());

    expect(titulo).toBe("Maria Souza");
    expect(options.description).toBe("oi, tudo bem?");
    expect(options.action?.label).toBe("Open conversation");


    expect(fetchFalse).toHaveBeenCalledWith("/api/v1/contacts/ct-1", { credentials: "include" });
  });

  it("does not consult the browser's anonymous client — it was the one that reset silently", async () => {
    fetchFalse.mockImplementation(async (url: string) =>
      url.includes("/avatar")
        ? answer(false)
        : answer(true, { data: { display_name: "Maria Souza" } }),
    );

    await warns(message());

    expect(fromOfBrowser).not.toHaveBeenCalled();
  });

  it("searches for the CONVERSA contact via route when the payload does not contain contact_id", async () => {
    fetchFalse.mockImplementation(async (url: string) => {
      if (url === "/api/v1/conversations/conv-1") {
        return answer(true, { data: { contact_id: "ct-2" } });
      }
      if (url === "/api/v1/contacts/ct-2") return answer(true, { data: { name: "Joana Ribeiro" } });
      return answer(false);
    });

    const [titulo] = await warns(message({ contact_id: undefined }));

    expect(titulo).toBe("Joana Ribeiro");
    expect(fetchFalse).toHaveBeenCalledWith("/api/v1/conversations/conv-1", {
      credentials: "include",
    });
    expect(fromOfBrowser).not.toHaveBeenCalled();
  });

  it("with the route refusing (403), the warning comes out with the usual text — it does not pop", async () => {
    fetchFalse.mockImplementation(async () =>
      answer(false, { error: { code: "forbidden", message: "Sem acesso." } }),
    );

    const [titulo, options] = await warns(message());

    expect(titulo).toBe("New message");
    expect(options.description).toBe("oi, tudo bem?");
  });

  it("contact without a presentable name falls into the usual text, instead of inventing a name", async () => {
    fetchFalse.mockImplementation(async (url: string) =>
      url.includes("/avatar")
        ? answer(false)
        : answer(true, { data: { name: null, display_name: null } }),
    );

    const [titulo] = await warns(message());

    expect(titulo).toBe("New message");
  });
});
