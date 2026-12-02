import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SECRET = "um-segredo-de-instalacao-bem-comprido";
const ORG = randomUUID();
const USER = randomUUID();
const SESSION = randomUUID();
const CALLBACK = "/api/v1/plataformas-de-anuncio/google/callback";

const fake = vi.hoisted(() => ({
  env: { INTERNAL_SECRET: "um-segredo-de-instalacao-bem-comprido", NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
  nonces: new Set<string>(),
  trocas: 0,
  suporteLibera: true,
  chamadasDeSuporte: [] as unknown[][],
  erros: [] as string[],
}));

vi.mock("@/lib/env", () => ({ env: fake.env }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { error: (msg: string) => fake.erros.push(msg), warn: vi.fn(), info: vi.fn() },
}));
vi.mock("@/lib/impersonate/support", () => ({
  requireSupportWrite: async () => null,
  authenticatedSessionId: async () => SESSION,
  supportCallbackWriteAllowed: async (...args: unknown[]) => {
    fake.chamadasDeSuporte.push(args);
    return fake.suporteLibera;
  },
}));
vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({ ok: true, user: { id: USER, email: "a@exemplo.com" }, org: { orgId: ORG } }),
}));
vi.mock("@/lib/webhooks/secrets", () => ({ encryptWebhookSecret: async () => "cifrado" }));
vi.mock("@/lib/plataformas-de-anuncio/google/config", () => ({
  CAMINHO_DO_CALLBACK: "/api/v1/plataformas-de-anuncio/google/callback",
  configuracaoDoGoogleAds: () => ({ clientId: "id", clientSecret: "s", redirectUri: "http://localhost:3000/cb" }),
}));
vi.mock("@/lib/plataformas-de-anuncio/google/oauth", () => ({
  montarUrlDeConsentimento: (app: unknown, { state }: { state: string }) =>
    `https://consentimento.exemplo/o?state=${encodeURIComponent(state)}`,
}));
vi.mock("@/lib/plataformas-de-anuncio/google/token", () => ({
  trocarCodigoPorToken: async () => {
    fake.trocas += 1;
    return { ok: true, token: { refresh_token: "r" } };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => ({
      insert: async (row: { nonce: string }) => {
        if (table !== "calendar_oauth_nonces") return { error: null };
        if (fake.nonces.has(row.nonce)) return { error: { code: "23505", message: "duplicate key" } };
        fake.nonces.add(row.nonce);
        return { error: null };
      },
      upsert: async () => ({ error: null }),
    }),
  }),
}));

beforeEach(() => {
  fake.env.INTERNAL_SECRET = SECRET;
  fake.nonces.clear();
  fake.trocas = 0;
  fake.suporteLibera = true;
  fake.chamadasDeSuporte = [];
  fake.erros = [];
});


async function start(): Promise<{ state: string; cookie: string }> {
  const { GET } = await import("@/app/api/v1/plataformas-de-anuncio/google/connect/route");
  const answer = await GET(new NextRequest("http://localhost/api/v1/plataformas-de-anuncio/google/connect"));
  const state = new URL(answer.headers.get("location")!).searchParams.get("state")!;
  const recorded = answer.cookies.get("crm_oauth_bind");
  expect(recorded, "o connect não gravou o cookie de vínculo").toBeDefined();
  expect(recorded!.path).toBe(CALLBACK);
  expect(recorded!.httpOnly).toBe(true);
  expect(recorded!.sameSite).toBe("lax");
  return { state, cookie: `crm_oauth_bind=${recorded!.value}` };
}

async function returnValue(state: string, cookie?: string) {
  const { GET } = await import("@/app/api/v1/plataformas-de-anuncio/google/callback/route");
  const answer = await GET(
    new NextRequest(`http://localhost${CALLBACK}?code=c&state=${encodeURIComponent(state)}`, {
      headers: cookie ? { cookie } : {},
    }),
  );
  const destination = new URL(answer.headers.get("location")!);
  return { ok: destination.searchParams.get("ok"), erro: destination.searchParams.get("erro") };
}

describe("the return of the advertising connection checks who started it", () => {
  it("control: the same browser comes back and the connection is recorded", async () => {
    const { state, cookie } = await start();
    expect(await returnValue(state, cookie)).toEqual({ ok: "1", erro: null });
    expect(fake.trocas).toBe(1);
  });

  it("without the cookie from who started it: refuse without burning the nonce or changing the code", async () => {
    const { state } = await start();
    expect((await returnValue(state)).erro).toBe("estado_invalido");
    expect(fake.trocas).toBe(0);
    expect(fake.nonces.size, "a recusa veio depois da queima do nonce").toBe(0);
  });

  it("with the OTHER start cookie: refuse", async () => {
    const first = await start();
    const second = await start();
    expect((await returnValue(first.state, second.cookie)).erro).toBe("estado_invalido");
    expect(fake.trocas).toBe(0);
  });

  it("applies the support session rule with whom and what session you started with", async () => {
    const { state, cookie } = await start();
    fake.suporteLibera = false;
    expect((await returnValue(state, cookie)).erro).toBe("estado_invalido");
    expect(fake.trocas).toBe(0);
    expect(fake.nonces.size).toBe(0);
    expect(fake.chamadasDeSuporte).toEqual([[ORG, USER, SESSION]]);
  });

  it("short secret: returns to the screen with invalid_status and records it in the log, without 500", async () => {
    const { state, cookie } = await start();
    fake.env.INTERNAL_SECRET = "curto";
    expect((await returnValue(state, cookie)).erro).toBe("estado_invalido");
    expect(fake.trocas).toBe(0);
    expect(fake.erros.some((m) => m.includes("state não verificável"))).toBe(true);
  });
});
