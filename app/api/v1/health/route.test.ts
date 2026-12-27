import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const LEAKED_HOST = "servico-interno.vps-do-cliente.com";
const SECRET = "segredo-interno-de-teste-com-tamanho-suficiente";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: "https://projeto-do-cliente.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
    UPSTASH_REDIS_REST_URL: "servico-interno.vps-do-cliente.com",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    INTERNAL_CRON_SECRET: "segredo-interno-de-teste-com-tamanho-suficiente",
    INTERNAL_SECRET: "",
  },
}));

function makeRequest(query = "", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`https://crm.exemplo.com.br/api/v1/health${query}`, { headers });
}

describe("GET /api/v1/health — the internal address requires the secret", () => {
  beforeEach(() => vi.resetModules());

  it("does not expose the host in an anonymous response, even through error", async () => {
    const { GET } = await import("./route");
    const body = JSON.stringify(await (await GET(makeRequest())).json());

    // Assert on the ENTIRE BODY, not one field: this fails if the address is
    // ever exposed somewhere else in the response.
    expect(body).not.toContain(LEAKED_HOST);
    expect(body).not.toContain("Failed to parse URL");
  });

  it("keeps the diagnosis useful by still returning the reason", async () => {
    const { GET } = await import("./route");
    const { data } = await (await GET(makeRequest())).json();

    expect(data.checks.redis.reason).toBeTruthy();
    expect(data.checks.redis.status).toBe("down");
  });

  it("returns the original text to callers with the internal secret", async () => {
    const { GET } = await import("./route");
    const req = makeRequest("?verbose=1", { authorization: `Bearer ${SECRET}` });
    const body = JSON.stringify(await (await GET(req)).json());

    expect(body).toContain(LEAKED_HOST);
  });
});

describe("GET /api/v1/health — Supabase project unavailability", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("522 yields projeto_indisponivel, not tempo_esgotado", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("", { status: 522 })));
    const { GET } = await import("./route");
    const { NextRequest } = await import("next/server");
    const { data } = await (await GET(new NextRequest("https://crm.exemplo.com.br/api/v1/health"))).json();
    expect(data.checks.supabase.status).toBe("down");
    expect(data.checks.supabase.reason).toBe("projeto_indisponivel");
  });

  it("PGRST002 in the body yields projeto_indisponivel", async () => {
    vi.stubGlobal("fetch", () =>
      Promise.resolve(
        new Response(JSON.stringify({ code: "PGRST002", message: "Could not query the database for the schema cache. Retrying." }), {
          status: 503,
        }),
      ),
    );
    const { GET } = await import("./route");
    const { NextRequest } = await import("next/server");
    const { data } = await (await GET(new NextRequest("https://crm.exemplo.com.br/api/v1/health"))).json();
    expect(data.checks.supabase.status).toBe("down");
    expect(data.checks.supabase.reason).toBe("projeto_indisponivel");
  });

  it("a plain timeout still yields tempo_esgotado", async () => {
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const { GET } = await import("./route");
    const { NextRequest } = await import("next/server");
    const { data } = await (await GET(new NextRequest("https://crm.exemplo.com.br/api/v1/health"))).json();
    expect(data.checks.supabase.status).toBe("down");
    expect(data.checks.supabase.reason).toBe("tempo_esgotado");
  });
});

describe("GET /api/v1/health — a truncated body does not become a timeout", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  function truncatedBody() {
    return new ReadableStream({
      start(c) {
        c.error(Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }));
      },
    });
  }

  async function checkWithResponse(res: () => Response) {
    vi.stubGlobal("fetch", () => Promise.resolve(res()));
    const { GET } = await import("./route");
    const { NextRequest } = await import("next/server");
    const { data } = await (await GET(new NextRequest("https://crm.exemplo.com.br/api/v1/health"))).json();
    return data.checks.supabase;
  }

  it("200 with a truncated body still reports why the response failed validation", async () => {
    const supabase = await checkWithResponse(() => new Response(truncatedBody(), { status: 200 }));
    expect(supabase.status).toBe("down");
    expect(supabase.reason).toBe("host_inalcancavel");
  });

  it("500 with a truncated body still reports the status that arrived", async () => {
    const supabase = await checkWithResponse(() => new Response(truncatedBody(), { status: 500 }));
    expect(supabase.status).toBe("down");
    expect(supabase.reason).toBe("resposta_inesperada");
  });
});
