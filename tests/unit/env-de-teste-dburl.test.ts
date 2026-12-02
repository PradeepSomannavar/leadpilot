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

let previous: Record<string, string | undefined> = {};
let cwdPrevious = "";
let tmp = "";

beforeEach(() => {
  previous = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  for (const v of VARS) delete process.env[v];


  cwdPrevious = process.cwd();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-de-teste-"));
  process.chdir(tmp);
});

afterEach(() => {
  process.chdir(cwdPrevious);
  fs.rmSync(tmp, { recursive: true, force: true });
  for (const [k, v] of Object.entries(previous)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function writeEnvLocal(rows: Record<string, string>): void {
  fs.writeFileSync(
    path.join(tmp, ".env.local"),
    Object.entries(rows)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  );
}


function travessiaComplete(c: CredenciaisSupabase): string[] {
  return (["url", "serviceRole", "dbUrl"] as const).filter((k) => c[k] === "");
}

describe("credentialsSupabaseDeTeste — the crossing arrives in one piece", () => {
  it("branch FILE returns dbUrl", () => {
    writeEnvLocal({
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
      SUPABASE_SERVICE_ROLE_KEY: "srk-arquivo",
      SUPABASE_DB_URL: DB_URL,
    });
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("arquivo");
    expect(c.dbUrl).toBe(DB_URL);
    expect(travessiaComplete(c)).toEqual([]);
  });

  it("branch ENVIRONMENT returns dbUrl — this is the branch that runs in the CI", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    process.env.SUPABASE_DB_URL = DB_URL;
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("ambiente");
    expect(
      c.dbUrl,
      "sem isto o pg.Pool recebe undefined e tenta 127.0.0.1:5432 — o Supabase local está na 54322",
    ).toBe(DB_URL);
    expect(travessiaComplete(c)).toEqual([]);
  });

  it("environment without SUPABASE_DB_URL falls into the file instead of returning empty", () => {


    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    writeEnvLocal({ SUPABASE_DB_URL: DB_URL });
    const c = credenciaisSupabaseDeTeste();
    expect(c.origem).toBe("ambiente");
    expect(c.dbUrl).toBe(DB_URL);
  });

  it("process.env keeps beating the file (function rule hasn't changed)", () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "srk-ambiente";
    process.env.SUPABASE_DB_URL = DB_URL;
    writeEnvLocal({ SUPABASE_DB_URL: "postgresql://nao-use@producao:5432/postgres" });
    expect(credenciaisSupabaseDeTeste().dbUrl).toBe(DB_URL);
  });

  it("without any credentials, launches instead of returning empty", () => {


    expect(() => credenciaisSupabaseDeTeste()).toThrow(/credenciais do Supabase/i);
  });
});

describe("advertiseDestino — the label tells the truth about BOTH channels", () => {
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

  it("recognizes loopback in both target formats", () => {

    expect(destinoEhLocal("http://127.0.0.1:54321")).toBe(true);
    expect(destinoEhLocal("http://localhost:54321")).toBe(true);
    expect(destinoEhLocal(DB_URL)).toBe(true);
    expect(destinoEhLocal(REMOTO_DB)).toBe(false);
    expect(destinoEhLocal("https://porysaiysiztn.supabase.co")).toBe(false);

    expect(destinoEhLocal("")).toBe(true);
  });

  it("compares entire HOSTNAME — DNS name starting with 127. is remote", () => {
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

      "postgresql://postgres:postgres@[::1]:54322/postgres",
    ]) {
      expect(destinoEhLocal(local), local).toBe(true);
    }
  });

  it("everything local: maintains the format that the operator already knows, in info", () => {
    const { info, warn } = capturar({});
    expect(info.join("\n")).toContain("escrevendo em LOCAL");
    expect(warn).toEqual([]);
  });

  it("MIXED (local API, remote Postgres): shouts, and in warn — it was the case that it said LOCAL", () => {
    const { info, warn } = capturar({ dbUrl: REMOTO_DB });
    expect(info, "estado misto não pode sair como informação de rotina").toEqual([]);
    const text = warn.join("\n");
    expect(text).toContain("MISTO");


    expect(text).toMatch(/Postgres para REMOTO/);
    expect(text).toMatch(/pg\.Pool/);
  });

  it("Postgres password NEVER goes in the log", () => {


    const { warn } = capturar({ dbUrl: REMOTO_DB });
    expect(warn.join("\n")).not.toContain("senha-secreta");
    expect(warn.join("\n")).toContain("db.abcdefgh.supabase.co:5432");
  });

  it("everything remote: keeps warning (and doesn't turn into MIXED by mistake)", () => {
    const { warn } = capturar({ url: "https://porysaiysiztn.supabase.co", dbUrl: REMOTO_DB });
    const text = warn.join("\n");
    expect(text).toContain("REMOTO");
    expect(text).not.toContain("MISTO");
  });
});
