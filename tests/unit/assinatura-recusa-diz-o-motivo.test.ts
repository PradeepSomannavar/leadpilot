import { beforeEach, describe, expect, it, vi } from "vitest";



vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import {
  lerLoginCodexRenovandoSeProxima,
  renovarComTravaDeBanco,
} from "@/lib/ai/credenciais/login-codex";
import { ErroDeToken, type TokensDoCodex } from "@/lib/ai/pontos/pkce-da-assinatura";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import { detalheDaRecusaDeRenovacao } from "@/lib/ai/pontos/renovacao-da-assinatura";
import { bufToBytea, encryptKey } from "@/lib/crypto/aes_gcm";
import { logger } from "@/lib/logger";

import { FakeSupabase } from "./helpers/fake-ai-credentials";

const state = vi.hoisted(() => ({ modulo: true }));

vi.mock("@/lib/instalacao/modulos", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  moduloLigado: vi.fn(async () => state.modulo),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/provider-validators", () => ({ validateProviderKey: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CRED = "22222222-2222-4222-8222-222222222222";
const USER = "33333333-3333-4333-8333-333333333333";

const tokens: TokensDoCodex = {
  access_token: "at-1234567890",
  refresh_token: "rt-9876543210",
  client_id: "siwc-client-test",
  scopes: ["chatgpt.tokens.use.direct"],
  expires_at: null,
};


function rowEncrypted(extra: Record<string, unknown> = {}) {
  const c = encryptKey(JSON.stringify(tokens));
  return {
    id: CRED,
    organization_id: ORG,
    provider: PROVEDOR_POR_ASSINATURA,
    label: "ChatGPT subscription",
    is_active: true,
    validated_at: new Date().toISOString(),
    validation_error: null as string | null,
    api_key_encrypted: bufToBytea(c.ciphertext),
    api_key_iv: bufToBytea(c.iv),
    api_key_tag: bufToBytea(c.tag),
    updated_at: new Date(Date.now() - 60_000).toISOString(),
    ...extra,
  };
}

function admin() {
  return new FakeSupabase();
}


function thatFailure(error: unknown) {
  return async (): Promise<TokensDoCodex> => {
    throw error;
  };
}

beforeEach(() => {
  state.modulo = true;
  vi.mocked(logger.warn).mockClear();
  vi.mocked(logger.error).mockClear();
});

describe("the reason for refusal comes with a name, not as 'failure'", () => {
  it("⭐ refresh_token_revoked returns in `motivoDetalhe` and is recorded in validation_error", async () => {
    const fake = admin();
    fake.linha = rowEncrypted();

    const r = await renovarComTravaDeBanco({
      admin: fake as never,
      orgId: ORG,
      credentialId: CRED,
      userId: null,
      renovar: thatFailure(new ErroDeToken("refresh_token_revoked", 400)),
    });

    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.motivo).toBe("falha");


    expect(r.motivoDetalhe).toBe("refresh_token_revoked");
    expect(String(fake.linha!.validation_error)).toContain("refresh_token_revoked");
  });

  it("invalid_grant, timeout and fetch failed get DIFFERENT labels from each other", async () => {
    const cases: Array<{ erro: unknown; esperado: string }> = [
      { erro: new Error("invalid_grant"), esperado: "invalid_grant" },
      {
        erro: Object.assign(new Error("The operation was aborted due to timeout"), {
          name: "TimeoutError",
        }),
        esperado: "timeout",
      },
      { erro: new TypeError("fetch failed"), esperado: "fetch_failed" },
      { erro: new Error("Provided authentication token is expired"), esperado: "token_expired" },
    ];

    for (const caseValue of cases) {
      const fake = admin();
      fake.linha = rowEncrypted();
      const r = await renovarComTravaDeBanco({
        admin: fake as never,
        orgId: ORG,
        credentialId: CRED,
        userId: null,
        renovar: thatFailure(caseValue.erro),
      });
      expect(r.ok, `caso ${caseValue.esperado}`).toBe(false);
      if (r.ok) continue;
      expect(r.motivoDetalhe, `caso ${caseValue.esperado}`).toBe(caseValue.esperado);
    }
  });

  it("and the translation is pure: the same error classified without any bank", () => {
    expect(detalheDaRecusaDeRenovacao(new ErroDeToken("refresh_token_revoked", 400))).toBe(
      "refresh_token_revoked",
    );
    expect(detalheDaRecusaDeRenovacao(new ErroDeToken("rede", null))).toBe("fetch_failed");
    expect(detalheDaRecusaDeRenovacao(new ErroDeToken("recusado", 400))).toBe("recusado");
    expect(detalheDaRecusaDeRenovacao(new Error("coisa estranha"))).toBe("desconhecido");
  });
});

describe("neither the log nor the field carries a token", () => {
  it("⭐ the refusal log has organization and label — never access/refresh/Bearer", async () => {
    const fake = admin();
    fake.linha = rowEncrypted();

    await renovarComTravaDeBanco({
      admin: fake as never,
      orgId: ORG,
      credentialId: CRED,
      userId: USER,

      renovar: thatFailure(
        new ErroDeToken(
          "refresh_token_revoked",
          400,
          `invalid_grant: refresh_token rt-9876543210 revogado (Bearer at-1234567890)`,
        ),
      ),
    });

    const records = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(records).toContain("refresh_token_revoked");
    expect(records).toContain(ORG);
    expect(records).not.toContain("rt-9876543210");
    expect(records).not.toContain("at-1234567890");
    expect(records).not.toContain("Bearer");


    const recorded = String(fake.linha!.validation_error);
    expect(recorded).toContain("refresh_token_revoked");
    expect(recorded).not.toContain("rt-9876543210");
    expect(recorded).not.toContain("at-1234567890");
  });
});

describe("the AUTOMATIC path records the same reason (it is the one that ran 500 times)", () => {
  it("⭐ readLoginCodexRenovandoSeProxima logs the reason for refusal", async () => {
    const fake = admin();
    fake.linha = rowEncrypted({

      ...(() => {
        const c = encryptKey(
          JSON.stringify({ ...tokens, expires_at: Date.now() + 60 * 60 * 1000 }),
        );
        return {
          api_key_encrypted: bufToBytea(c.ciphertext),
          api_key_iv: bufToBytea(c.iv),
          api_key_tag: bufToBytea(c.tag),
        };
      })(),
    });


    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as never;
    try {
      const returned = await lerLoginCodexRenovandoSeProxima({
        admin: fake as never,
        orgId: ORG,
      });

      expect(returned?.access_token).toBe("at-1234567890");
    } finally {
      globalThis.fetch = fetchOriginal;
    }

    const reasons = vi
      .mocked(logger.warn)
      .mock.calls.map(([, context]) => JSON.stringify(context ?? {}));
    expect(reasons.some((m) => m.includes("fetch_failed"))).toBe(true);
    expect(reasons.some((m) => m.includes(ORG))).toBe(true);
  });
});
