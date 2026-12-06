import { describe, expect, it, vi, beforeEach } from "vitest";

import { WacallsClient, wacallsFriendlyError, isWacallsDisconnected } from "./client";

const DISCONNECTED_SOCKET = new Error(
  'wacalls_500: {"error":"usync devices: failed to send usync query: websocket not connected"}\n',
);

describe("WaCalls disconnected", () => {
  it("Recognizes disconnected sockets from whatsmeow text", () => {
    expect(isWacallsDisconnected(DISCONNECTED_SOCKET)).toBe(true);
  });

  it("Does not confuse other upstream rejections", () => {
    expect(isWacallsDisconnected(new Error("wacalls_503: not paired"))).toBe(false);
    expect(isWacallsDisconnected(new Error("wacalls_409: operator already on a call"))).toBe(false);
    expect(isWacallsDisconnected(new Error("network timeout"))).toBe(false);
  });
});

describe("wacallsFriendlyError", () => {
  it("Disconnected sockets explain transience and next action rather than generic failure", () => {
    const textLocal = wacallsFriendlyError(DISCONNECTED_SOCKET);
    expect(textLocal).not.toBe("Couldn't complete the call. Try again in a moment.");
    expect(textLocal).toContain("The voice number is disconnected from WhatsApp right now.");
    expect(textLocal).toContain("Wait a few seconds and try again; if it continues, disconnect the number and pair it again in Settings › Channels.");
    expect(textLocal).toContain("Settings › Channels");
  });

  it("Translates operator already on a call into friendly wording", () => {
    expect(wacallsFriendlyError(new Error("operator already on a call"))).toBe(
      "You're already on another call. End it before starting a new one.",
    );
  });

  it("Translates not paired into pairing instructions", () => {
    expect(wacallsFriendlyError(new Error("session not paired"))).toBe(
      "The voice calling number hasn't been paired yet. Set it up in Settings › Channels.",
    );
  });

  it("Translates actual upstream no-session text", () => {
    expect(wacallsFriendlyError(new Error('wacalls_404: {"error":"no session 2f27b0e0"}'))).toBe(
      "Voice call session not found.",
    );
  });

  it("Translates no such session into session-not-found wording", () => {
    expect(wacallsFriendlyError(new Error("no such session found"))).toBe(
      "Voice call session not found.",
    );
  });

  it("Unknown errors use generic wording", () => {
    expect(wacallsFriendlyError(new Error("network timeout"))).toBe(
      "Couldn't complete the call. Try again in a moment.",
    );
  });
});

describe("WacallsClient", () => {
  const baseUrl = "http://wacalls-test:8080";
  const token = "token-de-teste";
  let client: WacallsClient;

  beforeEach(() => {
    client = new WacallsClient(baseUrl, token);
    vi.restoreAllMocks();
  });

  it("createSession POSTs JSON to /api/sessions", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ id: "sess_123" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await client.createSession("org_test");
    expect(res).toEqual({ id: "sess_123" });
    expect(fetchMock).toHaveBeenCalledWith(
      `${baseUrl}/api/sessions`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ name: "org_test" }),
      }),
    );
  });

  it("startCall sends X-Client-Id header and phone body without storage", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ call: { callId: "call_abc" } }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await client.startCall("sess_123", "user_xyz", "+5511999998888");
    expect(res).toEqual({ callId: "call_abc" });

    const callArgs = fetchMock.mock.calls[0];
    expect(callArgs).toBeDefined();
    if (!callArgs) throw new Error("fetch not called");

    expect(callArgs[0]).toBe(`${baseUrl}/api/sessions/sess_123/calls`);
    const init = callArgs[1] as RequestInit;
    expect(init.headers).toMatchObject({
      "X-Client-Id": "user_xyz",
      "Content-Type": "application/json",
    });
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody).toEqual({ phone: "+5511999998888" });
    expect(parsedBody.record).toBeUndefined();
  });

  it("Throws structured errors for WaCalls API error statuses", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => "operator already on a call",
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(client.startCall("s1", "u1", "+5511999999999")).rejects.toThrow(
      "wacalls_400: operator already on a call",
    );
  });
});
