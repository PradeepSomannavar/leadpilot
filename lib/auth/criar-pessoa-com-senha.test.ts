import { describe, expect, it } from "vitest";

import { senhaForteSchema } from "@/lib/auth/schemas";
import { gerarSenhaProvisoria, podeCriarPessoaComSenha } from "@/lib/auth/criar-pessoa-com-senha";

type Admin = Parameters<typeof podeCriarPessoaComSenha>[1];

const withCompanies = (count: number | null, error: unknown = null) =>
  ({ from: () => ({ select: async () => ({ count, error }) }) }) as unknown as Admin;

const companyAdmin = { is_platform_admin: false, platform_admin_scope: null };

describe("gerarSenhaProvisoria", () => {
  it("every generated password passes recovery validation and is unique", () => {
    const passwords = Array.from({ length: 500 }, gerarSenhaProvisoria);
    for (const s of passwords) {
      expect(senhaForteSchema.safeParse(s).success).toBe(true);
      expect(s).toMatch(/^[A-HJ-NP-Za-hj-km-np-z2-9]{4}(-[A-HJ-NP-Za-hj-km-np-z2-9]{4}){2}$/);
    }
    expect(new Set(passwords).size).toBe(passwords.length);
  });
});

describe("podeCriarPessoaComSenha (doc 310 A)", () => {
  it("company admin: only on a single-company installation", async () => {
    expect(await podeCriarPessoaComSenha(companyAdmin, withCompanies(1))).toBe(true);
    expect(await podeCriarPessoaComSenha(companyAdmin, withCompanies(2))).toBe(false);
  });

  it("installation owner (full scope, outside support mode) with multiple companies", async () => {
    const owner = { is_platform_admin: true, platform_admin_scope: "full" as const };
    expect(await podeCriarPessoaComSenha(owner, withCompanies(9))).toBe(true);
    expect(
      await podeCriarPessoaComSenha({ ...owner, support: { status: "active" } as never }, withCompanies(9)),
    ).toBe(false);
    expect(
      await podeCriarPessoaComSenha({ ...owner, platform_admin_scope: "support_readonly" }, withCompanies(9)),
    ).toBe(false);
  });

  it("a failed read closes the door", async () => {
    expect(await podeCriarPessoaComSenha(companyAdmin, withCompanies(null, { code: "XX000" }))).toBe(false);
  });
});
