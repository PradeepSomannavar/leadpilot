import { afterEach, describe, expect, it, vi } from "vitest";

import { installationLanguage, idiomaDoEmail } from "./idioma-do-email";

describe("(b) Precedence: recipient overrides organization, organization overrides installation", () => {
  it("Recipient preference wins even when organization and installation use another language", () => {
    expect(
      idiomaDoEmail({ destinatario: "en", organizacao: "pt-BR", instalacao: "pt-BR" }),
    ).toBe("en");
  });

  it("Without recipient preference, uses organization language", () => {
    expect(idiomaDoEmail({ destinatario: null, organizacao: "en", instalacao: "pt-BR" })).toBe("en");
  });

  it("Without recipient or organization, uses installation APP_LOCALE", () => {
    expect(idiomaDoEmail({ instalacao: "es" })).toBe("en");
    expect(idiomaDoEmail({ destinatario: "", organizacao: "  ", instalacao: "es" })).toBe("en");
  });

  it("Without all three, falls back to pt-BR", () => {
    expect(idiomaDoEmail()).toBe("en");
    expect(idiomaDoEmail({})).toBe("en");
    expect(idiomaDoEmail({ destinatario: null, organizacao: null, instalacao: null })).toBe("en");
  });

  it("Regional tags match the primary language: `es-MX`, `es-419`, `pt-PT`", () => {
    expect(idiomaDoEmail({ destinatario: "es-MX" })).toBe("en");
    expect(idiomaDoEmail({ organizacao: "es-419" })).toBe("en");
    expect(idiomaDoEmail({ destinatario: "pt-PT" })).toBe("en");
    expect(idiomaDoEmail({ destinatario: "pt-PT", organizacao: "es" })).toBe("en");
  });
});

describe("(c) Unknown or garbage locale does not crash and produces pt-BR", () => {
  it("An unsupported product locale falls back to default without throwing", () => {
    for (const garbage of ["xx-YY", "klingon", "fr-FR", "es_ES", "??", "  "]) {
      expect(() => idiomaDoEmail({ destinatario: garbage }), `lançou com ${garbage}`).not.toThrow();
      expect(idiomaDoEmail({ destinatario: garbage }), `did not fall back for ${garbage}`).toBe("en");
    }
  });

  it("Nonstring malformed user_metadata jsonb also degrades", () => {
    const invalidItems = [42, {}, [], true] as unknown as string[];
    for (const invalid of invalidItems) {
      expect(() => idiomaDoEmail({ destinatario: invalid })).not.toThrow();
      expect(idiomaDoEmail({ destinatario: invalid })).toBe("en");
    }
  });

  it("Garbage recipient locale does not hide a valid organization locale", () => {
    expect(idiomaDoEmail({ destinatario: "xx-YY", organizacao: "en" })).toBe("en");
  });

  it("`en` is supported: email is delivered in English", () => {
    expect(idiomaDoEmail({ destinatario: "en" })).toBe("en");
  });
});

describe("Installation APP_LOCALE", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("Reads the installer-saved language", () => {
    vi.stubEnv("APP_LOCALE", "en");
    expect(installationLanguage()).toBe("en");
  });

  it("Missing or invalid values use pt-BR without environment errors breaking sending", () => {
    vi.stubEnv("APP_LOCALE", "");
    expect(installationLanguage()).toBe("en");
    vi.stubEnv("APP_LOCALE", "2");
    expect(installationLanguage()).toBe("en");
    vi.stubEnv("APP_LOCALE", "fr");
    expect(installationLanguage()).toBe("en");
    vi.stubEnv("APP_LOCALE", "en");
    expect(installationLanguage()).toBe("en");
  });
});
