import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { IGNORED_CONVERSATIONS, WahaClient } from "@/lib/waha/client";

const fetchOriginal = globalThis.fetch;
let calls: { url: string; metodo: string; corpo: unknown }[] = [];

function espionar(responses: Record<string, number>) {
  globalThis.fetch = vi.fn(async (url: unknown, init?: unknown) => {
    const u = String(url);
    const i = (init ?? {}) as { method?: string; body?: string };
    calls.push({ url: u, metodo: i.method ?? "GET", corpo: i.body ? JSON.parse(i.body) : null });
    const status =
      Object.entries(responses).find(([frag]) => u.includes(frag))?.[1] ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ name: "s1", status: "SCAN_QR_CODE", config: { ignore: IGNORED_CONVERSATIONS }, engine: { engine: "NOWEB" } }),
      text: async (): Promise<string> => "",
    };
  }) as unknown as typeof fetch;
}

beforeEach(() => { calls = []; });
afterEach(() => { globalThis.fetch = fetchOriginal; });

describe("the session is born ignoring what the CRM does not address", () => {
  it("creation takes the four categories", async () => {
    espionar({});
    await new WahaClient("http://w", "k").startSession("s1");
    const creation = calls.find((c) => c.url.endsWith("/api/sessions") && c.metodo === "POST");
    expect((creation?.corpo as { config?: { ignore?: unknown } })?.config?.ignore).toEqual({
      status: true, broadcast: true, channels: true, groups: true,
    });
  });

  it("states are the category that weighs the most — they cannot leave the list", () => {


    expect(IGNORED_CONVERSATIONS.status, "os estados voltaram a ser recebidos").toBe(true);
  });
});

describe("session that ALREADY exists is corrected — without taking the config along", () => {

  function withSession(configCurrent: unknown) {
    const seen: { metodo: string; corpo: unknown }[] = [];
    globalThis.fetch = vi.fn(async (url: unknown, init?: unknown) => {
      const u = String(url);
      const i2 = (init ?? {}) as { method?: string; body?: string };
      const m = i2.method ?? "GET";
      seen.push({ metodo: m, corpo: i2.body ? JSON.parse(i2.body) : null });
      if (m === "POST" && u.endsWith("/api/sessions")) {
        return { ok: false, status: 422, json: async () => ({ statusCode: 422, error: "Unprocessable Entity", message: "Session 's1' already exists. Use PUT to update it." }), text: async (): Promise<string> => "" };
      }
      if (m === "GET") {
        return { ok: true, status: 200, json: async () => ({ name: "s1", status: "WORKING", engine: { engine: "NOWEB" }, config: configCurrent }), text: async (): Promise<string> => "" };
      }
      return { ok: true, status: 200, json: async () => ({ status: "WORKING" }), text: async (): Promise<string> => "" };
    }) as unknown as typeof fetch;
    return seen;
  }

  const WEBHOOKS = [{ url: "https://crm/webhook", events: ["message.any"] }];

  it("PUT PRESERVES webhooks — without it the channel is muted", async () => {
    const seen = withSession({ webhooks: WEBHOOKS });
    await new WahaClient("http://w", "k").startSession("s1");
    const put = seen.find((v) => v.metodo === "PUT");
    const cfg = (put?.corpo as { config?: Record<string, unknown> })?.config;
    expect(cfg?.webhooks, "o PUT apagou os webhooks da sessão").toEqual(WEBHOOKS);
    expect(cfg?.ignore).toEqual(IGNORED_CONVERSATIONS);
  });

  it("Don't rewrite it when it's already the way we want it", async () => {


    const seen = withSession({ webhooks: WEBHOOKS, ignore: { ...IGNORED_CONVERSATIONS } });
    await new WahaClient("http://w", "k").startSession("s1");
    expect(seen.some((v) => v.metodo === "PUT"), "reiniciou a sessão à toa").toBe(false);
  });

  it("If you can't READ the config, don't write anything", async () => {


    const seen: { metodo: string }[] = [];
    globalThis.fetch = vi.fn(async (url: unknown, init?: unknown) => {
      const m = ((init ?? {}) as { method?: string }).method ?? "GET";
      seen.push({ metodo: m });
      if (m === "POST" && String(url).endsWith("/api/sessions")) {
        return { ok: false, status: 422, json: async () => ({ statusCode: 422, error: "Unprocessable Entity", message: "Session 's1' already exists. Use PUT to update it." }), text: async (): Promise<string> => "" };
      }
      if (m === "GET") return { ok: false, status: 500, json: async () => ({ statusCode: 500, error: "Internal Server Error", message: "unavailable" }), text: async (): Promise<string> => "" };
      return { ok: true, status: 200, json: async () => ({ status: "WORKING" }), text: async (): Promise<string> => "" };
    }) as unknown as typeof fetch;
    await expect(new WahaClient("http://w", "k").startSession("s1")).rejects.toThrow("waha_create_500");
    expect(seen.some((v) => v.metodo === "PUT"), "escreveu às cegas").toBe(false);
  });

  it("Convergence failure does not prevent the session from starting", async () => {


    let gets = 0;
    globalThis.fetch = vi.fn(async (url: unknown, init?: unknown) => {
      const m = ((init ?? {}) as { method?: string }).method ?? "GET";
      if (m === "GET") {
        gets += 1;
        if (gets === 2) throw new Error("ECONNRESET");
        return { ok: true, status: 200, json: async () => ({ name: "s1", status: "WORKING", config: { webhooks: WEBHOOKS }, engine: { engine: "NOWEB" } }) };
      }
      if (m === "POST" && String(url).endsWith("/api/sessions")) {
        return { ok: false, status: 422, json: async () => ({ statusCode: 422, error: "Unprocessable Entity", message: "Session 's1' already exists. Use PUT to update it." }), text: async (): Promise<string> => "" };
      }
      return { ok: true, status: 200, json: async () => ({ status: "WORKING" }), text: async (): Promise<string> => "" };
    }) as unknown as typeof fetch;
    await expect(new WahaClient("http://w", "k").startSession("s1")).resolves.toBeTruthy();
  });
});
