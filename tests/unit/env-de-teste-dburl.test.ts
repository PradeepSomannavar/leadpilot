import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { vi } from "vitest";

import {
  anunciarDestino,
  credenciaisSupabaseDeTeste,
  destinoEhLocal,
  type CredenciaisSupabase,
} from "../../scripts/lib/env-de-teste";

const VARS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "NEXT_PUBLIC_APP_URL",
  "SUPABASE_DB_URL",
] as const;

const DB_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

let anterior: Record<string, string | undefined> = {};
let cwdAnterior = "";
let tmp = "";

beforeEach(() => {
  anterior = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  for (const v of VARS) delete process.env[v];
  // cwd próprio: a função lê `.env.local` de `process.cwd()`, e o do repo
  // aponta para a nuvem — ler o de verdade aqui seria medir outra coisa.
  cwdAnterior = process.cwd();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-de-teste-"));
  process.chdir(tmp);
});

afterEach(() => {
  process.chdir(cwdAnterior);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(anterior)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function escreverEnvLocal(linhas: Record<string, string>): void {
  fs.writeFileSync(
    path.join(tmp, ".env.local"),
    Object.entries(linhas)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  );
}

/** Todo campo da travessia preenchido — é a propriedade, não um campo específico. */
function travessiaCompleta(c: CredenciaisSupabase): string[] {
  return (["url", "serviceRole", "dbUrl"] as const).filter((k) => c[k] === "");
}

describe("credenciaisSupabaseDeTeste — a travessia chega inteira", () => {
  it("ramo ARQUIVO devolve dbUrl", () => {
    escreverEnvLocal({
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_SERVICE_ROLE_KEY: "srk-arquivo",
      SUPABASE_DB_URL: DB_URL,
    });
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("arquivo");
    expect(c.dbUrl).toBe(DB_URL);
    expect(travessiaCompleta(c)).toEqual([]);
  });

  it("ramo AMBIENTE devolve dbUrl — é o ramo que roda no CI", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    process.env.SUPABASE_DB_URL = DB_URL;
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("ambiente");
    expect(
      c.dbUrl,
      "sem isto o pg.Pool recebe undefined e tenta 127.0.0.1:5432 — o Supabase local está na 54322",
    ).toBe(DB_URL);
    expect(travessiaCompleta(c)).toEqual([]);
  });

  it("ambiente sem SUPABASE_DB_URL cai no arquivo em vez de devolver vazio", () => {
    // O caso EXATO do CI: as credenciais vêm do ambiente, a conexão direta não.
    // Desistir aqui é o que produzia o ECONNREFUSED.
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    escreverEnvLocal({ SUPABASE_DB_URL: DB_URL });
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("ambiente");
    expect(c.dbUrl).toBe(DB_URL);
  });

  it("process.env continua vencendo o arquivo (a regra da função não mudou)", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    process.env.SUPABASE_DB_URL = DB_URL;
    escreverEnvLocal({ SUPABASE_DB_URL: "postgresql://nao-use@producao:5432/postgres" });
    expect(credenciaisSupabaseDeTeste().dbUrl).toBe(DB_URL);
  });

  it("sem credencial nenhuma, lança em vez de devolver vazio", () => {
    // Guarda de vacuidade: se a função passasse a devolver objeto vazio, todos
    // os casos acima virariam comparações contra ausência de dado.
    expect(() => credenciaisSupabaseDeTeste()).toThrow(/credenciais do Supabase/i);
  });
});

describe("anunciarDestino — o rótulo diz a verdade sobre os DOIS canais", () => {
  const REMOTO_DB = "postgresql://postgres:senha-secreta@db.abcdefgh.supabase.co:5432/postgres";

  function capturar(c: Partial<CredenciaisSupabase>): { info: string[]; warn: string[] } {
    const info: string[] = [];
    const warn: string[] = [];
    const spyI = vi.spyOn(console, "info").mockImplementation((...a) => void info.push(a.join(" ")));
    const spyW = vi.spyOn(console, "warn").mockImplementation((...a) => void warn.push(a.join(" ")));
    try {
      anunciarDestino("teste", {
        url: "http://127.0.0.1:54321",
        serviceRole: "srk",
        anonKey: "anon",
        appUrl: "http://localhost:3000",
        dbUrl: DB_URL,
        origem: "ambiente",
        ...c,
      });
    } finally {
      spyI.mockRestore();
      spyW.mockRestore();
    }
    return { info, warn };
  }

  it("reconhece loopback nos dois formatos de destino", () => {
    // Controle positivo do predicado antes de usá-lo como régua nos casos abaixo.
    expect(destinoEhLocal("http://127.0.0.1:54321")).toBe(true);
    expect(destinoEhLocal("http://localhost:54321")).toBe(true);
    expect(destinoEhLocal(DB_URL)).toBe(true);
    expect(destinoEhLocal(REMOTO_DB)).toBe(false);
    expect(destinoEhLocal("https://porysaiysiztn.supabase.co")).toBe(false);
    // Vazio não é destino remoto: sem DSN o `pg` falha alto no default do libpq.
    expect(destinoEhLocal("")).toBe(true);
  });

  it("compara o HOSTNAME inteiro — nome de DNS que começa com 127. é remoto", () => {
    for (const remoto of [
      "http://127.evil.example.com",
      "https://127.0.0.1.evil.example.com:54321",
      "postgresql://postgres:x@127.0.0.1.nip.io:5432/postgres",
      "http://localhost.evil.example.com",
      "http://localhostx:54321",
      "não é url",
    ]) {
      expect(destinoEhLocal(remoto), remoto).toBe(false);
    }
    for (const local of [
      "http://127.0.0.1:54321",
      "http://127.12.0.3:54321",
      "http://LOCALHOST:54321",
      "http://[::1]:54321",
      // Cortar no primeiro `:` transformava este host em `[` e o recusava.
      "postgresql://postgres:postgres@[::1]:54322/postgres",
    ]) {
      expect(destinoEhLocal(local), local).toBe(true);
    }
  });

  it("tudo local: mantém o formato que o operador já conhece, em info", () => {
    const { info, warn } = capturar({});
    expect(info.join("\n")).toContain("escrevendo em LOCAL");
    expect(warn).toEqual([]);
  });

  it("MISTO (API local, Postgres remoto): grita, e em warn — era o caso que dizia LOCAL", () => {
    const { info, warn } = capturar({ dbUrl: REMOTO_DB });
    expect(info, "estado misto não pode sair como informação de rotina").toEqual([]);
    const texto = warn.join("\n");
    expect(texto).toContain("MISTO");
    // Nomear o canal é o que torna o aviso acionável: quem lê precisa saber que
    // é o pg.Pool, não a API, que vai para o banco errado.
    expect(texto).toMatch(/Postgres para REMOTO/);
    expect(texto).toMatch(/pg\.Pool/);
  });

  it("a senha do Postgres NUNCA vai ao log", () => {
    // O canal novo do aviso carrega credencial; imprimir a DSN inteira trocaria
    // um defeito de rótulo por um vazamento de segredo.
    const { warn } = capturar({ dbUrl: REMOTO_DB });
    expect(warn.join("\n")).not.toContain("senha-secreta");
    expect(warn.join("\n")).toContain("db.abcdefgh.supabase.co:5432");
  });

  it("tudo remoto: continua avisando (e não vira MISTO por engano)", () => {
    const { warn } = capturar({ url: "https://porysaiysiztn.supabase.co", dbUrl: REMOTO_DB });
    const texto = warn.join("\n");
    expect(texto).toContain("REMOTO");
    expect(texto).not.toContain("MISTO");
  });
});
