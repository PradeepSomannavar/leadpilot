import { describe, expect, it, vi } from "vitest";

import {
  CLIENTE_DINAMICO_SIWC,
  ENDPOINT_DE_TOKEN,
  ESCOPO_SIWC,
  ErroDeToken,
  NOME_DO_CLIENTE_SIWC,
  REDIRECT_URI_SIWC,
  codeChallengeS256,
  criarSessaoPkce,
  gerarCodeVerifier,
  montarUrlDeAutorizacao,
  renovarPorRefreshToken,
  trocarCodigoPorTokens,
} from "@/lib/ai/pontos/pkce-da-assinatura";
import {
  JANELA_DE_RENOVACAO_MS,
  chamarComRetryUnicoEm401,
  renovacaoProxima,
  renovarSeProxima,
} from "@/lib/ai/pontos/renovacao-da-assinatura";


function answer(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe("o vetor do RFC 7636", () => {
  it("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk gives E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", () => {
    expect(codeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    );
  });

  it("verifier and state are random, and verifier has the RFC format (43–128, base64url)", () => {
    const a = criarSessaoPkce("state-a", { nonce: "nonce-a", extAgentHostId: "urn:uuid:host-a" });
    const b = criarSessaoPkce("state-b", { nonce: "nonce-b", extAgentHostId: "urn:uuid:host-b" });
    expect(a.codeVerifier).not.toBe(b.codeVerifier);
    expect(a.estado).not.toBe(b.estado);
    for (const session of [a, b]) {
      expect(session.codeVerifier.length).toBeGreaterThanOrEqual(43);
      expect(session.codeVerifier.length).toBeLessThanOrEqual(128);
      expect(session.codeVerifier).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(session.estado).toMatch(/^[A-Za-z0-9_-]+$/);
    }
    expect(gerarCodeVerifier()).not.toBe(gerarCodeVerifier());
  });
});

describe("a URL de authorize", () => {
  it("brings the SIWC, resource, host, nonce and scopes parameters", () => {
    const session = criarSessaoPkce("state-fixo", { nonce: "nonce-fixo", extAgentHostId: "urn:uuid:host-fixo" });
    const url = new URL(session.url);

    expect(`${url.origin}${url.pathname}`).toBe("https://auth.openai.com/api/accounts/authorize");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("client_id")).toBe(CLIENTE_DINAMICO_SIWC);
    expect(url.searchParams.get("redirect_uri")).toBe(REDIRECT_URI_SIWC);
    expect(url.searchParams.get("redirect_uri")).toBe("http://127.0.0.1:1455/auth/callback");
    expect(url.searchParams.get("scope")).toContain("offline_access");
    expect(url.searchParams.get("scope")).toBe(ESCOPO_SIWC);
    expect(url.searchParams.get("resource")).toBe("https://api.openai.com/v1");
    expect(url.searchParams.get("nonce")).toBe("nonce-fixo");
    expect(url.searchParams.get("ext_agent_host_id")).toBe("urn:uuid:host-fixo");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("code_challenge")).toBe(codeChallengeS256(session.codeVerifier));
    expect(url.searchParams.get("state")).toBe(session.estado);
    expect(url.searchParams.get("state")).toBe("state-fixo");
  });

  it("assemble the URL with the challenge that the caller went through — not with a new one", () => {
    const url = new URL(
      montarUrlDeAutorizacao({ codeChallenge: "DESAFIO_FIXO", estado: "ESTADO_FIXO", nonce: "NONCE", extAgentHostId: "HOST" }),
    );
    expect(url.searchParams.get("code_challenge")).toBe("DESAFIO_FIXO");
    expect(url.searchParams.get("state")).toBe("ESTADO_FIXO");
  });
});

