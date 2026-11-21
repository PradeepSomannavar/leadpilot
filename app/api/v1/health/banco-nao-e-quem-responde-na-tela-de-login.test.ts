import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const URL_DO_PROJETO = "https://projeto-do-cliente.supabase.co";
const TELA_DE_LOGIN = "https://crm.exemplo.com.br/login";
const SEGREDO = "segredo-interno-de-teste-com-tamanho-suficiente";
/** O `content-type` que a tela de login serve — e que o PostgREST nunca serve. */
const HTML_DA_TELA_DE_LOGIN = "<!DOCTYPE html><html><body>Entrar</body></html>";

vi.mock("@/lib/env", () => ({
  env: {
    NEXT_PUBLIC_SUPABASE_URL: URL_DO_PROJETO,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "chave-anon-de-teste",
    SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste",
    UPSTASH_REDIS_REST_URL: "https://redis-de-teste.exemplo",
    UPSTASH_REDIS_REST_TOKEN: "token-de-teste",
    INTERNAL_CRON_SECRET: "segredo-interno-de-teste-com-tamanho-suficiente",
    INTERNAL_SECRET: "",
  },
}));

function pedido(query = "", autenticado = false): NextRequest {
  return new NextRequest(`https://crm.exemplo.com.br/api/v1/health${query}`, {
    headers: autenticado ? { authorization: `Bearer ${SEGREDO}` } : {},
  });
}

function espiao(respostaDoBanco: () => Response): Parameters<typeof fetch>[] {
  const chamadas: Parameters<typeof fetch>[] = [];
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => {
    chamadas.push(args);
    const alvo = typeof args[0] === "string" ? args[0] : String(args[0]);
    if (!alvo.startsWith(URL_DO_PROJETO)) {
      return Promise.resolve(
        new Response("{}", { status: 200, headers: { "content-type": "application/json" } }),
      );
    }
    const resposta = respostaDoBanco();
    const ehRedirecionamento = resposta.status >= 300 && resposta.status < 400;
    if (ehRedirecionamento && args[1]?.redirect !== "manual") {
      return Promise.resolve(
        new Response(HTML_DA_TELA_DE_LOGIN, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
      );
    }
    return Promise.resolve(resposta);
  });
  return chamadas;
}

/** Cabeçalhos com que o ping do Supabase saiu, ou null se ele não saiu. */
function cabecalhosDoPingDoBanco(chamadas: Parameters<typeof fetch>[]): Headers | null {
  for (const [entrada, init] of chamadas) {
    const alvo = typeof entrada === "string" ? entrada : String(entrada);
    if (alvo.startsWith(URL_DO_PROJETO)) return new Headers(init?.headers);
  }
  return null;
}

/** O `init` com que o ping do Supabase saiu, ou null se ele não saiu. */
function opcoesDoPingDoBanco(chamadas: Parameters<typeof fetch>[]): RequestInit | null {
  for (const [entrada, init] of chamadas) {
    const alvo = typeof entrada === "string" ? entrada : String(entrada);
    if (alvo.startsWith(URL_DO_PROJETO)) return init ?? {};
  }
  return null;
}

/** O corpo de um `GET /health`, já com o `status` HTTP e o `data` desempacotados. */
async function consultarSaude(query = "", autenticado = false) {
  const { GET } = await import("./route");
  const resposta = await GET(pedido(query, autenticado));
  const corpo = await resposta.json();
  return { http: resposta.status, data: corpo.data as {
    status: string;
    checks: { supabase: { status: string; error?: string; reason?: string } };
  } };
}

describe("GET /api/v1/health — o banco não é 'quem respondeu', é o PostgREST", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.unstubAllGlobals());

  it("não segue redirect: o ping do banco sai com redirect manual", async () => {
    const chamadas = espiao(
      () => new Response(null, { status: 307, headers: { location: TELA_DE_LOGIN } }),
    );

    await consultarSaude();

    const opcoes = opcoesDoPingDoBanco(chamadas);
    expect(opcoes, "o ping do Supabase não chegou a sair").not.toBeNull();
    expect(opcoes?.redirect).toBe("manual");
    // O resto do ping não pode ter regredido no caminho: o schema continua indo.
    expect(cabecalhosDoPingDoBanco(chamadas)?.get("Accept-Profile")).toBe("public");
  });

  it("um 307 para a tela de login vira down, unhealthy e HTTP 503", async () => {
    espiao(() => new Response(null, { status: 307, headers: { location: TELA_DE_LOGIN } }));

    const { http, data } = await consultarSaude();

    // O veredito que o monitor externo lê, sem segredo nenhum.
    expect(data.checks.supabase.status).toBe("down");
    expect(data.status).toBe("unhealthy");
    expect(http).toBe(503);
  });

  it("carrega o destino do Location no detalhe — e o redige de quem não tem o segredo", async () => {
    espiao(() => new Response(null, { status: 307, headers: { location: TELA_DE_LOGIN } }));

    const anonimo = await consultarSaude();
    const comSegredo = await consultarSaude("?verbose=1", true);

    // Quem opera precisa saber PARA ONDE fomos mandados: é o que aponta o proxy
    // no lugar do PostgREST.
    expect(comSegredo.data.checks.supabase.error).toContain(TELA_DE_LOGIN);
    expect(comSegredo.data.checks.supabase.reason).toBe("resposta_inesperada");
    // A rota é pública: o endereço não sai para quem só passa na frente. O
    // veredito sai — é o que o caso acima prova.
    expect(anonimo.data.checks.supabase.error).not.toContain(TELA_DE_LOGIN);
    expect(anonimo.data.checks.supabase.status).toBe("down");
  });

  it("um 200 com content-type text/html NÃO conta como banco de pé", async () => {
    // O `200` da tela de login: sem o conserto, era este corpo que virava `ok`.
    espiao(
      () =>
        new Response(HTML_DA_TELA_DE_LOGIN, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        }),
    );

    const { http, data } = await consultarSaude();

    expect(data.checks.supabase.status).toBe("down");
    expect(data.status).toBe("unhealthy");
    expect(http).toBe(503);
  });

  it("um 200 sem content-type e com corpo HTML também não conta", async () => {
    espiao(() => new Response(HTML_DA_TELA_DE_LOGIN, { status: 200 }));

    const { data } = await consultarSaude();

    expect(data.checks.supabase.status).toBe("down");
  });

  it.each([
    ["com content-type de JSON", "application/json"],
    ["sem content-type nenhum (o carimbo do `fetch` do Node é text/plain)", undefined],
  ])("um 200 que é JSON do PostgREST continua ok %s", async (_nome, contentType) => {
    espiao(
      () =>
        new Response("[]", {
          status: 200,
          ...(contentType ? { headers: { "content-type": contentType } } : {}),
        }),
    );

    const { http, data } = await consultarSaude();

    expect(data.checks.supabase.status).toBe("ok");
    expect(http).toBe(200);
  });

  it.each([401, 403])("o %i do Supabase de verdade continua ok", async (status) => {
    espiao(() => new Response("", { status }));

    const { data } = await consultarSaude();

    // Chegamos ao PostgREST e fomos barrados pela RLS do anon: o banco está de
    // pé. Declarar `down` aqui seria o falso alarme que o arquivo combate.
    expect(data.checks.supabase.status).toBe("ok");
  });
});
