import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.AI_CRED_AES_KEY = "iBc1Z2gYaAH4rEHs1dHQ2dvNQ6t4OfrdE1/Y6OSvtZY=";
});

import {
  JANELA_DA_TRAVA_MS,
  lerLoginCodexRenovandoSeProxima,
} from "@/lib/ai/credenciais/login-codex";
import type { TokensDoCodex } from "@/lib/ai/pontos/pkce-da-assinatura";
import { PROVEDOR_POR_ASSINATURA } from "@/lib/ai/pontos/provedores";
import {
  FRACAO_DA_VIDA_PARA_RENOVAR,
  precisaRenovar,
  proximaRenovacaoEm,
} from "@/lib/ai/pontos/renovacao-da-assinatura";
import { bufToBytea, byteaToBuffer, decryptKey, encryptKey } from "@/lib/crypto/aes_gcm";
import { fecharAvisoDaAssinatura } from "@/lib/ai/credenciais/aviso-da-assinatura";

import { FakeSupabase } from "./helpers/fake-ai-credentials";

vi.mock("@/lib/instalacao/modulos", async (orig) => ({
  ...((await orig()) as Record<string, unknown>),
  moduloLigado: vi.fn(async () => true),
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => {}) }));
vi.mock("@/lib/ai/provider-validators", () => ({ validateProviderKey: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/ai/credenciais/aviso-da-assinatura", () => ({
  fecharAvisoDaAssinatura: vi.fn(async () => "resolvido"),
}));

const ORG = "11111111-1111-4111-8111-111111111111";
const CRED = "22222222-2222-4222-8222-222222222222";
const ONE_HOUR = 60 * 60 * 1000;


function rowExpiringIn(ms: number) {
  const stored: TokensDoCodex = {
    access_token: "at-velho",
    refresh_token: "rt-velho",
    client_id: "siwc-client-test",
    scopes: ["chatgpt.tokens.use.direct"],
    expires_at: Date.now() + ms,
  };
  const c = encryptKey(JSON.stringify(stored));
  return {
    id: CRED,
    organization_id: ORG,
    provider: PROVEDOR_POR_ASSINATURA,
    is_active: true,
    validated_at: new Date().toISOString(),
    api_key_encrypted: bufToBytea(c.ciphertext),
    api_key_iv: bufToBytea(c.iv),
    api_key_tag: bufToBytea(c.tag),

    updated_at: new Date(Date.now() - JANELA_DA_TRAVA_MS - 5_000).toISOString(),
  };
}


function dublarSwitchOfToken() {
  const fetchDouble = vi.fn(async () =>
    new Response(
      JSON.stringify({
        access_token: "at-novo",
        refresh_token: "rt-novo",
        token_type: "Bearer",
        scope: "openid profile email offline_access chatgpt.tokens.use.direct",
        expires_in: ONE_HOUR / 1000,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    ),
  );
  globalThis.fetch = fetchDouble as never;
  return fetchDouble;
}


function passTrintaEFiveSeconds(fake: FakeSupabase) {
  fake.linha!.updated_at = new Date(Date.now() - JANELA_DA_TRAVA_MS - 5_000).toISOString();
}


function storedInRow(fake: FakeSupabase): Record<string, unknown> {
  const bruto = decryptKey({
    ciphertext: byteaToBuffer(fake.linha!.api_key_encrypted),
    iv: byteaToBuffer(fake.linha!.api_key_iv),
    tag: byteaToBuffer(fake.linha!.api_key_tag),
  });
  return JSON.parse(bruto) as Record<string, unknown>;
}

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the window frame, pure", () => {
  it("end of window = last slice of token life, with floor of 1 minute", () => {
    const now = 1_800_000_000_000;
    expect(FRACAO_DA_VIDA_PARA_RENOVAR).toBe(0.1);

    expect(proximaRenovacaoEm(now + ONE_HOUR, now)).toBe(now + 54 * 60 * 1000);

    expect(proximaRenovacaoEm(now + 30 * 24 * ONE_HOUR, now)).toBe(
      now + 27 * 24 * ONE_HOUR,
    );

    expect(proximaRenovacaoEm(now + 30_000, now)).toBeLessThanOrEqual(now);

    expect(proximaRenovacaoEm(null, now)).toBeNull();
  });

  it("needsRenewing requires TWO conditions: within the window AND expired milestone", () => {
    const now = 1_800_000_000_000;

    expect(
      precisaRenovar(
        { expires_at: now + ONE_HOUR, proxima_renovacao_em: now + 54 * 60 * 1000 },
        now,
      ),
    ).toBe(false);

    expect(
      precisaRenovar({ expires_at: now + 6 * 60 * 1000, proxima_renovacao_em: now - 1 }, now),
    ).toBe(true);

    expect(precisaRenovar({ expires_at: now + ONE_HOUR }, now)).toBe(true);
    expect(precisaRenovar({ expires_at: now + 30 * 24 * ONE_HOUR }, now)).toBe(false);
  });
});

