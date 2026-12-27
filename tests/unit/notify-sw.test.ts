// @vitest-environment node
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

const SOURCE = readFileSync("public/notify-sw.js", "utf8");
const ORIGIN = "https://crm.example";

interface Window {
  url: string;
  visibilityState: "visible" | "hidden";
  focused: boolean;
  focus: ReturnType<typeof vi.fn>;
  navigate?: ReturnType<typeof vi.fn>;
  postMessage: ReturnType<typeof vi.fn>;
}

function window(path: string, visibilityState: Window["visibilityState"] = "visible", focused = false): Window {
  return {
    url: ORIGIN + path,
    visibilityState,
    focused,
    focus: vi.fn().mockResolvedValue(undefined),
    navigate: vi.fn().mockResolvedValue(undefined),
    postMessage: vi.fn(),
  };
}

function load(options: { janelas?: Window[]; fetch?: (r: unknown) => Promise<unknown>; lingua?: string } = {}) {
  const handlers: Record<string, (event: unknown) => void> = {};
  const showNotification = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  const getNotifications = vi.fn().mockResolvedValue([{ close: close }]);
  const openWindow = vi.fn().mockResolvedValue(undefined);
  const enable = vi.fn().mockResolvedValue(undefined);
  const fetch = vi.fn(options.fetch ?? (async () => new Response("ok")));
  const self = {
    location: { origin: ORIGIN },
    navigator: { language: options.lingua ?? "pt-BR" },
    registration: { showNotification, getNotifications, navigationPreload: { enable } },
    clients: {
      matchAll: vi.fn().mockResolvedValue(options.janelas ?? []),
      openWindow,
      claim: vi.fn().mockResolvedValue(undefined),
    },
    skipWaiting: vi.fn().mockResolvedValue(undefined),
    addEventListener: (type: string, fn: (event: unknown) => void) => {
      handlers[type] = fn;
    },
  };
  vm.runInNewContext(SOURCE, { self, fetch, Response, URL, String, Promise });
  return { handlers, showNotification, getNotifications, fechar: close, openWindow, enable, fetch, self };
}


async function trigger(fn: ((event: unknown) => void) | undefined, extra: Record<string, unknown> = {}) {
  const esperas: Promise<unknown>[] = [];
  let answer: Promise<unknown> | undefined;
  const event = {
    waitUntil: (p: Promise<unknown>) => esperas.push(p),
    respondWith: (p: Promise<unknown>) => {
      answer = p;
    },
    ...extra,
  };
  expect(fn).toBeTypeOf("function");
  fn?.(event);
  await Promise.all(esperas);
  return { resposta: answer ? await answer : undefined, respondeu: answer !== undefined };
}

const pushOf = (payload: unknown) => ({
  data: {
    json: () => {
      if (typeof payload === "string") throw new SyntaxError("não é JSON");
      return payload;
    },
  },
});

