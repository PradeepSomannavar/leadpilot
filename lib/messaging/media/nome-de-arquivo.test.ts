import { describe, expect, it } from "vitest";

import { nomeDoAnexoParaEnviar } from "./nome-de-arquivo";

const CAMINHO = "org/conv/out-3f9a2b1c-1111-4222-8333-444455556666.pdf";

describe("nomeDoAnexoParaEnviar (#4457)", () => {
  it("o nome original vence o basename aleatório do bucket", () => {
    expect(
      nomeDoAnexoParaEnviar(
        "Dom Travel - Voucher LOC 123456 - Nome do Passageiro - Maceió.pdf",
        CAMINHO,
      ),
    ).toBe("Dom Travel - Voucher LOC 123456 - Nome do Passageiro - Maceió.pdf");
  });

  it("sem nome original, o basename continua sendo o último recurso", () => {
    expect(nomeDoAnexoParaEnviar(undefined, CAMINHO)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
    expect(nomeDoAnexoParaEnviar(null, CAMINHO)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
  });

  it("nome que só tem invisíveis não vira nome do documento", () => {
    expect(nomeDoAnexoParaEnviar("\u200e\u200f", CAMINHO)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
  });
});
