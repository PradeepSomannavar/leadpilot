import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { WahaClient } from "./client";

interface RequestReceived {
  method: string;
  url: string;
  apiKey: string | undefined;
  body: unknown;
}

let receiver: Server;
let urlBase = "";
let receivedItems: RequestReceived[] = [];
let statusOfTurn = 200;

beforeAll(async () => {
  receiver = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      receivedItems.push({
        method: req.method ?? "",
        url: req.url ?? "",
        apiKey: req.headers["x-api-key"] as string | undefined,
        body: raw === "" ? null : JSON.parse(raw),
      });
      res.writeHead(statusOfTurn, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: statusOfTurn < 300 }));
    });
  });
  await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", r));
  urlBase = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((r) => receiver.close(() => r()));
});

function clear(): void {
  receivedItems = [];
  statusOfTurn = 200;
}

describe("WahaClient.setPresence", () => {
  it("POSTs to session presence endpoint with chatId/presence and header key", async () => {
    clear();
    const client = new WahaClient(urlBase, "chave-hash-sha512");

    await client.setPresence("sessao-do-tenant", "5527999998888@c.us", "typing");

    expect(receivedItems).toHaveLength(1);
    const p = receivedItems[0]!;
    expect(p.method).toBe("POST");
    expect(p.url).toBe("/api/sessao-do-tenant/presence");
    expect(p.body).toEqual({ chatId: "5527999998888@c.us", presence: "typing" });
    expect(p.apiKey).toBe("chave-hash-sha512");
    expect(p.url).not.toContain("chave-hash-sha512");
  });

  it("Escapes the session name in the path", async () => {
    clear();
    const client = new WahaClient(urlBase, "k");
    await client.setPresence("sessão com espaço", "1@c.us", "paused");
    expect(receivedItems[0]!.url).toBe("/api/sess%C3%A3o%20com%20espa%C3%A7o/presence");
  });

  it("Error status throws waha status errors for caller soft-failure handling", async () => {
    clear();
    statusOfTurn = 422;
    const client = new WahaClient(urlBase, "k");

    await expect(client.setPresence("s", "1@c.us", "typing")).rejects.toThrow("waha_422");
  });
});
