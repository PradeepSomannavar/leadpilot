import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";


function filesVersionados(): string[] {
  return execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean);
}

const MARCADOR = /^(<{7,8}|={7,8}|>{7,8})(\s|$)/m;

const ALLOWED = new Set(["tests/unit/sem-marcador-de-conflito.test.ts"]);

describe("no versioned conflict markers", () => {
  it("no tracked files load <<<<<<< / ======= / >>>>>>>", () => {
    const infratores = filesVersionados()
      .filter((f) => !ALLOWED.has(f))
      .filter((f) => {


        let content: string;
        try {
          content = readFileSync(f, "utf8");
        } catch {
          return false;
        }
        return MARCADOR.test(content);
      });

    expect(
      infratores,
      "Marcador de conflito num arquivo versionado. Um merge foi commitado pela " +
        "metade — resolva o arquivo de verdade antes do `git add`. Em SQL isto é " +
        "especialmente caro: nenhum outro gate lê `supabase/migrations/`, e quem " +
        "descobre é o clone que roda `update.sh` com o banco já em movimento.",
    ).toEqual([]);
  });

  it("the search takes BOTH widths — seven and eight", () => {


    expect(MARCADOR.test("<<<<<<< HEAD\n")).toBe(true);
    expect(MARCADOR.test("<<<<<<<< HEAD:algum/arquivo.sql\n")).toBe(true);
    expect(MARCADOR.test(">>>>>>>> upstream/main:outro.sql\n")).toBe(true);


    expect(MARCADOR.test("texto normal\n=== título ===\n")).toBe(false);
  });
});