describe("exchanging the code for tokens", () => {
  it("POST with grant_type=authorization_code returns access_token and refresh_token (false fetch)", async () => {
    const fetchFalse = vi.fn(async () =>
      answer(200, {
        access_token: "access_de_troca",
        refresh_token: "refresh_de_troca",
        id_token: "id-token",
        scope: ESCOPO_SIWC,
        expires_in: 3600,
      }),
    );

    const tokens = await trocarCodigoPorTokens({
      code: "codigo_colado",
      codeVerifier: gerarCodeVerifier(),
      clientId: "dynamic-client-1",
      fetchImpl: fetchFalse,
    });

    expect(tokens.access_token).toBe("access_de_troca");
    expect(tokens.refresh_token).toBe("refresh_de_troca");
    expect(tokens.expires_at).toBeGreaterThan(Date.now());

    expect(fetchFalse).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalse.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(ENDPOINT_DE_TOKEN);
    const body = new URLSearchParams(init.body as string);
    expect(body.get("grant_type")).toBe("authorization_code");
    expect(body.get("code")).toBe("codigo_colado");
    expect(body.get("client_id")).toBe("dynamic-client-1");
    expect(body.get("redirect_uri")).toBe(REDIRECT_URI_SIWC);
    expect(body.get("resource")).toBe("https://api.openai.com/v1");
    expect(body.get("code_verifier")!.length).toBeGreaterThanOrEqual(43);
  });

  it("renewal sends grant_type=refresh_token with the current refresh_token", async () => {
    const fetchFalse = vi.fn(async () =>
      answer(200, { access_token: "novo", refresh_token: "novo_refresh", expires_in: 60 }),
    );
    const tokens = await renovarPorRefreshToken({
      refreshToken: "refresh_antigo",
      clientId: "dynamic-client-1",
      fetchImpl: fetchFalse,
    });
    expect(tokens.access_token).toBe("novo");
    const call = fetchFalse.mock.calls[0] as unknown as [string, RequestInit];
    const body = new URLSearchParams(call[1].body as string);
    expect(body.get("grant_type")).toBe("refresh_token");
    expect(body.get("refresh_token")).toBe("refresh_antigo");
  });

  it("provider refusal becomes an error with a reason, without leaking the body in the message", async () => {
    const fetchFalse = vi.fn(async () =>
      answer(400, { error: "invalid_grant", access_token: "não_deveria_sair" }),
    );
    await expect(
      trocarCodigoPorTokens({
        code: "x",
        codeVerifier: gerarCodeVerifier(),
        clientId: "dynamic-client-1",
        fetchImpl: fetchFalse,
      }),
    ).rejects.toThrow();
    try {
      await trocarCodigoPorTokens({
        code: "x",
        codeVerifier: gerarCodeVerifier(),
        clientId: "dynamic-client-1",
        fetchImpl: fetchFalse,
      });
    } catch (error) {
      expect(String(error)).not.toContain("não_deveria_sair");
    }
  });
});

describe("proactive renewal", () => {
  it("renews when there are less than 8 days left, and DOES NOT renew when there is still a long way to go", async () => {
    const now = Date.now();
    const insideOfWindow = now + 2 * 24 * 60 * 60 * 1000;
    const outOfWindow = now + 30 * 24 * 60 * 60 * 1000;

    expect(JANELA_DE_RENOVACAO_MS).toBe(8 * 24 * 60 * 60 * 1000);
    expect(renovacaoProxima(insideOfWindow, now)).toBe(true);
    expect(renovacaoProxima(outOfWindow, now)).toBe(false);

    expect(renovacaoProxima(null, now)).toBe(false);

    const renew = vi.fn(async () => ({
      access_token: "novo",
      refresh_token: "novo_refresh",
      expires_at: now + 30 * 24 * 60 * 60 * 1000,
    }));

    await expect(renovarSeProxima({ expiraEm: insideOfWindow, renovar: renew, agora: now })).resolves.toBe(
      true,
    );
    expect(renew).toHaveBeenCalledTimes(1);

    await expect(renovarSeProxima({ expiraEm: outOfWindow, renovar: renew, agora: now })).resolves.toBe(false);
    expect(renew).toHaveBeenCalledTimes(1);
  });
});

