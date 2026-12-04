// @vitest-environment node
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Ssr from "@supabase/ssr";

import type * as McpClient from "@/lib/agent-engine/edge/crm/mcp-client";

import {
  __resetAvisoDaUrlDoServidor,
  urlDoSupabaseNoServidor,
} from "@/lib/supabase/url-do-servidor";

const PUBLIC = "https://abcxyz.supabase.co";
const PRIVADA = "http://kong:8000";


function mockDoEnv(over: Record<string, string | undefined>) {
  return {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: PUBLIC,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-de-teste",
      SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
      NEXT_PUBLIC_APP_URL: "https://crm.exemplo.com.br",
      SUPABASE_SERVER_URL: "",
      ...over,
    },
  };
}

beforeEach(() => {
  vi.resetModules();
  __resetAvisoDaUrlDoServidor();
});

const MOCKADOS = [
  "next/headers",
  "@/lib/env",
  "@supabase/ssr",
  "@/lib/agent-engine/env",
  "@/lib/agent-engine/edge/crm/mcp-client",
];

afterEach(() => {
  for (const mod of MOCKADOS) vi.doUnmock(mod);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});



describe("urlDoSupabaseNoServidor — AUSENTE returns the public URL, as before", () => {
  it('empty (what the .env of every installation generates) returns the public', () => {
    expect(urlDoSupabaseNoServidor("", PUBLIC)).toBe(PUBLIC);
  });

  it("undefined returns public — partial mock of `env` in tests", () => {
    expect(urlDoSupabaseNoServidor(undefined, PUBLIC)).toBe(PUBLIC);
  });

  it("only spaces are missing: it is `.env` written by hand with excess", () => {
    expect(urlDoSupabaseNoServidor("   ", PUBLIC)).toBe(PUBLIC);
  });


  it("the app's schema publishes the variable as an optional string (never mandatory)", async () => {
    const { env } = await import("@/lib/env");
    expect(env.SUPABASE_SERVER_URL).toBe("http://host.docker.internal:54321");
  });
});



describe("urlDoSupabaseNoServidor — PRESENT points the server to the new URL", () => {
  it("present: returns the server URL, not the public one", () => {
    expect(urlDoSupabaseNoServidor(PRIVADA, PUBLIC)).toBe(PRIVADA);
  });

  it("present: the server client asks for the server URL and remains public", async () => {
    vi.doMock("next/headers", () => ({
      cookies: async () => ({ getAll: () => [], set: () => {} }),
    }));
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entry: string | URL | Request) => {
      alvos.push(String(entry));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { createClient } = await import("@/lib/supabase/server");
    const client = await createClient();



    expect((client as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PUBLIC);


    await client.storage.from("b").createSignedUrl("p.png", 60);
    expect(alvos[0]).toBe(`${PRIVADA}/storage/v1/object/sign/b/p.png`);
  });

  it("present: the admin client asks for the server URL and remains public", async () => {
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entry: string | URL | Request) => {
      alvos.push(String(entry));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { createAdminClient } = await import("@/lib/supabase/admin");
    const client = createAdminClient();

    expect((client as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PUBLIC);
    await client.storage.from("b").createSignedUrl("p.png", 60);
    expect(alvos[0]).toBe(`${PRIVADA}/storage/v1/object/sign/b/p.png`);
  });

  it("present: proxy validates the session against the server URL", async () => {
    const vistas: string[] = [];
    const desvios: ((entry: string) => Promise<Response>)[] = [];
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));
    vi.doMock("@supabase/ssr", async () => {
      const real = await vi.importActual<typeof Ssr>("@supabase/ssr");
      return {
        ...real,
        createServerClient: (url: string, key: string, opts: unknown) => {
          vistas.push(url);
          const options = opts as { global?: { fetch?: (entry: string) => Promise<Response> } };
          if (options.global?.fetch) desvios.push(options.global.fetch);
          return {
            auth: {
              getUser: async () => ({ data: { user: { id: "u1" } } }),
            },
            rpc: async () => ({ data: true }),
          };
        },
      };
    });

    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    await proxy(new NextRequest("https://crm.exemplo.com.br/app"));

    expect(vistas).toEqual([PUBLIC]);

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entry: string | URL | Request) => {
      alvos.push(String(entry));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    const desviar = desvios[0] as (entry: string) => Promise<Response>;
    await desviar(`${PUBLIC}/auth/v1/user`);
    expect(alvos).toEqual([`${PRIVADA}/auth/v1/user`]);
  });

  it("present: health check asks for server address", async () => {
    const alvos: string[] = [];
    vi.doMock("@/lib/env", () =>
      mockDoEnv({
        SUPABASE_SERVER_URL: PRIVADA,
        UPSTASH_REDIS_REST_URL: "https://redis-de-teste.exemplo",
        UPSTASH_REDIS_REST_TOKEN: "token",
        INTERNAL_SECRET: "segredo-de-teste-com-tamanho-suficiente-1234",
      }),
    );
    vi.stubGlobal("fetch", (entry: string | URL | Request) => {
      alvos.push(String(typeof entry === "string" ? entry : (entry as Request).url ?? entry));
      return Promise.resolve(new Response("[]", { status: 200 }));
    });

    const { GET } = await import("@/app/api/v1/health/route");
    await GET(new (await import("next/server")).NextRequest("https://crm.exemplo.com.br/api/v1/health"));

    expect(alvos.some((a) => a.startsWith(`${PRIVADA}/rest/v1`))).toBe(true);
    expect(alvos.some((a) => a.startsWith(`${PUBLIC}/rest/v1`))).toBe(false);
  });

  it("present: the agent worker mounts the client via the server URL", async () => {
    const vistas: string[] = [];
    vi.doMock("@/lib/agent-engine/env", () => ({
      loadEnv: () => ({
        NEXT_PUBLIC_SUPABASE_URL: PUBLIC,
        SUPABASE_SERVER_URL: PRIVADA,
        SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
        INTERNAL_AGENT_RUN_STUB: "true",
      }),
    }));
    vi.doMock("@/lib/agent-engine/edge/crm/mcp-client", async () => {
      const real = await vi.importActual<typeof McpClient>("@/lib/agent-engine/edge/crm/mcp-client");
      return {
        ...real,
        crmEdgeConfigFromEnv: (e: { SUPABASE_URL: string; SUPABASE_SERVICE_ROLE_KEY: string }) => {
          vistas.push(e.SUPABASE_URL);
          return real.crmEdgeConfigFromEnv(e);
        },
      };
    });

    const { requestTurnDeps } = await import("@/lib/agent-engine/agent/request-deps");
    const deps = requestTurnDeps();
    expect(vistas).toEqual([PRIVADA]);

    expect((deps.crmCfg.supabase as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PRIVADA);
  });

  it("present: the WORKER contract knows the variable and it arrives in one piece", async () => {
    const { loadEnv } = await import("@/lib/agent-engine/env");
    const env = loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: PUBLIC,
      SUPABASE_SERVER_URL: PRIVADA,
      SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
    });

    expect(env.SUPABASE_SERVER_URL).toBe(PRIVADA);


    expect(urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)).toBe(PRIVADA);
  });

  it("absent in the worker: its contract does not require the variable", async () => {


    const { loadEnv } = await import("@/lib/agent-engine/env");
    const env = loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: PUBLIC,
      SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
    });

    expect(env.SUPABASE_SERVER_URL).toBeUndefined();
    expect(urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)).toBe(PUBLIC);
  });
});



