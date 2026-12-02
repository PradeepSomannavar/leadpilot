// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { WahaClient } from "./client";

let server: Server;
let base = "";
let response: { status: number; corpo: unknown };
/** As URLs recebidas, na ordem, para conferir a paginação. */
let urls: string[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    urls.push(req.url ?? "");
    res.statusCode = response.status;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(response.corpo));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  urls = [];
  response = { status: 200, corpo: [] };
});
afterEach(() => {
  response = { status: 200, corpo: [] };
});

const customer = () => new WahaClient(base, "chave-teste");

function contact(overrides: Record<string, unknown> = {}) {
  return {
    id: "5511999990001@c.us",
    number: "5511999990001",
    name: "Maria da Agenda",
    pushname: "maria.perfil",
    shortName: "Maria",
    isMe: false,
    isGroup: false,
    isWAContact: true,
    isMyContact: true,
    isBlocked: false,
    ...overrides,
  };
}

describe("List device address book", () => {
  it("Builds URL with session, pagination and FIXED ID ordering", async () => {
    response = { status: 200, corpo: [contact()] };
    const page = await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 200 });
    expect(page).toHaveLength(1);
    const url = new URL(urls[0]!, "http://x");
    expect(url.pathname).toBe("/api/contacts/all");
    expect(url.searchParams.get("session")).toBe("s1");
    expect(url.searchParams.get("limit")).toBe("100");
    expect(url.searchParams.get("offset")).toBe("200");
    expect(url.searchParams.get("sortBy")).toBe("id");
    expect(url.searchParams.get("sortOrder")).toBe("asc");
  });

  it("Normalizes fields and accepts both pushname spellings", async () => {
    response = {
      status: 200,
      corpo: [
        contact({ name: "  Maria  ", pushname: "  maria.perfil  " }),
        contact({ id: "5511999990002@c.us", name: null, pushname: undefined, pushName: "jose.perfil" }),
        contact({ id: "5511999990003@c.us", name: null, pushname: undefined }),
      ],
    };
    const page = await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 });
    expect(page.map((c) => ({ name: c.name, pushname: c.pushname }))).toEqual([
      { name: "Maria", pushname: "maria.perfil" },
      { name: null, pushname: "jose.perfil" },
      { name: null, pushname: null },
    ]);
  });

  it("Absent WAHA flags become null, never false", async () => {
    response = { status: 200, corpo: [{ id: "5511999990004@c.us" }] };
    const [c] = await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 });
    expect(c).toEqual({
      id: "5511999990004@c.us",
      name: null,
      pushname: null,
      isMyContact: null,
      isWAContact: null,
      isMe: null,
    });
  });

  it("Skips malformed entries without failing the page", async () => {
    response = { status: 200, corpo: [null, "lixo", { nome: "sem id" }, contact()] };
    const page = await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 });
    expect(page.map((c) => c.id)).toEqual(["5511999990001@c.us"]);
  });

  it("Nonlist responses return empty without throwing", async () => {
    response = { status: 200, corpo: { message: "Session not started" } };
    await expect(customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 })).resolves.toEqual([]);
  });

  it("HTTP errors throw with status in the name, never body", async () => {
    response = { status: 503, corpo: { message: "segredo do provedor" } };
    await expect(customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 })).rejects.toThrow(
      "waha_contacts_all_503",
    );
    await expect(
      customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 }).catch((e: Error) => e.message),
    ).resolves.not.toContain("segredo");
  });

  it("Disabled-store 400 preserves RAW status for classification (#4102)", async () => {
    response = { status: 400, corpo: { message: "Enable store to use this endpoint" } };
    await expect(customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 })).rejects.toThrow(
      "waha_contacts_all_400",
    );
  });

  it("Paginates without repeating offsets", async () => {
    response = { status: 200, corpo: [contact()] };
    await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 0 });
    response = { status: 200, corpo: [contact({ id: "5511999990100@c.us" })] };
    await customer().listarAgendaDoAparelho("s1", { limit: 100, offset: 100 });
    const offsets = urls.map((u) => new URL(u, "http://x").searchParams.get("offset"));
    expect(offsets).toEqual(["0", "100"]);
  });
});
