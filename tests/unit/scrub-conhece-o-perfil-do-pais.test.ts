// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { scrubMessage } from "@/lib/sentry/scrub";

describe("scrub da telemetria com os padrões do perfil do país", () => {
  it("NIF português com prefixo sai inteiro — agora, apagado por inteiro", () => {
    expect(scrubMessage("nif PT123456789 ok")).toBe("nif [NIF] ok");
  });

  it("IBAN português sai inteiro — a cadeia de telefone não o parte mais", () => {
    expect(scrubMessage("pagamento PT50 0002 0123 1234 5678 9015 4 ok")).toBe(
      "pagamento [IBAN] ok",
    );
  });

  it("código postal português, com hífen e com espaço", () => {
    expect(scrubMessage("morada 1000-001 Lisboa")).toBe("morada [CODIGO_POSTAL] Lisboa");
    expect(scrubMessage("morada 1000 001 Lisboa")).toBe("morada [CODIGO_POSTAL] Lisboa");
  });

  it("celular brasileiro com hífen e com ponto depois do +55", () => {
    expect(scrubMessage("zap +55-11-98765-4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +55.11.98765.4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +55 (11) 98765-4321 ok")).toBe("zap [PHONE] ok");
  });

  it("o que já saía apagado continua com o mesmo resultado exato de antes", () => {
    expect(scrubMessage("zap +55 11 98765-4321 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("nif 123 456 789 ok")).toBe("nif [PHONE] ok");
    expect(scrubMessage("zap +351 912 345 678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("zap +351912345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("doc 123.456.789-09 ok")).toBe("doc [CPF] ok");
    expect(scrubMessage("zap +49 30 12345678 ok")).toBe("zap [PHONE] ok");
    expect(scrubMessage("em 2026-09-23T18:46:39Z")).toBe("em 2026-09-23T18:46:39Z");

    expect(scrubMessage("cep 01310-100 ok")).toBe("cep [CEP] ok");
  });

  // O `(?!55)` do padrão internacional não tinha teste. Tirá-lo muda estas duas
  // saídas — a segunda para PIOR: `[PHONE] 321`, três dígitos do número soltos.
  it("+55 com dígitos a mais ou em blocos de 3 sai como antes — o (?!55) segura", () => {
    expect(scrubMessage("+55 11 98765432100")).toBe("+55 11 [PHONE]");
    expect(scrubMessage("+55 11 987 654 321")).toBe("+55 11 [PHONE]");
  });

  it("o scrub lê o registro de perfis, e não regex escrita à mão aqui", () => {
    const fonte = readFileSync(join(__dirname, "..", "..", "lib", "sentry", "scrub.ts"), "utf8");
    expect(fonte).toMatch(/from "@\/lib\/legal\/perfil-do-pais"/);
    expect(fonte).toMatch(/PERFIS_DO_PAIS/);
    expect(fonte).toMatch(/aplicarPadroesDoPerfil\(/);
  });
});

describe("perfisDePais: false — a saída de antes do #2418, só para a conferência de campo", () => {
  const casos: Array<[entrada: string, conferencia: string, telemetria: string]> = [
    ["meu cep é 01310-100", "meu cep é 01310-100", "meu cep é [CEP]"],
    ["zap +55-11-98765-4321 ok", "zap +55-11-98765-4321 ok", "zap [PHONE] ok"],
    ["zap +55.11.98765.4321 ok", "zap +55.[PHONE] ok", "zap [PHONE] ok"],
    ["nif PT123456789 ok", "nif PT123456789 ok", "nif [NIF] ok"],
    ["lote 9333 443", "lote 9333 443", "lote [CODIGO_POSTAL]"],
    ["pagamento PT50 0002 0123 1234 5678 9015 4 ok", "pagamento PT50 [PHONE] [PHONE] 9015 4 ok", "pagamento [IBAN] ok"],
    ["doc 123.456.789-09 ok", "doc [CPF] ok", "doc [CPF] ok"],
    ["zap +55 11 98765-4321 ok", "zap [PHONE] ok", "zap [PHONE] ok"],
  ];

  it.each(casos)("%s", (entrada, conferencia, telemetria) => {
    expect(scrubMessage(entrada, { perfisDePais: false })).toBe(conferencia);
    expect(scrubMessage(entrada)).toBe(telemetria);
  });
});
