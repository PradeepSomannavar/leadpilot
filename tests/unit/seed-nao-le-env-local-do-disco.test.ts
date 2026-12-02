import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SEEDS = readdirSync(join(process.cwd(), "scripts"))
  .filter((f) => f.startsWith("seed-e2e-") && f.endsWith(".ts"))
  .map((f) => join("scripts", f))
  .sort();


function scan(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir))
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
    .map((f) => join(dir, f));
}
const SONDAS = [...scan("scripts"), ...scan("tests"), ...scan("tests/e2e")].sort();

const READS_DISK = /readFileSync[\s\S]{0,80}?\.env\.local/;

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("E2E seeds do not read .env.local from disk", () => {
  it("the scan finds the seeds — without this, an empty test would pass and measure nothing", () => {


    expect(SEEDS.length).toBeGreaterThanOrEqual(15);
  });

  it.each(SEEDS)("%s asks the environment, not the file", (seed) => {
    const source = readFileSync(seed, "utf8");
    expect(
      READS_DISK.test(withoutComments(source)),
      `${seed} lê .env.local do disco. Num checkout de trabalho isso aponta para PRODUÇÃO — ` +
        "use `credenciaisSupabaseDeTeste()` de scripts/lib/env-de-teste.ts, que faz process.env vencer.",
    ).toBe(false);
  });

  it.each(SEEDS)("%s announces which bank he will write to", (seed) => {
    const source = readFileSync(seed, "utf8");
    expect(
      source.includes("anunciarDestino("),
      `${seed} não chama anunciarDestino() — sem isso, ninguém vê que ele foi para a nuvem.`,
    ).toBe(true);
  });

  it("probes scan finds files — second battery control", () => {
    expect(SONDAS.length).toBeGreaterThan(100);
  });

  it.each(SONDAS)("%s does not read .env.local from disk", (file) => {
    const source = readFileSync(file, "utf8");
    expect(
      READS_DISK.test(withoutComments(source)),
      `${file} lê .env.local do disco. Num checkout de trabalho isso aponta para PRODUÇÃO — ` +
        "use `carregarEnvLocal()` de scripts/lib/env-de-teste.ts, que faz process.env vencer " +
        "e tolera a ausência do arquivo.",
    ).toBe(false);
  });
});
