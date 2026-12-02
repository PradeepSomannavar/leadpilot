import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("./emit", () => ({ emitNotification: vi.fn() }));

import { toast } from "sonner";
import { entregarAviso } from "./deliver";
import { emitNotification } from "./emit";
import { gravarCanal } from "./prefs";

describe("entregarAviso", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("sem servidor no teste"))));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("manda toast and push when the dois channels estãthe ligados", async () => {
    entregarAviso({
      category: "lead_assigned",
      kind: "lead_assigned",
      title: "Lead atribuído",
      body: "Carlos",
    });
    expect(toast).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
  });

  it("omite push when the channel está disabled", async () => {
    gravarCanal("lead_won", "push", false);
    entregarAviso({
      category: "lead_won",
      kind: "lead_won",
      title: "Lead won",
      body: "ok",
    });
    expect(toast).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitNotification).not.toHaveBeenCalled();
  });

  it("push of message disabled: the lead atribuíof the continues indo à bandeja (each tipo é the its)", async () => {
    gravarCanal("message", "push", false);
    entregarAviso({ category: "lead_assigned", kind: "lead_assigned", title: "Lead atribuído", body: "Carlos" });
    expect(toast).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitNotification).toHaveBeenCalledTimes(1);
  });

  it("the push of the PRÓPRIO tipo disabled: nãthe vai à bandeja, and the toast stays", async () => {
    gravarCanal("lead_assigned", "push", false);
    entregarAviso({ category: "lead_assigned", kind: "lead_assigned", title: "Lead atribuído", body: "Carlos" });
    expect(toast).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(emitNotification).not.toHaveBeenCalled();
  });

  it("the toast of the message leva the theçãthe of abrir the conversation, and ela navega for the destino", () => {
    const assign = vi.fn();

    vi.stubGlobal("window", {
      location: { assign, origin: "https://app.teste" },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    });

    entregarAviso({
      category: "message",
      kind: "message_inbound",
      title: "Maria Souza",
      body: "oi",
      tag: "conv-1",
      href: "/app/inbox?id=conv-1",
    });

    const [, options] = vi.mocked(toast).mock.calls.at(-1) as unknown as [
      string,
      { action?: { label: string; onClick: () => void } },
    ];
    expect(options.action?.label).toBe("Open conversation");
    options.action!.onClick();
    expect(assign).toHaveBeenCalledWith("/app/inbox?id=conv-1");
  });

  it("aviso without destino nãthe ganha theçãthe — botãthe dead nãthe é conserto", () => {
    entregarAviso({
      category: "lead_assigned",
      kind: "lead_assigned",
      title: "Lead atribuído",
      body: "Carlos",
    });

    const [, options] = vi.mocked(toast).mock.calls.at(-1)!;
    expect(options?.action).toBeUndefined();
  });

  it("the toast stays with the conteúof the; the bandeja continues the opçãthe declarada", async () => {
    entregarAviso({
      category: "message",
      kind: "message_inbound",
      title: "Maria Souza",
      body: "oi",
      icon: "https://avatar",
      conteudo: "oculto",
    });
    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
    expect(vi.mocked(toast).mock.calls.at(-1)![0]).toBe("Maria Souza");
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "New alert", body: "", icon: undefined });
  });

  it("modo 'name': the bandeja mostra the título and the corpo without prévia, NEVER the corpo", async () => {
    entregarAviso({
      category: "mention",
      kind: "mention",
      title: "You were mentioned",
      body: "texto da nota",
      conteudo: "nome",
    });
    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "You were mentioned", body: "" });
  });

  it("without opçãthe declarada, pergunta to the server and aplica the resposta", async () => {
    const fetchFake = vi.fn(async () => new Response(JSON.stringify({ data: { conteudo: "nome" } }), { status: 200 }));
    vi.stubGlobal("fetch", fetchFake);
    entregarAviso({
      category: "lead_assigned",
      kind: "lead_assigned",
      title: "Lead assigned to you",
      body: "Carlos",
      corpoSemPrevia: "Carlos",
    });
    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
    expect(fetchFake).toHaveBeenCalledWith("/api/v1/notifications/push", expect.anything());
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "Lead assigned to you", body: "Carlos" });
  });

  it.each([
    ["servidor fora", async () => Promise.reject(new Error("rede"))],
    ["resposta sem a opção", async () => new Response(JSON.stringify({ data: {} }), { status: 200 })],
    ["opção desconhecida", async () => new Response(JSON.stringify({ data: { conteudo: "tudo" } }), { status: 200 })],
  ])("sem opção válida (%s), a bandeja sai neutra", async (_case, response) => {
    vi.stubGlobal("fetch", vi.fn(response));
    entregarAviso({ category: "call_inbound", kind: "call_inbound", title: "Incoming call", body: "Ana · 11 99999-0000" });
    await vi.waitFor(() => expect(emitNotification).toHaveBeenCalledTimes(1));
    expect(vi.mocked(emitNotification).mock.calls.at(-1)![0]).toMatchObject({ title: "New alert", body: "" });
  });
});
