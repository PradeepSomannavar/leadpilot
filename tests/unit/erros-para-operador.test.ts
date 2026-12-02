import { afterEach, describe, expect, it, vi } from "vitest";

import {
  FRASES,
  mensagemParaOperador,
  respostaParaOperador,
  type ErroDoBanco,
} from "@/lib/erros/para-operador";


const RAW = {
  code: "23514",
  message:
    'new row for relation "platform_branding" violates check constraint "platform_branding_accent_hex"',
  details: 'Failing row contains (1, "Webtecnica", null, #FFF, …).',
  hint: null,
};


const VAZAMENTOS = ["error.message", "constraint", "relation", "violates"];

function notVaza(phrase: string, error: ErroDoBanco) {
  for (const prohibited of VAZAMENTOS) expect(phrase.toLowerCase()).not.toContain(prohibited);
  expect(phrase).not.toContain(error.message ?? "\u0000");
  expect(JSON.stringify({ error: phrase })).not.toContain("platform_branding");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("messageToOperator — raw does not pass", () => {
  it("⭐ violating the brand color becomes the COLOR phrase, without a constraint or table name", () => {
    const phrase = mensagemParaOperador(RAW);

    expect(phrase).toBe(FRASES.cor_da_marca);
    notVaza(phrase, RAW);
  });

  it("the SAME constraint in the dark theme also has a color phrase", () => {
    const phrase = mensagemParaOperador({
      code: "23514",
      message:
        'new row for relation "platform_branding" violates check constraint "platform_branding_accent_dark_hex"',
    });

    expect(phrase).toBe(FRASES.cor_da_marca);
  });

  it("the logo constraint has its own phrase — not the color constraint", () => {
    const error = {
      code: "23514",
      message:
        'new row for relation "platform_branding" violates check constraint "platform_branding_favicon_path"',
    };

    expect(mensagemParaOperador(error)).toBe(FRASES.caminho_do_logo);
    notVaza(mensagemParaOperador(error), error);
  });

  it("the constraint wins the code: two different CHECKs do not fall in the same sentence", () => {
    const color = { code: "23514", message: 'violates check constraint "platform_branding_accent_hex"' };
    const other = { code: "23514", message: 'violates check constraint "alguma_outra_regra"' };

    expect(mensagemParaOperador(color)).toBe(FRASES.cor_da_marca);
    expect(mensagemParaOperador(other)).toBe(FRASES.valor_invalido);
  });

  it("error without any body falls into the generic — never empty or `undefined`", () => {
    expect(mensagemParaOperador(null)).toBe(FRASES.generica);
    expect(mensagemParaOperador({})).toBe(FRASES.generica);
    expect(mensagemParaOperador({ message: "" })).toBe(FRASES.generica);
  });

  it("the generic also does not allow text from an unknown server to pass", () => {
    const error = {
      code: "XX000",
      message: 'relation "api_audit_log" does not exist',
    };

    const phrase = mensagemParaOperador(error);

    expect(phrase).toBe(FRASES.generica);
    notVaza(phrase, error);
  });
});

describe("messageToOperator — the known codes", () => {
  const cases: [string, ErroDoBanco, string][] = [
    ["42501 (RLS/papel)", { code: "42501", message: "permission denied for table crm_pipelines" }, FRASES.sem_permissao],
    ["23505 (duplicata)", { code: "23505", message: "duplicate key value violates unique constraint" }, FRASES.repetido],
    ["23503 (FK)", { code: "23503", message: "insert or update violates foreign key constraint" }, FRASES.referencia],
    ["23502 (NOT NULL)", { code: "23502", message: "null value in column violates not-null constraint" }, FRASES.obrigatorio],
    ["22P02 (uuid torto)", { code: "22P02", message: "invalid input syntax for type uuid" }, FRASES.valor_invalido],
    ["55P03 (prazo)", { code: "55P03", message: "canceling statement due to lock timeout" }, FRASES.espera],
    ["40001 (serialização)", { code: "40001", message: "could not serialize access" }, FRASES.espera],
    ["40P01 (deadlock)", { code: "40P01", message: "deadlock detected" }, FRASES.espera],
  ];

  for (const [name, error, expected] of cases) {
    it(`${name} → operator phrase, and the bank text is left out`, () => {
      const phrase = mensagemParaOperador(error);

      expect(phrase).toBe(expected);
      notVaza(phrase, error);
    });
  }

  it("the pending MFA does not become 'without permission': the person can, the code is missing", () => {
    const error = { code: "42501", message: "mfa_required" };

    expect(mensagemParaOperador(error)).toBe(FRASES.mfa);
  });

  it("expired GoTrue session (without `code`) is recognized by the text", () => {
    expect(mensagemParaOperador({ message: "JWT expired" })).toBe(FRASES.sessao);
    expect(mensagemParaOperador({ message: "invalid claim: missing sub claim" })).toBe(FRASES.sessao);
  });
});

describe("messageToOperator — language", () => {
  it("color restriction and generic error arrive in English", () => {
    expect(mensagemParaOperador(RAW, "en")).toBe("The brand color must be a six-digit hexadecimal, like #1a2b3c.");
    expect(mensagemParaOperador({ code: "XX000" }, "en")).toBe("Couldn't save. Try again.");
  });
});

describe("the phrases live in the dictionary (about i18n)", () => {
  it("each known message has its own text and punctuation for display", () => {
    const phrases = Object.values(FRASES);
    expect(phrases.length).toBeGreaterThan(1);
    for (const phrase of phrases) {
      expect(phrase).toMatch(/^[A-Z].*[.!?]$/);
      notVaza(phrase, RAW);
    }
  });
});

describe("responseToOperator — the raw goes to the log, and only there", () => {
  it("returns the operator phrase and records code, detail and tip in the log", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const answer = respostaParaOperador(RAW, {
      contexto: "[teste] falha ao gravar",
      campos: { organization_id: "org-1" },
    });

    expect(answer.ok).toBe(false);
    expect(answer.error).toBe(FRASES.cor_da_marca);
    notVaza(answer.error, RAW);


    expect(log).toHaveBeenCalledTimes(1);
    const row = String(log.mock.calls[0]?.[0] ?? "");
    expect(row).toContain("[teste] falha ao gravar");
    expect(row).toContain("platform_branding_accent_hex");
    expect(row).toContain('"code":"23514"');
    expect(row).toContain("org-1");
  });

  it("the returned object does not load `details` nor the Postgres body", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    const answer = respostaParaOperador(RAW, { contexto: "[teste] falha ao gravar" });

    expect(Object.keys(answer).sort()).toEqual(["error", "ok"]);
    const serializado = JSON.stringify(answer);
    for (const prohibited of VAZAMENTOS) expect(serializado).not.toContain(prohibited);
    expect(serializado).not.toContain("Failing row contains");
  });
});
