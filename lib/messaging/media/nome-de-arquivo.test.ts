import { describe, expect, it } from "vitest";

import { outboundAttachmentName } from "./nome-de-arquivo";

const PATH = "org/conv/out-3f9a2b1c-1111-4222-8333-444455556666.pdf";

describe("nomeDoAnexoParaEnviar (#4457)", () => {
  it("o nome original vence o basename aleatório do bucket", () => {
    expect(
      outboundAttachmentName(
        "Dom Travel - Voucher LOC 123456 - Nome do Passageiro - Maceió.pdf",
        PATH,
      ),
    ).toBe("Dom Travel - Voucher LOC 123456 - Nome do Passageiro - Maceió.pdf");
  });

  it("sem nome original, o basename continua sendo o último recurso", () => {
    expect(outboundAttachmentName(undefined, PATH)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
    expect(outboundAttachmentName(null, PATH)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
  });

  it("nome que só tem invisíveis não vira nome do documento", () => {
    expect(outboundAttachmentName("\u200e\u200f", PATH)).toBe(
      "out-3f9a2b1c-1111-4222-8333-444455556666.pdf",
    );
  });
});
