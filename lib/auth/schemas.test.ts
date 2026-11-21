import { describe, expect, it } from "vitest";

import { resetPasswordSchema } from "./schemas";

/** A mesma frase da mensagem do schema — a chave do dicionário (pt → es). */
const MENSAGEM = "Password too long: the limit is 72 bytes";

/** 72 bytes exatos: 4 + 68 caracteres ASCII, um byte cada. */
const SENHA_72_BYTES = `Aa1!${"b".repeat(68)}`;

describe("resetPasswordSchema — teto de 72 bytes (bcrypt)", () => {
  it("aceita 72 bytes exatos", () => {
    expect(Buffer.byteLength(SENHA_72_BYTES, "utf8")).toBe(72);

    const parsed = resetPasswordSchema.safeParse({
      password: SENHA_72_BYTES,
      password_confirm: SENHA_72_BYTES,
    });

    expect(parsed.success).toBe(true);
  });

  it("recusa senha multibyte com menos de 72 caracteres e mais de 72 bytes", () => {
    // 36 "á" (2 bytes cada) + "1" + "!" = 38 caracteres e 74 bytes.
    const senha = `${"á".repeat(36)}1!`;
    expect(senha.length).toBe(38);
    expect(Buffer.byteLength(senha, "utf8")).toBe(74);

    const parsed = resetPasswordSchema.safeParse({
      password: senha,
      password_confirm: senha,
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.flatten().fieldErrors.password).toContain(MENSAGEM);
  });

});
