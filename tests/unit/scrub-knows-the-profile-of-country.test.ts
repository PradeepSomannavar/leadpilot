// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { scrubMessage } from "@/lib/sentry/scrub";

describe("telemetry scrub with country profile defaults", () => {
  it("Portuguese NIF with prefix leaves in its entirety — now completely deleted", () => {
    expect(scrubMessage("nif PT123456789 ok")).toBe("nif [NIF] ok");
  });

  it("Portuguese IBAN comes out in one piece — the telephone chain no longer breaks it", () => {
    expect(scrubMessage("pagamento PT50 0002 0123 1234 5678 9015 4 ok")).toBe(
      "pagamento [IBAN] ok",
    );
  });

  it("Portuguese postal code, with hyphen and space", () => {
    expect(scrubMessage("morada 1000-001 Lisboa")).toBe("morada [CODIGO_POSTAL] Lisboa");
    expect(scrubMessage("morada 1000 001 Lisboa")).toBe("morada [CODIGO_POSTAL] Lisboa");
  });

  it("Brazilian cell phone with hyphen and period after +55", () => {
    expect(scrubMessage("zap +55-11-98765-4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +55.11.98765.4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +55 (11) 98765-4321 ok")).toBe("zap [PHONE] ok");
  });

  it("what was already turned off continues with the same exact result as before", () => {
    expect(scrubMessage("zap +55 11 98765-4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("nif 123 456 789 ok")).toBe("nif [PHONE] ok");
    expect(scrubMessage("zap +351 912 345 678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +351912345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("doc 123.456.789-09 ok")).toBe("doc [CPF] ok");
    expect(scrubMessage("zap +49 30 12345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("em 2026-09-23T18:46:39Z")).toBe("em 2026-09-23T18:46:39Z");

    expect(scrubMessage("cep 01310-100 ok")).toBe("cep [CEP] ok");
  });



  it("+55 with extra digits or in blocks of 3 comes out as before — the (?!55) holds", () => {
    expect(scrubMessage("+55 11 98765432100")).toBe("+55 11 [PHONE]");
    expect(scrubMessage("+55 11 987 654 321")).toBe("+55 11 [PHONE]");
  });

  it("scrub reads the profile registry, not handwritten regex here", () => {
    const source = readFileSync(join(__dirname, "..", "..", "lib", "sentry", "scrub.ts"), "utf8");
    expect(source).toMatch(/from "@\/lib\/legal\/country-profile"/);
    expect(source).toMatch(/COUNTRY_PROFILES/);
    expect(source).toMatch(/aplicarPadroesDoPerfil\(/);
  });
});

describe("ParentProfiles: false — the output from before #2418, only for the field conference", () => {
  const cases: Array<[entrada: string, conferencia: string, telemetria: string]> = [
    ["meu cep é 01310-100", "meu cep é 01310-100", "meu cep é [CEP]"],
    ["zap +55-11-98765-4321 ok", "zap +55-11-98765-4321 ok", "zap [PHONE] ok"],
    ["zap +55.11.98765.4321 ok", "zap +55.[PHONE] ok", "zap [PHONE] ok"],
    ["nif PT123456789 ok", "nif PT123456789 ok", "nif [NIF] ok"],
    ["lote 9333 443", "lote 9333 443", "lote [CODIGO_POSTAL]"],
    ["pagamento PT50 0002 0123 1234 5678 9015 4 ok", "pagamento PT50 [PHONE] [PHONE] 9015 4 ok", "pagamento [IBAN] ok"],
    ["doc 123.456.789-09 ok", "doc [CPF] ok", "doc [CPF] ok"],
    ["zap +55 11 98765-4321 ok", "zap [PHONE] ok", "zap [PHONE] ok"],
  ];

  it.each(cases)("%s", (entry, check, telemetry) => {
    expect(scrubMessage(entry, { perfisDePais: false })).toBe(check);
    expect(scrubMessage(entry)).toBe(telemetry);
  });
});
