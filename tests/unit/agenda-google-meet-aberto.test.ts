// @vitest-environment node







import { describe, it, expect } from "vitest";
import {
  googleTransport,
  GoogleHttpError,
} from "@/lib/calendar/google/transport";
import {
  MEET_OPEN_SPACE_SCOPE,
  shouldCreateOpenSpace,
  hasOpenSpaceScope,
} from "@/lib/calendar/google/oauth";
import { isOpenMeetEnabled, OPEN_MEET_NOTICE } from "@/lib/schemas/settings";


describe("meet open — off state (default)", () => {
  it("no key in settings, the option is off (default)", () => {
    expect(isOpenMeetEnabled(undefined)).toBe(false);
    expect(isOpenMeetEnabled(null)).toBe(false);
    expect(isOpenMeetEnabled({})).toBe(false);
    expect(isOpenMeetEnabled({ google_meet_acesso_aberto: false })).toBe(false);

    expect(isOpenMeetEnabled({ google_meet_acesso_aberto: "true" })).toBe(false);
  });

  it("the gate is closed even with scope, when the option is off", () => {
    expect(shouldCreateOpenSpace({ ligada: false }, [MEET_OPEN_SPACE_SCOPE])).toBe(false);
  });

  it("the gate is closed without the optional scope, even with the option turned on", () => {
    expect(shouldCreateOpenSpace({ ligada: true }, ["https://www.googleapis.com/auth/calendar.events"])).toBe(false);
    expect(shouldCreateOpenSpace({ ligada: true }, undefined)).toBe(false);
    expect(shouldCreateOpenSpace({ ligada: true }, null)).toBe(false);
  });
});


describe("meet open — on state (option + scope)", () => {
  it("only the explicit `true` turns on the option", () => {
    expect(isOpenMeetEnabled({ google_meet_acesso_aberto: true })).toBe(true);
  });

  it("option on + scope granted opens the gate", () => {
    expect(
      shouldCreateOpenSpace({ ligada: true }, [MEET_OPEN_SPACE_SCOPE]),
    ).toBe(true);
  });

  it("the isolated scope is recognized when granted", () => {
    expect(hasOpenSpaceScope(MEET_OPEN_SPACE_SCOPE)).toBe(true);
    expect(hasOpenSpaceScope(`a b ${MEET_OPEN_SPACE_SCOPE}`)).toBe(true);
  });

  it("the risk warning accompanies the option", () => {
    expect(OPEN_MEET_NOTICE).toContain("⚠ With an open Meet, whoever has the meeting link gets in alone, with nobody admitting them.");
  });
});


describe("createEspacoAberto (Meet transport)", () => {
  it("creates open space with accessType OPEN and returns meetingUri", async () => {
    const calls: Array<{ url: unknown; init: RequestInit | undefined }> = [];
    const api = googleTransport("test-token", async (url, init) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ name: "spaces/abc", meetingUri: "https://meet.google.com/abc-defg-hij", config: { accessType: "OPEN" } }),
        { status: 200 },
      );
    });
    const { meetingUri } = await api.criarEspacoAberto();
    expect(meetingUri).toBe("https://meet.google.com/abc-defg-hij");
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(String(call.url)).toBe("https://meet.googleapis.com/v2/spaces");
    expect(call.init!.method).toBe("POST");
    expect(String((call.init!.headers as Record<string, string>).authorization)).toBe("Bearer test-token");
    expect(JSON.parse(String(call.init!.body))).toEqual({ config: { accessType: "OPEN" } });
  });

  it("2xx without accessType OPEN is refusal, not link", async () => {
    const api = googleTransport("t", async () =>
      new Response(JSON.stringify({ name: "spaces/x", meetingUri: "https://meet.google.com/abc" }), { status: 200 }),
    );
    await expect(api.criarEspacoAberto()).rejects.toThrow("didn't return a valid open space");
  });

  it("2xx with invalid meetingUri is refusal", async () => {
    const api = googleTransport("t", async () =>
      new Response(
        JSON.stringify({ name: "spaces/x", meetingUri: "https://evil.example/x", config: { accessType: "OPEN" } }),
        { status: 200 },
      ),
    );
    await expect(api.criarEspacoAberto()).rejects.toThrow("didn't return a valid video link");
  });

  it("HTTP refusal becomes GoogleHttpError with status", async () => {
    const api = googleTransport("t", async () => new Response("{}", { status: 403 }));
    await expect(api.criarEspacoAberto()).rejects.toBeInstanceOf(GoogleHttpError);
  });
});
