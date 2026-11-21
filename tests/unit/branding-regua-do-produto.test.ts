import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { extrairRegua } from "@/lib/branding/contraste";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";

const RAIZ = process.cwd();
const CSS = fs.readFileSync(path.join(RAIZ, "app/globals.css"), "utf8");

describe("régua congelada em módulo", () => {
  it("é exatamente o que `extrairRegua` tira do globals.css de hoje", () => {
    const doArquivo = extrairRegua(CSS);
    expect(
      REGUA_DO_PRODUTO,
      "a régua congelada divergiu do globals.css. Substitua o objeto de " +
        "lib/branding/regua-do-produto.ts por:\n\n" +
        JSON.stringify(doArquivo, null, 2),
    ).toEqual(doArquivo);
  });

  it("não está vazia (guarda de vacuidade)", () => {
    expect(REGUA_DO_PRODUTO.rampaDoProduto).toHaveLength(11);
    expect(REGUA_DO_PRODUTO.claro.papeis).toHaveLength(6);
    expect(REGUA_DO_PRODUTO.escuro.papeis).toHaveLength(6);
    expect(REGUA_DO_PRODUTO.claro.base).toHaveLength(3);
    expect(REGUA_DO_PRODUTO.escuro.semanticas).toHaveLength(4);
  });
});
