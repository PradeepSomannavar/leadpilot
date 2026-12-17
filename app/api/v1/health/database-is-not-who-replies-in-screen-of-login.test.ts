import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const PROJECT_URL = "https://projeto-do-cliente.supabase.co";
const LOGIN_PAGE = "https://crm.exemplo.com.br/login";
const SECRET = "segredo-interno-de-teste-com-tamanho-suficiente";
/** The `content-type` served by the login page, never by PostgREST. */
const LOGIN_PAGE_HTML = "<!DOCTYPE html><html><body>Entrar</body></html>";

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

function makeRequest(query = "", authenticated = false): NextRequest {
  return new NextRequest(`https://crm.exemplo.com.br/api/v1/health${query}`, {
    headers: authenticated ? { authorization: `Bearer ${SECRET}` } : {},
  });
}

function fetchSpy(databaseResponse: () => Response): Parameters<typeof fetch>[] {
  const calls: Parameters<typeof fetch>[] = [];
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
    calls.push(args);
    const target = typeof args[0] === "string" ? args[0] : String(args[0]);
    if (!target.startsWith(PROJECT_URL)) {
      return Promise.resolve(
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      );
    }
    const response = databaseResponse();
    const isRedirect = response.status >= 300 && response.status < 400;
    if (isRedirect && args[1]?.redirect !== "manual") {
      return Promise.resolve(
        new Response(LOGIN_PAGE_HTML, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
    return Promise.resolve(response);
  });
  return calls;
}

/** Headers sent with the Supabase ping, or null if no ping was sent. */
function databasePingHeaders(calls: Parameters<typeof fetch>[]): Headers | null {
  for (const [input, init] of calls) {
    const target = typeof input === "string" ? input : String(input);
    if (target.startsWith(PROJECT_URL)) return new Headers(init?.headers);
  }
  return null;
}

/** The `init` used for the Supabase ping, or null if no ping was sent. */
function databasePingOptions(calls: Parameters<typeof fetch>[]): RequestInit | null {
  for (const [input, init] of calls) {
    const target = typeof input === "string" ? input : String(input);
    if (target.startsWith(PROJECT_URL)) return init ?? {};
  }
  return null;
}

/** The body of `GET /health`, with HTTP `status` and `data` unpacked. */
async function queryHealth(query = "", authenticated = false) {
  const { GET } = await import("./route");
  const response = await GET(makeRequest(query, authenticated));
  const body = await response.json();
  return { http: response.status, data: body.data as {
    status: string;
    checks: { supabase: { status: string; error?: string; reason?: string } };
  } };
}

describe("GET /api/v1/health — only PostgREST counts as the database", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("does not follow redirects: the database ping uses manual redirect mode", async () => {
    const calls = fetchSpy(
      () => new Response(null, { status: 307, headers: { location: LOGIN_PAGE } }),
    );

    await queryHealth();

    const options = databasePingOptions(calls);
    expect(options, "o ping do Supabase não chegou a sair").not.toBeNull();
    expect(options?.redirect).toBe("manual");
    // The rest of the ping must not regress: the schema is still sent.
    expect(databasePingHeaders(calls)?.get("Accept-Profile")).toBe("public");
  });

  it("a 307 to the login page yields down, unhealthy, and HTTP 503", async () => {
    fetchSpy(() => new Response(null, { status: 307, headers: { location: LOGIN_PAGE } }));

    const { http, data } = await queryHealth();

    // The verdict the external monitor reads without any secret.
    expect(data.checks.supabase.status).toBe("down");
    expect(data.status).toBe("unhealthy");
    expect(http).toBe(503);
  });

  it("includes the Location destination in the details and redacts it without the secret", async () => {
    fetchSpy(() => new Response(null, { status: 307, headers: { location: LOGIN_PAGE } }));

    const anonymous = await queryHealth();
    const withSecret = await queryHealth("?verbose=1", true);

    // Operators need to know WHERE the redirect sent us: that identifies the proxy
    // that responded instead of PostgREST.
    expect(withSecret.data.checks.supabase.error).toContain(LOGIN_PAGE);
    expect(withSecret.data.checks.supabase.reason).toBe("resposta_inesperada");
    // The route is public: anonymous callers do not get the address. They do
    // get the verdict, as the preceding test proves.
    expect(anonymous.data.checks.supabase.error).not.toContain(LOGIN_PAGE);
    expect(anonymous.data.checks.supabase.status).toBe("down");
  });

  it("a 200 with content-type text/html does NOT count as a healthy database", async () => {
    // The login page's `200`: before the fix, this body was reported as `ok`.
    fetchSpy(
      () =>
        new Response(LOGIN_PAGE_HTML, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );

    const { http, data } = await queryHealth();

    expect(data.checks.supabase.status).toBe("down");
    expect(data.status).toBe("unhealthy");
    expect(http).toBe(503);
  });

  it("a 200 with an HTML body and no content-type also does not count", async () => {
    fetchSpy(() => new Response(LOGIN_PAGE_HTML, { status: 200 }));

    const { data } = await queryHealth();

    expect(data.checks.supabase.status).toBe("down");
  });

  it.each([
    ["com content-type de JSON", "application/json"],
    ["sem content-type nenhum (o carimbo do `fetch` do Node é text/plain)", undefined],
  ])("a 200 with PostgREST JSON still counts as ok %s", async (_name, contentType) => {
    fetchSpy(
      () =>
        new Response("[]", {
          status: 200,
          ...(contentType ? { headers: { "content-type": contentType } } : {}),
        }),
    );

    const { http, data } = await queryHealth();

    expect(data.checks.supabase.status).toBe("ok");
    expect(http).toBe(200);
  });

  it.each([401, 403])("a real Supabase %i still counts as ok", async (status) => {
    fetchSpy(() => new Response("", { status }));

    const { data } = await queryHealth();

    // We reached PostgREST and anon RLS denied us: the database is up.
    // Reporting `down` here would be the false alarm these tests prevent.
    expect(data.checks.supabase.status).toBe("ok");
  });
});
