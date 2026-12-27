import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WahaClient } from "@/lib/waha/client";

const fx = JSON.parse(readFileSync("lib/waha/__fixtures__/archive-noweb-2026.7.2.json", "utf8")) as {
  chats: unknown[];
  messages: Record<string, Array<Record<string, unknown>>>;
  midia: { disponivel: unknown; expirada: unknown };
};

let server: Server;
let base = "";
let urls: string[] = [];
let headers: Array<string | string[] | undefined> = [];
let forkStatus: number | null = null;

let bodyForcado: string | null = null;
let media: unknown = fx.midia.disponivel;
let messagesExtras: unknown[] = [];

let delayOfMedia = 0;

let bodyByHalf = false;

beforeAll(async () => {
  server = createServer((req, response) => {
    urls.push(req.url ?? "");
    headers.push(req.headers["x-api-key"]);
    response.setHeader("content-type", "application/json");
    if (forkStatus) {
      response.statusCode = forkStatus;
      return response.end("{}");
    }
    if (bodyForcado !== null) return response.end(bodyForcado);
    const u = new URL(req.url ?? "", "http://x");
    if (u.pathname === "/api/s1/chats") return response.end(JSON.stringify(fx.chats));
    const m = u.pathname.match(/^\/api\/s1\/chats\/([^/]+)\/messages$/);
    if (m) return response.end(JSON.stringify([...(fx.messages[decodeURIComponent(m[1] ?? "")] ?? []), ...messagesExtras]));
    if (/^\/api\/s1\/chats\/[^/]+\/messages\/[^/]+$/.test(u.pathname)) {
      if (delayOfMedia > 0 && bodyByHalf) {
        response.write('{"media":');
        const t = setTimeout(() => response.end(JSON.stringify(media) + "}"), delayOfMedia);
        response.on("close", () => clearTimeout(t));
        return;
      }
      if (delayOfMedia > 0) {
        const t = setTimeout(() => response.end(JSON.stringify(media)), delayOfMedia);
        response.on("close", () => clearTimeout(t));
        return;
      }
      return response.end(JSON.stringify(media));
    }
    response.statusCode = 404;
    response.end("{}");
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  urls = [];
  headers = [];
  forkStatus = null;
  bodyForcado = null;
  media = fx.midia.disponivel;
  messagesExtras = [];
  delayOfMedia = 0;
  bodyByHalf = false;
});

const newValue = () => new WahaClient(base, "chave");

describe("listarConversas", () => {
  it("page by offset, reads id string and id._serialized, and excludes group and status", async () => {
    const r = await newValue().listarConversas("s1", { limit: 50, offset: 100 });


    expect(urls[0]).toBe("/api/s1/chats?limit=50&offset=100&sortBy=id&sortOrder=asc");
    expect(headers[0]).toBe("chave");
    expect(r).toEqual([
      { chatId: "5511900000001@s.whatsapp.net", ultimaEm: 1760000300 },
      { chatId: "111111111111111@lid", ultimaEm: 1760000500 },
    ]);
  });

  it("status other than 200 becomes waha_chats_<status>", async () => {
    forkStatus = 502;
    await expect(newValue().listarConversas("s1", { limit: 1, offset: 0 })).rejects.toThrow("waha_chats_502");
  });

  it.each(["{}", '{"error":"x"}', "null", "lixo"])(
    "200 that is not a list becomes waha_chats_invalido (%s), not an empty list",
    async (body) => {
      bodyForcado = body;
      await expect(newValue().listarConversas("s1", { limit: 1, offset: 0 })).rejects.toThrow("waha_chats_invalido");
    },
  );
});

describe("paginaDeConversas", () => {
  it("tells you how many you read from the channel and the position of each 1:1, even with group and status in the middle", async () => {
    const r = await newValue().paginaDeConversas("s1", { limit: 4, offset: 10 });
    expect(r.lidas).toBe(4);
    expect(r.conversas).toEqual([
      { chatId: "5511900000001@s.whatsapp.net", ultimaEm: 1760000300, posicao: 10 },
      { chatId: "111111111111111@lid", ultimaEm: 1760000500, posicao: 11 },
    ]);
  });

  it("group-only page: no conversations, but reads > 0 (not the end)", async () => {
    bodyForcado = JSON.stringify([{ id: "120363000000000001@g.us" }, { id: "status@broadcast" }]);
    const r = await newValue().paginaDeConversas("s1", { limit: 2, offset: 0 });
    expect(r).toEqual({ conversas: [], lidas: 2 });
  });
});

describe("listarMensagens", () => {
  it("Orders without media, from oldest to newest, filtering by date on the server", async () => {
    const r = await newValue().listarMensagens("s1", "5511900000001@s.whatsapp.net", { limit: 20, offset: 0, desde: 0 });
    const u = new URL(urls[0] ?? "", "http://x");
    expect(u.pathname).toBe("/api/s1/chats/5511900000001%40s.whatsapp.net/messages");
    expect(u.searchParams.get("downloadMedia")).toBe("false");
    expect(u.searchParams.get("sortBy")).toBe("timestamp");
    expect(u.searchParams.get("sortOrder")).toBe("asc");
    expect(u.searchParams.get("filter.timestamp.gte")).toBe("0");
    expect(u.searchParams.get("limit")).toBe("20");
    expect(r.map((m) => m.id)).toEqual([
      "false_222222222222222@lid_AAA001",
      "true_222222222222222@lid_AAA002",
      "false_5511900000001@s.whatsapp.net_AAA003",
      "false_222222222222222@lid_AAA004",
    ]);
    expect(r[1]?.fromMe).toBe(true);
    expect(r[2]?.hasMedia).toBe(true);
  });

  it("filters timestamp >= since also locally", async () => {
    const r = await newValue().listarMensagens("s1", "5511900000001@s.whatsapp.net", {
      limit: 20,
      offset: 0,
      desde: 1760000300,
    });
    expect(r.map((m) => m.timestamp)).toEqual([1760000300, 1760000400]);
  });

  it("preserves remoteJidAlt from @lid chat", async () => {
    const r = await newValue().listarMensagens("s1", "111111111111111@lid", { limit: 20, offset: 0, desde: 0 });
    expect(r).toHaveLength(2);
    expect(r[0]?._data?.key?.remoteJidAlt).toBe("5511900000002@s.whatsapp.net");
  });

  it("discards item that the schema rejects without dropping the list", async () => {
    messagesExtras = [{ id: "x", timestamp: 1760000999, body: 42 }, "lixo", null];
    const r = await newValue().listarMensagens("s1", "111111111111111@lid", { limit: 20, offset: 0, desde: 0 });
    expect(r).toHaveLength(2);
  });

  it("status other than 200 becomes waha_messages_<status>", async () => {
    forkStatus = 500;
    await expect(newValue().listarMensagens("s1", "a@lid", { limit: 1, offset: 0, desde: 0 })).rejects.toThrow(
      "waha_messages_500",
    );
  });

  it.each(["{}", '{"error":"x"}', "null", "lixo"])(
    "200 that is not a list becomes waha_messages_invalido (%s), not the end of the conversation",
    async (body) => {
      bodyForcado = body;
      await expect(newValue().listarMensagens("s1", "a@lid", { limit: 1, offset: 0, desde: 0 })).rejects.toThrow(
        "waha_messages_invalido",
      );
    },
  );
});

describe("paginaDeMensagens", () => {
  it("read tells what the channel returned, including what the schema rejected", async () => {
    messagesExtras = [{ id: "x", timestamp: 1760000999, body: 42 }, "lixo", null];
    const r = await newValue().paginaDeMensagens("s1", "111111111111111@lid", { limit: 20, offset: 0, desde: 0 });
    expect(r.mensagens).toHaveLength(2);
    expect(r.lidas).toBe(5);
  });

  it("entire page rejected by schema: no message, but read > 0 (not the end)", async () => {
    bodyForcado = JSON.stringify([{ id: "x", timestamp: 1, body: 42 }, "lixo"]);
    const r = await newValue().paginaDeMensagens("s1", "a@lid", { limit: 2, offset: 0, desde: 0 });
    expect(r).toEqual({ mensagens: [], lidas: 2 });
  });

  it("end of conversation: empty list, read 0", async () => {
    bodyForcado = "[]";
    expect(await newValue().paginaDeMensagens("s1", "a@lid", { limit: 2, offset: 0, desde: 0 })).toEqual({
      mensagens: [],
      lidas: 0,
    });
  });
});

describe("baixarMidiaDaMensagem", () => {
  it("returns the url when the file is available", async () => {
    const r = await newValue().baixarMidiaDaMensagem(
      "s1",
      "5511900000001@s.whatsapp.net",
      "false_5511900000001@s.whatsapp.net_AAA003",
    );
    expect(urls[0]).toContain("downloadMedia=true");
    expect(r).toEqual({ url: "http://waha.test/api/files/AAA003.jpeg", erro: false });
  });

  it("returns { url: null, error: true } when media.error comes", async () => {
    media = fx.midia.expirada;
    const r = await newValue().baixarMidiaDaMensagem(
      "s1",
      "5511900000001@s.whatsapp.net",
      "false_222222222222222@lid_AAA004",
    );
    expect(r).toEqual({ url: null, erro: true });
  });

  it("status other than 200 becomes waha_media_<status>", async () => {
    forkStatus = 404;
    await expect(newValue().baixarMidiaDaMensagem("s1", "a@lid", "m")).rejects.toThrow("waha_media_404");
  });

  it("respects the time limit requested by the caller (the round deadline)", async () => {
    delayOfMedia = 2_000;
    const start = Date.now();
    await expect(newValue().baixarMidiaDaMensagem("s1", "a@lid", "m", { tetoMs: 100 })).rejects.toThrow("waha_timeout");
    expect(Date.now() - start).toBeLessThan(1_500);
  });

  it("ceiling overflow while reading body is timed out, not 'no URL'", async () => {
    delayOfMedia = 2_000;
    bodyByHalf = true;
    await expect(newValue().baixarMidiaDaMensagem("s1", "a@lid", "m", { tetoMs: 200 })).rejects.toThrow("waha_timeout");
  });
});
