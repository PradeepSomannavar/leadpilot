import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..");

const TSX_CLI = join(ROOT, "node_modules", "tsx", "dist", "cli.mjs");
const SEED = join(ROOT, "scripts", "seed-automations-and-followups.ts");
const EMPTY = mkdtempSync(join(tmpdir(), "seed-demonstracao-"));

afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

function wheelSeed(url: string, args: string[] = []): { status: number | null; saida: string } {
  const r = spawnSync(process.execPath, [TSX_CLI, SEED, ...args], {
    cwd: EMPTY,

    env: {
      NODE_ENV: "test",
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      NEXT_PUBLIC_SUPABASE_URL: url,
      SUPABASE_SERVICE_ROLE_KEY: "chave-de-teste-que-nunca-sai-daqui",
    },
    encoding: "utf8",
    timeout: 120_000,
  });
  return { status: r.status, saida: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}


describe("demo automations seed: target", { timeout: 150_000 }, () => {
  it("remote destination without --allow-remote: refuse with exit 2, before reading e2e credentials", () => {
    const r = wheelSeed("https://projeto-remoto.supabase.co");
    expect(r.saida, "o destino tem de ser anunciado").toContain("REMOTO");
    expect(r.saida).toContain("--permitir-remoto");
    expect(r.saida, "passou da porta e foi ler o .e2e-creds.json").not.toContain(".e2e-creds.json");
    expect(r.status, r.saida).toBe(2);
  });

  it("local destination: passes through the port (and stops at the missing .e2e-creds.json)", () => {
    const r = wheelSeed("http://127.0.0.1:54321");
    expect(r.saida).toContain("escrevendo em LOCAL");
    expect(r.saida).toContain(".e2e-creds.json");
    expect(r.status, r.saida).toBe(1);
  });

  it("remote target COM --allow-remote: passes through port", () => {
    const r = wheelSeed("https://projeto-remoto.supabase.co", ["--permitir-remoto"]);
    expect(r.saida).toContain(".e2e-creds.json");
    expect(r.status, r.saida).toBe(1);
  });
});
