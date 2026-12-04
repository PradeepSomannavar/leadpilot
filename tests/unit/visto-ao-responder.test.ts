import { afterEach, describe, expect, it, vi } from "vitest";

import { getAdapter } from "@/lib/channels";
import type { OutboundEnvelope } from "@/lib/channels/types";
import { logger } from "@/lib/logger";
import { limparMemoCheckExists } from "@/lib/waha/resolve-contact-whatsapp-id";

const ORG = "00000000-0000-4000-8000-000000002981";
const WAHA_BASE = "http://localhost:3030";

interface Order {
  url: string;
  method: string;
  body: Record<string, unknown> | null;
}

function stubWaha(options: {
  resposta?: unknown;
  statusDoVisto?: number;
  checkExists?: (phone: string) => { numberExists: boolean; pn?: string; chatId?: string };
} = {}) {
  vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
  vi.stubEnv("WAHA_API_KEY", "hash123");
  const orders: Order[] = [];
  const fetchMock = vi.fn().mockImplementation((url: unknown, init?: RequestInit) => {
    const href = String(url);
    const raw = typeof init?.body === "string" ? init.body : null;
    orders.push({
      url: href,
      method: init?.method ?? "GET",
      body: raw ? (JSON.parse(raw) as Record<string, unknown>) : null,
    });
    if (href.includes("/api/sendSeen")) {
      return Promise.resolve(new Response("{}", { status: options.statusDoVisto ?? 200 }));
    }
    if (href.includes("/api/contacts/check-exists")) {
      const phone = new URL(href).searchParams.get("phone") ?? "";
      const body = options.checkExists?.(phone) ?? { numberExists: true, chatId: `${phone}@c.us` };
      return Promise.resolve(Response.json(body));
    }
    return Promise.resolve(Response.json(options.resposta ?? { id: { _serialized: "ABC123" } }));
  });
  vi.stubGlobal("fetch", fetchMock);
  return orders;
}

const send = (to: string, extra: Partial<OutboundEnvelope> = {}) =>
  getAdapter("waha").send({
    organizationId: ORG,
    sessionRef: "default",
    to,
    kind: "text",
    body: "oi",
    ...extra,
  });

const visaLocal = (orders: Order[]) => orders.filter((p) => p.url.includes("/api/sendSeen"));
const doText = (orders: Order[]) => orders.filter((p) => p.url.includes("/api/sendText"));

afterEach(() => {
  limparMemoCheckExists();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});


const warnVisa = () =>
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);

describe("the blue tick when responding (#2981)", () => {
  it("the conversation is marked as read — POST /api/sendSeen, with the session in the BODY", async () => {
    const orders = stubWaha();

    await send("5531999998888@c.us");

    const visa = visaLocal(orders);
    expect(visa, "nenhuma marcação de leitura saiu no envio").toHaveLength(1);
    expect(visa[0]!.url).toBe(`${WAHA_BASE}/api/sendSeen`);
    expect(visa[0]!.method).toBe("POST");
    expect(visa[0]!.body).toEqual({ session: "default", chatId: "5531999998888@c.us" });
  });

  it("mark AFTER sending: response does not wait for read receipt", async () => {
    const orders = stubWaha();

    await send("5531999998888@c.us");

    const path = orders
      .filter((p) => p.url.includes("/api/sendText") || p.url.includes("/api/sendSeen"))
      .map((p) => (p.url.includes("/api/sendText") ? "texto" : "visto"));
    expect(path).toEqual(["texto", "visto"]);
  });

  it("marks the SAME resolved shipping address (the @lid that check-exists returned)", async () => {
    const orders = stubWaha({
      checkExists: () => ({ numberExists: true, chatId: "23423462304912@lid", pn: "5532984793302@c.us" }),
    });

    await send("5532984793302@c.us");



    expect(doText(orders).at(-1)!.body?.chatId).toBe("23423462304912@lid");
    expect(visaLocal(orders).at(-1)!.body?.chatId).toBe("23423462304912@lid");
  });

  it("media also marks — the check mark is not a decoration of the text path", async () => {
    const orders = stubWaha({ resposta: { key: { id: "VOICE1" } } });

    await send("5531999998888@c.us", {
      kind: "audio",
      body: undefined,
      media: { url: "https://x/a.ogg", mime: "audio/ogg" },
    });

    expect(orders.some((p) => p.url.includes("/api/sendVoice"))).toBe(true);
    expect(visaLocal(orders)).toHaveLength(1);
  });

  it("since FAIL (500) does not overturn the answer, and the answer is the usual one", async () => {
    const orders = stubWaha({ statusDoVisto: 500 });
    const warn = warnVisa();

    await expect(send("5531999998888@c.us")).resolves.toEqual({ externalId: "ABC123" });
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("não marcada como lida"),
        { organization_id: ORG, detail: "waha_500" },
      ),
    );


    expect(visaLocal(orders)).toHaveLength(1);
    expect(doText(orders).at(-1)!.body).toEqual({
      session: "default",
      chatId: "5531999998888@c.us",
      text: "oi",
    });
  });

  it("since it EXPLODES on the network (rejected fetch) it also does not drop the response", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    let visaTried = false;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: unknown) =>
        String(url).includes("/api/sendSeen")
          ? ((visaTried = true), Promise.reject(new TypeError("fetch failed")))
          : Promise.resolve(Response.json({ id: { _serialized: "ABC123" } })),
      ),
    );

    const warn = warnVisa();

    await expect(send("5531999998888@c.us")).resolves.toEqual({ externalId: "ABC123" });
    expect(visaTried, "o caminho do visto não foi exercitado").toBe(true);
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("não marcada como lida"),
        expect.objectContaining({ organization_id: ORG }),
      ),
    );
  });

  it("sendSeen HANGING does not hold the send: the externalId returns without waiting for the visa", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", WAHA_BASE);
    vi.stubEnv("WAHA_API_KEY", "hash123");
    let visaTried = false;
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: unknown) =>
        String(url).includes("/api/sendSeen")
          ? ((visaTried = true), new Promise<Response>(() => undefined))
          : Promise.resolve(Response.json({ id: { _serialized: "ABC123" } })),
      ),
    );

    await expect(send("5531999998888@c.us")).resolves.toEqual({ externalId: "ABC123" });
    expect(visaTried, "o visto nem chegou a sair").toBe(true);
  }, 2_000);

  it("response in GROUP leaves, but without a checkmark: it would mark the messages of others as read", async () => {
    const orders = stubWaha();

    await expect(send("120363000000000000@g.us")).resolves.toEqual({ externalId: "ABC123" });

    expect(doText(orders).at(-1)!.body?.chatId).toBe("120363000000000000@g.us");
    expect(visaLocal(orders)).toHaveLength(0);
  });

  it("without WAHA env nothing goes through the network — not even the visa", async () => {
    vi.stubEnv("WAHA_API_BASE_URL", "");
    vi.stubEnv("WAHA_API_KEY", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(send("5531999998888@c.us")).resolves.toEqual({ externalId: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("WahaClient.sendSeen", () => {
  it("error status becomes throw `waha_<status>`", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("{}", { status: 503 })));
    const { WahaClient } = await import("@/lib/waha/client");

    await expect(new WahaClient(WAHA_BASE, "chave").sendSeen("s1", "1@c.us")).rejects.toThrow(
      "waha_503",
    );
  });
});
