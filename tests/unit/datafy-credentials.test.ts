import { createHmac } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { validateGraphPartnerCredentials } from "@/lib/channels/graph-parceiro/validate-credentials";
import { verifyGraphPartnerSignature } from "@/lib/channels/graph-parceiro/webhook";


afterEach(() => {
  vi.restoreAllMocks();
});

describe("validateGraphPartnerCredentials — discovered via /me", () => {
  it("discover number and WABA by token and confirm number", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ phone_number_id: "106540352242922", waba_id: "366634483210360" }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ display_phone_number: "5531999998888", verified_name: "Store" }), {
          status: 200,
        }),
      );

    const r = await validateGraphPartnerCredentials({ token: "sk_live_x", rootUrl: "https://cloud.example.test/" });

    expect(r).toEqual({
      ok: true,
      phoneNumberId: "106540352242922",
      wabaId: "366634483210360",
      displayPhoneNumber: "5531999998888",
      verifiedName: "Store",
    });
    expect(String(fetchSpy.mock.calls[0]![0])).toBe("https://cloud.example.test/me");
    expect(String(fetchSpy.mock.calls[1]![0])).toContain("/v1/106540352242922?fields=");

    for (const [url, init] of fetchSpy.mock.calls) {
      expect(String(url)).not.toContain("sk_live_x");
      expect((init?.headers as Record<string, string>).Authorization).toBe("Bearer sk_live_x");
    }
  });

  it("401 becomes token refusal; downed network does NOT become 'invalid token'", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response("{}", { status: 401 }));
    expect(await validateGraphPartnerCredentials({ token: "x", rootUrl: "https://x" })).toEqual({
      ok: false,
      motivo: "Token refused by Datafy.",
    });

    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(new Error("boom"));
    const r = await validateGraphPartnerCredentials({ token: "x", rootUrl: "https://x" });
    expect(r.ok).toBe(false);
    expect(r.ok ? "" : r.motivo).not.toMatch(/rejected/);
  });

  it("token without phone_number_id in /me is refused", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({ waba_id: "1" }), { status: 200 }));
    expect((await validateGraphPartnerCredentials({ token: "x", rootUrl: "https://x" })).ok).toBe(false);
  });

  it("profile of the unavailable number does not drop the connection — /me has already proven the essentials", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(JSON.stringify({ phone_number_id: "1", waba_id: "2" }), { status: 200 }))
      .mockRejectedValueOnce(new Error("timeout"));
    expect(await validateGraphPartnerCredentials({ token: "x", rootUrl: "https://x" })).toMatchObject({
      ok: true,
      displayPhoneNumber: null,
    });
  });
});

describe("verifyGraphPartnerSignature", () => {
  const secret = "whsec_test_1234567890";
  const ts = "1700000000";
  const body = '{"object":"whatsapp_business_account"}';
  const sign = (s: string) => "sha256=" + createHmac("sha256", s).update(`${ts}.${body}`).digest("hex");

  it("accepts the correct signature (HMAC from timestamp.body)", () => {
    expect(verifyGraphPartnerSignature(body, sign(secret), ts, secret)).toBe(true);
  });

  it("refuses wrong signature, missing part, changed algorithm and altered body", () => {
    const sig = sign(secret);
    expect(verifyGraphPartnerSignature(body, sig, ts, "whsec_outro_segredo_123")).toBe(false);
    expect(verifyGraphPartnerSignature(body, null, ts, secret)).toBe(false);
    expect(verifyGraphPartnerSignature(body, sig, null, secret)).toBe(false);
    expect(verifyGraphPartnerSignature(body, "sha1=abc", ts, secret)).toBe(false);
    expect(verifyGraphPartnerSignature(`${body} `, sig, ts, secret)).toBe(false);
    expect(verifyGraphPartnerSignature(body, sig, "1700000001", secret)).toBe(false);
  });

  it("secret that does not belong to the panel (the connection provisional) never matches — nor signed with it", () => {
    const provisional = "a".repeat(64);
    expect(verifyGraphPartnerSignature(body, sign(provisional), ts, provisional)).toBe(false);
    expect(verifyGraphPartnerSignature(body, sign(secret), ts, null)).toBe(false);
  });
});
