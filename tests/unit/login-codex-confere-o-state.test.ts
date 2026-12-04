import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as PkceDaAssinatura from "@/lib/ai/pontos/pkce-da-assinatura";

const { SEGREDO: SECRET, ORG, PESSOA: PERSON } = vi.hoisted(() => ({
  SEGREDO: "segredo-de-teste-com-mais-de-16-caracteres",
  ORG: "org-da-sessao",
  PESSOA: "pessoa-da-sessao",
}));

vi.mock("@/lib/env", () => ({ env: { INTERNAL_SECRET: SECRET } }));
vi.mock("@/lib/auth/server", () => ({
  loadAuthUser: vi.fn(async () => ({ id: PERSON, support: null })),
  resolveActiveOrg: vi.fn(async () => ({ orgId: ORG, role: "admin" })),
  mfaEmDivida: vi.fn(async () => false),
}));
vi.mock("@/lib/auth/pode-administrar-empresa", () => ({ podeAdministrarEmpresa: () => true }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: () => null }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));


const noncesQueimados = vi.hoisted(() => new Set<string>());
const failureDatabase = vi.hoisted(() => ({ codigo: null as string | null }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: { nonce: string }) => {
        if (table !== "calendar_oauth_nonces") throw new Error(`tabela inesperada: ${table}`);
        if (failureDatabase.codigo) return { error: { code: failureDatabase.codigo } };
        if (noncesQueimados.has(row.nonce)) return { error: { code: "23505" } };
        noncesQueimados.add(row.nonce);
        return { error: null };
      },
    }),
  }),
}));
vi.mock("next/headers", () => ({ headers: async () => new Map<string, string>() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const jwtVerify = vi.hoisted(() =>
  vi.fn(async (tokenLocal: string, jwks: unknown, options: unknown): Promise<{ payload: Record<string, unknown> }> => ({
    payload: { nonce: "nonce-test", sub: "siwc-subject" },
  })),
);
vi.mock("jose", () => ({
  createRemoteJWKSet: vi.fn(() => vi.fn()),
  jwtVerify,
}));
vi.mock("@/lib/ai/credenciais/host-siwc", () => ({
  lerOuCriarHostIdSiwc: vi.fn(async () => "urn:uuid:host-test"),
}));

const store = vi.hoisted(() => vi.fn(async (p: unknown) => ({ ok: true as const, id: "cred-1" })));
vi.mock("@/lib/ai/credenciais/login-codex", () => ({
  guardarLoginCodex: store,
  desconectarLoginCodex: vi.fn(async () => true),
  lerLoginCodex: vi.fn(async () => null),
}));

const switchValue = vi.hoisted(() =>
  vi.fn(async (e: { code: string; codeVerifier: string; clientId: string }) => ({
    access_token: "at",
    refresh_token: "rt",
    id_token: "signed-id-token",
    scopes: ["chatgpt.tokens.use.direct", "resource.invoke"],
    expires_at: null,
  })),
);
vi.mock("@/lib/ai/pontos/pkce-da-assinatura", async (importOriginal) => ({
  ...(await importOriginal<typeof PkceDaAssinatura>()),
  trocarCodigoPorTokens: switchValue,
}));

import { conectarLoginCodex } from "@/app/actions/settings/conectarLoginCodex";
import { audit } from "@/lib/audit";
import { lerLoginCodex } from "@/lib/ai/credenciais/login-codex";
import { emitirEstado } from "@/lib/agenda/google/estado";
import { CLIENTE_DINAMICO_SIWC, lerRetornoColado } from "@/lib/ai/pontos/pkce-da-assinatura";

const VERIFIER = "v".repeat(60);

function stateTo(organizationId: string, userId: string, secret = SECRET): string {
  return emitirEstado({ organizationId, userId, authSessionId: CLIENTE_DINAMICO_SIWC }, { segredo: secret, agora: new Date(), nonce: "nonce-test" });
}

function returnValue(code: string, state: string): string {
  return `http://127.0.0.1:1455/auth/callback?code=${encodeURIComponent(code)}&client_id=dynamic-client-test&scope=openid&state=${encodeURIComponent(state)}`;
}

beforeEach(() => {
  noncesQueimados.clear();
  failureDatabase.codigo = null;
  switchValue.mockClear();
  store.mockClear();
  vi.mocked(audit).mockClear();
  jwtVerify.mockClear();
  vi.mocked(lerLoginCodex).mockResolvedValue(null);
});

describe("lerRetornoColado", () => {
  it("remove code and state from the entire address, and from the part after the ?", () => {
    expect(lerRetornoColado(" " + returnValue("c-1", "s-1") + " ")).toEqual({ code: "c-1", state: "s-1", clientId: "dynamic-client-test" });
    expect(lerRetornoColado("code=c-2&state=s-2")).toEqual({ code: "c-2", state: "s-2" });
  });

  it("loose code, or address without state, is not a return", () => {
    expect(lerRetornoColado("ac_soltinho")).toBeNull();
    expect(lerRetornoColado("http://127.0.0.1:1455/auth/callback?code=c-3")).toBeNull();
  });
});

describe("connectLoginCodex checks the state before changing the code", () => {
  it("returning the link FROM THIS person, FROM THIS company, only changes the code (not the address)", async () => {
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: true });
    expect(switchValue).toHaveBeenCalledTimes(1);
    expect(switchValue.mock.calls[0]![0]).toMatchObject({ code: "code-bom", codeVerifier: VERIFIER, clientId: "dynamic-client-test" });
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("return from ANOTHER person from the same company is refused, without calling OpenAI", async () => {
    const r = await conectarLoginCodex({ codigo: returnValue("code-alheio", stateTo(ORG, "outra-pessoa")), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "estado_invalido" });
    expect(switchValue).not.toHaveBeenCalled();
  });

  it("return issued to ANOTHER company is refused", async () => {
    const r = await conectarLoginCodex({ codigo: returnValue("code-alheio", stateTo("outra-org", PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "estado_invalido" });
    expect(switchValue).not.toHaveBeenCalled();
  });

  it("return from ANOTHER installation (another secret) is refused", async () => {
    const alheio = stateTo(ORG, PERSON, "segredo-de-outra-instalacao-qualquer");
    const r = await conectarLoginCodex({ codigo: returnValue("code-alheio", alheio), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "estado_invalido" });
    expect(switchValue).not.toHaveBeenCalled();
  });

  it("loose code, without the address, does not reach OpenAI", async () => {
    const r = await conectarLoginCodex({ codigo: "ac_soltinho", codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "retorno_sem_estado" });
    expect(switchValue).not.toHaveBeenCalled();
  });
});

function stateWithCustomer(authSessionId: string): string {
  return emitirEstado(
    { organizationId: ORG, userId: PERSON, authSessionId },
    { segredo: SECRET, agora: new Date(), nonce: "nonce-test" },
  );
}

function returnWithCustomer(state: string, clientId?: string): string {
  const customer = clientId ? `&client_id=${encodeURIComponent(clientId)}` : "";
  return `http://127.0.0.1:1455/auth/callback?code=code-bom${customer}&state=${encodeURIComponent(state)}`;
}

const tokensGood = {
  access_token: "at-segredo-de-acesso",
  refresh_token: "rt-segredo-de-renovacao",
  id_token: "signed-id-token",
  scopes: ["chatgpt.tokens.use.direct", "resource.invoke"],
  expires_at: null,
};

describe("connectLoginCodex checks the returned identity, plan and customer", () => {
  it("the signature of the id_token is checked against the OpenAI issuer and THIS client_id", async () => {
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: true });
    expect(jwtVerify).toHaveBeenCalledTimes(1);
    const [token, , optionsLocal] = jwtVerify.mock.calls[0]!;
    expect(token).toBe("signed-id-token");
    expect(optionsLocal).toMatchObject({ issuer: "https://auth.openai.com", audience: "dynamic-client-test" });
  });

  it("id_token with invalid signature is rejected and nothing is written", async () => {
    jwtVerify.mockRejectedValueOnce(new Error("signature verification failed"));
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "identidade_invalida" });
    expect(store).not.toHaveBeenCalled();
  });

  it("id_token nonce different from the state nonce is refused (response from another attempt)", async () => {
    jwtVerify.mockResolvedValueOnce({
      payload: { nonce: "nonce-de-outra-tentativa", sub: "siwc-subject" },
    });
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "identidade_invalida" });
    expect(store).not.toHaveBeenCalled();
  });

  it("id_token without `sub` is refused — without it there is no way to know whose account it is", async () => {
    jwtVerify.mockResolvedValueOnce({
      payload: { nonce: "nonce-test" },
    });
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "identidade_invalida" });
    expect(store).not.toHaveBeenCalled();
  });

  it.each([
    ["sem o escopo do plano (chatgpt.tokens.use.direct)", { scopes: ["resource.invoke"] }],
    ["sem o escopo de invocação (resource.invoke)", { scopes: ["chatgpt.tokens.use.direct"] }],
    ["sem id_token", { id_token: undefined }],
  ])("exchange %s is declined as unauthorized plan", async (name, switchValueLocal) => {
    switchValue.mockResolvedValueOnce({ ...tokensGood, ...switchValueLocal } as typeof tokensGood);
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "plano_nao_autorizado" });
    expect(store).not.toHaveBeenCalled();
  });

  it("client_id of the return different from that registered in the state is rejected, without calling OpenAI", async () => {
    const r = await conectarLoginCodex({
      codigo: returnWithCustomer(stateWithCustomer("cliente-registrado"), "cliente-de-outra-conta"),
      codeVerifier: VERIFIER,
    });
    expect(r).toEqual({ ok: false, error: "registro_incompleto" });
    expect(switchValue).not.toHaveBeenCalled();
  });

  it("first registration without the client_id issued in the return is refused, without calling OpenAI", async () => {
    const r = await conectarLoginCodex({
      codigo: returnWithCustomer(stateWithCustomer(CLIENTE_DINAMICO_SIWC)),
      codeVerifier: VERIFIER,
    });
    expect(r).toEqual({ ok: false, error: "registro_incompleto" });
    expect(switchValue).not.toHaveBeenCalled();
  });

  it("reauthorization uses the client_id registered in state, not what the return brings", async () => {
    const r = await conectarLoginCodex({
      codigo: returnWithCustomer(stateWithCustomer("cliente-registrado")),
      codeVerifier: VERIFIER,
    });
    expect(r).toEqual({ ok: true });
    expect(switchValue.mock.calls[0]![0]).toMatchObject({ clientId: "cliente-registrado" });
    expect(jwtVerify.mock.calls[0]![2]).toMatchObject({ audience: "cliente-registrado" });
  });

  it("ChatGPT account other than the one the company already has connected is refused, and the connected one remains", async () => {
    vi.mocked(lerLoginCodex).mockResolvedValueOnce({
      ...tokensGood,
      client_id: "dynamic-client-test",
      subject: "conta-ja-ligada",
    });
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "conta_diferente" });
    expect(store).not.toHaveBeenCalled();
  });

  it("consent refused in OpenAI does not reach the exchange", async () => {
    const r = await conectarLoginCodex({
      codigo: `http://127.0.0.1:1455/auth/callback?error=access_denied&state=${encodeURIComponent(stateTo(ORG, PERSON))}`,
      codeVerifier: VERIFIER,
    });
    expect(r).toEqual({ ok: false, error: "consentimento_recusado" });
    expect(switchValue).not.toHaveBeenCalled();
  });
});

