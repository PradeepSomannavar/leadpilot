import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdminClient } from "@/lib/supabase/admin";
import { invalidarMarcaDaInstalacao, marcaDaInstalacao } from "@/lib/branding/instalacao";
import {
  cssPersonalizadoDaInstalacao,
  invalidarCssPersonalizadoDaInstalacao,
} from "@/lib/branding/css-personalizado";
import { carregarComportamentoDaInstalacao } from "@/lib/instalacao/comportamento-servidor";
import { esquecerComportamento, invalidarComportamento } from "@/lib/instalacao/comportamento";
import {
  esquecerModoDeCadastro,
  invalidarModoDeCadastro,
  modoDeCadastro,
} from "@/lib/auth/politica-de-cadastro";
import { configuracaoDoGoogle, invalidarCredencialDoGoogle } from "@/lib/agenda/google/config";
import { appDaMeta, invalidarAppDaMeta } from "@/lib/channels/meta/app";


let database: Record<string, Record<string, unknown> | null> = {};
let idasToDatabase = 0;

let render: Map<string, Response> | null = null;

function responder(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

async function databaseLocal(url: URL, init: RequestInit | undefined): Promise<Response> {
  idasToDatabase += 1;
  const path = url.pathname.replace(/^\/rest\/v1\//, "");
  if (path.startsWith("rpc/")) {

    const { ciphertext } = JSON.parse(String(init?.body ?? "{}")) as { ciphertext: string };
    return responder(`claro:${ciphertext}`);
  }
  const key = url.searchParams.get("chave")?.replace(/^eq\./, "");
  const row = database[key ? `${path}:${key}` : path] ?? null;
  return responder(row ? [row] : []);
}


async function fetchHowNext(
  entry: string | URL | Request,
  init?: RequestInit,
): Promise<Response> {
  const url = new URL(entry instanceof Request ? entry.url : String(entry));
  const metodo = (init?.method ?? "GET").toUpperCase();
  if (!render || init?.signal || metodo !== "GET") return databaseLocal(url, init);

  const key = JSON.stringify([url.href, [...new Headers(init?.headers).entries()].sort()]);
  const saved = render.get(key);
  if (saved) return saved.clone();
  const answer = await databaseLocal(url, init);
  render.set(key, answer.clone());
  return answer;
}

const ROW_OF_BRAND = {
  app_name: "Revenda XPTO",
  logo_url: null,
  logo_path: null,
  accent_hex: null,
  show_powered_by: true,

  seeded_from_env: false,
  fallback_at: null,
  fallback_reason: null,
};

interface Memo {
  nome: string;
  tabela: string;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown>;

  ler: () => Promise<unknown>;
  invalidar: () => void;
  esperado: unknown;
}

const MEMOS: Memo[] = [
  {
    nome: "marca da instalação (lib/branding/instalacao.ts)",
    tabela: "platform_branding",
    antes: ROW_OF_BRAND,
    depois: { ...ROW_OF_BRAND, logo_path: "platform/logo-novo.png" },
    ler: async () => (await marcaDaInstalacao())?.logo_path ?? null,
    invalidar: invalidarMarcaDaInstalacao,
    esperado: "platform/logo-novo.png",
  },
  {
    nome: "CSS personalizado (lib/branding/css-personalizado.ts, lido por lib/instalacao/config.ts)",
    tabela: "platform_config:APP_CUSTOM_CSS",
    antes: {
      chave: "APP_CUSTOM_CSS",
      valor: "/* antes */",
      eh_segredo: false,
      semeado_do_env: false,
    },
    depois: {
      chave: "APP_CUSTOM_CSS",
      valor: "/* depois */",
      eh_segredo: false,
      semeado_do_env: false,
    },
    ler: cssPersonalizadoDaInstalacao,
    invalidar: invalidarCssPersonalizadoDaInstalacao,
    esperado: "/* depois */",
  },
  {
    nome: "comportamento da instalação (lib/instalacao/comportamento-servidor.ts)",
    tabela: "platform_settings",
    antes: { promessa_semantica: false },
    depois: { promessa_semantica: true },
    ler: async () => (await carregarComportamentoDaInstalacao()).promessa_semantica,
    invalidar: invalidarComportamento,
    esperado: true,
  },
  {
    nome: "modo de cadastro (lib/auth/politica-de-cadastro.ts)",
    tabela: "platform_settings",
    antes: { signup_mode: "aberto" },
    depois: { signup_mode: "so_convite" },
    ler: modoDeCadastro,
    invalidar: invalidarModoDeCadastro,
    esperado: "so_convite",
  },
  {
    nome: "credencial do Google Agenda (lib/agenda/google/config.ts)",
    tabela: "platform_google_oauth",
    antes: null,
    depois: { client_id: "id-gravado-pela-tela", client_secret_encrypted: "c1" },
    ler: async () => (await configuracaoDoGoogle("https://crm.exemplo.com"))?.clientId ?? null,
    invalidar: invalidarCredencialDoGoogle,
    esperado: "id-gravado-pela-tela",
  },
  {
    nome: "app da Meta (lib/channels/meta/app.ts)",
    tabela: "platform_meta_app",
    antes: null,
    depois: { app_secret_encrypted: "s1", verify_token_encrypted: "t1" },
    ler: async () => (await appDaMeta()).appSecret,
    invalidar: invalidarAppDaMeta,
    esperado: "claro:\\xs1",
  },
];

beforeEach(() => {
  database = {};
  idasToDatabase = 0;
  render = null;
  vi.stubGlobal("fetch", fetchHowNext);
  for (const memo of MEMOS) memo.invalidar();
  esquecerComportamento();
  esquecerModoDeCadastro();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Fetch deduplication within a render does not reinstate reading before writing", () => {
  it("CONTROL: by the real client, a GET without `signal` in the same render receives the 1st response", async () => {


    const read = async () =>
      (
        await createAdminClient()
          .from("platform_settings")
          .select("signup_mode")
          .eq("id", 1)
          .maybeSingle()
      ).data as { signup_mode: string } | null;
    database.platform_settings = { signup_mode: "aberto" };
    render = new Map();
    expect((await read())?.signup_mode).toBe("aberto");
    database.platform_settings = { signup_mode: "so_convite" };
    expect((await read())?.signup_mode, "o 2º GET do render foi ao banco").toBe("aberto");
    expect(idasToDatabase).toBe(1);
  });

  it.each(MEMOS)("$nome", async (memo) => {
    database[memo.tabela] = memo.antes;


    render = new Map();
    const before = await memo.ler();
    expect(before, "controle: o render começou lendo o valor de ANTES").not.toEqual(memo.esperado);



    database[memo.tabela] = memo.depois;
    memo.invalidar();



    await memo.ler();
    render = null;



    expect(await memo.ler(), "uma requisição nova, depois da escrita, ainda a nega").toEqual(
      memo.esperado,
    );
  });
});
