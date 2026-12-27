import { describe, expect, it } from "vitest";

import { resetPasswordSchema } from "./schemas";


const MESSAGE = "Password too long: the limit is 72 bytes";


const PASSWORD_72_BYTES = `Aa1!${"b".repeat(68)}`;

describe("resetPasswordSchema — 72-byte cap (bcrypt)", () => {
  it("accepts exactly 72 bytes", () => {
    expect(Buffer.byteLength(PASSWORD_72_BYTES, "utf8")).toBe(72);

    const parsed = resetPasswordSchema.safeParse({
      password: PASSWORD_72_BYTES,
      password_confirm: PASSWORD_72_BYTES,
    });

    expect(parsed.success).toBe(true);
  });

  it("rejects multibyte passwords below 72 characters but above 72 bytes", () => {

    const password = `${"á".repeat(36)}1!`;
    expect(password.length).toBe(38);
    expect(Buffer.byteLength(password, "utf8")).toBe(74);

    const parsed = resetPasswordSchema.safeParse({
      password: password,
      password_confirm: password,
    });

    expect(parsed.success).toBe(false);
    expect(parsed.error?.flatten().fieldErrors.password).toContain(MESSAGE);
  });

});