describe("push: every push becomes a notification", () => {
  it("without open window, shows with sound and payload tag", async () => {
    const sw = load();
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1", href: "/app/inbox?id=c1" }));
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    const [titulo, options] = sw.showNotification.mock.calls[0] ?? [];
    expect(titulo).toBe("Maria");
    expect(options).toMatchObject({ tag: "msg:c1", silent: false, renotify: true, data: { href: "/app/inbox?id=c1" } });
    expect(options).not.toHaveProperty("badge");
  });

  it("with the app in view, it STILL shows — silent, because the page has already played the sound", async () => {
    const sw = load({ janelas: [window("/app/inbox")] });
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1" }));
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.showNotification.mock.calls[0]?.[1]).toMatchObject({ tag: "msg:c1", silent: true, renotify: false });
  });

  it("window in focus READING the conversation: shows (iOS rule) and then closes", async () => {
    const sw = load({ janelas: [window("/app/inbox?id=c1", "visible", true)] });
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1" }));
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.getNotifications).toHaveBeenCalledWith({ tag: "msg:c1" });
    expect(sw.fechar).toHaveBeenCalled();
  });

  it.each([
    ["outra conversa aberta", window("/app/inbox?id=c2", "visible", true)],
    ["a conversa aberta, mas sem foco", window("/app/inbox?id=c1", "visible", false)],
  ])("%s: the warning is in the tray", async (name, j) => {
    const sw = load({ janelas: [j] });
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1" }));
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.fechar).not.toHaveBeenCalled();
  });

  it("window visible outside the app (login) does not shut down: there is no local warning there", async () => {
    const sw = load({ janelas: [window("/login")] });
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1" }));
    expect(sw.showNotification.mock.calls[0]?.[1]).toMatchObject({ silent: false, renotify: true });
  });

  it("type without local warning (task) is not silent even with the app in sight", async () => {
    const sw = load({ janelas: [window("/app/inbox")] });
    await trigger(sw.handlers.push, pushOf({ title: "Tarefa", body: "ligar", tag: "task:t1" }));
    expect(sw.showNotification.mock.calls[0]?.[1]).toMatchObject({ silent: false, renotify: true });
  });

  it("non-JSON payload shows default warning", async () => {
    const sw = load();
    await trigger(sw.handlers.push, pushOf("texto solto"));
    expect(sw.showNotification).toHaveBeenCalledTimes(1);
    expect(sw.showNotification.mock.calls[0]?.[0]).toBe("New message");
  });

  it("empty tag does not drop the warning (renotify without tag throws it in the browser)", async () => {
    const sw = load();
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "" }));
    expect(sw.showNotification.mock.calls[0]?.[1]).toMatchObject({ tag: "msg" });
  });

  it("If the browser rejects the options, it still shows only the title and body", async () => {
    const sw = load();
    sw.showNotification.mockRejectedValueOnce(new TypeError("opção recusada"));
    await trigger(sw.handlers.push, pushOf({ title: "Maria", body: "oi", tag: "msg:c1" }));
    expect(sw.showNotification).toHaveBeenCalledTimes(2);
    expect(sw.showNotification.mock.calls[1]).toEqual(["Maria", { body: "oi" }]);
  });
});

