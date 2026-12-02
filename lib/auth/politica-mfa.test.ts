import { describe, expect, it } from "vitest";

import { empresaExigeMfa, exigeCadastroDeMfa, type PoliticaDeMfa } from "@/lib/auth/politica-mfa";

const BASE: PoliticaDeMfa = {
  role: "admin",
  isPlatformAdmin: false,
  plataformaExige: null,
  empresaExige: false,
};

describe("exigeCadastroDeMfa", () => {
  it("default does NOT require MFA, even for admins", () => {
    expect(exigeCadastroDeMfa(BASE)).toBe(false);
  });

  it("the company may require its administrators to enroll", () => {
    expect(exigeCadastroDeMfa({ ...BASE, empresaExige: true })).toBe(true);
  });

  it("but only ADMINISTRATORS: nonadministrators are not required", () => {
    for (const role of ["manager", "agent", "viewer"] as const) {
      expect(exigeCadastroDeMfa({ ...BASE, role, empresaExige: true }), role).toBe(false);
    }
  });

  it("platform requires platform-admin MFA and tenant cannot waive it", () => {


    expect(
      exigeCadastroDeMfa({
        ...BASE,
        role: "viewer",
        isPlatformAdmin: true,
        plataformaExige: true,
        empresaExige: false,
      }),
    ).toBe(true);
  });

  it("platform admin with platform requirement off is not required", () => {


    expect(
      exigeCadastroDeMfa({
        ...BASE,
        role: "viewer",
        isPlatformAdmin: true,
        plataformaExige: false,
      }),
    ).toBe(false);
  });

  it("still required if THEIR COMPANY requires MFA and they administer it", () => {
    expect(
      exigeCadastroDeMfa({
        ...BASE,
        role: "admin",
        isPlatformAdmin: true,
        plataformaExige: false,
        empresaExige: true,
      }),
    ).toBe(true);
  });

  it("without a resolved role, no role-based requirement", () => {
    expect(exigeCadastroDeMfa({ ...BASE, role: undefined, empresaExige: true })).toBe(false);
  });
});

describe("empresaExigeMfa", () => {
  it("an organization without the key does not require MFA: existing state for ALL organizations", () => {


    expect(empresaExigeMfa(null)).toBe(false);
    expect(empresaExigeMfa({})).toBe(false);
    expect(empresaExigeMfa({ llm: { provider: "anthropic" } })).toBe(false);
    expect(empresaExigeMfa({ security: {} })).toBe(false);
  });

  it("only boolean true requires MFA, not a string", () => {


    expect(empresaExigeMfa({ security: { mfa_required: true } })).toBe(true);
    expect(empresaExigeMfa({ security: { mfa_required: "true" } })).toBe(false);
    expect(empresaExigeMfa({ security: { mfa_required: false } })).toBe(false);
  });

  it("handles garbage without exploding", () => {
    expect(empresaExigeMfa("nada")).toBe(false);
    expect(empresaExigeMfa(42)).toBe(false);
    expect(empresaExigeMfa({ security: "sim" })).toBe(false);
  });
});
