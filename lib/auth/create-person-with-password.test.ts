import { describe, expect, it } from "vitest";

import { strongPasswordSchema } from "@/lib/auth/schemas";
import { generateTemporaryPassword, canCreateUserWithPassword } from "@/lib/auth/create-person-with-password";

type Admin = Parameters<typeof canCreateUserWithPassword>[1];

const withCompanies = (count: number | null, error: unknown = null) =>
  ({ from: () => ({ select: async () => ({ count, error }) }) }) as unknown as Admin;

const companyAdmin = { is_platform_admin: false, platform_admin_scope: null };

describe("gerarSenhaProvisoria", () => {
  it("every generated password passes recovery validation and is unique", () => {
    const passwords = Array.from({ length: 500 }, generateTemporaryPassword);
    for (const s of passwords) {
      expect(strongPasswordSchema.safeParse(s).success).toBe(true);
      expect(s).toMatch(/^[A-HJ-NP-Za-hj-km-np-z2-9]{4}(-[A-HJ-NP-Za-hj-km-np-z2-9]{4}){2}$/);
    }
    expect(new Set(passwords).size).toBe(passwords.length);
  });
});

describe("podeCriarPessoaComSenha (doc 310 A)", () => {
  it("company admin: only on a single-company installation", async () => {
    expect(await canCreateUserWithPassword(companyAdmin, withCompanies(1))).toBe(true);
    expect(await canCreateUserWithPassword(companyAdmin, withCompanies(2))).toBe(false);
  });

  it("installation owner (full scope, outside support mode) with multiple companies", async () => {
    const owner = { is_platform_admin: true, platform_admin_scope: "full" as const };
    expect(await canCreateUserWithPassword(owner, withCompanies(9))).toBe(true);
    expect(
      await canCreateUserWithPassword({ ...owner, support: { status: "active" } as never }, withCompanies(9)),
    ).toBe(false);
    expect(
      await canCreateUserWithPassword({ ...owner, platform_admin_scope: "support_readonly" }, withCompanies(9)),
    ).toBe(false);
  });

  it("a failed read closes the door", async () => {
    expect(await canCreateUserWithPassword(companyAdmin, withCompanies(null, { code: "XX000" }))).toBe(false);
  });
});