describe("two turns in a row make ONE POST — the new token window is respected", () => {
  it("⭐ the next turn DOES NOT rotate again: the new token milestone is in the future", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowExpiringIn(ONE_HOUR);
    const fetchDouble = dublarSwitchOfToken();

    const first = await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });
    expect(first?.access_token).toBe("at-novo");
    expect(fetchDouble).toHaveBeenCalledTimes(1);


    passTrintaEFiveSeconds(fake);
    const second = await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });


    expect(
      fetchDouble,
      "rotacionou de novo com o token que o POST anterior acabou de gravar",
    ).toHaveBeenCalledTimes(1);
    expect(second?.access_token).toBe("at-novo");
  });

  it("⭐ the NEW token expires_at and the milestone are RECORDED into the credential", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowExpiringIn(ONE_HOUR);
    dublarSwitchOfToken();

    const before = Date.now();
    const returned = await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });
    const recorded = storedInRow(fake);

    expect(recorded.access_token).toBe("at-novo");
    expect(recorded.expires_at).toBe(returned?.expires_at);

    expect(Number(recorded.expires_at)).toBeGreaterThanOrEqual(before + ONE_HOUR - 5_000);

    expect(Number(recorded.proxima_renovacao_em)).toBe(
      proximaRenovacaoEm(Number(recorded.expires_at)),
    );
    expect(Number(recorded.proxima_renovacao_em)).toBeGreaterThan(Date.now());
  });

  it("when the new token window opens, the rotation happens again (not 'never again')", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowExpiringIn(ONE_HOUR);
    const fetchDouble = dublarSwitchOfToken();

    await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });
    expect(fetchDouble).toHaveBeenCalledTimes(1);

    const milestone = Number(storedInRow(fake).proxima_renovacao_em);
    passTrintaEFiveSeconds(fake);


    await lerLoginCodexRenovandoSeProxima({
      admin: fake as never,
      orgId: ORG,
      agora: milestone + 60_000,
    });
    expect(fetchDouble).toHaveBeenCalledTimes(2);
  });
});

describe("the renewal that works again closes the notice from the Central", () => {
  it("⭐ successful AUTO renewal closes company notice — no click", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowExpiringIn(ONE_HOUR);
    dublarSwitchOfToken();

    await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });



    expect(vi.mocked(fecharAvisoDaAssinatura)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fecharAvisoDaAssinatura).mock.calls[0]?.[1]).toBe(ORG);
  });

  it("renewal that fails DOES NOT close the notice", async () => {
    const fake = new FakeSupabase();
    fake.linha = rowExpiringIn(ONE_HOUR);
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as never;

    await lerLoginCodexRenovandoSeProxima({ admin: fake as never, orgId: ORG });

    expect(vi.mocked(fecharAvisoDaAssinatura)).not.toHaveBeenCalled();
  });
});
