import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ config: vi.fn(), renovar: vi.fn() }));
vi.mock("@/lib/plataformas-de-anuncio/google/config", () => ({
  configuracaoDoGoogleAds: mocks.config,
}));
vi.mock("@/lib/plataformas-de-anuncio/google/token", () => ({ renovarToken: mocks.renovar }));

const {
  classificarRecusa: sortRefusal,
  criarAcaoDeConversao: createActionOfConversion,
  listarAcoesDeConversao: listActionsOfConversion,
  lerCampanhas: readCampaigns,
  listarRecursosDeMensagem: listResourcesOfMessage,
} = await import("@/lib/plataformas-de-anuncio/google/api-google-ads");

const connection = { refreshToken: "r", customerId: "1234567890", loginCustomerId: "9998887776" };

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.config.mockReturnValue({
    clientId: "c",
    clientSecret: "s",
    developerToken: "dev",
    redirectUri: "https://x/cb",
  });
  mocks.renovar.mockResolvedValue({ ok: true, token: { access_token: "AT" } });
});

describe("Google's refusals in the language of those who operate", () => {
  it("insufficient scope prompts reconnection", () => {
    expect(
      sortRefusal(403, {
        error: {
          status: "PERMISSION_DENIED",
          message: "Request had insufficient authentication scopes.",
        },
      }).falha,
    ).toBe("reconectar");
  });
  it("unapproved developer token is said as such", () => {
    expect(
      sortRefusal(403, {
        error: {
          details: [
            { errors: [{ errorCode: { authorizationError: "DEVELOPER_TOKEN_NOT_APPROVED" } }] },
          ],
        },
      }).falha,
    ).toBe("sem_developer_token");
  });
  it("5xx and 429 are transient; permission denied points to account and MCC", () => {
    expect(sortRefusal(503, null).falha).toBe("transitorio");
    expect(sortRefusal(429, null).falha).toBe("transitorio");
    expect(sortRefusal(403, { error: { message: "USER_PERMISSION_DENIED" } }).falha).toBe(
      "sem_permissao",
    );
  });
});

describe("conversion actions", () => {
  it("no developer token doesn't even call Google", async () => {
    mocks.config.mockReturnValue(null);
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    expect(await listActionsOfConversion(connection)).toMatchObject({
      ok: false,
      falha: "sem_developer_token",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("creates click import action with suffix, category and manager account headers", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({
            results: [{ resourceName: "customers/1234567890/conversionActions/555" }],
          }),
          { status: 200 },
        ),
      );
    const r = await createActionOfConversion(connection, {
      nome: "Qualified lead",
      categoria: "QUALIFIED_LEAD",
      incluirEmConversoes: false,
      sufixo: "ab12c",
    });
    expect(r).toEqual({ ok: true, dados: { id: "555", nome: "Qualified lead #ab12c" } });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(String(url)).toMatch(/\/customers\/1234567890\/conversionActions:mutate$/);
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers["developer-token"]).toBe("dev");
    expect(headers["login-customer-id"]).toBe("9998887776");
    expect(headers.authorization).toBe("Bearer AT");
    const body = JSON.parse(String((init as RequestInit).body));
    expect(body.operations[0].create).toMatchObject({
      name: "Qualified lead #ab12c",
      type: "UPLOAD_CLICKS",
      category: "QUALIFIED_LEAD",
      primaryForGoal: false,
      status: "ENABLED",
    });
  });
  it("only lists what Google returned in valid form", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              conversionAction: {
                id: "1",
                name: "Purchase",
                category: "PURCHASE",
                type: "UPLOAD_CLICKS",
                status: "ENABLED",
                primaryForGoal: true,
              },
            },
            { lixo: true },
          ],
        }),
        { status: 200 },
      ),
    );
    expect(await listActionsOfConversion(connection)).toEqual({
      ok: true,
      dados: [
        {
          id: "1",
          nome: "Purchase",
          categoria: "PURCHASE",
          tipo: "UPLOAD_CLICKS",
          status: "ENABLED",
          primaria: true,
        },
      ],
    });
  });
});

describe("campaigns and messaging features", () => {
  it("converts cost from micros to reais and rejects malformed period without calling Google", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              campaign: { id: "7", name: "Search", status: "ENABLED" },
              metrics: {
                impressions: "1000",
                clicks: "50",
                costMicros: "12345000",
                conversions: 3,
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    expect(await readCampaigns(connection, { de: "2026-09-01", ate: "2026-09-27" })).toEqual({
      ok: true,
      dados: [
        {
          id: "7",
          nome: "Search",
          status: "ENABLED",
          impressoes: 1000,
          cliques: 50,
          custo: 12.345,
          conversoes: 3,
        },
      ],
    });
    fetchSpy.mockClear();
    expect(
      await readCampaigns(connection, { de: "2026-09-01' OR 1=1", ate: "2026-09-27" }),
    ).toMatchObject({ ok: false });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("message resources without initial message are discarded", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          results: [
            {
              asset: {
                id: "1",
                name: "Budget",
                businessMessageAsset: {
                  starterMessage: "Quero um orçamento",
                  whatsappInfo: { countryCode: "55", phoneNumber: "31972004739" },
                },
              },
            },
            { asset: { id: "2", businessMessageAsset: {} } },
          ],
        }),
        { status: 200 },
      ),
    );
    expect(await listResourcesOfMessage(connection)).toEqual({
      ok: true,
      dados: [
        {
          id: "1",
          nome: "Budget",
          mensagemInicial: "Quero um orçamento",
          telefone: "5531972004739",
        },
      ],
    });
  });
});
