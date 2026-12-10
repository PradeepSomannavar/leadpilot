import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const PROJECT_URL = "https://projeto-do-cliente.supabase.co";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: PROJECT_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "chave-anon-de-teste",
    SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
    UPSTASH_REDIS_REST_URL: "https://redis-de-teste.exemplo",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    INTERNAL_CRON_SECRET: "segredo-interno-de-teste-com-tamanho-suficiente",
    INTERNAL_SECRET: "",
  },
}));

function makeRequest(): NextRequest {
  return new NextRequest("https://crm.exemplo.com.br/api/v1/health");
}

/** Headers sent with the Supabase ping, or null if no ping was sent. */
function databasePingHeaders(calls: Parameters<typeof fetch>[]): Headers | null {
  for (const [input, init] of calls) {
    const target = typeof input === "string" ? input : String(input);
    if (target.startsWith(PROJECT_URL)) return new Headers(init?.headers);
  }
  return null;
}

describe("GET /api/v1/health — the database ping declares its schema", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("sends Accept-Profile: public, the same schema the app's supabase-js uses", async () => {
    const calls: Parameters<typeof fetch>[] = [];
    vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
      calls.push(args);
      return Promise.resolve(new Response("[]", { status: 200 }));
    });

    const { GET } = await import("./route");
    await GET(makeRequest());

    const headers = databasePingHeaders(calls);
    expect(headers, "o ping do Supabase não chegou a sair").not.toBeNull();
    // Without that header PostgREST uses the PROJECT's default schema, which
    // the CRM does not choose. This assertion fails if the header is missing.
    expect(headers?.get("Accept-Profile")).toBe("public");
  });

  it("does not report the database down when the project has a different default schema", async () => {
    // The exact 404 from a project with a different schema first. Before the
    // fix, THIS body came back even as the rest of the app worked.
    vi.stubGlobal("fetch", (input: string | URL | Request, init?: RequestInit) => {
      const target = typeof input === "string" ? input : String(input);
      if (!target.startsWith(PROJECT_URL)) {
        return Promise.resolve(new Response("{}", { status: 200 }));
      }
      const requestedPublic = new Headers(init?.headers).get("Accept-Profile") === "public";
      return Promise.resolve(
        requestedPublic
          ? new Response("[]", { status: 200 })
          : new Response(
              JSON.stringify({
                code: "PGRST205",
                message: "Could not find the table 'outro.organizations' in the schema cache",
              }),
              { status: 404 },
            ),
      );
    });

    const { GET } = await import("./route");
    const { data } = await (await GET(makeRequest())).json();

    expect(data.checks.supabase.status).toBe("ok");
  });
});