describe("fetch: only browsing without a network gets a response from SW", () => {
  const navigation = (method = "GET") => ({ request: { mode: "navigate", method, url: ORIGIN + "/app/inbox" } });

  it("GET navigation without network drops to neutral page, 503, no data", async () => {
    const sw = load({ fetch: async () => Promise.reject(new TypeError("Failed to fetch")) });
    const { resposta: answer } = await trigger(sw.handlers.fetch, { ...navigation(), preloadResponse: Promise.resolve(undefined) });
    const r = answer as Response;
    expect(r.status).toBe(503);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    const html = await r.text();
    expect(html).toContain("No connection");
    expect(html).toContain("Try again");
  });

  it.each(["pt-BR", "es-AR"])("the offline page remains in English in the browser %s", async (language) => {
    const sw = load({ lingua: language, fetch: async () => Promise.reject(new TypeError("x")) });
    const { resposta: answer } = await trigger(sw.handlers.fetch, { ...navigation(), preloadResponse: Promise.resolve(undefined) });
    const html = await (answer as Response).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain("No connection");
    expect(html).not.toContain("Sem conexão");
    expect(html).not.toContain("Sin conexión");
  });

  it.each([307, 500])("%i response from the server passes intact (it's the SAME object)", async (status) => {
    const doServer = new Response(null, { status });
    const sw = load({ fetch: async () => doServer });
    const { resposta: answer } = await trigger(sw.handlers.fetch, { ...navigation(), preloadResponse: Promise.resolve(undefined) });
    expect(answer).toBe(doServer);
  });

  it("with navigation preload, use its answer and don't search again", async () => {
    const preload = new Response("pre");
    const sw = load();
    const { resposta: answer } = await trigger(sw.handlers.fetch, { ...navigation(), preloadResponse: Promise.resolve(preload) });
    expect(answer).toBe(preload);
    expect(sw.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["requisição que não é navegação", { request: { mode: "cors", method: "GET", url: ORIGIN + "/api/v1/x" } }],
    ["navegação POST", navigation("POST")],
  ])("%s goes straight through, without respondWith", async (name, eventLocal) => {
    const sw = load();
    const { respondeu: answered } = await trigger(sw.handlers.fetch, eventLocal);
    expect(answered).toBe(false);
  });

  it("install does not register static route: the offline page depends only on the fetch handler", async () => {


    const sw = load();
    const addRoutes = vi.fn().mockResolvedValue(undefined);
    await trigger(sw.handlers.install, { addRoutes });
    expect(addRoutes).not.toHaveBeenCalled();
    expect(sw.self.skipWaiting).toHaveBeenCalled();
  });

  it("activate turns on navigation preload and takes over the tabs", async () => {
    const sw = load();
    await trigger(sw.handlers.activate);
    expect(sw.enable).toHaveBeenCalled();
    expect(sw.self.clients.claim).toHaveBeenCalled();
  });
});

describe("click on notification", () => {
  const click = (href: string) => ({ notification: { close: vi.fn(), data: { href } } });

  it("focuses on the app window (not the first one) and navigates to the destination", async () => {
    const login = window("/login");
    const app = window("/app/agenda");
    const sw = load({ janelas: [login, app] });
    await trigger(sw.handlers.notificationclick, click("/app/inbox?id=c1"));
    expect(app.focus).toHaveBeenCalled();
    expect(app.navigate).toHaveBeenCalledWith(ORIGIN + "/app/inbox?id=c1");
    expect(login.focus).not.toHaveBeenCalled();
  });

  it("destination from another origin turns to inbox", async () => {
    const app = window("/app");
    const sw = load({ janelas: [app] });
    await trigger(sw.handlers.notificationclick, click("https://outro.example/x"));
    expect(app.navigate).toHaveBeenCalledWith(ORIGIN + "/app/inbox");
  });

  it("with multiple app windows, go to the one with focus, not the first", async () => {
    const behind = window("/app/agenda", "hidden");
    const visible = window("/app/contacts", "visible");
    const inFocus = window("/app/settings", "visible", true);
    const sw = load({ janelas: [behind, visible, inFocus] });
    await trigger(sw.handlers.notificationclick, click("/app/inbox?id=c1"));
    expect(inFocus.navigate).toHaveBeenCalledWith(ORIGIN + "/app/inbox?id=c1");
    expect(behind.navigate).not.toHaveBeenCalled();
  });

  it("without focusing on any, prefers the visible", async () => {
    const behind = window("/app/agenda", "hidden");
    const visible = window("/app/contacts", "visible");
    const sw = load({ janelas: [behind, visible] });
    await trigger(sw.handlers.notificationclick, click("/app/inbox?id=c1"));
    expect(visible.navigate).toHaveBeenCalled();
    expect(behind.navigate).not.toHaveBeenCalled();
  });

  it("warning without destination (the local warning sends an empty href) only focuses, does not remove the person from the screen", async () => {
    const app = window("/app/settings/notifications", "visible", true);
    const sw = load({ janelas: [app] });
    await trigger(sw.handlers.notificationclick, click(""));
    expect(app.focus).toHaveBeenCalled();
    expect(app.navigate).not.toHaveBeenCalled();
    expect(app.postMessage).not.toHaveBeenCalled();
  });

  it("warning with no destination and no window opens the app", async () => {
    const sw = load({ janelas: [] });
    await trigger(sw.handlers.notificationclick, click(""));
    expect(sw.openWindow).toHaveBeenCalledWith(ORIGIN + "/app");
  });

  it("without any windows, open one", async () => {
    const sw = load({ janelas: [] });
    await trigger(sw.handlers.notificationclick, click("/app/inbox?id=c1"));
    expect(sw.openWindow).toHaveBeenCalledWith(ORIGIN + "/app/inbox?id=c1");
  });

  it("navigate refused (window not controlled) drops page warning", async () => {
    const app = window("/app");
    app.navigate = vi.fn().mockRejectedValue(new TypeError("não controlada"));
    const sw = load({ janelas: [app] });
    await trigger(sw.handlers.notificationclick, click("/app/inbox?id=c1"));
    expect(app.postMessage).toHaveBeenCalledWith({ type: "notify-open", href: ORIGIN + "/app/inbox?id=c1" });
  });
});
