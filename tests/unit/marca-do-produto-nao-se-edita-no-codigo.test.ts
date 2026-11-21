import { describe, expect, it } from "vitest";

import { DEFAULT_APP_NAME, resolveBranding } from "@/lib/branding";

const MARCA_DO_PRODUTO = "DeskcommCRM";

const COMO_PERSONALIZAR =
  "Para personalizar a marca da SUA instalação, não edite esta constante: " +
  "use APP_NAME no .env (o install.sh pergunta), a tela Configurações › Marca, " +
  "ou platform_branding no banco. Ver docs/white-label.md. " +
  "Editar lib/branding.ts troca o padrão do PRODUTO, para todas as instalações, " +
  "e some com a sua marca no próximo `git pull`.";

describe("a marca padrão do produto", () => {
  it("é DeskcommCRM — e trocá-la aqui é mudar o produto, não a sua instalação", () => {
    expect(DEFAULT_APP_NAME, COMO_PERSONALIZAR).toBe(MARCA_DO_PRODUTO);
  });

  it("é o que aparece quando o operador não configurou marca nenhuma", () => {
    expect(resolveBranding(undefined, undefined), COMO_PERSONALIZAR).toEqual({
      name: MARCA_DO_PRODUTO,
      logoUrl: null,
      initial: "D",
    });
  });
});
