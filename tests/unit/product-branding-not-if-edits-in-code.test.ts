import { describe, expect, it } from "vitest";

import { DEFAULT_APP_NAME, resolveBranding } from "@/lib/branding";

const BRAND_DO_PRODUCT = "DeskcommCRM";

const HOW_CUSTOMIZE =
  "Para personalizar a marca da SUA instalação, não edite esta constante: " +
  "use APP_NAME no .env (o install.sh pergunta), a tela Configurações › Marca, " +
  "ou platform_branding no banco. Ver docs/white-label.md. " +
  "Editar lib/branding.ts troca o padrão do PRODUTO, para todas as instalações, " +
  "e some com a sua marca no próximo `git pull`.";

describe("the standard brand of the product", () => {
  it("is DeskcommCRM — and changing it here is changing the product, not its installation", () => {
    expect(DEFAULT_APP_NAME, HOW_CUSTOMIZE).toBe(BRAND_DO_PRODUCT);
  });

  it("This is what appears when the operator has not configured any brand", () => {
    expect(resolveBranding(undefined, undefined), HOW_CUSTOMIZE).toEqual({
      name: BRAND_DO_PRODUCT,
      logoUrl: null,
      initial: "D",
    });
  });
});
