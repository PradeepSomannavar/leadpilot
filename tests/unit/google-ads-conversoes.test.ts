import { describe, expect, it } from "vitest";

import {
  fundirTokens,
  lerRespostaDeToken,
  montarUrlDeConsentimento,
} from "@/lib/plataformas-de-anuncio/google/oauth";
import { emitirEstado, verificarEstado } from "@/lib/plataformas-de-anuncio/google/estado";
import { INTERNOS } from "@/lib/plataformas-de-anuncio/google/conversions";
import { lerCredencial } from "@/lib/plataformas-de-anuncio/credenciais";

const SECRET = "0123456789abcdef0123456789abcdef";
const ORG = "11111111-1111-1111-1111-111111111111";
const USER = "22222222-2222-2222-2222-222222222222";

describe("montarUrlDeConsentimento", () => {
  it("launches without clientId", () => {
    expect(() =>
      montarUrlDeConsentimento({ clientId: "", redirectUri: "https://x/cb" }, { state: "s" }),
    ).toThrow(/GOOGLE_ADS_OAUTH_CLIENT_ID/);
  });

  it("assemble the URL with access_type=offline and prompt=consent — without both, refresh_token does not come", () => {
    const url = montarUrlDeConsentimento(
      { clientId: "cid", redirectUri: "https://x/cb" },
      { state: "abc" },
    );
    const params = new URL(url).searchParams;
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("prompt")).toBe("consent");
    expect(params.get("scope")).toBe("https://www.googleapis.com/auth/adwords");
    expect(params.get("state")).toBe("abc");
  });
});

describe("lerRespostaDeToken", () => {
  const now = new Date("2026-01-01T00:00:00Z");

  it("reads success and converts relative expires_in to absolute instant", () => {
    const r = lerRespostaDeToken(
      { access_token: "tok", refresh_token: "ref", expires_in: 3600, token_type: "Bearer" },
      { agora: now },
    );
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.token.access_token).toBe("tok");
      expect(r.token.expira_em).toBe(new Date(now.getTime() + 3600_000).toISOString());
    }
  });

  it("accepts expires_in as STRING (some proxies serialize like this)", () => {
    const r = lerRespostaDeToken({ access_token: "tok", expires_in: "3600" }, { agora: now });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.token.expira_em).toBe(new Date(now.getTime() + 3600_000).toISOString());
  });

  it("Google error becomes google_error, with the description attached", () => {
    const r = lerRespostaDeToken(
      { error: "invalid_grant", error_description: "Token has been expired or revoked." },
      { agora: now },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.motivo).toBe("erro_do_google");
      expect(r.detalhe).toContain("invalid_grant");
    }
  });

  it("response without access_token does not pass silent success", () => {
    const r = lerRespostaDeToken({ token_type: "Bearer" }, { agora: now });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toBe("sem_access_token");
  });

  it("response that is not an object does not throw", () => {
    const r = lerRespostaDeToken("string qualquer", { agora: now });
    expect(r.ok).toBe(false);
  });
});

describe("fundirTokens", () => {
  it("preserves the refresh_token of the CURRENT token when renewal does not bring a new one", () => {
    const current = {
      access_token: "velho",
      refresh_token: "ref-original",
      token_type: "Bearer",
      expira_em: "2026-01-01T00:00:00.000Z",
    };
    const renewed = {
      access_token: "novo",
      refresh_token: null,
      token_type: "Bearer",
      expira_em: "2026-01-01T01:00:00.000Z",
    };
    const merged = fundirTokens(current, renewed);
    expect(merged.access_token).toBe("novo");
    expect(merged.refresh_token).toBe("ref-original");
  });
});

function adulterar(state: string): string {
  const last = state.slice(-1);
  return state.slice(0, -1) + (last === "0" ? "1" : "0");
}

