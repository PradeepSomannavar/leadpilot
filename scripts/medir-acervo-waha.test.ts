// @vitest-environment node
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { dockerBytes, measureDirectory, measureWaha, parseArgs, type Record } from "./measure-archive-waha";

const newRecord = (): Record => ({ falhas: [], avisos: [] });


let server: http.Server;
let base = "";
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/server/version") return json(200, { version: "2026.7.2" });
    if (url.pathname === "/api/sessions") return json(200, [{ name: "boa" }, { name: "quebrada" }]);
    if (url.pathname === "/api/boa/chats") return json(200, url.searchParams.get("offset") === "0" ? [{ id: "1@c.us" }] : []);
    if (url.pathname === "/api/boa/chats/1%40c.us/messages") return json(200, [{}, {}, {}]);
    return json(500, { erro: "quebrado" });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

describe("measure-waha-archive", () => {
  it("WAHA downtime is a failure, not unavailable with zero messages", async () => {
    const closed = http.createServer();
    await new Promise<void>((ok) => closed.listen(0, "127.0.0.1", ok));
    const portLocal = (closed.address() as AddressInfo).port;
    await new Promise<void>((ok) => closed.close(() => ok()));

    const reg = newRecord();
    const opts = parseArgs([], { WAHA_API_BASE_URL: `http://127.0.0.1:${portLocal}`, WAHA_API_KEY: "segredo123" });
    expect(await measureWaha(opts, reg)).toBeNull();
    expect(reg.falhas).toHaveLength(1);
    expect(reg.falhas[0]).toMatch(/WAHA não respondeu em .*nada do WAHA foi medido/);
    expect(reg.falhas.join()).not.toContain("segredo123");
  });

  it("a failed query becomes a named failure; successful responses remain counted", async () => {
    const reg = newRecord();
    const measurement = await measureWaha(parseArgs([], { WAHA_API_BASE_URL: base }), reg);
    expect(measurement?.mensagens).toBe(3);
    expect(measurement?.porSessao.map((s) => s.nome)).toEqual(["boa"]);
    expect(reg.falhas).toEqual([`GET /api/quebrada/chats: HTTP 500: {"erro":"quebrado"}`]);
  });

  it("without a URL, disk-only mode is explicit and not a failure", async () => {
    const reg = newRecord();
    expect(await measureWaha(parseArgs([], {}), reg)).toBeNull();
    expect(reg).toEqual({ falhas: [], avisos: ["sem WAHA_API_BASE_URL: medindo só o disco"] });
  });

  it("a missing store directory is a failure, not zero files", () => {
    const reg = newRecord();
    expect(measureDirectory(path.join(os.tmpdir(), "nao-existe-acervo-waha-3377"), reg)).toBeNull();
    expect(reg.falhas[0]).toMatch(/a pasta do store não existe/);
  });

  it("measures files and bytes in a real directory", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acervo-waha-"));
    fs.mkdirSync(path.join(dir, "sub"));
    fs.writeFileSync(path.join(dir, "a"), "12345");
    fs.writeFileSync(path.join(dir, "sub", "b"), "1234567890");
    const reg = newRecord();
    expect(measureDirectory(dir, reg)).toMatchObject({ arquivos: 2, bytes: 15 });
    expect(reg.falhas).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });

  it("converts docker stats MemUsage into bytes", () => {
    expect(dockerBytes("123.4MiB")).toBe(Math.round(123.4 * 1024 ** 2));
    expect(dockerBytes(" 1.25GiB")).toBe(Math.round(1.25 * 1024 ** 3));
    expect(dockerBytes("0B")).toBe(0);
    expect(dockerBytes("lixo")).toBeNull();
  });
});
