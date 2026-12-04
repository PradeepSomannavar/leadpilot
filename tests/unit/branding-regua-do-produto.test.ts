import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { extrairRegua } from "@/lib/branding/contraste";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");

describe("ruler frozen in module", () => {
  it("is exactly what `extrairRegua` takes from today's globals.css", () => {
    const ofFile = extrairRegua(CSS);
    expect(
      REGUA_DO_PRODUTO,
      "a régua congelada divergiu do globals.css. Substitua o objeto de " +
        "lib/branding/regua-do-produto.ts por:\n\n" +
        JSON.stringify(ofFile, null, 2),
    ).toEqual(ofFile);
  });

  it("is not empty (empty guard)", () => {
    expect(REGUA_DO_PRODUTO.rampaDoProduto).toHaveLength(11);
    expect(REGUA_DO_PRODUTO.claro.papeis).toHaveLength(6);
    expect(REGUA_DO_PRODUTO.escuro.papeis).toHaveLength(6);
    expect(REGUA_DO_PRODUTO.claro.base).toHaveLength(3);
    expect(REGUA_DO_PRODUTO.escuro.semanticas).toHaveLength(4);
  });
});
