import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  transporteGoogle,
  lerResultadoDoUpload,
} from "@/lib/plataformas-de-anuncio/google/conversions";
import {
  enviarDataManager,
  consultarDataManager,
} from "@/lib/plataformas-de-anuncio/google/data-manager";
import { transporteMeta } from "@/lib/plataformas-de-anuncio/meta/conversions";
import { montarUrlDeConsentimento } from "@/lib/plataformas-de-anuncio/google/oauth";
import { emitirEstado, verificarEstado } from "@/lib/plataformas-de-anuncio/google/estado";
import type { ConversaoOffline, CredencialDeConversao } from "@/lib/plataformas-de-anuncio/types";

vi.mock("@/lib/plataformas-de-anuncio/google/config", () => ({
  configuracaoDoGoogleAds: () => ({
    clientId: "cid",
    clientSecret: "segredo-teste",
    developerToken: "dev-teste",
    redirectUri: "https://example.test/callback",
  }),
}));
vi.mock("@/lib/plataformas-de-anuncio/google/token", () => ({
  renovarToken: async () => ({ ok: true, token: { access_token: "token-teste" } }),
}));

const credential: CredencialDeConversao = {
  datasetId: "1234567890",
  accessToken: "meta-teste",
  testEventCode: null,
  google: {
    api: "data_manager",
    refreshToken: "refresh-teste",
    customerId: "1234567890",
    loginCustomerId: "0987654321",
    conversionActionId: "42",
  },
};
const conversion: ConversaoOffline = {
  organizationId: "org",
  leadId: "lead",
  evento: "Purchase",
  eventoId: "lead:Purchase",
  ocorridoEm: new Date(),
  cliqueDeOrigem: "click-test",
  telefone: null,
  valorCentavos: 12990,
  moeda: "BRL",
};
const answer = (bodyLocal: unknown, status = 200) => new Response(JSON.stringify(bodyLocal), { status });
const destination = { operatingAccount: { accountId: "1234567890" }, productDestinationId: "42" };
const status = (requestStatus: string) => ({
  requestStatusPerDestination: [{ requestStatus, destination: destination }],
});
afterEach(() => vi.restoreAllMocks());

describe("delivery of conversions", () => {
  it("sends to Data Manager with stable value and ID, without developer-token and without invented consent", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(answer({ requestId: "protocolo" }));
    expect(await transporteGoogle.enviar(credential, conversion)).toMatchObject({
      tipo: "processando",
      protocolo: "protocolo",
    });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://datamanager.googleapis.com/v1/events:ingest");
    const body = JSON.parse(String(init?.body));
    expect(body.destinations[0]).toMatchObject({
      operatingAccount: { accountId: "1234567890", accountType: "GOOGLE_ADS" },
      loginAccount: { accountId: "0987654321" },
      productDestinationId: "42",
    });
    expect(body.events[0]).toMatchObject({
      transactionId: "lead:Purchase",
      conversionValue: 129.9,
      eventSource: "MESSAGE",
      adIdentifiers: { gclid: "click-test" },
    });
    expect(body).not.toHaveProperty("consent");
    expect(init?.headers).not.toHaveProperty("developer-token");
  });
  it("HTTP 200 without protocol is not a success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer({}));
    expect(await enviarDataManager(credential, conversion)).toMatchObject({ tipo: "transitorio" });
  });
  it.each([
    [429, "transitorio"],
    [503, "transitorio"],
    [403, "permanente"],
  ])("HTTP %s receives classification %s", async (http, type) => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({ error: "dado que não deve vazar" }, Number(http)),
    );
    const result = await enviarDataManager(credential, conversion);
    expect(result.tipo).toBe(type);
    expect(JSON.stringify(result)).not.toContain("dado que não deve vazar");
  });
  it("consults the protocol without another POST and only completes after SUCCESS", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(answer(status("PROCESSING")))
      .mockResolvedValueOnce(answer(status("SUCCESS")));
    expect(await consultarDataManager(credential, "p/1")).toMatchObject({ tipo: "processando" });
    expect(await consultarDataManager(credential, "p/1")).toMatchObject({ tipo: "ok" });
    expect(fetch.mock.calls.every(([, init]) => init?.method === "GET")).toBe(true);
    expect(String(fetch.mock.calls[0]![0])).toContain("requestId=p%2F1");
  });
  it("asynchronous rejection does not turn into success and releases a new corrected attempt", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(status("FAILED")));
    expect(await consultarDataManager(credential, "p")).toMatchObject({
      tipo: "permanente",
      rejeicaoConfirmada: true,
    });
  });
  it("does not accept diagnosis from another account", async () => {
    const r = status("SUCCESS");
    r.requestStatusPerDestination[0]!.destination = {
      ...destination,
      operatingAccount: { accountId: "outra" },
    };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(r));
    expect(await consultarDataManager(credential, "p")).toMatchObject({ tipo: "permanente" });
  });
  it("legacy requests partial failure and reads rejection even with HTTP 200", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      answer({
        partialFailureError: {
          code: 3,
          details: [{ errors: [{ errorCode: { conversionUploadError: "INVALID_GCLID" } }] }],
        },
        results: [{}],
      }),
    );
    const result = await transporteGoogle.enviar(
      { ...credential, google: { ...credential.google!, api: "google_ads" } },
      conversion,
    );
    expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body)).partialFailure).toBe(true);
    expect(result).toMatchObject({ tipo: "permanente" });
    expect(JSON.stringify(result)).toContain("INVALID_GCLID");
  });
  it("only confirms legacy upload with explicit result", () => {
    expect(lerResultadoDoUpload({}).tipo).toBe("transitorio");
    expect(
      lerResultadoDoUpload({
        results: [{ conversionAction: "customers/123/conversionActions/42" }],
      }).tipo,
    ).toBe("ok");
  });
  it("Meta requires receipt of an event, not just HTTP 200", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(answer({}))
      .mockResolvedValueOnce(answer({ events_received: 1 }));
    expect((await transporteMeta.enviar(credential, conversion)).tipo).toBe("transitorio");
    expect((await transporteMeta.enviar(credential, conversion)).tipo).toBe("ok");
  });
});

describe("consent to the chosen API", () => {
  beforeEach(() => vi.restoreAllMocks());
  it("asks for the Data Manager scope and keeps the signed choice in return", () => {
    const now = new Date();
    const secret = "segredo-local-longo-de-teste";
    const state = emitirEstado(
      { organizationId: "org", userId: "user", api: "data_manager" },
      { agora: now, segredo: secret },
    );
    expect(verificarEstado(state, { agora: now, segredo: secret })?.api).toBe("data_manager");
    const url = montarUrlDeConsentimento(
      { clientId: "cid", redirectUri: "https://example.test/cb" },
      { state, api: "data_manager" },
    );
    expect(new URL(url).searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/datamanager",
    );
  });
});