describe("state (signed state)", () => {
  it("issues and verifies — back and forth", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const state = emitirEstado({ organizationId: ORG, userId: USER }, { segredo: SECRET, agora: now });
    const read = verificarEstado(state, { segredo: SECRET, agora: now });
    expect(read).toMatchObject({ organizationId: ORG, userId: USER });
  });

  it("refusal after the deadline", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const state = emitirEstado(
      { organizationId: ORG, userId: USER },
      { segredo: SECRET, agora: now, validadeMs: 1000 },
    );
    const after = new Date(now.getTime() + 2000);
    expect(verificarEstado(state, { segredo: SECRET, agora: after })).toBeNull();
  });

  it("refuses adulterated signature", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const state = emitirEstado({ organizationId: ORG, userId: USER }, { segredo: SECRET, agora: now });
    const adulterado = adulterar(state);
    expect(verificarEstado(adulterado, { segredo: SECRET, agora: now })).toBeNull();
  });

  it("refuses adulterated signature even when it already ends in what the adulteration would write", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    let state = "";
    for (let i = 0; i < 10_000 && !state.endsWith("00"); i++) {
      state = emitirEstado(
        { organizationId: ORG, userId: USER },
        { segredo: SECRET, agora: now, nonce: `n${i}` },
      );
    }
    expect(state.endsWith("00"), "nenhum nonce produziu assinatura terminada em 00").toBe(true);
    const adulterado = adulterar(state);
    expect(verificarEstado(adulterado, { segredo: SECRET, agora: now })).toBeNull();
  });

  it("refusal when signed with ANOTHER secret", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const state = emitirEstado({ organizationId: ORG, userId: USER }, { segredo: SECRET, agora: now });
    expect(
      verificarEstado(state, { segredo: "outro-segredo-bem-diferente-0000", agora: now }),
    ).toBeNull();
  });

  it("spear with secret too short", () => {
    expect(() =>
      emitirEstado({ organizationId: ORG, userId: USER }, { segredo: "curto", agora: new Date() }),
    ).toThrow(/missing or too short/i);
  });
});

describe("formatarDataDeConversao", () => {
  it("formats in UTC in the exact format that the API requires", () => {
    const data = new Date(Date.UTC(2026, 8, 15, 10, 30, 5));
    expect(INTERNOS.formatarDataDeConversao(data)).toBe("2026-09-15 10:30:05+00:00");
  });
});

describe("soDigitos", () => {
  it("remove hyphens from customer id", () => {
    expect(INTERNOS.soDigitos("123-456-7890")).toBe("1234567890");
  });
});

describe("classificaErro", () => {
  it("5xx is transient", () => {
    expect(INTERNOS.classificaErro(503, {}).tipo).toBe("transitorio");
  });

  it("RESOURCE_EXHAUSTED is transient even with HTTP status 400", () => {
    expect(INTERNOS.classificaErro(400, { status: "RESOURCE_EXHAUSTED" }).tipo).toBe("transitorio");
  });

  it("Invalid token/argument is permanent — someone needs to change the configuration", () => {
    const r = INTERNOS.classificaErro(401, {
      status: "UNAUTHENTICATED",
      message: "token inválido",
    });
    expect(r.tipo).toBe("permanente");
  });
});

describe("readCredential — google_ads branch", () => {
  function fakeAdmin(row: Record<string, unknown> | null) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: row, error: null }),
            }),
          }),
        }),
      }),
      rpc: async () => ({ data: "refresh-token-decifrado", error: null }),
    };
  }

  it("incomplete_credential without the three identifiers", async () => {
    const admin = fakeAdmin({
      enabled: true,
      google_refresh_token_encrypted: null,
      google_customer_id: null,
      google_conversion_action_id: null,
      google_login_customer_id: null,
      dataset_id: null,
      access_token_encrypted: null,
      test_event_code: null,
    });
    const r = await lerCredencial(admin as never, ORG, "google_ads");
    expect(r).toEqual({ ok: false, motivo: "credencial_incompleta" });
  });

  it("connection_disabled when enabled=false, even with everything filled in", async () => {
    const admin = fakeAdmin({
      enabled: false,
      google_refresh_token_encrypted: "\\xdeadbeef",
      google_customer_id: "1234567890",
      google_conversion_action_id: "987",
      google_login_customer_id: null,
      dataset_id: null,
      access_token_encrypted: null,
      test_event_code: null,
    });
    const r = await lerCredencial(admin as never, ORG, "google_ads");
    expect(r).toEqual({ ok: false, motivo: "conexao_desabilitada" });
  });

  it("complete: decrypts the refresh token and returns the identifiers, empty accessToken", async () => {
    const admin = fakeAdmin({
      enabled: true,
      google_refresh_token_encrypted: "\\xdeadbeef",
      google_customer_id: "1234567890",
      google_conversion_action_id: "987",
      google_login_customer_id: "5555555555",
      dataset_id: null,
      access_token_encrypted: null,
      test_event_code: null,
    });
    const r = await lerCredencial(admin as never, ORG, "google_ads");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.credencial.accessToken).toBe("");
      expect(r.credencial.google).toEqual({
        api: "google_ads",
        refreshToken: "refresh-token-decifrado",
        customerId: "1234567890",
        loginCustomerId: "5555555555",
        conversionActionId: "987",
        modoDeValorDaVenda: "obrigatorio",
        enviarTelefone: false,
      });
    }
  });
});
