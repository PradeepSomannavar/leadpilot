import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SEEDS = readdirSync(join(process.cwd(), "scripts"))
  .filter((f) => f.startsWith("seed-e2e-") && f.endsWith(".ts"))
  .map((f) => join("scripts", f))
  .sort();

/** Toda sonda/prova/seed que possa falar com um Supabase. */
function varrer(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir))
    .filter((f) => f.endsWith(".ts") || f.endsWith(".tsx"))
    .map((f) => join(dir, f));
}
const SONDAS = [...varrer("scripts"), ...varrer("tests"), ...varrer("tests/e2e")].sort();

const LE_DO_DISCO = /readFileSync[\s\S]{0,80}?\.env\.local/;

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

describe("seeds de E2E não leem .env.local do disco", () => {
  it("a varredura acha os seeds — sem isto, um teste vazio passaria e não mediria nada", () => {
    // Controle positivo. Um filtro errado devolve [], o `it.each` não roda
    // nenhum caso, e o arquivo inteiro vira decoração verde.
    expect(SEEDS.length).toBeGreaterThanOrEqual(15);
  });

  it.each(SEEDS)("%s pergunta ao ambiente, não ao arquivo", (seed) => {
    const fonte = readFileSync(seed, "utf8");
    expect(
      LE_DO_DISCO.test(semComentarios(fonte)),
      `${seed} lê .env.local do disco. Num checkout de trabalho isso aponta para PRODUÇÃO — ` +
        "use `credenciaisSupabaseDeTeste()` de scripts/lib/env-de-teste.ts, que faz process.env vencer.",
    ).toBe(false);
  });

  it.each(SEEDS)("%s anuncia contra qual banco vai escrever", (seed) => {
    const fonte = readFileSync(seed, "utf8");
    expect(
      fonte.includes("anunciarDestino("),
      `${seed} não chama anunciarDestino() — sem isso, ninguém vê que ele foi para a nuvem.`,
    ).toBe(true);
  });

  it("a varredura das sondas acha arquivos — controle da segunda bateria", () => {
    expect(SONDAS.length).toBeGreaterThan(100);
  });

  it.each(SONDAS)("%s não lê .env.local do disco", (arquivo) => {
    const fonte = readFileSync(arquivo, "utf8");
    expect(
      LE_DO_DISCO.test(semComentarios(fonte)),
      `${arquivo} lê .env.local do disco. Num checkout de trabalho isso aponta para PRODUÇÃO — ` +
        "use `carregarEnvLocal()` de scripts/lib/env-de-teste.ts, que faz process.env vencer " +
        "e tolera a ausência do arquivo.",
    ).toBe(false);
  });
});
