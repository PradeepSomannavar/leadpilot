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
import { emitNotification } from "@/lib/notifications/emit";

const ROUTE_OF_VERDICT = "/api/v1/conversations/conv-1/aviso-de-mensagem";

function answer(ok: boolean, body?: unknown) {
  return { ok, status: ok ? 200 : 500, url: "https://app.teste/api", json: async () => body };
}

function message() {
  return {
    new: { id: "msg-1", direction: "inbound", conversation_id: "conv-1", contact_id: "ct-1", type: "text", body: "oi" },
  };
}


function server(verdict: () => ReturnType<typeof answer>) {
  fetchFalse.mockImplementation(async (url: string) => {
    if (url === ROUTE_OF_VERDICT) return verdict();
    if (url.includes("/avatar")) return answer(false);
    return answer(true, { data: { display_name: "Maria Souza" } });
  });
}

async function delivery() {
  renderHook(() => useInboundMessageAlerts());
  await waitFor(() => expect(channel.onChange).not.toBeNull());
  channel.onChange!(message());
  await waitFor(() =>
    expect(fetchFalse).toHaveBeenCalledWith(ROUTE_OF_VERDICT, { credentials: "include" }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  channel.onChange = null;
  vi.stubGlobal("fetch", fetchFalse);
});

describe("new message notice — who receives it", () => {
  it("warn=true (responsible, admin or conversation without owner) → shows the warning", async () => {
    server(() => answer(true, { data: { avisar: true } }));
    await delivery();
    await waitFor(() => expect(toastFalse).toHaveBeenCalled());
    expect(toastFalse.mock.calls.at(-1)![0]).toBe("Maria Souza");
  });

  it("warn=false (someone else's conversation) → no warning, nor search for contact", async () => {
    server(() => answer(true, { data: { avisar: false } }));
    await delivery();

    await new Promise((r) => setTimeout(r, 20));
    expect(toastFalse).not.toHaveBeenCalled();
    expect(fetchFalse).not.toHaveBeenCalledWith("/api/v1/contacts/ct-1", { credentials: "include" });
  });

  it("verdict route failing → warns, as before rule", async () => {
    server(() => answer(false, { error: { code: "internal_error" } }));
    await delivery();
    await waitFor(() => expect(toastFalse).toHaveBeenCalled());
  });

});

describe("new message warning — what the system tray shows", () => {
  it("conteudo=hidden → the tray does not say who or what; toast, within the app, continues with everything", async () => {
    server(() => answer(true, { data: { avisar: true, conteudo: "oculto" } }));
    await delivery();
    await waitFor(() => expect(emitNotification).toHaveBeenCalled());
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "New alert", body: "" });
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0].icon).toBeUndefined();
    expect(toastFalse.mock.calls.at(-1)![0]).toBe("Maria Souza");
  });

  it("content=name → the tray says who, without the text", async () => {
    server(() => answer(true, { data: { avisar: true, conteudo: "nome" } }));
    await delivery();
    await waitFor(() => expect(emitNotification).toHaveBeenCalled());
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "Maria Souza", body: "New message" });
  });

  it("conteudo=nome_e_previa → the tray shows the text", async () => {
    server(() => answer(true, { data: { avisar: true, conteudo: "nome_e_previa" } }));
    await delivery();
    await waitFor(() => expect(emitNotification).toHaveBeenCalled());
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "Maria Souza", body: "oi" });
  });

  it.each([
    ["rota falhando", () => answer(false, { error: { code: "internal_error" } })],
    ["sem o campo", () => answer(true, { data: { avisar: true } })],
    ["invalid value", () => answer(true, { data: { avisar: true, conteudo: "tudo" } })],
  ])("%s → warns, with the tray in hidden mode", async (caseValue, verdict) => {
    server(verdict);
    await delivery();
    await waitFor(() => expect(emitNotification).toHaveBeenCalled());
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "New alert", body: "" });
  });
});
