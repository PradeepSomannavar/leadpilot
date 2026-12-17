import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WahaClient } from "@/lib/waha/client";

let server: Server;
let base = "";
let status = 200;
let body = "{}";

beforeAll(async () => {
  server = createServer((req, response) => {
    response.statusCode = status;
    response.setHeader("content-type", "application/json");
    response.end(body);
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

const withLanca = { falhaLanca: true };

describe("resolvePhoneForLid", () => {
  it("known phone returns the same with or without the option", async () => {
    status = 200;
    body = JSON.stringify({ pn: "5511900000009@c.us" });
    const c = new WahaClient(base, "k");
    expect(await c.resolvePhoneForLid("s", "111", withLanca)).toBe("+5511900000009");
    expect(await c.resolvePhoneForLid("s", "111")).toBe("+5511900000009");
  });

  it("the channel does not know (empty pn, 4xx): null even with the option", async () => {
    const c = new WahaClient(base, "k");
    status = 200;
    body = JSON.stringify({ pn: null });
    expect(await c.resolvePhoneForLid("s", "111", withLanca)).toBeNull();
    status = 404;
    body = "{}";
    expect(await c.resolvePhoneForLid("s", "111", withLanca)).toBeNull();
  });

  it("5xx and off-air channel launch with the option and become null without it", async () => {
    status = 502;
    body = "{}";
    const c = new WahaClient(base, "k");
    await expect(c.resolvePhoneForLid("s", "111", withLanca)).rejects.toThrow("waha_lid_502");
    expect(await c.resolvePhoneForLid("s", "111")).toBeNull();
    const out = new WahaClient("http://127.0.0.1:1", "k");
    await expect(out.resolvePhoneForLid("s", "111", withLanca)).rejects.toThrow();
    expect(await out.resolvePhoneForLid("s", "111")).toBeNull();
  });
});
