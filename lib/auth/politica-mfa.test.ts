import { describe, expect, it } from "vitest";

import { companyRequiresMfa, requiresMfaEnrollment, type MfaPolicy } from "@/lib/auth/politica-mfa";

const BASE: MfaPolicy = {
  role: "admin",
  isPlatformAdmin: false,
  plataformaExige: null,
  empresaExige: false,
};

describe("exigeCadastroDeMfa", () => {
  it("default does NOT require MFA, even for admins", () => {
    expect(requiresMfaEnrollment(BASE)).toBe(false);
  });

  it("the company may require its administrators to enroll", () => {
    expect(requiresMfaEnrollment({ ...BASE, empresaExige: true })).toBe(true);
  });

  it("but only ADMINISTRATORS: nonadministrators are not required", () => {
    for (const role of ["manager", "agent", "viewer"] as const) {
      expect(requiresMfaEnrollment({ ...BASE, role, empresaExige: true }), role).toBe(false);
    }
  });

  it("platform requires platform-admin MFA and tenant cannot waive it", () => {


    expect(
      requiresMfaEnrollment({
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
      requiresMfaEnrollment({
        ...BASE,
        role: "viewer",
        isPlatformAdmin: true,
        plataformaExige: false,
      }),
    ).toBe(false);
  });

  it("still required if THEIR COMPANY requires MFA and they administer it", () => {
    expect(
      requiresMfaEnrollment({
        ...BASE,
        role: "admin",
        isPlatformAdmin: true,
        plataformaExige: false,
        empresaExige: true,
      }),
    ).toBe(true);
  });

  it("without a resolved role, no role-based requirement", () => {
    expect(requiresMfaEnrollment({ ...BASE, role: undefined, empresaExige: true })).toBe(false);
  });
});

describe("empresaExigeMfa", () => {
  it("an organization without the key does not require MFA: existing state for ALL organizations", () => {


    expect(companyRequiresMfa(null)).toBe(false);
    expect(companyRequiresMfa({})).toBe(false);
    expect(companyRequiresMfa({ llm: { provider: "anthropic" } })).toBe(false);
    expect(companyRequiresMfa({ security: {} })).toBe(false);
  });

  it("only boolean true requires MFA, not a string", () => {


    expect(companyRequiresMfa({ security: { mfa_required: true } })).toBe(true);
    expect(companyRequiresMfa({ security: { mfa_required: "true" } })).toBe(false);
    expect(companyRequiresMfa({ security: { mfa_required: false } })).toBe(false);
  });

  it("handles garbage without exploding", () => {
    expect(companyRequiresMfa("nada")).toBe(false);
    expect(companyRequiresMfa(42)).toBe(false);
    expect(companyRequiresMfa({ security: "sim" })).toBe(false);
  });
});
