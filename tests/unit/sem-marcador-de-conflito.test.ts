import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/** Fonte da lista: o próprio git. Varrer o disco pegaria `node_modules` e lixo. */
function arquivosVersionados(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

const MARCADOR = /^(<{7,8}|={7,8}|>{7,8})(\s|$)/m;

const PERMITIDOS = new Set(["tests/unit/sem-marcador-de-conflito.test.ts"]);

describe("nenhum marcador de conflito versionado", () => {
  it("nenhum arquivo rastreado carrega <<<<<<< / ======= / >>>>>>>", () => {
    const infratores = arquivosVersionados()
      .filter((f) => !PERMITIDOS.has(f))
      .filter((f) => {
        // Binário e arquivo apagado no meio do caminho: ler pode lançar, e um
        // teste que explode por isso vira ruído em vez de rede.
        let conteudo: string;
        try {
          conteudo = readFileSync(f, "utf8");
        } catch {
          return false;
        }
        return MARCADOR.test(conteudo);
      });

    expect(
      infratores,
      "Marcador de conflito num arquivo versionado. Um merge foi commitado pela " +
        "metade — resolva o arquivo de verdade antes do `git add`. Em SQL isto é " +
        "especialmente caro: nenhum outro gate lê `supabase/migrations/`, e quem " +
        "descobre é o clone que roda `update.sh` com o banco já em movimento.",
    ).toEqual([]);
  });

  it("a busca pega as DUAS larguras — sete e oito", () => {
    // O conflito de renomeação usa oito, e foi ele que escapou da primeira
    // varredura. Um teste que só cobre sete daria verde no caso real.
    expect(MARCADOR.test("<<<<<<< HEAD\n")).toBe(true);
    expect(MARCADOR.test("<<<<<<<< HEAD:algum/arquivo.sql\n")).toBe(true);
    expect(MARCADOR.test(">>>>>>>> upstream/main:outro.sql\n")).toBe(true);
    // E não confunde separador de markdown com marcador: `---` não é conflito,
    // e uma linha de `=` como sublinhado de título tampouco.
    expect(MARCADOR.test("texto normal\n=== título ===\n")).toBe(false);
  });
});
