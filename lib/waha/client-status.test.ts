import { afterEach, describe, expect, it, vi } from "vitest";

import { WahaClient } from "./client";

afterEach(() => vi.unstubAllGlobals());

function providerThatResponds(status = 201, bodyLocal: unknown = { id: { id: "ST-1" } }) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init: RequestInit) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify(bodyLocal), {
        status,
        headers: { "content-type": "application/json" },
      });
    }),
  );
  return calls;
}

describe("WahaClient.sendStatusImage", () => {
  it("POSTs to Status endpoint with file, caption and JID audience", async () => {
    const callsLocal = providerThatResponds();
    const customer = new WahaClient("http://waha.local", "chave");

    const response = await customer.sendStatusImage("loja", {
      mimetype: "image/jpeg",
      data: "QUJD",
      caption: "Promo",
      contacts: ["5515999999999@c.us"],
    });

    expect(callsLocal).toHaveLength(1);
    expect(callsLocal[0]!.url).toBe("http://waha.local/api/loja/status/image");
    expect(callsLocal[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(callsLocal[0]!.init.body))).toEqual({
      file: { mimetype: "image/jpeg", filename: "status", data: "QUJD" },
      caption: "Promo",
      contacts: ["5515999999999@c.us"],
    });
    expect(response).toEqual({ id: { id: "ST-1" } });
  });

  it("Audience todos omits contacts because no provider list means everyone", async () => {
    const callsLocal2 = providerThatResponds();
    const customerLocal = new WahaClient("http://waha.local", "chave");

    await customerLocal.sendStatusImage("loja", { mimetype: "image/png", data: "QUJD" });

    const bodyLocal2 = JSON.parse(String(callsLocal2[0]!.init.body)) as Record<string, unknown>;
    expect(bodyLocal2).not.toHaveProperty("contacts");
    expect(bodyLocal2).not.toHaveProperty("caption");
    expect(bodyLocal2.file).toEqual({ mimetype: "image/png", filename: "status", data: "QUJD" });
  });

  it("Provider rejection throws with status in the name for caller HTTP handling", async () => {
    providerThatResponds(400, { message: "recusado" });
    const customerLocal2 = new WahaClient("http://waha.local", "chave");

    await expect(
      customerLocal2.sendStatusImage("loja", { mimetype: "image/jpeg", data: "QUJD" }),
    ).rejects.toThrow(/waha_status_400/);
  });
});
