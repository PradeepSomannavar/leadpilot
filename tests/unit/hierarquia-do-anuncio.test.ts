import { afterEach, describe, expect, it, vi } from "vitest";

import { lerHierarquiaDoAnuncio } from "@/lib/plataformas-de-anuncio/meta/hierarquia-do-anuncio";

function answerOf(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
  } as Response;
}

const mockFetch = (r: Response | Promise<Response> | Error) => {
  const fn = vi.fn(async () => {
    if (r instanceof Error) throw r;
    return r;
  });
  vi.stubGlobal("fetch", fn);
  return fn;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("reading the hierarchy", () => {
  it("brings ad, set and campaign from ONE call", async () => {


    const fetchMock = mockFetch(
      answerOf(200, {
        name: "Criativo 07",
        adset: { id: "6123", name: "Lookalike 1%" },
        campaign: { id: "2345", name: "Leads Setembro" },
      }),
    );

    const r = await lerHierarquiaDoAnuncio("tok", "120210000000000");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(r).toEqual({
      ok: true,
      dados: {
        adId: "120210000000000",
        adName: "Criativo 07",
        adsetId: "6123",
        adsetName: "Lookalike 1%",
        campaignId: "2345",
        campaignName: "Leads Setembro",
      },
    });
  });

  it("the token goes in the HEADER, never in the query", async () => {


    const fetchMock = mockFetch(answerOf(200, { name: "X" }));
    await lerHierarquiaDoAnuncio("segredo-do-token", "120210000000000");

    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(url).not.toContain("segredo-do-token");
    expect((init.headers as Record<string, string>).authorization).toBe(
      "Bearer segredo-do-token",
    );
  });

  it("missing field in the response becomes null, not empty string", async () => {


    const r = await (mockFetch(answerOf(200, { name: "  " })),
    lerHierarquiaDoAnuncio("tok", "ad-1"));
    expect(r).toEqual({
      ok: true,
      dados: {
        adId: "ad-1",
        adName: null,
        adsetId: null,
        adsetName: null,
        campaignId: null,
        campaignName: null,
      },
    });
  });
});

describe("the flaws, and the difference between them", () => {
  it("613 is COTA — transitory, and never 'the ad does not exist'", async () => {
    mockFetch(
      answerOf(400, {
        error: { code: 613, message: "Calls to this api have exceeded the rate limit" },
      }),
    );
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ falha: "limite_de_chamadas" });
  });

  it("100 is an invalid field — our bug or field removed, don't wait", async () => {
    mockFetch(
      answerOf(400, { error: { code: 100, message: "is not valid for fields param" } }),
    );
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r).toMatchObject({ ok: false, falha: "campo_invalido" });
  });

  it("190 is a token — whoever operates needs to reconnect", async () => {
    mockFetch(answerOf(401, { error: { code: 190, message: "Invalid OAuth token" } }));
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r).toMatchObject({ ok: false, falha: "token_invalido" });
  });

  it("5xx is instability on the other side", async () => {
    mockFetch(answerOf(500, "<html>bad gateway</html>"));
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r).toMatchObject({ ok: false, falha: "transitorio" });
  });

  it("network failure does not launch — becomes result", async () => {
    mockFetch(new Error("ECONNRESET"));
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r).toMatchObject({ ok: false, falha: "transitorio", detalhe: "ECONNRESET" });
  });

  it("200 with illegible body does not overflow the caller", async () => {
    mockFetch(answerOf(200, "isto não é json"));
    const r = await lerHierarquiaDoAnuncio("tok", "ad-1");
    expect(r).toMatchObject({ ok: false, falha: "transitorio" });
  });
});
