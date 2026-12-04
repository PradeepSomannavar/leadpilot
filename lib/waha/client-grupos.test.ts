import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WahaClient } from "./client";

const fixture = JSON.parse(
  readFileSync("lib/waha/__fixtures__/grupos-noweb-2026.7.2.json", "utf8"),
) as { groups: Array<{ id: string; subject: string }> };

const groupsAsWahaReturns = Object.fromEntries(fixture.groups.map((g) => [g.id, g]));

let server: Server;
let base = "";
let session: {
  name: string;
  status: string;
  engine: { engine: string };
  config: { ignore: Record<string, boolean>; webhooks: unknown[] };
};
let putsReceivedItems: unknown[] = [];
let ignoreNextPut = false;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      res.setHeader("content-type", "application/json");
      if (req.url?.endsWith("/groups")) return res.end(JSON.stringify(groupsAsWahaReturns));
      if (req.url === "/api/sessions/s1" && req.method === "GET") return res.end(JSON.stringify(session));
      if (req.url === "/api/sessions/s1" && req.method === "PUT") {
        const j = JSON.parse(body);
        putsReceivedItems.push(j);
        if (!ignoreNextPut) session = { ...session, config: j.config };
        ignoreNextPut = false;
        return res.end(JSON.stringify(session));
      }
      if (req.url === "/api/server/version") return res.end(JSON.stringify({ engine: "NOWEB" }));
      res.statusCode = 404;
      res.end("{}");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));
beforeEach(() => {
  putsReceivedItems = [];
  ignoreNextPut = false;
  session = {
    name: "s1",
    status: "WORKING",
    engine: { engine: "NOWEB" },
    config: { ignore: { status: true, broadcast: true, channels: true, groups: true }, webhooks: [] },
  };
});

const customer = () => new WahaClient(base, "chave-teste");

describe("WAHA client groups", () => {
  it("Lists groups as chatId/subject using measured real format", async () => {
    const groupsLocal = await customer().listarGrupos("s1");
    expect(groupsLocal.length).toBeGreaterThan(0);
    expect(groupsLocal.length).toBe(fixture.groups.length);
    for (const g of groupsLocal) {
      expect(g.chatId).toMatch(/@g\.us$/);
      expect(typeof g.subject === "string" || g.subject === null).toBe(true);
    }
  });

  it("Enabling groups stores ignore.groups=false, preserves config and verifies by rereading", async () => {
    await expect(customer().definirRecebimentoDeGrupos("s1", true)).resolves.toBe(true);
    expect(putsReceivedItems).toHaveLength(1);
    expect(
      (putsReceivedItems[0] as { config: { ignore: Record<string, boolean>; webhooks: unknown } }).config,
    ).toMatchObject({
      ignore: { status: true, broadcast: true, channels: true, groups: false },
      webhooks: [],
    });
  });

  it("I1: requesting the existing value confirms without PUT or session restart", async () => {
    session.config.ignore.groups = false;
    await expect(customer().definirRecebimentoDeGrupos("s1", true)).resolves.toBe(true);
    session.config.ignore.groups = true;
    await expect(customer().definirRecebimentoDeGrupos("s1", false)).resolves.toBe(true);
    expect(putsReceivedItems).toHaveLength(0);
  });

  it("Returns false when WAHA 200 is not reflected by GET", async () => {
    ignoreNextPut = true;
    await expect(customer().definirRecebimentoDeGrupos("s1", true)).resolves.toBe(false);
    expect(putsReceivedItems).toHaveLength(1);
  });

  it("groups=false remains compatible and convergence does NOT reverse it", async () => {
    session.config.ignore.groups = false;
    await customer().convergirConfigDaSessao("s1");
    expect(putsReceivedItems).toHaveLength(0);
  });

  it("Convergence still fixes other keys while preserving groups", async () => {
    session.config.ignore = { status: false, broadcast: true, channels: true, groups: false };
    await customer().convergirConfigDaSessao("s1");
    expect((putsReceivedItems[0] as { config: { ignore: Record<string, boolean> } }).config.ignore).toEqual({
      status: true,
      broadcast: true,
      channels: true,
      groups: false,
    });
  });
});