describe("connectLoginCodex burns the state nonce before switching", () => {
  it("the SAME return pasted again is rejected, without calling OpenAI a second time", async () => {
    const pasted = returnValue("code-bom", stateTo(ORG, PERSON));
    expect(await conectarLoginCodex({ codigo: pasted, codeVerifier: VERIFIER })).toEqual({ ok: true });
    expect(switchValue).toHaveBeenCalledTimes(1);

    const second = await conectarLoginCodex({ codigo: pasted, codeVerifier: VERIFIER });
    expect(second).toEqual({ ok: false, error: "estado_invalido" });
    expect(switchValue).toHaveBeenCalledTimes(1);
    expect(store).toHaveBeenCalledTimes(1);
  });

  it("the nonce is burned even when the switch fails: the second attempt with the same state refuses", async () => {
    switchValue.mockRejectedValueOnce(new Error("invalid_grant"));
    const pasted = returnValue("code-bom", stateTo(ORG, PERSON));
    expect(await conectarLoginCodex({ codigo: pasted, codeVerifier: VERIFIER })).toEqual({ ok: false, error: "troca_recusada" });
    expect(await conectarLoginCodex({ codigo: pasted, codeVerifier: VERIFIER })).toEqual({ ok: false, error: "estado_invalido" });
    expect(switchValue).toHaveBeenCalledTimes(1);
  });

  it("unable to record the nonce, refuses (closed failure) and does not change", async () => {
    failureDatabase.codigo = "08006";
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "banco" });
    expect(switchValue).not.toHaveBeenCalled();
  });
});

describe("tokens do not leave the action", () => {
  it("success does not return a token, and the audit does not return any token", async () => {
    switchValue.mockResolvedValueOnce(tokensGood);
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: true });
    expect(vi.mocked(audit)).toHaveBeenCalledTimes(1);
    const trace = JSON.stringify(vi.mocked(audit).mock.calls);
    for (const secret of ["at-segredo-de-acesso", "rt-segredo-de-renovacao", "signed-id-token", "code-bom", VERIFIER]) {
      expect(trace).not.toContain(secret);
    }
  });

  it("the failed exchange only returns the error code, never the message from the provider", async () => {
    switchValue.mockRejectedValueOnce(new Error("invalid_grant rt-segredo-de-renovacao"));
    const r = await conectarLoginCodex({ codigo: returnValue("code-bom", stateTo(ORG, PERSON)), codeVerifier: VERIFIER });
    expect(r).toEqual({ ok: false, error: "troca_recusada" });
    expect(JSON.stringify(r)).not.toContain("segredo");
  });
});

