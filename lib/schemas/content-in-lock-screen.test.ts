import { describe, expect, it } from "vitest";

import { lockScreenContent, lockScreenContentWriteSchema } from "./settings";

describe("organizations.settings.notificacoes.conteudo_na_tela_bloqueada", () => {
  it.each([undefined, null, {}, { notificacoes: null }, { notificacoes: {} }, { notificacoes: { conteudo_na_tela_bloqueada: "xyz" } }])(
    "Missing or invalid values use the nome default (%j)",
    (settings) => {
      expect(lockScreenContent(settings)).toBe("nome");
    },
  );

  it.each(["oculto", "nome", "nome_e_previa"] as const)("'%s' returns unchanged", (value) => {
    expect(lockScreenContent({ notificacoes: { conteudo_na_tela_bloqueada: value } })).toBe(value);
  });

  it.each(["texto", 42, [], true])("Nonobject settings never throw (%j)", (settings) => {
    expect(lockScreenContent(settings)).toBe("nome");
  });

  it("Writes are strict: values outside the enum reject", () => {
    expect(lockScreenContentWriteSchema.safeParse("oculto").success).toBe(true);
    expect(lockScreenContentWriteSchema.safeParse("tudo").success).toBe(false);
  });
});
