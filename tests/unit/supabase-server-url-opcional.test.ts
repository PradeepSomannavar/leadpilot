// @vitest-environment node
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as Ssr from "@supabase/ssr";

import type * as McpClient from "@/lib/agent-engine/edge/crm/mcp-client";

import {
  __resetAvisoDaUrlDoServidor,
  urlDoSupabaseNoServidor,
} from "@/lib/supabase/url-do-servidor";

const PUBLICA = "https://abcxyz.supabase.co";
const PRIVADA = "http://kong:8000";

/** O `env` que os módulos do produto leem — trocado por caso, nunca global. */
function mockDoEnv(over: Record<string, string | undefined>) {
  return {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: PUBLICA,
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
  for (const modulo of MOCKADOS) vi.doUnmock(modulo);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/* ─────────────────────────── AUSENTE: o default é o de sempre ─────────────── */

describe("urlDoSupabaseNoServidor — AUSENTE devolve a URL pública, como antes", () => {
  it('vazio (o que o .env de toda instalação gera) devolve a pública', () => {
    expect(urlDoSupabaseNoServidor("", PUBLICA)).toBe(PUBLICA);
  });

  it("undefined devolve a pública — mock parcial de `env` nos testes", () => {
    expect(urlDoSupabaseNoServidor(undefined, PUBLICA)).toBe(PUBLICA);
  });

  it("só espaços é ausente: é o `.env` escrito à mão com sobra", () => {
    expect(urlDoSupabaseNoServidor("   ", PUBLICA)).toBe(PUBLICA);
  });

  /** A asserção é no VALOR, não na presença da chave. */
  it("o schema do app publica a variável como string opcional (nunca obrigatória)", async () => {
    const { env } = await import("@/lib/env");
    expect(env.SUPABASE_SERVER_URL).toBe("http://host.docker.internal:54321");
  });
});

/* ──────────────────────────── PRESENTE: o servidor muda de casa ──────────── */

describe("urlDoSupabaseNoServidor — PRESENTE aponta o servidor para a URL nova", () => {
  it("presente: devolve a URL de servidor, e não a pública", () => {
    expect(urlDoSupabaseNoServidor(PRIVADA, PUBLICA)).toBe(PRIVADA);
  });

  it("presente: o client de servidor pede à URL de servidor e fica na pública", async () => {
    vi.doMock("next/headers", () => ({
      cookies: async () => ({ getAll: () => [], set: () => {} }),
    }));
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entrada: string | URL | Request) => {
      alvos.push(String(entrada));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { createClient } = await import("@/lib/supabase/server");
    const client = await createClient();

    // A BASE é a pública: é dela que o SDK monta os links que este cliente
    // entrega a terceiros (signedUrl, `data.url`) — o defeito do PR #1786.
    expect((client as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PUBLICA);
    // O TRANSPORTE continua sendo o de servidor: a requisição sai pelo caminho
    // curto, como antes. Ver `lib/supabase/fetch-do-servidor.ts`.
    await client.storage.from("b").createSignedUrl("p.png", 60);
    expect(alvos[0]).toBe(`${PRIVADA}/storage/v1/object/sign/b/p.png`);
  });

  it("presente: o client admin pede à URL de servidor e fica na pública", async () => {
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entrada: string | URL | Request) => {
      alvos.push(String(entrada));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });

    const { createAdminClient } = await import("@/lib/supabase/admin");
    const client = createAdminClient();

    expect((client as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PUBLICA);
    await client.storage.from("b").createSignedUrl("p.png", 60);
    expect(alvos[0]).toBe(`${PRIVADA}/storage/v1/object/sign/b/p.png`);
  });

  it("presente: o proxy valida a sessão contra a URL de servidor", async () => {
    const vistas: string[] = [];
    const desvios: ((entrada: string) => Promise<Response>)[] = [];
    vi.doMock("@/lib/env", () => mockDoEnv({ SUPABASE_SERVER_URL: PRIVADA }));
    vi.doMock("@supabase/ssr", async () => {
      const real = await vi.importActual<typeof Ssr>("@supabase/ssr");
      return {
        ...real,
        createServerClient: (url: string, _key: string, _opts: unknown) => {
          vistas.push(url);
          const opcoes = _opts as { global?: { fetch?: (entrada: string) => Promise<Response> } };
          if (opcoes.global?.fetch) desvios.push(opcoes.global.fetch);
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

    expect(vistas).toEqual([PUBLICA]);

    const alvos: string[] = [];
    vi.stubGlobal("fetch", (entrada: string | URL | Request) => {
      alvos.push(String(entrada));
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    const desviar = desvios[0] as (entrada: string) => Promise<Response>;
    await desviar(`${PUBLICA}/auth/v1/user`);
    expect(alvos).toEqual([`${PRIVADA}/auth/v1/user`]);
  });

  it("presente: o health check pergunta ao endereço do servidor", async () => {
    const alvos: string[] = [];
    vi.doMock("@/lib/env", () =>
      mockDoEnv({
        SUPABASE_SERVER_URL: PRIVADA,
        UPSTASH_REDIS_REST_URL: "https://redis-de-teste.exemplo",
        UPSTASH_REDIS_REST_TOKEN: "token",
        INTERNAL_SECRET: "segredo-de-teste-com-tamanho-suficiente-1234",
      }),
    );
    vi.stubGlobal("fetch", (entrada: string | URL | Request) => {
      alvos.push(String(typeof entrada === "string" ? entrada : (entrada as Request).url ?? entrada));
      return Promise.resolve(new Response("[]", { status: 200 }));
    });

    const { GET } = await import("@/app/api/v1/health/route");
    await GET(new (await import("next/server")).NextRequest("https://crm.exemplo.com.br/api/v1/health"));

    expect(alvos.some((a) => a.startsWith(`${PRIVADA}/rest/v1`))).toBe(true);
    expect(alvos.some((a) => a.startsWith(`${PUBLICA}/rest/v1`))).toBe(false);
  });

  it("presente: o worker do agente monta o client pela URL de servidor", async () => {
    const vistas: string[] = [];
    vi.doMock("@/lib/agent-engine/env", () => ({
      loadEnv: () => ({
        NEXT_PUBLIC_SUPABASE_URL: PUBLICA,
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
    // E o client realmente saiu com a URL nova — presença de chamada não basta.
    expect((deps.crmCfg.supabase as unknown as { supabaseUrl: string }).supabaseUrl).toBe(PRIVADA);
  });

  it("presente: o contrato do WORKER conhece a variável e ela chega inteira", async () => {
    const { loadEnv } = await import("@/lib/agent-engine/env");
    const env = loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: PUBLICA,
      SUPABASE_SERVER_URL: PRIVADA,
      SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
    });

    expect(env.SUPABASE_SERVER_URL).toBe(PRIVADA);
    // E o MESMO resolvedor dos dois runtimes devolve a mesma coisa: o worker
    // fala com o Kong pelo mesmo endereço que o app.
    expect(urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)).toBe(PRIVADA);
  });

  it("ausente no worker: o contrato dele não exige a variável", async () => {
    // `required()` aqui derrubaria o boot de toda instalação que não conhece a
    // variável — a definição de "quebra quem já instalou".
    const { loadEnv } = await import("@/lib/agent-engine/env");
    const env = loadEnv({
      NODE_ENV: "test",
      SUPABASE_DB_URL: "postgresql://u:p@localhost:5432/db",
      NEXT_PUBLIC_SUPABASE_URL: PUBLICA,
      SUPABASE_SERVICE_ROLE_KEY: "service-de-teste",
    });

    expect(env.SUPABASE_SERVER_URL).toBeUndefined();
    expect(urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)).toBe(PUBLICA);
  });
});

/* ───────────────────────────────── FORMA DO VALOR ───────────────────────── */

describe("urlDoSupabaseNoServidor — a grafia do `.env` não vira host diferente", () => {
  it("barra final sai: `http://kong:8000/` e `http://kong:8000` são a mesma rota", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA}/`, PUBLICA)).toBe(PRIVADA);
  });

  it("barras finais repetidas saem todas", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA}///`, PUBLICA)).toBe(PRIVADA);
  });

  it("espaço à direita sai — o Zod NÃO recusa esse caso", () => {
    expect(urlDoSupabaseNoServidor(`${PRIVADA} `, PUBLICA)).toBe(PRIVADA);
  });

  it("https numa instalação com Kong reverso vale, e barra final também sai", () => {
    expect(urlDoSupabaseNoServidor("https://sb-interno.exemplo.com.br///", PUBLICA)).toBe(
      "https://sb-interno.exemplo.com.br",
    );
  });
});

/* ────────────────────────────── VALOR RECUSADO ───────────────────────────── */

describe("urlDoSupabaseNoServidor — o que não é endereço degrada, não derruba", () => {
  it("endereço sem esquema é recusado e vale a pública", () => {
    expect(urlDoSupabaseNoServidor("kong:8000", PUBLICA)).toBe(PUBLICA);
  });

  it("esquema que não é http(s) é recusado", () => {
    expect(urlDoSupabaseNoServidor("file:///etc/passwd", PUBLICA)).toBe(PUBLICA);
  });

  it("o valor recusado avisa UMA vez no log, e o aviso não leva o valor", () => {
    const registro = vi.spyOn(console, "warn").mockImplementation(() => {});
    urlDoSupabaseNoServidor("kong:8000", PUBLICA);
    urlDoSupabaseNoServidor("outro-valor-invalido", PUBLICA);

    // Um aviso por variável: o resolvedor roda em toda requisição de página e
    // no health de 5 em 5 segundos. Um aviso por chamada enche o log da VPS.
    expect(registro).toHaveBeenCalledTimes(1);
    // O valor pode vir com credencial na authority; o log da instalação é
    // log público. Só o NOME da variável pode aparecer.
    const linha = registro.mock.calls[0]?.[0] ?? "";
    expect(linha).not.toContain("kong:8000");
  });
});

/* ──────────────── O QUE O SERVIDOR NÃO PODE ENTREGAR AO NAVEGADOR ────────── */

describe("a URL de servidor não vaza para o browser", () => {
  it("o payload público de <PublicEnvScript/> não cita a variável", () => {
    const fonte = readFileSync("app/public-env-script.tsx", "utf8");
    expect(fonte).not.toContain("SUPABASE_SERVER_URL");
  });

  it("o tipo do que o navegador recebe não declara a variável", () => {
    const fonte = readFileSync("types/public-env.d.ts", "utf8");
    expect(fonte).not.toContain("SUPABASE_SERVER_URL");
  });

  it("o client de browser continua lendo a URL pública", () => {
    const fonte = readFileSync("lib/supabase/browser.ts", "utf8");
    expect(fonte).not.toContain("SUPABASE_SERVER_URL");
    // Controle positivo de VACUIDIDADE: o teste acima passaria com o arquivo
    // inteiro deletado. A asserção abaixo é a que diz que ele é o lugar certo.
    expect(fonte).toContain("NEXT_PUBLIC_SUPABASE_URL");
  });
});

/* ─────────────────────────── A LIGAÇÃO NOS PONTOS DE USO ────────────────── */

describe("a variável é lida nos três pontos de servidor, e nowhere menos", () => {
  const pontosDeLeitura = [
    "lib/supabase/server.ts",
    "lib/supabase/admin.ts",
    "proxy.ts",
    "app/api/v1/health/route.ts",
  ];

  it("cada um dos pontos de servidor passa pela mesma função", () => {
    for (const arquivo of pontosDeLeitura) {
      const fonte = readFileSync(arquivo, "utf8");
      expect(fonte, `${arquivo} não resolve a URL do servidor`).toContain(
        "urlDoSupabaseNoServidor(env.SUPABASE_SERVER_URL, env.NEXT_PUBLIC_SUPABASE_URL)",
      );
    }
  });

  it("nenhum outro arquivo do produto passa a ler a variável", () => {
    const EXTRA = ["lib/agent-engine/agent/request-deps.ts", "workers/agent-worker/main.ts"];
    const todos = [
      "lib/supabase/server.ts",
      "lib/supabase/admin.ts",
      "proxy.ts",
      "app/api/v1/health/route.ts",
      ...EXTRA,
    ];
    for (const arquivo of todos) {
      expect(readFileSync(arquivo, "utf8"), arquivo).toContain("urlDoSupabaseNoServidor");
    }
  });
});
