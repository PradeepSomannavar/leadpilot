import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "um-segredo-de-instalacao-bem-comprido";

const fake = vi.hoisted(() => ({
  nonces: new Set<string>(),
  trocasAds: 0,
  trocasNuvemshop: 0,
}));

vi.mock("@/lib/env", () => ({
  env: { INTERNAL_SECRET: "um-segredo-de-instalacao-bem-comprido", NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
}));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/impersonate/support", () => ({ supportCallbackWriteAllowed: async () => true }));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: async () => "cifrado" }));
vi.mock("@/lib/plataformas-de-anuncio/google/config", () => ({
  CAMINHO_DO_CALLBACK: "/api/v1/plataformas-de-anuncio/google/callback",
  configuracaoDoGoogleAds: () => ({ clientId: "id", clientSecret: "s", redirectUri: "http://localhost:3000/cb" }),
}));
vi.mock("@/lib/plataformas-de-anuncio/google/token", () => ({
  trocarCodigoPorToken: async () => {
    fake.trocasAds += 1;
    return { ok: true, token: { refresh_token: "r" } };
  },
}));
vi.mock("@/lib/nuvemshop/config", () => ({
  getConfig: () => ({ clientSecret: "local" }),
  SUBSCRIBED_EVENTS: [],
  eventToSlug: () => "x",
}));
vi.mock("@/lib/nuvemshop/oauth", () => ({
  exchangeCodeForToken: async () => {
    fake.trocasNuvemshop += 1;
    return { ok: true, accessToken: "local", storeId: "12345", scope: "read_orders" };
  },
}));
vi.mock("@/lib/nuvemshop/api-client", () => ({ NuvemshopApiClient: class {} }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => ({ data: "\\x00", error: null }),
    from: (table: string) => ({
      insert: async (row: { nonce: string }) => {
        if (table !== "calendar_oauth_nonces") return { error: null };
        if (fake.nonces.has(row.nonce)) return { error: { code: "23505", message: "duplicate key" } };
        fake.nonces.add(row.nonce);
        return { error: null };
      },
      upsert: () => {
        const result = { data: { id: randomUUID() }, error: null };
        return Object.assign(Promise.resolve(result), { select: () => ({ single: async () => result }) });
      },
      update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
    }),
  }),
}));

beforeEach(() => {
  fake.nonces.clear();
  fake.trocasAds = 0;
  fake.trocasNuvemshop = 0;
});

describe("OAuth return is worth once", () => {
  it("Google Ads: the same state in the second round is rejected without changing code", async () => {
    const { emitirEstado: issueStateLocal } = await import("@/lib/plataformas-de-anuncio/google/estado");
    const { GET } = await import("@/app/api/v1/plataformas-de-anuncio/google/callback/route");
    const { assinarVinculo: signBond, NOME_DO_VINCULO: NAME_DO_BOND } = await import("@/lib/agenda/google/vinculo");
    const nonce = randomUUID().replace(/-/g, "");
    const state = issueStateLocal(
      { organizationId: randomUUID(), userId: randomUUID() },
      { segredo: SECRET, agora: new Date(), nonce },
    );

    const order = () =>
      new NextRequest(`http://localhost/api/v1/plataformas-de-anuncio/google/callback?code=c&state=${encodeURIComponent(state)}`, {
        headers: { cookie: `${NAME_DO_BOND}=${signBond(nonce, SECRET)}` },
      });

    const first = await GET(order());
    expect(new URL(first.headers.get("location")!).searchParams.get("ok")).toBe("1");

    const second = await GET(order());
    expect(new URL(second.headers.get("location")!).searchParams.get("erro")).toBe("estado_invalido");
    expect(fake.trocasAds, "a segunda volta não pode chegar à troca do código").toBe(1);
  });

  it("Nuvemshop: the same state in the second round is rejected without changing code", async () => {
    const { issueState } = await import("@/lib/nuvemshop/state");
    const { GET } = await import("@/app/api/v1/integrations/nuvemshop/callback/route");
    const state = issueState(randomUUID(), { userId: randomUUID(), authSessionId: randomUUID() });
    const order = () =>
      new NextRequest(`http://localhost/api/v1/integrations/nuvemshop/callback?code=c&state=${encodeURIComponent(state)}`);

    const first = await GET(order());
    expect(first.headers.get("location")).not.toContain("error=");

    const second = await GET(order());
    expect(second.headers.get("location")).toContain("error=invalid_state");
    expect(fake.trocasNuvemshop, "a segunda volta não pode chegar à troca do código").toBe(1);
  });
});
