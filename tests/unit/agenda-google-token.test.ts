import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trocarCodigoPorToken, renovarToken } from "@/lib/agenda/google/token";
import { fundirTokens } from "@/lib/agenda/google/oauth";
import type { AppDoGoogleConfigurado } from "@/lib/agenda/google/config";

const APP: AppDoGoogleConfigurado = {
  clientId: "123.apps.googleusercontent.com",
  clientSecret: "GOCSPX-segredo",
  redirectUri: "https://crm.exemplo/api/v1/agenda/google/callback",
};
const NOW = new Date("2026-08-26T12:00:00.000Z");

function answerOfGoogle(body: unknown, status = 200): Response {
  return { status, json: async () => body } as unknown as Response;
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("trocarCodigoPorToken", () => {
  it("send the SAME redirect_uri as the consent", async () => {


    vi.mocked(fetch).mockResolvedValue(
      answerOfGoogle({ access_token: "ya29.x", expires_in: 3599, refresh_token: "1//r", token_type: "Bearer" }),
    );
    const r = await trocarCodigoPorToken(APP, "o-codigo", { agora: NOW });

    expect(r.ok).toBe(true);
    const body = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
    expect(body.get("redirect_uri")).toBe(APP.redirectUri);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("o-codigo");
  });

  it("transforms relative `expires_in` into absolute instant", async () => {
    vi.mocked(fetch).mockResolvedValue(
      answerOfGoogle({ access_token: "ya29.x", expires_in: 3599, token_type: "Bearer" }),
    );
    const r = await trocarCodigoPorToken(APP, "c", { agora: NOW });
    expect(r.ok && r.token.expira_em).toBe("2026-08-26T12:59:59.000Z");
  });

  it("READS the body even on HTTP 400 — that's where `invalid_grant` lives", async () => {
    vi.mocked(fetch).mockResolvedValue(
      answerOfGoogle({ error: "invalid_grant", error_description: "Bad Request" }, 400),
    );
    const r = await trocarCodigoPorToken(APP, "c", { agora: NOW });
    expect(r).toMatchObject({ ok: false, motivo: "erro_do_google" });
    if (!r.ok) expect(r.detalhe).toContain("invalid_grant");

    if (!r.ok) expect(r.status).toBe(400);
  });

  it("fallen net does not launch — becomes legible refusal", async () => {
    vi.mocked(fetch).mockRejectedValue(new Error("fetch failed"));
    const r = await trocarCodigoPorToken(APP, "c", { agora: NOW });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.detalhe).toContain("no response from Google:");

    if (!r.ok) expect(r.status).toBeNull();
  });

  it("body that is not JSON also does not throw", async () => {
    vi.mocked(fetch).mockResolvedValue({
      status: 502,
      json: async () => {
        throw new Error("Unexpected token < in JSON");
      },
    } as unknown as Response);
    const r = await trocarCodigoPorToken(APP, "c", { agora: NOW });
    expect(r).toMatchObject({ ok: false, motivo: "resposta_invalida" });
    if (!r.ok) expect(r.detalhe).toContain("502");
    if (!r.ok) expect(r.status).toBe(502);
  });

  it("withdraws after a deadline, rather than hanging the request", async () => {
    vi.mocked(fetch).mockResolvedValue(answerOfGoogle({ access_token: "ya29.x", expires_in: 60 }));
    await trocarCodigoPorToken(APP, "c", { agora: NOW });
    expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });
});

describe("renovarToken", () => {
  it("uses renewal grant_type and sends the refresh_token", async () => {
    vi.mocked(fetch).mockResolvedValue(answerOfGoogle({ access_token: "ya29.novo", expires_in: 3600 }));
    await renovarToken(APP, "1//refresh-original", { agora: NOW });
    const body = new URLSearchParams(String(vi.mocked(fetch).mock.calls[0]?.[1]?.body));
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("1//refresh-original");

    expect(body.get("redirect_uri")).toBeNull();
  });

  it("DOES NOT merge and DO NOT invent refresh_token — returns what it came for", async () => {


    vi.mocked(fetch).mockResolvedValue(answerOfGoogle({ access_token: "ya29.novo", expires_in: 3600 }));
    const r = await renovarToken(APP, "1//refresh-original", { agora: NOW });
    expect(r.ok && r.token.refresh_token).toBeNull();


    const old = {
      access_token: "ya29.velho",
      refresh_token: "1//refresh-original",
      scope: ["https://www.googleapis.com/auth/calendar.events"],
      token_type: "Bearer",
      expira_em: "2026-08-26T12:30:00.000Z",
    };
    expect(r.ok && fundirTokens(old, r.token).refresh_token).toBe("1//refresh-original");
  });

  it("`invalid_grant` on renewal is the sign that the person has revoked", async () => {
    vi.mocked(fetch).mockResolvedValue(answerOfGoogle({ error: "invalid_grant" }, 400));
    const r = await renovarToken(APP, "1//morto", { agora: NOW });
    expect(r).toMatchObject({ ok: false, motivo: "erro_do_google" });
  });

  it("200 with the body cut in the middle (timeout/reset on READING) does not take status — it is network, does not refuse", async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => {
        throw new TypeError("terminated");
      },
    } as unknown as Response);
    const r = await renovarToken(APP, "1//refresh", { agora: NOW });
    expect(r).toMatchObject({ ok: false, motivo: "resposta_invalida", status: null });

    if (!r.ok) expect(r.detalhe).toContain("HTTP 200");
  });

  it("200 without `access_token` also doesn't get status — Google didn't refuse", async () => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({}) } as unknown as Response);
    const r = await renovarToken(APP, "1//refresh", { agora: NOW });
    expect(r).toMatchObject({ ok: false, motivo: "sem_access_token", status: null });
  });
});
