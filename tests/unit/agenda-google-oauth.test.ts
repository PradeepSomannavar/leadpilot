import { describe, expect, it } from "vitest";

import {
  ESCOPOS_OBRIGATORIOS,
  FOLGA_DE_RENOVACAO_MS,
  type TokenDoGoogle,
  clientSecretTemFormato,
  escoposFaltando,
  fundirTokens,
  lerRespostaDeToken,
  montarUrlDeConsentimento,
  precisaRenovar,
} from "@/lib/agenda/google/oauth";

const APP = { clientId: "123.apps.googleusercontent.com", redirectUri: "https://crm.exemplo/api/v1/agenda/google/callback" };
const NOW = new Date("2026-08-26T12:00:00.000Z");

function token(overwrites: Partial<TokenDoGoogle> = {}): TokenDoGoogle {
  return {
    access_token: "ya29.velho",
    refresh_token: "1//refresh-original",
    scope: [...ESCOPOS_OBRIGATORIOS],
    token_type: "Bearer",
    expira_em: "2026-08-26T13:00:00.000Z",
    ...overwrites,
  };
}

describe("montarUrlDeConsentimento", () => {
  it("asks for offline access WITH forced consent — this is what guarantees refresh_token", () => {


    const bruto = montarUrlDeConsentimento(APP, { state: "abc" });
    const url = new URL(bruto);
    expect(url.searchParams.get("access_type")).toBe("offline");


    expect(url.searchParams.get("prompt")?.split(" ").sort()).toEqual(["consent", "select_account"]);
    expect(bruto).toMatch(/[?&]prompt=consent(\+|%20)select_account(&|$)/);
  });

  it("lets choose ANOTHER account — the calendar can be in a different email than the CRM login", () => {
    const url = new URL(montarUrlDeConsentimento(APP, { state: "abc", contaSugerida: "ana@clinica.com.br" }));
    const orders = url.searchParams.get("prompt")?.split(" ") ?? [];

    expect(orders).toContain("select_account");


    expect(url.searchParams.get("login_hint")).toBe("ana@clinica.com.br");
  });

  it("asks for exactly two scopes, and neither profile", () => {


    const url = new URL(montarUrlDeConsentimento(APP, { state: "abc" }));
    expect(url.searchParams.get("scope")?.split(" ")).toEqual([
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.readonly",
    ]);
    expect(url.searchParams.get("scope")).not.toContain("userinfo");
  });

  it("takes the state and the registered return", () => {
    const url = new URL(montarUrlDeConsentimento(APP, { state: "o-state-assinado" }));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("state")).toBe("o-state-assinado");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe(APP.clientId);
    expect(url.searchParams.get("redirect_uri")).toBe(APP.redirectUri);
  });

  it("suggests the bill when we know what it is — each attendant connects his", () => {
    const url = new URL(montarUrlDeConsentimento(APP, { state: "abc", contaSugerida: "ana@clinica.com.br" }));
    expect(url.searchParams.get("login_hint")).toBe("ana@clinica.com.br");
    const without = new URL(montarUrlDeConsentimento(APP, { state: "abc", contaSugerida: null }));
    expect(without.searchParams.has("login_hint")).toBe(false);
  });

  it("refuses to mount broken URL: Google's error would not explain anything to those who installed it", () => {
    expect(() => montarUrlDeConsentimento({ ...APP, clientId: "" }, { state: "abc" })).toThrow(
      /GOOGLE_CALENDAR_CLIENT_ID/,
    );
    expect(() => montarUrlDeConsentimento({ ...APP, redirectUri: "" }, { state: "abc" })).toThrow(/redirect_uri/);
    expect(() => montarUrlDeConsentimento(APP, { state: "  " })).toThrow(/state/);
  });
});

