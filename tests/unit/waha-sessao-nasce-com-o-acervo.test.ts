import { afterEach, describe, expect, it, vi } from "vitest";

import { IGNORED_CONVERSATIONS, WahaClient } from "@/lib/waha/client";

interface Call {
  metodo: string;
  caminho: string;
  corpo: Record<string, unknown> | null;
}


interface SessionDoDouble {
  name: string;
  status: string;
  engine: string;
  config: Record<string, unknown> | null;
}

function instrumentarWaha(initial: SessionDoDouble | null) {
  let session = initial;
  const calls: Call[] = [];

  const body = (init?: RequestInit): Record<string, unknown> | null =>
    init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;

  const fetchFalse = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const metodo = (init?.method ?? "GET").toUpperCase();
    const sent = body(init);
    calls.push({ metodo, caminho: path, corpo: sent });

    const responder = (status: number, data: unknown) =>
      ({ ok: status >= 200 && status < 300, status, json: async () => data }) as unknown as Response;

    if (metodo === "POST" && path === "/api/sessions") {
      if (session) {
        return responder(422, {
          statusCode: 422,
          error: "Unprocessable Entity",
          message: `Session '${session.name}' already exists. Use PUT to update it.`,
        });
      }
      session = {
        name: String(sent?.name ?? ""),
        status: "SCAN_QR_CODE",
        engine: "NOWEB",
        config: (sent?.config as Record<string, unknown> | undefined) ?? null,
      };
      return responder(201, session);
    }

    if (metodo === "GET" && path.startsWith("/api/sessions/")) {
      if (!session) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      return responder(200, session);
    }

    if (metodo === "PUT" && path.startsWith("/api/sessions/")) {
      if (!session) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      session = { ...session, config: (sent?.config as Record<string, unknown> | undefined) ?? null };
      return responder(200, session);
    }

    if (metodo === "POST" && path.endsWith("/start")) {
      if (!session) return responder(404, { statusCode: 404, error: "Not Found", message: "Session not found" });
      session = { ...session, status: "WORKING" };
      return responder(200, session);
    }

    return responder(500, { erro: `rota não dublada: ${metodo} ${path}` });
  });

  vi.stubGlobal("fetch", fetchFalse);
  return { chamadas: calls, sessaoAtual: () => session };
}

const CUSTOMER = () => new WahaClient("http://canal.local", "chave-de-teste");
const ACERVO = { store: { enabled: true, fullSync: true } };
const ACERVO_DISABLED = { store: { enabled: false, fullSync: false } };
const WEBHOOKS = [{ url: "https://crm.local/webhook", events: ["message.any"] }];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("creating the WhatsApp session", () => {
  it("WITH the option turned on, the body takes the history collection along with the filter", async () => {
    const { chamadas: calls } = instrumentarWaha(null);

    await CUSTOMER().startSession("s1", { guardarHistorico: true });

    const creation = calls.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect(creation?.corpo?.config).toEqual({
      ignore: IGNORED_CONVERSATIONS,
      noweb: ACERVO,
    });
  });

  it("WITHOUT the option (default), the body continues without any store — #999's decision", async () => {
    const { chamadas: calls } = instrumentarWaha(null);

    await CUSTOMER().startSession("s1");

    const creation = calls.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect(creation?.corpo?.config).toEqual({ ignore: IGNORED_CONVERSATIONS });
    expect(JSON.stringify(creation?.corpo)).not.toContain("noweb");
  });

  it("direct createSession also takes the collection when the connection requested", async () => {
    const { chamadas: calls } = instrumentarWaha(null);

    await CUSTOMER().createSession("s2", { guardarHistorico: true });

    const creation = calls.find((c) => c.metodo === "POST" && c.caminho === "/api/sessions");
    expect((creation?.corpo?.config as Record<string, unknown>)?.noweb).toEqual(ACERVO);
  });
});

describe("turn on (and off) later, without disconnecting", () => {
  it("convergence writes the store to the session that already exists and preserves the rest of the config", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "WORKING",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS, webhooks: WEBHOOKS },
    });

    const aplicou = await CUSTOMER().convergirConfigDaSessao("s1", { guardarHistorico: true });

    expect(aplicou).toBe(true);
    const put = calls.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: IGNORED_CONVERSATIONS,
      noweb: ACERVO,
      webhooks: WEBHOOKS,
    });
  });

  it("turning off later (false EXPLICIT, screen PATCH) removes the collection via the same path, without deleting filter or webhook", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "WORKING",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS, noweb: ACERVO, webhooks: WEBHOOKS },
    });

    const aplicou = await CUSTOMER().convergirConfigDaSessao("s1", { guardarHistorico: false });

    expect(aplicou).toBe(true);
    const put = calls.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: IGNORED_CONVERSATIONS,
      noweb: ACERVO_DISABLED,
      webhooks: WEBHOOKS,
    });
  });

  it("whoever has the collection connected and reconnects DOES NOT take a PUT for nothing (without restart)", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS, noweb: ACERVO },
    });

    const result = await CUSTOMER().startSession("s1", { guardarHistorico: true });

    expect(result.status).toBe("WORKING");
    expect(calls.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("who never called, nothing continues to go up without PUT — paired number is not affected", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS },
    });

    const result = await CUSTOMER().startSession("s1");

    expect(result.status).toBe("WORKING");
    expect(calls.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("the option linked to an already paired number arrives at the start, even with the right filter", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS, webhooks: WEBHOOKS },
    });

    const result = await CUSTOMER().startSession("s1", { guardarHistorico: true });

    expect(result.status).toBe("WORKING");
    const put = calls.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({
      ignore: IGNORED_CONVERSATIONS,
      noweb: ACERVO,
      webhooks: WEBHOOKS,
    });
  });
});

describe("without the option, the store remains as the channel found it", () => {
  it("store connected from outside + reconnection without option = no PUT", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { ignore: IGNORED_CONVERSATIONS, noweb: ACERVO },
    });

    const result = await CUSTOMER().startSession("s1");

    expect(result.status).toBe("WORKING");
    expect(calls.some((c) => c.metodo === "PUT")).toBe(false);
  });

  it("legacy session without filter + store connected from outside: PUT saves the filter and preserves the store", async () => {
    const { chamadas: calls } = instrumentarWaha({
      name: "s1",
      status: "STOPPED",
      engine: "NOWEB",
      config: { noweb: ACERVO, webhooks: WEBHOOKS },
    });

    await CUSTOMER().startSession("s1");

    const put = calls.find((c) => c.metodo === "PUT");
    expect(put?.corpo?.config).toEqual({ ignore: IGNORED_CONVERSATIONS, noweb: ACERVO, webhooks: WEBHOOKS });
  });
});