describe("urlDoSupabaseNoServidor — the spelling of `.env` does not become a different host", () => {
  it("trailing slash comes out: `http://kong:8000/` and `http://kong:8000` are the same route", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA}/`, PUBLIC)).toBe(PRIVADA);
  });

  it("repeated trailing bars all come out", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA}///`, PUBLIC)).toBe(PRIVADA);
  });

  it("trailing space comes out — Zod does NOT decline this case", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA} `, PUBLIC)).toBe(PRIVADA);
  });

  it("https in an installation with reverse Kong is valid, and trailing slash also comes out", () => {
    expect(urlDoSupabaseNoServidor("https://sb-interno.exemplo.com.br///", PUBLIC)).toBe(
      "https://sb-interno.exemplo.com.br",
    );
  });
});



describe("urlDoSupabaseNoServidor — what is not an address degrades, does not take down", () => {
  it("address without a scheme is rejected and goes public", () => {
    expect(urlDoSupabaseNoServidor("kong:8000", PUBLIC)).toBe(PUBLIC);
  });

  it("non-http(s) scheme is refused", () => {
    expect(urlDoSupabaseNoServidor("file:///etc/passwd", PUBLIC)).toBe(PUBLIC);
  });

  it("the rejected value warns ONCE in the log, and the warning does not take the value", () => {
    const record = vi.spyOn(console, "warn").mockImplementation(() => {});
    urlDoSupabaseNoServidor("kong:8000", PUBLIC);
    urlDoSupabaseNoServidor("outro-valor-invalido", PUBLIC);



    expect(record).toHaveBeenCalledTimes(1);


    const row = record.mock.calls[0]?.[0] ?? "";
    expect(row).not.toContain("kong:8000");
  });
});



describe("the server URL does not leak to the browser", () => {
  it("the public payload of <PublicEnvScript/> does not quote the variable", () => {
    const source = readFileSync("app/public-env-script.tsx", "utf8");
    expect(source).not.toContain("SUPABASE_SERVER_URL");
  });

  it("the type of what the browser receives does not declare the variable", () => {
    const source = readFileSync("types/public-env.d.ts", "utf8");
    expect(source).not.toContain("SUPABASE_SERVER_URL");
  });

  it("the browser client continues reading the public URL", () => {
    const source = readFileSync("lib/supabase/browser.ts", "utf8");
    expect(source).not.toContain("SUPABASE_SERVER_URL");


    expect(source).toContain("NEXT_PUBLIC_SUPABASE_URL");
  });
});



describe("the variable is read at the three server points, and nowhere less", () => {
  const pointsOfReading = [
    "lib/supabase/server.ts",
    "lib/supabase/admin.ts",
    "proxy.ts",
    "app/api/v1/health/route.ts",
  ];

  it("each of the server points goes through the same function", () => {
    for (const file of pointsOfReading) {
      const source = readFileSync(file, "utf8");
      expect(source, `${file} não resolve a URL do servidor`).toContain(
        "urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)",
      );
    }
  });

  it("no other product file reads the variable", () => {
    const EXTRA = ["lib/agent-engine/agent/request-deps.ts", "workers/agent-worker/main.ts"];
    const all = [
      "lib/supabase/server.ts",
      "lib/supabase/admin.ts",
      "proxy.ts",
      "app/api/v1/health/route.ts",
      ...EXTRA,
    ];
    for (const file of all) {
      expect(readFileSync(file, "utf8"), file).toContain("urlDoSupabaseNoServidor");
    }
  });
});