describe("the single retry in 401", () => {
  it("401 renews ONCE and tries again once — and then it stops", async () => {
    const statuses = [401, 200];
    const tryValue = vi.fn(async () => ({ status: statuses.shift() ?? 200, corpo: "ok" }));
    const renewAfter401 = vi.fn(async () => true);

    const result = await chamarComRetryUnicoEm401({ tentar: tryValue, renovarApos401: renewAfter401 });

    expect(result.status).toBe(200);
    expect(result.tentativas).toBe(2);
    expect(tryValue).toHaveBeenCalledTimes(2);
    expect(renewAfter401).toHaveBeenCalledTimes(1);
  });

  it("without 401 does not renew or try again", async () => {
    const tryValue = vi.fn(async () => ({ status: 200, corpo: "ok" }));
    const renewAfter401 = vi.fn(async () => true);
    const result = await chamarComRetryUnicoEm401({ tentar: tryValue, renovarApos401: renewAfter401 });
    expect(result.tentativas).toBe(1);
    expect(renewAfter401).not.toHaveBeenCalled();
  });

  it("second 401 returns as is — never becomes a retry loop", async () => {
    const tryValue = vi.fn(async () => ({ status: 401, corpo: "recusado" }));
    const renewAfter401 = vi.fn(async () => true);
    const result = await chamarComRetryUnicoEm401({ tentar: tryValue, renovarApos401: renewAfter401 });
    expect(result.status).toBe(401);
    expect(result.tentativas).toBe(2);
    expect(tryValue).toHaveBeenCalledTimes(2);
    expect(renewAfter401).toHaveBeenCalledTimes(1);
  });
});

describe("Signature login does not secrete the URL", () => {
  it("code, verifier and refresh_token go in the BODY of the POST, never in the URL", async () => {
    const fetchFalse = vi.fn(async () =>
      answer(200, { access_token: "a", refresh_token: "r", expires_in: 60 }),
    );
    const verifier = gerarCodeVerifier();
    await trocarCodigoPorTokens({ code: "codigo-secreto", codeVerifier: verifier, clientId: "c", fetchImpl: fetchFalse });
    await renovarPorRefreshToken({ refreshToken: "refresh-secreto", clientId: "c", fetchImpl: fetchFalse });

    for (const call of fetchFalse.mock.calls as unknown as [string, RequestInit][]) {
      const [url, init] = call;
      expect(url).toBe(ENDPOINT_DE_TOKEN);
      expect(init.method).toBe("POST");
      for (const secret of ["codigo-secreto", verifier, "refresh-secreto"]) {
        expect(url).not.toContain(secret);
      }
    }
  });

  it("the authorize URL only takes the challenge, never the verifier", () => {
    const session = criarSessaoPkce("state-x", { nonce: "n", extAgentHostId: "urn:uuid:h" });
    expect(session.url).not.toContain(session.codeVerifier);
  });
});

describe("revocation of subscription", () => {
  it("refresh_token revoked in OpenAI becomes reason `refresh_token_revoked`, not a generic refusal", async () => {
    const fetchFalse = vi.fn(async () =>
      answer(400, { error: "invalid_grant", error_description: "Refresh token has been revoked" }),
    );
    const error = await renovarPorRefreshToken({ refreshToken: "r", clientId: "c", fetchImpl: fetchFalse }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ErroDeToken);
    expect((error as ErroDeToken).motivo).toBe("refresh_token_revoked");
  });

  it("another refusal continues `recusado` (control: the revocation branch does not swallow everything)", async () => {
    const fetchFalse = vi.fn(async () => answer(400, { error: "invalid_client" }));
    const error = await renovarPorRefreshToken({ refreshToken: "r", clientId: "c", fetchImpl: fetchFalse }).catch(
      (e: unknown) => e,
    );
    expect((error as ErroDeToken).motivo).toBe("recusado");
  });
});

describe("agent_name_hint", () => {
  it("goes to the first record, with the fixed name of the app", () => {
    const url = new URL(montarUrlDeAutorizacao({ codeChallenge: "c", estado: "e", nonce: "n", extAgentHostId: "h" }));
    expect(url.searchParams.get("agent_name_hint")).toBe(NOME_DO_CLIENTE_SIWC);
  });

  it("does not go through reauthorization with the issued client_id", () => {
    const url = new URL(
      montarUrlDeAutorizacao({ codeChallenge: "c", estado: "e", nonce: "n", extAgentHostId: "h", clientId: "emitido" }),
    );
    expect(url.searchParams.get("client_id")).toBe("emitido");
    expect(url.searchParams.has("agent_name_hint")).toBe(false);
  });
});