describe("lerRespostaDeToken", () => {
  it("transforms relative `expires_in` into absolute instant", () => {
    const r = lerRespostaDeToken(
      { access_token: "ya29.novo", expires_in: 3599, refresh_token: "1//r", scope: ESCOPOS_OBRIGATORIOS.join(" "), token_type: "Bearer" },
      { agora: NOW },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.expira_em).toBe("2026-08-26T12:59:59.000Z");
    expect(r.token.scope).toEqual([...ESCOPOS_OBRIGATORIOS]);
    expect(r.token.refresh_token).toBe("1//r");
  });

  it("response without declared validity counts as ALREADY expired", () => {
    const r = lerRespostaDeToken({ access_token: "ya29.novo" }, { agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.expira_em).toBe(NOW.toISOString());
    expect(precisaRenovar(r.token.expira_em, NOW)).toBe(true);
  });

  it("renewal comes without refresh_token, and this is not an error", () => {
    const r = lerRespostaDeToken({ access_token: "ya29.novo", expires_in: 3600 }, { agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.refresh_token).toBeNull();
  });

  it("refuse with reason instead of throwing", () => {
    const error = lerRespostaDeToken({ error: "invalid_grant", error_description: "Token expired" }, { agora: NOW });
    expect(error).toMatchObject({ ok: false, motivo: "erro_do_google" });
    if (!error.ok) expect(error.detalhe).toContain("Token expired");

    expect(lerRespostaDeToken({ token_type: "Bearer" }, { agora: NOW })).toMatchObject({
      ok: false,
      motivo: "sem_access_token",
    });
    expect(lerRespostaDeToken("não é json", { agora: NOW })).toMatchObject({
      ok: false,
      motivo: "resposta_invalida",
    });
    expect(lerRespostaDeToken(null, { agora: NOW })).toMatchObject({ ok: false, motivo: "resposta_invalida" });
  });
});

describe("readTokenResponse — expires_in that arrives as text", () => {
  it("accepts the number as a string, instead of being born 'already expired'", () => {


    const r = lerRespostaDeToken({ access_token: "ya29.novo", expires_in: "3599" }, { agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.expira_em).toBe("2026-08-26T12:59:59.000Z");
    expect(precisaRenovar(r.token.expira_em, NOW)).toBe(false);
  });

  it("text that is not a number continues to fall into the conservative 'already won' category", () => {
    const r = lerRespostaDeToken({ access_token: "ya29.novo", expires_in: "uma hora" }, { agora: NOW });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.token.expira_em).toBe(NOW.toISOString());
  });
});

describe("the ORDER between merging and conferring scope — not the other way around", () => {
  it("check the renewal response DIRECT reports missing scope in a good connection", () => {


    const answerOfRenovation = lerRespostaDeToken(
      { access_token: "ya29.novo", expires_in: 3600 },
      { agora: NOW },
    );
    expect(answerOfRenovation.ok).toBe(true);
    if (!answerOfRenovation.ok) return;
    expect(escoposFaltando(answerOfRenovation.token.scope)).toEqual([...ESCOPOS_OBRIGATORIOS]);



    const merged = fundirTokens(token(), answerOfRenovation.token);
    expect(escoposFaltando(merged.scope)).toEqual([]);
  });
});

describe("fundirTokens", () => {
  it("PRESERVES the refresh_token that the renewal did not repeat", () => {


    const renewed = fundirTokens(
      token(),
      token({ access_token: "ya29.novo", refresh_token: null, expira_em: "2026-08-26T14:00:00.000Z" }),
    );
    expect(renewed.refresh_token).toBe("1//refresh-original");
    expect(renewed.access_token).toBe("ya29.novo");
    expect(renewed.expira_em).toBe("2026-08-26T14:00:00.000Z");
  });

  it("accepts new refresh_token when it comes — reconnection changes key", () => {
    const r = fundirTokens(token(), token({ refresh_token: "1//refresh-novo" }));
    expect(r.refresh_token).toBe("1//refresh-novo");
  });

  it("preserves scope when response does not repeat it", () => {


    const r = fundirTokens(token(), token({ scope: [] }));
    expect(r.scope).toEqual([...ESCOPOS_OBRIGATORIOS]);
  });

  it("works on first connection, when there is no previous token", () => {
    const r = fundirTokens(null, token());
    expect(r.refresh_token).toBe("1//refresh-original");
  });
});

describe("escoposFaltando", () => {
  it("accuses the scope that the person deselected on the consent screen", () => {


    expect(escoposFaltando(ESCOPOS_OBRIGATORIOS.join(" "))).toEqual([]);
    expect(escoposFaltando([...ESCOPOS_OBRIGATORIOS, "https://www.googleapis.com/auth/userinfo.profile"])).toEqual([]);
    expect(escoposFaltando("https://www.googleapis.com/auth/calendar.events")).toEqual([
      "https://www.googleapis.com/auth/calendar.readonly",
    ]);
    expect(escoposFaltando("")).toEqual([...ESCOPOS_OBRIGATORIOS]);
    expect(escoposFaltando(null)).toEqual([...ESCOPOS_OBRIGATORIOS]);
  });
});

describe("precisaRenovar", () => {
  it("renews with ease, not on expiry", () => {
    const wins = new Date("2026-08-26T13:00:00.000Z");

    expect(precisaRenovar(wins, new Date(wins.getTime() - FOLGA_DE_RENOVACAO_MS - 1))).toBe(false);

    expect(precisaRenovar(wins, new Date(wins.getTime() - FOLGA_DE_RENOVACAO_MS))).toBe(true);
    expect(precisaRenovar(wins, new Date(wins.getTime() + 1))).toBe(true);
  });

  it("accepts the validity as text or as date", () => {
    expect(precisaRenovar("2026-08-26T13:00:00.000Z", NOW)).toBe(false);
    expect(precisaRenovar(new Date("2026-08-26T13:00:00.000Z"), NOW)).toBe(false);
  });

  it("Not knowing when it's due is the same risk as being due", () => {
    expect(precisaRenovar(null, NOW)).toBe(true);
    expect(precisaRenovar(undefined, NOW)).toBe(true);
    expect(precisaRenovar("", NOW)).toBe(true);
    expect(precisaRenovar("daqui a pouco", NOW)).toBe(true);
  });

  it("accepts personal time off from the caller", () => {
    const wins = new Date("2026-08-26T13:00:00.000Z");
    expect(precisaRenovar(wins, new Date("2026-08-26T12:50:00.000Z"), 15 * 60_000)).toBe(true);
    expect(precisaRenovar(wins, new Date("2026-08-26T12:50:00.000Z"), 60_000)).toBe(false);
  });
});

describe("clientSecretTemFormato", () => {
  it("accepts a Google secret — with and without the prefix GOCSPX-", () => {

    expect(clientSecretTemFormato("GOCSPX-abcdEFGH1234_ijklMNOP5678-qrs")).toBe(true);


    expect(clientSecretTemFormato("aB3_xZ9-kL0mN1pQ2rS4tU6v")).toBe(true);

    expect(clientSecretTemFormato("  GOCSPX-limpo_mesmo-123  ")).toBe(true);
  });

  it("⭐ refuses to paste JSON from credentials — the defect measured in production", () => {
    expect(clientSecretTemFormato('GOCSPX-abcdEFGH1234_ijklMNOP5678-qrs","redirect_uris')).toBe(false);

    expect(clientSecretTemFormato('GOCSPX-tem"aspa')).toBe(false);
    expect(clientSecretTemFormato("GOCSPX-tem,virgula")).toBe(false);
    expect(clientSecretTemFormato("GOCSPX-tem espaco")).toBe(false);
  });
});
