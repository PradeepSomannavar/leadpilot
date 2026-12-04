import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAdminClient } from "./admin";
import { createClient as createClientDeServidor, createClientDeEntradaComGoogle } from "./server";

const V = vi.hoisted(() => ({
  PUBLICA: "https://abcxyz.supabase.co",
  INTERNA: "http://kong:8000",
  APP: "https://crm.exemplo.com",
}));

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: V.PUBLICA,
    SUPABASE_SERVER_URL: V.INTERNA,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key-de-teste",
    SUPABASE_SERVICE_ROLE_KEY: "service-role-de-teste",
    NEXT_PUBLIC_APP_URL: V.APP,
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({ getAll: () => [], set: () => {}, delete: () => {} }),
}));

const destinations: string[] = [];

const fetchFake = vi.fn(async (input: RequestInfo | URL) => {
  destinations.push(String(input));
  return {
    ok: true,
    status: 200,
    statusText: "OK",
    json: async () => ({ signedURL: "/object/sign/b/p.png?token=Tok3n" }),
  } as unknown as Response;
});

beforeEach(() => {
  destinations.length = 0;
  fetchFake.mockClear();
  vi.stubGlobal("fetch", fetchFake);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Configured SUPABASE_SERVER_URL keeps LINKS on the public origin", () => {
  it("createSignedUrl returns public URLs while requests use the internal path", async () => {
    const customer = await createClientDeServidor();

    const { data, error } = await customer.storage.from("b").createSignedUrl("p.png", 60);

    expect(error).toBeNull();
    expect(data?.signedUrl).toContain(V.PUBLICA);
    expect(data?.signedUrl).not.toContain("kong:8000");
    expect(destinations[0]).toContain(`${V.INTERNA}/storage/v1/object/sign/b/p.png`);
  });

  it("signInWithOAuth returns public data.url for Google login", async () => {
    const server = await createClientDeEntradaComGoogle();

    const { data, error } = await server.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${V.APP}/auth/callback`, skipBrowserRedirect: true },
    });

    expect(error).toBeNull();
    expect(data?.url).toContain(V.PUBLICA);
    expect(data?.url).toContain("/auth/v1/authorize");
    expect(data?.url).not.toContain("kong:8000");
  });

  it("The service-role admin client follows the same rule", async () => {
    const admin = createAdminClient();

    const { data, error } = await admin.storage.from("b").createSignedUrl("p.png", 60);

    expect(error).toBeNull();
    expect(data?.signedUrl).toContain(V.PUBLICA);
    expect(data?.signedUrl).not.toContain("kong:8000");
    expect(destinations.some((d) => d.startsWith(V.INTERNA))).toBe(true);
  });

  it("Control: an internally based SDK returns an internal link", async () => {
    const defect = createClient(V.INTERNA, "anon-key-de-teste");

    const { data } = await defect.storage.from("b").createSignedUrl("p.png", 60);

    expect(data?.signedUrl).toContain("kong:8000");
    expect(data?.signedUrl).not.toContain(V.PUBLICA);
  });

  it("proxy.ts uses the same redirecting fetch", () => {
    const source = readFileSync(join(__dirname, "..", "..", "proxy.ts"), "utf8");

    expect(source).toContain("fetchDoServidor(");
    expect(source).toContain(
      "urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)",
    );
    expect(source).toContain("env.NEXT_PUBLIC_SUPABASE_URL,");
  });
});
