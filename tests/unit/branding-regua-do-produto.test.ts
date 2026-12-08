import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { extractScale } from "@/lib/branding/contraste";
import { PRODUCT_SCALE } from "@/lib/branding/regua-do-produto";

const ROOT = process.cwd();
const CSS = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");

describe("ruler frozen in module", () => {
  it("is exactly what `extrairRegua` takes from today's globals.css", () => {
    const ofFile = extractScale(CSS);
    expect(
      PRODUCT_SCALE,
      "a régua congelada divergiu do globals.css. Substitua o objeto de " +
        "lib/branding/regua-do-produto.ts por:\n\n" +
        JSON.stringify(ofFile, null, 2),
    ).toEqual(ofFile);
  });

  it("is not empty (empty guard)", () => {
    expect(PRODUCT_SCALE.rampaDoProduto).toHaveLength(11);
    expect(PRODUCT_SCALE.claro.papeis).toHaveLength(6);
    expect(PRODUCT_SCALE.escuro.papeis).toHaveLength(6);
    expect(PRODUCT_SCALE.claro.base).toHaveLength(3);
    expect(PRODUCT_SCALE.escuro.semanticas).toHaveLength(4);
  });
});
